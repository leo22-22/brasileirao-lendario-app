#!/usr/bin/env node
// Checklist de SEO/AdSense sobre o build (dist/), servido pelo MESMO handler
// do servidor de produção (server/dist/site.js — rode `npm run build` antes,
// ou `npx tsc -p server`). Não precisa de banco.
//
// Confere, por rota, como um crawler sem JS vê a página:
//   status HTTP, palavras de texto, script do AdSense, robots, title e
//   description únicos, canonical, 1 <h1>, og:url, JSON-LD válido.
// E que nenhuma rota do jogo (/, convites, /ranking) nem o bundle do jogo
// carregam o AdSense.
//
// Uso: node scripts/seo-checklist.mjs [--md]   (sai com código 1 se algo falhar)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const SITE_URL = 'https://brasileiraolendario.com.br';
const MD = process.argv.includes('--md');

const require = createRequire(path.join(ROOT, 'server', 'package.json'));
const express = require('express');
const { mountSite } = await import(pathToFileURL(path.join(ROOT, 'server', 'dist', 'site.js')).href);

const app = express();
mountSite(app, DIST);
const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const BASE = `http://127.0.0.1:${server.address().port}`;

const failures = [];
const fail = (msg) => failures.push(msg);

function textWords(html) {
  const root = html.split('<div id="root">')[1] || '';
  const body = root.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ');
  return body.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').split(/\s+/).filter(w => /[A-Za-zÀ-ÿ0-9]/.test(w)).length;
}
const attr = (html, re) => (html.match(re) || [])[1] || null;

async function inspect(route) {
  const res = await fetch(BASE + route, { redirect: 'manual' });
  const html = await res.text();
  const robots = attr(html, /<meta name="robots" content="([^"]*)"/) || '';
  const jsonld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => {
    try { return JSON.parse(m[1])['@type']; } catch { return 'INVÁLIDO'; }
  });
  return {
    route, status: res.status, html,
    words: textWords(html),
    ads: /pagead2\.googlesyndication\.com/.test(html),
    robots,
    title: attr(html, /<title>([^<]*)<\/title>/),
    description: attr(html, /<meta name="description" content="([^"]*)"/),
    canonical: attr(html, /<link rel="canonical" href="([^"]*)"/),
    ogUrl: attr(html, /<meta property="og:url" content="([^"]*)"/),
    h1: (html.split('<div id="root">')[1] || '').match(/<h1[\s>]/g)?.length || 0,
    jsonld,
    placeholders: /\[PREENCHER/.test(html),
  };
}

// 1. Todas as URLs do sitemap
const sitemap = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
const sitemapRoutes = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace(SITE_URL, '') || '/');
const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].length;
if (lastmods !== sitemapRoutes.length) fail(`sitemap: ${sitemapRoutes.length} URLs mas ${lastmods} lastmod`);

const rows = [];
for (const r of sitemapRoutes) {
  const x = await inspect(r);
  rows.push(x);
  if (x.status !== 200) fail(`${r}: status ${x.status}`);
  if (/noindex/.test(x.robots)) fail(`${r}: está no sitemap mas é noindex`);
  if (x.canonical !== `${SITE_URL}${r === '/' ? '/' : r}`) fail(`${r}: canonical ${x.canonical}`);
  if (x.ogUrl !== x.canonical) fail(`${r}: og:url ${x.ogUrl} ≠ canonical`);
  if (x.h1 !== 1) fail(`${r}: ${x.h1} <h1>`);
  if (!x.jsonld.length && r !== '/') fail(`${r}: sem JSON-LD`);
  if (x.jsonld.includes('INVÁLIDO')) fail(`${r}: JSON-LD inválido`);
  // Mínimo de texto só onde há anúncio (contato/termos são curtos por natureza).
  if (x.ads && x.words < 400) fail(`${r}: anúncio numa página com só ${x.words} palavras`);
}
const dupes = (key) => {
  const seen = new Map();
  for (const x of rows) { if (!x[key]) continue; seen.set(x[key], [...(seen.get(x[key]) || []), x.route]); }
  for (const [v, rs] of seen) if (rs.length > 1) fail(`${key} repetido em ${rs.join(', ')}: "${v}"`);
};
dupes('title'); dupes('description');

// 2. Rotas do jogo: nunca AdSense
const GAME_ROUTES = ['/', '/?join=ABC123', '/?desafio=XYZ', '/?quick=1', '/ranking'];
const gameRows = [];
for (const r of GAME_ROUTES) {
  const x = await inspect(r);
  gameRows.push(x);
  if (x.status !== 200) fail(`jogo ${r}: status ${x.status}`);
  if (x.ads) fail(`jogo ${r}: carrega AdSense`);
}
const assets = fs.readdirSync(path.join(DIST, 'assets')).filter(f => f.endsWith('.js'));
const adBundles = assets.filter(f => fs.readFileSync(path.join(DIST, 'assets', f), 'utf8').includes('googlesyndication'));
const indexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const entry = attr(indexHtml, /<script type="module"[^>]*src="\/assets\/([^"]+)"/);
for (const f of adBundles) if (!/^ContentApp-/.test(f)) fail(`bundle ${f} contém o AdSense (só o ContentApp pode)`);
if (/googlesyndication/.test(indexHtml)) fail('dist/index.html (casca do jogo) contém o AdSense');

// Telas de live (Modo Streamer): celular, overlay do OBS e instruções.
// Bundle próprio (live.html), noindex no header e nunca AdSense.
const LIVE_ROUTES = ['/s/ABC123', '/overlay/ABC123', '/overlay'];
for (const r of LIVE_ROUTES) {
  const res = await fetch(BASE + r);
  const html = await res.text();
  gameRows.push({ route: r, status: res.status, ads: /googlesyndication/.test(html) });
  if (res.status !== 200) fail(`live ${r}: status ${res.status}`);
  if (!/noindex/i.test(res.headers.get('x-robots-tag') || '')) fail(`live ${r}: sem X-Robots-Tag noindex`);
  if (/googlesyndication/.test(html)) fail(`live ${r}: carrega AdSense`);
  if (!/live-main/.test(html)) fail(`live ${r}: não serviu o live.html (bundle leve)`);
}
const liveHtml = fs.existsSync(path.join(DIST, 'live.html')) ? fs.readFileSync(path.join(DIST, 'live.html'), 'utf8') : '';
if (/googlesyndication/.test(liveHtml)) fail('dist/live.html contém o AdSense');

// 3. Outras rotas: 404 de verdade e páginas fora do sitemap
const EXTRA = ['/sobre/x', '/termos', '/qualquer-coisa', '/times/nao-existe', '/artigos/nao-existe', '/artigos'];
const extraRows = [];
for (const r of EXTRA) {
  const x = await inspect(r);
  extraRows.push(x);
}
for (const x of extraRows.filter(x => x.route !== '/artigos')) if (x.status !== 404) fail(`${x.route}: esperado 404, veio ${x.status}`);
const teamSample = await inspect('/times/internacional1975');

// Páginas do jogo com [PREENCHER]
for (const x of rows) if (x.placeholders) failures.push(`AVISO ${x.route}: ainda tem [PREENCHER] no texto`);

server.close();

// ---------------------------------------------------------------- saída
const yes = (b) => (b ? 'sim' : 'não');
const out = [];
out.push(MD ? '### 1. URLs do sitemap' : '1. URLs do sitemap');
out.push(MD ? '| URL | HTTP | Palavras | AdSense | robots |\n|---|---|---|---|---|' : 'URL | HTTP | palavras | AdSense | robots');
for (const x of rows) out.push(MD ? `| ${x.route} | ${x.status} | ${x.words} | ${yes(x.ads)} | ${x.robots} |` : `${x.route} | ${x.status} | ${x.words} | ${yes(x.ads)} | ${x.robots}`);
out.push('');
out.push(MD ? '### 2. Rotas do jogo' : '2. Rotas do jogo');
out.push(MD ? '| Rota | HTTP | AdSense |\n|---|---|---|' : 'rota | HTTP | AdSense');
for (const x of gameRows) out.push(MD ? `| ${x.route} | ${x.status} | ${yes(x.ads)} |` : `${x.route} | ${x.status} | ${yes(x.ads)}`);
out.push(`Bundles JS com AdSense: ${adBundles.join(', ') || 'nenhum'} (entrada do jogo: ${entry})`);
out.push('');
out.push(MD ? '### 3. Fora do sitemap' : '3. Fora do sitemap');
out.push(MD ? '| Rota | HTTP | robots | AdSense |\n|---|---|---|---|' : 'rota | HTTP | robots | AdSense');
for (const x of [...extraRows, teamSample]) out.push(MD ? `| ${x.route} | ${x.status} | ${x.robots} | ${yes(x.ads)} |` : `${x.route} | ${x.status} | ${x.robots} | ${yes(x.ads)}`);
out.push('');
const real = failures.filter(f => !f.startsWith('AVISO'));
out.push(real.length ? `FALHAS (${real.length}):\n- ${real.join('\n- ')}` : 'Nenhuma falha.');
const warns = failures.filter(f => f.startsWith('AVISO'));
if (warns.length) out.push(`\n${warns.join('\n')}`);
console.log(out.join('\n'));
process.exit(real.length ? 1 : 0);
