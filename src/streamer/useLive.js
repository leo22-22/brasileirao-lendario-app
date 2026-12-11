import { useEffect, useRef, useState } from 'react';
import { startLivePoller, secondsLeft } from './liveClient.js';

// Estado da live por polling. `gone`: a sessão não existe (código errado,
// expirou ou o servidor reiniciou) — o poller continua tentando, porque o
// streamer recria a sessão com o mesmo código.
export function useLive(code, cadence, { token, enabled = true } = {}) {
  const [state, setState] = useState(null);
  const [gone, setGone] = useState(false);
  const [skew, setSkew] = useState(0);
  const pollerRef = useRef(null);
  useEffect(() => {
    if (!code || !enabled) return undefined;
    setState(null); setGone(false);
    const p = startLivePoller(code, cadence, {
      token,
      onState: (s) => { setGone(false); setState(s); if (s.serverNow) setSkew(s.serverNow - Date.now()); },
      onGone: () => setGone(true),
    });
    pollerRef.current = p;
    return () => { p.stop(); pollerRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, token, enabled, cadence.base, cadence.jitter]);
  return { state, gone, skew, refresh: () => pollerRef.current?.refresh(), reset: () => pollerRef.current?.reset() };
}

// Relógio que re-renderiza a cada segundo enquanto a enquete está aberta.
export function useCountdown(poll, skew) {
  const [, force] = useState(0);
  const open = poll && !poll.closed;
  useEffect(() => {
    if (!open) return undefined;
    const t = setInterval(() => force(x => x + 1), 500);
    return () => clearInterval(t);
  }, [open, poll?.id]);
  return secondsLeft(poll, skew);
}
