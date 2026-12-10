// Conteúdo das páginas /times/:id — montado SÓ com dado que já existe:
//  - src/data/teams.js: clube, ano, rótulo/conquista, técnico, elenco, posição,
//    overall (e idade, quando houver);
//  - src/data/team-notes.js: notas de time e de jogador do dump
//    brasileirao_lendario_*.sql (ver scripts/team-notes.mjs).
// Nenhum fato histórico é escrito aqui. Seções sem dado ficam de fora.
// As comparações são aritmética sobre os overalls do jogo e são apresentadas
// como tal.
//
// auditTeams() mede quanto texto ÚNICO cada página tem (ver a explicação lá)
// — é o critério de index/noindex e de entrada no sitemap.
import { TEAMS } from '../../src/data/teams.js';
import { TEAM_NOTES } from '../../src/data/team-notes.js';
import { CLUB_STADIUMS } from '../../src/data/info-content.js';

export const MIN_UNIQUE_WORDS = 400;

const POS_ORDER = ['GOL', 'LD', 'ZAG', 'LE', 'VOL', 'MC', 'MD', 'ME', 'MEI', 'PD', 'ATA', 'PE'];
const POS_NAME = {
  GOL: 'goleiro', LD: 'lateral-direito', ZAG: 'zagueiro', LE: 'lateral-esquerdo', VOL: 'volante',
  MC: 'meio-campista', MD: 'meia pela direita', ME: 'meia pela esquerda', MEI: 'meia', PD: 'ponta-direita',
  PE: 'ponta-esquerda', ATA: 'atacante',
};
const SECTOR = { GOL: 'gol', LD: 'def', ZAG: 'def', LE: 'def', VOL: 'mei', MC: 'mei', MD: 'mei', ME: 'mei', MEI: 'mei', PD: 'ata', PE: 'ata', ATA: 'ata' };
const SECTOR_NAME = { def: 'defesa', mei: 'meio-campo', ata: 'ataque' };

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const r1 = (n) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
const avg = (xs) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);

export function parseTeamLabel(label) {
  const m = label.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  return m ? { baseName: m[1], achievement: m[2] } : { baseName: label, achievement: null };
}
export const teamAvg = (t) => avg(t.players.map(p => p.ovr));
const starters = (t) => t.players.slice(0, 11);
const bench = (t) => t.players.slice(11);
const sectorAvg = (t, sec) => {
  const ps = starters(t).filter(p => SECTOR[p.pos[0]] === sec);
  return ps.length ? avg(ps.map(p => p.ovr)) : null;
};
const decadeOf = (y) => Math.floor(y / 10) * 10;
const ordinal = (n, f) => `${n}${f ? 'ª' : 'º'}`;

// Notas: só as que ajudam (nota curta e genérica tipo "Elenco lendário."
// não conta) — ver também a contagem de frases repetidas em auditTeams().
function notesOf(team) {
  const n = TEAM_NOTES[team.id];
  if (!n) return { note: null, players: {} };
  const players = {};
  for (const [name, txt] of Object.entries(n.players || {})) {
    if (txt && txt.split(/\s+/).length >= 4) players[name] = txt;
  }
  return { note: n.note, players };
}

// Desenho dos titulares pela posição principal de cada um (D-M-A). É o
// arranjo que o jogo usa, não a escalação histórica oficial.
function shapeOf(team) {
  const c = { def: 0, mei: 0, ata: 0 };
  for (const p of starters(team)) { const s = SECTOR[p.pos[0]]; if (s !== 'gol') c[s]++; }
  return `${c.def}-${c.mei}-${c.ata}`;
}

let GLOBAL = null;
function globals() {
  if (GLOBAL) return GLOBAL;
  const ranked = [...TEAMS].map(t => ({ t, a: teamAvg(t) })).sort((x, y) => y.a - x.a);
  const sectorMeans = {};
  for (const sec of ['def', 'mei', 'ata', 'gol']) sectorMeans[sec] = avg(TEAMS.map(t => sectorAvg(t, sec)).filter(x => x != null));
  GLOBAL = { ranked, sectorMeans };
  return GLOBAL;
}

function compareSentence(diff) {
  if (diff >= 2) return 'bem acima';
  if (diff >= 0.7) return 'acima';
  if (diff > -0.7) return 'na média';
  if (diff > -2) return 'abaixo';
  return 'bem abaixo';
}

// Corpo da página (dentro de <article>). relatedArticles: [{href,title}].
export function teamArticleHtml(team, { relatedArticles = [] } = {}) {
  const { baseName, achievement } = parseTeamLabel(team.label);
  const { ranked, sectorMeans } = globals();
  const notes = notesOf(team);
  const a = teamAvg(team);
  const globalRank = ranked.findIndex(x => x.t.id === team.id) + 1;
  const parts = [];

  parts.push(`<h1>${escapeHtml(team.label)}</h1>`);
  const facts = [
    `Temporada: ${team.year}`,
    team.coach ? `Técnico: ${escapeHtml(team.coach)}` : null,
    achievement ? `Conquista: ${escapeHtml(achievement)}` : null,
    CLUB_STADIUMS[team.club] ? `Estádio do clube hoje: ${escapeHtml(CLUB_STADIUMS[team.club])}` : null,
  ].filter(Boolean);
  parts.push(`<p class="pre-meta">${facts.join(' · ')}</p>`);

  if (notes.note) {
    parts.push(`<h2>O time</h2>`);
    parts.push(`<p>${escapeHtml(notes.note)}</p>`);
  }

  // Escalação-base
  const xi = [...starters(team)].sort((x, y) => POS_ORDER.indexOf(x.pos[0]) - POS_ORDER.indexOf(y.pos[0]));
  parts.push(`<h2>Escalação-base no jogo (${shapeOf(team)})</h2>`);
  parts.push(`<p>Estes são os onze titulares do ${escapeHtml(baseName)} no Brasileirão Lendário, organizados pela posição principal de cada um. O desenho ${shapeOf(team)} é o arranjo que o jogo monta a partir dessas posições, não necessariamente o esquema tático usado na época.</p>`);
  parts.push(`<table><thead><tr><th>Posição</th><th>Jogador</th><th>OVR</th></tr></thead><tbody>${xi.map(p => `<tr><td>${p.pos.join('/')}</td><td>${escapeHtml(p.name)}</td><td>${p.ovr}</td></tr>`).join('')}</tbody></table>`);

  // Notas dos titulares
  const xiNotes = xi.filter(p => notes.players[p.name]);
  if (xiNotes.length) {
    parts.push(`<h2>Quem é quem entre os titulares</h2>`);
    parts.push(`<ul>${xiNotes.map(p => `<li><strong>${escapeHtml(p.name)}</strong> (${POS_NAME[p.pos[0]] || p.pos[0]}, OVR ${p.ovr}): ${escapeHtml(notes.players[p.name])}</li>`).join('')}</ul>`);
  }

  // Destaques: 3 maiores overalls do elenco inteiro
  const top = [...team.players].sort((x, y) => y.ovr - x.ovr).slice(0, 3);
  parts.push(`<h2>Destaques do elenco</h2>`);
  parts.push(`<p>Pelos overalls do jogo, os três nomes mais fortes deste elenco são ${top.map(p => `${escapeHtml(p.name)} (${p.ovr})`).join(', ').replace(/, ([^,]*)$/, ' e $1')}. ${top[0].ovr - top[2].ovr <= 1 ? 'A diferença entre eles é mínima.' : `${escapeHtml(top[0].name)} abre vantagem sobre o resto do grupo.`}</p>`);
  const withAge = team.players.filter(p => p.age);
  if (withAge.length >= 11) {
    const ag = avg(withAge.map(p => p.age));
    const young = [...withAge].sort((x, y) => x.age - y.age)[0];
    const old = [...withAge].sort((x, y) => y.age - x.age)[0];
    parts.push(`<p>A média de idade do elenco é de ${r1(ag)} anos. O mais novo é ${escapeHtml(young.name)}, com ${young.age}, e o mais experiente é ${escapeHtml(old.name)}, com ${old.age}.</p>`);
  }

  // Força por setor (titulares) vs. média de todos os elencos do jogo
  const sectors = ['def', 'mei', 'ata'].map(sec => ({ sec, v: sectorAvg(team, sec), m: sectorMeans[sec] })).filter(x => x.v != null);
  if (sectors.length === 3) {
    const best = [...sectors].sort((x, y) => (y.v - y.m) - (x.v - x.m))[0];
    parts.push(`<h2>Força por setor</h2>`);
    parts.push(`<p>Comparando a média dos titulares de cada setor com a média de todos os ${TEAMS.length} elencos do jogo: ${sectors.map(s => `${SECTOR_NAME[s.sec]} ${r1(s.v)} (${compareSentence(s.v - s.m)} da média de ${r1(s.m)})`).join('; ')}. O setor que mais se destaca é ${best.sec === 'mei' ? 'o' : 'a'} ${SECTOR_NAME[best.sec]}.</p>`);
  }

  // Banco
  const bn = bench(team);
  if (bn.length) {
    parts.push(`<h2>Banco de reservas</h2>`);
    parts.push(`<ul>${bn.map(p => `<li><strong>${escapeHtml(p.name)}</strong> (${p.pos.join('/')}, OVR ${p.ovr})${notes.players[p.name] ? `: ${escapeHtml(notes.players[p.name])}` : ''}</li>`).join('')}</ul>`);
  }

  // Comparação: mesmo clube
  const club = TEAMS.filter(t => t.club === team.club).map(t => ({ t, a: teamAvg(t) })).sort((x, y) => y.a - x.a);
  parts.push(`<h2>Comparação com outros elencos</h2>`);
  parts.push(`<p>Com overall médio de ${r1(a)}, este é o ${ordinal(globalRank)} elenco mais forte entre os ${TEAMS.length} do jogo.</p>`);
  if (club.length > 1) {
    const cr = club.findIndex(x => x.t.id === team.id) + 1;
    parts.push(`<h3>Outros times do ${escapeHtml(team.club)}</h3>`);
    parts.push(`<p>O jogo tem ${club.length} elencos do ${escapeHtml(team.club)}; este fica em ${ordinal(cr)} lugar em overall médio entre eles.</p>`);
    parts.push(`<table><thead><tr><th>Elenco</th><th>Técnico</th><th>OVR médio</th><th>Destaque</th></tr></thead><tbody>${club.map(({ t, a: ta }) => {
      const st = [...t.players].sort((x, y) => y.ovr - x.ovr)[0];
      const name = t.id === team.id ? `<strong>${escapeHtml(t.label)}</strong>` : `<a href="/times/${t.id}">${escapeHtml(t.label)}</a>`;
      return `<tr><td>${name}</td><td>${escapeHtml(t.coach || '-')}</td><td>${r1(ta)}</td><td>${escapeHtml(st.name)} (${st.ovr})</td></tr>`;
    }).join('')}</tbody></table>`);
  }
  // Mesma década
  const dec = decadeOf(team.year);
  const era = TEAMS.filter(t => decadeOf(t.year) === dec).map(t => ({ t, a: teamAvg(t) })).sort((x, y) => y.a - x.a);
  if (era.length > 2) {
    const er = era.findIndex(x => x.t.id === team.id) + 1;
    const neighbors = era.filter(x => x.t.id !== team.id && x.t.club !== team.club).slice(0, 5);
    parts.push(`<h3>Times da década de ${dec}</h3>`);
    parts.push(`<p>Entre os ${era.length} elencos da década de ${dec} no jogo, este é o ${ordinal(er)} em overall médio. Os mais fortes de outros clubes no mesmo período são:</p>`);
    parts.push(`<ul>${neighbors.map(({ t, a: ta }) => `<li><a href="/times/${t.id}">${escapeHtml(t.label)}</a>, OVR médio ${r1(ta)}</li>`).join('')}</ul>`);
  }

  if (relatedArticles.length) {
    parts.push(`<h2>Leia também</h2>`);
    parts.push(`<ul>${relatedArticles.map(x => `<li><a href="${x.href}">${escapeHtml(x.title)}</a></li>`).join('')}</ul>`);
  }

  parts.push(`<p><em>O overall (OVR) é a força do jogador no simulador, uma avaliação editorial do jogo, não uma estatística oficial. <a href="/sobre">Saiba como funciona</a>.</em></p>`);
  parts.push(`<p><a class="pre-cta" href="/">Jogar o Brasileirão Lendário</a></p>`);
  return parts.join('\n        ');
}

export function teamMetaDescription(team) {
  const { baseName, achievement } = parseTeamLabel(team.label);
  const notes = notesOf(team);
  const top = [...team.players].sort((x, y) => y.ovr - x.ovr).slice(0, 3).map(p => p.name).join(', ');
  const head = `${baseName}${achievement ? ` (${achievement})` : ''}${team.coach ? `, de ${team.coach}` : ''}`;
  const body = notes.note ? ` ${notes.note}` : '';
  const out = `${head}:${body} Escalação, elenco completo e destaques (${top}).`;
  return out.length > 300 ? `${out.slice(0, 297)}...` : out;
}

// Texto ÚNICO de cada página. Passo a passo:
//  1. pega só a prosa (<p>, <li>) do artigo — tabelas e títulos não contam;
//  2. quebra em frases e "mascara" cada uma: números, nomes de jogadores,
//     clubes e técnicos viram marcadores;
//  3. frase cuja máscara aparece em mais de 3 times é modelo (texto de
//     template, ou nota genérica repetida) e não conta;
//  4. soma as palavras das frases que sobram.
// Resultado: palavras escritas especificamente sobre aquele time.
let AUDIT = null;
export function auditTeams() {
  if (AUDIT) return AUDIT;
  const names = new Set();
  for (const t of TEAMS) {
    names.add(t.club); if (t.coach) names.add(t.coach); names.add(parseTeamLabel(t.label).baseName);
    const ach = parseTeamLabel(t.label).achievement; if (ach) names.add(ach);
    for (const p of t.players) names.add(p.name);
  }
  const nameList = [...names].filter(n => n && n.length > 1).sort((x, y) => y.length - x.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const nameRe = new RegExp(`(${nameList.join('|')})`, 'g');
  const sentencesOf = (html) => {
    const prose = (html.match(/<(p|li)[^>]*>[\s\S]*?<\/\1>/g) || []).join(' ');
    const text = prose.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ');
    return text.split(/(?<=[.!?:;])\s+/).map(s => s.trim()).filter(Boolean);
  };
  const mask = (s) => s.replace(nameRe, '§').replace(/\d+([.,]\d+)?/g, '#').toLowerCase().replace(/\s+/g, ' ');
  const perTeam = TEAMS.map(t => ({ t, sents: sentencesOf(teamArticleHtml(t)) }));
  const freq = new Map();
  for (const { sents } of perTeam) {
    for (const m of new Set(sents.map(mask))) freq.set(m, (freq.get(m) || 0) + 1);
  }
  AUDIT = new Map();
  for (const { t, sents } of perTeam) {
    const unique = sents.filter(s => (freq.get(mask(s)) || 0) <= 3);
    const words = unique.join(' ').split(/\s+/).filter(w => /[A-Za-zÀ-ÿ]/.test(w)).length;
    AUDIT.set(t.id, { words, pass: words >= MIN_UNIQUE_WORDS });
  }
  return AUDIT;
}

export function isTeamIndexable(id) {
  return auditTeams().get(id)?.pass === true;
}
