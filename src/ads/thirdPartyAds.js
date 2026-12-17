// Carregador dos anúncios de terceiros. Regras:
//
// - Banners rodam DENTRO de um iframe isolado (srcdoc + sandbox). A tag de
//   banner da Adsterra usa uma variável global (`atOptions`): duas na mesma
//   página se sobrescrevem, e remontar o componente na SPA reexecutaria o
//   script. No iframe cada banner tem o próprio `window`, desmonta limpo, e o
//   sandbox sem `allow-top-navigation` impede o anúncio de redirecionar a aba
//   do jogo (cliques abrem em aba nova via allow-popups).
// - Scripts globais (Social Bar / In-Page Push) entram uma vez só por
//   sessão: o atributo data-brl-ad evita duplicar a <script> quando o React
//   monta de novo. Depois de carregado não dá pra "descarregar" — por isso a
//   decisão de carregar fica em adsAllowed(), que deixa de fora partida
//   online e Modo Streamer.
import { ADS_ENABLED, AD_TAGS, DIRECT_LINK_URL, REWARD_COOLDOWN_MIN, BREAK_MIN_INTERVAL_MIN, isTagSet } from './adConfig.js';

// Pode mostrar anúncio agora? Fora: sala/partida multiplayer (o líder hospeda
// a sala no navegador dele; aba nova ou script pesado atrasa todo mundo) e
// Modo Streamer (o anúncio sairia na live de outra pessoa).
export function adsAllowed({ inMultiplayer = false, streamer = false } = {}) {
  return ADS_ENABLED && !inMultiplayer && !streamer;
}

// Extrai as <script> de uma tag colada do painel, na ordem: inline (texto)
// ou externa (src). Ignora o resto.
function parseScripts(tag) {
  const doc = new DOMParser().parseFromString(`<body>${tag}</body>`, 'text/html');
  return [...doc.querySelectorAll('script')].map(s => ({ src: s.getAttribute('src'), text: s.textContent, attrs: [...s.attributes] }));
}

export function loadGlobalTag(name) {
  if (typeof document === 'undefined' || !ADS_ENABLED) return false;
  const tag = AD_TAGS[name];
  if (!isTagSet(tag)) return false;
  if (document.querySelector(`script[data-brl-ad="${name}"]`)) return false;
  for (const s of parseScripts(tag)) {
    const el = document.createElement('script');
    for (const a of s.attrs) if (a.name !== 'src') el.setAttribute(a.name, a.value);
    el.setAttribute('data-brl-ad', name);
    if (s.src) {
      el.src = s.src.startsWith('//') ? `https:${s.src}` : s.src;
      el.async = true;
    } else {
      el.text = s.text;
    }
    document.body.appendChild(el);
  }
  return true;
}

// Social Bar OU In-Page Push (o que estiver preenchido; se os dois estiverem,
// só a Social Bar — dois formatos de notificação juntos poluem demais).
export function loadPushFormat() {
  if (isTagSet(AD_TAGS.socialBar)) return loadGlobalTag('socialBar');
  return loadGlobalTag('inPagePush');
}

// HTML do iframe de um banner: só a tag, sem margem, centralizada.
export function bannerSrcDoc(tag) {
  const fixed = tag.replace(/src=(["'])\/\//g, 'src=$1https://');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;display:flex;justify-content:center;align-items:center;}</style></head><body>${fixed}</body></html>`;
}

// ---- Frequência (localStorage) ----
const LS = { reward: 'brl_ad_reward_at', brk: 'brl_ad_break_at' };
const readTs = (k) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } };
const writeTs = (k) => { try { localStorage.setItem(k, String(Date.now())); } catch { /* sem storage */ } };

export function rewardAvailable() {
  return ADS_ENABLED && isTagSet(DIRECT_LINK_URL) && Date.now() - readTs(LS.reward) >= REWARD_COOLDOWN_MIN * 60000;
}

// Abre o Direct Link em aba nova e devolve true se abriu. O benefício é
// liberado por quem chama (não há como confirmar que a pessoa viu a página).
export function openRewardLink() {
  if (!rewardAvailable()) return false;
  const w = window.open(DIRECT_LINK_URL, '_blank', 'noopener,noreferrer');
  // Com noopener o retorno é sempre null; abriu se não lançou exceção.
  void w;
  writeTs(LS.reward);
  return true;
}

export function breakDue() {
  return ADS_ENABLED && isTagSet(AD_TAGS.breakBanner) && Date.now() - readTs(LS.brk) >= BREAK_MIN_INTERVAL_MIN * 60000;
}
export function markBreakShown() { writeTs(LS.brk); }
