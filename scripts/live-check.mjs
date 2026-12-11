#!/usr/bin/env node
// Teste da API de live (server/routes/live.ts) sem MySQL: monta só o router
// compilado (server/dist/routes/live.js — rode `npm run build --prefix server`
// antes) num express limpo e confere as regras:
// token, versão/polling, limites, voto repetido, rate limit, TTL e "sumiu".
//
// Uso: node scripts/live-check.mjs   (sai com código 1 se algo falhar)
//      node scripts/live-check.mjs --serve [porta]  (só sobe o harness: API
//      de live + site buildado, pra testar no navegador sem MySQL)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'server', 'package.json'));
const express = require('express');
const live = await import(pathToFileURL(path.join(ROOT, 'server', 'dist', 'routes', 'live.js')).href);

const app = express();
app.set('trust proxy', 1);
app.use('/api/live', express.json({ limit: '4kb' }), live.default, live.liveBodyErrors);

if (process.argv.includes('--serve')) {
  const { mountSite } = await import(pathToFileURL(path.join(ROOT, 'server', 'dist', 'site.js')).href);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'harness: só /api/live' }));
  mountSite(app, path.join(ROOT, 'dist'));
  const port = Number(process.argv[process.argv.indexOf('--serve') + 1]) || 5290;
  app.listen(port, () => console.log(`harness em http://localhost:${port}`));
} else {
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const BASE = `http://127.0.0.1:${server.address().port}/api/live`;
  const fails = [];
  let n = 0;
  const ok = (cond, msg) => { n++; if (!cond) fails.push(msg); };
  const req = async (method, url, body, { token, ip } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    if (ip) headers['x-forwarded-for'] = ip;
    const r = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    let json = null; try { json = await r.json(); } catch { /* sem corpo */ }
    return { status: r.status, json, headers: r.headers };
  };

  // criação
  const c = await req('POST', '/', {});
  ok(c.status === 201 && /^[A-Z0-9]{6}$/.test(c.json.code) && c.json.token, 'cria sessão');
  const { code, token } = c.json;
  const g = await req('GET', `/${code}`);
  ok(g.status === 200 && g.json.version === 1 && !JSON.stringify(g.json).includes(token), 'GET público sem token');
  ok(g.headers.get('cache-control') === 'no-store', 'no-store');
  const same = await req('GET', `/${code}?v=1`);
  ok(same.status === 200 && same.json.changed === false && Object.keys(same.json).length === 1, 'versão igual → {changed:false}');

  // só o streamer controla
  const poll = { kind: 'formation', question: 'Qual formação?', seconds: 15, options: [{ label: '4-3-3' }, { label: '4-4-2' }, { label: '3-5-2' }] };
  ok((await req('POST', `/${code}/poll`, poll)).status === 403, 'abrir sem token → 403');
  ok((await req('POST', `/${code}/poll`, poll, { token: 'x'.repeat(32) })).status === 403, 'token errado → 403');
  ok((await req('POST', `/${code}/poll`, { ...poll, options: Array.from({ length: 7 }, (_, i) => ({ label: 'op' + i })) }, { token })).status === 400, '7 opções → 400');
  ok((await req('POST', `/${code}/poll`, { ...poll, options: [{ label: 'só uma' }] }, { token })).status === 400, '1 opção → 400');
  ok((await req('POST', `/${code}/poll`, JSON.stringify({ ...poll, question: 'x'.repeat(5000) }), { token })).status === 413, 'payload > 4kb → 413');
  ok((await req('POST', `/${code}/poll`, '{quebrado', { token })).status === 400, 'JSON quebrado → 400');
  const op = await req('POST', `/${code}/poll`, { ...poll, question: 'Q'.repeat(200) }, { token });
  ok(op.status === 201 && op.json.poll.question.length === 80 && op.json.poll.counts.join() === '0,0,0', 'abre enquete (pergunta cortada em 80)');
  ok((await req('POST', `/${code}/poll`, poll, { token })).status === 409, 'segunda enquete aberta → 409');
  const pollId = op.json.poll.id;

  // votos
  const vote = (dev, option, ip = '10.0.0.1', extra = {}) => req('POST', `/${code}/vote`, { pollId, option, deviceId: dev, nick: 'Fulano', ...extra }, { ip });
  ok((await vote('device-aaaa-1', 0)).json.counted === true, 'voto conta');
  const dup = await vote('device-aaaa-1', 1);
  ok(dup.status === 200 && dup.json.counted === false, 'voto repetido ignorado sem erro');
  ok((await vote('device-bbbb-2', 9)).status === 400, 'opção inexistente → 400');
  ok((await vote('device-cccc-3', 1, '10.0.0.1', { nick: '' })).status === 400, 'sem apelido → 400');
  ok((await vote('device-dddd-4', 1, '10.0.0.1', { pollId: 'outra' })).json.counted === false, 'enquete errada → não conta');
  // rate limit: 10 req/s por IP
  const burst = await Promise.all(Array.from({ length: 14 }, (_, i) => vote('burst-device-' + i, 2, '10.0.0.9')));
  ok(burst.filter(r => r.status === 429).length >= 3, '>10 req/s no mesmo IP → 429');
  const st = await req('GET', `/${code}`);
  ok(st.json.poll.counts[0] === 1 && st.json.poll.total >= 2, 'contagem ao vivo');

  // encerrar
  const cl = await req('POST', `/${code}/poll/close`, {}, { token });
  ok(cl.json.poll.closed === true && cl.json.poll.winner !== null, 'encerra com vencedor');
  ok((await vote('late-device-1', 0)).json.counted === false, 'voto após encerrar não conta');

  // fim do tempo fecha sozinho
  await req('DELETE', `/${code}/poll`, undefined, { token });
  const op2 = await req('POST', `/${code}/poll`, { ...poll, kind: 'captain' }, { token });
  live.__test.sessions.get(code).poll.endsAt = Date.now() - 1;
  const after = await req('GET', `/${code}?v=${op2.json.version}`);
  ok(after.json.changed !== false && after.json.poll.closed === true, 'tempo esgotado fecha e muda a versão');

  // placar
  ok((await req('PUT', `/${code}/score`, { score: { home: { name: 'Santos 1962', goals: 2 }, away: { name: 'Botafogo', goals: 1 }, minute: 77, status: 'live' } }, { token })).status === 200, 'publica placar');
  ok((await req('PUT', `/${code}/score`, { score: { home: { name: 'A', goals: -1 }, away: { name: 'B', goals: 0 } } }, { token })).status === 400, 'placar inválido → 400');
  ok((await req('PUT', `/${code}/score`, { score: null })).status === 403, 'placar sem token → 403');
  ok((await req('GET', `/${code}`)).json.score.home.goals === 2, 'placar no GET');

  // TTL e "sumiu" (= restart do servidor)
  live.__test.sessions.get(code).lastActivity = Date.now() - live.__test.TTL_MS - 1;
  live.__test.sweep();
  const gone = await req('GET', `/${code}`);
  ok(gone.status === 404 && gone.json.gone === true, 'sessão inativa 2h some → 404 gone');
  ok((await req('POST', `/${code}/vote`, { pollId, option: 0, deviceId: 'device-zzzz-9', nick: 'x' })).status === 404, 'voto em sessão sumida → 404');
  const re = await req('POST', '/', { preferredCode: code });
  ok(re.status === 201 && re.json.code === code && re.json.token !== token, 'streamer recria com o mesmo código');
  const taken = await req('POST', '/', { preferredCode: code });
  ok(taken.json.code !== code, 'código em uso não é reaproveitado por outro');
  ok((await req('GET', '/abc')).status === 400, 'código malformado → 400');

  server.close();
  if (fails.length) { console.error(`FALHOU ${fails.length}/${n}:\n - ` + fails.join('\n - ')); process.exit(1); }
  console.log(`live-check: ${n}/${n} ok`);
  process.exit(0);
}
