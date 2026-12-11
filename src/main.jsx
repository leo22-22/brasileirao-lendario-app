import React from 'react'
import ReactDOM from 'react-dom/client'
import { TEAMS } from './data/teams.js'
import { INFO_ROUTES } from './data/info-content.js'
import './styles/tokens.css'
import './ui/ui.css'
import { applyToDocument } from './streamer/prefs.js'

// Code splitting real: rotas de conteúdo (índice de times, time individual,
// institucionais) baixam um bundle PRÓPRIO e pequeno (src/content/), sem
// nada do jogo (draft/simulador/multiplayer/PeerJS). Essa decisão precisa
// acontecer AQUI, antes de importar qualquer um dos dois — se App.jsx fosse
// importado incondicionalmente (mesmo só pra decidir depois se mostra ou
// não), o bundle gigante do jogo já teria sido baixado de qualquer forma,
// e nada teria sido "splitado" de verdade.
//
// O HTML que chega aqui já tem o conteúdo real pré-renderizado pelo
// servidor (ver scripts/generate-seo.mjs) — então não tem problema o
// import() ser assíncrono; a pessoa já está vendo a página completa antes
// do JS decidir qual bundle interativo carregar.
const pathname = window.location.pathname
applyToDocument()
// Telas de live (/s/CODIGO e /overlay/CODIGO). Em produção o servidor manda
// live.html (bundle próprio) e este arquivo nem roda; aqui é só pro `vite`
// em desenvolvimento, que responde index.html pra qualquer rota.
const isLiveRoute = /^\/(s|overlay)(\/|$)/.test(pathname)
if (isLiveRoute) import('./streamer/live-main.jsx')
const isKnownTeamPage = pathname.startsWith('/times/') && TEAMS.some(t => t.id === pathname.slice('/times/'.length))
// Páginas cujo texto existe SÓ no HTML pré-renderizado (artigos, 404 e o
// conteúdo editorial das páginas de elenco): o servidor marca o tipo em
// .pre[data-kind]. Guardamos o HTML antes de o React montar, e o ContentApp
// mostra exatamente o mesmo texto (quem roda JS — inclusive o Google — vê o
// mesmo que quem não roda).
const preEl = document.querySelector('#root > .pre[data-kind]')
const preKind = preEl?.getAttribute('data-kind') || null
if (preEl) {
  const clone = preEl.cloneNode(true)
  clone.querySelector('footer.pre-foot')?.remove()
  window.__PRERENDER__ = { kind: preKind, html: clone.innerHTML }
}
const isContentRoute = pathname === '/times' || isKnownTeamPage || !!INFO_ROUTES[pathname] || ['404', 'article', 'articles'].includes(preKind)

const mount = (Component) => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <Component />
    </React.StrictMode>,
  )
}

if (isLiveRoute) {
  // live-main.jsx monta a própria tela
} else if (isContentRoute) {
  import('./content/ContentApp.jsx').then(m => mount(m.default))
} else {
  import('./App.jsx').then(m => mount(m.default))
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
