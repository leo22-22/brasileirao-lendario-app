// Google AdSense: o script só entra nas páginas de CONTEÚDO (texto editorial),
// nunca nas telas do jogo. Motivo: a recusa de 2026-12-09 foi "anúncios em
// telas sem conteúdo do editor" — draft, partida, lobby, modais e login não
// têm texto de editor, então anúncio ali é exatamente o que a política proíbe.
//
// A home ("/") fica DE FORA de propósito: é a mesma URL do jogo (o draft, a
// partida e os modais rodam em "/" sem trocar de rota), e um script carregado
// ali continuaria ativo — com anúncios automáticos — durante a partida. A
// verificação do site continua pela meta tag google-adsense-account do
// index.html, que fica em todas as páginas.
//
// Usado em dois lugares, com a MESMA regra:
//  - scripts/generate-seo.mjs: põe o <script> no <head> do HTML
//    pré-renderizado das rotas elegíveis (quem não roda JS também vê);
//  - src/content/ContentApp.jsx (useAdSense): garante o script no load
//    "frio" das rotas de conteúdo. O bundle do jogo (App.jsx) nunca chama.
// Página marcada como noindex também não recebe anúncio: página que nem o
// Google quer indexar é "conteúdo de baixo valor" por definição.

export const ADSENSE_CLIENT = 'ca-pub-3664780783074411';
export const ADSENSE_SRC = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`;

const EXACT = new Set(['/como-jogar', '/times', '/artigos']);
const PREFIXES = ['/times/', '/artigos/'];

export function isAdEligiblePath(pathname) {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (EXACT.has(p)) return true;
  return PREFIXES.some(pre => p.startsWith(pre) && p.length > pre.length);
}

export function adSenseScriptTag() {
  return `<script async src="${ADSENSE_SRC}" crossorigin="anonymous"></script>`;
}

// Só no navegador. Idempotente: não injeta duas vezes (o HTML pré-renderizado
// já pode ter trazido o script no <head>).
export function loadAdSense(doc = document) {
  if (doc.querySelector('script[src*="pagead2.googlesyndication.com"]')) return false;
  const robots = doc.querySelector('meta[name="robots"]')?.getAttribute('content') || '';
  if (/noindex/i.test(robots)) return false;
  const s = doc.createElement('script');
  s.async = true;
  s.src = ADSENSE_SRC;
  s.crossOrigin = 'anonymous';
  doc.head.appendChild(s);
  return true;
}
