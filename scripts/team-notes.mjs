#!/usr/bin/env node
// Extrai as notas (de time e de jogador) dos dumps brasileirao_lendario_*.sql
// e grava src/data/team-notes.js, casando cada time do dump com o time do
// jogo (src/data/teams.js) por clube + ano (+ rótulo, se houver dois).
//
// As notas no dump estão sem acento ("Campeao", "Taca"). A grafia é
// corrigida por scripts/accents.mjs — só acentuação, nenhuma palavra trocada.
// Palavras que o dicionário não conhece ficam como estão e são listadas no
// fim (pra revisar o dicionário).
//
// Uso: node scripts/team-notes.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../src/data/teams.js';
import { fixAccents, unknownWords, noteAmbiguous, ambiguousWords } from './accents.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DUMPS = ['brasileirao_lendario_200.sql', 'brasileirao_lendario_100.sql'];

// Lê uma tupla SQL "(1,'a''b',NULL,...)" a partir de `i` (no "(").
function parseTuple(s, i) {
  const out = [];
  let j = i + 1;
  while (j < s.length) {
    while (s[j] === ' ' || s[j] === '\n' || s[j] === '\r') j++;
    if (s[j] === "'") {
      let v = '';
      j++;
      for (;;) {
        if (s[j] === "'" && s[j + 1] === "'") { v += "'"; j += 2; continue; }
        if (s[j] === '\\' && s[j + 1]) { v += s[j + 1]; j += 2; continue; }
        if (s[j] === "'") { j++; break; }
        v += s[j++];
      }
      out.push(v);
    } else {
      let k = j;
      while (s[k] !== ',' && s[k] !== ')') k++;
      const raw = s.slice(j, k).trim();
      out.push(raw === 'NULL' ? null : Number(raw));
      j = k;
    }
    while (s[j] === ' ') j++;
    if (s[j] === ',') { j++; continue; }
    if (s[j] === ')') return { values: out, end: j + 1 };
  }
  throw new Error('tupla SQL sem fim');
}

const norm = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function parseDump(file) {
  const s = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const teams = new Map();
  for (const m of s.matchAll(/INSERT INTO teams VALUES\s*\(/g)) {
    const { values } = parseTuple(s, m.index + m[0].length - 1);
    const [id, club, year, label, coach, , , notes] = values;
    teams.set(id, { id, club, year, label, coach, notes, players: [] });
  }
  for (const m of s.matchAll(/INSERT INTO players\s*\(([^)]*)\)\s*VALUES\s*\(/g)) {
    const cols = m[1].split(',').map(c => c.trim());
    const { values } = parseTuple(s, m.index + m[0].length - 1);
    const row = Object.fromEntries(cols.map((c, i) => [c, values[i]]));
    const t = teams.get(row.team_id);
    if (t) t.players.push({ name: row.name, starter: row.is_starter === 1, notes: row.notes });
  }
  return [...teams.values()];
}

function matchTeam(dumpTeam) {
  const cands = TEAMS.filter(t => norm(t.club) === norm(dumpTeam.club) && t.year === dumpTeam.year);
  if (cands.length <= 1) return cands[0] || null;
  const dl = norm(dumpTeam.label);
  return cands.find(t => norm(t.label) === dl) || cands.find(t => norm(t.coach) === norm(dumpTeam.coach)) || null;
}

const result = {};
const unmatched = [];
for (const file of DUMPS) {
  if (!fs.existsSync(path.join(ROOT, file))) continue;
  for (const dt of parseDump(file)) {
    const team = matchTeam(dt);
    if (!team) { unmatched.push(`${file}: ${dt.label}`); continue; }
    if (result[team.id]) continue; // o dump maior tem prioridade
    const names = new Map(team.players.map(p => [norm(p.name), p.name]));
    const players = {};
    for (const p of dt.players) {
      const gameName = names.get(norm(p.name));
      if (gameName && p.notes && p.notes.trim()) players[gameName] = fixAccents(p.notes.trim());
    }
    if (dt.notes) noteAmbiguous(dt.notes); dt.players.forEach(p => p.notes && noteAmbiguous(p.notes));
    const note = dt.notes && dt.notes.trim() ? fixAccents(dt.notes.trim()) : null;
    if (note || Object.keys(players).length) result[team.id] = { note, players };
  }
}

const header = `// GERADO por scripts/team-notes.mjs a partir de brasileirao_lendario_*.sql.
// Não editar à mão: corrija o dump (ou scripts/accents.mjs) e rode de novo.
// Notas de time e de jogador, só com a acentuação corrigida.
`;
fs.writeFileSync(path.join(ROOT, 'src/data/team-notes.js'), `${header}export const TEAM_NOTES = ${JSON.stringify(result, null, 1)};\n`);

const playerNotes = Object.values(result).reduce((n, t) => n + Object.keys(t.players).length, 0);
console.log(`team-notes: ${Object.keys(result).length} times com nota, ${playerNotes} notas de jogador.`);
if (unmatched.length) console.log(`sem time correspondente no jogo (${unmatched.length}):\n  ${unmatched.join('\n  ')}`);
const unk = unknownWords();
console.log('AMBIG: ' + ambiguousWords().join(' '));
if (unk.length) console.log(`palavras sem acento conferido (${unk.length}): ${unk.slice(0, 2000).join(' ')}`);
