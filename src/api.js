// Cliente da API de conta (signup/login/perfil). Fala com o backend Express
// em server/ via proxy do Vite (/api/* -> http://localhost:4000 em dev).

const TOKEN_KEY = 'brl_auth_token';

export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export function setToken(token) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
}

export function clearToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

async function request(path, { method = 'GET', body, auth = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const error = new Error(data?.error || `Erro ${res.status}`);
    error.status = res.status;
    throw error;
  }
  // Sucesso (2xx) sem corpo JSON é esperado só pra DELETE (204). Em qualquer
  // outro caso, algo respondeu no lugar da API (proxy fora do ar, etc.) —
  // melhor falhar aqui do que devolver null pro chamador desestruturar.
  if (data === null && method !== 'DELETE') {
    const error = new Error('Resposta inválida do servidor. Verifique se o backend está rodando.');
    error.status = res.status;
    throw error;
  }
  return data;
}

export function signup(username, email, password) {
  return request('/auth/signup', { method: 'POST', body: { username, email, password } });
}

export function login(email, password) {
  return request('/auth/login', { method: 'POST', body: { email, password } });
}

export function fetchMe() {
  return request('/me', { auth: true });
}

export function updateMe(fields) {
  return request('/me', { method: 'PUT', body: fields, auth: true });
}

export function deleteMe(password) {
  return request('/me', { method: 'DELETE', body: { password }, auth: true });
}

export function submitSeasonResult(payload) {
  return request('/me/season-result', { method: 'POST', body: payload, auth: true });
}

// Resultado da Supercopa do dia (vitória, empate ou derrota) — alimenta a
// sequência de dias e o ranking do dia; vitória dá pontos (+50, ou +100 no
// chefão de domingo). Uma vez por dia (o servidor ignora repetição).
export function submitDailyChallengeResult({ dateKey, result, goalsFor, goalsAgainst }) {
  return request('/me/daily-challenge-result', { method: 'POST', body: { dateKey, result, goalsFor, goalsAgainst }, auth: true });
}

// Ranking da Supercopa de um dia (público).
// Multiplayer (Fase 9): resultado de partida online, histórico e ranking.
export function submitMultiplayerResult({ matchKey, gameMode, outcome, position, opponent, score }) {
  return request('/me/multiplayer-result', { method: 'POST', body: { matchKey, gameMode, outcome, position, opponent, score }, auth: true });
}
// Pontos de ranking dos modos sem season-result: Desafio por link
// ({ mode:'link', key, result }), Modo Carreira ({ mode:'career', key,
// division, position, goalsFor, goalsAgainst, copaStage, promoted, fired }) e
// Simulador 2027 ({ mode:'simulador', key, matches: 380 }). O servidor faz a
// conta e devolve { user, pointsEarned, capped } ou { alreadyCounted }.
export function submitModeResult(payload) {
  return request('/me/mode-result', { method: 'POST', body: payload, auth: true });
}
export function fetchMultiplayerHistory() {
  return request('/me/multiplayer-history', { auth: true });
}
export function fetchOnlineLeaderboard(mode = 'duelo') {
  return request(`/leaderboard/online?${new URLSearchParams({ mode })}`);
}

export function fetchSupercopaLeaderboard(date) {
  return request(`/leaderboard/supercopa?${new URLSearchParams({ date }).toString()}`);
}

// Copa do Brasil Lendária: registra a campanha e devolve recorde + histórico.
export function submitCopaCampaign({ campaignKey, stage, teamLabel }) {
  return request('/me/copa-campaign', { method: 'POST', body: { campaignKey, stage, teamLabel }, auth: true });
}

export function submitAtualMissionResult({ dateKey, teamId, missionType, startRound, targetPosition, finalPosition }) {
  return request('/me/atual-mission-result', { method: 'POST', body: { dateKey, teamId, missionType, startRound, targetPosition, finalPosition }, auth: true });
}

export function fetchLeaderboard({ limit = 30, offset = 0, uf = '', logo = '', period = 'geral' } = {}) {
  const params = new URLSearchParams({ limit, offset });
  if (uf) params.set('uf', uf);
  if (logo) params.set('logo', logo);
  if (period && period !== 'geral') params.set('period', period);
  return request(`/leaderboard?${params.toString()}`);
}

export function fetchMyRank({ period = 'geral' } = {}) {
  const params = new URLSearchParams();
  if (period && period !== 'geral') params.set('period', period);
  const qs = params.toString();
  return request(`/leaderboard/me${qs ? `?${qs}` : ''}`, { auth: true });
}

// Registro público de salas de multiplayer (só metadados — o jogo em si
// continua 100% P2P via PeerJS). Sem auth: guest também pode criar/ver salas,
// igual o resto do multiplayer hoje.
export function fetchPublicRooms() {
  return request('/rooms');
}

export function publishRoom(code, { label, gameMode, playerCount, phase, quick = false }) {
  // Com token (se houver): o servidor não manda o aviso de "tem gente na
  // partida rápida" pra quem abriu a própria sala.
  return request(`/rooms/${code}`, { method: 'PUT', body: { label, gameMode, playerCount, phase, quick }, auth: true });
}

// Partida rápida: a sala de duelo esperando há mais tempo (já reservada pra
// quem pediu) ou { room: null } se ninguém estiver esperando.
export function findQuickMatch(mode = 'duelo', exclude = '') {
  const q = new URLSearchParams({ mode });
  if (exclude) q.set('exclude', exclude);
  return request(`/rooms/quick?${q}`);
}

export function closeRoom(code) {
  return request(`/rooms/${code}`, { method: 'DELETE' });
}

// Notificações (push do navegador + email de novidade) — ver server/routes/notify.ts.
export function fetchVapidPublicKey() {
  return request('/notify/vapid-public-key', { auth: true });
}

export function subscribePush(subscription) {
  return request('/notify/subscribe', { method: 'POST', body: { subscription }, auth: true });
}

export function unsubscribePush() {
  return request('/notify/unsubscribe', { method: 'POST', auth: true });
}

export function updateNotificationPrefs(fields) {
  return request('/notify/preferences', { method: 'PUT', body: fields, auth: true });
}
