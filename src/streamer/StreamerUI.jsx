// Modo Streamer: painel de opções e a barra fixa com o link da sala/live.
// A barra é pensada pra tela 16:9 no OBS (canto inferior direito, grande,
// sem nada que dependa de hover). No celular vira uma pílula compacta no
// rodapé — o modo é pra desktop, mas não pode quebrar o layout se ligado
// num telefone.
import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { Modal, Button, Segmented } from '../ui/index.jsx';
import { useStreamerPrefs, setStreamerPrefs, REVEAL_DELAYS } from './prefs.js';
import { LivePanel, useLiveSession } from './LivePanel.jsx';
import './streamer.css';
import './live.css';

export const SITE_HOST = 'brasileiraolendario.com.br';
export const shortLink = (code) => `${SITE_HOST}/s/${code}`;

// QR gerado no próprio navegador (sem serviço externo). O conteúdo é sempre
// uma URL nossa, montada aqui — nada vindo de fora entra no SVG.
export function QrCode({ text, size = 132 }) {
  const svg = useMemo(() => {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch {
      return '';
    }
  }, [text]);
  if (!svg) return null;
  return <div className="st-qr" style={{ width: size, height: size }} aria-label={`QR code para ${text}`} role="img" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function CopyButton({ text, label = 'Copiar link', className }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1800); };
    try {
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => {});
    } catch { /* sem clipboard: o link continua visível pra copiar à mão */ }
  };
  return <button type="button" className={className || 'st-copy'} onClick={copy}>{copied ? 'Copiado!' : label}</button>;
}

// Barra fixa: "Entre: brasileiraolendario.com.br/s/ABC123" + QR + copiar.
// `children` = o que mais o streamer precisa ali (painel de enquete, Etapa 2).
export function StreamerBar({ code, title = 'Entre', children }) {
  const prefs = useStreamerPrefs();
  if (!prefs.enabled) return null;
  const link = code ? shortLink(code) : null;
  return (
    <aside className={link || children ? 'st-bar' : 'st-bar st-bar-idle'} aria-label="Modo Streamer">
      {link ? (
        <div className="st-join">
          <div className="st-join-txt">
            <span className="st-join-k">{title}:</span>
            <strong className="st-join-url">{link}</strong>
            <CopyButton text={`https://${link}`} />
          </div>
          <QrCode text={`https://${link}`} size={112} />
        </div>
      ) : !children && (
        <div className="st-join st-join-empty">Modo Streamer ligado</div>
      )}
      {children}
    </aside>
  );
}

// Barra + painel de votação. O link da barra é o da live (/s/CODIGO); quando
// o streamer está numa sala de multiplayer a live usa o mesmo código da sala,
// e o celular mostra também "entrar na sala pra jogar".
export function StreamerDock({ presets, joinCode }) {
  const live = useLiveSession(joinCode);
  return (
    <StreamerBar code={live.session?.code || null}>
      <LivePanel live={live} presets={presets} joinCode={joinCode} />
    </StreamerBar>
  );
}

export function StreamerSettingsModal({ onClose }) {
  const p = useStreamerPrefs();
  return (
    <Modal onClose={onClose} maxWidth={520} labelledBy="st-settings-title">
      <h2 id="st-settings-title" style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 28, margin: '0 0 6px' }}>Modo Streamer</h2>
      <p style={{ color: 'var(--muted)', fontSize: 14, margin: '0 0 18px', lineHeight: 1.6 }}>
        Layout pra transmitir no OBS em 16:9: letras maiores, mais contraste e o link da sala sempre visível num canto, com QR code. Fica salvo só neste navegador.
      </p>
      <label className="st-row">
        <input type="checkbox" checked={p.enabled} onChange={e => setStreamerPrefs({ enabled: e.target.checked })} />
        <span><b>Ligar o Modo Streamer</b><br /><small>Também dá pra ligar na hora de criar uma sala.</small></span>
      </label>
      <label className="st-row">
        <input type="checkbox" checked={p.hidePersonal} onChange={e => setStreamerPrefs({ hidePersonal: e.target.checked })} />
        <span><b>Esconder dados pessoais</b><br /><small>Troca as iniciais da sua conta por um ícone e esconde o seu email na tela.</small></span>
      </label>
      <div className="st-row st-row-col">
        <span><b>Suspense no sorteio do draft</b><br /><small>Segura o time sorteado por mais alguns segundos antes de revelar.</small></span>
        <Segmented
          label="Atraso da revelação"
          role="group"
          value={p.revealDelay}
          onChange={v => setStreamerPrefs({ revealDelay: v })}
          options={REVEAL_DELAYS.map(s => ({ id: s, label: s === 0 ? 'Sem atraso' : `${s}s` }))}
        />
      </div>
      <Button variant="dark" block onClick={onClose} style={{ marginTop: 18 }}>Pronto</Button>
    </Modal>
  );
}
