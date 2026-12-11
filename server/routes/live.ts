// Sessões de live (Modo Streamer): enquete do chat + placar pro overlay.
//
// TUDO EM MEMÓRIA, de propósito, e com duas limitações conhecidas:
//   1. O estado NÃO sobrevive a um restart do servidor (deploy, crash,
//      `touch tmp/restart.txt`). As telas tratam isso: o celular e o overlay
//      mostram "enquete encerrada" e o navegador do streamer recria a sessão
//      com o MESMO código (o link divulgado continua valendo).
//   2. Só funciona com UMA instância do Node. Com duas ou mais (cluster,
//      load balancer), cada uma teria seu próprio Map e os votos se
//      dividiriam. Hoje o app roda numa instância só (ver index.ts); se isso
//      mudar, este módulo precisa ir pra um store compartilhado (Redis etc.).
//
// Não importa db.js: dá pra testar sem MySQL (scripts/live-check.mjs).
//
// Controle: quem cria a sessão recebe um token secreto (só o hash fica aqui).
// Abrir/encerrar enquete e publicar placar exigem esse token no header
// Authorization. A leitura pública (GET) nunca devolve o token.
//
// Polling leve: cada mudança de estado incrementa `version`. O cliente manda
// ?v=<versão que já tem>; se nada mudou a resposta é {"changed":false} (200,
// sem o estado). Não usamos 304 porque o fetch do Safari iOS trata mal um
// 304 que não veio de requisição condicional — e o celular é a prioridade.
import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';

const router = Router();

// ---------------- limites ----------------
const TTL_MS = 2 * 60 * 60 * 1000;      // sessão/enquete inativa some em 2h
const SWEEP_MS = 60 * 1000;             // limpeza periódica
const MAX_SESSIONS = 3000;              // teto de memória
const MAX_OPTIONS = 6;
const MIN_OPTIONS = 2;
const MAX_QUESTION = 80;
const MAX_LABEL = 40;
const MAX_SUB = 40;
const MAX_TEAM = 40;
const MAX_NICK = 20;
const DURATIONS = [15, 30, 60];
const VOTE_RATE_PER_SEC = 10;           // por IP, no endpoint de voto
const VOTES_PER_POLL_PER_IP = 40;       // várias pessoas atrás do mesmo IP (CGNAT de operadora), mas não infinito
const CREATE_PER_HOUR_PER_IP = 20;
const CODE_RE = /^[A-Z0-9]{6}$/;
const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/;
const KINDS = ['formation', 'captain', 'draft', 'custom'] as const;
type PollKind = typeof KINDS[number];

interface PollOption { label: string; sub?: string }
interface Poll {
  id: string;
  kind: PollKind;
  question: string;
  options: PollOption[];
  counts: number[];
  voters: Set<string>;            // deviceIds que já votaram
  perIp: Map<string, number>;     // votos contados por IP nesta enquete
  openedAt: number;
  endsAt: number;
  closed: boolean;
}
interface Side { name: string; goals: number; color?: string }
interface Score { home: Side; away: Side; minute: number; status: 'pre' | 'live' | 'paused' | 'done'; label?: string }
interface Session {
  code: string;
  tokenHash: Buffer;
  version: number;
  createdAt: number;
  lastActivity: number;
  joinCode: string | null;        // sala de multiplayer do streamer (pra "entrar e jogar")
  score: Score | null;
  poll: Poll | null;
}

const sessions = new Map<string, Session>();

// ---------------- utilidades ----------------
const now = () => Date.now();
const hash = (token: string) => crypto.createHash('sha256').update(token).digest();
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const clientIp = (req: Request) => req.ip || req.socket.remoteAddress || '?';

function newCode(): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ', D = '23456789', ALL = A + D;
  for (;;) {
    let c = A[crypto.randomInt(A.length)] + D[crypto.randomInt(D.length)];
    for (let i = 0; i < 4; i++) c += ALL[crypto.randomInt(ALL.length)];
    c = c.split('').sort(() => crypto.randomInt(3) - 1).join('');
    if (!sessions.has(c)) return c;
  }
}

function bump(s: Session) { s.version++; }

// Fecha a enquete cujo tempo acabou (chamado em toda leitura/voto e na
// limpeza periódica) — o fim do tempo também muda a versão.
function settle(s: Session) {
  const p = s.poll;
  if (p && !p.closed && now() >= p.endsAt) { p.closed = true; bump(s); }
}

function winnerOf(p: Poll): number | null {
  const max = Math.max(...p.counts);
  if (max <= 0) return null;
  return p.counts.indexOf(max); // empate: a primeira opção mais votada
}

function publicState(s: Session) {
  const p = s.poll;
  return {
    changed: true,
    code: s.code,
    version: s.version,
    serverNow: now(),
    joinCode: s.joinCode,
    score: s.score,
    poll: p ? {
      id: p.id,
      kind: p.kind,
      question: p.question,
      options: p.options,
      counts: p.counts,
      total: p.counts.reduce((a, b) => a + b, 0),
      openedAt: p.openedAt,
      endsAt: p.endsAt,
      closed: p.closed,
      winner: p.closed ? winnerOf(p) : null,
    } : null,
  };
}

function sweep() {
  const t = now();
  for (const [code, s] of sessions) {
    if (t - s.lastActivity > TTL_MS) { sessions.delete(code); continue; }
    settle(s);
    // Enquete encerrada há mais de 2h sem nenhuma atividade da sessão: some.
    if (s.poll && s.poll.closed && t - s.poll.endsAt > TTL_MS) { s.poll = null; bump(s); }
  }
  for (const [ip, b] of ipBuckets) if (t - b.windowStart > 2000) ipBuckets.delete(ip);
  for (const [ip, c] of createLog) {
    const fresh = c.filter(x => t - x < 3600_000);
    if (fresh.length) createLog.set(ip, fresh); else createLog.delete(ip);
  }
}
const sweeper = setInterval(sweep, SWEEP_MS);
sweeper.unref?.();

// ---------------- rate limit ----------------
const ipBuckets = new Map<string, { windowStart: number; count: number }>();
function voteRate(req: Request, res: Response, next: NextFunction) {
  const ip = clientIp(req), t = now();
  const b = ipBuckets.get(ip);
  if (!b || t - b.windowStart >= 1000) { ipBuckets.set(ip, { windowStart: t, count: 1 }); return next(); }
  if (++b.count > VOTE_RATE_PER_SEC) { res.setHeader('Retry-After', '1'); return res.status(429).json({ error: 'Muitas requisições. Tente de novo em instantes.' }); }
  next();
}
const createLog = new Map<string, number[]>();

// Todas as respostas daqui são dinâmicas: nada de cache no navegador/proxy.
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

// ---------------- auth do streamer ----------------
function loadSession(req: Request, res: Response): Session | null {
  const code = String(req.params.code || '').toUpperCase();
  if (!CODE_RE.test(code)) { res.status(400).json({ error: 'Código inválido.' }); return null; }
  const s = sessions.get(code);
  if (!s) { res.status(404).json({ gone: true, error: 'Sessão não existe mais.' }); return null; }
  return s;
}
function isOwner(req: Request, s: Session) {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.get('authorization') || '');
  if (!m) return false;
  const h = hash(m[1]);
  return h.length === s.tokenHash.length && crypto.timingSafeEqual(h, s.tokenHash);
}
function ownerSession(req: Request, res: Response): Session | null {
  const s = loadSession(req, res);
  if (!s) return null;
  if (!isOwner(req, s)) { res.status(403).json({ error: 'Só o streamer controla esta sessão.' }); return null; }
  s.lastActivity = now();
  return s;
}

// ---------------- rotas ----------------

// Cria a sessão. `preferredCode` permite: (a) usar o código da sala de
// multiplayer como link da live; (b) recriar o MESMO código depois de um
// restart do servidor (o link divulgado na live continua valendo).
router.post('/', (req, res) => {
  const ip = clientIp(req), t = now();
  const log = (createLog.get(ip) || []).filter(x => t - x < 3600_000);
  if (log.length >= CREATE_PER_HOUR_PER_IP) return res.status(429).json({ error: 'Muitas sessões criadas. Tente mais tarde.' });
  if (sessions.size >= MAX_SESSIONS) { sweep(); if (sessions.size >= MAX_SESSIONS) return res.status(503).json({ error: 'Servidor cheio. Tente em alguns minutos.' }); }
  const pref = str(req.body?.preferredCode, 6).toUpperCase();
  const code = CODE_RE.test(pref) && !sessions.has(pref) ? pref : newCode();
  const token = crypto.randomBytes(24).toString('base64url');
  const joinCode = str(req.body?.joinCode, 6).toUpperCase();
  sessions.set(code, {
    code, tokenHash: hash(token), version: 1, createdAt: t, lastActivity: t,
    joinCode: CODE_RE.test(joinCode) ? joinCode : null, score: null, poll: null,
  });
  log.push(t); createLog.set(ip, log);
  res.status(201).json({ code, token, version: 1 });
});

// Leitura pública (celular, overlay e o próprio streamer).
router.get('/:code', (req, res) => {
  const s = loadSession(req, res);
  if (!s) return;
  if (isOwner(req, s)) s.lastActivity = now(); // o streamer com a aba aberta mantém a sessão viva
  settle(s);
  const v = Number(req.query.v);
  if (Number.isFinite(v) && v === s.version) return res.json({ changed: false });
  res.json(publicState(s));
});

// Abrir enquete (no máximo 1 aberta por sessão).
router.post('/:code/poll', (req, res) => {
  const s = ownerSession(req, res);
  if (!s) return;
  settle(s);
  if (s.poll && !s.poll.closed) return res.status(409).json({ error: 'Já tem uma enquete aberta. Encerre antes de abrir outra.' });
  const b = req.body || {};
  const kind = (KINDS as readonly string[]).includes(b.kind) ? b.kind as PollKind : 'custom';
  const question = str(b.question, MAX_QUESTION);
  const seconds = DURATIONS.includes(Number(b.seconds)) ? Number(b.seconds) : 30;
  if (!question) return res.status(400).json({ error: 'Pergunta vazia.' });
  if (!Array.isArray(b.options) || b.options.length < MIN_OPTIONS || b.options.length > MAX_OPTIONS) {
    return res.status(400).json({ error: `A enquete precisa de ${MIN_OPTIONS} a ${MAX_OPTIONS} opções.` });
  }
  const options: PollOption[] = [];
  for (const o of b.options) {
    const label = str(o?.label, MAX_LABEL);
    if (!label) return res.status(400).json({ error: 'Opção sem texto.' });
    const sub = str(o?.sub, MAX_SUB);
    options.push(sub ? { label, sub } : { label });
  }
  const t = now();
  s.poll = {
    id: crypto.randomBytes(6).toString('base64url'),
    kind, question, options,
    counts: options.map(() => 0),
    voters: new Set(), perIp: new Map(),
    openedAt: t, endsAt: t + seconds * 1000, closed: false,
  };
  bump(s);
  res.status(201).json(publicState(s));
});

// Encerrar a enquete agora (antes do tempo).
router.post('/:code/poll/close', (req, res) => {
  const s = ownerSession(req, res);
  if (!s) return;
  if (s.poll && !s.poll.closed) { s.poll.closed = true; s.poll.endsAt = Math.min(s.poll.endsAt, now()); bump(s); }
  res.json(publicState(s));
});

// Tirar a enquete da tela (celular/overlay voltam pro "aguardando").
router.delete('/:code/poll', (req, res) => {
  const s = ownerSession(req, res);
  if (!s) return;
  if (s.poll) { s.poll = null; bump(s); }
  res.json(publicState(s));
});

// Placar da partida ao vivo (ou null pra tirar do overlay).
router.put('/:code/score', (req, res) => {
  const s = ownerSession(req, res);
  if (!s) return;
  const b = req.body || {};
  if (b.score === null) {
    if (s.score) { s.score = null; bump(s); }
    return res.json({ ok: true, version: s.version });
  }
  const side = (x: any): Side | null => {
    const name = str(x?.name, MAX_TEAM);
    const goals = Number(x?.goals);
    if (!name || !Number.isInteger(goals) || goals < 0 || goals > 99) return null;
    const color = typeof x?.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(x.color) ? x.color : undefined;
    return color ? { name, goals, color } : { name, goals };
  };
  const home = side(b.score?.home), away = side(b.score?.away);
  if (!home || !away) return res.status(400).json({ error: 'Placar inválido.' });
  const minute = Math.max(0, Math.min(130, Math.floor(Number(b.score?.minute) || 0)));
  const status = ['pre', 'live', 'paused', 'done'].includes(b.score?.status) ? b.score.status : 'live';
  const label = str(b.score?.label, 40) || undefined;
  const next: Score = { home, away, minute, status, ...(label ? { label } : {}) };
  if (JSON.stringify(next) !== JSON.stringify(s.score)) { s.score = next; bump(s); }
  res.json({ ok: true, version: s.version });
});

// Sala de multiplayer ligada à live (ou null).
router.put('/:code/join', (req, res) => {
  const s = ownerSession(req, res);
  if (!s) return;
  const jc = str(req.body?.joinCode, 6).toUpperCase();
  const next = CODE_RE.test(jc) ? jc : null;
  if (next !== s.joinCode) { s.joinCode = next; bump(s); }
  res.json({ ok: true, version: s.version });
});

// Voto do espectador. Repetido (mesmo aparelho), enquete errada ou já
// encerrada: responde 200 sem contar — nada de erro na cara de quem votou.
router.post('/:code/vote', voteRate, (req, res) => {
  const s = loadSession(req, res);
  if (!s) return;
  settle(s);
  const b = req.body || {};
  const p = s.poll;
  const deviceId = typeof b.deviceId === 'string' && DEVICE_RE.test(b.deviceId) ? b.deviceId : null;
  const option = Number(b.option);
  const nick = str(b.nick, MAX_NICK);
  if (!deviceId || !nick) return res.status(400).json({ error: 'Falta apelido ou identificação do aparelho.' });
  if (!p || p.closed || p.id !== b.pollId) return res.json({ ok: true, counted: false, reason: 'closed' });
  if (!Number.isInteger(option) || option < 0 || option >= p.options.length) return res.status(400).json({ error: 'Opção inválida.' });
  if (p.voters.has(deviceId)) return res.json({ ok: true, counted: false, reason: 'already' });
  const ip = clientIp(req);
  const ipCount = p.perIp.get(ip) || 0;
  if (ipCount >= VOTES_PER_POLL_PER_IP) return res.json({ ok: true, counted: false, reason: 'limit' });
  p.voters.add(deviceId);
  p.perIp.set(ip, ipCount + 1);
  p.counts[option]++;
  bump(s);
  res.json({ ok: true, counted: true });
});

// Encerrar a sessão de live.
router.delete('/:code', (req, res) => {
  const s = ownerSession(req, res);
  if (!s) return;
  sessions.delete(s.code);
  res.json({ ok: true });
});

export default router;

// Corpo grande demais (>4kb) ou JSON quebrado: 413/400 limpos, em vez de
// cair no handler genérico de erro 500 do index.ts.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function liveBodyErrors(err: any, _req: Request, res: Response, next: NextFunction) {
  const status = Number(err?.status || err?.statusCode);
  if (status === 413) return res.status(413).json({ error: 'Dados grandes demais.' });
  if (status === 400) return res.status(400).json({ error: 'JSON inválido.' });
  next(err);
}

// Só pra testes.
export const __test = { sessions, sweep, TTL_MS };
