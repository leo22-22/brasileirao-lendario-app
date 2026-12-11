// Painel do streamer (dentro da barra fixa do Modo Streamer): cria o link da
// live, abre/encerra enquete e mostra a apuração ao vivo. O token secreto da
// sessão fica só neste navegador (localStorage) — nunca vai pro link público.
//
// O vencedor NÃO é aplicado sozinho no jogo: o streamer vê o resultado e faz
// a escolha (é ele quem joga). Isso mantém a enquete independente do motor.
import { useEffect, useRef, useState } from 'react';
import { liveApi, loadLiveSession, saveLiveSession, POLL_STREAMER } from './liveClient.js';
import { useLive } from './useLive.js';
import { PollView } from './PollView.jsx';
import { notifyLiveSession } from './scorePublisher.js';

const DURATIONS = [15, 30, 60];

function copyText(text, setFlag) {
  try {
    navigator.clipboard?.writeText(text).then(() => { setFlag(true); setTimeout(() => setFlag(false), 1800); }, () => {});
  } catch { /* sem clipboard */ }
}

export function useLiveSession(joinCode) {
  const [session, setSession] = useState(() => loadLiveSession());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (s) => { saveLiveSession(s); setSession(s); notifyLiveSession(); };

  const create = async (preferredCode) => {
    setBusy(true); setError('');
    try {
      const { status, json } = await liveApi.create({ preferredCode: preferredCode || joinCode || undefined, joinCode: joinCode || undefined });
      if (status === 201) set({ code: json.code, token: json.token });
      else setError(json?.error || 'Não deu pra criar o link agora.');
    } catch { setError('Sem conexão com o servidor.'); }
    setBusy(false);
  };
  const end = async () => {
    if (session) liveApi.end(session.code, session.token).catch(() => {});
    set(null);
  };
  return { session, create, end, replace: set, busy, error, setError };
}

export function LivePanel({ live, presets = [], joinCode = null }) {
  const { session, create, end, busy, error, setError } = live;
  const { state, gone, skew, refresh } = useLive(session?.code, POLL_STREAMER, { token: session?.token, enabled: !!session });
  const [seconds, setSeconds] = useState(30);
  const [acting, setActing] = useState(false);
  const [min, setMin] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches);
  const recreating = useRef(false);
  const [overlayCopied, setOverlayCopied] = useState(false);

  // Servidor reiniciou (ou a sessão expirou): recria com o MESMO código, pra
  // o link que já está na tela/no chat continuar valendo. A enquete que
  // estava aberta se perde — o streamer abre de novo.
  useEffect(() => {
    if (!gone || !session || recreating.current) return;
    recreating.current = true;
    (async () => {
      try {
        const { status, json } = await liveApi.create({ preferredCode: session.code, joinCode: joinCode || undefined });
        if (status === 201) {
          live.replace({ code: json.code, token: json.token });
          setError(json.code === session.code
            ? 'A live foi reaberta (o servidor reiniciou). Abra a enquete de novo.'
            : 'O link da live mudou — o antigo não vale mais.');
        }
      } catch { /* sem rede: tenta de novo no próximo "gone" */ }
      finally { recreating.current = false; }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  // Sala de multiplayer ligada à live: o celular mostra "entrar na sala".
  useEffect(() => {
    if (!session || !state) return;
    if ((state.joinCode || null) !== (joinCode || null)) liveApi.setJoin(session.code, session.token, joinCode).then(refresh).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.code, joinCode, state?.joinCode]);

  if (!session && min) {
    return (
      <div className="st-panel st-panel-min">
        <button type="button" className="st-pbtn" onClick={() => setMin(false)}>Modo Streamer · votação ▴</button>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="st-panel">
        <div className="st-panel-row">
          <div className="st-panel-title">Votação do chat</div>
          <button type="button" className="st-plink" onClick={() => setMin(true)} aria-label="Minimizar painel">▾</button>
        </div>
        <p className="st-panel-p">Crie um link pra galera votar pelo celular (formação, capitão, jogador do draft).</p>
        <button type="button" className="st-pbtn st-pbtn-gold" disabled={busy} onClick={() => create()}>{busy ? 'Criando…' : 'Criar link da live'}</button>
        {error && <div className="st-panel-err">{error}</div>}
      </div>
    );
  }

  const poll = state?.poll || null;
  const open = poll && !poll.closed && poll.endsAt > Date.now() + skew - 500;

  const act = async (fn) => {
    setActing(true); setError('');
    try {
      const { status, json } = await fn();
      if (status === 404) setError('A sessão sumiu (servidor reiniciou). Reabrindo…');
      else if (status >= 400) setError(json?.error || 'Não deu certo. Tente de novo.');
    } catch { setError('Sem conexão com o servidor.'); }
    setActing(false);
    refresh();
  };
  const openPoll = (p) => act(() => liveApi.openPoll(session.code, session.token, { kind: p.kind, question: p.question, options: p.options, seconds }));

  if (min) {
    return (
      <div className="st-panel st-panel-min">
        <button type="button" className="st-pbtn" onClick={() => setMin(false)}>Votação {poll ? (open ? '· aberta' : '· encerrada') : ''} ▴</button>
      </div>
    );
  }

  return (
    <div className="st-panel">
      <div className="st-panel-row">
        <div className="st-panel-title">Votação do chat</div>
        <button type="button" className="st-plink" onClick={() => setMin(true)} aria-label="Minimizar painel">▾</button>
      </div>
      {!state && !gone && <p className="st-panel-p">Conectando…</p>}
      {gone && (
        <>
          <p className="st-panel-p">Enquete encerrada: a live saiu do ar no servidor.</p>
          <button type="button" className="st-pbtn st-pbtn-gold" disabled={busy} onClick={() => create(session.code)}>Reabrir a live</button>
        </>
      )}
      {poll && (
        <>
          <PollView poll={poll} skew={skew} variant="panel" />
          <div className="st-panel-actions">
            {open
              ? <button type="button" className="st-pbtn" disabled={acting} onClick={() => act(() => liveApi.closePoll(session.code, session.token))}>Encerrar agora</button>
              : <button type="button" className="st-pbtn st-pbtn-gold" disabled={acting} onClick={() => act(() => liveApi.clearPoll(session.code, session.token))}>Nova votação</button>}
          </div>
        </>
      )}
      {state && !poll && (
        <>
          <div className="st-dur" role="group" aria-label="Duração da enquete">
            {DURATIONS.map(s => (
              <button key={s} type="button" aria-pressed={seconds === s} className={seconds === s ? 'on' : ''} onClick={() => setSeconds(s)}>{s}s</button>
            ))}
          </div>
          <div className="st-presets">
            {presets.map(p => (
              <button key={p.kind} type="button" className="st-pbtn" disabled={acting || !p.options || p.options.length < 2} title={p.hint || ''} onClick={() => openPoll(p)}>
                {p.label}
                {(!p.options || p.options.length < 2) && p.hint && <small>{p.hint}</small>}
              </button>
            ))}
          </div>
        </>
      )}
      {error && <div className="st-panel-err" role="status">{error}</div>}
      <div className="st-panel-row">
        <button type="button" className="st-plink" onClick={() => copyText(`https://brasileiraolendario.com.br/overlay/${session.code}`, setOverlayCopied)}>
          {overlayCopied ? 'Link do overlay copiado!' : 'Copiar link do overlay (OBS)'}
        </button>
        <a className="st-plink" href="/overlay?ajuda=1" target="_blank" rel="noopener">Como usar no OBS</a>
      </div>
      <button type="button" className="st-plink st-plink-end" onClick={() => { if (window.confirm('Encerrar o link da live? Quem estiver na página de votação verá que a live acabou.')) end(); }}>Encerrar link da live</button>
    </div>
  );
}
