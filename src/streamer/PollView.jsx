// Enquete com barras — mesma peça no celular (votar), no overlay do OBS e no
// painel do streamer. Sem hover: tudo o que importa está sempre visível.
import { useCountdown } from './useLive.js';

const pct = (n, total) => (total > 0 ? Math.round((n / total) * 100) : 0);

export function PollView({ poll, skew = 0, variant = 'phone', myVote = null, onVote, voting = false }) {
  const left = useCountdown(poll, skew);
  if (!poll) return null;
  const closed = poll.closed || left <= 0;
  const canVote = !!onVote && !closed && myVote === null;
  const showBars = !onVote || myVote !== null || closed;
  return (
    <div className={`pv pv-${variant}${closed ? ' pv-closed' : ''}`}>
      <div className="pv-head">
        <div className="pv-q">{poll.question}</div>
        <div className="pv-timer" aria-live="off">{closed ? 'Encerrada' : `${left}s`}</div>
      </div>
      {!closed && <div className="pv-track" aria-hidden="true"><span style={{ width: `${Math.min(100, (left * 1000 / Math.max(1000, poll.endsAt - poll.openedAt)) * 100)}%` }} /></div>}
      <ol className="pv-opts">
        {poll.options.map((o, i) => {
          const p = pct(poll.counts[i], poll.total);
          const win = closed && poll.winner === i;
          const mine = myVote === i;
          const inner = (
            <>
              {showBars && <span className="pv-bar" style={{ width: `${p}%` }} aria-hidden="true" />}
              <span className="pv-num" aria-hidden="true">{i + 1}</span>
              <span className="pv-label">
                <b>{o.label}</b>
                {o.sub && <small>{o.sub}</small>}
                {(mine || win) && <span className="pv-tags">{win && <span className="pv-win">vencedora</span>}{mine && <span className="pv-mine">seu voto</span>}</span>}
              </span>
              {showBars && <span className="pv-pct">{p}%</span>}
            </>
          );
          return (
            <li key={i} className={`pv-opt${win ? ' pv-opt-win' : ''}${mine ? ' pv-opt-mine' : ''}`}>
              {canVote ? (
                <button type="button" className="pv-btn" disabled={voting} onClick={() => onVote(i)}>{inner}</button>
              ) : (
                <div className="pv-btn pv-static">{inner}</div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="pv-foot">{poll.total} {poll.total === 1 ? 'voto' : 'votos'}{closed && poll.winner === null ? ' · ninguém votou' : ''}</div>
    </div>
  );
}

export function ScoreView({ score, variant = 'phone' }) {
  if (!score) return null;
  const st = score.status === 'done' ? 'Fim de jogo' : score.status === 'pre' ? 'Antes do jogo' : score.status === 'paused' ? `${score.minute}' · pausa` : `${score.minute}'`;
  return (
    <div className={`sv sv-${variant}`}>
      {score.label && <div className="sv-label">{score.label}</div>}
      <div className="sv-row">
        <span className="sv-team"><i style={{ background: score.home.color || '#C29A45' }} />{score.home.name}</span>
        <span className="sv-goals">{score.home.goals}<em>–</em>{score.away.goals}</span>
        <span className="sv-team sv-away">{score.away.name}<i style={{ background: score.away.color || '#C29A45' }} /></span>
      </div>
      <div className="sv-min">{st}</div>
    </div>
  );
}
