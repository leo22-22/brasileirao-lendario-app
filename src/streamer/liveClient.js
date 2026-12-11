// Cliente da API de live (server/routes/live.ts). Sem dependência do App:
// é usado também pelos bundles leves do celular (/s/:code) e do overlay.
//
// Polling por versão: o cliente manda ?v=<versão que tem>; se nada mudou o
// servidor responde {changed:false} e a gente não re-renderiza nada.

const API = '/api/live';
export const CODE_RE = /^[A-Z0-9]{6}$/;

// Intervalos combinados com o usuário: celular 4s ±1s (jitter, pra não chegar
// todo mundo junto), streamer e overlay 1,5s.
export const POLL_VIEWER = { base: 4000, jitter: 1000 };
export const POLL_STREAMER = { base: 1500, jitter: 0 };

async function call(method, url, { body, token, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(API + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal, cache: 'no-store' });
  let json = null;
  try { json = await r.json(); } catch { /* sem corpo */ }
  return { status: r.status, json };
}

export const liveApi = {
  create: (opts = {}) => call('POST', '/', { body: opts }),
  get: (code, version, { token, signal } = {}) => call('GET', `/${code}${version ? `?v=${version}` : ''}`, { token, signal }),
  openPoll: (code, token, poll) => call('POST', `/${code}/poll`, { token, body: poll }),
  closePoll: (code, token) => call('POST', `/${code}/poll/close`, { token, body: {} }),
  clearPoll: (code, token) => call('DELETE', `/${code}/poll`, { token }),
  setScore: (code, token, score) => call('PUT', `/${code}/score`, { token, body: { score } }),
  setJoin: (code, token, joinCode) => call('PUT', `/${code}/join`, { token, body: { joinCode } }),
  vote: (code, body) => call('POST', `/${code}/vote`, { body }),
  end: (code, token) => call('DELETE', `/${code}`, { token }),
};

// Poller: chama onState(estado) só quando a versão muda; onGone() quando a
// sessão não existe (servidor reiniciou ou expirou). Para quando a aba fica
// oculta e volta (com uma leitura imediata) quando ela reaparece.
export function startLivePoller(code, { base, jitter }, { onState, onGone, onError, token } = {}) {
  let version = 0;
  let timer = null;
  let stopped = false;
  let inflight = null;
  let failures = 0;

  const schedule = (ms) => {
    clearTimeout(timer);
    if (stopped || document.visibilityState === 'hidden') return;
    timer = setTimeout(tick, ms);
  };
  const nextDelay = () => {
    const j = jitter ? (Math.random() * 2 - 1) * jitter : 0;
    // rede caindo: espaça (até 15s) em vez de martelar
    const backoff = failures ? Math.min(15000, base * 2 ** Math.min(failures, 3)) : base;
    return Math.max(500, backoff + j);
  };
  async function tick() {
    if (stopped) return;
    inflight?.abort();
    inflight = new AbortController();
    try {
      const { status, json } = await liveApi.get(code, version, { token, signal: inflight.signal });
      if (stopped) return;
      if (status === 404 && json?.gone) { version = 0; failures = 0; onGone?.(); }
      else if (status === 200 && json) {
        failures = 0;
        if (json.changed !== false) { version = json.version; onState?.(json); }
      } else { failures++; onError?.(status); }
    } catch (e) {
      if (e?.name === 'AbortError') return;
      failures++; onError?.(0);
    }
    schedule(nextDelay());
  }
  const onVis = () => {
    if (document.visibilityState === 'hidden') { clearTimeout(timer); inflight?.abort(); }
    else schedule(0);
  };
  document.addEventListener('visibilitychange', onVis);
  schedule(0);
  return {
    refresh: () => schedule(0),           // depois de uma ação (votar/abrir), lê na hora
    reset: () => { version = 0; schedule(0); },
    stop: () => { stopped = true; clearTimeout(timer); inflight?.abort(); document.removeEventListener('visibilitychange', onVis); },
  };
}

// Id do aparelho pra "1 voto por aparelho". Fica no localStorage; se o
// storage estiver bloqueado, vale só enquanto a aba estiver aberta.
let memDevice = null;
export function deviceId() {
  try {
    let id = localStorage.getItem('brl_device_id');
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = randomId();
      localStorage.setItem('brl_device_id', id);
    }
    return id;
  } catch {
    return (memDevice ||= randomId());
  }
}
function randomId() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

// Sessão do streamer (código + token secreto) — só no navegador dele.
const SESSION_KEY = 'brl_live_session';
export function loadLiveSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return s && CODE_RE.test(s.code) && typeof s.token === 'string' ? s : null;
  } catch { return null; }
}
export function saveLiveSession(s) {
  try { if (s) localStorage.setItem(SESSION_KEY, JSON.stringify({ code: s.code, token: s.token })); else localStorage.removeItem(SESSION_KEY); } catch { /* só nesta aba */ }
}

// Segundos restantes, corrigindo o relógio do aparelho pelo do servidor.
export function secondsLeft(poll, clockSkew) {
  if (!poll || poll.closed) return 0;
  return Math.max(0, Math.ceil((poll.endsAt - (Date.now() + clockSkew)) / 1000));
}
