// Artigos em src/content/articles/*.md (ver o README.md de lá).
// Front matter simples (chave: valor) + Markdown básico -> HTML.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEAMS } from '../../src/data/teams.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'content', 'articles');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(s) {
  return esc(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => `<a href="${href.replace(/"/g, '')}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

export function markdownToHtml(md) {
  const out = [];
  let para = [];
  let list = null; // { tag, items }
  let table = null; // linhas de células
  const flushTable = () => {
    if (!table) return;
    const rows = table.filter(r => !r.every(c => /^:?-{2,}:?$/.test(c)));
    const [head, ...body] = rows;
    out.push(`<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    table = null;
  };
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; } };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('<!--')) continue;
    if (!line) { flushPara(); flushList(); flushTable(); continue; }
    if (line.startsWith('|')) {
      flushPara(); flushList();
      (table ||= []).push(line.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      continue;
    }
    flushTable();
    let m;
    if ((m = line.match(/^(#{2,3})\s+(.*)$/))) {
      flushPara(); flushList();
      const lvl = m[1].length;
      out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`);
    } else if ((m = line.match(/^[-*]\s+(.*)$/)) || (m = line.match(/^\d+\.\s+(.*)$/))) {
      flushPara();
      const tag = /^\d/.test(line) ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(m[1]);
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      flushPara(); flushList();
      out.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`);
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara(); flushList(); flushTable();
  return out.join('\n        ');
}

function parseFrontMatter(src, file) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file}: sem front matter`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^".*"$/.test(v)) v = v.slice(1, -1);
    meta[kv[1]] = v;
  }
  return { meta, body: m[2] };
}

const wordCount = (html) => html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(w => /[A-Za-zÀ-ÿ0-9]/.test(w)).length;

// includeDrafts: só pra pré-visualização local (SEO_PREVIEW_DRAFTS=1).
export function loadArticles({ includeDrafts = false } = {}) {
  if (!fs.existsSync(DIR)) return [];
  const teamIds = new Set(TEAMS.map(t => t.id));
  const list = [];
  for (const f of fs.readdirSync(DIR)) {
    if (!f.endsWith('.md') || f.toLowerCase() === 'readme.md') continue;
    const { meta, body } = parseFrontMatter(fs.readFileSync(path.join(DIR, f), 'utf8'), f);
    for (const k of ['title', 'slug', 'description', 'date', 'author']) {
      if (!meta[k]) throw new Error(`${f}: falta "${k}" no front matter`);
    }
    const draft = meta.draft !== 'false';
    if (draft && !includeDrafts) continue;
    const teams = (meta.teams || '').split(',').map(s => s.trim()).filter(Boolean);
    const bad = teams.filter(id => !teamIds.has(id));
    if (bad.length) console.warn(`[artigos] ${f}: ids de time inexistentes: ${bad.join(', ')}`);
    const html = markdownToHtml(body);
    const words = wordCount(html);
    if (!draft && words < 800) console.warn(`[artigos] ${f}: publicado com só ${words} palavras (mínimo combinado: 800).`);
    if (!draft && /\[(PREENCHER|conferir)/i.test(body)) console.warn(`[artigos] ${f}: publicado com marcação [PREENCHER]/[conferir] no texto.`);
    list.push({
      file: f, draft, html, words,
      title: meta.title, slug: meta.slug, description: meta.description,
      date: meta.date, updated: meta.updated || meta.date, author: meta.author,
      teams: teams.filter(id => teamIds.has(id)),
    });
  }
  return list.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

export function formatDatePt(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  return `${d} de ${meses[m - 1]} de ${y}`;
}
