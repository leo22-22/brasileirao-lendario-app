// Preferências do Modo Streamer, guardadas só neste navegador (localStorage).
// Tudo com try/catch: navegador em modo privado ou com storage bloqueado não
// pode quebrar o jogo — cai nos valores padrão.
import { useEffect, useState } from 'react';

const KEY = 'brl_streamer_prefs';
export const REVEAL_DELAYS = [0, 3, 5, 10];

export const DEFAULT_PREFS = {
  enabled: false,
  hidePersonal: true, // esconder email/nome da conta e o que não é do jogo
  revealDelay: 0,     // segundos extras de suspense no sorteio do draft
};

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const p = JSON.parse(raw);
    return {
      enabled: p.enabled === true,
      hidePersonal: p.hidePersonal !== false,
      revealDelay: REVEAL_DELAYS.includes(p.revealDelay) ? p.revealDelay : 0,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

const listeners = new Set();
let current = typeof window === 'undefined' ? { ...DEFAULT_PREFS } : read();

export function getStreamerPrefs() { return current; }

export function setStreamerPrefs(patch) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage bloqueado: vale só nesta aba */ }
  applyToDocument(current);
  listeners.forEach(fn => fn(current));
}

// Classe no <html> que liga o CSS do modo (src/streamer/streamer.css).
export function applyToDocument(p = current) {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  if (p.enabled) el.setAttribute('data-streamer', '1'); else el.removeAttribute('data-streamer');
  if (p.enabled && p.hidePersonal) el.setAttribute('data-streamer-private', '1'); else el.removeAttribute('data-streamer-private');
}

export function useStreamerPrefs() {
  const [p, setP] = useState(current);
  useEffect(() => {
    listeners.add(setP);
    return () => listeners.delete(setP);
  }, []);
  return p;
}
