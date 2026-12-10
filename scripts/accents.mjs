// Recoloca acentos em texto em português que foi gravado sem acento
// ("Campeao da Taca Brasil" -> "Campeão da Taça Brasil"). Só mexe na
// acentuação: cada palavra só é trocada por uma forma que, sem acento, é
// idêntica a ela. Fontes, em ordem:
//  1. MANUAL — palavras conferidas à mão (inclui as ambíguas resolvidas);
//  2. vocabulário acentuado do próprio projeto (textos do src/ e nomes de
//     jogadores de src/data/teams.js), quando a forma sem acento não aparece
//     sozinha no vocabulário (senão é ambígua e fica como está);
//  3. regras de terminação (-cao -> -ção, -coes -> -ções, ...).
// Palavras ambíguas de verdade (e/é, esta/está, da/dá, pais/país...) só
// mudam se estiverem em MANUAL ou em AMBIGUOUS_CONTEXT.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const strip = (w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '');

import { MANUAL, KEEP } from './accents-dict.mjs';

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx?|md)$/.test(e.name) && !/team-notes\.js$/.test(e.name)) out.push(p);
  }
  return out;
}

let VOCAB = null; // sem-acento(lower) -> { forms: Map(forma -> n), plain: n }
function vocab() {
  if (VOCAB) return VOCAB;
  VOCAB = new Map();
  for (const f of walk(path.join(ROOT, 'src'))) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const w of txt.match(/[A-Za-zÀ-ÿ]+/g) || []) {
      const lw = w.toLowerCase();
      const key = strip(lw);
      if (!VOCAB.has(key)) VOCAB.set(key, { forms: new Map(), plain: 0 });
      const v = VOCAB.get(key);
      if (lw === key) v.plain++;
      else v.forms.set(lw, (v.forms.get(lw) || 0) + 1);
    }
  }
  return VOCAB;
}

const RULES = [
  [/coes$/, 'ções'], [/cao$/, 'ção'], [/soes$/, 'sões'], [/sao$/, 'são'],
  [/goes$/, 'gões'], [/gao$/, 'gão'], [/oes$/, 'ões'],
  [/ancia$/, 'ância'], [/encia$/, 'ência'], [/avel$/, 'ável'], [/ivel$/, 'ível'],
  [/issimo$/, 'íssimo'], [/issima$/, 'íssima'], [/ico$/, null],
];

const seenUnknown = new Set();

function matchCase(src, repl) {
  if (src === src.toUpperCase() && src.length > 1) return repl.toUpperCase();
  if (src[0] === src[0].toUpperCase()) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

export function fixWord(w) {
  const lw = w.toLowerCase();
  if (lw !== strip(lw)) return w; // já tem acento
  if (KEEP.has(lw)) return w;
  if (MANUAL[lw]) return matchCase(w, MANUAL[lw]);
  const v = vocab().get(lw);
  if (v && v.forms.size && v.plain === 0) {
    const best = [...v.forms.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return matchCase(w, best);
  }
  for (const [re, rep] of RULES) {
    if (rep && re.test(lw) && lw.length > 4) return matchCase(w, lw.replace(re, rep));
  }
  if (!v || (v.plain === 0 && !v.forms.size)) seenUnknown.add(lw);
  return w;
}

export function fixAccents(text) {
  return text.replace(/[A-Za-zÀ-ÿ]+/g, fixWord);
}

export function unknownWords() {
  return [...seenUnknown].sort();
}

// Diagnóstico: palavras presentes no texto cuja forma sem acento também
// existe sozinha no vocabulário (ambíguas) — pra revisar à mão.
const seenAmbiguous = new Map();
export function noteAmbiguous(text) {
  for (const w of text.match(/[A-Za-zÀ-ÿ]+/g) || []) {
    const lw = w.toLowerCase();
    if (lw !== strip(lw) || KEEP.has(lw) || MANUAL[lw]) continue;
    const v = vocab().get(lw);
    if (v && v.forms.size && v.plain > 0) seenAmbiguous.set(lw, [...v.forms.keys()].join('/'));
  }
}
export function ambiguousWords() { return [...seenAmbiguous.entries()].map(([k, v]) => `${k}(${v})`).sort(); }
