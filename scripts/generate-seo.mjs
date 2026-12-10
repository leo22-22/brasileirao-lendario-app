#!/usr/bin/env node
// Roda DEPOIS de `vite build` (ver package.json "build") e escreve, pra cada
// rota de conteúdo (índice de times + cada time individual), uma versão
// HTML pré-renderizada em dist/_prerender/{rota}.html: title/description/
// Open Graph/Twitter Card/canonical/robots corretos JÁ no HTML puro, mais
// JSON-LD (SportsTeam + BreadcrumbList) e o conteúdo real (elenco completo,
// técnico, ano, times relacionados) dentro de <div id="root">.
//
// Por quê: o app é uma SPA pura (Vite + React, sem SSR) — o servidor sempre
// mandava o MESMO index.html genérico pra qualquer rota, e o
// title/description/canonical só eram corrigidos DEPOIS que o JS rodava
// (ver o useEffect de roteamento em src/App.jsx). Isso nunca ajudou quem não
// executa JS (WhatsApp, Twitter, Discord, LinkedIn, Bing) e dependia de o
// Google rodar uma segunda passada de renderização pra indexar direito.
// server/index.ts serve o arquivo daqui quando existir, e cai no
// comportamento de sempre (index.html genérico) quando não existir.
//
// Não inventa nenhum fato: todo texto vem direto de src/data/teams.js
// (mesmo dado que o jogo usa).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/data/teams.js';
import { CLUB_LOGOS } from '../src/data/club-logos.js';
import { CONTACT_EMAIL, HOW_TO_PLAY_STEPS } from '../src/data/info-content.js';
import { isAdEligiblePath, adSenseScriptTag } from '../src/content/adsense.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SITE_URL = 'https://brasileiraolendario.com.br';
const POS_ORDER = ['GOL', 'LD', 'ZAG', 'LE', 'VOL', 'MC', 'MD', 'ME', 'MEI', 'PD', 'ATA', 'PE'];

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Mesma extração usada em App.jsx: nome base + o que está entre parênteses
// no fim do label (ex.: "Guarani 1978 (Campeão Brasileiro)") — só reformata
// o que já existe no dado, não inventa nada novo.
function parseTeamLabel(label) {
  const m = label.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  return m ? { baseName: m[1], achievement: m[2] } : { baseName: label, achievement: null };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

// "º" pra concordar com substantivo masculino ("6º elenco"), "ª" pra
// feminino ("6ª posição") — sem isso "ocupa a 6º posição" sai errado.
function ordinalPt(n, gender = 'm') {
  return `${n}${gender === 'f' ? 'ª' : 'º'}`;
}

function teamAvgOvr(team) {
  return team.players.reduce((s, p) => s + p.ovr, 0) / team.players.length;
}

// Estatísticas 100% derivadas de players/ovr — nenhum fato histórico, só
// aritmética em cima do dado que já existe. É o que substitui a frase-
// modelo repetida ("Monte o X... técnico Y...") como abertura da página:
// medido no diagnóstico anterior, aquela frase era ~90% do texto e batia
// 58,6% de linhas idênticas entre times sem nada em comum.
function computeTeamStats(team, allTeams) {
  const withAvg = allTeams.map(t => ({ id: t.id, avg: teamAvgOvr(t) }));
  const globalSorted = [...withAvg].sort((a, b) => b.avg - a.avg);
  const globalRank = globalSorted.findIndex(t => t.id === team.id) + 1;

  const standout = [...team.players].sort((a, b) => b.ovr - a.ovr)[0];

  const clubMates = allTeams.filter(t => t.club === team.club);
  let clubComparison = null;
  if (clubMates.length > 1) {
    const clubSorted = [...clubMates]
      .map(t => ({ id: t.id, label: t.label, avg: teamAvgOvr(t) }))
      .sort((a, b) => b.avg - a.avg);
    const clubRank = clubSorted.findIndex(t => t.id === team.id) + 1;
    clubComparison = { clubRank, clubTotal: clubSorted.length, clubSorted };
  }

  return {
    avgOvr: round1(teamAvgOvr(team)),
    globalRank,
    totalTeams: allTeams.length,
    standout,
    clubComparison,
  };
}

// Parágrafo de abertura derivado dos números acima — não do template de
// nome/ano/técnico. Só menciona a comparação com o clube quando existe mais
// de um elenco dele na base (sem isso, "não invente contexto pra preencher"
// vira um problema pra clubes com um elenco só, tipo Bangu ou Guarani).
function renderIntro(team, stats) {
  const { baseName, achievement } = parseTeamLabel(team.label);
  const { avgOvr, globalRank, totalTeams, standout, clubComparison } = stats;

  const parts = [];
  parts.push(
    `Com OVR médio de ${avgOvr}, o ${escapeHtml(baseName)}${achievement ? ` (${escapeHtml(achievement)})` : ''} ` +
    `é o ${ordinalPt(globalRank)} elenco mais forte entre os ${totalTeams} times históricos do Brasileirão Lendário. ` +
    `O destaque do elenco é ${escapeHtml(standout.name)} (${escapeHtml(standout.pos.join('/'))}, ${standout.ovr} de OVR).`
  );

  if (clubComparison) {
    const { clubRank, clubTotal } = clubComparison;
    let clubPhrase;
    if (clubRank === 1) clubPhrase = `é o elenco mais forte do ${escapeHtml(team.club)} disponível no jogo`;
    else if (clubRank === clubTotal) clubPhrase = `é o elenco do ${escapeHtml(team.club)} com o OVR médio mais baixo entre os disponíveis no jogo`;
    else clubPhrase = `ocupa a ${ordinalPt(clubRank, 'f')} posição em OVR médio entre os ${clubTotal} elencos do ${escapeHtml(team.club)} disponíveis no jogo`;
    parts.push(`Entre os elencos do ${escapeHtml(team.club)} no Brasileirão Lendário, este ${clubPhrase}.`);
  }

  parts.push(
    `Escale a formação com o técnico ${escapeHtml(team.coach)} e dispute o Brasileirão ou a Copa do Brasil sozinho ou com amigos.`
  );

  return parts;
}

// Mesmos números, resumidos pro <meta name="description"> — a frase que
// aparece no snippet de busca. Mais forte que "Monte o X... técnico Y..."
// pra quem está comparando resultados no Google.
function renderMetaDescription(team, stats) {
  const { baseName, achievement } = parseTeamLabel(team.label);
  const { avgOvr, globalRank, totalTeams, standout } = stats;
  return `${baseName}${achievement ? ` (${achievement})` : ''}: OVR médio ${avgOvr}, ${ordinalPt(globalRank)} elenco mais forte de ${totalTeams} no Brasileirão Lendário. Destaque: ${standout.name} (${standout.ovr} OVR). Monte esse time e dispute o Brasileirão ou a Copa do Brasil.`;
}

function breadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  };
}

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

function renderTeamsIndexBody() {
  const sorted = [...TEAMS].sort((a, b) => b.year - a.year);
  const items = sorted.map(t => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a></li>`).join('\n      ');
  return `
    <header><nav aria-label="Trilha de navegação"><a href="/">Início</a> › <span>Times Históricos</span></nav></header>
    <main>
      <article>
        <h1>Times Históricos do Brasileirão Lendário</h1>
        <p>Os ${TEAMS.length} times históricos disponíveis pra montar no Brasileirão Lendário (1959-2026), com elenco completo de cada um.</p>
        <ul>
      ${items}
        </ul>
      </article>
    </main>`;
}

function renderTeamBody(team, stats) {
  const { baseName } = parseTeamLabel(team.label);
  const relatedSameClub = TEAMS.filter(t => t.club === team.club && t.id !== team.id).sort((a, b) => b.year - a.year);
  const sortedPlayers = [...team.players].sort((a, b) => POS_ORDER.indexOf(a.pos[0]) - POS_ORDER.indexOf(b.pos[0]));
  const rosterItems = sortedPlayers
    .map(p => `<li>${escapeHtml(p.name)} — ${escapeHtml(p.pos.join('/'))} — OVR ${p.ovr}</li>`)
    .join('\n          ');
  const relatedItems = relatedSameClub
    .slice(0, 12)
    .map(t => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a></li>`)
    .join('\n          ');
  const introParagraphs = renderIntro(team, stats).map(p => `<p>${p}</p>`).join('\n        ');

  return `
    <header><nav aria-label="Trilha de navegação"><a href="/">Início</a> › <a href="/times">Times Históricos</a> › <span>${escapeHtml(baseName)}</span></nav></header>
    <main>
      <article>
        <h1>${escapeHtml(team.label)}</h1>
        ${introParagraphs}
        <h2>Elenco completo</h2>
        <ul>
          ${rosterItems}
        </ul>
        ${relatedSameClub.length > 0 ? `<h2>Outros elencos do ${escapeHtml(team.club)}</h2>
        <ul>
          ${relatedItems}
        </ul>` : ''}
        <p><a href="/">Jogue com este time agora no Brasileirão Lendário →</a></p>
      </article>
    </main>`;
}

// Home ("/") — até aqui a única rota NUNCA coberta por este script: o
// servidor já sabia procurar dist/_prerender/index.html pra ela (ver
// server/index.ts), mas nada escrevia esse arquivo, então a home sempre
// caía na casca genérica (<div id="root"></div> vazio até o JS rodar).
// Pra quem não executa JS pesado — incluindo a revisão do Google AdSense,
// que bateu "tela sem conteúdo do editor" bem na URL raiz do site — isso
// aparecia como uma página sem texto nenhum. Mesmo texto do "Como Jogar",
// resumido, mais os números reais (quantidade de times) direto de TEAMS.
function renderHomeBody() {
  const items = HOW_TO_PLAY_STEPS
    .map(s => `<li><strong>${s.icon} ${escapeHtml(s.title)}.</strong> ${escapeHtml(s.text)}</li>`)
    .join('\n          ');
  return `
    <header><nav aria-label="Trilha de navegação"><span>Início</span></nav></header>
    <main>
      <article>
        <h1>Brasileirão Lendário</h1>
        <p>Simulador de futebol brasileiro grátis: monte seu elenco no draft com craques históricos de ${TEAMS.length} times do futebol brasileiro (1959-2026), escale a formação e dispute o Brasileirão (Série A/B) ou a Copa do Brasil — sozinho ou com amigos no multiplayer.</p>
        <h2>Como funciona</h2>
        <ol>
          ${items}
        </ol>
        <h2>Modos de jogo</h2>
        <ul>
          <li><strong>Brasileirão Lendário.</strong> Pontos corridos com Série A e Série B: 38 rodadas, acesso, rebaixamento e mata-mata de acesso. Com a janela do meio do ano dá pra trocar até dois jogadores, e as temporadas seguidas com o mesmo elenco viram uma dinastia.</li>
          <li><strong>Copa do Brasil Lendária.</strong> Mata-mata de 32 times, ida e volta, pênaltis e final em jogo único. O jogo guarda o seu recorde pessoal: até onde você já chegou e com qual time.</li>
          <li><strong>Brasileirão Atual.</strong> Os 20 clubes da Série A 2026 com os elencos reais. Todo dia sai uma missão nova a partir da tabela verdadeira, como tirar um time do Z4 a poucas rodadas do fim.</li>
          <li><strong>Modo Carreira.</strong> Assuma um dos 40 clubes da Série A e da Série B: orçamento, folha salarial, contratos, mercado de transferências, empréstimos, categoria de base, lesões e uma diretoria que cobra resultado.</li>
          <li><strong>Simulador do Brasileirão 2027.</strong> A Série A 2027 com os quatro que subiram da Série B e sem os quatro que caíram: simule as 38 rodadas jogo a jogo, ao vivo ou só o resultado, com classificação e artilharia.</li>
          <li><strong>Supercopa do dia.</strong> Um confronto por dia contra um time lendário, igual para todo mundo, com sequência de dias e ranking do dia. Domingo é dia de chefão.</li>
          <li><strong>Modo Livre.</strong> Crie o seu torneio: escolha os times de qualquer época, o formato (pontos corridos ou mata-mata) e o nome.</li>
          <li><strong>Jogar com amigos.</strong> Salas online, partida rápida com quem estiver online (X1, Brasileirão ou Copa) e desafio por link.</li>
        </ul>
        <h2>Times lendários</h2>
        <p>O acervo reúne campeões brasileiros, da Libertadores e da Copa do Brasil de 1959 a 2026, cada um com o elenco da época e o overall de cada jogador. Alguns exemplos:</p>
        <ul>
          ${TEAMS.filter(t => t.year !== 2026).slice(0, 12).map(t => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a></li>`).join('\n          ')}
        </ul>
        <p><a href="/times">Veja os ${TEAMS.length} times históricos disponíveis →</a></p>
        <p><a href="/como-jogar">Aprenda a jogar em detalhes →</a></p>
      </article>
    </main>`;
}

// Texto idêntico ao que já é mostrado dentro do app (InfoPage em
// src/content/ContentPages.jsx) — reaproveitado aqui, não reescrito, pra não
// divergir dos Termos/Privacidade reais com o tempo.
function renderComoJogarBody() {
  const items = HOW_TO_PLAY_STEPS
    .map(s => `<li><strong>${s.icon} ${escapeHtml(s.title)}.</strong> ${escapeHtml(s.text)}</li>`)
    .join('\n          ');
  return `
    <header><nav aria-label="Trilha de navegação"><a href="/">Início</a> › <span>Como Jogar</span></nav></header>
    <main>
      <article>
        <h1>Como Jogar o Brasileirão Lendário</h1>
        <ol>
          ${items}
        </ol>
        <p><a href="/">Jogar agora →</a></p>
      </article>
    </main>`;
}

function renderTermosBody() {
  return `
    <header><nav aria-label="Trilha de navegação"><a href="/">Início</a> › <span>Termos de Uso</span></nav></header>
    <main>
      <article>
        <h1>Termos de Uso</h1>
        <p><strong>Sobre o jogo.</strong> Brasileirão Lendário é um simulador de futebol gratuito, feito por fã, sem qualquer vínculo oficial com a CBF, clubes ou federações — os nomes de times e jogadores históricos aparecem em caráter editorial/homenagem, sem fins comerciais associados a essas marcas.</p>
        <p><strong>Sem apostas ou dinheiro real.</strong> Não há qualquer forma de aposta, prêmio em dinheiro ou compra dentro do jogo. É puramente entretenimento.</p>
        <p><strong>Sua conta.</strong> Você é responsável por manter sua senha em segurança. Pode excluir sua conta e todos os dados associados a qualquer momento, direto no painel de conta.</p>
        <p><strong>Modo multiplayer.</strong> Ao jogar com outras pessoas, espera-se conduta respeitosa. Não há moderação em tempo real do chat — use o bom senso.</p>
        <p><strong>Sem garantias.</strong> O serviço é fornecido "como está". Não garantimos disponibilidade ininterrupta nem ausência total de erros.</p>
        <p><strong>Mudanças.</strong> Estes termos podem ser atualizados conforme o jogo evolui.</p>
        <p>Dúvidas: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
      </article>
    </main>`;
}

function renderPrivacidadeBody() {
  return `
    <header><nav aria-label="Trilha de navegação"><a href="/">Início</a> › <span>Privacidade</span></nav></header>
    <main>
      <article>
        <h1>Política de Privacidade</h1>
        <p><strong>O que coletamos.</strong> Nome de usuário, email e senha (guardada só como hash, nunca em texto puro) ao criar conta; estatísticas de jogo (temporadas, gols, títulos etc.) associadas à sua conta; e o endereço IP das suas requisições, usado só pra limitar tentativas de login e evitar abuso — não pra rastreamento.</p>
        <p><strong>Armazenamento local.</strong> O progresso da partida em andamento e o token de login ficam salvos no seu próprio navegador (localStorage), não em nossos servidores.</p>
        <p><strong>Google Analytics.</strong> Usamos o Google Analytics pra entender, de forma agregada, como o site é usado (páginas vistas, eventos como criar conta ou completar uma temporada). Não vendemos nem compartilhamos seus dados pessoais com terceiros pra fins de publicidade.</p>
        <p><strong>Seus direitos.</strong> Você pode acessar, corrigir ou excluir seus dados a qualquer momento — a exclusão de conta (disponível no painel) apaga permanentemente seu registro do nosso banco de dados.</p>
        <p><strong>Menores de idade.</strong> O jogo não é direcionado especificamente a crianças menores de 13 anos.</p>
        <p>Dúvidas ou solicitações sobre seus dados: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
      </article>
    </main>`;
}

function renderContatoBody() {
  return `
    <header><nav aria-label="Trilha de navegação"><a href="/">Início</a> › <span>Contato</span></nav></header>
    <main>
      <article>
        <h1>Fala com a gente!</h1>
        <p>Esse jogo é feito por (e pra) quem ama futebol brasileiro — então toda ideia é bem-vinda:</p>
        <p><strong>🏟️ Quer que a gente adicione algum time histórico que falta?</strong> Manda os 20 atletas completos (titulares + reservas) do elenco que você quer ver no jogo, com posição de cada um — a gente confere e, se entrar, divulga aqui no site quem teve a ideia.</p>
        <p><strong>💡 Tem alguma sugestão, bug pra reportar ou só quer trocar uma ideia?</strong> Manda pra gente também — toda sugestão que vira novidade no jogo, o crédito é seu.</p>
        <p><a href="mailto:${CONTACT_EMAIL}">✉️ ${CONTACT_EMAIL}</a></p>
      </article>
    </main>`;
}

// Estilo do conteúdo pré-renderizado. Até o bundle do jogo carregar (na
// home ele é grande), a pessoa vê este HTML — sem estilo aparecia como um
// documento cru (fonte serifada padrão, links roxos). Mesmas cores e fontes
// do site (src/styles/tokens.css), tudo escopado em .pre: some sozinho
// quando o React monta e substitui o conteúdo do #root. O texto é o mesmo
// que o Google indexa (nada escondido).
const PRERENDER_CSS = `<style id="prerender-css">
html,body{margin:0;background:#F5F1E8;color:#0F1F17}
html[data-theme="dark"],html[data-theme="dark"] body{background:#101815;color:#F2F5F1}
.pre{box-sizing:border-box;max-width:760px;margin:0 auto;padding:20px 16px 56px;font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
.pre *{box-sizing:border-box}
.pre header nav{font:500 12px/1.4 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;opacity:.6;margin-bottom:28px}
.pre header nav a{color:inherit}
.pre h1{font:600 clamp(32px,6vw,48px)/1.1 Fraunces,Georgia,serif;letter-spacing:-.01em;margin:0 0 14px}
.pre h2{font:600 clamp(22px,4vw,28px)/1.2 Fraunces,Georgia,serif;margin:36px 0 12px}
.pre h3{font:600 18px/1.3 Fraunces,Georgia,serif;margin:24px 0 8px}
.pre p,.pre li{color:inherit;opacity:.88}
.pre ol,.pre ul{padding-left:22px;margin:0 0 16px}
.pre li{margin:0 0 8px}
.pre strong{opacity:1}
.pre a{color:#0F5132;text-decoration:underline;text-underline-offset:3px}
html[data-theme="dark"] .pre a{color:#8FD1A8}
.pre table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0 20px}
.pre th,.pre td{text-align:left;padding:8px 10px;border-bottom:1px solid rgba(27,36,32,.12)}
.pre img{max-width:100%;height:auto}
</style>`;

function patchHtml(template, { title, description, routePath, robots, ogImage, jsonLdBlocks, bodyHtml }) {
  const url = `${SITE_URL}${routePath}`;
  let out = template;
  out = out.replace(/<title>.*?<\/title>/s, `<title>${escapeHtml(title)}</title>`);
  out = out.replace(/<meta name="description"[^>]*content="[^"]*"[^>]*\/>/s, `<meta name="description" content="${escapeHtml(description)}" />`);
  out = out.replace(/<meta name="robots" content="[^"]*"\s*\/>/, `<meta name="robots" content="${robots}" />`);
  out = out.replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${url}" />`);
  out = out.replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  out = out.replace(/<meta property="og:description"[^>]*content="[^"]*"[^>]*\/>/s, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  out = out.replace(/<meta property="og:image" content="[^"]*"\s*\/>/, `<meta property="og:image" content="${ogImage}" />`);
  out = out.replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${url}" />`);
  out = out.replace(/<meta name="twitter:title" content="[^"]*"\s*\/>/, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
  out = out.replace(/<meta name="twitter:description"[^>]*content="[^"]*"[^>]*\/>/s, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  out = out.replace(/<meta name="twitter:image" content="[^"]*"\s*\/>/, `<meta name="twitter:image" content="${ogImage}" />`);
  // O bundle do peerjs (WebRTC do multiplayer) só é importado por App.jsx —
  // rota de conteúdo nunca baixa esse chunk (main.jsx decide isso ANTES de
  // importar qualquer um dos dois, ver src/main.jsx). Só que o Vite, ao
  // gerar dist/index.html, injeta um <link rel="modulepreload"> pra ele de
  // qualquer jeito (heurística conservadora: não sabe em build-time qual
  // branch do import() condicional vai rodar). Sem tirar essa dica aqui, o
  // navegador começa a baixar peerjs.js numa página de time mesmo sem
  // precisar dele nunca — inofensivo pro LCP (é baixa prioridade, não
  // bloqueia render) mas aparece como "JavaScript não usado" em qualquer
  // auditoria (Lighthouse etc.) e gasta banda à toa.
  out = out.replace(/<link rel="modulepreload"[^>]*peerjs[^>]*>\s*/i, '');
  // AdSense: só rota de conteúdo elegível E indexável (ver src/content/adsense.js).
  if (isAdEligiblePath(routePath) && !/noindex/i.test(robots)) {
    out = out.replace('</head>', `${adSenseScriptTag()}\n</head>`);
  }
  if (jsonLdBlocks?.length) {
    const scripts = jsonLdBlocks.map(obj => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`).join('\n');
    out = out.replace('</head>', `${scripts}\n</head>`);
  }
  out = out.replace('</head>', `${PRERENDER_CSS}
</head>`);
  out = out.replace('<div id="root"></div>', `<div id="root"><div class="pre">${bodyHtml}</div></div>`);
  return out;
}

function writeRoute(routePath, html) {
  const rel = routePath === '/' ? 'index.html' : `${routePath.replace(/^\//, '')}.html`;
  const outPath = path.join(DIST, '_prerender', rel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html);
}

function buildSitemap() {
  const urls = [
    { loc: '/', changefreq: 'weekly', priority: '1.0' },
    { loc: '/como-jogar', changefreq: 'monthly', priority: '0.8' },
    { loc: '/termos-de-uso', changefreq: 'monthly', priority: '0.3' },
    { loc: '/privacidade', changefreq: 'monthly', priority: '0.3' },
    { loc: '/contato', changefreq: 'monthly', priority: '0.5' },
    { loc: '/times', changefreq: 'monthly', priority: '0.6' },
    ...TEAMS.map(t => ({ loc: `/times/${t.id}`, changefreq: 'yearly', priority: '0.5' })),
  ];
  const body = urls
    .map(u => `  <url>\n    <loc>${SITE_URL}${u.loc}</loc>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

function main() {
  const templatePath = path.join(DIST, 'index.html');
  if (!fs.existsSync(templatePath)) {
    console.error('dist/index.html não existe — rode `vite build` antes deste script.');
    process.exit(1);
  }
  const template = fs.readFileSync(templatePath, 'utf8');

  let count = 0;

  writeRoute('/', patchHtml(template, {
    title: 'Brasileirão Lendário — Monte seu time com lendas do futebol brasileiro',
    description: `Simulador de futebol grátis: monte seu elenco com craques históricos de ${TEAMS.length} times do futebol brasileiro (1959-2026), escale a formação e dispute o Brasileirão (Série A/B), a Copa do Brasil ou o Desafio do Dia sozinho ou com amigos no multiplayer.`,
    routePath: '/',
    robots: 'index, follow',
    ogImage: `${SITE_URL}/og-image.png`,
    bodyHtml: renderHomeBody(),
  }));
  count++;

  const INFO_PAGES = [
    {
      routePath: '/como-jogar',
      title: 'Como Jogar — Brasileirão Lendário',
      description: 'Aprenda a jogar o Brasileirão Lendário: monte seu elenco no draft, escolha formação e capitão, e dispute o Brasileirão ou a Copa do Brasil.',
      bodyHtml: renderComoJogarBody(),
      breadcrumbName: 'Como Jogar',
    },
    {
      routePath: '/termos-de-uso',
      title: 'Termos de Uso — Brasileirão Lendário',
      description: 'Termos de uso do Brasileirão Lendário: simulador de futebol gratuito, sem apostas ou dinheiro real, feito por fã e sem vínculo oficial com clubes ou federações.',
      bodyHtml: renderTermosBody(),
      breadcrumbName: 'Termos de Uso',
    },
    {
      routePath: '/privacidade',
      title: 'Política de Privacidade — Brasileirão Lendário',
      description: 'Política de privacidade do Brasileirão Lendário: o que coletamos, como armazenamos e quais são seus direitos sobre seus dados.',
      bodyHtml: renderPrivacidadeBody(),
      breadcrumbName: 'Privacidade',
    },
    {
      routePath: '/contato',
      title: 'Contato — Brasileirão Lendário',
      description: 'Fale com o Brasileirão Lendário: sugira um time histórico, reporte um bug ou mande sua ideia pro jogo.',
      bodyHtml: renderContatoBody(),
      breadcrumbName: 'Contato',
    },
  ];

  for (const page of INFO_PAGES) {
    writeRoute(page.routePath, patchHtml(template, {
      title: page.title,
      description: page.description,
      routePath: page.routePath,
      robots: 'index, follow',
      ogImage: `${SITE_URL}/og-image.png`,
      jsonLdBlocks: [breadcrumbJsonLd([
        { name: 'Início', url: `${SITE_URL}/` },
        { name: page.breadcrumbName, url: `${SITE_URL}${page.routePath}` },
      ])],
      bodyHtml: page.bodyHtml,
    }));
    count++;
  }

  writeRoute('/times', patchHtml(template, {
    title: 'Times Históricos do Brasileirão — Brasileirão Lendário',
    description: `Os ${TEAMS.length} times históricos disponíveis pra montar no Brasileirão Lendário, com elenco completo de cada um.`,
    routePath: '/times',
    robots: 'index, follow',
    ogImage: `${SITE_URL}/og-image.png`,
    jsonLdBlocks: [breadcrumbJsonLd([
      { name: 'Início', url: `${SITE_URL}/` },
      { name: 'Times Históricos', url: `${SITE_URL}/times` },
    ])],
    bodyHtml: renderTeamsIndexBody(),
  }));
  count++;

  for (const team of TEAMS) {
    const routePath = `/times/${team.id}`;
    const title = `${team.label} — Elenco completo | Brasileirão Lendário`;
    const stats = computeTeamStats(team, TEAMS);
    const description = renderMetaDescription(team, stats);
    // Banner padrão 1200x630 em vez do escudo do clube: escudo sozinho fica
    // cortado/ilegível no card de preview (WhatsApp, Discord etc. recortam
    // pro formato 1.91:1), e divergia da home, que já usa esse banner.
    const ogImage = `${SITE_URL}/og-image.png`;
    writeRoute(routePath, patchHtml(template, {
      title,
      description,
      routePath,
      robots: 'index, follow',
      ogImage,
      jsonLdBlocks: [
        teamJsonLd(team),
        breadcrumbJsonLd([
          { name: 'Início', url: `${SITE_URL}/` },
          { name: 'Times Históricos', url: `${SITE_URL}/times` },
          { name: team.label, url: `${SITE_URL}${routePath}` },
        ]),
      ],
      bodyHtml: renderTeamBody(team, stats),
    }));
    count++;
  }

  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), buildSitemap());

  console.log(`generate-seo: ${count} páginas pré-renderizadas em dist/_prerender/, sitemap.xml atualizado (${TEAMS.length} times).`);
}

main();
