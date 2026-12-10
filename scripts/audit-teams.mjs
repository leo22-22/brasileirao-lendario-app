#!/usr/bin/env node
// Lista quais páginas /times/:id passam no critério de conteúdo único
// (MIN_UNIQUE_WORDS palavras escritas sobre aquele time — ver auditTeams em
// scripts/lib/team-content.mjs). Quem não passa sai como noindex,follow e
// fica fora do sitemap (scripts/generate-seo.mjs usa a mesma função).
//
// Uso: node scripts/audit-teams.mjs [--csv]
import { TEAMS } from '../src/data/teams.js';
import { auditTeams, MIN_UNIQUE_WORDS } from './lib/team-content.mjs';

const audit = auditTeams();
const rows = TEAMS.map(t => ({ id: t.id, label: t.label, ...audit.get(t.id) })).sort((a, b) => b.words - a.words);
if (process.argv.includes('--csv')) {
  console.log('id;time;palavras_unicas;indexa');
  for (const r of rows) console.log(`${r.id};${r.label};${r.words};${r.pass ? 'sim' : 'nao'}`);
} else {
  const pass = rows.filter(r => r.pass);
  console.log(`Critério: ${MIN_UNIQUE_WORDS} palavras de texto único.`);
  console.log(`Passam: ${pass.length} de ${rows.length}. Ficam noindex: ${rows.length - pass.length}.\n`);
  for (const r of rows) console.log(`${r.pass ? 'INDEX  ' : 'noindex'}  ${String(r.words).padStart(4)}  ${r.id.padEnd(28)} ${r.label}`);
}
