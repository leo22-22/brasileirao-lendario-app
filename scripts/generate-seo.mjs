#!/usr/bin/env node
// Roda DEPOIS de `vite build` (ver package.json "build") e escreve, pra cada
// rota de conteúdo, uma versão HTML pré-renderizada em
// dist/_prerender/{rota}.html: title/description/Open Graph/canonical/robots
// próprios, JSON-LD e o TEXTO COMPLETO dentro de <div id="root"> — quem não
// roda JS (e a revisão do AdSense) lê a página inteira. server/site.ts serve
// estes arquivos; rota sem arquivo e fora da lista do app recebe 404.
//
// Rotas:
//   /                 home (é também a URL do jogo — sem AdSense, ver adsense.js)
//   /como-jogar, /sobre, /privacidade, /termos-de-uso, /contato
//   /times            índice dos elencos
//   /times/:id        elenco (index só se passar no critério de texto único —
//                     ver scripts/lib/team-content.mjs e scripts/audit-teams.mjs)
//   /artigos          listagem (noindex enquanto não houver artigo publicado)
//   /artigos/:slug    só artigos com draft: false
//   404               dist/_prerender/404.html (servido com status 404)
// E dist/sitemap.xml só com as páginas indexáveis, com lastmod.
//
// Não inventa fato nenhum: times vêm de src/data/teams.js + team-notes.js,
// textos institucionais de src/content/staticPages.js, artigos de
// src/content/articles/*.md.
//
// SEO_PREVIEW_DRAFTS=1 gera também os artigos em rascunho (com noindex), só
// pra revisar localmente. Não fazer deploy desse build.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/data/teams.js';
import { CLUB_LOGOS } from '../src/data/club-logos.js';
import { HOW_TO_PLAY_STEPS } from '../src/data/info-content.js';
import { isAdEligiblePath, adSenseScriptTag } from '../src/content/adsense.js';
import { streamersHtml, sobreHtml, privacidadeHtml, termosHtml, contatoHtml, comoJogarHtml, modosListHtml, footerHtml } from '../src/content/staticPages.js';
import { teamArticleHtml, teamMetaDescription, auditTeams, parseTeamLabel, teamAvg, escapeHtml } from './lib/team-content.mjs';
import { loadArticles, formatDatePt } from './lib/articles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SITE_URL = 'https://brasileiraolendario.com.br';
const OG_IMAGE = `${SITE_URL}/og-image.png`;
const TODAY = new Date().toISOString().slice(0, 10);
const LEGAL_DATE = '2026-12-10'; // mesma data de LEGAL_UPDATED_AT
const PREVIEW_DRAFTS = process.env.SEO_PREVIEW_DRAFTS === '1';

const ARTICLES = loadArticles({ includeDrafts: PREVIEW_DRAFTS });
const PUBLISHED = ARTICLES.filter(a => !a.draft);
const AUDIT = auditTeams();
const teamIndexable = (id) => AUDIT.get(id)?.pass === true;

// ---------------------------------------------------------------------------
// JSON-LD

function breadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  };
}
const crumbs = (...items) => breadcrumbJsonLd([{ name: 'Início', url: `${SITE_URL}/` }, ...items]);

function teamJsonLd(team) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsTeam',
    name: team.label,
    sport: 'Soccer',
    url: `${SITE_URL}/times/${team.id}`,
    ...(CLUB_LOGOS[team.club] ? { logo: CLUB_LOGOS[team.club] } : {}),
    ...(team.coach ? { coach: { '@type': 'Person', name: team.coach } } : {}),
    athlete: team.players.map(p => ({ '@type': 'Person', name: p.name })),
  };
}

function articleJsonLd(a) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: a.title,
    description: a.description,
    datePublished: a.date,
    dateModified: a.updated,
    author: { '@type': 'Person', name: a.author, url: `${SITE_URL}/sobre` },
    publisher: { '@type': 'Organization', name: 'Brasileirão Lendário', logo: { '@type': 'ImageObject', url: `${SITE_URL}/icon-512.png` } },
    image: OG_IMAGE,
    mainEntityOfPage: `${SITE_URL}/artigos/${a.slug}`,
    inLanguage: 'pt-BR',
  };
}

// ---------------------------------------------------------------------------
// Corpos

const crumbNav = (...items) => {
  const parts = [`<a href="/">Início</a>`, ...items.map((it, i) => (i === items.length - 1 || !it.href) ? `<span>${escapeHtml(it.name)}</span>` : `<a href="${it.href}">${escapeHtml(it.name)}</a>`)];
  return `<header><nav aria-label="Trilha de navegação" class="pre-crumbs">${parts.join(' › ')}</nav></header>`;
};
const page = (nav, articleHtml) => `
    ${nav}
    <main>
      <article>
        ${articleHtml}
      </article>
    </main>`;

const articleCard = (a) => `<li><a href="/artigos/${a.slug}"><strong>${escapeHtml(a.title)}</strong></a><br>${escapeHtml(a.description)} <em>(${formatDatePt(a.date)})</em></li>`;

function homeBody() {
  const steps = HOW_TO_PLAY_STEPS.map(s => `<li><strong>${escapeHtml(s.title)}.</strong> ${escapeHtml(s.text)}</li>`).join('\n          ');
  const indexableTeams = TEAMS.filter(t => teamIndexable(t.id));
  const featured = (indexableTeams.length >= 6 ? indexableTeams : TEAMS.filter(t => t.year < 2026))
    .map(t => ({ t, a: teamAvg(t) })).sort((x, y) => y.a - x.a).slice(0, 12).map(x => x.t);
  return `
    <header><nav aria-label="Trilha de navegação" class="pre-crumbs"><span>Início</span></nav></header>
    <main>
      <article>
        <h1>Brasileirão Lendário</h1>
        <p>Simulador de futebol brasileiro grátis: monte seu elenco no draft com craques históricos de ${TEAMS.length} times do futebol brasileiro (1959-2026), escale a formação e dispute o Brasileirão (Série A/B) ou a Copa do Brasil, sozinho ou com amigos no multiplayer.</p>
        <h2>Como funciona</h2>
        <ol>
          ${steps}
        </ol>
        <h2>Modos de jogo</h2>
        ${modosListHtml()}
        ${PUBLISHED.length ? `<h2>Artigos</h2>
        <ul>${PUBLISHED.slice(0, 6).map(articleCard).join('')}</ul>
        <p><a href="/artigos">Todos os artigos →</a></p>` : ''}
        <h2>Times em destaque</h2>
        <p>O acervo reúne campeões brasileiros, da Libertadores e da Copa do Brasil de 1959 a 2026, cada um com o elenco da época e o overall de cada jogador. Os mais fortes no jogo:</p>
        <ul>
          ${featured.map(t => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a></li>`).join('\n          ')}
        </ul>
        <p><a href="/times">Veja os ${TEAMS.length} elencos →</a> · <a href="/como-jogar">Como jogar →</a> · <a href="/sobre">Sobre o jogo →</a> · <a href="/streamers">Para streamers →</a></p>
      </article>
    </main>`;
}

function teamsIndexBody() {
  const byYear = [...TEAMS].sort((a, b) => b.year - a.year);
  return page(crumbNav({ name: 'Elencos' }), `<h1>Elencos do Brasileirão Lendário</h1>
        <p>Os ${TEAMS.length} elencos disponíveis no Brasileirão Lendário, de 1959 a 2026: campeões brasileiros, da Libertadores e da Copa do Brasil, além dos clubes da temporada atual. Cada página traz a escalação-base, os destaques e a comparação com outros elencos do mesmo clube e da mesma década.</p>
        <ul>
          ${byYear.map(t => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a></li>`).join('\n          ')}
        </ul>`);
}

function articlesIndexBody() {
  const intro = `<h1>Artigos</h1>
        <p>História do Brasileirão, os grandes times de cada época e guias do jogo, escritos por quem faz o Brasileirão Lendário.</p>`;
  if (!ARTICLES.length) {
    return page(crumbNav({ name: 'Artigos' }), `${intro}
        <p>Os primeiros artigos estão sendo escritos e entram aqui em breve. Enquanto isso, veja os <a href="/times">elencos históricos</a> ou leia <a href="/como-jogar">como jogar</a>.</p>`);
  }
  return page(crumbNav({ name: 'Artigos' }), `${intro}
        <ul>${ARTICLES.map(articleCard).join('')}</ul>`);
}

function articleBody(a) {
  const teams = a.teams.map(id => TEAMS.find(t => t.id === id)).filter(Boolean);
  const others = ARTICLES.filter(x => x.slug !== a.slug).slice(0, 3);
  return page(crumbNav({ name: 'Artigos', href: '/artigos' }, { name: a.title }), `<h1>${escapeHtml(a.title)}</h1>
        <p class="pre-meta">Por <a href="/sobre">${escapeHtml(a.author)}</a> · publicado em ${formatDatePt(a.date)}${a.updated !== a.date ? ` · atualizado em ${formatDatePt(a.updated)}` : ''}</p>
        ${a.draft ? '<p><strong>RASCUNHO — não publicado.</strong></p>' : ''}
        ${a.html}
        ${teams.length ? `<h2>Times citados</h2>
        <ul>${teams.map(t => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a></li>`).join('')}</ul>` : ''}
        ${others.length ? `<h2>Leia também</h2>
        <ul>${others.map(x => `<li><a href="/artigos/${x.slug}">${escapeHtml(x.title)}</a></li>`).join('')}</ul>` : ''}
        <p><a class="pre-cta" href="/">Jogar o Brasileirão Lendário</a></p>`);
}

// ---------------------------------------------------------------------------
// HTML

// Estilo do conteúdo pré-renderizado (até o JS carregar e pra quem não roda
// JS). Mesmas cores/fontes do site, escopado em .pre.
const PRERENDER_CSS = `<style id="prerender-css">
html,body{margin:0;background:#F5F1E8;color:#0F1F17}
html[data-theme="dark"],html[data-theme="dark"] body{background:#101815;color:#F2F5F1}
.pre{box-sizing:border-box;max-width:760px;margin:0 auto;padding:20px 16px 56px;font:16px/1.65 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
.pre *{box-sizing:border-box}
.pre .pre-crumbs{font:500 12px/1.4 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;opacity:.6;margin-bottom:28px}
.pre .pre-crumbs a{color:inherit}
.pre h1{font:600 clamp(30px,7vw,48px)/1.1 Fraunces,Georgia,serif;letter-spacing:-.01em;margin:0 0 14px}
.pre h2{font:600 clamp(22px,5vw,28px)/1.2 Fraunces,Georgia,serif;margin:36px 0 12px}
.pre h3{font:600 18px/1.3 Fraunces,Georgia,serif;margin:24px 0 8px}
.pre p,.pre li{color:inherit;opacity:.9}
.pre ol,.pre ul{padding-left:22px;margin:0 0 16px}
.pre li{margin:0 0 8px}
.pre a{color:#0F5132;text-decoration:underline;text-underline-offset:3px}
html[data-theme="dark"] .pre a{color:#8FD1A8}
.pre table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0 20px;display:block;overflow-x:auto}
.pre th,.pre td{text-align:left;padding:8px 10px;border-bottom:1px solid rgba(27,36,32,.12);white-space:nowrap}
.pre img{max-width:100%;height:auto}
.pre .pre-meta{font-size:14px;opacity:.7}
.pre .pre-cta{display:inline-block;padding:12px 22px;border-radius:999px;background:#0F5132;color:#fff;text-decoration:none;font-weight:500}
.pre .pre-lead{font-size:18px}
.pre .pk-media{display:flex;flex-direction:column;justify-content:center;gap:8px;min-height:140px;margin:0 0 12px;padding:16px;border:2px dashed rgba(27,36,32,.25);border-radius:14px;font-family:ui-monospace,monospace;font-size:14px}
.pre .pk-video{min-height:200px}
.pre .pk-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:16px}
.pre .pk-media figcaption{font-family:inherit;opacity:.75}
.pre-foot{margin-top:48px;padding-top:20px;border-top:1px solid rgba(27,36,32,.14);font-size:14px}
.pre-foot nav{display:flex;flex-wrap:wrap;gap:4px 18px}
.pre-foot nav a{display:inline-block;padding:8px 0}
.pre-foot p{opacity:.6;font-size:13px}
</style>`;

function patchHtml(template, { title, description, routePath, robots, jsonLdBlocks, bodyHtml, kind = 'page', ogType = 'website', ogImage = OG_IMAGE }) {
  const url = `${SITE_URL}${routePath}`;
  let out = template;
  out = out.replace(/<title>.*?<\/title>/s, `<title>${escapeHtml(title)}</title>`);
  out = out.replace(/<meta name="description"[^>]*content="[^"]*"[^>]*\/>/s, `<meta name="description" content="${escapeHtml(description)}" />`);
  out = out.replace(/<meta name="robots" content="[^"]*"\s*\/>/, `<meta name="robots" content="${robots}" />`);
  out = out.replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${url}" />`);
  out = out.replace(/<meta property="og:type" content="[^"]*"\s*\/>/, `<meta property="og:type" content="${ogType}" />`);
  out = out.replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  out = out.replace(/<meta property="og:description"[^>]*content="[^"]*"[^>]*\/>/s, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  out = out.replace(/<meta property="og:image" content="[^"]*"\s*\/>/, `<meta property="og:image" content="${ogImage}" />`);
  out = out.replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${url}" />`);
  out = out.replace(/<meta name="twitter:title" content="[^"]*"\s*\/>/, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
  out = out.replace(/<meta name="twitter:description"[^>]*content="[^"]*"[^>]*\/>/s, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  out = out.replace(/<meta name="twitter:image" content="[^"]*"\s*\/>/, `<meta name="twitter:image" content="${ogImage}" />`);
  // O Vite põe modulepreload do peerjs (multiplayer) em todo HTML; páginas de
  // conteúdo nunca usam, então sai daqui.
  out = out.replace(/<link rel="modulepreload"[^>]*peerjs[^>]*>\s*/i, '');
  // AdSense: só rota de conteúdo elegível E indexável (ver src/content/adsense.js).
  if (isAdEligiblePath(routePath) && !/noindex/i.test(robots)) {
    out = out.replace('</head>', `${adSenseScriptTag()}\n</head>`);
  }
  if (jsonLdBlocks?.length) {
    const scripts = jsonLdBlocks.map(obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`).join('\n');
    out = out.replace('</head>', `${scripts}\n</head>`);
  }
  out = out.replace('</head>', `${PRERENDER_CSS}\n</head>`);
  out = out.replace('<div id="root"></div>', `<div id="root"><div class="pre" data-kind="${kind}">${bodyHtml}
    ${footerHtml()}</div></div>`);
  return out;
}

function writeRoute(routePath, html) {
  const rel = routePath === '/' ? 'index.html' : `${routePath.replace(/^\//, '')}.html`;
  const outPath = path.join(DIST, '_prerender', rel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html);
}

// ---------------------------------------------------------------------------

function main() {
  const templatePath = path.join(DIST, 'index.html');
  if (!fs.existsSync(templatePath)) {
    console.error('dist/index.html não existe — rode `vite build` antes deste script.');
    process.exit(1);
  }
  const template = fs.readFileSync(templatePath, 'utf8');
  // Recomeça do zero: página que deixou de existir (artigo despublicado,
  // time removido) não pode sobrar servida com 200.
  fs.rmSync(path.join(DIST, '_prerender'), { recursive: true, force: true });

  const sitemap = []; // { loc, lastmod }
  const emit = (p) => {
    writeRoute(p.routePath, patchHtml(template, p));
    if (!/noindex/i.test(p.robots)) sitemap.push({ loc: p.routePath, lastmod: p.lastmod || TODAY });
  };
  const INDEX = 'index, follow';
  const NOINDEX = 'noindex, follow';

  emit({
    routePath: '/',
    title: 'Brasileirão Lendário — Monte seu time com lendas do futebol brasileiro',
    description: `Simulador de futebol grátis: monte seu elenco com craques de ${TEAMS.length} times históricos do futebol brasileiro (1959-2026) e dispute o Brasileirão, a Copa do Brasil e o Desafio do dia, sozinho ou com amigos.`,
    robots: INDEX,
    kind: 'home',
    bodyHtml: homeBody(),
  });

  const INFO = [
    { routePath: '/como-jogar', crumb: 'Como Jogar', html: comoJogarHtml(), lastmod: TODAY,
      title: 'Como Jogar o Brasileirão Lendário — guia do draft, partidas e modos',
      description: 'Guia do Brasileirão Lendário: como montar o elenco no draft, escolher formação e capitão, mexer na tática durante a partida e qual modo de jogo escolher.' },
    { routePath: '/sobre', crumb: 'Sobre', html: sobreHtml(), lastmod: LEGAL_DATE,
      title: 'Sobre o Brasileirão Lendário — quem faz, overalls e fontes',
      description: 'Quem faz o Brasileirão Lendário, por que o jogo existe, como os overalls dos jogadores são definidos e de onde vêm os dados históricos dos elencos.' },
    { routePath: '/privacidade', crumb: 'Privacidade', html: privacidadeHtml(), lastmod: LEGAL_DATE,
      title: 'Política de Privacidade — Brasileirão Lendário',
      description: 'Política de privacidade do Brasileirão Lendário: dados coletados, cookies, Google AdSense e Analytics, bases legais da LGPD e como exercer seus direitos.' },
    { routePath: '/termos-de-uso', crumb: 'Termos de Uso', html: termosHtml(), lastmod: LEGAL_DATE,
      title: 'Termos de Uso — Brasileirão Lendário',
      description: 'Termos de uso do Brasileirão Lendário: jogo gratuito, sem apostas nem dinheiro real, feito por fã e sem vínculo oficial com clubes ou federações.' },
    { routePath: '/streamers', crumb: 'Para streamers', html: streamersHtml(), lastmod: TODAY, ogImage: `${SITE_URL}/og-streamers.png`,
      title: 'Brasileirão Lendário para streamers — Modo Streamer, votação do chat e overlay',
      description: 'Jogue o Brasileirão Lendário na live: o chat vota pelo celular no jogador do draft, na formação e no capitão, com overlay transparente pro OBS e link com QR code.' },
    { routePath: '/contato', crumb: 'Contato', html: contatoHtml(), lastmod: LEGAL_DATE,
      title: 'Contato — Brasileirão Lendário',
      description: 'Fale com o Brasileirão Lendário por e-mail ou Instagram: sugira um time histórico, corrija um elenco ou reporte um bug.' },
  ];
  for (const p of INFO) {
    emit({
      routePath: p.routePath, title: p.title, description: p.description, robots: INDEX, lastmod: p.lastmod, ogImage: p.ogImage,
      jsonLdBlocks: [crumbs({ name: p.crumb, url: `${SITE_URL}${p.routePath}` })],
      bodyHtml: page(crumbNav({ name: p.crumb }), p.html),
    });
  }

  emit({
    routePath: '/times',
    title: `Elencos históricos do Brasileirão (1959-2026) — Brasileirão Lendário`,
    description: `Os ${TEAMS.length} elencos do Brasileirão Lendário, de 1959 a 2026: campeões brasileiros, da Libertadores e da Copa do Brasil, com escalação e destaques.`,
    robots: INDEX,
    jsonLdBlocks: [crumbs({ name: 'Elencos', url: `${SITE_URL}/times` })],
    bodyHtml: teamsIndexBody(),
  });

  // Artigos relacionados a cada time (só publicados contam pra link).
  const articlesByTeam = new Map();
  for (const a of PUBLISHED) for (const id of a.teams) {
    if (!articlesByTeam.has(id)) articlesByTeam.set(id, []);
    articlesByTeam.get(id).push({ href: `/artigos/${a.slug}`, title: a.title });
  }
  for (const team of TEAMS) {
    const routePath = `/times/${team.id}`;
    const { baseName } = parseTeamLabel(team.label);
    emit({
      routePath,
      title: `${team.label}: elenco, escalação e destaques | Brasileirão Lendário`,
      description: teamMetaDescription(team),
      robots: teamIndexable(team.id) ? INDEX : NOINDEX,
      kind: 'team',
      jsonLdBlocks: [
        teamJsonLd(team),
        crumbs({ name: 'Elencos', url: `${SITE_URL}/times` }, { name: team.label, url: `${SITE_URL}${routePath}` }),
      ],
      bodyHtml: page(crumbNav({ name: 'Elencos', href: '/times' }, { name: baseName }), teamArticleHtml(team, { relatedArticles: articlesByTeam.get(team.id) || [] })),
    });
  }

  emit({
    routePath: '/artigos',
    title: 'Artigos — história do Brasileirão e guias do jogo | Brasileirão Lendário',
    description: 'Artigos sobre a história do Campeonato Brasileiro, os grandes times de cada época e guias para jogar o Brasileirão Lendário.',
    // Listagem vazia é página sem conteúdo: só indexa com artigo publicado.
    robots: PUBLISHED.length ? INDEX : NOINDEX,
    lastmod: PUBLISHED[0]?.updated,
    kind: 'articles',
    jsonLdBlocks: [crumbs({ name: 'Artigos', url: `${SITE_URL}/artigos` })],
    bodyHtml: articlesIndexBody(),
  });
  for (const a of ARTICLES) {
    const routePath = `/artigos/${a.slug}`;
    emit({
      routePath,
      title: `${a.title} | Brasileirão Lendário`,
      description: a.description,
      robots: a.draft ? NOINDEX : INDEX,
      lastmod: a.updated,
      kind: 'article',
      ogType: 'article',
      jsonLdBlocks: [articleJsonLd(a), crumbs({ name: 'Artigos', url: `${SITE_URL}/artigos` }, { name: a.title, url: `${SITE_URL}${routePath}` })],
      bodyHtml: articleBody(a),
    });
  }

  // 404 de verdade (server/site.ts manda com status 404).
  writeRoute('/404', patchHtml(template, {
    title: 'Página não encontrada — Brasileirão Lendário',
    description: 'Esta página não existe no Brasileirão Lendário.',
    routePath: '/404',
    robots: 'noindex, follow',
    kind: '404',
    bodyHtml: page(crumbNav({ name: 'Página não encontrada' }), `<h1>Página não encontrada</h1>
        <p>O endereço que você abriu não existe ou mudou de lugar. Pode ter sido um link antigo ou um erro de digitação.</p>
        <ul>
          <li><a href="/">Jogar o Brasileirão Lendário</a></li>
          <li><a href="/times">Ver os elencos</a></li>
          <li><a href="/artigos">Ler os artigos</a></li>
          <li><a href="/como-jogar">Aprender a jogar</a></li>
        </ul>`),
  }));

  const body = sitemap
    .map(u => `  <url>\n    <loc>${SITE_URL}${u.loc}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n  </url>`)
    .join('\n');
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`);

  const teamsIn = TEAMS.filter(t => teamIndexable(t.id)).length;
  console.log(`generate-seo: páginas em dist/_prerender/; sitemap com ${sitemap.length} URLs indexáveis.`);
  console.log(`  elencos indexáveis: ${teamsIn}/${TEAMS.length} (os demais saem noindex — ver scripts/audit-teams.mjs)`);
  console.log(`  artigos: ${PUBLISHED.length} publicados, ${ARTICLES.length - PUBLISHED.length} rascunhos gerados${PREVIEW_DRAFTS ? ' (PRÉ-VISUALIZAÇÃO: não faça deploy)' : ''}`);
}

main();
