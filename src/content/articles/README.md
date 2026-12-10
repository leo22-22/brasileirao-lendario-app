# Artigos

Cada arquivo `.md` desta pasta vira uma página em `/artigos/<slug>`
(pré-renderizada por `scripts/generate-seo.mjs`).

Front matter (entre `---`):

| campo         | obrigatório | o que é |
|---------------|-------------|---------|
| `title`       | sim | título (vira o `<h1>` e o `<title>`) |
| `slug`        | sim | endereço: `/artigos/<slug>` |
| `description` | sim | resumo de 120–160 caracteres (meta description) |
| `date`        | sim | data de publicação, `AAAA-MM-DD` |
| `updated`     | não | data da última revisão, `AAAA-MM-DD` |
| `author`      | sim | nome do autor |
| `teams`       | não | ids de `src/data/teams.js` citados (lista separada por vírgula) |
| `draft`       | sim | `true` = NÃO publica (não gera página nem entra no sitemap) |

**Regra:** só troque `draft: true` por `draft: false` depois de escrever o
texto final e conferir os fatos. Mínimo de 800 palavras.

Pra revisar um rascunho no navegador antes de publicar:
`SEO_PREVIEW_DRAFTS=1 npm run build` gera os rascunhos com `noindex` (não
faça deploy desse build).

Markdown aceito: `## subtítulo`, `### subtítulo`, parágrafos, listas com `-`
ou `1.`, `**negrito**`, `*itálico*`, `[link](/times/santos1962)` e `> citação`.
Linhas que começam com `<!--` são comentários e não aparecem.
