// Peças de anúncio do jogo. Todas renderizam NADA enquanto o anúncio não
// estiver configurado (ver adConfig.js) — sem espaço vazio reservado à toa.
import { useEffect, useState } from 'react';
import { AD_TAGS, isTagSet } from './adConfig.js';
import { bannerSrcDoc, breakDue, markBreakShown } from './thirdPartyAds.js';
import './ads.css';

const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';

function useIsMobile() {
  const q = '(max-width: 767px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return undefined;
    const on = () => setM(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return m;
}

function AdFrame({ tag, width, height, title }) {
  // key no tamanho: trocar desktop<->mobile recria o iframe do zero.
  return (
    <iframe
      key={`${width}x${height}`}
      title={title}
      className="brl-ad-frame"
      width={width}
      height={height}
      srcDoc={bannerSrcDoc(tag)}
      sandbox={SANDBOX}
      loading="lazy"
      referrerPolicy="no-referrer-when-downgrade"
      scrolling="no"
    />
  );
}

// Banner responsivo: 728x90 no desktop, 320x50 no celular. A altura fica
// reservada no CSS (min-height) antes do anúncio carregar — sem pulo de tela.
export function AdBanner({ enabled = true, placement = 'game' }) {
  const mobile = useIsMobile();
  if (!enabled) return null;
  const tag = mobile ? AD_TAGS.bannerMobile : AD_TAGS.bannerDesktop;
  if (!isTagSet(tag)) return null;
  const [w, h] = mobile ? [320, 50] : [728, 90];
  return (
    <aside className={`brl-ad brl-ad-${mobile ? 'm' : 'd'}`} data-placement={placement} aria-label="Publicidade">
      <span className="brl-ad-label">Publicidade</span>
      <AdFrame tag={tag} width={w} height={h} title="Publicidade" />
    </aside>
  );
}

// Pausa natural entre temporadas: um cartão com banner 300x250 e o botão de
// seguir liberado depois de 3 s. Só aparece se breakDue() (1 a cada N min);
// senão chama onDone na hora. Nunca é usado com partida em andamento.
export function AdBreak({ onDone }) {
  const [due] = useState(() => breakDue());
  const [left, setLeft] = useState(3);
  useEffect(() => {
    if (!due) { onDone(); return undefined; }
    markBreakShown();
    const t = setInterval(() => setLeft(s => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!due) return null;
  return (
    <div className="brl-ad-break" role="dialog" aria-modal="true" aria-label="Intervalo">
      <div className="brl-ad-break-card">
        <div className="brl-ad-break-title">Intervalo entre temporadas</div>
        <div className="brl-ad-break-slot"><AdFrame tag={AD_TAGS.breakBanner} width={300} height={250} title="Publicidade" /></div>
        <button type="button" className="brl-ad-break-btn" disabled={left > 0} onClick={onDone}>
          {left > 0 ? `Continuar em ${left}s` : 'Continuar'}
        </button>
      </div>
    </div>
  );
}
