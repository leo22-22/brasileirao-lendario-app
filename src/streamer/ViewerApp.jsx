// /s/CODIGO — tela do espectador no celular: apelido, votar com botões
// grandes, ver o resultado. Sem login, sem o bundle do jogo.
import { useEffect, useState } from 'react';
import { CODE_RE, POLL_VIEWER, deviceId, liveApi } from './liveClient.js';
import { useLive } from './useLive.js';
import { PollView, ScoreView } from './PollView.jsx';
import './live.css';

const NICK_KEY = 'brl_live_nick';
const VOTES_KEY = 'brl_live_votes';
const readLS = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* só nesta aba */ } };

function Brand() {
  return <a className="lv-brand" href="/">Brasileirão <em>Lendário</em></a>;
}

function GonePage({ code, hadState }) {
  return (
    <main className="lv-page lv-center">
      <Brand />
      <div className="lv-card">
        <div className="lv-eyebrow">{hadState ? 'Enquete encerrada' : 'Live não encontrada'}</div>
        <h1 className="lv-h1">{hadState ? 'A votação acabou por aqui' : 'Essa live não está ativa agora'}</h1>
        <p className="lv-p">
          {hadState
            ? 'Se o streamer abrir uma nova votação neste mesmo link, ela aparece nesta tela sozinha.'
            : <>Confira se o código <b>{code || '—'}</b> está certo. Se a live acabou de começar, espere um pouco: esta tela atualiza sozinha.</>}
        </p>
        <a className="lv-btn lv-btn-primary" href="/">Jogar o Brasileirão Lendário</a>
        <a className="lv-btn" href="/streamers">Sou streamer: como usar na live</a>
      </div>
    </main>
  );
}

export default function ViewerApp({ code }) {
  const valid = CODE_RE.test(code);
  const { state, gone, skew, refresh } = useLive(valid ? code : null, POLL_VIEWER);
  const [hadState, setHadState] = useState(false);
  const [nick, setNick] = useState(() => readLS(NICK_KEY, ''));
  const [nickDraft, setNickDraft] = useState(nick);
  const [editingNick, setEditingNick] = useState(!nick);
  const [votes, setVotes] = useState(() => readLS(VOTES_KEY, {}));
  const [voting, setVoting] = useState(false);
  const [msg, setMsg] = useState('');

  // Última enquete vista: se ela some (encerrada e tirada da tela, ou o
  // servidor reiniciou), a tela diz "enquete encerrada" em vez de fingir
  // que nunca houve votação.
  const [lastPoll, setLastPoll] = useState(null);
  useEffect(() => { if (state) setHadState(true); if (state?.poll) setLastPoll(state.poll); }, [state]);
  useEffect(() => { document.title = state?.poll && !state.poll.closed ? `Vote: ${state.poll.question}` : 'Votação da live · Brasileirão Lendário'; }, [state]);

  if (!valid || gone) return <GonePage code={code} hadState={hadState} />;

  const poll = state?.poll || null;
  const myVote = poll && votes[poll.id] !== undefined ? votes[poll.id] : null;

  const saveNick = (e) => {
    e.preventDefault();
    const n = nickDraft.replace(/\s+/g, ' ').trim().slice(0, 20);
    if (n.length < 2) { setMsg('Use pelo menos 2 letras no apelido.'); return; }
    setNick(n); writeLS(NICK_KEY, n); setEditingNick(false); setMsg('');
  };

  const vote = async (i) => {
    if (!nick) { setEditingNick(true); setMsg('Escolha um apelido antes de votar.'); return; }
    setVoting(true); setMsg('');
    try {
      const { status, json } = await liveApi.vote(code, { pollId: poll.id, option: i, deviceId: deviceId(), nick });
      if (status === 200) {
        if (json.reason === 'closed') setMsg('Essa enquete já fechou.');
        else if (json.reason === 'limit') setMsg('Muitos votos saindo da mesma rede. Tente pelo 4G.');
        else {
          // contado agora, ou este aparelho já tinha votado (repetido é ignorado)
          const next = { ...votes, [poll.id]: votes[poll.id] ?? i };
          setVotes(next);
          writeLS(VOTES_KEY, Object.fromEntries(Object.entries(next).slice(-20)));
        }
      } else if (status === 429) setMsg('Calma! Tente de novo em um segundo.');
      else if (status === 404) setMsg('Essa live não está mais ativa.');
      else setMsg(json?.error || 'Não deu pra votar. Tente de novo.');
    } catch {
      setMsg('Sem conexão. Tente de novo.');
    } finally {
      setVoting(false);
      refresh();
    }
  };

  return (
    <main className="lv-page">
      <header className="lv-top">
        <Brand />
        <span className="lv-code">Live · {code}</span>
      </header>

      {editingNick ? (
        <form className="lv-card lv-nick" onSubmit={saveNick}>
          <label htmlFor="lv-nick" className="lv-eyebrow">Seu apelido</label>
          <p className="lv-p lv-small">Só pra você votar. Sem cadastro.</p>
          <div className="lv-nick-row">
            <input id="lv-nick" className="lv-input" value={nickDraft} onChange={e => setNickDraft(e.target.value)} maxLength={20} autoComplete="nickname" placeholder="Ex.: Zico10" enterKeyHint="done" />
            <button type="submit" className="lv-btn lv-btn-primary lv-btn-inline">OK</button>
          </div>
        </form>
      ) : (
        <div className="lv-who">Votando como <b>{nick}</b> <button type="button" className="lv-link" onClick={() => { setNickDraft(nick); setEditingNick(true); }}>trocar</button></div>
      )}

      {msg && <div className="lv-msg" role="status">{msg}</div>}

      {!state && <div className="lv-card lv-loading">Carregando a live…</div>}

      {state && poll && (
        <section className="lv-card lv-poll" aria-label="Enquete">
          <PollView poll={poll} skew={skew} variant="phone" myVote={myVote} onVote={vote} voting={voting} />
          {myVote !== null && !poll.closed && <p className="lv-p lv-small lv-center-txt">Voto registrado! O resultado aparece aqui e na live.</p>}
        </section>
      )}

      {state && !poll && (
        <section className="lv-card">
          <div className="lv-eyebrow">{lastPoll ? 'Enquete encerrada' : 'Aguardando'}</div>
          <h1 className="lv-h1">{lastPoll ? 'Aguardando a próxima votação' : 'Nenhuma votação aberta agora'}</h1>
          <p className="lv-p">Deixe esta tela aberta: quando o streamer abrir uma enquete, ela aparece aqui na hora.</p>
        </section>
      )}

      {state?.score && <section className="lv-card"><ScoreView score={state.score} /></section>}

      {state?.joinCode && (
        <a className="lv-btn lv-btn-primary" href={`/?join=${state.joinCode}`}>Entrar na sala {state.joinCode} pra jogar</a>
      )}

      <footer className="lv-foot">
        <a href="/">brasileiraolendario.com.br</a> · <a href="/streamers">Para streamers</a>
      </footer>
    </main>
  );
}
