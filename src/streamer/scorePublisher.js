// Publica o placar da partida ao vivo na sessão de live (pro overlay e pro
// celular). Chamado pelo LiveScoreboard (todas as telas de jogo ao vivo usam
// ele). Só age com o Modo Streamer ligado e uma sessão de live criada.
// No máximo 1 envio por segundo; placar igual ao último não é reenviado.
import { getStreamerPrefs } from './prefs.js';
import { liveApi, loadLiveSession } from './liveClient.js';

let session = null;
let loaded = false;
let pending = null;
let timer = null;
let lastSent = '';

export function notifyLiveSession() { loaded = false; lastSent = ''; }

function currentSession() {
  if (!loaded) { session = loadLiveSession(); loaded = true; }
  return session;
}

export function publishScore(score) {
  if (!getStreamerPrefs().enabled) return;
  const s = currentSession();
  if (!s) return;
  const key = JSON.stringify(score);
  if (key === lastSent) return;
  pending = score;
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const body = pending;
    const k = JSON.stringify(body);
    if (k === lastSent) return;
    lastSent = k;
    liveApi.setScore(s.code, s.token, body).catch(() => { lastSent = ''; });
  }, 1000);
}
