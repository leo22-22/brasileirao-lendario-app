// Card de resultado: escolher o formato (quadrado 1080×1080 ou stories
// 1080×1920), baixar o PNG ou compartilhar (Web Share API, quando o aparelho
// suporta arquivo). Mesmo componente em todos os modos.
//
// O PNG é gerado assim que o formato é escolhido: no iOS o navigator.share só
// funciona dentro do gesto do clique, e gerar a imagem leva alguns ms.
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../ui/icons.jsx';
import { Segmented } from '../../ui/primitives.jsx';
import { FORMATS, renderResultCardFile, shareCardFile, downloadFile, canShareFiles } from './resultCard.js';

const OPTIONS = ['square', 'story'].map(id => ({ id, label: `${FORMATS[id].label} · ${FORMATS[id].w}×${FORMATS[id].h}` }));

export function ShareResultButton({ cardData, onShared, className = 'ui-btn ui-btn-ghost ui-btn-md', style }) {
  const [format, setFormat] = useState('square');
  const [file, setFile] = useState(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState(null);
  const canShare = useMemo(() => canShareFiles(), []);
  const key = JSON.stringify(cardData);

  useEffect(() => {
    let alive = true;
    setFile(null); setFailed(false); setStatus(null);
    renderResultCardFile(cardData, format)
      .then(f => { if (alive) { setFile(f); setFailed(!f); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, format]);

  const download = () => {
    if (!file) return;
    downloadFile(file);
    setStatus('Imagem baixada');
    onShared?.('downloaded');
  };
  const share = async () => {
    if (!file) return;
    const outcome = await shareCardFile(file, cardData);
    setStatus(outcome === 'downloaded' ? 'Imagem baixada' : outcome === 'error' ? 'Não deu pra compartilhar' : null);
    onShared?.(outcome);
  };

  const label = !file ? (failed ? 'Não deu pra gerar a imagem' : 'Gerando imagem…') : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
      <Segmented label="Formato da imagem" role="group" size="sm" value={format} onChange={setFormat} options={OPTIONS} />
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className={className} style={{ flex: 1 }} onClick={download} disabled={!file} aria-busy={!file && !failed}>
          <Icon name="arrowRight" size={16} style={{ transform: 'rotate(90deg)' }} />
          {label || (status === 'Imagem baixada' ? status : 'Baixar')}
        </button>
        {canShare && (
          <button type="button" className={className} style={{ flex: 1 }} onClick={share} disabled={!file}>
            <Icon name="share" size={16} />
            {label || 'Compartilhar'}
          </button>
        )}
      </div>
      {status === 'Não deu pra compartilhar' && <small style={{ color: 'var(--muted)' }}>{status}. Use “Baixar” e poste a imagem.</small>}
    </div>
  );
}
