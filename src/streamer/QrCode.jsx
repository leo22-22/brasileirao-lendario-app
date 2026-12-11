// QR gerado no próprio navegador (qrcode-generator, sem serviço externo). O
// conteúdo é sempre uma URL nossa montada no código — nada de fora entra no SVG.
import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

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
