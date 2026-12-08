// Campo da Seleção da Rodada — ÚNICA versão (card da home e WeeklyTeamModal).
// Cada jogador é um card de tamanho fixo: escudo do time no canto superior
// esquerdo, overall no direito, nome embaixo (abreviado se for longo:
// "Giorgian De Arrascaeta" → "G.D.Arrascaeta"). A posição de cada card vem
// de layout(): linha de 4 escalonada (laterais abertos e um pouco acima),
// meias mais abertos que volantes e atacantes.
import { useMemo } from 'react';
import { CLUB_LOGOS } from '../../data/club-logos.js';
import { displayName } from '../../lib/displayName.js';
import { PitchSurface } from './Pitch.jsx';
import './selectionPitch.css';

export const fmtRating = (n) => Number(n).toFixed(1).replace('.', ',');
const EDGE = 12; // centro de cada card entre 12% e 88% da largura (o CSS ainda segura o card dentro do campo)
const LATERAL_LIFT = 6; // laterais acima dos zagueiros (linha de 4 escalonada, sem os cards se tocarem)
const INNER_SQUEEZE = 0.8; // zagueiros de uma linha de 4 um pouco mais fechados, longe dos laterais
// Largura das linhas de 2-3 jogadores (1 = 1/3 e 2/3 da largura). Os meias
// abrem bem mais que volantes e atacantes — sem isso toda dupla ficava na
// mesma largura e o 4-2-2-2 parecia um 2-2-2-2-2.
const LINE_SPREAD = { 3: 1.45, 4: 1.45 };
const SHORT_MAX = 10; // nomes até esse tamanho aparecem inteiros

// lado no campo (visto do gol de baixo): esquerda, centro, direita
const sideOf = (posLabel = '') => (/Esquerd/.test(posLabel) ? 0 : /Direit/.test(posLabel) ? 2 : 1);

// "Giorgian De Arrascaeta" → "G.D.Arrascaeta"; "Kevin Viveros" → "K.Viveros".
// Nome curto ou de uma palavra fica como está.
export const shortName = (name) => {
  const full = displayName(name || '').trim();
  const parts = full.split(/\s+/);
  if (parts.length < 2 || full.length <= SHORT_MAX) return full;
  return `${parts.slice(0, -1).map(w => `${w[0].toUpperCase()}.`).join('')}${parts[parts.length - 1]}`;
};

/** players: [{ key, name, team, abbr, line, posLabel, craque, player }]. lineTopPct: { [line]: top% } */
function layout(players, lineTopPct) {
  const byLine = {};
  players.forEach(p => { (byLine[p.line] ||= []).push(p); });
  // Sem pontas (linha 4), meias sobem e atacantes descem um pouco — senão
  // sobra um buraco entre as duas linhas e o resto fica espremido embaixo.
  const tops = { ...lineTopPct };
  if (!byLine[4] && byLine[3] && byLine[5] && tops[3] != null && tops[5] != null) {
    tops[3] -= 5;
    tops[5] += 3;
  }
  const out = [];
  Object.entries(byLine).forEach(([line, list]) => {
    const sorted = [...list].sort((a, b) => sideOf(a.posLabel) - sideOf(b.posLabel));
    const n = sorted.length;
    const hasLaterals = sorted.some(p => /^Lateral/.test(p.posLabel || ''));
    // Linha de 4+: os das pontas sobem (laterais) e os de dentro ficam com a
    // largura da linha só pra eles.
    const inner = n >= 4 ? sorted.filter((p, i) => !(hasLaterals ? /^Lateral/.test(p.posLabel || '') : (i === 0 || i === n - 1))) : [];
    sorted.forEach((p, i) => {
      const k = inner.indexOf(p);
      const x = n >= 4
        ? (k === -1 ? (i < n / 2 ? EDGE : 100 - EDGE) : 50 + (((k + 1) / (inner.length + 1)) * 100 - 50) * INNER_SQUEEZE)
        : Math.min(100 - EDGE, Math.max(EDGE, 50 + (((i + 1) / (n + 1)) * 100 - 50) * (LINE_SPREAD[line] ?? 1)));
      let y = tops[line] ?? 50;
      if (n >= 4) {
        const isLat = hasLaterals ? /^Lateral/.test(p.posLabel || '') : (i === 0 || i === n - 1);
        y += isLat ? -LATERAL_LIFT : LATERAL_LIFT;
      }
      out.push({ ...p, x, y });
    });
  });
  return out;
}

// Card do jogador: escudo no canto superior esquerdo, overall no direito e o
// nome (abreviado se for longo) embaixo. Tamanho fixo — não depende de medir
// texto, então fica igual em qualquer largura de tela.
export function SelectionPitch({ players, lineTopPct, className = '', ariaLabel }) {
  const placed = useMemo(() => layout(players, lineTopPct), [players, lineTopPct]);
  return (
    <PitchSurface className={`fb-sp ${className}`} role="img" aria-label={ariaLabel}>
      {placed.map(p => {
        const logo = p.team && CLUB_LOGOS[p.team.club];
        const ovr = p.player?.ovr;
        return (
          <div
            key={p.key}
            data-sp={p.key}
            className={`fb-sp-card${p.craque ? ' fb-sp-gold' : ''}`}
            style={{ '--x': `${p.x}%`, top: `${p.y}%` }}
            title={`${displayName(p.name)}${ovr != null ? ` · ${ovr} OVR` : ''}`}
          >
            <span className="fb-sp-top">
              <span className="fb-sp-dot">{logo ? <img src={logo} alt="" /> : p.abbr}</span>
              {ovr != null && <span className="fb-sp-ovr">{ovr}</span>}
            </span>
            <span className="fb-sp-n">{shortName(p.name)}</span>
          </div>
        );
      })}
    </PitchSurface>
  );
}

// Faixa dourada do craque da rodada (card da home e modal).
export function CraqueStrip({ craque, as: As = 'div', onClick, kicker = 'Craque da rodada · Sofascore' }) {
  if (!craque) return null;
  return (
    <As type={As === 'button' ? 'button' : undefined} className="fb-sp-craque" onClick={onClick}>
      <span className="fb-sp-cq-ring" aria-hidden="true" />
      <span className="fb-sp-cq-crest">
        {craque.team && CLUB_LOGOS[craque.team.club] ? <img src={CLUB_LOGOS[craque.team.club]} alt="" /> : craque.abbr}
      </span>
      <span className="fb-sp-cq-txt">
        <span className="fb-sp-k">{kicker}</span>
        <b>{displayName(craque.name)}</b>
        <small>{[craque.team ? displayName(craque.team.club) : null, craque.posLabel].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="fb-sp-cq-r">
        {craque.rating != null && <b>{fmtRating(craque.rating)}</b>}
        {craque.player?.weeklyBoost && craque.current !== false && <span>+{craque.player.weeklyBoost} OVR</span>}
      </span>
    </As>
  );
}
