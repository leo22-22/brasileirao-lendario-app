// /overlay/CODIGO — overlay pro OBS (fonte "Navegador"): fundo transparente
// de verdade, sem rolagem, sem menu e sem anúncio. Mostra o link pra votar
// (com QR), o placar do jogo ao vivo e a enquete ativa com as barras.
//
// Parâmetros: ?escala=1.25 (0.5 a 3) · ?qr=0 (sem QR) · ?ajuda=1 (instruções)
// /overlay sem código também mostra as instruções.
import { useEffect, useState } from 'react';
import { CODE_RE, POLL_STREAMER } from './liveClient.js';
import { useLive } from './useLive.js';
import { PollView, ScoreView } from './PollView.jsx';
import { QrCode } from './QrCode.jsx';
import './live.css';
import './overlay.css';

const HOST = 'brasileiraolendario.com.br';

function readParams() {
  const q = new URLSearchParams(window.location.search);
  const raw = parseFloat(String(q.get('escala') || '1').replace(',', '.'));
  return {
    scale: Number.isFinite(raw) ? Math.min(3, Math.max(0.5, raw)) : 1,
    qr: q.get('qr') !== '0',
    help: q.get('ajuda') === '1',
  };
}

function Help({ code }) {
  const example = `https://${HOST}/overlay/${code || 'SEUCODIGO'}`;
  return (
    <main className="ovh">
      <h1>Overlay da live no OBS</h1>
      <p>Mostra na sua transmissão o link pra galera votar (com QR code), o placar do jogo e a enquete com as barras subindo em tempo real. O fundo é transparente: só aparecem os cartões.</p>
      <ol>
        <li>No jogo, ligue o <b>Modo Streamer</b> (ícone de microfone no topo) e clique em <b>Criar link da live</b>.</li>
        <li>No painel da votação, use <b>Copiar link do overlay</b>. O endereço é assim:<br /><code>{example}</code></li>
        <li>No OBS: em <b>Fontes</b>, clique em <b>+</b> → <b>Navegador</b> (Browser). Cole o endereço em <b>URL</b>.</li>
        <li>Use <b>Largura 1920</b> e <b>Altura 1080</b> (ou o tamanho da sua cena). Não precisa de CSS personalizado: o fundo já é transparente.</li>
        <li>Coloque essa fonte <b>acima</b> da captura do jogo na lista de fontes.</li>
      </ol>
      <h2>Ajustes pelo endereço</h2>
      <ul>
        <li><code>?escala=1.5</code>: deixa tudo 50% maior (aceita de 0.5 a 3). Bom pra cena em 4K ou pra quem assiste no celular.</li>
        <li><code>?qr=0</code>: esconde o QR code e deixa só o link escrito.</li>
        <li>Juntando os dois: <code>{example}?escala=1.25&amp;qr=0</code></li>
      </ul>
      <h2>Bom saber</h2>
      <ul>
        <li>O overlay atualiza sozinho a cada 1,5 segundo. Não tem anúncio, menu nem barra de rolagem.</li>
        <li>Se o servidor do site reiniciar durante a live, a enquete aberta se perde: o overlay mostra "enquete encerrada" e o seu painel reabre o mesmo link. É só abrir a votação de novo.</li>
        <li>O link e o código continuam os mesmos enquanto você não clicar em "Encerrar link da live".</li>
      </ul>
      <p><a href="/streamers">Mais sobre o Brasileirão Lendário pra streamers</a></p>
    </main>
  );
}

export default function OverlayApp({ code }) {
  const [params] = useState(readParams);
  const valid = CODE_RE.test(code);
  const showHelp = !valid || params.help;
  const { state, gone, skew } = useLive(showHelp ? null : code, POLL_STREAMER);
  const [lastPoll, setLastPoll] = useState(null);
  useEffect(() => { if (state?.poll) setLastPoll(state.poll); }, [state]);

  useEffect(() => {
    // Ajuda é uma página normal (com fundo e rolagem); o overlay não.
    document.documentElement.classList.toggle('ov-help', showHelp);
    document.title = showHelp ? 'Overlay da live no OBS · Brasileirão Lendário' : `Overlay ${code}`;
  }, [showHelp, code]);

  if (showHelp) return <Help code={valid ? code : null} />;

  const poll = gone ? null : state?.poll || null;
  const link = `${HOST}/s/${code}`;
  return (
    <div className="ov" style={{ '--ov-scale': params.scale }}>
      {state?.score && !gone && (
        <div className="ov-score ov-card"><ScoreView score={state.score} variant="overlay" /></div>
      )}
      <div className="ov-side">
        {poll && <div className="ov-card ov-poll"><PollView poll={poll} skew={skew} variant="overlay" /></div>}
        {!poll && lastPoll && (
          <div className="ov-card ov-ended">
            <div className="ov-ended-k">Enquete encerrada</div>
            <div className="ov-ended-q">{lastPoll.question}</div>
          </div>
        )}
      </div>
      <div className="ov-join ov-card">
        <div className="ov-join-txt">
          <span className="ov-join-k">Vote pelo celular</span>
          <strong>{link}</strong>
        </div>
        {params.qr && <QrCode text={`https://${link}`} size={110} />}
      </div>
    </div>
  );
}
