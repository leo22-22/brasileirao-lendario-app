// Entrada das telas de live (live.html): /s/CODIGO e /overlay/CODIGO.
// Não importa nada do jogo — o celular do espectador baixa só isto + React.
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles/tokens.css';

const path = window.location.pathname;
const m = /^\/(s|overlay)(?:\/([A-Za-z0-9]{1,12}))?\/?$/.exec(path);
const kind = m?.[1] || 's';
const code = (m?.[2] || '').toUpperCase();
if (kind !== 'overlay') document.documentElement.classList.add('lv-html');
const root = ReactDOM.createRoot(document.getElementById('root'));

if (kind === 'overlay') {
  import('./OverlayApp.jsx').then(({ default: OverlayApp }) => root.render(<OverlayApp code={code} />));
} else {
  import('./ViewerApp.jsx').then(({ default: ViewerApp }) => root.render(<React.StrictMode><ViewerApp code={code} /></React.StrictMode>));
}
