import './env.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import authRoutes from './routes/auth.js';
import meRoutes from './routes/me.js';
import leaderboardRoutes from './routes/leaderboard.js';
import roomsRoutes from './routes/rooms.js';
import turnRoutes from './routes/turn.js';
import notifyRoutes from './routes/notify.js';
import adminRoutes from './routes/admin.js';
import { ensureSchema } from './db.js';
import { startScheduler } from './scheduler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;

// Atrás de proxy reverso (Hostinger, Nginx, etc.) o socket que chega no Node
// é sempre o do proxy — sem isso, req.ip vira sempre o mesmo IP pra todo
// mundo, e o rate limiter abaixo bloquearia o site inteiro de uma vez em vez
// de só quem está de fato abusando.
app.set('trust proxy', 1);

// Headers de segurança padrão (X-Content-Type-Options, HSTS, X-Frame-Options,
// Referrer-Policy, etc.). CSP e COEP ficam desligados aqui de propósito: o
// site embute iframes do YouTube (hino do clube) e carrega fontes do Google,
// analytics e imagens de terceiros (escudos/troféus) — uma CSP/COEP padrão
// quebraria isso, e calibrar uma lista de origens com precisão exigiria
// testar no navegador de verdade, não só por código.
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// Autenticação é via Bearer token (não usa cookies), então CORS aberto não
// expõe a nada a mais — em produção front e API rodam na mesma origem de
// qualquer forma (Express servindo o build do React abaixo). ALLOWED_ORIGIN
// deixa restringir em produção se quiser (ex.: bloquear scraping de outro
// domínio); sem a env var, mantém aberto (comportamento de sempre/dev).
app.use(cors(process.env.ALLOWED_ORIGIN ? { origin: process.env.ALLOWED_ORIGIN } : undefined));
app.use(express.json({ limit: '2mb' }));

// Limitador simples em memória (sem dependência nova) — protege login/
// cadastro de força bruta e spam de bot assim que o site fica público.
// Não sobrevive a restart do processo nem é distribuído entre instâncias,
// mas isso é suficiente pro tamanho desse app (uma instância só).
function rateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of hits) {
      if (timestamps.every(t => now - t >= windowMs)) hits.delete(key);
    }
  }, 10 * 60 * 1000).unref();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const timestamps = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (timestamps.length >= maxRequests) {
      return res.status(429).json({ error: 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.' });
    }
    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}
app.use('/api/auth', rateLimiter(10, 15 * 60 * 1000));
// Cobre PUT (heartbeat do líder a cada 15s) e GET (poll da lista a cada
// 6-8s) de uma sala só, com folga — igual ao limitador de /api/auth acima.
app.use('/api/rooms', rateLimiter(30, 60 * 1000));
// O front pede as credenciais de TURN uma vez por sessão (e guarda em cache).
// Folga pra quem recarrega a página várias vezes tentando entrar numa sala.
app.use('/api/turn', rateLimiter(20, 60 * 1000));
// Um resultado de temporada só existe depois de minutos de jogo de verdade —
// nenhum jogador legítimo bate isso. Sem limite aqui, um token válido sozinho
// bastava pra rodar um loop de POST forjado e inflar ranking_points/conquistas
// (a validação de faixa em routes/me.ts barra o valor, mas não o volume).
app.use('/api/me/season-result', rateLimiter(10, 10 * 60 * 1000));
app.use('/api/me/daily-challenge-result', rateLimiter(10, 10 * 60 * 1000));
// Endpoint administrativo (protegido por ADMIN_SECRET, não por login) —
// disparado manualmente uma vez por novidade publicada, nunca em loop, mas
// o limite aqui cobre o cenário de alguém tentando forçar o segredo por
// tentativa e erro.
app.use('/api/admin', rateLimiter(5, 60 * 1000));

app.use('/api/auth', authRoutes);
app.use('/api/me', meRoutes);
app.use('/api/leaderboard', leaderboardRoutes);
app.use('/api/rooms', roomsRoutes);
app.use('/api/turn', turnRoutes);
app.use('/api/notify', notifyRoutes);
app.use('/api/admin', adminRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Rota não encontrada.' });
});

// Serve o front-end buildado (vite build → dist/ na raiz do repo) e cai no
// index.html para qualquer rota que não seja da API (SPA client-side routing).
const distPath = path.join(__dirname, '../../dist');
// `index: false`: sem isso o express.static respondia `/` com o
// dist/index.html vazio (comportamento padrão de pasta) e a versão
// pré-renderizada da home (abaixo) NUNCA era servida — a home chegava pro
// Google sem conteúdo nenhum, que era exatamente o motivo da recusa do
// AdSense ("telas sem conteúdo" / "conteúdo de baixo valor").
app.use(express.static(distPath, { index: false }));
// SEO: scripts/generate-seo.mjs roda depois do `vite build` e escreve uma
// versão pré-renderizada (title/description/OG/JSON-LD/conteúdo real já no
// HTML) de cada rota de conteúdo em dist/_prerender/{rota}.html — sem isso,
// TODO crawler que não executa JS (Facebook, WhatsApp, Discord, Bing) via
// só a casca genérica da home em qualquer URL do site. Quando o arquivo pré-
// renderizado não existe (rota não coberta, ou dist/_prerender ainda não foi
// gerado), cai exatamente no comportamento de sempre.
app.get('*', (req, res) => {
  const routePath = req.path === '/' ? 'index' : req.path.replace(/^\/+/, '').replace(/\/+$/, '');
  const prerenderedFile = path.join(distPath, '_prerender', `${routePath}.html`);
  if (prerenderedFile.startsWith(path.join(distPath, '_prerender')) && fs.existsSync(prerenderedFile)) {
    return res.sendFile(prerenderedFile);
  }
  res.sendFile(path.join(distPath, 'index.html'));
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[unhandled]', err);
  res.status(500).json({ error: 'Erro interno do servidor.' });
});

// main() em vez de top-level await: o loader Node da Hostinger carrega esse
// arquivo com require(), que quebra num grafo ESM com await solto no topo
// (ERR_REQUIRE_ASYNC_MODULE). Dentro de uma função normal isso não importa.
async function main() {
  await ensureSchema();
  startScheduler();
  app.listen(PORT, () => {
    console.log(`API rodando em http://localhost:${PORT}`);
  });
}
main().catch(err => {
  console.error('[boot] falha ao iniciar o servidor:', err);
  process.exit(1);
});
