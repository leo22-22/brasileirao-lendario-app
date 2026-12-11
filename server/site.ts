// Front-end buildado: arquivos estáticos + páginas pré-renderizadas + 404.
// Separado do index.ts pra dar pra testar sem banco de dados
// (scripts/seo-checklist.mjs monta isto num express "limpo").
import path from 'path';
import fs from 'fs';
import express from 'express';

// Rotas que o próprio app (SPA) trata sem página pré-renderizada: a home (o
// jogo inteiro roda em "/"; convites usam ?join= / ?desafio=) e o ranking.
// Qualquer outro caminho sem arquivo em _prerender é 404 DE VERDADE (status
// 404 + página própria). Antes caía no index.html com status 200 ("soft
// 404"), que o Google trata como página vazia/de baixo valor.
export const SPA_ROUTES = new Set(['/', '/ranking']);
export const LIVE_ROUTE = /^\/(s|overlay)(\/[A-Za-z0-9]{1,12})?$/;

export function mountSite(app: express.Express, distPath: string) {
  // `index: false`: sem isso o express.static respondia `/` com o
  // dist/index.html vazio e a home pré-renderizada nunca era servida.
  app.use(express.static(distPath, { index: false }));

  // scripts/generate-seo.mjs escreve dist/_prerender/{rota}.html (title,
  // description, OG, JSON-LD e o texto completo já no HTML).
  const prerenderDir = path.join(distPath, '_prerender');
  app.get('*', (req, res) => {
    const cleanPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
    const routePath = cleanPath === '/' ? 'index' : cleanPath.replace(/^\/+/, '');
    const prerenderedFile = path.join(prerenderDir, `${routePath}.html`);
    if (prerenderedFile.startsWith(prerenderDir + path.sep) && routePath !== '404' && fs.existsSync(prerenderedFile)) {
      return res.sendFile(prerenderedFile);
    }
    if (SPA_ROUTES.has(cleanPath)) {
      return res.sendFile(path.join(distPath, 'index.html'));
    }
    // Live: /s/CODIGO (celular do espectador) e /overlay/CODIGO (OBS). Telas
    // de uso, sem conteúdo pra busca: o app trata, e nunca entram no índice.
    if (LIVE_ROUTE.test(cleanPath)) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      const liveHtml = path.join(distPath, 'live.html'); // bundle leve, sem o jogo
      return res.sendFile(fs.existsSync(liveHtml) ? liveHtml : path.join(distPath, 'index.html'));
    }
    const notFound = path.join(prerenderDir, '404.html');
    res.status(404);
    if (fs.existsSync(notFound)) return res.sendFile(notFound);
    res.type('text/plain').send('Página não encontrada.');
  });
}
