import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import Peer from 'peerjs';
import * as api from './api.js';
import { TEAMS, isLegendaryTeam } from './data/teams.js';
import { SERIE_A_2026_FIXTURES } from './data/serie-a-2026-fixtures.js';
import { Simulator2027App } from './simulator2027/Simulator2027App.jsx';
// Times de 2026 (elenco real, Brasileirão Atual) não são "lendários" — só
// aparecem no modo Brasileirão Atual 2026 (que lê TEAMS/SERIE_A_2026_TEAM_IDS
// direto). Todo pool do modo clássico (sorteio padrão, Modo Livre, "já sei
// qual time eu quero") usa esta lista sem eles.
const LEGACY_TEAMS = TEAMS.filter(isLegendaryTeam);
import { CLUB_LOGOS } from './data/club-logos.js';
import { CareerApp } from './career/CareerApp.jsx';
import { INFO_TABS, INFO_ROUTES, CLUB_STADIUMS } from './data/info-content.js';
import { hexToRgba, ovrColor, posOrderIndex, parseTeamLabel } from './lib/format.js';
import { HOME_ADVANTAGE, RIVALRY_BOOST, isRivalryMatch, poissonPmf, matchOutcomeProbabilities } from './lib/probability.js';
import { applyResults, revertResults, positionsOf, zoneFor as standingsZoneFor, compactRows, sortStandings, ZONE_LEGEND, LIBERTADORES_SPOTS, LIBERTADORES_SHORT } from './lib/standings.js';
import { StandingsTable } from './components/football/StandingsTable.jsx';
import { PlayerList } from './components/football/PlayerList.jsx';
import { LeaderboardGrid } from './components/football/LeaderboardCard.jsx';
import { SeasonEndSummary } from './components/football/SeasonEndSummary.jsx';
import { MatchSummary } from './components/football/MatchSummary.jsx';
import { SubstitutionModal } from './game/SubstitutionModal.jsx';
import { WeeklyTeamModal } from './game/WeeklyTeamModal.jsx';
import { buildLeaderboards } from './lib/leaders.js';
import { teamInk, readableOn, textOn } from './lib/color.js';
import { FIRST_YEAR, LAST_YEAR } from './lib/eras.js';
import './styles/newgame.css';
import './styles/penalty.css';
import { ReadyMadeTeamModal } from './game/ReadyMadeTeamModal.jsx';
import { CustomFormationModal } from './game/CustomFormationModal.jsx';
import { SquadReadyScreen } from './game/SquadReadyScreen.jsx';
import { LeagueHeader } from './game/league/LeagueHeader.jsx';
import { AppHeader, HeaderMenu } from './ui/AppHeader.jsx';
import { getStreamerPrefs, useStreamerPrefs, setStreamerPrefs } from './streamer/prefs.js';
import { AdBanner, AdBreak } from './ads/AdComponents.jsx';
import { adsAllowed, loadPushFormat, rewardAvailable, openRewardLink } from './ads/thirdPartyAds.js';
import { StreamerDock, StreamerSettingsModal } from './streamer/StreamerUI.jsx';
import { ClubCrest } from './components/football/ClubCrest.jsx';
import { PitchSurface } from './components/football/Pitch.jsx';
import { FlowStepper } from './components/football/FlowStepper.jsx';
import { LiveScoreboard, LiveFeed, LiveSeg, LiveButton, LiveSubsCard } from './components/football/LiveMatchView.jsx';
import { ResultChip, RoundStrip, MonthGrid, COMP_COLORS } from './components/football/SeasonCalendar.jsx';
import { CupBracket, bracketPathKeys } from './components/football/CupBracket.jsx';
import { RoundGames } from './components/football/MatchPreviewCard.jsx';
import { MatchTab } from './game/league/MatchTab.jsx';
import { TableTab } from './game/league/TableTab.jsx';
import { SquadTab } from './game/league/SquadTab.jsx';
import { StatsTab } from './game/league/StatsTab.jsx';
import { Layer, Icon, BrandMark, Modal, Button, Tag, Tabs, SectionHeader, StatTile, TeamBadge, Alert, SiteFooter, EmptyState, Segmented } from './ui/index.jsx';
import { canonicalPathFor, canonicalTeamsPath, parseTeamsPathname } from './lib/routes.js';
import { InfoPage, TeamsIndexPage, TeamDetailPage } from './content/ContentPages.jsx';
import { HomeLanding } from './home/HomeLanding.jsx';
import { displayName } from './lib/displayName.js';
import AchievementsGallery from './components/achievements/AchievementsGallery.jsx';
import { recordLocalDailyPlay, readLocalDailyStreak, recordLocalCopaCampaign, rememberCopaOutcome, previousDateKey, COPA_STAGE_LABELS } from './lib/localRecords.js';
import { FirstVisitWelcome, ClubSignupModal } from './onboarding/Onboarding.jsx';
import RankingPointsNote, { shortHash, localDateKey } from './components/ranking/RankingPointsNote.jsx';
import { encodeChallenge, decodeChallenge, challengeUrl, readChallengeFromUrl, clearChallengeFromUrl } from './lib/linkChallenge.js';
import { getAtualMission, missionResultsBefore, missionTableBefore, MISSION_TEAM_IDS, MISSION_FIXTURES, missionSucceeded, readAtualMissionDone, markAtualMissionDone, ATUAL_MISSION_POINTS } from './lib/atualMission.js';
import { ShareResultButton as ShareCardButton } from './components/share/ShareResultButton.jsx';
import { AchievementMedal, AchievementNearCard, MedalBadge } from './components/achievements/AchievementParts.jsx';
import { iconForAchievement } from './components/achievements/achievementModel.js';

// Wrapper de eventos do Analytics (gtag já é carregado no index.html) — só
// eventos de conversão que interessam pra marketing, não todo clique.
// Guard pra não quebrar nada se o gtag falhar em carregar (bloqueador de
// anúncio, rede lenta, etc.) ou em dev sem o script.
function trackEvent(name, params) {
  try { window.gtag?.('event', name, params); } catch { /* analytics é bônus, nunca deve travar o jogo */ }
}

// "iniciar_partida": clique que começa um jogo, em qualquer modo. Vira
// conversão no Google Ads (importada do GA4). `modo` diz por onde entrou.
const START_MODE_LABEL = { serieab: 'brasileirao_lendario', brasileirao: 'brasileirao_lendario', copa: 'copa_lendaria', multi: 'amigos' };
function trackStartMatch(modo) {
  trackEvent('iniciar_partida', { modo: START_MODE_LABEL[modo] || modo });
}

// ─── MULTIPLAYER (PeerJS — sem conta, sem backend) ────────────────────────────
// O líder vira o "servidor": peers conectam diretamente ao ID dele via WebRTC.

const MY_PID = (() => {
  let id = sessionStorage.getItem('brl_pid');
  if (!id) { id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); sessionStorage.setItem('brl_pid', id); }
  return id;
})();

// STUN sozinho (padrão do PeerJS) só resolve NAT simples — dois jogadores
// atrás de rede mais restritiva (corporativa, algumas 4G com CGNAT) não
// conseguem fechar a conexão P2P sem um servidor TURN de retransmissão.
// Configurável via .env (VITE_TURN_URL/VITE_TURN_USERNAME/VITE_TURN_CREDENTIAL)
// — sem essas variáveis, cai de volta pro STUN público (comportamento atual,
// nada quebra por não ter TURN configurado).
// ATENÇÃO: sem TURN configurado, quem estiver no 4G/5G NÃO consegue entrar em
// sala nenhuma. A operadora põe o celular atrás de CGNAT e a conexão direta
// não fecha; STUN só descobre o endereço, quem RETRANSMITE o tráfego é o TURN.
// Testado: com só os STUN abaixo, o navegador gera candidatos `host` e `srflx`
// e nenhum `relay` — que é exatamente o que falta pro celular na rede móvel.
// Preencher VITE_TURN_URL/USERNAME/CREDENTIAL (Metered, Twilio, Cloudflare ou
// um coturn próprio) resolve. Aceita lista separada por vírgula pra cobrir
// UDP e TCP/443, esse último é o que atravessa rede corporativa/escola.
// Existia aqui um fallback pro TURN gratuito do PeerJS (eu-0/us-0.turn.
// peerjs.com). Ele foi REMOVIDO porque não existe mais: o projeto descontinuou
// o serviço gratuito e tirou os hostnames do DNS. Medido: as duas máquinas
// respondem ENOTFOUND, e o Chromium só devolve erro ICE 701 ("host lookup
// received error") pra elas. Ou seja, o jogo estava rodando com relay NENHUM —
// o que explica exatamente o 4G e o Wi-Fi de faculdade nunca conectarem.
// Manter servidor morto na lista não é neutro: o navegador gasta tempo de
// gathering tentando resolvê-los antes de desistir.
const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];
// Compatibilidade: TURN fixo embutido no build. Continua funcionando pra quem
// já tinha .env configurado, mas o caminho recomendado agora é o /api/turn
// abaixo — credencial que expira sozinha, com o segredo ficando no servidor.
const TURN_URLS = (import.meta.env.VITE_TURN_URL || '').split(',').map(u => u.trim()).filter(Boolean);
const BUILD_TIME_TURN = TURN_URLS.length > 0 ? [{
  urls: TURN_URLS,
  username: import.meta.env.VITE_TURN_USERNAME,
  credential: import.meta.env.VITE_TURN_CREDENTIAL,
}] : [];

// Busca os servidores de retransmissão no backend. STUN sozinho não fecha
// conexão pra quem está em 4G (CGNAT) nem em rede que bloqueia UDP — nesses
// casos o tráfego PRECISA passar por um TURN, e a credencial dele é emitida
// pelo servidor porque tem prazo de validade.
// Memoizado: a credencial vale horas, não faz sentido pedir a cada sala.
// Nunca deixa a busca travar a entrada em sala — se o backend demorar ou
// estiver fora, segue com STUN (que é o que já acontecia antes) em vez de
// deixar a pessoa esperando.
let iceServersPromise = null;
let hasRelay = null; // null = ainda não sabemos
function loadIceServers() {
  if (iceServersPromise) return iceServersPromise;
  iceServersPromise = (async () => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch('/api/turn', { signal: ctrl.signal }).finally(() => clearTimeout(timer));
      if (!r.ok) throw new Error(String(r.status));
      const data = await r.json();
      const fromServer = Array.isArray(data.iceServers) ? data.iceServers : [];
      hasRelay = fromServer.length > 0 || BUILD_TIME_TURN.length > 0;
      return [...STUN_SERVERS, ...fromServer, ...BUILD_TIME_TURN];
    } catch {
      hasRelay = BUILD_TIME_TURN.length > 0;
      return [...STUN_SERVERS, ...BUILD_TIME_TURN];
    }
  })();
  return iceServersPromise;
}
async function peerOptions() {
  return { debug: 1, config: { iceServers: await loadIceServers() } };
}
// Tempo até desistir de entrar/criar sala. 12s era curto demais: a negociação
// WebRTC só com STUN (sem TURN) leva mais que isso em 4G e em Wi-Fi com NAT
// chato, e a pessoa via "tempo esgotado" numa conexão que ia fechar.
const MULTI_CONNECT_TIMEOUT_MS = 25000;

// Seeded PRNG (mulberry32) — garante mesmos resultados em todos os clientes
export function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Deriva uma seed numérica estável a partir de uma string (djb2-like)
export function hashSeed(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
  return h >>> 0;
}

// PRNG independente por partida: dado a mesma seed de sala + rodada + confronto,
// todo peer chega ao mesmo placar, mesmo que cada um simule localmente.
export function matchPrng(roomSeed, roundKey, homeId, awayId) {
  if (roomSeed == null) return Math.random;
  return makePrng(hashSeed(`${roomSeed}|${roundKey}|${homeId}|${awayId}`));
}



// Seleção da Semana — histórico de escalações ideais por rodada do
// Brasileirão 2026 de verdade (notas Sofascore), sempre 11 jogadores + 1
// craque cada. A mais recente (último item do array) é a "vigente": só ela
// entra no upgrade de OVR (ver applyWeeklyTeamBoost logo abaixo) — as
// anteriores ficam só pra consulta na tela de histórico (WeeklyTeamModal).
// Pra trocar de rodada: dá um `push` de uma entrada nova aqui, nunca
// substitui as antigas (antes disso virar array, cada rodada nova
// sobrescrevia a anterior e o histórico se perdia — é por isso que só tem
// dado a partir da 27ª).
// O bônus nunca fica gravado no `ovr` original escrito acima: ele é somado
// de novo, do zero, toda vez que o app carrega (ver applyWeeklyTeamBoost
// logo abaixo), então o jogador da rodada anterior volta sozinho pro OVR
// normal assim que deixa de ser a mais recente da lista — não tem passo
// manual de "desfazer".
// `rating` (opcional, por jogador): nota Sofascore real da rodada — o card da
// home e o WeeklyTeamModal só mostram a nota quando ela está preenchida
// (nunca inventar: sem a nota oficial, fica sem o número).
const WEEKLY_TEAMS = [
  {
    round: 27,
    label: '27ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'cruzeiro2026', name: 'Otavio', posLabel: 'Goleiro' },
      { teamId: 'botafogo2026', name: 'Vitinho', posLabel: 'Lateral-Direito' },
      { teamId: 'coritiba2026', name: 'Rodrigo Moledo', posLabel: 'Zagueiro' },
      { teamId: 'corinthians2026', name: 'Joao Pedro Tchoca', posLabel: 'Zagueiro' },
      { teamId: 'corinthians2026', name: 'Fabrizio Angileri', posLabel: 'Lateral-Esquerdo' },
      { teamId: 'botafogo2026', name: 'Danilo', posLabel: 'Volante' },
      { teamId: 'vasco2026', name: 'Thiago Mendes', posLabel: 'Volante' },
      { teamId: 'santos2026', name: 'Benjamin Rollheiser', posLabel: 'Meia', craque: true },
      { teamId: 'atleticomg2026', name: 'Tomas Cuello', posLabel: 'Ponta-Direita' },
      { teamId: 'mirassol2026', name: 'Edson Carioca', posLabel: 'Ponta-Esquerda' },
      { teamId: 'vitoria2026', name: 'Rene', posLabel: 'Ponta-Esquerda' },
    ],
  },
  {
    round: 28,
    label: '28ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'gremio2026', name: 'Weverton', posLabel: 'Goleiro', craque: true },
      { teamId: 'athleticopr2026', name: 'Lucas Esquivel', posLabel: 'Lateral-Esquerdo' },
      { teamId: 'mirassol2026', name: 'Willian Machado', posLabel: 'Zagueiro' },
      { teamId: 'vasco2026', name: 'Alan Saldivia', posLabel: 'Zagueiro' },
      { teamId: 'chapecoense2026', name: 'Dudu', posLabel: 'Lateral-Direito' },
      { teamId: 'vasco2026', name: 'Alan Lescano', posLabel: 'Volante' },
      { teamId: 'flamengo2026', name: 'Jorge Carrascal', posLabel: 'Meia' },
      { teamId: 'atleticomg2026', name: 'Bernard', posLabel: 'Meia' },
      { teamId: 'mirassol2026', name: 'Eduardo', posLabel: 'Meia' },
      { teamId: 'vasco2026', name: 'Andres Gomez', posLabel: 'Ponta-Direita' },
      { teamId: 'fluminense2026', name: 'Hulk', posLabel: 'Atacante' },
    ],
  },
  {
    round: 31,
    label: '31ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'bahia2026', name: 'Ronaldo', posLabel: 'Goleiro', craque: true },
      { teamId: 'palmeiras2026', name: 'Alexander Barboza', posLabel: 'Zagueiro' },
      { teamId: 'mirassol2026', name: 'Joao Victor', posLabel: 'Zagueiro' },
      { teamId: 'cruzeiro2026', name: 'Joao Marcelo', posLabel: 'Zagueiro' },
      { teamId: 'botafogo2026', name: 'Alex Telles', posLabel: 'Lateral-Esquerdo' },
      { teamId: 'flamengo2026', name: 'Jorge Carrascal', posLabel: 'Meia' },
      { teamId: 'atleticomg2026', name: 'Alexsander', posLabel: 'Volante' },
      { teamId: 'bragantino2026', name: 'Lucas Barbosa', posLabel: 'Ponta-Direita' },
      { teamId: 'cruzeiro2026', name: 'Kaio Jorge', posLabel: 'Atacante' },
      { teamId: 'santos2026', name: 'Gabriel Barbosa', posLabel: 'Atacante' },
      { teamId: 'flamengo2026', name: 'Gonzalo Plata', posLabel: 'Ponta-Direita' },
    ],
  },
  {
    round: 32,
    label: '32ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'chapecoense2026', name: 'Anderson', posLabel: 'Goleiro' },
      { teamId: 'cruzeiro2026', name: 'Fabricio Bruno', posLabel: 'Zagueiro' },
      { teamId: 'palmeiras2026', name: 'Bruno Fuchs', posLabel: 'Zagueiro' },
      { teamId: 'internacional2026', name: 'Juninho', posLabel: 'Zagueiro' },
      { teamId: 'santos2026', name: 'Alvaro Barreal', posLabel: 'Ponta-Esquerda' },
      { teamId: 'palmeiras2026', name: 'Lucas Evangelista', posLabel: 'Volante' },
      { teamId: 'palmeiras2026', name: 'Jhon Arias', posLabel: 'Ponta-Direita' },
      { teamId: 'chapecoense2026', name: 'Giovanni Augusto', posLabel: 'Meia', craque: true },
      { teamId: 'flamengo2026', name: 'Giorgian de Arrascaeta', posLabel: 'Meia' },
      { teamId: 'vasco2026', name: 'Marino Hinestroza', posLabel: 'Ponta-Direita' },
      { teamId: 'gremio2026', name: 'Martin Braithwaite', posLabel: 'Atacante' },
    ],
  },
  {
    round: 33,
    label: '33ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'palmeiras2026', name: 'Carlos Miguel', posLabel: 'Goleiro' },
      { teamId: 'corinthians2026', name: 'Fabrizio Angileri', posLabel: 'Lateral-Esquerdo' },
      { teamId: 'coritiba2026', name: 'Tiago Coser', posLabel: 'Zagueiro' },
      { teamId: 'bahia2026', name: 'Marcos Victor', posLabel: 'Zagueiro' },
      { teamId: 'coritiba2026', name: 'Tinga', posLabel: 'Lateral-Direito' },
      { teamId: 'remo2026', name: 'Leonel Picco', posLabel: 'Volante' },
      { teamId: 'flamengo2026', name: 'Samuel Lino', posLabel: 'Ponta-Esquerda' },
      { teamId: 'bragantino2026', name: 'Wallace Yan', posLabel: 'Atacante', craque: true },
      { teamId: 'corinthians2026', name: 'Kaio Cesar', posLabel: 'Ponta-Direita' },
      { teamId: 'internacional2026', name: 'Alan Patrick', posLabel: 'Meia' },
      { teamId: 'flamengo2026', name: 'Pedro', posLabel: 'Atacante' },
    ],
  },
  {
    round: 34,
    label: '34ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'saopaulo2026', name: 'Rafael', posLabel: 'Goleiro' },
      { teamId: 'palmeiras2026', name: 'Khellven', posLabel: 'Lateral-Direito' },
      { teamId: 'chapecoense2026', name: 'Kauan Faria', posLabel: 'Zagueiro' },
      { teamId: 'cruzeiro2026', name: 'Lucas Romero', posLabel: 'Zagueiro' },
      { teamId: 'mirassol2026', name: 'Reinaldo', posLabel: 'Lateral-Esquerdo' },
      { teamId: 'internacional2026', name: 'Thiago Maia', posLabel: 'Volante' },
      { teamId: 'atleticomg2026', name: 'Gustavo Scarpa', posLabel: 'Meia' },
      { teamId: 'palmeiras2026', name: 'Jhon Arias', posLabel: 'Ponta-Direita', craque: true },
      { teamId: 'fluminense2026', name: 'Agustin Canobbio', posLabel: 'Ponta-Direita' },
      { teamId: 'cruzeiro2026', name: 'Kaio Jorge', posLabel: 'Atacante' },
      { teamId: 'flamengo2026', name: 'Pedro', posLabel: 'Atacante' },
    ],
  },
  {
    round: 35,
    label: '35ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'bahia2026', name: 'Ronaldo', posLabel: 'Goleiro', rating: 9.3 },
      { teamId: 'mirassol2026', name: 'Reinaldo', posLabel: 'Lateral-Esquerdo', rating: 7.7 },
      { teamId: 'vitoria2026', name: 'Emanuel Britez', posLabel: 'Zagueiro', rating: 8.0 },
      { teamId: 'fluminense2026', name: 'Thiago Silva', posLabel: 'Zagueiro', rating: 8.1 },
      { teamId: 'remo2026', name: 'Marcelinho', posLabel: 'Lateral-Direito', rating: 7.9 },
      { teamId: 'remo2026', name: 'Patrick', posLabel: 'Volante', rating: 8.6 },
      { teamId: 'vasco2026', name: 'Thiago Mendes', posLabel: 'Volante', rating: 8.1 },
      { teamId: 'flamengo2026', name: 'Jorginho', posLabel: 'Volante', rating: 8.0 },
      { teamId: 'cruzeiro2026', name: 'Matheus Pereira', posLabel: 'Meia-Esquerda', rating: 8.2 },
      { teamId: 'corinthians2026', name: 'Kaio Cesar', posLabel: 'Meia-Direita', craque: true, rating: 10.0 },
      { teamId: 'santos2026', name: 'Gabriel Barbosa', posLabel: 'Atacante', rating: 7.7 },
    ],
  },
  {
    // Sofascore, 3-1-4-2.
    round: 36,
    label: '36ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'gremio2026', name: 'Weverton', posLabel: 'Goleiro', craque: true, rating: 9.9 },
      { teamId: 'fluminense2026', name: 'Thiago Silva', posLabel: 'Zagueiro', rating: 7.9 },
      { teamId: 'gremio2026', name: 'Wallace', posLabel: 'Zagueiro', rating: 8.2 },
      { teamId: 'cruzeiro2026', name: 'Fabricio Bruno', posLabel: 'Zagueiro', rating: 8.4 },
      { teamId: 'vitoria2026', name: 'Baralhas', posLabel: 'Volante', rating: 7.7 },
      { teamId: 'flamengo2026', name: 'Samuel Lino', posLabel: 'Meia-Esquerda', rating: 8.8 },
      { teamId: 'palmeiras2026', name: 'Jhon Arias', posLabel: 'Meia', rating: 8.6 },
      { teamId: 'atleticomg2026', name: 'Tomas Cuello', posLabel: 'Meia', rating: 8.6 },
      { teamId: 'athleticopr2026', name: 'Leozinho', posLabel: 'Meia-Direita', rating: 8.6 },
      { teamId: 'santos2026', name: 'Neymar', posLabel: 'Atacante', rating: 8.4 },
      { teamId: 'vitoria2026', name: 'Rene', posLabel: 'Atacante', rating: 8.9 },
    ],
  },
  {
    // Sofascore, 4-2-2-2 (widget round 31288, season 87678).
    round: 37,
    label: '37ª Rodada',
    sourceLabel: 'Notas Sofascore',
    players: [
      { teamId: 'vasco2026', name: 'Leo Jardim', posLabel: 'Goleiro', rating: 8.8 },
      { teamId: 'internacional2026', name: 'Matheus Bahia', posLabel: 'Lateral-Esquerdo', rating: 8.5 },
      { teamId: 'bahia2026', name: 'David Duarte', posLabel: 'Zagueiro', rating: 8.3 },
      { teamId: 'vasco2026', name: 'Gabriel Pereira', posLabel: 'Zagueiro', rating: 8.4 },
      { teamId: 'coritiba2026', name: 'Tinga', posLabel: 'Lateral-Direito', rating: 8.0 },
      { teamId: 'saopaulo2026', name: 'Damian Bobadilla', posLabel: 'Volante', rating: 8.5 },
      { teamId: 'vasco2026', name: 'Alan Lescano', posLabel: 'Volante', rating: 8.3 },
      { teamId: 'santos2026', name: 'Neymar', posLabel: 'Meia-Esquerda', craque: true, rating: 9.6 },
      { teamId: 'coritiba2026', name: 'Josue', posLabel: 'Meia-Direita', rating: 9.0 },
      { teamId: 'cruzeiro2026', name: 'Kaio Jorge', posLabel: 'Atacante', rating: 8.9 },
      { teamId: 'saopaulo2026', name: 'Jonathan Calleri', posLabel: 'Atacante', rating: 8.4 },
    ],
  },
  {
    // Seleção oficial do Brasileirão 2026 pela CBF (Prêmio Brasileirão,
    // 3/12/2026) — substituiu a da 38ª rodada a pedido do usuário. Sem notas
    // (não é por rodada) e com +5 de OVR pra todos os 11, craque incluído.
    round: 'season',
    label: 'Temporada 2026',
    title: 'Seleção do Brasileirão 2026',
    kicker: 'Prêmio Brasileirão 2026 · CBF',
    craqueKicker: 'Craque do Brasileirão · CBF',
    sourceNote: 'Seleção oficial do Prêmio Brasileirão 2026 · fonte: CBF',
    navLabel: 'Temporada',
    bonus: 5,
    craqueBonus: 10, // Samuel Lino, craque do campeonato (pedido do usuário)
    players: [
      { teamId: 'gremio2026', name: 'Weverton', posLabel: 'Goleiro' },
      { teamId: 'palmeiras2026', name: 'Agustin Giay', posLabel: 'Lateral-Direito' },
      { teamId: 'palmeiras2026', name: 'Gustavo Gomez', posLabel: 'Zagueiro' },
      { teamId: 'flamengo2026', name: 'Leo Pereira', posLabel: 'Zagueiro' },
      { teamId: 'bahia2026', name: 'Luciano Juba', posLabel: 'Lateral-Esquerdo' },
      { teamId: 'palmeiras2026', name: 'Marlon Freitas', posLabel: 'Volante' },
      { teamId: 'flamengo2026', name: 'Jorginho', posLabel: 'Volante' },
      { teamId: 'flamengo2026', name: 'Giorgian de Arrascaeta', posLabel: 'Meia' },
      { teamId: 'cruzeiro2026', name: 'Matheus Pereira', posLabel: 'Meia' },
      { teamId: 'flamengo2026', name: 'Samuel Lino', posLabel: 'Atacante', craque: true },
      { teamId: 'athleticopr2026', name: 'Kevin Viveros', posLabel: 'Atacante' },
    ],
  },
];
const WEEKLY_TEAM_OF_THE_WEEK = WEEKLY_TEAMS[WEEKLY_TEAMS.length - 1];
// Título exibido: entradas de rodada viram "Seleção da 37ª Rodada"; a da
// temporada (CBF) traz o próprio `title`.
const weeklyTitle = (w) => w.title || `Seleção da ${w.label}`;

// Aplica o bônus (+3, +5 pro craque) direto nos objetos de TEAMS, uma vez,
// no carregamento do módulo — dali em diante todo mundo que lê `player.ovr`
// (draft, Brasileirão Atual, simulação, cards) já enxerga o valor com o
// bônus embutido, sem precisar duplicar essa lógica em cada tela. Marca
// `weeklyBoost` no jogador (3 ou 5) pra quem for desenhar o card dourado
// saber quem destacar, sem precisar checar WEEKLY_TEAM_OF_THE_WEEK de novo.
WEEKLY_TEAM_OF_THE_WEEK.players.forEach(wp => {
  const team = TEAMS.find(t => t.id === wp.teamId);
  const player = team?.players.find(p => p.name === wp.name);
  wp.team = team; // guardado pra exibir escudo/nome do clube na tela da Seleção da Semana sem procurar de novo
  if (!player) return;
  // `bonus` na entrada (seleção da temporada) vale pra todos os 11.
  const bonus = wp.craque
    ? (WEEKLY_TEAM_OF_THE_WEEK.craqueBonus ?? WEEKLY_TEAM_OF_THE_WEEK.bonus ?? 5)
    : (WEEKLY_TEAM_OF_THE_WEEK.bonus ?? 3);
  player.ovr = Math.min(99, player.ovr + bonus);
  player.weeklyBoost = bonus;
  player.weeklyCraque = !!wp.craque;
  wp.player = player; // referência direta ao jogador (já com o OVR + bônus)
});














































// ============================================================
// FORMAÇÕES TÁTICAS
// ============================================================
export const FORMATIONS = {
  // ==========================================
  // LINHA DE 4 ZAGUEIROS
  // ==========================================

  // --- Variações do 4-3-3 ---
  '4-3-3-ofensivo': {
    label: '4-3-3 Ofensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MEI: 2, PD: 1, PE: 1, ATA: 1 }
  },
  '4-3-3-misto': {
    label: '4-3-3 Equilibrado',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MC: 1, MEI: 1, PD: 1, PE: 1, ATA: 1 }
  },
  '4-3-3-defensivo': {
    label: '4-3-3 Defensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 2, MC: 1, PD: 1, PE: 1, ATA: 1 }
  },

  // --- Variações do 4-4-2 ---
  '4-4-2-linha': {
    label: '4-4-2 Tradicional',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 2, MD: 1, ME: 1, ATA: 2 }
  },
  '4-4-2-losango-misto': {
    label: '4-4-2 Losango',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MC: 2, MEI: 1, ATA: 2 }
  },
  '4-4-2-quadrado': {
    label: '4-2-2-2 Quadrado',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 2, MEI: 2, ATA: 2 }
  },

  // --- Variações do 4-2-3-1 ---
  '4-2-3-1-classico': {
    label: '4-2-3-1 Defensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 2, MC: 1, MD: 1, ME: 1, ATA: 1 }
  },
  '4-2-3-1-ofensivo': {
    // Era idêntico ao 4-3-3 Equilibrado (mesma distribuição de posições,
    // só com nome diferente) -- só tinha 1 volante, não os 2 que um
    // 4-2-3-1 de verdade precisa. Agora tem a dupla de contenção (VOL+MC)
    // e os 3 armadores (MEI+MD+ME) que a formação promete, com um
    // meia-armador a mais que o "Defensivo" (que usa 2 volantes puros).
    label: '4-2-3-1 Ofensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MC: 1, MEI: 1, MD: 1, ME: 1, ATA: 1 }
  },

  // --- Variações do 4-1-4-1 e 4-5-1 ---
  '4-1-4-1-ofensivo': {
    label: '4-1-4-1 Ofensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MC: 2, MD: 1, ME: 1, ATA: 1 }
  },
  '4-1-4-1-linha': {
    label: '4-1-4-1 Técnico',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MD: 1, MEI: 2, ME: 1, ATA: 1 }
  },
  '4-5-1-retranca': {
    // Era idêntico ao 4-1-4-1 Ofensivo (mesmas posições, nomes opostos --
    // um "ofensivo" e outro "defensivo" pro MESMO esquema). Troca o único
    // volante por uma dupla de contenção (VOL+VOL), que é o que de fato
    // faz um bloco de 5 no meio virar retranca em vez de linha avançada.
    label: '4-5-1 Defensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 2, MEI: 1, MD: 1, ME: 1, ATA: 1 }
  },

  // --- Variações do 4-3-1-2 e 4-1-3-2 ---
  '4-3-1-2-misto': {
    label: '4-3-1-2 Equilibrado',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, MC: 3, MEI: 1, ATA: 2 }
  },
  '4-3-1-2-defensivo': {
    // Mesmo "3" da frente da zaga do Equilibrado, só que com volantes de
    // contenção (VOL) em vez de meias-centrais mais técnicos (MC) — a
    // distinção clássica entre um meio-campo que constrói jogo e um que
    // prioriza marcação antes de tocar a bola pra frente.
    label: '4-3-1-2 Defensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 3, MEI: 1, ATA: 2 }
  },
  '4-1-3-2-ofensivo': {
    label: '4-1-3-2 Ofensivo',
    counts: { GOL: 1, LD: 1, ZAG: 2, LE: 1, VOL: 1, MD: 1, MEI: 1, ME: 1, ATA: 2 }
  },


  // ==========================================
  // LINHA DE 3 ZAGUEIROS
  // ==========================================

  // --- Variações do 3-5-2 ---
  '3-5-2-equilibrio': {
    label: '3-5-2 Equilibrado',
    counts: { GOL: 1, ZAG: 3, MD: 1, VOL: 1, MC: 1, MEI: 1, ME: 1, ATA: 2 }
  },
  '3-5-2-pesado': {
    label: '3-5-2 Defensivo',
    counts: { GOL: 1, ZAG: 3, MD: 1, VOL: 2, MEI: 1, ME: 1, ATA: 2 }
  },

  // --- Variação do 3-4-3 (sem alas — 3 zagueiros puros, 4 no meio, 3 na frente) ---
  '3-4-3-misto': {
    label: '3-4-3 Equilibrado',
    counts: { GOL: 1, ZAG: 3, VOL: 1, MC: 1, MD: 1, ME: 1, PD: 1, PE: 1, ATA: 1 }
  },

  // --- Outros esquemas com 3 Zagueiros (sem alas) ---
  '3-4-2-1-moderno': {
    label: '3-4-2-1 Moderno',
    counts: { GOL: 1, ZAG: 3, VOL: 1, MC: 1, MD: 1, ME: 1, MEI: 2, ATA: 1 }
  },
  '3-2-4-1-ofensivo': {
    label: '3-2-4-1 Ofensivo',
    counts: { GOL: 1, ZAG: 3, VOL: 1, MC: 1, MEI: 2, PD: 1, PE: 1, ATA: 1 }
  },


  // ==========================================
  // LINHA DE 5 ZAGUEIROS (RETRANCA)
  // ==========================================

  '5-3-2-muralha': {
    label: '5-3-2 Defensivo',
    counts: { GOL: 1, LD: 1, ZAG: 3, LE: 1, VOL: 1, MC: 2, ATA: 2 }
  },
  '5-4-1-misto': {
    label: '5-4-1 Equilibrado',
    counts: { GOL: 1, LD: 1, ZAG: 3, LE: 1, VOL: 1, MC: 1, MD: 1, ME: 1, ATA: 1 }
  },
  '5-2-3-contra-ataque': {
    label: '5-2-3 Contra-Ataque',
    counts: { GOL: 1, LD: 1, ZAG: 3, LE: 1, VOL: 1, MC: 1, PD: 1, PE: 1, ATA: 1 }
  }
};


const BASE_COORDS = {
  GOL: { x: 50, y: 92 },
  LD: { x: 86, y: 76 },
  ZAG: { x: 50, y: 80 },
  LE: { x: 14, y: 76 },
  VOL: { x: 50, y: 62 },
  MC: { x: 50, y: 54 },  // Meio-Campo (central midfielder, between VOL and MEI)
  MEI: { x: 50, y: 46 },
  MD: { x: 80, y: 48 },  // Meia Direita (wide midfielder right)
  ME: { x: 20, y: 48 },  // Meia Esquerda (wide midfielder left)
  PD: { x: 82, y: 22 },  // Ponta Direita (right winger, more attacking)
  PE: { x: 18, y: 22 },  // Ponta Esquerda (left winger, more attacking)
  ATA: { x: 50, y: 11 },
};

export function buildPitchSlots(formationKey) {
  const { counts } = FORMATIONS[formationKey];

  // VOL e MC, quando os dois têm qty 1, ficam lado a lado na mesma linha (em
  // vez de um atrás do outro) — só a função muda, não a altura no campo.
  // MD/ME sempre entram na linha do MC quando ele existe (formando MD-MC-ME);
  // sem MC, entram na linha do MEI (MD-MEI-ME); sem os dois, ficam com o VOL
  // (formando o "4" plano de um 4-4-2 tradicional, por exemplo).
  const mergeVolMc = counts.VOL === 1 && counts.MC === 1;
  const hasMC = !!counts.MC;
  const hasMEI = !!counts.MEI;
  const hasWide = !!counts.MD || !!counts.ME;
  const wideJoinsMei = !hasMC && hasMEI && hasWide;
  // Sem MC nem MEI, MD/ME entram na linha do VOL (ex: 4-4-2 em linha) — e
  // como MD/ME ficam bem abertos (mesmo x de LD/LE), essa linha precisa de
  // mais distância vertical da zaga, senão os círculos se tocam/cruzam.
  const volJoinsWide = !hasMC && !hasMEI && hasWide;

  // Linhas mais espaçadas verticalmente — os círculos do campo de draft têm
  // 44px, então uma diferença pequena de y (como 54 pra 62) fica quase
  // encostando um no outro. Aqui dá mais respiro entre VOL / MC / MEI.
  const mcRowY = mergeVolMc ? 58 : 52;
  const volRowY = mergeVolMc ? 58 : volJoinsWide ? 52 : 68;
  const meiRowY = 36;
  const wideRowY = hasMC ? mcRowY : hasMEI ? meiRowY : volRowY;

  const ROW_ORDER = { ME: 0, VOL: 1, MC: 2, MEI: 2, MD: 3 };
  const rows = new Map(); // y -> [{ pos, order }]
  const pushToRow = (pos, qty, y, order) => {
    if (!qty) return;
    if (!rows.has(y)) rows.set(y, []);
    const arr = rows.get(y);
    for (let i = 0; i < qty; i++) arr.push({ pos, order });
  };
  pushToRow('VOL', mergeVolMc ? 1 : counts.VOL, volRowY, ROW_ORDER.VOL);
  pushToRow('MC', mergeVolMc ? 1 : counts.MC, mcRowY, ROW_ORDER.MC);
  pushToRow('MD', counts.MD, wideRowY, ROW_ORDER.MD);
  pushToRow('ME', counts.ME, wideRowY, ROW_ORDER.ME);
  if (wideJoinsMei) pushToRow('MEI', counts.MEI, wideRowY, ROW_ORDER.MEI);

  const groupedPos = new Set(['VOL', 'MC', 'MD', 'ME']);
  if (wideJoinsMei) groupedPos.add('MEI');

  const slots = [];
  Object.entries(counts).forEach(([pos, qty]) => {
    if (groupedPos.has(pos)) return; // tratado abaixo via `rows`
    const base = BASE_COORDS[pos];
    // MEI sozinho (sem se juntar à linha do MD/ME) usava o y antigo de
    // BASE_COORDS (46), que fica colado na linha do MC (52) — quase
    // encostando/cruzando visualmente. Usa a linha própria do MEI (36).
    const y = pos === 'MEI' ? meiRowY : base.y;
    for (let i = 0; i < qty; i++) {
      const key = qty === 1 ? pos : `${pos}${i + 1}`;
      let x = base.x;
      if (qty > 1) {
        const spread = qty === 2 ? 16 : qty === 3 ? 22 : 12;
        const offset = (i - (qty - 1) / 2) * (spread * 2 / Math.max(qty - 1, 1));
        x = Math.max(8, Math.min(92, base.x + offset));
      }
      slots.push({ key, label: pos, realPos: pos, x, y });
    }
  });

  const counters = {};
  for (const [y, items] of rows.entries()) {
    items.sort((a, b) => a.order - b.order);
    const n = items.length;
    // Espalha mais largo que o normal (usado pra multiplicar 1 posição só,
    // como 2 ATA) porque aqui são posições DIFERENTES lado a lado — precisa
    // de mais distância pros círculos de 44px não ficarem colados.
    const spread = n <= 1 ? 0 : n === 2 ? 18 : n === 3 ? 26 : 36;
    items.forEach((item, i) => {
      const offset = n <= 1 ? 0 : (i - (n - 1) / 2) * (spread * 2 / Math.max(n - 1, 1));
      const x = Math.max(8, Math.min(92, 50 + offset));
      counters[item.pos] = (counters[item.pos] ?? 0) + 1;
      const key = counts[item.pos] === 1 ? item.pos : `${item.pos}${counters[item.pos]}`;
      slots.push({ key, label: item.pos, realPos: item.pos, x, y });
    });
  }

  // 4-2-2-2: os MEIs ficam mais avançados e abertos, os volantes mais fechados
  // e recuados — não sobrepõem, mas também não ficam achatados numa linha só.
  if (formationKey === '4-4-2-quadrado') {
    slots.forEach(s => {
      if (s.realPos === 'MEI') { s.y = 38; s.x = s.x < 50 ? 28 : 72; }
      if (s.realPos === 'VOL') { s.x = s.x < 50 ? 42 : 58; }
    });
  }

  return slots;
}

// ── Editor de formação livre ("arrastar as bolinhas") ─────────────────────
// Em vez de escolher um dos esquemas prontos, a pessoa arrasta os 10
// jogadores de linha pelo campinho e o jogo classifica sozinho o esquema
// resultante — mesma ideia de FORMATIONS/BASE_COORDS, só que a banda
// (altura) e a lateralidade (esquerda/centro/direita) vêm de onde o
// círculo foi solto, não de um `counts` escrito à mão.
export const CUSTOM_BANDS = [
  { key: 'zaga', y: 80, wideLeft: 'LE', wideRight: 'LD', central: 'ZAG' },
  { key: 'volante', y: 64, wideLeft: null, wideRight: null, central: 'VOL' },
  { key: 'meio', y: 52, wideLeft: null, wideRight: null, central: 'MC' },
  { key: 'armacao', y: 40, wideLeft: 'ME', wideRight: 'MD', central: 'MEI' },
  { key: 'ataque', y: 15, wideLeft: 'PE', wideRight: 'PD', central: 'ATA' },
];

// `dots`: 10 pontos { id, x, y } soltos pelo usuário (GOL é fixo, não entra
// aqui). Cada um vira o tipo de posição da banda mais próxima por Y; dentro
// da banda, a posição X ABSOLUTA (não a ordem entre os vizinhos) decide se
// vira a variante aberta (LD/LE, MD/ME, PD/PE — x < 30% ou x > 70%) ou fica
// central. Antes a regra usava "o mais à esquerda/direita da própria banda"
// — bastava DOIS jogadores caírem na mesma altura pra nenhum dos dois
// sobrar central (os dois viravam lateral automaticamente), o que tornava
// impossível colocar dois jogadores em "meio" sem que um virasse MD/ME e
// nenhum ficasse MEI. Mantém o x/y exatos do arraste (não reespalha), pra o
// círculo na tela nunca "pular" de onde a pessoa soltou.
export const WIDE_X_THRESHOLD = 30;
// Time de futebol de verdade não escala 2 laterais-direitos ao mesmo tempo
// — cada variante aberta (LD, LE, MD, ME, PD, PE) só pode existir 1 vez por
// formação. Os tipos centrais (ZAG, VOL, MC, MEI, ATA) não têm esse limite.
const WIDE_TYPES = new Set(['LD', 'LE', 'MD', 'ME', 'PD', 'PE']);
export function classifyCustomSlots(dots) {
  const placed = dots.map(d => {
    let band = CUSTOM_BANDS[0], closestDist = Infinity;
    CUSTOM_BANDS.forEach(b => {
      const dist = Math.abs(d.y - b.y);
      if (dist < closestDist) { closestDist = dist; band = b; }
    });
    let pos = band.central;
    if (band.wideLeft && d.x < WIDE_X_THRESHOLD) pos = band.wideLeft;
    else if (band.wideRight && d.x > 100 - WIDE_X_THRESHOLD) pos = band.wideRight;
    return { id: d.id, pos, x: d.x, y: d.y, central: band.central };
  });

  // Se 2+ bolinhas caírem na mesma variante aberta, só a mais perto da
  // lateral de verdade (X mais extremo) fica com o tipo — as demais voltam
  // pro tipo central da própria banda, como se nunca tivessem passado da
  // linha amarela.
  const byWideType = {};
  placed.forEach(p => { if (WIDE_TYPES.has(p.pos)) (byWideType[p.pos] = byWideType[p.pos] || []).push(p); });
  Object.entries(byWideType).forEach(([type, group]) => {
    if (group.length <= 1) return;
    const isLeftType = type === 'LE' || type === 'ME' || type === 'PE';
    group.sort((a, b) => (isLeftType ? a.x - b.x : b.x - a.x));
    group.slice(1).forEach(p => { p.pos = p.central; });
  });

  const counts = {};
  placed.forEach(p => { counts[p.pos] = (counts[p.pos] || 0) + 1; });
  const seen = {};
  const slots = placed.map(p => {
    seen[p.pos] = (seen[p.pos] || 0) + 1;
    const key = counts[p.pos] === 1 ? p.pos : `${p.pos}${seen[p.pos]}`;
    // `id` viaja junto (não é um campo normal de pitchSlots) só pra o editor
    // saber qual bolinha arrastar corresponde a qual slot classificado — é
    // removido antes de virar pitchSlots de verdade (ver chooseCustomFormation).
    return { id: p.id, key, label: p.pos, realPos: p.pos, x: p.x, y: p.y };
  });

  return { slots, counts };
}

// Clique (sem arrastar) num círculo avança pro próximo tipo do "grupo" dele
// — alternativa rápida e precisa ao arraste, principalmente útil pro miolo
// (VOL/MC/MEI ficam em alturas próximas, difícil de acertar por arraste fino
// numa tela pequena) e pras variantes abertas de cada banda. CYCLE_TARGET_XY
// é o x/y que representa cada tipo — clicar simplesmente teleporta a bolinha
// pra lá, então classifyCustomSlots já classifica ela certo na próxima leitura.
export const POS_CYCLE = {
  ZAG: 'LD', LD: 'LE', LE: 'ZAG',
  VOL: 'MC', MC: 'MEI', MEI: 'MD', MD: 'ME', ME: 'VOL',
  ATA: 'PD', PD: 'PE', PE: 'ATA',
};
export const CYCLE_TARGET_XY = {
  ZAG: { x: 50, y: 80 }, LD: { x: 85, y: 80 }, LE: { x: 15, y: 80 },
  VOL: { x: 50, y: 64 }, MC: { x: 50, y: 52 }, MEI: { x: 50, y: 40 }, MD: { x: 85, y: 40 }, ME: { x: 15, y: 40 },
  ATA: { x: 50, y: 15 }, PD: { x: 85, y: 15 }, PE: { x: 15, y: 15 },
};

// "3-2-5" etc — mesma convenção (defesa-meio-ataque) usada no rótulo das
// formações prontas, só que calculada a partir de `counts` em vez de
// escrita à mão.
export function formationDefMidFwd(counts) {
  return {
    def: (counts.LD || 0) + (counts.ZAG || 0) + (counts.LE || 0),
    mid: (counts.VOL || 0) + (counts.MC || 0) + (counts.MEI || 0) + (counts.MD || 0) + (counts.ME || 0),
    fwd: (counts.PD || 0) + (counts.PE || 0) + (counts.ATA || 0),
  };
}
export function customFormationShape(counts) {
  const { def, mid, fwd } = formationDefMidFwd(counts);
  return `${def}-${mid}-${fwd}`;
}

// Time precisa de pelo menos 2 defensores e 2 meio-campistas pra não quebrar
// o jogo de verdade (só o ataque pode ficar vazio — um "falso 9" ou time sem
// referência lá na frente ainda é um time jogável, defesa ou meio vazios não).
export function validateCustomFormation(counts) {
  const { def, mid } = formationDefMidFwd(counts);
  const errors = [];
  if (def < 2) errors.push('Precisa de pelo menos 2 defensores (zagueiros e/ou laterais).');
  if (mid < 2) errors.push('Precisa de pelo menos 2 meio-campistas.');
  return errors;
}

// Leitura tática rápida do esquema montado — heurística por contagem de
// linha (não é uma IA tática de verdade), só o suficiente pra avisar o
// ponto forte e o risco óbvio de espichar demais pra um lado só, do jeito
// que o próprio jogo pede: "melhor ataque, mas cuidado com a defesa".
export function describeCustomFormation(counts) {
  const { def, mid, fwd } = formationDefMidFwd(counts);
  const hasDefWidth = !!counts.LD || !!counts.LE;
  const hasAttWidth = !!counts.PD || !!counts.PE || !!counts.MD || !!counts.ME;

  const strengths = [];
  const risks = [];
  if (fwd >= 4) strengths.push('ataque avassalador');
  else if (fwd === 3 && mid <= 3) strengths.push('ataque forte');
  if (mid >= 5) strengths.push('domina a posse de bola no meio-campo');
  if (def >= 5) strengths.push('defesa muito bem coberta');

  if (def <= 2) risks.push('defesa perigosamente exposta a contra-ataques');
  else if (def === 3 && fwd >= 4) risks.push('poucos jogadores atrás pra segurar o time todo');
  if (mid <= 2) risks.push('pouca gente no meio — fácil perder a posse de bola');
  if (fwd === 0) risks.push('sem ninguém de referência lá na frente pra concluir');
  if (def >= 3 && !hasDefWidth) risks.push('sem ala pra cobrir os lados na defesa');
  if (!hasAttWidth && fwd + mid >= 4) risks.push('sem largura no ataque, fácil de fechar o meio contra você');

  if (strengths.length === 0 && risks.length === 0) return 'Esquema equilibrado, sem exagero pra nenhum lado.';
  let text = '';
  if (strengths.length) text += strengths[0].charAt(0).toUpperCase() + strengths.slice(0, 2).join(', ').slice(1) + '.';
  if (risks.length) text += (text ? ' Mas cuidado: ' : 'Cuidado: ') + risks.slice(0, 2).join('; ') + '.';
  return text;
}

// Encaixa os titulares de UMA formação maximizando o overall total — não é
// "primeiro que couber, serve": processa por overall decrescente e, se a
// vaga que o jogador serve já está ocupada por alguém mais fraco, tenta
// REALOCAR esse ocupante pra outra vaga livre que ele também sirva (busca
// em profundidade — o "caminho aumentante" do algoritmo de Kuhn), abrindo
// espaço pro craque de cima. Sem isso, um jogador fraco que "chegou primeiro"
// numa vaga rara (tipo o único MEI livre) travava ali pra sempre, mesmo
// sobrando banco com gente melhor que só não tinha essa tag específica —
// era exatamente o caso do Santos: Geraldino (77) titular numa vaga de MEI
// enquanto Lima (86) e Calvet (84) ficavam de fora, sem o sistema nunca
// tentar a troca. Por processar do maior overall pro menor, o resultado
// final é o conjunto de titulares que maximiza a soma dos overalls — não só
// "alguém que serve" em cada vaga.
function tryAssignStarters(starterSlots, playersByOvrDesc) {
  const slotOwner = new Map(); // slot.key -> { p, i }
  const tryPlace = (candidate, visitedSlots) => {
    for (const slot of starterSlots) {
      if (visitedSlots.has(slot.key) || !candidate.p.pos.includes(slot.realPos)) continue;
      visitedSlots.add(slot.key);
      const occupant = slotOwner.get(slot.key);
      if (!occupant || tryPlace(occupant, visitedSlots)) {
        slotOwner.set(slot.key, candidate);
        return true;
      }
    }
    return false;
  };
  playersByOvrDesc.forEach(candidate => tryPlace(candidate, new Set()));
  if (slotOwner.size !== starterSlots.length) return null; // formação não fecha com esse elenco
  const assign = {};
  const usedPlayers = new Set();
  slotOwner.forEach((candidate, slotKey) => { assign[slotKey] = candidate.p; usedPlayers.add(candidate.i); });
  return { assign, usedPlayers };
}

// Monta um "pitch" completo (11 titulares + 5 banco) a partir do elenco real
// de UM time histórico — usado por "Jogar com este time pronto", o atalho
// que pula o sorteio/draft inteiro. Testa TODAS as formações (não só a
// primeira que fechar) e fica com a que dá o maior overall titular somado —
// sem isso, uma formação que exigisse 2 MEI podia forçar um reserva fraco
// (única opção com a tag certa) pra titular enquanto um meio-campista muito
// melhor, mas só tagueado MC/VOL, ficava de fora por falta de vaga - mesmo
// existindo outra formação onde os dois craques cabiam perfeitamente.
// Encaixa o elenco de UM time nos `starterSlots` de uma formação já definida
// (preset ou livre) — o melhor jogador por vaga compatível, o resto sobra
// pro banco. Retorna null se essa formação específica não fecha com esse
// elenco (ex.: só tem 1 zagueiro de verdade pra uma formação que pede 3) —
// é a validação que evita escalar algo inviável. `fullBench` (Brasileirão
// Atual) manda TODO mundo que sobrou pro banco, não só os 5 melhores — o
// elenco real inteiro fica disponível pelo editor de escalação depois.
export function autoFillTeamIntoSlots(team, starterSlots, { fullBench = false } = {}) {
  const players = team.players;
  if (!players) return null;
  const byOvrDesc = players.map((p, i) => ({ p, i })).sort((a, b) => b.p.ovr - a.p.ovr);
  const result = tryAssignStarters(starterSlots, byOvrDesc);
  if (!result) return null;
  const totalOvr = Object.values(result.assign).reduce((sum, p) => sum + p.ovr, 0);
  const leftoverAll = players
    .filter((_, i) => !result.usedPlayers.has(i))
    .sort((a, b) => b.ovr - a.ovr);
  const leftover = fullBench ? leftoverAll : leftoverAll.slice(0, 5);
  const benchSlots = leftover.map((_, i) => ({
    key: `bench${i + 1}`, label: `SUB ${i + 1}`, realPos: 'bench', isBench: true, x: 0, y: 0,
  }));
  const pitch = {};
  starterSlots.forEach(slot => {
    const raw = result.assign[slot.key];
    pitch[slot.key] = {
      ...raw, teamLabel: team.label, teamId: team.id, club: team.club, year: team.year,
      nat: raw.nat || 'BRA', isBench: false, slotKey: slot.key,
    };
  });
  benchSlots.forEach((slot, idx) => {
    const raw = leftover[idx];
    pitch[slot.key] = {
      ...raw, teamLabel: team.label, teamId: team.id, club: team.club, year: team.year,
      nat: raw.nat || 'BRA', isBench: true, slotKey: slot.key,
    };
  });
  return { pitchSlots: [...starterSlots, ...benchSlots], pitch, totalOvr };
}

// Tenta TODAS as formações prontas e fica com a que rende o maior OVR
// titular somado pra esse elenco específico — usado pelo atalho "Já sei
// qual time eu quero" (o jogo escolhe por você).
export function autoFillSquadFromTeam(team, { fullBench = false } = {}) {
  const players = team.players;
  if (!players || players.length < 16) return null;
  // Time com XI e formação fixos (lendas de 2026, data/teams.js): os 11
  // primeiros entram exatamente nessa formação, banco = o resto por OVR.
  if (team.formation && FORMATIONS[team.formation]) {
    const xi = autoFillTeamIntoSlots({ ...team, players: players.slice(0, 11) }, buildPitchSlots(team.formation));
    if (xi) {
      const rest = players.slice(11).sort((a, b) => b.ovr - a.ovr);
      const bench = fullBench ? rest : rest.slice(0, 5);
      const benchSlots = bench.map((_, i) => ({ key: `bench${i + 1}`, label: `SUB ${i + 1}`, realPos: 'bench', isBench: true, x: 0, y: 0 }));
      const pitch = { ...xi.pitch };
      benchSlots.forEach((slot, i) => {
        pitch[slot.key] = { ...bench[i], teamLabel: team.label, teamId: team.id, club: team.club, year: team.year, nat: bench[i].nat || 'BRA', isBench: true, slotKey: slot.key };
      });
      return { formationKey: team.formation, pitchSlots: [...xi.pitchSlots, ...benchSlots], pitch, totalOvr: xi.totalOvr };
    }
  }
  let best = null;
  for (const formationKey of Object.keys(FORMATIONS)) {
    const built = autoFillTeamIntoSlots(team, buildPitchSlots(formationKey), { fullBench });
    if (!built) continue; // essa formação não fecha com esse elenco de jeito nenhum
    if (!best || built.totalOvr > best.totalOvr) best = { formationKey, ...built };
  }
  return best; // null se nenhuma formação fechar — não deveria acontecer com os elencos reais do jogo
}

// Elenco de um time de IA pronto pro motor: club/year/nat em cada jogador e,
// principalmente, TITULARES PRIMEIRO. O motor inteiro (getStarters,
// getEligibleRoster, simAiMatch, notas) escala `players.slice(0, 11)`. Os
// times históricos já vêm com o XI real nos 11 primeiros, mas os 40 clubes
// de 2026 vêm do elenco completo ordenado por posição (3 goleiros, 5
// zagueiros...), então entravam em campo só goleiros e defensores. Pra eles
// o XI sai da mesma escolha do atalho "Já sei qual time eu quero"
// (autoFillSquadFromTeam: a formação que rende o maior OVR titular, cada
// vaga com quem joga ali), e o resto vai pro banco (isBench, fora da força
// do time em teamStrength).
export function aiSquadPlayers(team) {
  const withMeta = (p) => ({ ...p, club: team.club, year: team.year, nat: p.nat || 'BRA' });
  // Lendas de 2026 já trazem o XI nos 11 primeiros (como os históricos).
  if (team.year === 2026 && !team.legend) {
    const built = autoFillSquadFromTeam(team, { fullBench: true });
    if (built) {
      // Titular escalado fora da posição primária (ex.: volante de zagueiro)
      // passa a ter a posição da vaga como primária — notas, chips e sorteio
      // de gol/lesão leem pos[0], e o que vale é a função em campo.
      const slotPos = Object.fromEntries(built.pitchSlots.map(sl => [sl.key, sl.realPos]));
      return Object.values(built.pitch).map(({ slotKey, teamLabel, teamId, ...p }) => {
        const role = p.isBench ? null : slotPos[slotKey];
        const pos = role && p.pos[0] !== role ? [role, ...p.pos.filter(x => x !== role)] : p.pos;
        return withMeta({ ...p, pos });
      });
    }
  }
  return team.players.map(withMeta);
}

// Fisher-Yates. `rand` é injetável porque o multiplayer precisa embaralhar de
// forma DETERMINÍSTICA (mesma seed em todos os peers → mesmo resultado); com
// Math.random cada cliente geraria uma ordem diferente e o campeonato inteiro
// desincronizaria.
function shuffle2(arr, rand = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Código de sala: 6 caracteres, letras maiúsculas e números sempre mesclados
// (garante pelo menos 1 letra e 1 número, não só um pedaço aleatório de um UUID).
const ROOM_CODE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ROOM_CODE_DIGITS = '0123456789';
function generateRoomCode() {
  const pool = ROOM_CODE_LETTERS + ROOM_CODE_DIGITS;
  let code;
  do {
    code = Array.from({ length: 6 }, () => pool[Math.floor(Math.random() * pool.length)]).join('');
  } while (!/[A-Z]/.test(code) || !/[0-9]/.test(code));
  return code;
}

// ============================================================
// MOTOR DE SIMULAÇÃO
// ============================================================
export function teamStrength(xi) {
  const vals = Object.values(xi).filter(p => !p.isBench);
  if (vals.length === 0) return 50;
  const baseOvr = vals.reduce((s, p) => s + p.ovr, 0) / vals.length;
  return Math.round(baseOvr * 10) / 10;
}

// Dificuldade: desloca o OVR de todos os jogadores dos times adversários
// (não mexe no time do usuário) antes de calcular a força de cada time —
// como o ajuste vive nos jogadores, ele sobrevive a recomputações de OVR
// no meio da temporada (troca por lesão/suspensão em teamsForRound).
const DIFFICULTY_LEVELS = {
  facil: { label: 'Fácil', short: 'Fácil', desc: 'IA joga abaixo do seu nível de papel.', aiOvrAdjust: -2 },
  normal: { label: 'Normal', short: 'Normal', desc: 'IA joga com o OVR original dos times sorteados.', aiOvrAdjust: 0 },
  dificil: { label: 'Difícil', short: 'Difícil', desc: 'IA joga acima do seu nível de papel.', aiOvrAdjust: 2 },
  // +3, não +5. Com +5 o Lendário era um muro, não uma dificuldade: a IA
  // ficava com 87,2 de média e o título exigia ~99 de OVR de time, enquanto o
  // MELHOR XI possível da base inteira (vendo os 56 times e escolhendo o
  // ótimo) dá 94 — ou seja, era matematicamente inalcançável pelo draft.
  // Medido no jogo: com OVR 95 deu 0 título em 3 temporadas; só com 99 saíram
  // 2 em 3. Com +3 um draft excelente (92) ganha ~43% das vezes e um draft
  // normal (85) quase nunca (2%) — difícil de verdade, mas possível.
  lendario: { label: 'Lendário', short: 'Lendário', desc: 'IA bem mais forte — precisa de um elenco excepcional.', aiOvrAdjust: 3 },
};
// Cor e peso no ranking de cada nível, num lugar só. O multiplicador estava
// escrito à mão no explicador de pontos; com o selo abaixo mostrando o mesmo
// número em outra tela, dois textos soltos acabariam discordando um dia.
// Precisa bater com DIFFICULTY_WEIGHT em server/routes/me.ts, que é quem de
// fato calcula os pontos.
const DIFFICULTY_UI = {
  facil: { tone: '#1F7A4D', mult: '× 0,5' },
  normal: { tone: '#4F5D57', mult: '× 1' },
  dificil: { tone: '#8F5D14', mult: '× 1,75' },
  lendario: { tone: '#B23B3B', mult: '× 3' },
};

// Selo da dificuldade, pra ficar à vista durante a temporada inteira. Não é
// enfeite: a dificuldade multiplica os pontos de ranking da campanha, então
// é ela que diz quanto o título vai valer. Sem isso dava pra jogar 38
// rodadas sem lembrar em que nível a temporada tinha começado.
function DifficultyBadge({ difficulty, style }) {
  const level = DIFFICULTY_LEVELS[difficulty];
  const ui = DIFFICULTY_UI[difficulty];
  if (!level || !ui) return null;
  return (
    <span
      title={`Dificuldade ${level.label} — campanha vale ${ui.mult} no ranking. ${level.desc}`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0,
        fontFamily: 'var(--font-mono)', fontSize: 10, fontWeight: 700,
        letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 1,
        padding: '4px 8px', borderRadius: 999, whiteSpace: 'nowrap',
        color: ui.tone, background: hexToRgba(ui.tone, 0.12),
        border: `1px solid ${hexToRgba(ui.tone, 0.4)}`,
        ...style,
      }}
    >
      {level.short}
      <span style={{ opacity: 0.65, fontWeight: 400 }}>{ui.mult}</span>
    </span>
  );
}

export function applyDifficultyToPlayers(players, difficultyKey) {
  const adjust = DIFFICULTY_LEVELS[difficultyKey]?.aiOvrAdjust || 0;
  if (adjust === 0) return players;
  return players.map(p => ({ ...p, ovr: Math.max(40, Math.min(99, p.ovr + adjust)) }));
}

// Simulação de disputa de pênaltis (5 cobranças + morte súbita)
function simulatePenalties(teamAId, teamBId, leagueTeams, rand = Math.random) {
  const teamA = leagueTeams.find(t => t.id === teamAId);
  const teamB = leagueTeams.find(t => t.id === teamBId);
  const ovA = teamA ? teamA.ovr : 70;
  const ovB = teamB ? teamB.ovr : 70;
  // OVR-based penalty hit rate: 50-85%
  const rateA = Math.min(0.85, Math.max(0.5, 0.65 + (ovA - 70) * 0.005));
  const rateB = Math.min(0.85, Math.max(0.5, 0.65 + (ovB - 70) * 0.005));
  let goalsA = 0, goalsB = 0;
  const kicks = [];
  for (let i = 0; i < 5; i++) {
    const a = rand() < rateA;
    if (a) goalsA++;
    // A pode decidir antes de B bater: depois do chute de A nesta rodada,
    // A ainda tem 4-i cobranças e B tem 5-i (a desta rodada incluída). Se
    // um lado já não alcança o outro, B nem bate (`b: null`) — antes o par
    // inteiro era jogado e a disputa seguia mesmo já decidida (ex.: 3x4
    // depois do 5º chute de A, com B ainda cobrando o seu).
    if (goalsB - goalsA > 4 - i || goalsA - goalsB > 5 - i) {
      kicks.push({ a, b: null, goalsA, goalsB });
      break;
    }
    const b = rand() < rateB;
    if (b) goalsB++;
    kicks.push({ a, b, goalsA, goalsB });
    // Encerramento antecipado: um time não alcança mais o outro mesmo
    // acertando tudo que falta (e o outro errando tudo) — ex.: 3x0 depois
    // de 3 cobranças com 2 restantes pra cada, o time de trás no máximo
    // empata 3x3 acertando as duas, nunca ultrapassa. Tinha um +1 sobrando
    // aqui que fazia a disputa continuar uma cobrança além da hora.
    const remaining = 4 - i;
    if (goalsA - goalsB > remaining || goalsB - goalsA > remaining) break;
  }
  // Sudden death if still tied
  let sdGuard = 0;
  while (goalsA === goalsB && sdGuard++ < 50) {
    const a = rand() < rateA;
    const b = rand() < rateB;
    if (a) goalsA++;
    if (b) goalsB++;
    kicks.push({ a, b, goalsA, goalsB, suddenDeath: true });
    if (goalsA !== goalsB) break;
  }
  // Estourou a trava das 50 cobranças ainda empatado (chance astronômica, mas
  // possível): sem desempate declarado, `goalsA > goalsB` dava a vaga sempre
  // ao time B por padrão. Uma cobrança de morte súbita decidida na moeda é
  // menos arbitrária do que premiar sempre o mesmo lado.
  if (goalsA === goalsB) {
    if (rand() < 0.5) goalsA++; else goalsB++;
    kicks.push({ a: goalsA > goalsB, b: goalsB > goalsA, goalsA, goalsB, suddenDeath: true });
  }
  return { winner: goalsA > goalsB ? teamAId : teamBId, goalsA, goalsB, kicks };
}

function poissonSample(lambda, rand = Math.random) {
  let L = Math.exp(-lambda), k = 0, p = 1;
  do { k++; p *= rand(); } while (p > L);
  return k - 1;
}

// ============================================================
// LIGA: round-robin + geração de eventos de partida
// ============================================================
const MY_TEAM_ID = '__myteam__';

// Calendario real do Brasileirao Serie A 2026 (Tabela Basica oficial da CBF,
// edicao 2026 - turno rodadas 1-19 + returno espelhado com mando invertido,
// exatamente como a CBF publica). IDs batem com as entradas ano:2026 de TEAMS.
export const SERIE_A_2026_TEAM_IDS = ['fluminense2026', 'gremio2026', 'botafogo2026', 'cruzeiro2026', 'saopaulo2026', 'flamengo2026', 'corinthians2026', 'bahia2026', 'mirassol2026', 'vasco2026', 'atleticomg2026', 'palmeiras2026', 'internacional2026', 'athleticopr2026', 'coritiba2026', 'bragantino2026', 'vitoria2026', 'remo2026', 'chapecoense2026', 'santos2026'];

// Gera calendário round-robin (todos contra todos, turno único)
function generateRoundRobin(teamIds) {
  const teams = [...teamIds];
  if (teams.length % 2 !== 0) teams.push(null);
  const n = teams.length;
  const rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const round = [];
    for (let i = 0; i < n / 2; i++) {
      const h = teams[i];
      const a = teams[n - 1 - i];
      if (h && a) round.push({ homeId: h, awayId: a });
    }
    rounds.push(round);
    const last = teams.pop();
    teams.splice(1, 0, last);
  }
  return rounds;
}

// Brasileirão: turno + returno (38 rodadas para 20 times)
export function generateDoubleRoundRobin(teamIds) {
  const first = generateRoundRobin(teamIds);
  const second = first.map(round => round.map(m => ({ homeId: m.awayId, awayId: m.homeId })));
  return [...first, ...second];
}

// Mesma conta de pontos/saldo usada pra atualizar a tabela do Brasileirão
// (3/1/0, desempate por saldo então gols pró) — extraída aqui pra dar pra
// avançar a tabela da divisão espelho da Série B sem duplicar a lógica de
// pontuação em dois lugares que podiam divergir.
export function applyRoundToTable(table, results) {
  return applyResults(table, results);
}

// Quantos times sobem/descem por temporada na Série A/B — 1º e 2º da Série B
// sobem direto; 3ºx6º e 4ºx5º jogam mata-mata de acesso (ida e volta) pela
// vaga. Isso soma 4 subindo, batendo com os 4 últimos da Série A caindo —
// as duas divisões continuam com 20 times na temporada seguinte.
export const RELEGATION_SPOTS = 4;
export const DIRECT_PROMOTION_SPOTS = 2;
export const PLAYOFF_ZONE = [3, 4, 5, 6]; // posições (1-based) que disputam o mata-mata

// A quem cada posição da zona de playoff enfrenta: 3ºx6º, 4ºx5º.
function playoffOpponentPosition(pos) {
  if (pos === 3) return 6; if (pos === 6) return 3;
  if (pos === 4) return 5; if (pos === 5) return 4;
  return null;
}

// Decide o que acontece no fim da fase regular da Série A/B, a partir da
// tabela final e da divisão atual — sem efeito colateral nenhum, só a
// resposta. Usada tanto pelo avanço rodada a rodada (goNextRound) quanto
// pela simulação direta (fastForwardBrasileirao), que sem isso tinham cada
// uma sua própria lógica de fim de temporada e a segunda nunca soube de
// promoção/rebaixamento.
export function resolveDivisionEnd(finalTable, myTeamId, myDivision) {
  const myPos = finalTable.findIndex(t => t.id === myTeamId) + 1;
  if (myDivision === 'A') {
    return { move: myPos > 20 - RELEGATION_SPOTS ? 'relegated' : 'stayed', tie: null };
  }
  if (myPos <= DIRECT_PROMOTION_SPOTS) return { move: 'promoted', tie: null };
  if (PLAYOFF_ZONE.includes(myPos)) {
    const oppPos = playoffOpponentPosition(myPos);
    const opponent = finalTable[oppPos - 1];
    // Quem está melhor colocado joga a volta em casa — mesma vantagem de
    // quem fez a fase regular melhor que a Copa já dá pro melhor cabeça de
    // chave (aqui não tem "cabeça de chave" formal, mas a lógica é a mesma).
    const betterPos = Math.min(myPos, oppPos);
    const leg1Match = betterPos === myPos ? { homeId: opponent.id, awayId: myTeamId } : { homeId: myTeamId, awayId: opponent.id };
    return { move: null, tie: { opponentId: opponent.id, opponentLabel: opponent.label, myPos, oppPos, leg1Match } };
  }
  return { move: 'stayed', tie: null };
}

// Sorteia `count` elencos de IA (com reposição se precisar) e monta os times
// completos, já com dificuldade aplicada — mesma lógica que startSeason e
// newSeason já tinham cada um a sua cópia; extraída aqui porque a Série A/B
// precisa de DUAS levas (uma por divisão) na mesma hora. `idxOffset` evita
// ids repetidos entre as duas levas (sem ele, a leva da Série B reiniciava
// o índice do zero e podia colidir com um id já usado na Série A).
function drawAiTeams(count, difficulty, idxOffset = 0, rand = Math.random) {
  let pool = [];
  while (pool.length < count) pool = [...pool, ...shuffle2([...TEAMS], rand)];
  return pool.slice(0, count).map((t, i) => {
    const idx = idxOffset + i;
    const playersWithMeta = applyDifficultyToPlayers(
      aiSquadPlayers(t),
      difficulty
    );
    return {
      id: `${t.id}_${idx}`,
      label: t.label,
      club: t.club,
      clubLogo: CLUB_LOGOS[t.club] || null,
      ovr: teamStrength(Object.fromEntries(playersWithMeta.map((p, i2) => [i2, p]))),
      players: playersWithMeta,
    };
  });
}

// Monta o pacote da divisão espelho (só IA, sem o jogador) — sorteia os 20
// times, gera as 38 rodadas e a tabela zerada. Usado pra Série A/B ter as
// "outras 20 vagas" existindo de verdade, mesmo o jogador nunca jogando lá
// diretamente (ela avança sozinha, um round por vez, junto da divisão do
// jogador — ver o novo trecho de goNextRound).
function buildMirrorDivision(difficulty, idxOffset, rand = Math.random) {
  const teams = drawAiTeams(20, difficulty, idxOffset, rand);
  const fixtures = generateDoubleRoundRobin(shuffle2(teams.map(t => t.id), rand));
  const table = teams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 }));
  return { teams, fixtures, table, round: 0 };
}

// Avança a divisão espelho em UM round (chamado toda vez que a divisão do
// jogador avança uma rodada, pra ficar em lockstep — ela não fica pra trás
// nem termina antes). `rand` determinístico por partida, mesmo padrão usado
// pros jogos que a IA resolve sozinha no resto da rodada do jogador.
function advanceMirrorDivision(division, seed) {
  if (!division || division.round >= division.fixtures.length) return division;
  const round = division.fixtures[division.round];
  const results = round.map(m => {
    const h = division.teams.find(t => t.id === m.homeId);
    const a = division.teams.find(t => t.id === m.awayId);
    const sim = simAiMatch(h, a, matchPrng(seed, `mirror-${division.round}`, m.homeId, m.awayId));
    return { homeId: m.homeId, awayId: m.awayId, homeGoals: sim.homeGoals, awayGoals: sim.awayGoals };
  });
  return { ...division, table: applyRoundToTable(division.table, results), round: division.round + 1 };
}

// Sorteia o adversário lendário da Supercopa do Brasil (Desafio do Dia) —
// semeado pela DATA (não por Math.random), então todo mundo que abrir o
// jogo no mesmo dia vê o mesmo confronto, e ele muda sozinho à meia-noite
// (hora local de cada um; sem ranking pra comparar, não precisa ser o mesmo
// instante pra todo mundo).
// Domingo é dia de chefão: o adversário sai dos 15 times mais fortes do
// acervo, joga com +2 de OVR além do Lendário e a vitória vale +100 (o
// servidor confere o dia da semana pelo dateKey).
const DAILY_BOSS_POOL = 15;
const DAILY_BOSS_OVR_BONUS = 2;
const avgTopOvr = (t) => {
  const ovrs = (t.players || []).map(p => p.ovr || 0).sort((a, b) => b - a).slice(0, 11);
  return ovrs.length ? ovrs.reduce((a, b) => a + b, 0) / ovrs.length : 0;
};
function getDailyChallengeOpponent(now = new Date()) {
  const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  const prng = makePrng(hashSeed(`daily-${dateKey}`));
  const isBoss = now.getDay() === 0;
  if (isBoss) {
    const strongest = [...TEAMS].sort((a, b) => avgTopOvr(b) - avgTopOvr(a)).slice(0, DAILY_BOSS_POOL);
    return { dateKey, opponent: strongest[Math.floor(prng() * strongest.length)], isBoss: true };
  }
  const shuffled = [...TEAMS].sort(() => prng() - 0.5);
  return { dateKey, opponent: shuffled[0], isBoss: false };
}

// ── Calendário da temporada ──────────────────────────────────────────────
// Datas das rodadas do Brasileirão: derivadas só do número de rodadas e do
// ano (função pura e determinística), então nada disso precisa ser salvo —
// save antigo continua funcionando e as datas são recalculadas na hora.
// Formato realista: começa no primeiro sábado a partir de 13/04, uma rodada
// por semana, com uma rodada de meio de semana (quarta) a cada 9 — é o que
// faz as 38 rodadas caberem entre abril e dezembro, como no campeonato real.
const SEASON_START_MONTH = 3; // abril (0-based)
const SEASON_START_DAY = 13;
const MIDWEEK_EVERY = 9;

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}
// Chave YYYY-MM-DD pra comparar/indexar dias sem esbarrar em fuso horário.
function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function buildSeasonCalendar(numRounds, year) {
  const dates = [];
  const d = new Date(year, SEASON_START_MONTH, SEASON_START_DAY);
  while (d.getDay() !== 6) d.setDate(d.getDate() + 1); // primeiro sábado
  for (let r = 0; r < numRounds; r++) {
    dates.push(new Date(d));
    if (d.getDay() === 3) d.setDate(d.getDate() + 3);              // quarta → sábado
    else if ((r + 1) % MIDWEEK_EVERY === 0) d.setDate(d.getDate() + 4); // sábado → quarta
    else d.setDate(d.getDate() + 7);                                // sábado → sábado
  }
  return dates;
}
// Índice da rodada que acontece nesse dia (ou -1). Recebe o mapa pronto pra
// não varrer o array de datas a cada célula do calendário.
function roundDateMap(dates) {
  const map = {};
  dates.forEach((d, i) => { map[dateKey(d)] = i; });
  return map;
}
// Grade do mês começando na segunda-feira, com null nas bordas.
function monthMatrix(year, month) {
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // seg=0 … dom=6
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => new Date(year, month, i + 1))];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

// Copa do Brasil — tabela de eliminatórias
const CUP_ROUND_NAMES = ['16 Avos de Final', 'Oitavas de Final', 'Quartas de Final', 'Semifinal', 'Final'];

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const FAST_SIM_ROUND_DELAY_MS = 450;
// A "Simulação direta" da Copa usa um ritmo próprio, mais lento que o do
// Brasileirão (FAST_SIM_ROUND_DELAY_MS) — o chaveamento ao vivo é a peça
// central do efeito (não um cálculo em segundo plano), e passando rápido
// demais cada fase decidida some antes de dar tempo de acompanhar.
const FAST_SIM_CUP_ROUND_DELAY_MS = 1600;
// Ritmo da animação "dia a dia" do calendário. O dia vazio precisa ser lento
// o bastante pra dar pra VER o tempo passando — com 18ms (valor anterior) os
// ~7 dias entre rodadas sumiam em 126ms e parecia que a simulação pulava de
// jogo em jogo. Como a 1x a temporada inteira leva ~35s, o modal tem um
// seletor de velocidade (1x/2x/4x) que divide esses tempos.
const CALENDAR_EMPTY_DAY_MS = 85;
const CALENDAR_MATCH_DAY_MS = 420;
const CALENDAR_SPEEDS = [1, 2, 4];
// Quanto o resumo da partida fica na tela sozinho no modo automático, antes de
// se fechar e liberar o avanço pra próxima rodada. Longo o bastante pra bater
// o olho nas notas, curto o bastante pra não virar espera.
const MATCH_SUMMARY_AUTO_MS = 4000;
// Quanto o chaveamento fica aberto sozinho no modo automático depois que uma
// fase é decidida. Precisa cobrir a animação dos classificados subindo (~1.2s)
// e ainda sobrar tempo pra ler a chave.
const BRACKET_ADVANCE_AUTO_MS = 4200;

// Texto que aparece durante a "simulação direta" — sem isso a espera fica
// morta na tela; com uma frase que muda a cada rodada dá a sensação de
// acompanhar o campeonato de verdade acontecendo, não só uma barra de espera.
function fastSimStatusText({ gameMode, round, totalRounds, table, myTeamId }) {
  if (gameMode === 'copa') {
    const roundName = CUP_ROUND_NAMES[Math.min(round, CUP_ROUND_NAMES.length - 1)] || 'Copa do Brasil';
    return `Simulando ${roundName}...`;
  }
  const roundNum = round + 1;
  const half = Math.ceil(totalRounds / 2);
  if (roundNum === half) return 'Fim do primeiro turno!';
  if (roundNum === half + 1) return 'Começando o returno...';
  if (roundNum >= totalRounds - 2) return 'Reta final do campeonato...';
  if (table && table.length >= 2) {
    const top2Gap = Math.abs((table[0]?.pts ?? 0) - (table[1]?.pts ?? 0));
    if (top2Gap <= 2 && roundNum > 5) return 'Briga acirrada pela liderança!';
    const myPos = myTeamId ? table.findIndex(t => t.id === myTeamId) : -1;
    if (myPos === 0 && roundNum > 5) return 'Seu time na ponta da tabela!';
    if (myPos >= table.length - 4 && myPos !== -1 && roundNum > 10) return 'Seu time brigando contra o rebaixamento!';
  }
  return `Simulando ${roundNum}ª rodada...`;
}

function generateCupFirstRound(teamIds) {
  const shuffled = shuffle2([...teamIds]);
  const matches = [];
  for (let i = 0; i + 1 < shuffled.length; i += 2)
    matches.push({ homeId: shuffled[i], awayId: shuffled[i + 1] });
  return matches;
}

// Pesos de propensão a marcar por posição — sem isso, um zagueiro tinha a
// mesma chance de artilheiro que o centroavante, e a lista de artilheiros
// saía completamente irreal (gols pulverizados entre o elenco todo).
const SCORE_WEIGHT_BY_POS = {
  ATA: 10, PD: 6, PE: 6, MEI: 4, MD: 3, ME: 3, MC: 2, VOL: 1, LD: 0.6, LE: 0.6, ZAG: 0.3,
};
const ASSIST_WEIGHT_BY_POS = {
  MEI: 10, PD: 6, PE: 6, MC: 5, MD: 4, ME: 4, VOL: 3, LD: 3, LE: 3, ATA: 2, ZAG: 1,
};
// Zagueiros e volantes tomam mais cartão (marcação dura); pontas e atacantes menos.
const CARD_WEIGHT_BY_POS = {
  ZAG: 3, VOL: 3, LD: 2, LE: 2, MC: 1.5, MD: 1, ME: 1, MEI: 1, PD: 0.8, PE: 0.8, ATA: 0.8, GOL: 0.4,
};
// Lesão bate mais em quem corre mais (pontas/atacantes/laterais) que em zagueiros/goleiro.
const INJURY_WEIGHT_BY_POS = {
  ATA: 1.2, PD: 1.15, PE: 1.15, VOL: 1, MC: 1, MEI: 1, MD: 1, ME: 1, LD: 1.05, LE: 1.05, ZAG: 0.85, GOL: 0.3,
};

// `boostOf` (opcional): multiplicador por jogador. Só o sorteio de autor de
// gol usa (p.scoreBoost) e só o Simulador 2026 preenche, com o ritmo real de
// gols de cada um — em todo outro modo o campo não existe e o peso é o de sempre.
function weightedPick(players, weightMap, rand, boostOf) {
  if (!players || players.length === 0) return null;
  const weights = players.map(p => (weightMap[p.pos[0]] ?? 1) * (0.5 + (p.ovr || 70) / 100) * (boostOf ? (boostOf(p) ?? 1) : 1));
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = rand() * total;
  for (let i = 0; i < players.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return players[i];
  }
  return players[players.length - 1];
}

// Times com XI muito reduzido (vários suspensos/lesionados de uma vez e banco
// curto) podem, em teoria, ficar sem nenhum jogador de linha — sem essa rede
// de segurança, weightedPick devolvia null e o `.name` explodia a simulação.
function pickGoalScorer(players, rand = Math.random) {
  const field = players.filter(p => !p.pos.includes('GOL'));
  const pool = field.length > 0 ? field : players;
  return weightedPick(pool, SCORE_WEIGHT_BY_POS, rand, p => p.scoreBoost)?.name ?? 'Jogador';
}

// Peso-base de um jogador no sorteio de autor de gol (o mesmo de weightedPick
// sem boost) — exportado pro Simulador 2026 calibrar `scoreBoost`.
export function baseScoreWeight(p) {
  if (p.pos.includes('GOL')) return 0;
  return (SCORE_WEIGHT_BY_POS[p.pos[0]] ?? 1) * (0.5 + (p.ovr || 70) / 100);
}

const OWN_GOAL_CHANCE = 0.045;
const ASSIST_CHANCE = 0.72;

// Pênalti sofrido durante o jogo em si — antes só existia cobrança nas
// disputas de pênalti (fim de jogo empatado na Copa), nunca dentro dos 90
// minutos de uma partida normal. Chance por TIME por jogo + taxa de acerto
// (a mesma taxa base usada nas disputas de shootout, ~65-85% por OVR).
// Média real de futebol: ~1 pênalti a cada 3-4 partidas (~28.6% de chance
// por partida). Os dois times rolam independente, então a chance de sair
// pelo menos um pênalti NA PARTIDA é 1-(1-p)² — não é o mesmo que a chance
// por time (senão a combinada ficaria quase o dobro do pretendido).
const PENALTY_AWARD_CHANCE_PER_TEAM = 0.155; // ~28.6% de chance de pênalti por partida (1 a cada ~3.5 jogos)
function penaltyScoreRate(ovr) { return Math.min(0.85, Math.max(0.5, 0.65 + (ovr - 70) * 0.005)); }

function pickAssister(players, scorerName, rand = Math.random) {
  const pool = players.filter(p => !p.pos.includes('GOL') && p.name !== scorerName);
  if (pool.length === 0) return null;
  return weightedPick(pool, ASSIST_WEIGHT_BY_POS, rand)?.name ?? null;
}

// ── Cartões, expulsões e lesões ─────────────────────────────────────────
const RED_CARD_CHANCE_PER_TEAM = 0.018;   // ~1 expulsão direta a cada ~55 jogos por time
const YELLOWS_PER_MATCH_AVG = 2.2;        // total combinado (Poisson) por partida
const INJURY_CHANCE_PER_TEAM = 0.05;      // ~1 lesao a cada ~20 jogos por time
const YELLOWS_FOR_SUSPENSION = 3;         // 3 amarelos acumulados = 1 jogo de suspensao

// Muitos nomes de jogadores se repetem entre times históricos diferentes
// (ex.: "Danilo" existe em 7 elencos distintos) — cartão/suspensão/lesão
// precisam ser identificados por time+nome, senão um jogador suspenso num
// time "contamina" um homônimo completamente saudável de outro clube.
// Normaliza nome de jogador pra comparação (remove acento, ignora
// maiúsculas/espaços nas pontas) — a base tem o mesmo jogador grafado de
// formas diferentes em cartas de anos/times distintos (ex.: "Rogerio Ceni"
// vs "Rogério Ceni"), e sem normalizar isso o bloqueio de "mesmo jogador em
// duas épocas" falha silenciosamente pra esses casos.
function normalizePlayerName(name) {
  return (name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function playerKey(teamId, name) { return `${teamId}::${name}`; }
function splitPlayerKey(key) {
  const sep = key.indexOf('::');
  return { teamId: key.slice(0, sep), name: key.slice(sep + 2) };
}
const RED_SUSPENSION_ROUNDS = 1;
const INJURY_MIN_ROUNDS = 1;
const INJURY_MAX_ROUNDS = 3;

// Chefe do Departamento Médico — narra as lesões com a energia exagerada e
// hiperbólica de um comentarista, sempre no grito, sempre épico até pra uma
// entorse boba.
const MEDICAL_CHIEF_NAME = 'Dr. Trovão';
const MEDICAL_QUOTES = [
  'MEU DEUS DO CÉU, olha o tamanho da pancada, isso aí é osso!!',
  'CALMA, CALMA, o bicho é forte, mas hoje o campo ganhou dele!',
  'SURREAL, gente, já mandei o fisioterapeuta correndo igual bólido!',
  'ISSO NÃO É NORMAL, minha nossa senhora, já chama a maca!',
  'Óooo, doeu só de ver, viu! Time já tá sentindo falta dele lá atrás!',
  'Fica tranquilo, torcida, aqui no departamento médico é OUTRO NÍVEL de cuidado!',
  'GIGANTE o esforço, mas o corpo cobrou a conta, é osso, rapaziada!',
  'Já falei, já avisei: reposição de eletrólito é O SEGREDO, mas hoje não teve jeito!',
];
function medicalQuote(rand = Math.random) {
  return MEDICAL_QUOTES[Math.floor(rand() * MEDICAL_QUOTES.length)];
}

// Titulares de um time = 11 primeiros do array (convenção já usada no resto do
// código: times historicos vêm com titulares antes dos reservas no SQL, e o
// time do próprio usuário já chega aqui só com os 11 titulares).
function getStarters(team) {
  return (team?.players || []).slice(0, 11);
}

// Garante titulares antes de reservas num array de jogadores marcados com
// isBench — necessário porque o elenco do próprio usuário vem de um objeto
// (pitch) cuja ordem de inserção não segue a ordem das posições no campinho.
function partitionStartersFirst(players) {
  return [...players].sort((a, b) => (a?.isBench ? 1 : 0) - (b?.isBench ? 1 : 0));
}

// Brasileirão Atual no multiplayer: dois jogadores da sala não podem escolher
// o mesmo clube real (quebraria o cruzamento id-de-clube → fixtures/
// leagueTeams). Único lugar do multiplayer com essa checagem — todo o resto
// de multiUpdateMyTeam é merge cego, então essa validação central que evita
// a corrida.
function claimedByAnotherPlayer(players, pid, teamId) {
  return Object.entries(players).some(([otherId, p]) => otherId !== pid && p.serieAtualTeamId === teamId);
}

// Troca titulares indisponíveis (suspensos/lesionados) por reservas elegíveis
// (mesma posição primária se possível). Se não houver substituto, o time joga
// com um a menos naquela vaga. Retorna o XI efetivo + um log de trocas pra feed/aviso.
function getEligibleRoster(team, unavailableNames) {
  const all = team?.players || [];
  if (!unavailableNames || unavailableNames.size === 0) return { players: all.slice(0, 11), changes: [], fullRoster: all };
  const isUnavailable = p => unavailableNames.has(playerKey(team.id, p.name));
  const starters = all.slice(0, 11);
  const bench = all.slice(11).filter(p => !isUnavailable(p));
  const changes = [];
  const result = [];
  starters.forEach(p => {
    if (!isUnavailable(p)) { result.push(p); return; }
    const idx = bench.findIndex(b => b.pos?.[0] === p.pos?.[0]);
    const sub = idx !== -1 ? bench.splice(idx, 1)[0] : (bench.length ? bench.splice(0, 1)[0] : null);
    if (sub) { result.push({ ...sub, isBench: false }); changes.push({ out: p.name, in: sub.name }); }
    else changes.push({ out: p.name, in: null });
  });
  // `bench` aqui sobrou só com quem não entrou no XI (splice remove os usados)
  // — junto com o XI ajustado, forma o elenco completo pra essa rodada, pra
  // não perder o banco caso role uma 2a troca (lesão cosmética) na mesma partida.
  return { players: result, changes, fullRoster: [...result, ...bench] };
}

// Monta a visão do elenco pra EXIBIÇÃO (Ver Elenco de qualquer time, aba
// Elenco do próprio time): titulares já com a troca automática de
// suspensos/lesionados aplicada — nunca mostra quem está fora como titular
// — banco restante, e uma lista separada de desfalques com o motivo e, se
// era titular, quem entrou no lugar (ou aviso de que não tinha reserva na
// posição, então o time joga com um a menos). Ambos ordenados por posição
// (GOL → defesa → meio → ataque), não pela ordem de inserção no elenco.
export function buildSquadView(team, suspensions, injuries) {
  if (!team) return { starters: [], bench: [], unavailable: [] };
  const all = team.players || [];
  const prefix = `${team.id}::`;
  const suspendedNames = new Set(Object.entries(suspensions || {}).filter(([k, left]) => left > 0 && k.startsWith(prefix)).map(([k]) => k.slice(prefix.length)));
  const injuredNames = new Set(Object.entries(injuries || {}).filter(([k, left]) => left > 0 && k.startsWith(prefix)).map(([k]) => k.slice(prefix.length)));
  const { players: effectiveStarters, changes } = getEligibleRoster(team, unavailableNamesFrom(suspensions, injuries));
  const changeByOut = new Map(changes.map(c => [c.out, c.in]));
  const startersNames = new Set(effectiveStarters.map(p => p.name));
  const bench = all.slice(11).filter(p => !startersNames.has(p.name) && !suspendedNames.has(p.name) && !injuredNames.has(p.name));
  const unavailable = all
    .filter(p => suspendedNames.has(p.name) || injuredNames.has(p.name))
    .map(p => ({
      ...p,
      reason: suspendedNames.has(p.name) ? 'suspenso' : 'lesionado',
      replacementName: changeByOut.get(p.name) || null,
      shortOnSubs: changeByOut.has(p.name) && !changeByOut.get(p.name),
    }));
  const byPos = (a, b) => posOrderIndex(a.pos?.[0]) - posOrderIndex(b.pos?.[0]);
  return {
    starters: [...effectiveStarters].sort(byPos),
    bench: [...bench].sort(byPos),
    unavailable,
  };
}

function decideRedCards(rand) {
  return { home: rand() < RED_CARD_CHANCE_PER_TEAM, away: rand() < RED_CARD_CHANCE_PER_TEAM };
}

// Expulsão reduz a propria expectativa de gols e aumenta a do adversário
// (vantagem numérica) — mais simples e robusto que simular minuto a minuto.
// `redCount` soma expulsões diretas + segundo amarelo, então 2 expulsões no
// mesmo time (raríssimo, mas possível) penalizam mais que 1.
function applyRedCardEffect(homeExp, awayExp, homeReds, awayReds) {
  let h = homeExp, a = awayExp;
  for (let i = 0; i < homeReds; i++) { h *= 0.65; a *= 1.2; }
  for (let i = 0; i < awayReds; i++) { a *= 0.65; h *= 1.2; }
  return [h, a];
}

// Time da casa joga um pouco melhor que "no papel" (torcida, viagem do
// visitante, familiaridade com o gramado) — efeito pequeno de propósito.


// Gera os cartões (amarelo/vermelho) de uma partida. Compartilhado entre a
// versão detalhada (com minuto, via randMin) e a versão leve de fundo (sem
// minuto) — assim o 2o amarelo vira expulsão do mesmo jeito nos dois casos.
// Precisa rodar ANTES de sortear os gols pra expulsão (direta ou por 2o
// amarelo) já entrar no cálculo de expectativa de gols daquela partida.
function pickMatchCards(homeTeam, homeXI, awayTeam, awayXI, rand, randMin) {
  const events = [];
  const yellowCounts = new Map();
  const sentOff = new Set();

  const addYellow = (team, xi) => {
    const pool = xi.filter(p => !sentOff.has(p.name));
    if (pool.length === 0) return;
    const player = weightedPick(pool, CARD_WEIGHT_BY_POS, rand);
    const prior = yellowCounts.get(player.name) || 0;
    if (prior >= 1) {
      // Segundo amarelo na partida = expulso.
      sentOff.add(player.name);
      events.push({ type: 'red', minute: randMin ? randMin() : undefined, teamId: team.id, teamLabel: team.label, player: player.name, secondYellow: true });
    } else {
      yellowCounts.set(player.name, prior + 1);
      events.push({ type: 'yellow', minute: randMin ? randMin() : undefined, teamId: team.id, teamLabel: team.label, player: player.name });
    }
  };

  const yellowCount = poissonSample(YELLOWS_PER_MATCH_AVG, rand);
  for (let i = 0; i < yellowCount; i++) {
    const isHome = rand() < 0.5;
    addYellow(isHome ? homeTeam : awayTeam, isHome ? homeXI : awayXI);
  }

  // Vermelho direto (independente do 2o amarelo) — 1 por time no máximo.
  const reds = decideRedCards(rand);
  if (reds.home) {
    const pool = homeXI.filter(p => !sentOff.has(p.name));
    if (pool.length > 0) {
      const player = weightedPick(pool, CARD_WEIGHT_BY_POS, rand);
      sentOff.add(player.name);
      events.push({ type: 'red', minute: randMin ? randMin(20, 90) : undefined, teamId: homeTeam.id, teamLabel: homeTeam.label, player: player.name });
    }
  }
  if (reds.away) {
    const pool = awayXI.filter(p => !sentOff.has(p.name));
    if (pool.length > 0) {
      const player = weightedPick(pool, CARD_WEIGHT_BY_POS, rand);
      sentOff.add(player.name);
      events.push({ type: 'red', minute: randMin ? randMin(20, 90) : undefined, teamId: awayTeam.id, teamLabel: awayTeam.label, player: player.name });
    }
  }

  const homeRedCount = events.filter(e => e.type === 'red' && e.teamId === homeTeam.id).length;
  const awayRedCount = events.filter(e => e.type === 'red' && e.teamId === awayTeam.id).length;
  return { events, homeRedCount, awayRedCount };
}


// Sorteia quem fez o gol (e a assistência) — usado tanto no jogo detalhado
// do usuário quanto na simulação leve dos outros jogos da rodada, pra que
// artilheiros/assistências também contem os gols de partidas que não têm
// minuto a minuto (senão a simulação direta nunca alimentava esses rankings).
function pickGoalOutcome(scoringTeam, scoringXI, concedingTeam, concedingXI, rand) {
  const isOwnGoal = rand() < OWN_GOAL_CHANCE;
  const scorer = isOwnGoal ? pickGoalScorer(concedingXI, rand) : pickGoalScorer(scoringXI, rand);
  const hasAssist = !isOwnGoal && rand() < ASSIST_CHANCE;
  return {
    teamId: scoringTeam.id,
    teamLabel: scoringTeam.label,
    scorer,
    isOwnGoal,
    ownGoalTeamLabel: isOwnGoal ? concedingTeam.label : undefined,
    assist: hasAssist ? pickAssister(scoringXI, scorer, rand) : null,
  };
}

// ============================================================
// SUBSTITUIÇÕES + MINUTOS DA PARTIDA
// ============================================================
// O placar sai em bloco (Poisson pela força dos titulares) — não existe força
// por minuto. Então as trocas são de apresentação + nota + jogo disputado:
// nunca mudam o placar. Tudo aqui usa um PRNG PRÓPRIO, derivado do resultado
// já sorteado (`matchDetailPrng`), pra não consumir nenhum número do `rand`
// da partida: placar, autores, cartões e lesões continuam exatamente iguais
// ao que eram antes das trocas existirem, e "Só o resultado"/"Jogar ao vivo"/
// recarregar dão o mesmo jogo minuto a minuto.
export const MAX_SUBS = 5;
export const MAX_SUB_STOPS = 3; // paradas fora o intervalo (regra atual)
export const HALFTIME_SUB_MINUTE = 46;
const SUB_COUNT_DIST = [[5, 0.38], [4, 0.27], [3, 0.2], [2, 0.1], [1, 0.05]];
const HALFTIME_SUB_CHANCE = 0.3;
const ATTACK_POS = new Set(['ATA', 'PD', 'PE', 'MEI']);
const HOLD_POS = new Set(['ZAG', 'VOL']);
const SECTOR_OF = { GOL: 'gk', ZAG: 'df', LD: 'df', LE: 'df', VOL: 'md', MC: 'md', MD: 'md', ME: 'md', MEI: 'md', PD: 'at', PE: 'at', ATA: 'at' };

// Time controlado por uma pessoa nunca troca sozinho: o "meu time" dos modos
// clássicos, humanos do multiplayer e o clube do usuário no Modo Carreira.
export function isManualTeam(team) {
  return !!team && (team.id === MY_TEAM_ID || !!team.isHuman || !!team.userControlled);
}

// Dá pra fazer mais uma troca manual neste minuto? (5 no total; minuto novo
// fora do intervalo abre uma parada, até 3.)
export function canMakeManualSub(subs, minute) {
  if (subs.length >= MAX_SUBS) return false;
  const isHalftime = minute === 45 || minute === HALFTIME_SUB_MINUTE;
  if (isHalftime || subs.some(s => s.minute === minute)) return true;
  return subStopsUsed(subs) < MAX_SUB_STOPS;
}

// Parada de substituição: qualquer minuto com troca, menos o intervalo.
export function subStopsUsed(subs) {
  return new Set(subs.filter(s => s.minute !== HALFTIME_SUB_MINUTE && s.minute !== 45).map(s => s.minute)).size;
}

function matchDetailPrng(homeTeam, awayTeam, homeGoals, awayGoals, discipline, goals) {
  const sig = `${homeTeam.id}|${awayTeam.id}|${homeGoals}-${awayGoals}|${goals.map(g => g.scorer).join(',')}|${discipline.map(d => `${d.type}:${d.player}`).join(',')}`;
  return makePrng(hashSeed(`detail|${sig}`));
}

// Minutos de cartões, lesões e gols (antes sorteados com Math.random dentro de
// buildLiveMatchEvents — o que fazia o mesmo jogo ter minutos diferentes a
// cada vez). Também garante a ordem que faz sentido: o 2º amarelo vem depois
// do 1º, e quem se machuca não tem lance depois de sair.
function assignMatchMinutes(discipline, goals, homeTeam, rand) {
  const usedMin = new Set();
  const randMin = (minM = 1, maxM = 90) => {
    for (let i = 0; i < 40; i++) {
      const m = Math.floor(rand() * (maxM - minM + 1)) + minM;
      if (!usedMin.has(m)) { usedMin.add(m); return m; }
    }
    for (let m = minM; m <= maxM; m++) if (!usedMin.has(m)) { usedMin.add(m); return m; }
    return minM;
  };
  const disc = discipline.map(ev => ({ ...ev, minute: ev.type === 'red' && !ev.secondYellow ? randMin(20, 90) : randMin() }));
  const gl = goals.map(g => ({ ...g, minute: randMin() }));
  // 2º amarelo depois do 1º do mesmo jogador
  disc.forEach(ev => {
    if (ev.type !== 'red' || !ev.secondYellow) return;
    const first = disc.find(y => y.type === 'yellow' && y.teamId === ev.teamId && y.player === ev.player);
    if (first && first.minute > ev.minute) [first.minute, ev.minute] = [ev.minute, first.minute];
  });
  // Lesão depois do último lance do próprio jogador
  disc.forEach(ev => {
    if (ev.type !== 'injury') return;
    const own = playerEventMinutes(disc, gl, homeTeam.id, ev.teamId, ev.player).filter(m => m !== ev.minute);
    const last = own.length ? Math.max(...own) : 0;
    if (last >= ev.minute) ev.minute = Math.min(90, last + 1 + Math.floor(rand() * Math.max(1, 89 - last)));
  });
  return { disc, gl };
}

// Minutos em que um jogador (de `teamId`) aparece em algum lance.
function playerEventMinutes(disc, gl, homeId, teamId, name) {
  const mins = [];
  disc.forEach(ev => { if (ev.teamId === teamId && ev.player === name) mins.push(ev.minute); });
  gl.forEach(g => {
    if (g.isOwnGoal) { if (g.teamId !== teamId && g.scorer === name) mins.push(g.minute); return; }
    if (g.teamId === teamId && (g.scorer === name || g.assist === name)) mins.push(g.minute);
  });
  return mins;
}

function bestBenchFor(bench, used, outPlayer, prefer, rand) {
  const outPos = outPlayer.pos?.[0];
  const outSector = SECTOR_OF[outPos];
  let best = null, bestScore = -Infinity;
  bench.forEach(p => {
    if (used.has(p.name)) return;
    const pos = p.pos?.[0];
    const isGk = pos === 'GOL';
    if (isGk !== (outPos === 'GOL')) return; // goleiro só entra por goleiro
    let s = (p.ovr || 60);
    if ((p.pos || []).includes(outPos)) s += 8;
    else if (SECTOR_OF[pos] === outSector) s += 4;
    if (prefer === 'attack' && ATTACK_POS.has(pos)) s += 6;
    if (prefer === 'hold' && HOLD_POS.has(pos)) s += 6;
    s += rand() * 4;
    if (s > bestScore) { bestScore = s; best = p; }
  });
  return best;
}

// Gera as trocas de UM time automático. `xi` = titulares, banco = o resto de
// team.players. Devolve [{ minute, teamId, playerOut, playerIn, inPos, reason }].
function planAutoSubs(team, xi, ctx, rand) {
  const bench = (team.players || []).slice(11).filter(p => !xi.some(x => x.name === p.name));
  if (!bench.length) return [];
  const { disc, gl, homeId } = ctx;
  const subs = [];
  const used = new Set();
  const onField = new Map(xi.map(p => [p.name, p]));
  const sentOff = new Set(disc.filter(e => e.type === 'red' && e.teamId === team.id).map(e => e.player));
  const lastMin = (name) => {
    const m = playerEventMinutes(disc, gl, homeId, team.id, name);
    return m.length ? Math.max(...m) : 0;
  };
  const scoreAt = (m) => {
    let f = 0, a = 0;
    gl.forEach(g => { if (g.minute < m) { if (g.teamId === team.id) f++; else a++; } });
    return f - a;
  };
  const doSub = (minute, outP, inP, reason) => {
    onField.delete(outP.name);
    used.add(inP.name);
    subs.push({ type: 'substitution', minute, teamId: team.id, teamLabel: team.label, playerOut: outP.name, playerIn: inP.name, inPos: inP.pos?.[0], reason, auto: true });
  };

  // Lesão: troca forçada, conta no limite e numa parada.
  const inj = disc.find(e => e.type === 'injury' && e.teamId === team.id && onField.has(e.player));
  if (inj) {
    const outP = onField.get(inj.player);
    const inP = bestBenchFor(bench, used, outP, null, rand);
    if (inP) doSub(inj.minute, outP, inP, 'injury');
  }

  // Quantas trocas no total
  let roll = rand(), target = 3;
  for (const [n, p] of SUB_COUNT_DIST) { if ((roll -= p) <= 0) { target = n; break; } }
  let remaining = Math.min(MAX_SUBS, target) - subs.length;
  if (remaining <= 0) return subs;

  const slots = [];
  if (rand() < HALFTIME_SUB_CHANCE && !(inj && inj.minute === HALFTIME_SUB_MINUTE)) { slots.push(HALFTIME_SUB_MINUTE); remaining--; }
  const stopsLeft = MAX_SUB_STOPS - subStopsUsed(subs);
  if (remaining > 0 && stopsLeft > 0) {
    const k = Math.max(1, Math.min(stopsLeft, remaining, 1 + Math.floor(rand() * 3)));
    const taken = new Set(subs.map(s => s.minute));
    const mins = [];
    for (let tries = 0; mins.length < k && tries < 60; tries++) {
      const m = 55 + Math.floor(rand() * 31);
      if (!mins.includes(m) && !taken.has(m)) mins.push(m);
    }
    mins.sort((a, b) => a - b);
    const per = mins.map(() => 1);
    let extra = remaining - mins.length;
    while (extra > 0 && per.some(c => c < 3)) {
      const i = Math.floor(rand() * per.length);
      if (per[i] < 3) { per[i]++; extra--; }
    }
    mins.forEach((m, i) => { for (let j = 0; j < per[i]; j++) slots.push(m); });
  }

  slots.forEach(minute => {
    if (subs.length >= MAX_SUBS) return;
    const diff = scoreAt(minute);
    const prefer = diff < 0 ? 'attack' : diff > 0 ? 'hold' : null;
    const yellowBefore = new Set(disc.filter(e => e.type === 'yellow' && e.teamId === team.id && e.minute < minute).map(e => e.player));
    const scoredBefore = new Set(gl.filter(g => g.minute < minute && g.teamId === team.id && !g.isOwnGoal).map(g => g.scorer));
    const candidates = [...onField.values()].filter(p => p.pos?.[0] !== 'GOL' && !sentOff.has(p.name) && lastMin(p.name) < minute);
    if (!candidates.length) return;
    const weights = candidates.map(p => {
      const pos = p.pos?.[0];
      let w = 1 + Math.max(0, (90 - (p.ovr || 70)) / 12);
      if (yellowBefore.has(p.name)) w += 3;
      if (diff > 0 && ATTACK_POS.has(pos)) w += 2;
      if (diff < 0 && HOLD_POS.has(pos)) w += 1.5;
      if (scoredBefore.has(p.name)) w *= 0.4;
      return w;
    });
    let r = rand() * weights.reduce((s, w) => s + w, 0);
    let outP = candidates[candidates.length - 1];
    for (let i = 0; i < candidates.length; i++) { if ((r -= weights[i]) <= 0) { outP = candidates[i]; break; } }
    const inP = bestBenchFor(bench, used, outP, prefer, rand);
    if (!inP) return;
    const reason = yellowBefore.has(outP.name) ? 'yellow' : diff > 0 && ATTACK_POS.has(outP.pos?.[0]) ? 'tired' : 'tactical';
    doSub(minute, outP, inP, reason);
  });
  return subs;
}

// Quem entrou pode marcar/dar assistência: cada gol depois da entrada tem
// chance proporcional (mesmos pesos por posição) de passar pra um reserva em
// campo. O placar não muda — só o autor.
function reattributeGoalsToSubs(gl, team, xi, subs, rand) {
  if (!subs.length) return;
  const byName = new Map((team.players || []).map(p => [p.name, p]));
  const w = (p, table) => (table[p.pos?.[0]] ?? 1) * (0.5 + (p.ovr || 70) / 100);
  gl.forEach(g => {
    if (g.teamId !== team.id || g.isOwnGoal) return;
    const ins = subs.filter(s => s.minute < g.minute).map(s => byName.get(s.playerIn)).filter(Boolean);
    if (!ins.length) return;
    const outs = new Set(subs.filter(s => s.minute < g.minute).map(s => s.playerOut));
    const field = [...xi.filter(p => !outs.has(p.name)), ...ins].filter(p => p.pos?.[0] !== 'GOL');
    if (!g.isPenalty) {
      const total = field.reduce((s, p) => s + w(p, SCORE_WEIGHT_BY_POS), 0);
      const subW = ins.filter(p => p.pos?.[0] !== 'GOL').reduce((s, p) => s + w(p, SCORE_WEIGHT_BY_POS), 0);
      if (total > 0 && rand() < subW / total) {
        const pick = weightedPick(ins.filter(p => p.pos?.[0] !== 'GOL'), SCORE_WEIGHT_BY_POS, rand);
        if (pick) {
          const prev = g.scorer;
          g.scorer = pick.name;
          if (g.assist === pick.name) g.assist = prev;
        }
      }
    }
    if (g.assist) {
      const pool = field.filter(p => p.name !== g.scorer);
      const total = pool.reduce((s, p) => s + w(p, ASSIST_WEIGHT_BY_POS), 0);
      const subPool = ins.filter(p => p.name !== g.scorer && p.pos?.[0] !== 'GOL');
      const subW = subPool.reduce((s, p) => s + w(p, ASSIST_WEIGHT_BY_POS), 0);
      if (total > 0 && subPool.length && rand() < subW / total) {
        const pick = weightedPick(subPool, ASSIST_WEIGHT_BY_POS, rand);
        if (pick) g.assist = pick.name;
      }
    }
  });
}

// Constrói o feed de eventos "ao vivo" (com minuto pra animação) A PARTIR do
// resultado que simAiMatch já decidiu — minutos, trocas e tudo mais já vêm
// prontos e determinísticos em `sim.timeline`; aqui só entram os textos de
// apresentação (rótulo do time, frase do médico).
export function buildLiveMatchEvents(sim, homeTeam, homeXI, awayTeam) {
  const labelOf = (id) => (id === homeTeam.id ? homeTeam.label : awayTeam.label);
  const qRand = makePrng(hashSeed(`quote|${homeTeam.id}|${awayTeam.id}|${sim.homeGoals}-${sim.awayGoals}`));
  return (sim.timeline || []).map(ev => {
    if (ev.type === 'injury') return { ...ev, teamLabel: labelOf(ev.teamId), medicalQuote: medicalQuote(qRand) };
    if (ev.type === 'goal') return ev;
    return { ...ev, teamLabel: ev.teamLabel || labelOf(ev.teamId) };
  });
}

// Nota de jogo por jogador (estilo 6.5, 8.2). Quem saiu fica com os lances
// até a saída e o bônus de resultado proporcional aos minutos; quem entrou
// parte de 6,0 com o bônus proporcional ao tempo em campo.
const RATING_BASE = 6.0;
const RATING_DEFENSIVE_POS = new Set(['GOL', 'ZAG', 'LD', 'LE', 'VOL']);
function ratingEventDeltas(events) {
  const ratings = new Map();
  const add = (name, d) => ratings.set(name, (ratings.get(name) ?? RATING_BASE) + d);
  events.forEach(ev => {
    if (ev.type === 'goal') {
      if (ev.isOwnGoal) add(ev.scorer, -1.3);
      else add(ev.scorer, 1.8);
      if (ev.assist) add(ev.assist, 0.7);
    } else if (ev.type === 'yellow') add(ev.player, -0.4);
    else if (ev.type === 'red') add(ev.player, ev.secondYellow ? -1.2 : -1.5);
  });
  return ratings;
}
function resultBonus(pos, teamGoals, oppGoals) {
  let b = 0;
  if (teamGoals > oppGoals) b += 0.4;
  else if (teamGoals < oppGoals) b -= 0.3;
  if (oppGoals === 0 && RATING_DEFENSIVE_POS.has(pos)) b += 0.3;
  return b;
}
function finishRating(r) {
  return Math.round(Math.max(4, Math.min(10, r)) * 10) / 10;
}
function computeMatchRatings(homeTeam, homeXI, awayTeam, awayXI, events, homeGoals, awayGoals, rand, subs = [], subRand = rand) {
  const ratings = ratingEventDeltas(events);
  const outAt = new Map(subs.map(s => [`${s.teamId}|${s.playerOut}`, s.minute]));
  const finalize = (team, xi, teamGoals, oppGoals) => xi.map(p => {
    const out = outAt.get(`${team.id}|${p.name}`);
    const mins = out != null ? out : 90;
    let r = (ratings.get(p.name) ?? RATING_BASE) + resultBonus(p.pos?.[0], teamGoals, oppGoals) * (mins / 90);
    r += (rand() - 0.5) * 0.6;
    const row = { name: p.name, teamId: team.id, teamLabel: team.label, pos: p.pos?.[0], rating: finishRating(r) };
    if (out != null) row.subOut = out;
    return row;
  });
  const rows = [...finalize(homeTeam, homeXI, homeGoals, awayGoals), ...finalize(awayTeam, awayXI, awayGoals, homeGoals)];
  subs.forEach(s => {
    const isHome = s.teamId === homeTeam.id;
    const team = isHome ? homeTeam : awayTeam;
    const [tg, og] = isHome ? [homeGoals, awayGoals] : [awayGoals, homeGoals];
    const mins = Math.max(1, 90 - s.minute);
    let r = (ratings.get(s.playerIn) ?? RATING_BASE) + resultBonus(s.inPos, tg, og) * (mins / 90);
    r += (subRand() - 0.5) * 0.6;
    rows.push({ name: s.playerIn, teamId: team.id, teamLabel: team.label, pos: s.inPos, rating: finishRating(r), subIn: s.minute });
  });
  return rows;
}

// Notas do time de uma PESSOA depois das trocas manuais dela (o motor já deu
// nota aos 11 que começaram): recalcula quem saiu e quem entrou a partir dos
// lances que realmente aconteceram com cada um (`events`, já com o autor
// corrigido pra quem estava em campo). Quem entrou passa a contar o jogo.
// subs: [{ minute, playerOut, playerIn, inPos }]
export function withManualSubRatings(ratings, subs, { teamId, teamLabel, goalsFor, goalsAgainst, events, rand = Math.random }) {
  if (!subs?.length) return ratings;
  const deltas = ratingEventDeltas((events || []).filter(ev => (ev.type === 'goal' ? (ev.isOwnGoal ? ev.teamId !== teamId : ev.teamId === teamId) : ev.teamId === teamId)));
  const outAt = new Map(subs.map(s => [s.playerOut, s.minute]));
  const next = ratings.map(r => {
    if (r.teamId !== teamId || !outAt.has(r.name)) return r;
    const m = outAt.get(r.name);
    const base = deltas.get(r.name) ?? RATING_BASE;
    return { ...r, rating: finishRating(base + resultBonus(r.pos, goalsFor, goalsAgainst) * (m / 90) + (rand() - 0.5) * 0.4), subOut: m };
  });
  subs.forEach(s => {
    if (next.some(r => r.teamId === teamId && r.name === s.playerIn)) return;
    const mins = Math.max(1, 90 - s.minute);
    const base = deltas.get(s.playerIn) ?? RATING_BASE;
    next.push({ name: s.playerIn, teamId, teamLabel, pos: s.inPos, rating: finishRating(base + resultBonus(s.inPos, goalsFor, goalsAgainst) * (mins / 90) + (rand() - 0.5) * 0.6), subIn: s.minute });
  });
  return next;
}

// Lances do time de uma pessoa depois das trocas manuais: o motor sorteou
// autor/cartão entre os 11 que começaram, então um lance de quem já saiu
// passa pra quem entrou no lugar dele (corrente de trocas seguida até o fim).
export function remapEventForSubs(ev, subs, teamId) {
  if (!subs?.length) return ev;
  const current = (name) => {
    let n = name;
    for (const s of subs) if (s.playerOut === n && s.minute <= ev.minute) n = s.playerIn;
    return n;
  };
  if (ev.type === 'goal') {
    const next = { ...ev };
    if (ev.isOwnGoal) { if (ev.teamId !== teamId) next.scorer = current(ev.scorer); }
    else if (ev.teamId === teamId) { next.scorer = current(ev.scorer); if (ev.assist) next.assist = current(ev.assist); }
    return next;
  }
  if ((ev.type === 'yellow' || ev.type === 'red' || ev.type === 'injury') && ev.teamId === teamId) {
    const p = current(ev.player);
    return p === ev.player ? ev : { ...ev, player: p };
  }
  return ev;
}

// Versão leve pra jogos que não estão sendo assistidos (resto da rodada) — sem
// minuto a minuto, mas com os mesmos cartões/lesões pra manter suspensões e
// desfalques consistentes na liga inteira, não só no jogo do usuário.
function pickGkName(xi) {
  return (xi || []).find(p => p.pos?.[0] === 'GOL')?.name || null;
}

export function simAiMatch(homeTeam, awayTeam, rand = Math.random) {
  const homeXI = getStarters(homeTeam);
  const awayXI = getStarters(awayTeam);

  const { events: discipline, homeRedCount, awayRedCount } = pickMatchCards(homeTeam, homeXI, awayTeam, awayXI, rand, null);

  // Mesma regra da versão detalhada: quem foi expulso não concorre mais a
  // gol/assistência/pênalti pro resto da partida.
  const homeSentOff = new Set(discipline.filter(e => e.type === 'red' && e.teamId === homeTeam.id).map(e => e.player));
  const awaySentOff = new Set(discipline.filter(e => e.type === 'red' && e.teamId === awayTeam.id).map(e => e.player));
  const homeGoalXI = homeXI.filter(p => !homeSentOff.has(p.name));
  const awayGoalXI = awayXI.filter(p => !awaySentOff.has(p.name));

  const diff = homeTeam.ovr - awayTeam.ovr;
  let homeExp = Math.max(0.2, 1.3 + diff * 0.042) * HOME_ADVANTAGE;
  let awayExp = Math.max(0.2, 1.3 - diff * 0.042);
  if (isRivalryMatch(homeTeam.club, awayTeam.club)) { homeExp *= RIVALRY_BOOST; awayExp *= RIVALRY_BOOST; }
  [homeExp, awayExp] = applyRedCardEffect(homeExp, awayExp, homeRedCount, awayRedCount);

  [[homeTeam, homeXI], [awayTeam, awayXI]].forEach(([team, xi]) => {
    if (xi.length === 0 || rand() >= INJURY_CHANCE_PER_TEAM) return;
    const rounds = INJURY_MIN_ROUNDS + Math.floor(rand() * (INJURY_MAX_ROUNDS - INJURY_MIN_ROUNDS + 1));
    discipline.push({ type: 'injury', teamId: team.id, player: weightedPick(xi, INJURY_WEIGHT_BY_POS, rand).name, rounds });
  });

  let homeGoals = poissonSample(homeExp, rand);
  let awayGoals = poissonSample(awayExp, rand);
  // Sorteia autor (e assistência) de cada gol mesmo aqui — sem isso a
  // simulação direta (que só passa por esta função pra TODOS os jogos,
  // incluindo o do usuário) nunca alimentava artilheiros/assistências.
  const goals = [];
  for (let i = 0; i < homeGoals; i++) goals.push(pickGoalOutcome(homeTeam, homeGoalXI, awayTeam, awayGoalXI, rand));
  for (let i = 0; i < awayGoals; i++) goals.push(pickGoalOutcome(awayTeam, awayGoalXI, homeTeam, homeGoalXI, rand));

  // Pênalti durante o jogo (fora das disputas de shootout) — só o desfecho
  // convertido importa aqui (sem minuto a minuto pra mostrar a cobrança
  // perdida); quando convertido, soma no placar e entra como gol normal
  // (isPenalty:true) pro artilheiro contar certo.
  [[homeTeam, homeGoalXI, true], [awayTeam, awayGoalXI, false]].forEach(([team, xi, isHome]) => {
    if (xi.length === 0 || rand() >= PENALTY_AWARD_CHANCE_PER_TEAM) return;
    if (rand() >= penaltyScoreRate(team.ovr)) return;
    // Cobrador de pênalti designado (Modo Carreira, ver `isPenaltyTaker` em
    // teamForSim/simHelpers.js) tem prioridade quando ele ainda está em
    // campo (xi já exclui quem foi expulso) — ninguém mais seta essa flag,
    // então todo outro modo cai sempre no sorteio de sempre.
    const taker = xi.find(p => p.isPenaltyTaker)?.name ?? pickGoalScorer(xi, rand);
    if (isHome) homeGoals++; else awayGoals++;
    goals.push({ teamId: team.id, teamLabel: team.label, scorer: taker, isOwnGoal: false, isPenalty: true, assist: null });
  });

  // Daqui pra baixo: minutos, trocas e autor de gol de quem entrou, tudo com
  // o PRNG próprio da partida (não mexe no `rand` acima).
  const detailRand = matchDetailPrng(homeTeam, awayTeam, homeGoals, awayGoals, discipline, goals);
  const { disc, gl } = assignMatchMinutes(discipline, goals, homeTeam, detailRand);
  const ctx = { disc, gl, homeId: homeTeam.id };
  const homeSubs = isManualTeam(homeTeam) ? [] : planAutoSubs(homeTeam, homeXI, ctx, detailRand);
  const awaySubs = isManualTeam(awayTeam) ? [] : planAutoSubs(awayTeam, awayXI, ctx, detailRand);
  reattributeGoalsToSubs(gl, homeTeam, homeXI, homeSubs, detailRand);
  reattributeGoalsToSubs(gl, awayTeam, awayXI, awaySubs, detailRand);
  const subs = [...homeSubs, ...awaySubs];

  // Notas de partida pra TODOS os jogos da liga, não só o do usuário — reusa
  // os mesmos gols/cartões já sorteados aqui (a fórmula de nota só olha
  // type/scorer/assist/player/secondYellow, não precisa de minuto a minuto)
  // pra alimentar a média de nota da temporada de qualquer jogador da liga.
  // Os 22 titulares consomem o `rand` na mesma ordem de antes; quem entrou
  // usa o PRNG da partida.
  const ratingEvents = [...disc, ...gl.map(g => ({ ...g, type: 'goal' }))];
  const ratings = computeMatchRatings(homeTeam, homeXI, awayTeam, awayXI, ratingEvents, homeGoals, awayGoals, rand, subs, detailRand);

  const timeline = [...disc, ...gl.map(g => ({ ...g, type: 'goal' })), ...subs].sort((a, b) => a.minute - b.minute || (a.type === 'substitution') - (b.type === 'substitution'));

  return {
    homeGoals, awayGoals, discipline: disc, goals: gl, ratings, subs, timeline,
    homeGkName: pickGkName(homeXI), awayGkName: pickGkName(awayXI),
  };
}

// Funde os gols de simAiMatch (jogos simulados em segundo plano, sem
// minuto a minuto) nos rankings de artilheiros/assistências — sem isso esses
// rankings só contavam os gols do próprio jogo do usuário, ficando vazios
// depois de uma simulação direta (ou incompletos mesmo no modo normal).
// Chave por time+nome (igual cardCounts/suspensions) — a base tem o mesmo
// nome real (ex.: "Edmundo") em elencos de times/anos diferentes, e se dois
// deles caem na mesma liga simulada, uma chave só por nome fundia os gols
// dos dois num artilheiro só, com o teamLabel de qualquer um dos dois.
function applyGoalsToScorers(scorers, goals) {
  const next = { ...scorers };
  goals.forEach(g => {
    if (g.isOwnGoal) return;
    const key = playerKey(g.teamId, g.scorer);
    next[key] = { goals: (next[key]?.goals || 0) + 1, teamLabel: g.teamLabel };
  });
  return next;
}
function applyGoalsToAssisters(assisters, goals) {
  const next = { ...assisters };
  goals.forEach(g => {
    if (!g.assist) return;
    const key = playerKey(g.teamId, g.assist);
    next[key] = { assists: (next[key]?.assists || 0) + 1, teamLabel: g.teamLabel };
  });
  return next;
}

// Ranking de goleiros por jogos sem sofrer gol (clean sheets) — cada entrada
// é {teamId, teamLabel, gkName, conceded} pra UM time num jogo; conta como
// "sem sofrer" quando conceded === 0. Mesma chave time+nome dos demais
// rankings, pelo mesmo motivo (nomes reais se repetem em elencos diferentes).
function applyCleanSheets(cleanSheets, entries) {
  const next = { ...cleanSheets };
  entries.forEach(e => {
    if (!e.gkName) return;
    const key = playerKey(e.teamId, e.gkName);
    const prev = next[key];
    next[key] = {
      clean: (prev?.clean || 0) + (e.conceded === 0 ? 1 : 0),
      teamLabel: e.teamLabel,
    };
  });
  return next;
}

// Média de nota da temporada — acumula soma+contagem por jogador (chave
// time+nome) a partir das notas de UMA partida (computeMatchRatings), pra no
// fim dividir soma/contagem e ranquear quem manteve o nível ao longo de toda
// a campanha, não só numa partida isolada.
function applySeasonRatings(seasonRatings, matchRatings) {
  const next = { ...seasonRatings };
  (matchRatings || []).forEach(r => {
    const key = playerKey(r.teamId, r.name);
    const prev = next[key];
    next[key] = {
      sum: (prev?.sum || 0) + r.rating,
      count: (prev?.count || 0) + 1,
      teamLabel: r.teamLabel,
      pos: r.pos,
    };
  });
  return next;
}

// Conjunto de chaves time+nome indisponíveis nesta rodada (suspensos ou lesionados).
function unavailableNamesFrom(suspensions, injuries) {
  const s = new Set();
  Object.entries(suspensions || {}).forEach(([name, left]) => { if (left > 0) s.add(name); });
  Object.entries(injuries || {}).forEach(([name, left]) => { if (left > 0) s.add(name); });
  return s;
}

// Momento/forma: últimos resultados (V/E/D) do time, mais recente por último.
// Um time em sequência de vitórias joga levemente acima do seu overall "de
// papel", e vice-versa — sem isso, times de elenco parecido nunca "quebravam"
// a média esperada de forma perceptível ao longo de uma rodada ruim/boa.
const FORM_HISTORY_LEN = 5;
const FORM_MAX_ADJUST = 2.5;
function formAdjustment(recentResults) {
  if (!recentResults || recentResults.length === 0) return 0;
  const score = recentResults.reduce((s, r) => s + (r === 'V' ? 1 : r === 'D' ? -1 : 0), 0);
  const avg = score / recentResults.length;
  return Math.round(avg * FORM_MAX_ADJUST * 10) / 10;
}
function pushFormResult(history, result) {
  return [...(history || []), result].slice(-FORM_HISTORY_LEN);
}
function updateFormFromResults(prevForm, results) {
  const next = { ...prevForm };
  (results || []).forEach(r => {
    const hRes = r.homeGoals > r.awayGoals ? 'V' : r.homeGoals < r.awayGoals ? 'D' : 'E';
    const aRes = r.homeGoals < r.awayGoals ? 'V' : r.homeGoals > r.awayGoals ? 'D' : 'E';
    next[r.homeId] = pushFormResult(next[r.homeId], hRes);
    next[r.awayId] = pushFormResult(next[r.awayId], aRes);
  });
  return next;
}

// Retorna uma cópia efêmera de leagueTeams com o XI de cada time já ajustado
// pra rodada (indisponíveis trocados por reserva elegível) e o overall ajustado
// pela forma recente. Não mexe no state original — cada rodada recalcula do
// zero a partir do elenco completo, então nada precisa ser desfeito depois.
function teamsForRound(teams, unavailableNames, formMap) {
  return teams.map(t => {
    const { players, changes, fullRoster } = getEligibleRoster(t, unavailableNames);
    const baseOvr = changes.length > 0 ? teamStrength(Object.fromEntries(players.map((p, i) => [i, p]))) : t.ovr;
    const adj = formAdjustment(formMap?.[t.id]);
    if (changes.length === 0 && adj === 0) return t;
    return { ...t, players: changes.length > 0 ? fullRoster : t.players, ovr: Math.round((baseOvr + adj) * 10) / 10 };
  });
}

// Aplica ao estado de cartões/suspensões/lesões o que aconteceu na rodada que
// acabou de ser jogada: decrementa quem já estava cumprindo suspensão/lesão
// (liberado se chegou a 0) e soma as ocorrências novas (amarelos, vermelhos,
// lesões) de todos os jogos da rodada — inclusive os simulados em segundo plano.
// `cards` guarda o total de amarelos da temporada (pra leaderboard, nunca reseta)
// — a suspensão dispara a cada múltiplo de 3, sem precisar de um segundo contador.
function applyRoundDiscipline(prevCards, prevSuspensions, prevInjuries, occurrences) {
  const cards = { ...prevCards };
  const suspensions = {};
  const injuries = {};
  Object.entries(prevSuspensions || {}).forEach(([k, left]) => { if (left - 1 > 0) suspensions[k] = left - 1; });
  Object.entries(prevInjuries || {}).forEach(([k, left]) => { if (left - 1 > 0) injuries[k] = left - 1; });
  (occurrences || []).forEach(o => {
    const key = playerKey(o.teamId, o.player);
    if (o.type === 'yellow') {
      const cur = (cards[key] || 0) + 1;
      cards[key] = cur;
      if (cur % YELLOWS_FOR_SUSPENSION === 0) suspensions[key] = Math.max(suspensions[key] || 0, RED_SUSPENSION_ROUNDS);
    } else if (o.type === 'red') {
      // Segundo amarelo também conta como amarelo pro total da temporada, além da expulsão.
      if (o.secondYellow) cards[key] = (cards[key] || 0) + 1;
      suspensions[key] = Math.max(suspensions[key] || 0, RED_SUSPENSION_ROUNDS);
    } else if (o.type === 'injury') {
      injuries[key] = Math.max(injuries[key] || 0, o.rounds || INJURY_MIN_ROUNDS);
    }
  });
  return { cards, suspensions, injuries };
}

// Prêmios de fim de temporada: quem se destacou entre os jogadores do PRÓPRIO
// usuário ganha um pequeno bônus permanente de overall (persiste em "Nova
// temporada com mesmo elenco", já que só o elenco do usuário atravessa pra
// próxima temporada — os adversários são sorteados de novo). Artilheiro e
// líder de assistência usam o mesmo ranking já exibido em "Artilheiros"/
// "Líderes de Assistência"; goleiro menos vazado só se aplica ao Brasileirão,
// que tem tabela com GC — a Copa não tem uma tabela geral pra comparar.
const SEASON_AWARD_BONUS = 2;
// Nº mínimo de partidas notificadas (computeMatchRatings) pra um jogador
// concorrer aos prêmios baseados em nota média — sem isso, um jogador que
// só entrou uma vez e teve sorte levaria o prêmio da temporada inteira.
const MIN_RATING_APPEARANCES_FOR_AWARD = 5;
function computeSeasonAwards({ myTeamId, myPlayers, leagueTable, scorers, assisters, seasonRatings, gameMode }) {
  const awards = [];
  const usedNames = new Set(); // um jogador só leva um prêmio por temporada

  const push = (name, reason, extra) => {
    if (!name || usedNames.has(name)) return;
    usedNames.add(name);
    awards.push({ name, reason, ...extra });
  };

  // scorers/assisters são chaveados por time+nome (playerKey) — comparar o
  // teamId extraído com myTeamId é mais preciso que comparar só pelo nome,
  // já que nomes reais se repetem em elencos de times diferentes.
  const topScorer = scorers && Object.entries(scorers).sort((a, b) => b[1].goals - a[1].goals)[0];
  const topScorerInfo = topScorer && splitPlayerKey(topScorer[0]);
  if (topScorerInfo && topScorerInfo.teamId === myTeamId) {
    push(topScorerInfo.name, 'Artilheiro da temporada', { goals: topScorer[1].goals });
  }

  const topAssist = assisters && Object.entries(assisters).sort((a, b) => b[1].assists - a[1].assists)[0];
  const topAssistInfo = topAssist && splitPlayerKey(topAssist[0]);
  if (topAssistInfo && topAssistInfo.teamId === myTeamId) {
    push(topAssistInfo.name, 'Líder de assistências', { assists: topAssist[1].assists });
  }

  if ((gameMode === 'brasileirao' || gameMode === 'serieab') && leagueTable?.length) {
    const bestDefense = [...leagueTable].sort((a, b) => a.gc - b.gc)[0];
    if (bestDefense?.id === myTeamId) {
      const gk = (myPlayers || []).find(p => p.pos?.[0] === 'GOL');
      if (gk) push(gk.name, 'Goleiro menos vazado', { gc: bestDefense.gc });
    }
  }

  // Prêmios baseados em nota média da temporada (seasonRatings) — só do
  // próprio elenco, com mínimo de partidas pra evitar amostra pequena demais.
  const myRatingEntries = Object.entries(seasonRatings || {})
    .map(([key, r]) => ({ ...splitPlayerKey(key), ...r }))
    .filter(r => r.teamId === myTeamId && r.count >= MIN_RATING_APPEARANCES_FOR_AWARD && !usedNames.has(r.name));

  // Zagueiro do Ano: melhor média entre os zagueiros do elenco.
  const bestDefender = myRatingEntries
    .filter(r => r.pos === 'ZAG')
    .sort((a, b) => (b.sum / b.count) - (a.sum / a.count))[0];
  if (bestDefender) push(bestDefender.name, 'Zagueiro do Ano', { rating: Math.round((bestDefender.sum / bestDefender.count) * 10) / 10 });

  // Revelação: melhor média entre quem tinha OVR abaixo da média do elenco —
  // sem dado de idade/ano de estreia, usamos "abaixo do esperado no papel,
  // acima do esperado em campo" como proxy de jogador revelado na temporada.
  const avgSquadOvr = myPlayers?.length ? myPlayers.reduce((s, p) => s + (p.ovr || 0), 0) / myPlayers.length : 0;
  const revelacao = myRatingEntries
    .filter(r => !usedNames.has(r.name))
    .filter(r => {
      const player = myPlayers?.find(p => p.name === r.name);
      return player && player.ovr < avgSquadOvr;
    })
    .sort((a, b) => (b.sum / b.count) - (a.sum / a.count))[0];
  if (revelacao) push(revelacao.name, 'Revelação da temporada', { rating: Math.round((revelacao.sum / revelacao.count) * 10) / 10 });

  return awards;
}

// Catálogo de conquistas — espelha os ids decididos pelo servidor
// (server/routes/me.ts) em POST /me/season-result; aqui só o texto de exibição.
const ACHIEVEMENT_CATALOG = {
  first_title: { icon: '🏆', label: 'Primeiro Título', desc: 'Conquistou seu primeiro título (Brasileirão ou Copa).' },
  dynasty: { icon: '👑', label: 'Dinastia', desc: 'Alcançou 3 títulos com a conta.' },
  veteran: { icon: '📅', label: 'Veterano', desc: 'Completou 10 temporadas.' },
  podium_finish: { icon: '🥉', label: 'Pódio', desc: 'Terminou o Brasileirão entre os 3 primeiros.' },
  unbeaten_season: { icon: '🛡️', label: 'Invencível', desc: 'Terminou uma temporada do Brasileirão sem nenhuma derrota.' },
  golden_boot: { icon: '👟', label: 'Chuteira de Ouro', desc: 'Seu jogador foi o artilheiro da temporada.' },
  // Marcos de gols marcados (carreira, soma de todas as temporadas/copas)
  goals_100: { icon: '⚽', label: 'Artilheiro Nato', desc: 'Marcou 100 gols com a conta.' },
  goals_1000: { icon: '👟', label: 'Máquina de Gols', desc: 'Marcou 1.000 gols com a conta.' },
  goals_2500: { icon: '🥾', label: 'Chuteira Quente', desc: 'Marcou 2.500 gols com a conta.' },
  goals_5000: { icon: '🔥', label: 'Artilheiro Implacável', desc: 'Marcou 5.000 gols com a conta.' },
  goals_10000: { icon: '🎯', label: 'Gols Não Faltam', desc: 'Marcou 10.000 gols com a conta.' },
  goals_20000: { icon: '🌟', label: 'Lenda Artilheira', desc: 'Marcou 20.000 gols com a conta.' },
  // Marcos de assistências (carreira)
  assists_100: { icon: '🤝', label: 'Garçom', desc: 'Deu 100 assistências com a conta.' },
  assists_1000: { icon: '🍽️', label: 'Cozinheiro de Jogadas', desc: 'Deu 1.000 assistências com a conta.' },
  assists_2500: { icon: '🥢', label: 'Talher de Ouro', desc: 'Deu 2.500 assistências com a conta.' },
  assists_5000: { icon: '🎩', label: 'Maestro', desc: 'Deu 5.000 assistências com a conta.' },
  assists_10000: { icon: '🪄', label: 'Mágico das Assistências', desc: 'Deu 10.000 assistências com a conta.' },
  assists_20000: { icon: '🧞', label: 'Gênio da Bola Parada e do Passe', desc: 'Deu 20.000 assistências com a conta.' },
  // Marcos de gols sofridos (carreira) — pra rir da própria zaga
  conceded_100: { icon: '🥅', label: 'Zaga Furada', desc: 'Sofreu 100 gols com a conta.' },
  conceded_1000: { icon: '😅', label: 'Time Vazado', desc: 'Sofreu 1.000 gols com a conta.' },
  conceded_2500: { icon: '🕳️', label: 'Zaga Peneira', desc: 'Sofreu 2.500 gols com a conta.' },
  conceded_5000: { icon: '🧱', label: 'Parede de Queijo Suíço', desc: 'Sofreu 5.000 gols com a conta.' },
  conceded_10000: { icon: '🏳️', label: 'Sofredor Profissional', desc: 'Sofreu 10.000 gols com a conta.' },
  conceded_20000: { icon: '💀', label: 'Zaga de Papel', desc: 'Sofreu 20.000 gols com a conta.' },
  // Saldo de gols (melhor campanha)
  goal_diff_30: { icon: '📈', label: 'Saldo Positivo', desc: 'Fechou uma temporada ou copa com saldo de gols +30.' },
  goal_diff_50: { icon: '🚀', label: 'Atropelo', desc: 'Fechou uma temporada ou copa com saldo de gols +50.' },
  goal_diff_80: { icon: '💥', label: 'Show de Bola', desc: 'Fechou uma temporada ou copa com saldo de gols +80.' },
  // Campanhas invictas
  unbeaten_league_champion: { icon: '👑🛡️', label: 'Temporada Perfeita', desc: 'Foi campeão invicto do Brasileirão.' },
  unbeaten_cup_champion: { icon: '🏆🛡️', label: 'Copa Perfeita', desc: 'Foi campeão invicto da Copa do Brasil.' },
  perfect_double: { icon: '💎', label: 'Dose Dupla Perfeita', desc: 'Foi campeão invicto do Brasileirão e da Copa do Brasil.' },
  // Multiplayer
  multiplayer_win: { icon: '🎮', label: 'Rei do Multiplayer', desc: 'Venceu uma temporada jogando com amigos.' },
  multiplayer_veteran: { icon: '🕹️', label: 'Veterano do Multiplayer', desc: 'Venceu 10 temporadas jogando com amigos.' },
  // Elenco de encher os olhos — melhor jogador INDIVIDUAL já escalado (não
  // precisa ser o mesmo jogador em temporadas diferentes, é o recorde)
  squad_ovr_85: { icon: '⭐', label: 'Craque no Elenco', desc: 'Teve um jogador de overall 85+ no elenco.' },
  squad_ovr_86: { icon: '⭐', label: 'Craque Cotado', desc: 'Teve um jogador de overall 86+ no elenco.' },
  squad_ovr_87: { icon: '🌠', label: 'Fora de Série', desc: 'Teve um jogador de overall 87+ no elenco.' },
  squad_ovr_88: { icon: '🌠', label: 'Categoria Mundial', desc: 'Teve um jogador de overall 88+ no elenco.' },
  squad_ovr_89: { icon: '💫', label: 'Nível Seleção', desc: 'Teve um jogador de overall 89+ no elenco.' },
  squad_ovr_90: { icon: '💫', label: 'Ídolo Absoluto', desc: 'Teve um jogador de overall 90+ no elenco.' },
  squad_ovr_91: { icon: '👽', label: 'Extraterrestre', desc: 'Teve um jogador de overall 91+ no elenco.' },
  squad_ovr_92: { icon: '🐐', label: 'O Maior de Todos', desc: 'Teve um jogador de overall 92+ no elenco.' },
  // Time de encher os olhos — overall médio do XI (não de um jogador só)
  team_ovr_90: { icon: '🛡️', label: 'Time de Gala', desc: 'Montou um time com overall médio 90+.' },
  team_ovr_91: { icon: '🛡️', label: 'Elenco Milionário', desc: 'Montou um time com overall médio 91+.' },
  team_ovr_92: { icon: '🏛️', label: 'Escrete Histórico', desc: 'Montou um time com overall médio 92+.' },
  team_ovr_93: { icon: '🏛️', label: 'Time dos Sonhos', desc: 'Montou um time com overall médio 93+.' },
  team_ovr_94: { icon: '👑', label: 'Seleção Improvável', desc: 'Montou um time com overall médio 94+.' },
  team_ovr_95: { icon: '👑', label: 'Time Perfeito', desc: 'Montou um time com overall médio 95+.' },
  // Volume de carreira (jogos disputados e vitórias acumuladas)
  matches_50: { icon: '📋', label: 'Rodagem', desc: 'Disputou 50 partidas com a conta.' },
  matches_100: { icon: '📖', label: 'Centenário', desc: 'Disputou 100 partidas com a conta.' },
  matches_250: { icon: '📚', label: 'Nas Quatro Linhas', desc: 'Disputou 250 partidas com a conta.' },
  matches_500: { icon: '🏟️', label: 'Casa Cheia', desc: 'Disputou 500 partidas com a conta.' },
  wins_50: { icon: '✅', label: 'Começando a Vencer', desc: 'Venceu 50 partidas com a conta.' },
  wins_100: { icon: '🥇', label: 'Máquina de Vencer', desc: 'Venceu 100 partidas com a conta.' },
  wins_250: { icon: '🏅', label: 'Imbatível na Estatística', desc: 'Venceu 250 partidas com a conta.' },
  // Títulos por dificuldade — o multiplicador de pontos já existe pra
  // dificuldade, mas nenhuma conquista reconhecia especificamente ter
  // encarado (e vencido) no nível mais duro.
  champion_facil: { icon: '🟢', label: 'Campeão no Fácil', desc: 'Foi campeão do Brasileirão, Copa ou Série A/B na dificuldade Fácil.' },
  champion_normal: { icon: '🔵', label: 'Campeão no Normal', desc: 'Foi campeão do Brasileirão, Copa ou Série A/B na dificuldade Normal.' },
  champion_dificil: { icon: '🟠', label: 'Campeão no Difícil', desc: 'Foi campeão do Brasileirão, Copa ou Série A/B na dificuldade Difícil.' },
  champion_lendario: { icon: '🔴', label: 'Campeão no Lendário', desc: 'Foi campeão do Brasileirão, Copa ou Série A/B na dificuldade Lendário — a mais dura do jogo.' },
  unbeaten_dificil: { icon: '🛡️🟠', label: 'Perfeito no Difícil', desc: 'Foi campeão invicto jogando no Difícil.' },
  unbeaten_lendario: { icon: '🛡️🔴', label: 'Perfeito no Lendário', desc: 'Foi campeão invicto jogando no Lendário.' },
  // Série A/B
  serieab_promoted: { icon: '⬆️', label: 'Acesso Garantido', desc: 'Subiu da Série B pra Série A.' },
  serieab_champion_b: { icon: '🏆', label: 'Rei da Segundona', desc: 'Foi campeão da Série B.' },
  // Quase lá — campanhas boas que não chegaram no pódio
  top5_finish: { icon: '5️⃣', label: 'Entre os 5 Melhores', desc: 'Terminou o Brasileirão entre os 5 primeiros.' },
  top10_finish: { icon: '🔟', label: 'Primeira Metade', desc: 'Terminou o Brasileirão entre os 10 primeiros.' },
  // Invencibilidade em maior escala (a versão "uma vez" já existe acima)
  unbeaten_br_5: { icon: '🛡️', label: 'Invencibilidade Rotineira', desc: 'Foi campeão invicto do Brasileirão 5 vezes.' },
  unbeaten_br_10: { icon: '🛡️👑', label: 'Império Invicto', desc: 'Foi campeão invicto do Brasileirão 10 vezes.' },
  unbeaten_copa_5: { icon: '🏆🛡️', label: 'Copa Sempre Perfeita', desc: 'Foi campeão invicto da Copa do Brasil 5 vezes.' },
  unbeaten_copa_10: { icon: '🏆👑', label: 'Dominação na Copa', desc: 'Foi campeão invicto da Copa do Brasil 10 vezes.' },
  // Campanha turbulenta — pro lado engraçado das estatísticas
  turbulent_season: { icon: '🌀', label: 'Temporada Turbulenta', desc: 'Perdeu 15 ou mais partidas numa única temporada.' },
  // Artilharia de uma temporada só (não é carreira, é o pico de uma vez)
  season_goals_50: { icon: '⚽', label: 'Ataque Afiado', desc: 'Marcou 50 gols numa única temporada ou copa.' },
  season_goals_100: { icon: '🎯', label: 'Ataque Devastador', desc: 'Marcou 100 gols numa única temporada ou copa.' },
  season_goals_150: { icon: '🚀', label: 'Ataque Absurdo', desc: 'Marcou 150 gols numa única temporada ou copa.' },
};

// Gera dezenas de marcos por contador (gols, assistências, partidas etc.) em
// cima do catálogo escrito à mão acima — os marcos que já existiam mantêm o
// nome/ícone especial de antes; os novos usam o mesmo texto-modelo, só
// variando o número. É assim que todo sistema de conquista por "milestone"
// funciona (Steam, apps de hábito etc.) — ninguém espera um nome exclusivo
// pra cada marco de uma progressão numérica, e escrever à mão umas 250
// descrições assim não deixaria nenhuma mais especial, só mais devagar.
function addTierAchievements(catalog, prefix, thresholds, icon, labelFor, descFor) {
  thresholds.forEach(n => {
    const id = `${prefix}_${n}`;
    if (catalog[id]) return; // já definido à mão acima — não sobrescreve
    catalog[id] = { icon, label: labelFor(n), desc: descFor(n) };
  });
}

const ACH_FMT = n => n.toLocaleString('pt-BR');
const CAREER_TIERS = [10, 25, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 10000, 12500, 15000, 17500, 20000, 25000, 30000, 40000, 50000, 75000, 100000];
const VOLUME_TIERS = [10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000];
const SQUAD_OVR_TIERS_FULL = Array.from({ length: 25 }, (_, i) => 75 + i); // 75..99
const TEAM_OVR_TIERS_FULL = Array.from({ length: 20 }, (_, i) => 80 + i); // 80..99
const GOAL_DIFF_TIERS_FULL = [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 100, 120, 150, 200];
const TITLE_TIERS = [5, 10, 15, 25, 50, 100];
const SEASON_TIERS = [15, 20, 25, 50, 75, 100, 150, 200];
const MP_WINS_TIERS = [5, 15, 25, 50, 100, 250];

addTierAchievements(ACHIEVEMENT_CATALOG, 'goals', CAREER_TIERS, '⚽', n => `${ACH_FMT(n)} Gols na Carreira`, n => `Marcou ${ACH_FMT(n)} gols com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'assists', CAREER_TIERS, '🤝', n => `${ACH_FMT(n)} Assistências na Carreira`, n => `Deu ${ACH_FMT(n)} assistências com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'conceded', CAREER_TIERS, '🥅', n => `${ACH_FMT(n)} Gols Sofridos`, n => `Sofreu ${ACH_FMT(n)} gols com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'matches', VOLUME_TIERS, '📋', n => `${ACH_FMT(n)} Partidas na Carreira`, n => `Disputou ${ACH_FMT(n)} partidas com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'wins', VOLUME_TIERS, '✅', n => `${ACH_FMT(n)} Vitórias na Carreira`, n => `Venceu ${ACH_FMT(n)} partidas com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'draws', VOLUME_TIERS, '🟰', n => `${ACH_FMT(n)} Empates na Carreira`, n => `Empatou ${ACH_FMT(n)} partidas com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'losses', VOLUME_TIERS, '📉', n => `${ACH_FMT(n)} Derrotas na Carreira`, n => `Perdeu ${ACH_FMT(n)} partidas com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'squad_ovr', SQUAD_OVR_TIERS_FULL, '⭐', n => `Craque ${n} OVR no Elenco`, n => `Teve um jogador de overall ${n}+ no elenco.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'team_ovr', TEAM_OVR_TIERS_FULL, '🛡️', n => `Time Médio ${n} OVR`, n => `Montou um time com overall médio ${n}+.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'goal_diff', GOAL_DIFF_TIERS_FULL, '📈', n => `Saldo +${n}`, n => `Fechou uma temporada ou copa com saldo de gols +${n}.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'titles', TITLE_TIERS, '👑', n => `${n} Títulos na Conta`, n => `Alcançou ${n} títulos com a conta.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'seasons', SEASON_TIERS, '📅', n => `${n} Temporadas Jogadas`, n => `Completou ${n} temporadas.`);
addTierAchievements(ACHIEVEMENT_CATALOG, 'mpwins', MP_WINS_TIERS, '🎮', n => `${n} Vitórias no Multiplayer`, n => `Venceu ${n} temporadas jogando com amigos.`);

// Agrupamento por categoria pra galeria completa (AchievementsModal).
const ACHIEVEMENT_CATEGORIES = [
  { label: 'Títulos e Carreira', ids: ['first_title', 'dynasty', ...TITLE_TIERS.map(n => `titles_${n}`), 'veteran', ...SEASON_TIERS.map(n => `seasons_${n}`), 'podium_finish', 'top5_finish', 'top10_finish', 'unbeaten_season', 'golden_boot', 'turbulent_season'] },
  { label: 'Dificuldade', ids: ['champion_facil', 'champion_normal', 'champion_dificil', 'champion_lendario', 'unbeaten_dificil', 'unbeaten_lendario'] },
  { label: 'Série A/B', ids: ['serieab_promoted', 'serieab_champion_b'] },
  { label: 'Gols', ids: CAREER_TIERS.map(n => `goals_${n}`) },
  { label: 'Artilharia de uma Temporada', ids: ['season_goals_50', 'season_goals_100', 'season_goals_150'] },
  { label: 'Assistências', ids: CAREER_TIERS.map(n => `assists_${n}`) },
  { label: 'Gols Sofridos', ids: CAREER_TIERS.map(n => `conceded_${n}`) },
  { label: 'Saldo de Gols', ids: GOAL_DIFF_TIERS_FULL.map(n => `goal_diff_${n}`) },
  { label: 'Elenco', ids: SQUAD_OVR_TIERS_FULL.map(n => `squad_ovr_${n}`) },
  { label: 'Time', ids: TEAM_OVR_TIERS_FULL.map(n => `team_ovr_${n}`) },
  { label: 'Volume de Carreira', ids: [...VOLUME_TIERS.map(n => `matches_${n}`), ...VOLUME_TIERS.map(n => `wins_${n}`), ...VOLUME_TIERS.map(n => `draws_${n}`), ...VOLUME_TIERS.map(n => `losses_${n}`)] },
  { label: 'Campanhas Invictas', ids: ['unbeaten_league_champion', 'unbeaten_br_5', 'unbeaten_br_10', 'unbeaten_cup_champion', 'unbeaten_copa_5', 'unbeaten_copa_10', 'perfect_double'] },
  { label: 'Multiplayer', ids: ['multiplayer_win', 'multiplayer_veteran', ...MP_WINS_TIERS.map(n => `mpwins_${n}`)] },
];

// Contador de cada família de conquista por "milestone" — o mesmo campo do
// usuário serve pra TODOS os thresholds daquela família, então não precisa
// mais de um `case` por id: só extrai o prefixo e o número (ver
// getAchievementProgress abaixo).
const ACH_FIELD_BY_PREFIX = {
  goals: u => u.career_goals || 0,
  assists: u => u.career_assists || 0,
  conceded: u => u.career_conceded || 0,
  matches: u => u.career_matches_played || 0,
  wins: u => u.career_wins || 0,
  draws: u => u.career_draws || 0,
  losses: u => u.career_losses || 0,
  squad_ovr: u => u.best_player_ovr || 0,
  team_ovr: u => u.best_team_ovr || 0,
  goal_diff: u => Math.max(0, u.best_goal_diff || 0),
  titles: u => (u.titles_brasileirao || 0) + (u.titles_copa || 0),
  seasons: u => u.seasons_played || 0,
  mpwins: u => u.multiplayer_wins || 0,
};
const ACH_TIER_ID_RE = /^(goals|assists|conceded|matches|wins|draws|losses|squad_ovr|team_ovr|goal_diff|titles|seasons|mpwins)_(\d+)$/;

// Progresso numérico das conquistas que têm um contador persistido na conta
// (server/db.ts) — usado pra desenhar a barra na galeria. Conquistas binárias
// sem contador de carreira (ex.: invicto, artilheiro da temporada) voltam null.
function getAchievementProgress(id, user) {
  const totalTitles = (user.titles_brasileirao || 0) + (user.titles_copa || 0);
  if (id === 'first_title') return { current: totalTitles, target: 1 };
  if (id === 'dynasty') return { current: totalTitles, target: 3 };
  if (id === 'veteran') return { current: user.seasons_played || 0, target: 10 };
  if (id === 'multiplayer_veteran') return { current: user.multiplayer_wins || 0, target: 10 };
  const m = id.match(ACH_TIER_ID_RE);
  if (m) {
    const [, prefix, n] = m;
    return { current: ACH_FIELD_BY_PREFIX[prefix](user), target: Number(n) };
  }
  return null;
}

// Card de uma conquista em destaque na home: bloqueada com contador vira
// AchievementNearCard (barra), o resto vira AchievementMedal — o mesmo visual
// da galeria completa. getAchievementProgress continua sendo a única fonte.
function FeaturedAchievementCard({ id, user }) {
  const a = ACHIEVEMENT_CATALOG[id];
  if (!a) return null;
  const unlocked = (user.achievements || []).includes(id);
  const progress = !unlocked ? getAchievementProgress(id, user) : null;
  const categoryLabel = ACHIEVEMENT_CATEGORIES.find(c => c.ids.includes(id))?.label;
  return progress
    ? <AchievementNearCard id={id} achievement={a} categoryLabel={categoryLabel} progress={progress} />
    : <AchievementMedal id={id} achievement={a} unlocked={unlocked} />;
}

// Galeria completa (painel largo, tema creme) — src/components/achievements.
function AchievementsModal({ user, onClose }) {
  return (
    <AchievementsGallery
      user={user}
      catalog={ACHIEVEMENT_CATALOG}
      categories={ACHIEVEMENT_CATEGORIES}
      fieldByPrefix={ACH_FIELD_BY_PREFIX}
      getProgress={getAchievementProgress}
      onClose={onClose}
    />
  );
}

// Compatibilidade entre slot do campinho e posições do jogador.
// MD aceita jogadores com PD, MEI ou MD. ME aceita PE, MEI ou ME.
// VOL aceita VOL ou MEI. Sem mapeamento = exige a posição exata.

// Números do conteúdo do jogo (clubes, elencos, jogadores) — usados como
// selo de "isso aqui é grande" na home e no ranking. Preferido a mostrar
// contagem de contas cadastradas/ativas: aquele número é pequeno num site
// novo e cai quando ninguém abre o jogo num período, enquanto o acervo de
// times históricos só cresce. Derivado de TEAMS, nunca escrito à mão — não
// tem como ficar desatualizado a cada leva de times nova.
const GAME_STATS = {
  clubs: new Set(TEAMS.map(t => t.club)).size,
  squads: TEAMS.length,
  players: TEAMS.reduce((n, t) => n + t.players.length, 0),
};

// (CLUB_LOGOS agora vem de ./data/club-logos.js — ver import no topo do arquivo)

// Qual clube o emblema escolhido representa. O time do usuário não vem de
// TEAMS, então não tem campo `club` — e era por isso que ele ficava SEM grito
// de gol (a busca em GOAL_AUDIO_FILES caía em `undefined`) e, ao ser campeão,
// tocava o hino do clube da MAIORIA dos jogadores escalados em vez do hino do
// escudo escolhido. Emblema próprio (upload) continua sem clube conhecido.
function clubFromLogo(logoUrl) {
  if (!logoUrl) return null;
  return Object.keys(CLUB_LOGOS).find(c => CLUB_LOGOS[c] === logoUrl) || null;
}

// Áudios de gol reais por clube (public/gol/*.mp3). Botafogo tem 2 variantes
// que alternam aleatoriamente; clubes sem arquivo proprio ficam sem som.
const GOAL_AUDIO_FILES = {
  'Flamengo': ['/gol/Flamengo.mp3'],
  'Fluminense': ['/gol/Fluminense.mp3'],
  'Atletico-MG': ['/gol/Atletico-MG.mp3'],
  'Santos': ['/gol/Santos.mp3'],
  'Sao Caetano': ['/gol/Sao-Caetano.mp3'],
  'Athletico-PR': ['/gol/Athletico-PR.mp3'],
  'Bahia': ['/gol/Bahia.mp3'],
  'Botafogo': ['/gol/Botafogo-1.mp3', '/gol/Botafogo-2.mp3'],
  'Corinthians': ['/gol/Corinthians.mp3'],
  'Coritiba': ['/gol/Coritiba.mp3'],
  'Cruzeiro': ['/gol/Cruzeiro.mp3'],
  'Gremio': ['/gol/Gremio.mp3'],
  'Guarani': ['/gol/Guarani.mp3'],
  'Internacional': ['/gol/Internacional.mp3'],
  'Palmeiras': ['/gol/Palmeiras.mp3'],
  'Sao Paulo': ['/gol/Sao-Paulo.mp3'],
  'Sport': ['/gol/Sport.mp3'],
  'Vasco': ['/gol/Vasco.mp3'],
};

// Silenciar o áudio de gol — flag em módulo (não em state) porque
// playGoalAudio é chamado de dentro do tick(), fora do ciclo de render.
let _goalAudioMuted = (() => {
  try { return localStorage.getItem('brl_goal_audio_muted') === '1'; } catch { return false; }
})();
function setGoalAudioMuted(muted) {
  _goalAudioMuted = muted;
  try { localStorage.setItem('brl_goal_audio_muted', muted ? '1' : '0'); } catch { }
}
function isGoalAudioMuted() { return _goalAudioMuted; }

// Feedback tátil pra celular — a Vibration API não existe no iOS Safari (a
// chamada simplesmente não faz nada nesse caso, sem erro) e respeita o mesmo
// mute do áudio de gol, já que quem desligou o som provavelmente quer o jogo
// mais discreto de um jeito geral.
function hapticPulse(pattern) {
  if (_goalAudioMuted) return;
  try { navigator.vibrate?.(pattern); } catch { /* sem suporte, ignora */ }
}
const HAPTIC = { goal: [40, 60, 90], concede: [120], card: [30], penaltyMiss: [25, 50, 25] };

function playGoalAudio(club, customUrl, onEnd) {
  let done = false;
  const finish = () => { if (done) return; done = true; onEnd?.(); };
  if (_goalAudioMuted) { finish(); return; }

  let src = customUrl;
  if (!src) {
    const files = GOAL_AUDIO_FILES[club];
    if (!files || files.length === 0) { finish(); return; }
    src = files[Math.floor(Math.random() * files.length)];
  }
  try {
    const audio = new Audio(src);
    audio.volume = 0.85;
    audio.onended = finish;
    audio.onerror = finish;
    // Rede de seguranca: caso o arquivo nao carregue/dispare eventos.
    setTimeout(finish, 4500);
    audio.play().catch(finish);
  } catch { finish(); }
}

// IDs YouTube dos hinos oficiais — tocam na tela de campeão
const CLUB_ANTHEMS = {
  'Santos': 'QXs6kGLVL_0',
  'Sao Caetano': 'YqPaxCODcPI',
  'Flamengo': 'pFvX3lHujn8',
  'Corinthians': 'g6M8oJq-dEA',
  'Palmeiras': 'n47Y8-xNDPo',
  'Internacional': 's6rT_BfQnuE',
  'Sao Paulo': 'pGD2BJeYjNA',
  'Vasco': 'Fsbka7RbOpw',
  'Gremio': 'cBmkH37USnA',
  'Cruzeiro': '901buxaTBtA',
  'Botafogo': 'itm2AQsH0pU',
  'Fluminense': 'MMxM5YePtsM',
  'Bahia': '960Fx8gcnIY',
  'Sport': 'PVcqbeerC8k',
  'Athletico-PR': 'kNd1BbWicMc',
  'Coritiba': 'NZki289dBz4',
  'Atletico-MG': 'SeERcAA-CJw',
  'Guarani': 'b6KGAtvKhoQ',
  // Times "extras" (não jogáveis no draft, só disponíveis como emblema
  // pessoal — ver CLUB_LOGOS) — antes não tinham hino, então escolher um
  // desses como emblema não liberava a opção "Hino" no áudio ambiente.
  'Fortaleza': 'BHSAxofET5I',
  'Ceara': 'GYERpERV5EE',
  'America-MG': 'V8vErmpMs2U',
  'Goias': 'Otjv3Zt8oGU',
  'Vitoria': 'XveVhtInOrM',
  'Bragantino': 'tIAWfcA6fKg',
  'Criciuma': 'e93zsWdcByE',
  'Chapecoense': 'LF3SY2RXcxA',
  'Ponte Preta': 'lXsg_HiCua0',
  'Juventude': 'yuSxwQ8FJng',
  'Avai': 'QtPwQKg4aF0',
  'Atletico-GO': 'GHZsE4wLGMQ',
};


function needsDark(hex) {
  if (!hex || !hex.startsWith('#') || hex.length < 7) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

function shortName(name) {
  if (!name) return '';
  const parts = name.trim().split(' ');
  if (parts.length === 1) return parts[0].slice(0, 9);
  // Prefer last word unless it's a suffix like "Jr", "Filho" etc
  const suffixes = new Set(['jr', 'filho', 'neto', 'junior', 'jr.']);
  const last = parts[parts.length - 1];
  const word = suffixes.has(last.toLowerCase()) ? parts[parts.length - 2] || last : last;
  return word.length <= 9 ? word : word.slice(0, 8) + '.';
}

// ============================================================
// ESTADO
// ============================================================
const MAX_SKIPS = 3;

// Cadeado temporário no Modo Carreira — ainda falta a Fase 7 do pacote
// grande (idade real/aposentadoria/evolução dos ~846 jogadores reais), e o
// usuário pediu pra travar a entrada enquanto isso não fecha, em vez de
// deixar o modo incompleto visível pros jogadores. Reverter pra `false`
// quando a Fase 7 estiver pronta — não precisa de mais nenhuma mudança
// além disso (os 3 pontos de entrada já checam essa flag via openCareer).
// Liberado pra produção em 2026-11-09, depois de um teste completo e ao
// vivo de uma temporada inteira (Brasileirão + Copa do Brasil até a final)
// sem erros, com todos os 40 clubes (Série A e B) já com elenco 100% real
// e atualizado do Transfermarkt (ver `teams.js`/`market-values.js`).
const CAREER_MODE_LOCKED = false;


// Saldo curto pro cabeçalho ("R$ 168,8M").
function formatMoneyCompact(n) {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1_000_000_000) return `${sign}R$ ${(abs / 1_000_000_000).toFixed(1).replace('.', ',')}B`;
  if (abs >= 1_000_000) return `${sign}R$ ${(abs / 1_000_000).toFixed(1).replace('.', ',')}M`;
  if (abs >= 1_000) return `${sign}R$ ${Math.round(abs / 1_000)}K`;
  return `${sign}R$ ${abs}`;
}
function initialsOf(name = '') {
  const parts = String(name).trim().split(/[\s._-]+/).filter(Boolean);
  const ini = parts.length >= 2 ? parts[0][0] + parts[1][0] : String(name).slice(0, 2);
  return ini.toUpperCase();
}

export default function App() {
  // ── Modo Carreira ──────────────────────────────────────────
  // Sub-app lateral (src/career/CareerApp.jsx): quando ativo, substitui
  // todo o corpo normal abaixo do cabeçalho. Tem save e estado próprios
  // (brl_career_save) — nunca lê/escreve `phase`, `gameMode` ou `brl_save`.
  // `careerHud` é a única informação que atravessa a fronteira, pro
  // cabeçalho (sempre renderizado) mostrar o pill de orçamento.
  const [careerOpen, setCareerOpen] = useState(false);
  const [careerHud, setCareerHud] = useState(null);
  // Breadcrumb "{modo} › Novo jogo" enquanto o modal de dificuldade está aberto.
  const [newGameCrumb, setNewGameCrumb] = useState(null);
  const [hasCareerSaveFlag] = useState(() => {
    try { return !!localStorage.getItem('brl_career_save'); } catch { return false; }
  });
  const openCareer = useCallback(() => {
    if (CAREER_MODE_LOCKED) {
      alert('Modo Carreira está em manutenção no momento — voltando em breve com mais melhorias! Sua carreira salva não foi perdida.');
      return;
    }
    setCareerOpen(true);
  }, []);

  // ── LocalStorage restore ──────────────────────────────────
  const _sv = (() => {
    try { const s = localStorage.getItem('brl_save'); return s ? JSON.parse(s) : null; } catch { return null; }
  })();
  const _hasSave = !!(_sv?.phase && _sv.phase !== 'intro');
  // Primeira visita de verdade (nunca jogou nesse navegador, sem save
  // nenhum) — pula a home e cai direto no "Escolher formação", pra dar
  // interação com o jogo já de cara em vez de só texto de marketing. Só
  // acontece UMA vez: `brl_returning` é marcado logo abaixo (useEffect), e
  // depois disso a pessoa sempre vê a home normal, mesmo sem save ativo.
  const _isFirstVisit = !_hasSave && (() => {
    try { return localStorage.getItem('brl_returning') !== '1'; } catch { return false; }
  })();

  // Primeira visita (2026-11-26): tela de boas-vindas ('welcome') com o jogo
  // em 3 passos e "Jogar agora" — antes caía direto nos 22 esquemas táticos.
  const [phase, setPhase] = useState(_hasSave ? 'intro' : (_isFirstVisit ? 'welcome' : 'intro'));
  // Fase do jogo salvo, guardada à parte de `phase`: com save, a tela
  // inicial mostra a home (não pula direto pro jogo) com um botão
  // "Continuar" visível — em vez de reabrir sozinho sem avisar, que é
  // menos confiável quando a pessoa volta só no dia seguinte. Os outros
  // estados (pitch, fixtures, currentRound etc.) abaixo já carregam do save
  // normalmente; só `phase` fica em 'intro' até a pessoa escolher.
  const [savedPhase, setSavedPhase] = useState(_hasSave ? _sv.phase : null);
  const [formationKey, setFormationKey] = useState(_sv?.formationKey ?? null);
  // Formação livre (editor de arrastar-e-soltar) — só existe quando
  // formationKey === 'custom'; guarda o rótulo/contagem que o resto do
  // código lê no lugar de FORMATIONS[formationKey] pra esse caso especial.
  const [customFormation, setCustomFormation] = useState(_sv?.customFormation ?? null);
  const [pitchSlots, setPitchSlots] = useState(_sv?.pitchSlots ?? []);
  const [usedTeamIds, setUsedTeamIds] = useState(_sv?.usedTeamIds ?? []);
  const [rolledTeam, setRolledTeam] = useState(null);
  // Brasileirão Atual 2026 — precisa existir antes do efeito de recuperação
  // do draft (mais abaixo) que já lê essas duas no primeiro render.
  const [isSerieAtual, setIsSerieAtual] = useState(_sv?.isSerieAtual ?? false);
  const [serieAtualTeamId, setSerieAtualTeamId] = useState(_sv?.serieAtualTeamId ?? null);
  const [showSerieAtualPicker, setShowSerieAtualPicker] = useState(false);
  // Simulador do Brasileirão 2026 — sub-app própria (como o Modo Carreira),
  // sem nenhum clube escolhido: simula a liga INTEIRA rodada a rodada, não
  // um clube só (pedido explícito do usuário 2026-11-12: "literalmente
  // TODOS OS JOGOS QUE FALTAM... não de um só time"). Ver
  // src/simulator2027/Simulator2027App.jsx (o de 2026 saiu quando a temporada real acabou).
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  // Modo Livre: restringe o pool do draft aos times escolhidos pelo próprio
  // usuário (em vez do sorteio rolar entre os 200) — null = sem restrição
  // (comportamento padrão, sorteia entre todos). Não é um `gameMode` à
  // parte: continua sendo Brasileirão/Copa por baixo, só muda de ONDE o
  // draft sorteia.
  const [livreTeamIds, setLivreTeamIds] = useState(_sv?.livreTeamIds ?? null);
  // Legado: criador de torneio antigo ({ name, format, size }); saves antigos ainda podem ter.
  // Os times escolhidos (livreTeamIds) formam o torneio de verdade.
  const [livreTournament, setLivreTournament] = useState(_sv?.livreTournament ?? null);
  const [showLivrePicker, setShowLivrePicker] = useState(false);
  // Pool de onde o draft sorteia — o acervo inteiro, ou só os times (2 a 16)
  // escolhidos no Modo Livre. Usado nos 3 pontos que rolam um novo time
  // (primeiro sorteio, pular, e o auto-sorteio depois de escalar um jogador).
  const draftPool = livreTeamIds ? LEGACY_TEAMS.filter(t => livreTeamIds.includes(t.id)) : LEGACY_TEAMS;
  // Sorteio do draft. No Modo Livre os times escolhidos nunca saem do
  // sorteio: giram em rodízio (cada um aparece uma vez por volta, e o mesmo
  // não vem duas vezes seguidas — com 2 times, alterna entre os dois). Se
  // nenhum time escolhido tiver mais ninguém que caiba nas vagas que faltam
  // (ex.: só falta goleiro e todos já foram usados), completa com o acervo
  // pra o draft não travar.
  const draftCandidates = (excludeIds) => {
    if (!livreTeamIds) return draftPool.filter(t => !excludeIds.includes(t.id));
    const pool = draftPool;
    if (!pool.length) return LEGACY_TEAMS.filter(t => !excludeIds.includes(t.id));
    const poolIds = new Set(pool.map(t => t.id));
    const used = excludeIds.filter(id => poolIds.has(id));
    const inLap = new Set(used.slice(used.length - (used.length % pool.length)));
    const last = used[used.length - 1];
    let cands = pool.filter(t => !inLap.has(t.id));
    if (cands.length > 1) cands = cands.filter(t => t.id !== last);
    const fits = (t) => t.players.some(pl => eligibleSlotsForPlayer(pl).length > 0);
    const fitting = cands.filter(fits);
    if (fitting.length) return fitting;
    const anyFromPool = pool.filter(t => t.id !== last && fits(t));
    if (anyFromPool.length) return anyFromPool;
    const outside = LEGACY_TEAMS.filter(t => !poolIds.has(t.id) && !excludeIds.includes(t.id) && fits(t));
    return outside.length ? outside : cands;
  };
  const [isRolling, setIsRolling] = useState(false);
  const [rollingPreview, setRollingPreview] = useState(null);
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [pitch, setPitch] = useState(_sv?.pitch ?? {});
  const [captainSlot, setCaptainSlot] = useState(_sv?.captainSlot ?? null);
  const [skipsLeft, setSkipsLeft] = useState(_sv?.skipsLeft ?? MAX_SKIPS);
  const [log, setLog] = useState(_sv?.log ?? []);

  // Time personalizado
  const [myTeamName, setMyTeamName] = useState(_sv?.myTeamName ?? 'Meu Time');
  const [myTeamBadge, setMyTeamBadge] = useState(_sv?.myTeamBadge ?? '⭐');
  const [myTeamColor, setMyTeamColor] = useState(_sv?.myTeamColor ?? '#C29A45');
  const [myTeamCoach, setMyTeamCoach] = useState(_sv?.myTeamCoach ?? '');
  const [myTeamCity, setMyTeamCity] = useState(_sv?.myTeamCity ?? '');

  // ── Conta (login opcional) ──────────────────────────────────
  const [authToken, setAuthToken] = useState(() => api.getToken());
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => !!api.getToken());
  const [authError, setAuthError] = useState('');
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accountModalMode, setAccountModalMode] = useState('choice');
  // Abre o modal de conta já numa aba específica (ex.: 'signup' direto, sem
  // passar pela tela de escolha) — usado pelo convite de conta no fim de
  // temporada pra quem jogou como convidado.
  const openAccountModal = (mode = 'choice') => { setAccountModalMode(mode); setShowAccountModal(true); };
  const [showAccountPanel, setShowAccountPanel] = useState(false);
  const streamerPrefs = useStreamerPrefs();
  const [showStreamerSettings, setShowStreamerSettings] = useState(false);

  // Prompt de instalação como PWA — o navegador dispara `beforeinstallprompt`
  // só quando já acha o site "instalável" (manifest + service worker ok) e a
  // pessoa ainda não instalou; guardamos o evento pra poder chamar .prompt()
  // depois, no clique do próprio usuário (não dá pra disparar sozinho).
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [installDismissed, setInstallDismissed] = useState(() => {
    try { return localStorage.getItem('brl_install_dismissed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    const handler = (e) => { e.preventDefault(); setInstallPromptEvent(e); };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);
  const handleInstallClick = async () => {
    if (!installPromptEvent) return;
    installPromptEvent.prompt();
    const { outcome } = await installPromptEvent.userChoice;
    trackEvent('pwa_install_prompt_result', { outcome });
    setInstallPromptEvent(null);
  };
  const dismissInstallBanner = () => {
    setInstallDismissed(true);
    try { localStorage.setItem('brl_install_dismissed', '1'); } catch { /* ignore */ }
  };

  // Se já tem token salvo, valida e restaura a sessão ao carregar.
  useEffect(() => {
    if (!authToken) { setAuthLoading(false); return; }
    let cancelled = false;
    setAuthLoading(true);
    api.fetchMe()
      .then(data => {
        if (!data?.user) throw new Error('Resposta inválida ao restaurar a sessão.');
        if (!cancelled) setCurrentUser(data.user);
      })
      .catch(() => { if (!cancelled) { api.clearToken(); setAuthToken(null); } })
      .finally(() => { if (!cancelled) setAuthLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Marca o navegador como "já visitou" — feito aqui (efeito, depois do
  // primeiro render) e não junto da leitura de `_isFirstVisit` acima, pra não
  // escrever no localStorage durante a renderização. Sem isso o pulo direto
  // pro draft aconteceria de novo a cada vez que a pessoa clicasse em
  // "Voltar" sem chegar a jogar.
  useEffect(() => {
    if (_isFirstVisit) { try { localStorage.setItem('brl_returning', '1'); } catch { } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ao logar/cadastrar/restaurar sessão, o time do usuário passa a vir da conta.
  useEffect(() => {
    if (!currentUser) return;
    setMyTeamName(currentUser.team_name || 'Meu Time');
    setMyTeamColor(currentUser.team_color || '#C29A45');
    setMyTeamLogo(currentUser.team_logo || null);
    setMyTeamCoach(currentUser.team_coach || '');
    setMyTeamCity(currentUser.team_city || '');
  }, [currentUser]);

  const handleAuthSuccess = (result, mode) => {
    if (!result?.token || !result?.user) {
      setAuthError('Erro ao autenticar. Verifique se o servidor está rodando e tente de novo.');
      return;
    }
    const { token, user } = result;
    api.setToken(token);
    setAuthToken(token);
    setCurrentUser(user);
    setAuthError('');
    setShowAccountModal(false);
    if (mode === 'signup') trackEvent('sign_up', { method: 'email' });
  };

  const handleGuestChoice = () => setShowAccountModal(false);

  // Conta obrigatória ao terminar um jogo sem conta (2026-11-26): o modal
  // pede o clube (nome, cor, escudo) e a conta. `signupGateSkipped` só liga
  // se o SERVIDOR falhar (ver ClubSignupModal) — fica por sessão.
  const pendingGuestSeasonRef = useRef(null);
  const [signupGateSkipped, setSignupGateSkipped] = useState(false);
  const handleSignupGateDone = ({ result, mode, team }) => {
    handleAuthSuccess(result, mode);
    if (team) {
      setMyTeamName(team.name);
      setMyTeamColor(team.color);
      setMyTeamLogo(team.logo || null);
    }
    trackEvent(mode === 'signup' ? 'signup_gate_signup' : 'signup_gate_login', {});
    const payload = pendingGuestSeasonRef.current;
    pendingGuestSeasonRef.current = null;
    if (payload) {
      api.submitSeasonResult(payload)
        .then(({ user, newlyUnlocked }) => {
          setCurrentUser(user);
          if (newlyUnlocked?.length > 0) setNewAchievements(newlyUnlocked);
        })
        .catch(() => { /* ranking é bônus */ });
    }
  };

  const handleLogout = () => {
    api.clearToken();
    setAuthToken(null);
    setCurrentUser(null);
    setShowAccountPanel(false);
  };

  // Atualiza um subconjunto de campos: no servidor (se logado) + no state local
  // (pra refletir na hora, sem esperar round-trip).
  const updateAccountFields = async (fields) => {
    if (!currentUser) return;
    const { user } = await api.updateMe(fields);
    setCurrentUser(user);
  };

  const handleDeleteAccount = async (password) => {
    await api.deleteMe(password);
    handleLogout();
  };

  // Modo de jogo
  // Modo escolhido no clique (o setState de gameMode ainda não aplicou quando onStart roda).
  const startModeRef = useRef(null);
  const [gameMode, setGameMode] = useState(_sv?.gameMode ?? 'serieab'); // 'brasileirao' (legado, so em saves antigos) | 'copa' | 'serieab' | 'multi'

  // Série A/B — divisão que o jogador está disputando nesta temporada, e a
  // divisão espelho (só IA) que avança junto pra existir de verdade (o
  // "40 times, 20 na A e 20 na B" pedido) sem precisar ficar interativa.
  // `myDivision` persiste entre "Nova Temporada"; os times de cada lado são
  // sorteados de novo a cada temporada nova, igual já acontece hoje com os
  // adversários do Brasileirão normal (não há "elenco fixo" pra time de IA
  // nenhum nesse jogo, só o do próprio jogador).
  const [myDivision, setMyDivision] = useState(_sv?.myDivision ?? 'A'); // 'A' | 'B'
  const [otherDivision, setOtherDivision] = useState(_sv?.otherDivision ?? null); // { teams, fixtures, table } — espelho, só IA
  // Resultado da promoção/rebaixamento decidido no fim da temporada — usado
  // pra avisar na tela de resultado e decidir a divisão da temporada seguinte.
  const [divisionMove, setDivisionMove] = useState(_sv?.divisionMove ?? null); // null | 'promoted' | 'relegated' | 'stayed'
  // Mata-mata de acesso (3ºx6º, 4ºx5º da Série B) — só existe quando o
  // jogador termina a temporada nessa faixa. Mesma lógica de agregado +
  // pênaltis que a Copa já usa, só que pra um confronto só, não um chaveamento
  // inteiro — jogado como duas rodadas extras anexadas ao fim de `fixtures`.
  const [promotionTie, setPromotionTie] = useState(_sv?.promotionTie ?? null); // { opponentId, leg, leg1Result }

  // Dificuldade (curva de OVR da IA) — preferência do dispositivo, independente
  // de save em andamento (uma temporada já iniciada mantém o OVR que já baixou).
  const [difficulty, setDifficulty] = useState(() => {
    try { return localStorage.getItem('brl_difficulty') || 'normal'; } catch { return 'normal'; }
  });
  useEffect(() => {
    try { localStorage.setItem('brl_difficulty', difficulty); } catch { }
  }, [difficulty]);

  // Mercado de transferências entre temporadas: libera até 2 jogadores do
  // elenco atual e reaproveita o fluxo de draft (mesmo dado/rolagem) só pra
  // preencher as vagas liberadas. Essa flag decide se o confirm do Squad, no
  // final desse mini-draft, chama newSeason (mesmo elenco, só trocado) em vez
  // de startSeason (jogo novo do zero).
  const [isTransferSeason, setIsTransferSeason] = useState(_sv?.isTransferSeason ?? false);

  // Supercopa do Brasil (Desafio do Dia) — monta um time do zero (mesmo
  // sorteio/draft de qualquer carreira nova) pra enfrentar um time lendário
  // sorteado por data (o mesmo pra todo mundo que abrir o jogo hoje), numa
  // partida única, sem entrar nas conquistas nem nas estatísticas de carreira
  // (não é uma temporada de verdade) — só vencer dá +50 pontos soltos de
  // ranking (ver bloco isolado dentro de applySeasonAwards). Reaproveita o
  // motor do Brasileirão com fixtures de 1 rodada só — vira "última rodada"
  // sozinho.
  const [isDailyChallenge, setIsDailyChallenge] = useState(_sv?.isDailyChallenge ?? false);
  // Sequência/pontos da Supercopa que acabou de terminar (tela de resultado).
  const [dailyOutcome, setDailyOutcome] = useState(null);
  const [showDailyChallenge, setShowDailyChallenge] = useState(false);
  const dailyChallenge = useMemo(() => getDailyChallengeOpponent(), []);
  // Só dá pra JOGAR (confirmar escalação e entrar em campo) uma vez por dia
  // — guardado por data (não por resultado), então nem perder/desistir libera
  // outra tentativa no mesmo dia. Marcado em `confirmDailyChallenge`, não ao
  // abrir o modal (só ver o adversário do dia não deveria "gastar" o dia).
  const [dailyChallengeDoneDate, setDailyChallengeDoneDate] = useState(() => {
    try { return localStorage.getItem('brl_daily_done_date'); } catch { return null; }
  });
  const dailyChallengeAlreadyPlayed = dailyChallengeDoneDate === dailyChallenge.dateKey;

  // Brasileirão Atual — Desafio do dia (lib/atualMission): missão do dia a
  // partir da tabela real. `activeMission` = a missão que ESTA temporada está
  // jogando (vai no save, pra retomar dias depois); null = Atual normal.
  const atualMission = useMemo(() => getAtualMission(), []);
  const [activeMission, setActiveMission] = useState(_sv?.activeMission ?? null);
  const [missionOutcome, setMissionOutcome] = useState(null);
  const [showAtualMission, setShowAtualMission] = useState(false);
  const [atualMissionDoneDate, setAtualMissionDoneDate] = useState(() => readAtualMissionDone());
  const atualMissionAlreadyPlayed = atualMissionDoneDate === atualMission.dateKey;

  // Desafio por link (lib/linkChallenge): `linkCreate` = montando um time só
  // pra gerar o link; `isLinkChallenge` = jogando contra o time que veio no
  // link (`linkOpponent`). Nenhum dos dois é salvo (autosave pula), e sair
  // recarrega a página pra voltar ao save de verdade — igual à Supercopa.
  const [linkCreate, setLinkCreate] = useState(false);
  // Duelo 1x1 (sala de amigos): só vive em memória, como toda sala.
  const [isDuel, setIsDuel] = useState(false);
  const [isLinkChallenge, setIsLinkChallenge] = useState(false);
  const [linkOpponent, setLinkOpponent] = useState(null);
  const [linkShareUrl, setLinkShareUrl] = useState(null);
  // Pontos de ranking do X1 / Desafio por link (ver RankingPointsNote).
  const [modePoints, setModePoints] = useState(null);
  const [incomingChallenge, setIncomingChallenge] = useState(() => {
    const code = readChallengeFromUrl();
    if (!code) return null;
    const decoded = decodeChallenge(code, TEAMS, buildPitchSlots, FORMATIONS);
    return decoded ? { ...decoded, code } : { invalid: true };
  });

  // Multiplayer (PeerJS)
  const [multiPhase, setMultiPhase] = useState(null); // null|'lobby'|'room'
  const [multiGameMode, setMultiGameMode] = useState('serieab');
  const [roomCode, setRoomCode] = useState('');
  const [isLeader, setIsLeader] = useState(false);
  const [roomSnap, setRoomSnap] = useState(null); // estado da sala (mantido pelo líder)
  const [joinInput, setJoinInput] = useState('');
  const [multiConnecting, setMultiConnecting] = useState(false);
  const multiConnectingRef = useRef(false); // espelha multiConnecting p/ checagem síncrona (evita Peer duplicado em duplo-toque antes do re-render)
  const [multiError, setMultiError] = useState('');
  const peerRef = useRef(null);       // instância Peer (líder ou guest)
  const connsRef = useRef({});        // líder: { peerId: DataConnection }
  const leaderConnRef = useRef(null); // guest: conexão com o líder
  const [chatMessages, setChatMessages] = useState([]); // chat/reações da sala (transiente, não é salvo)
  const [chatOpen, setChatOpen] = useState(false);

  // Convite direto por link (?join=CODIGO, gerado pelo botão de compartilhar
  // da sala) — pré-preenche o código e já leva pro lobby de multiplayer, pra
  // quem clicou no link só precisar apertar "Entrar".
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('join');
    if (code) {
      setJoinInput(code.trim().toUpperCase());
      setMultiPhase('lobby');
      window.history.replaceState(null, '', window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Logo do time
  const [myTeamLogo, setMyTeamLogo] = useState(_sv?.myTeamLogo ?? null);
  const [cropSrc, setCropSrc] = useState(null);

  // Liga
  const [leagueTeams, setLeagueTeams] = useState(_sv?.leagueTeams ?? []);
  const [leagueTable, setLeagueTable] = useState(_sv?.leagueTable ?? []);
  // Escudo PRÓPRIO (upload) do meu time: tabela, chaveamento, card da
  // partida e afins desenham o escudo de cada linha por `clubLogo` (ou por
  // CLUB_LOGOS[club]). Escudo oficial funcionava porque `club` sai dele;
  // escudo enviado não tem clube, então o meu time aparecia só com as
  // iniciais. Isto mantém `logo`/`clubLogo` do meu time iguais ao escudo
  // atual — vale pra save antigo (criado sem clubLogo) e pra troca de escudo
  // no meio da temporada. Brasileirão Atual fica de fora: lá o escudo é o do
  // clube real escolhido.
  useEffect(() => {
    if (isSerieAtual) return;
    const want = myTeamLogo || null;
    setLeagueTeams(prev => {
      const i = prev.findIndex(t => t.id === MY_TEAM_ID);
      if (i < 0) return prev;
      const t = prev[i];
      if ((t.logo || null) === want && (t.clubLogo || null) === want) return prev;
      const next = prev.slice();
      next[i] = { ...t, logo: want, clubLogo: want, club: clubFromLogo(want) };
      return next;
    });
    setLeagueTable(prev => {
      const i = prev.findIndex(r => r.id === MY_TEAM_ID);
      if (i < 0 || (prev[i].clubLogo || null) === want) return prev;
      const next = prev.slice();
      next[i] = { ...prev[i], clubLogo: want };
      return next;
    });
  }, [myTeamLogo, isSerieAtual, leagueTeams.length, leagueTable.length]);
  const [fixtures, setFixtures] = useState(_sv?.fixtures ?? []);
  // Datas de cada rodada — derivadas (função pura), nunca salvas. Só faz
  // sentido no Brasileirão (a Copa é mata-mata, sem calendário de pontos
  // corridos).
  //
  // seasonYear em si PRECISA ser estado (salvo), não um useMemo([]) fixo no
  // ano real: era isso que prendia toda "Nova Temporada" (mesmo elenco ou
  // via mercado de transferências) sempre em 2026 — o valor era calculado
  // uma vez só, na primeira renderização do componente, e nunca mudava de
  // novo dali pra frente. Incrementado em newSeason() (ver mais abaixo);
  // volta pro ano real em startSeason() (carreira nova do zero).
  const [seasonYear, setSeasonYear] = useState(_sv?.seasonYear ?? new Date().getFullYear());
  // Lendário — janela do meio do ano (troca até 2 jogadores entre as rodadas
  // 19 e 23, uma vez por temporada) e dinastia (temporadas já encerradas com
  // o mesmo elenco; sem envelhecimento, decisão do usuário).
  const [isMidWindow, setIsMidWindow] = useState(_sv?.isMidWindow ?? false);
  const [midWindowUsedYear, setMidWindowUsedYear] = useState(_sv?.midWindowUsedYear ?? null);
  const [dynastyLog, setDynastyLog] = useState(_sv?.dynastyLog ?? []);
  const seasonDates = useMemo(
    () => (fixtures.length > 0 ? buildSeasonCalendar(fixtures.length, seasonYear) : []),
    [fixtures.length, seasonYear]
  );
  const [currentRound, setCurrentRound] = useState(_sv?.currentRound ?? 0);

  // Copa (eliminatória)
  const [cupRounds, setCupRounds] = useState(_sv?.cupRounds ?? []); // [{name, matches, leg1Results, results}]
  const [cupRoundIdx, setCupRoundIdx] = useState(_sv?.cupRoundIdx ?? 0);
  const [cupLeg, setCupLeg] = useState(_sv?.cupLeg ?? 1); // 1=jogo de ida  2=jogo de volta
  const cupLegRef = useRef(1);
  useEffect(() => { cupLegRef.current = cupLeg; }, [cupLeg]);
  const [userInCup, setUserInCup] = useState(_sv?.userInCup ?? true);
  const userInCupRef = useRef(_sv?.userInCup ?? true);
  useEffect(() => { userInCupRef.current = userInCup; }, [userInCup]);
  const [eliminationRoundName, setEliminationRoundName] = useState(_sv?.eliminationRoundName ?? null);
  const [cupWinnerId, setCupWinnerId] = useState(_sv?.cupWinnerId ?? null);
  // Transição do chaveamento: quando uma fase termina, o chaveamento abre
  // sozinho e mostra os classificados subindo pros blocos da fase seguinte —
  // é o equivalente na Copa ao calendário andando dia a dia no Brasileirão.
  // { intoRoundIdx, winnerIds } numa fase comum; { championId } na final.
  // Nunca é salvo: é um momento, não estado de campeonato.
  const [bracketAdvance, setBracketAdvance] = useState(null);
  // Na final a tela de resultado espera o usuário sair do chaveamento — o
  // troféu subindo no chaveamento é o fecho da Copa, e cortar direto pro
  // resultado passava por cima dele.
  const resultsAfterBracketRef = useRef(false);

  // Histórico e artilheiros
  const [matchHistory, setMatchHistory] = useState(_sv?.matchHistory ?? []);
  const [scorers, setScorers] = useState(_sv?.scorers ?? {});
  const [assisters, setAssisters] = useState(_sv?.assisters ?? {});
  const [cleanSheets, setCleanSheets] = useState(_sv?.cleanSheets ?? {});
  const [seasonRatings, setSeasonRatings] = useState(_sv?.seasonRatings ?? {});
  const [viewingTeam, setViewingTeam] = useState(null);

  // Cartões, suspensões e lesões — { nome: contagem/rodadas restantes }
  const [cardCounts, setCardCounts] = useState(_sv?.cardCounts ?? {});
  const [redCards, setRedCards] = useState(_sv?.redCards ?? {}); // { nome: total de expulsões na temporada }
  const [suspensions, setSuspensions] = useState(_sv?.suspensions ?? {});
  const [injuries, setInjuries] = useState(_sv?.injuries ?? {});
  const [lastRoundDiscipline, setLastRoundDiscipline] = useState(null); // aviso de desfalques da última rodada
  const [lastMatchRatings, setLastMatchRatings] = useState(null); // notas dos jogadores da última partida do usuário
  // Resumo da partida (placar + notas) abre na hora que o jogo termina — antes
  // só dava pra ver as notas clicando num link escondido lá embaixo, depois
  // da tabela inteira e de todas as outras estatísticas da liga.
  const [showMatchSummary, setShowMatchSummary] = useState(false);
  useEffect(() => { if (lastMatchRatings?.length > 0) setShowMatchSummary(true); }, [lastMatchRatings]);
  // Forma/momento — últimos resultados de cada time ('V'|'E'|'D'), mais recente por último
  const [teamForm, setTeamForm] = useState(_sv?.teamForm ?? {});
  // Prêmios de fim de temporada (artilheiro/assistência/goleiro menos vazado do próprio time)
  const [seasonAwards, setSeasonAwards] = useState(_sv?.seasonAwards ?? []);
  // Conquistas desbloqueadas nesta submissão (toast) + ranking global
  const [newAchievements, setNewAchievements] = useState([]);

  // Indicador de offline — o service worker (public/sw.js) mantém o app
  // funcionando sem rede depois da primeira visita; isso só avisa o usuário
  // que ele está no modo offline (login/ranking/multiplayer não funcionam).
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  useEffect(() => {
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);
  const [showNews, setShowNews] = useState(false);
  // Quantas novidades o jogador ainda não viu (não só um "tem ou não tem") —
  // itens antes do último visto na lista (mais recente primeiro) são novos.
  const unseenNewsCount = (() => {
    try {
      const seenId = localStorage.getItem('brl_news_seen');
      if (!seenId) return WHATS_NEW.length;
      const idx = WHATS_NEW.findIndex(item => item.id === seenId);
      return idx === -1 ? WHATS_NEW.length : idx;
    } catch { return 0; }
  })();

  // Rotas de verdade (URL própria, compartilhável, indexável pelo Google) pras
  // páginas institucionais — Como Jogar/Termos/Privacidade/Contato. É só
  // History API direto (pushState/popstate), sem lib de rotas: o servidor já
  // cai em index.html pra qualquer caminho fora de /api (SPA catch-all), e
  // aqui a gente só lê window.location.pathname pra saber qual página mostrar.
  const [infoPage, setInfoPage] = useState(() => INFO_ROUTES[window.location.pathname] || null);
  const [teamsPage, setTeamsPage] = useState(() => parseTeamsPathname(window.location.pathname));
  const [rankingPage, setRankingPage] = useState(() => window.location.pathname === '/ranking');
  useEffect(() => {
    const onPopState = () => {
      setInfoPage(INFO_ROUTES[window.location.pathname] || null);
      setTeamsPage(parseTeamsPathname(window.location.pathname));
      setRankingPage(window.location.pathname === '/ranking');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  useEffect(() => {
    let title = 'Brasileirão Lendário — Monte seu time com lendas do futebol brasileiro';
    let description = `Simulador de futebol grátis: monte seu elenco com craques históricos de ${TEAMS.length} times do futebol brasileiro (${FIRST_YEAR}-${LAST_YEAR}), escale a formação e dispute o Brasileirão ou a Copa do Brasil sozinho ou com amigos no multiplayer.`;
    let path = '/';
    let ogImage = 'https://brasileiraolendario.com.br/og-image.png';
    // As páginas de time individuais (/times/{id}) eram noindex — conteúdo
    // era só uma frase-modelo trocando nome/técnico, o que batia na política
    // de "conteúdo de baixo valor" do AdSense. Agora cada rota é servida já
    // pré-renderizada pelo servidor (ver scripts/generate-seo.mjs e
    // server/index.ts) com o elenco completo real e links pra outros
    // elencos do mesmo clube — deixou de ser thin content, então voltou a
    // ser index. Esse useEffect só corrige o head durante navegação
    // client-side (pushState); quem chega direto na URL já recebe o HTML
    // certo do servidor.
    let robots = 'index, follow';
    if (infoPage) {
      title = `${INFO_TABS.find(t => t.id === infoPage)?.label} — Brasileirão Lendário`;
      path = canonicalPathFor(infoPage);
    } else if (teamsPage === 'index') {
      title = 'Elencos do Brasileirão — Brasileirão Lendário';
      description = `Os ${TEAMS.length} elencos reais disponíveis pra montar no Brasileirão Lendário, cada um com o time completo da época.`;
      path = '/times';
    } else if (teamsPage) {
      const team = TEAMS.find(t => t.id === teamsPage);
      const { baseName, achievement } = parseTeamLabel(team.label);
      title = `${team.label} — Elenco completo | Brasileirão Lendário`;
      description = `Monte o ${baseName}${achievement ? ` (${achievement})` : ''} no Brasileirão Lendário: elenco completo com ${team.players.length} jogadores reais, técnico ${team.coach}, e dispute o Brasileirão ou a Copa do Brasil.`;
      path = canonicalTeamsPath(teamsPage);
      ogImage = CLUB_LOGOS[team.club] || ogImage;
    } else if (rankingPage) {
      // Conteúdo 100% dinâmico/pessoal (muda por período e a cada temporada
      // registrada) — sem valor de busca nenhum, então noindex, mas ainda
      // com URL própria (compartilhável, funciona com voltar/avançar).
      title = 'Ranking Global — Brasileirão Lendário';
      description = 'Classificação de todos os jogadores do Brasileirão Lendário — diária, semanal, mensal ou geral.';
      path = '/ranking';
      robots = 'noindex, follow';
    }
    document.title = title;
    let robotsTag = document.querySelector('meta[name="robots"]');
    if (!robotsTag) {
      robotsTag = document.createElement('meta');
      robotsTag.name = 'robots';
      document.head.appendChild(robotsTag);
    }
    robotsTag.content = robots;
    // A <meta name="description"> do index.html é estática — sem atualizar
    // aqui, toda página (institucional ou de time) mantém o snippet
    // genérico da home nos resultados de busca, perdendo a chance de um
    // resumo específico por página.
    const descTag = document.querySelector('meta[name="description"]');
    if (descTag) descTag.content = description;
    // O <link rel="canonical"> do index.html também é estático (sempre a
    // home) — sem atualizar aqui, o Google via cada página institucional/de
    // time declarando ela mesma como duplicata da home, e só indexava a
    // home — mesmo com as URLs certinhas no sitemap. Atualiza pra URL real
    // da página a cada navegação.
    let link = document.querySelector('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = `https://brasileiraolendario.com.br${path}`;
    // Open Graph/Twitter Card do index.html também são estáticos (sempre a
    // home) — sem atualizar aqui, compartilhar QUALQUER página do site
    // (inclusive um time específico) sempre mostrava o card genérico da
    // home em vez do time/página de verdade. O servidor já manda a versão
    // certa no primeiro load (ver server/index.ts); isso cobre navegação
    // client-side (pushState) sem recarregar a página.
    const setMeta = (selector, attr, value) => {
      const el = document.querySelector(selector);
      if (el) el.setAttribute(attr, value);
    };
    const fullUrl = `https://brasileiraolendario.com.br${path}`;
    setMeta('meta[property="og:title"]', 'content', title);
    setMeta('meta[property="og:description"]', 'content', description);
    setMeta('meta[property="og:url"]', 'content', fullUrl);
    setMeta('meta[property="og:image"]', 'content', ogImage);
    setMeta('meta[name="twitter:title"]', 'content', title);
    setMeta('meta[name="twitter:description"]', 'content', description);
    setMeta('meta[name="twitter:image"]', 'content', ogImage);
  }, [infoPage, teamsPage, rankingPage]);
  const navigateToInfo = (tab) => {
    window.history.pushState(null, '', canonicalPathFor(tab));
    setInfoPage(tab);
    setTeamsPage(null);
  };
  const closeInfoPage = () => {
    window.history.pushState(null, '', '/');
    setInfoPage(null);
  };
  const navigateToTeamsIndex = () => {
    window.history.pushState(null, '', '/times');
    setTeamsPage('index');
    setInfoPage(null);
  };
  const navigateToTeam = (id) => {
    window.history.pushState(null, '', `/times/${id}`);
    setTeamsPage(id);
    setInfoPage(null);
  };
  const closeTeamsPage = () => {
    window.history.pushState(null, '', '/');
    setTeamsPage(null);
  };
  const openNews = () => { setShowNews(true); try { localStorage.setItem('brl_news_seen', WHATS_NEW[0].id); } catch { /* ignore */ } };
  const navigateToRanking = () => {
    window.history.pushState(null, '', '/ranking');
    setRankingPage(true);
    setInfoPage(null);
    setTeamsPage(null);
  };
  const closeRankingPage = () => {
    window.history.pushState(null, '', '/');
    setRankingPage(false);
  };

  // Compartilhar o jogo com amigos (não é o convite de sala — é o app em si).
  // Mais importante ainda rodando instalado como PWA: nesse modo não tem
  // barra de endereço visível pra copiar o link manualmente.
  const [appShareCopied, setAppShareCopied] = useState(false);
  const shareApp = async () => {
    trackEvent('share', { method: 'app_referral' });
    const url = window.location.origin;
    const text = 'Tô jogando Brasileirão Lendário — monta seu time com craques históricos do futebol brasileiro e dispute o título. Bora jogar?';
    if (navigator.share) {
      try { await navigator.share({ title: 'Brasileirão Lendário', text, url }); } catch { /* usuário cancelou — sem problema */ }
    } else {
      navigator.clipboard?.writeText(url);
      setAppShareCopied(true);
      setTimeout(() => setAppShareCopied(false), 2000);
    }
  };
  // Silenciar áudio de gol — o estado React só existe pra atualizar o ícone;
  // quem realmente controla se toca ou não é a flag de módulo em playGoalAudio.
  const [goalAudioMuted, setGoalAudioMutedUi] = useState(() => isGoalAudioMuted());
  const toggleGoalAudioMuted = () => {
    setGoalAudioMuted(!goalAudioMuted);
    setGoalAudioMutedUi(!goalAudioMuted);
  };
  const suspensionsRef = useRef(suspensions);
  const injuriesRef = useRef(injuries);
  useEffect(() => { suspensionsRef.current = suspensions; }, [suspensions]);
  useEffect(() => { injuriesRef.current = injuries; }, [injuries]);

  // Partida ao vivo
  const [clockMinute, setClockMinute] = useState(0);
  const [isSimulating, setIsSimulating] = useState(false);
  const [liveEvents, setLiveEvents] = useState([]);
  const [liveScore, setLiveScore] = useState({ home: 0, away: 0 });
  const [roundResults, setRoundResults] = useState(null);
  // Placar de TODAS as rodadas já jogadas ({ [rodada]: resultados }) — o
  // `roundResults` acima guarda só a rodada atual (é sobrescrito), e o
  // `matchHistory` só os jogos do usuário. O calendário precisa do placar
  // de qualquer rodada passada. Save antigo sem esse campo vira {}.
  const [roundHistory, setRoundHistory] = useState(_sv?.roundHistory ?? {});
  const [activeUserMatch, setActiveUserMatch] = useState(null);

  const [simSpeed, setSimSpeed] = useState(1);
  const [simMode, setSimMode] = useState('manual'); // 'manual' | 'auto'
  const [autoCountdown, setAutoCountdown] = useState(null); // null | 1-3
  const [isPaused, setIsPaused] = useState(false);
  const [showSubPanel, setShowSubPanel] = useState(false);
  // Nome do jogador lesionado quando a pausa foi forçada por lesão (em vez de
  // uma pausa manual do usuário) — usado só pra avisar na UI o motivo da pausa.
  const [forcedSubReason, setForcedSubReason] = useState(null);
  const [subSelectStarter, setSubSelectStarter] = useState(null);
  const [liveLineup, setLiveLineup] = useState(null);
  // Jogadores que já saíram do jogo por substituição nesta partida — na vida
  // real quem sai não pode voltar, então ficam bloqueados na lista de reservas.
  const [subbedOutNames, setSubbedOutNames] = useState([]);
  // Simulação direta — avança a temporada inteira (inclusive as próprias
  // partidas) rodada a rodada, com texto animado, sem precisar clicar em cada
  // rodada nem assistir o jogo minuto a minuto.
  const [fastSimActive, setFastSimActive] = useState(false);
  const [fastSimStatusMsg, setFastSimStatusMsg] = useState('');
  const fastSimCancelRef = useRef(false);
  // Calendário da temporada: modal aberto, dia que o "cursor" da animação
  // está percorrendo, e se a simulação em andamento foi disparada por ele
  // (nesse caso o modal fica aberto animando, em vez do overlay genérico
  // "Simulando…" que a tela de jogo mostra pro fast-forward normal).
  const [showCalendar, setShowCalendar] = useState(false);
  const [calendarSimActive, setCalendarSimActive] = useState(false);
  const [calendarCursor, setCalendarCursor] = useState(null);
  const calendarCursorRef = useRef(null);
  // Velocidade da animação do calendário. Também em ref: o loop de simulação
  // é assíncrono e lê o valor a cada passo — sem a ref ele ficaria preso na
  // velocidade que estava valendo quando começou.
  const [calendarSpeed, setCalendarSpeed] = useState(1);
  const calendarSpeedRef = useRef(1);
  const changeCalendarSpeed = (s) => { calendarSpeedRef.current = s; setCalendarSpeed(s); };
  const [penaltyPhase, setPenaltyPhase] = useState(null);
  // Ref sincrono do penaltyPhase — goNextRound precisa checar "tem pênalti
  // rolando agora" sem depender do closure (que só atualiza no próximo
  // render), senão o avanço automático de rodada corre e declara campeão
  // antes mesmo do usuário terminar de ver as cobranças no modal.
  const penaltyPhaseRef = useRef(null);
  // Duelo 1x1: seed da sala cuja disputa de pênaltis (empate no agregado) já
  // foi exibida — o fechar do modal chama goNextRound de novo e não pode reabrir.
  const duelPensShownRef = useRef(null);
  useEffect(() => { penaltyPhaseRef.current = penaltyPhase; }, [penaltyPhase]);

  const timerRef = useRef(null);
  const clockRef = useRef(null);
  const speedRef = useRef(1);
  const autoActionRef = useRef(null); // 'startRound' | 'nextRound'
  const startRoundRef = useRef(null);
  const goNextRoundRef = useRef(null);
  const isPausedRef = useRef(false);
  const tickFnRef = useRef(null);
  const liveLineupRef = useRef(null);
  // O tick() da partida precisa saber se está no modo automático (pra não
  // parar o jogo esperando um clique) e conseguir aplicar uma substituição —
  // ambos vêm por ref porque o tick roda dentro de um useCallback com
  // dependências próprias e pegaria versões velhas.
  const simModeRef = useRef('manual');
  const applyLiveSubRef = useRef(null);
  // Eventos já mostrados no feed da partida atual — precisa ser um ref (não só
  // a variável local `shown` dentro do tick()) porque uma substituição feita
  // com o jogo pausado é adicionada de fora do tick(); sem compartilhar o
  // mesmo array, o próximo tick sobrescrevia liveEvents com a lista antiga e
  // a troca sumia do feed assim que o jogo era retomado.
  const shownEventsRef = useRef([]);
  // Trocas manuais do MEU time na partida em andamento ({ minute, playerOut,
  // playerIn, inPos }) — limite de 5 em até 3 paradas (fora o intervalo);
  // usadas pra corrigir o autor dos lances de quem já saiu e dar nota/jogo
  // a quem entrou (withManualSubRatings).
  const manualSubsRef = useRef([]);
  const [manualSubs, setManualSubs] = useState([]);

  // No multiplayer, cada jogador é identificado pelo seu peerId (MY_PID) — não
  // pelo id fixo '__myteam__' usado no solo. Sem isso, o cliente nunca encontra
  // a própria partida na rodada e a simulação trava.
  const myTeamId = roomSnap ? MY_PID : MY_TEAM_ID;
  const myTeamIdRef = useRef(myTeamId);
  useEffect(() => { myTeamIdRef.current = myTeamId; }, [myTeamId]);

  useEffect(() => { speedRef.current = simSpeed; }, [simSpeed]);
  useEffect(() => { simModeRef.current = simMode; }, [simMode]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (clockRef.current) clearTimeout(clockRef.current);
  }, []);

  const filledSlots = Object.keys(pitch);
  const remainingSlots = pitchSlots.filter(s => !filledSlots.includes(s.key));

  const rollWithAnimation = useCallback((finalTeam, pool) => {
    setIsRolling(true);
    setSelectedPlayer(null);
    const spinPool = pool.length > 0 ? pool : TEAMS;
    const totalSteps = 18;
    // Modo Streamer: suspense — o sorteio continua girando (mais devagar)
    // até completar o atraso escolhido, e só então revela o time.
    const sp = getStreamerPrefs();
    const extraMs = sp.enabled ? sp.revealDelay * 1000 : 0;
    let revealAt = null; // marcado quando o giro normal termina
    let step = 0;
    const tick = () => {
      step++;
      setRollingPreview(shuffle2(spinPool)[0]);
      if (step === totalSteps) revealAt = Date.now() + extraMs;
      if (step >= totalSteps && Date.now() < revealAt) {
        timerRef.current = setTimeout(tick, 260);
      } else if (step >= totalSteps) {
        setRollingPreview(null);
        setIsRolling(false);
        setRolledTeam(finalTeam);
      } else {
        timerRef.current = setTimeout(tick, 50 + step * 12);
      }
    };
    timerRef.current = setTimeout(tick, 50);
  }, []);

  // O time sorteado é efêmero (nunca entra no save, e nem deveria — ele é
  // re-sorteado a cada escolha). Só que o SAVE guarda `phase: 'draft'`, então
  // recarregar a página no meio da escalação restaurava um Draft sem time
  // nenhum: caía na tela "os times disponíveis se esgotaram", que não tem
  // botão nenhum — e como o save continuava em 'draft', TODA recarga seguinte
  // voltava pro mesmo beco. Sortear de novo aqui devolve a pessoa exatamente
  // de onde parou. Fica reativo (não só no mount) pra também se recuperar de
  // qualquer outro caminho que deixe o draft sem time na mão.
  useEffect(() => {
    if (phase !== 'draft' || rolledTeam || isRolling) return;
    const candidates = draftCandidates(usedTeamIds);
    if (candidates.length === 0) return; // aí é o fim real da pool — a tela vazia tem saída própria
    rollWithAnimation(shuffle2(candidates)[0], candidates);
  }, [phase, rolledTeam, isRolling, usedTeamIds, rollWithAnimation]);

  // Fim comum de escolher uma formação (pronta ou livre): fora do
  // multiplayer, parte direto pro sorteio. Numa sala, a fase 1 (escolher
  // formação) é sincronizada entre todo mundo — em vez de já rolar os
  // times, avisa a sala que terminei (formationReady) e espero os outros;
  // o efeito "team-setup → roster-draft" (mais acima) é quem decide, sem
  // cronômetro, quando todo humano já escolheu e libera o sorteio pra
  // todo mundo ao mesmo tempo.
  const finishFormationChoice = (label, starterSlots) => {
    if (multiPhase === 'in-draft') {
      // `label` vai junto só pra tela de espera mostrar o que cada um
      // escolheu ("Fulano: 4-3-3 Equilibrado") — não é lido em nenhuma
      // lógica de jogo, é puramente informativo pros outros da sala.
      multiUpdateMyTeam({ formationReady: true, formationLabel: label });
      setPhase('multi-formation-wait');
      return;
    }
    // Brasileirão Atual: sem sorteio de vários times — é sempre o MESMO
    // elenco real escolhido antes, então cai direto na tela de Draft com
    // esse time já "rolado" (sem animação de dado, não tem o que sortear) e
    // o elenco INTEIRO disponível pra escalar manualmente, titular por
    // titular — banco preenche sozinho com quem sobrar assim que os 11
    // titulares estiverem prontos (ver pickPlayerForSlot). Reaproveita
    // autoFillTeamIntoSlots só pra VALIDAR que a formação fecha com esse
    // elenco (ex.: pede 3 zagueiros de origem e o time só tem 2 de
    // verdade) e pra montar a quantidade certa de vagas de banco (elenco
    // inteiro, não os 5 genéricos do modo clássico) — descarta o
    // encaixe automático em si, `pitch` começa vazio de propósito.
    if (isSerieAtual) {
      const team = TEAMS.find(t => t.id === serieAtualTeamId);
      const built = team ? autoFillTeamIntoSlots(team, starterSlots, { fullBench: true }) : null;
      if (!built) {
        alert('Esse elenco não tem jogadores suficientes pra essa formação. Escolha outra.');
        return;
      }
      setPitchSlots(built.pitchSlots);
      setPitch({});
      setCaptainSlot(null);
      setRolledTeam(team);
      setPhase('draft');
      return;
    }
    setPhase('draft');
    rollWithAnimation(shuffle2(draftPool)[0], draftPool);
  };

  const chooseFormation = (key) => {
    setFormationKey(key);
    try { localStorage.setItem('brl_last_formation', key); } catch { /* sem storage */ }
    const formSlots = buildPitchSlots(key);
    const benchSlots = ['bench1', 'bench2', 'bench3', 'bench4', 'bench5'].map((k, i) => ({
      key: k, label: `SUB ${i + 1}`, realPos: 'bench', isBench: true, x: 0, y: 0
    }));
    setPitchSlots([...formSlots, ...benchSlots]);
    setUsedTeamIds([]);
    setPitch({});
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    finishFormationChoice(FORMATIONS[key].label, formSlots);
  };

  // Mesmo reset do chooseFormation acima, só que os slots titulares vêm do
  // editor de arrastar-e-soltar (CustomFormationBuilder) em vez de um preset
  // de FORMATIONS. formationKey vira 'custom' e customFormation guarda o
  // {label, counts} que os poucos lugares que liam FORMATIONS[formationKey]
  // direto agora consultam nesse caso especial.
  const chooseCustomFormation = (customSlots, counts, shape) => {
    setFormationKey('custom');
    setCustomFormation({ label: `Formação livre (${shape})`, counts: { GOL: 1, ...counts } });
    const gkSlot = { key: 'GOL', label: 'GOL', realPos: 'GOL', x: 50, y: 92 };
    const benchSlots = ['bench1', 'bench2', 'bench3', 'bench4', 'bench5'].map((k, i) => ({
      key: k, label: `SUB ${i + 1}`, realPos: 'bench', isBench: true, x: 0, y: 0
    }));
    // `id` é só um detalhe interno do editor de arrastar (liga cada bolinha
    // ao slot classificado) — o resto do jogo não espera esse campo em
    // pitchSlots, então sai daqui antes de virar estado de verdade.
    const cleanSlots = customSlots.map(({ id, ...rest }) => rest);
    const starterSlots = [gkSlot, ...cleanSlots];
    setPitchSlots([...starterSlots, ...benchSlots]);
    setUsedTeamIds([]);
    setPitch({});
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    finishFormationChoice(`Formação livre (${shape})`, starterSlots);
  };

  // Atalho "Jogar com este time pronto" — pula o sorteio inteiro e usa o
  // elenco real de UM time histórico como titulares+banco. Nome/escudo/cor
  // continuam sendo os seus (não vira o clube) — só o elenco é emprestado.
  // Mesmo fluxo funciona em sala com amigos: reaproveita o `phase='squad'`
  // que o draft normal (solo ou multiplayer) já termina nele, então o
  // capitão e o "Pronto!"/`multiConfirmDraft` seguem exatamente iguais.
  const useReadyMadeSquad = (team) => {
    const built = autoFillSquadFromTeam(team);
    if (!built) return; // não deveria acontecer com os elencos reais do jogo
    setFormationKey(built.formationKey);
    setPitchSlots(built.pitchSlots);
    setPitch(built.pitch);
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    setRolledTeam(null);
    setPhase('squad');
  };

  // Brasileirão Atual 2026: é simulador de carreira, não draft — escolheu um
  // dos 20 times reais da Série A 2026, então pula o sorteio (nada de rolar
  // times aleatórios), mas a formação continua escolha da pessoa: vai pra
  // tela normal de formação e, assim que ela escolhe uma (pronta ou livre),
  // `finishFormationChoice` encaixa o MELHOR XI desse elenco real naquela
  // formação específica (autoFillTeamIntoSlots, com o resto do elenco
  // INTEIRO no banco) em vez de sortear jogador por jogador. Trocar de
  // formação de novo — inclusive no meio da temporada — usa esse mesmo
  // encaixe automático (ver applyFormationSwap/showFormationSwap).
  const startSerieAtual = (team) => {
    trackStartMatch('brasileirao_atual');
    setFormationKey(null);
    setPitchSlots([]);
    setPitch({});
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    setRolledTeam(null);
    setIsSerieAtual(true);
    setSerieAtualTeamId(team.id);
    setShowSerieAtualPicker(false);
    setActiveMission(null);
    setMissionOutcome(null);
    setPhase('formation');
  };

  // Desafio do dia do Atual: mesmo fluxo do startSerieAtual com o time da
  // missão. A tentativa do dia é "gasta" ao entrar em campo
  // (confirmSerieAtual), não ao abrir — igual à Supercopa.
  const startAtualMission = () => {
    trackStartMatch('missao_do_dia');
    const team = TEAMS.find(t => t.id === atualMission.teamId);
    if (!team) return;
    startSerieAtual(team);
    setActiveMission(atualMission);
    setShowAtualMission(false);
  };

  // Supercopa do Brasil: escolheu enfrentar o time lendário de hoje — vai
  // pro fluxo normal de formação/sorteio (igual começar uma carreira do
  // zero), só guardando quem é o adversário pra montar o confronto quando a
  // escalação for confirmada (ver `confirmDailyChallenge`, o onConfirm da
  // tela de Squad).
  const [dailyOpponent, setDailyOpponent] = useState(_sv?.dailyOpponent ?? null);
  const startDailyChallenge = (opponent) => {
    trackStartMatch('supercopa');
    setFormationKey(null);
    setPitchSlots([]);
    setPitch({});
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    setRolledTeam(null);
    setDailyOpponent(opponent);
    setIsDailyChallenge(true);
    setShowDailyChallenge(false);
    setPhase('formation');
  };

  // onConfirm da tela de Squad quando isDailyChallenge — em vez de sortear
  // 19 adversários (startSeason), monta só o confronto de hoje: o time que
  // acabei de montar no draft vs o time lendário do dia, 1 rodada só. O
  // motor do Brasileirão já entende "1 rodada = última rodada" sozinho (ver
  // `regularRounds` em Playing), então não precisa de nada especial daqui
  // pra frente além da tela de resultado.
  const confirmDailyChallenge = () => {
    // Marca o dia como "gasto" já ao entrar em campo — nem perder ou
    // desistir no meio libera outra tentativa hoje.
    try { localStorage.setItem('brl_daily_done_date', dailyChallenge.dateKey); } catch { /* ignore */ }
    setDailyChallengeDoneDate(dailyChallenge.dateKey);
    const pitchWithCaptain = captainSlot && pitch[captainSlot]
      ? { ...pitch, [captainSlot]: { ...pitch[captainSlot], ovr: pitch[captainSlot].ovr + 2, isCaptain: true } }
      : pitch;
    const userOvr = teamStrength(pitchWithCaptain);
    const userPlayers = partitionStartersFirst(Object.values(pitchWithCaptain));
    const myTeamObj = { id: MY_TEAM_ID, label: myTeamName || 'Meu Time', badge: myTeamBadge, color: myTeamColor, logo: myTeamLogo, clubLogo: myTeamLogo || null, club: clubFromLogo(myTeamLogo), ovr: userOvr, players: userPlayers };
    const opp = dailyOpponent;
    // Time LENDÁRIO de verdade: escala sempre na dificuldade mais alta, não
    // na que a pessoa tem configurada pra carreira normal — é o que faz da
    // Supercopa um desafio à parte, igual pra todo mundo que jogar hoje.
    const oppPlayers = applyDifficultyToPlayers(
      aiSquadPlayers(opp),
      'lendario'
    ).map(p => (dailyChallenge.isBoss ? { ...p, ovr: Math.min(99, (p.ovr || 70) + DAILY_BOSS_OVR_BONUS) } : p));
    const oppTeamObj = {
      id: opp.id, label: opp.label, club: opp.club, clubLogo: CLUB_LOGOS[opp.club] || null,
      ovr: teamStrength(Object.fromEntries(oppPlayers.map((p, i) => [i, p]))),
      players: oppPlayers,
    };
    setLeagueTeams([myTeamObj, oppTeamObj]);
    setLeagueTable([myTeamObj, oppTeamObj].map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 })));
    setFixtures([[{ homeId: MY_TEAM_ID, awayId: opp.id }]]);
    setCurrentRound(0);
    setGameMode('brasileirao');
    setClockMinute(0);
    setIsSimulating(false);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setRoundResults(null);
    setActiveUserMatch(null);
    setMatchHistory([]);
    setRoundHistory({});
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm({});
    setSeasonAwards([]);
    setPhase('playing');
  };

  // ── Desafio por link ──────────────────────────────────────────────────
  const resetForQuickDraft = () => {
    setModePoints(null);
    setFormationKey(null);
    setPitchSlots([]);
    setPitch({});
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    setRolledTeam(null);
  };
  // Montar um time só pra gerar o link (não joga nada agora).
  const startLinkCreate = () => {
    resetForQuickDraft();
    setIsLinkChallenge(false);
    setLinkOpponent(null);
    setLinkCreate(true);
    setMultiPhase(null);
    setGameMode('brasileirao');
    setPhase('formation');
    trackEvent('link_challenge_create_start', {});
  };
  // Gera o link a partir de um elenco (o que acabou de montar, ou o do
  // resultado, no "desafiar de volta").
  const shareSquadAsChallenge = (srcPitch = pitch, srcSlots = pitchSlots, srcCaptain = captainSlot, srcFormation = formationKey) => {
    const code = encodeChallenge({ name: myTeamName || 'Meu Time', color: myTeamColor, formationKey: srcFormation, pitchSlots: srcSlots, pitch: srcPitch, captainSlot: srcCaptain }, TEAMS);
    if (!code) { alert('Não deu para gerar o link com esse elenco.'); return; }
    setLinkShareUrl(challengeUrl(code));
    trackEvent('link_challenge_created', {});
  };
  // Quem abriu o link aceitou: monta o próprio time e enfrenta o do amigo.
  const acceptIncomingChallenge = () => {
    const opp = incomingChallenge;
    clearChallengeFromUrl();
    setIncomingChallenge(null);
    if (!opp || opp.invalid) return;
    resetForQuickDraft();
    setLinkCreate(false);
    setLinkOpponent(opp);
    setIsLinkChallenge(true);
    setMultiPhase(null);
    setGameMode('brasileirao');
    setPhase('formation');
    trackEvent('link_challenge_accepted', {});
  };
  const dismissIncomingChallenge = () => {
    clearChallengeFromUrl();
    setIncomingChallenge(null);
  };
  const confirmLinkChallenge = () => {
    const opp = linkOpponent;
    if (!opp) return;
    const withCap = (pt, cap) => (cap && pt[cap] ? { ...pt, [cap]: { ...pt[cap], ovr: pt[cap].ovr + 2, isCaptain: true } } : pt);
    const myPitch = withCap(pitch, captainSlot);
    const oppPitch = withCap(opp.pitch, opp.captainSlot);
    const myTeamObj = { id: MY_TEAM_ID, label: myTeamName || 'Meu Time', badge: myTeamBadge, color: myTeamColor, logo: myTeamLogo, clubLogo: myTeamLogo || null, club: clubFromLogo(myTeamLogo), ovr: teamStrength(myPitch), players: partitionStartersFirst(Object.values(myPitch)) };
    const oppPlayers = partitionStartersFirst(Object.values(oppPitch));
    const oppTeamObj = { id: 'link_opp', label: opp.name || 'Time do amigo', color: opp.color || '#555555', clubLogo: null, ovr: teamStrength(oppPitch), players: oppPlayers };
    setLeagueTeams([myTeamObj, oppTeamObj]);
    setLeagueTable([myTeamObj, oppTeamObj].map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 })));
    setFixtures([[{ homeId: MY_TEAM_ID, awayId: 'link_opp' }]]);
    setCurrentRound(0);
    setGameMode('brasileirao');
    setClockMinute(0);
    setIsSimulating(false);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setRoundResults(null);
    setActiveUserMatch(null);
    setMatchHistory([]);
    setRoundHistory({});
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm({});
    setSeasonAwards([]);
    setPhase('playing');
  };

  // onConfirm da tela de Squad quando isSerieAtual — monta os outros 19
  // times da Série A 2026 (cada um com o PRÓPRIO elenco real, sem sorteio e
  // sem escala de dificuldade — a força de cada time É a força real) e usa
  // o calendário oficial de 38 rodadas da CBF, só trocando o id do time
  // escolhido pelo MY_TEAM_ID nos confrontos dele.
  const confirmSerieAtual = () => {
    const pitchWithCaptain = captainSlot && pitch[captainSlot]
      ? { ...pitch, [captainSlot]: { ...pitch[captainSlot], ovr: pitch[captainSlot].ovr + 2, isCaptain: true } }
      : pitch;
    const userOvr = teamStrength(pitchWithCaptain);
    const userPlayers = partitionStartersFirst(Object.values(pitchWithCaptain));
    // Em campo você usa o escudo e o nome do clube real escolhido (não o
    // emblema/nome pessoal da conta) — só pra esse modo, já que a graça é
    // acompanhar aquele time específico. Os pontos de ranking continuam indo
    // pra sua conta normalmente (submitSeasonResult não depende disso).
    const myTeam = TEAMS.find(t => t.id === serieAtualTeamId);
    // Desafio do dia (Série A 2027): sem o sufixo "2026" dos elencos.
    const leagueLabel = (l) => (activeMission && activeMission.teamId === serieAtualTeamId ? String(l).replace(/\s+2026$/, '') : l);
    const myTeamObj = {
      id: MY_TEAM_ID, label: leagueLabel(myTeam.label), badge: myTeamBadge, color: myTeamColor,
      logo: CLUB_LOGOS[myTeam.club] || myTeamLogo, clubLogo: CLUB_LOGOS[myTeam.club] || null,
      club: myTeam.club, ovr: userOvr, players: userPlayers,
    };

    // Desafio do dia: liga da Série A 2027 (tabela de jogos 2027); fora da
    // missão, o Brasileirão Atual segue sendo a Série A 2026.
    const mission = activeMission && activeMission.teamId === serieAtualTeamId ? activeMission : null;
    const leagueIds = mission ? MISSION_TEAM_IDS : SERIE_A_2026_TEAM_IDS;
    const opps = leagueIds.filter(id => id !== serieAtualTeamId).map(id => {
      const t = TEAMS.find(tm => tm.id === id);
      const playersWithMeta = aiSquadPlayers(t);
      return {
        id: t.id, label: leagueLabel(t.label), club: t.club, clubLogo: CLUB_LOGOS[t.club] || null,
        ovr: teamStrength(Object.fromEntries(playersWithMeta.map((p, i) => [i, p]))),
        players: playersWithMeta,
      };
    });
    const allTeams = [myTeamObj, ...opps];

    const fixtures = (mission ? MISSION_FIXTURES : SERIE_A_2026_FIXTURES).map(round => round.map(m => ({
      homeId: m.homeId === serieAtualTeamId ? MY_TEAM_ID : m.homeId,
      awayId: m.awayId === serieAtualTeamId ? MY_TEAM_ID : m.awayId,
    })));
    const zeroTable = allTeams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 }));
    // Desafio do dia: as rodadas antes da inicial já vêm jogadas (placares
    // simulados pela data, iguais pra todo mundo) e a temporada começa dali.
    const missionPast = mission ? missionResultsBefore(mission.dateKey, mission.startRound) : [];
    const toMine = (id) => (id === serieAtualTeamId ? MY_TEAM_ID : id);
    const table = mission
      ? applyRoundToTable(zeroTable, missionPast.map(r => ({ ...r, homeId: toMine(r.homeId), awayId: toMine(r.awayId) })))
      : zeroTable;
    const startIdx = mission ? mission.startRound - 1 : 0;
    // Forma recente (últimos jogos) também vem dos placares reais, na ordem
    // em que foram jogados — senão todo time começava "sem jogos ainda".
    const missionForm = mission
      ? updateFormFromResults({}, missionPast
        .map((r, k) => ({ ...r, homeId: toMine(r.homeId), awayId: toMine(r.awayId), _o: (r.playedAt ?? r.round) * 1000 + k }))
        .sort((a, b) => a._o - b._o))
      : {};
    if (mission) {
      markAtualMissionDone(mission.dateKey);
      setAtualMissionDoneDate(mission.dateKey);
      trackEvent('atual_mission_start', { mission_type: mission.type, team: mission.teamId, start_round: mission.startRound });
    }

    setLeagueTeams(allTeams);
    setClockMinute(0);
    setIsSimulating(false);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setRoundResults(null);
    setActiveUserMatch(null);
    setMatchHistory([]);
    setRoundHistory({});
    setCalendarCursor(null);
    calendarCursorRef.current = null;
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm(missionForm);
    setSeasonAwards([]);
    setEliminationRoundName(null);
    setBracketAdvance(null);
    resultsAfterBracketRef.current = false;
    setIsDailyChallenge(false);
    setDailyOpponent(null);
    setGameMode('brasileirao');
    setFixtures(fixtures);
    setLeagueTable(table);
    setCurrentRound(startIdx);
    setMissionOutcome(null);
    setCupRounds([]);
    setCupRoundIdx(0);
    setCupLeg(1);
    setUserInCup(true);
    setCupWinnerId(null);
    setPhase('playing');
  };

  // Brasileirão Atual: trocar titular/reserva ENTRE rodadas (não durante uma
  // partida ao vivo). `pitch`/`pitchSlots` ficam vivos a temporada inteira
  // (nunca são resetados ao entrar em 'playing'), então reaproveita os
  // MESMOS handlers de clique do Draft/Squad (clickPitchSlot/startReposition)
  // só que abertos numa tela própria. Ao salvar, reordena `leagueTeams` a
  // partir do `pitch` atual (titulares primeiro) — é esse array, não o
  // `pitch`, que `getStarters`/`teamsForRound` leem pra decidir quem joga a
  // rodada seguinte (só marcar isBench no lugar não move ninguém de índice).
  const [showLineupEditor, setShowLineupEditor] = useState(false);
  // Compartilhado com a troca de formação (abaixo): reordena `leagueTeams`
  // (titulares primeiro) a partir de um `pitch` já pronto.
  const syncLineupToLeagueTeams = (pitchToSync, capSlot = captainSlot) => {
    // Mesmo +2 OVR do capitão que o início da temporada aplica (pitchWithCaptain).
    const withCap = capSlot && pitchToSync[capSlot] && !pitchToSync[capSlot].isBench
      ? { ...pitchToSync, [capSlot]: { ...pitchToSync[capSlot], ovr: pitchToSync[capSlot].ovr + 2, isCaptain: true } }
      : pitchToSync;
    const reordered = partitionStartersFirst(Object.values(withCap));
    setLeagueTeams(prev => prev.map(t => (t.id === myTeamId
      ? { ...t, players: reordered, ovr: teamStrength(Object.fromEntries(reordered.map((p, i) => [i, p]))) }
      : t)));
  };
  const applyMidSeasonLineup = () => {
    syncLineupToLeagueTeams(pitch);
    setShowLineupEditor(false);
  };

  // Trocar de formação no meio da temporada (ex.: 4-3-3 → 4-1-2-3) — não é
  // só reposicionar quem já está escalado, então reaproveita o mesmo encaixe
  // automático (autoFillTeamIntoSlots) usado na escolha inicial: pega o
  // elenco real INTEIRO de novo (não só quem estava titular/banco até agora)
  // e monta o melhor XI pra formação nova, com a mesma validação — se não
  // fechar, avisa e mantém a formação anterior intacta.
  const [showFormationSwap, setShowFormationSwap] = useState(false);
  const applyFormationSwap = (starterSlots) => {
    let built;
    if (isSerieAtual) {
      const team = TEAMS.find(t => t.id === serieAtualTeamId);
      built = team ? autoFillTeamIntoSlots(team, starterSlots, { fullBench: true }) : null;
    } else {
      // Modos lendários: o elenco é o que foi montado no draft (titulares +
      // banco, de clubes diferentes) — re-encaixa esses mesmos jogadores nas
      // vagas novas e devolve a cada um o clube/ano de origem dele.
      const squad = Object.values(pitch).map(({ slotKey, isBench, isCaptain, ...p }) => p);
      const tmp = autoFillTeamIntoSlots({ players: squad.map((p, i) => ({ ...p, _k: i })) }, starterSlots, { fullBench: true });
      if (tmp) {
        const restored = {};
        Object.entries(tmp.pitch).forEach(([key, p]) => {
          const orig = squad[p._k];
          restored[key] = { ...orig, slotKey: key, isBench: p.isBench };
        });
        built = { ...tmp, pitch: restored };
      }
    }
    if (!built) {
      alert('Esse elenco não tem jogadores suficientes pra essa formação. Escolha outra.');
      return;
    }
    // Capitão continua o mesmo jogador, se ele seguir titular.
    const capName = captainSlot ? pitch[captainSlot]?.name : null;
    const newCapSlot = capName ? Object.keys(built.pitch).find(k => built.pitch[k].name === capName && !built.pitch[k].isBench) || null : null;
    setPitchSlots(built.pitchSlots);
    setPitch(built.pitch);
    setCaptainSlot(newCapSlot);
    syncLineupToLeagueTeams(built.pitch, newCapSlot);
    setShowFormationSwap(false);
  };
  const applyFormationSwapPreset = (key) => {
    setFormationKey(key);
    applyFormationSwap(buildPitchSlots(key));
  };
  const applyFormationSwapCustom = (customSlots, counts, shape) => {
    setFormationKey('custom');
    setCustomFormation({ label: `Formação livre (${shape})`, counts: { GOL: 1, ...counts } });
    const gkSlot = { key: 'GOL', label: 'GOL', realPos: 'GOL', x: 50, y: 92 };
    const cleanSlots = customSlots.map(({ id, ...rest }) => rest);
    applyFormationSwap([gkSlot, ...cleanSlots]);
  };

  const openTransferMarket = () => setPhase('transfer');

  // Janela do meio do ano (Lendário/Modo Livre, pontos corridos, solo):
  // mesmo mercado de "até 2 jogadores" do fim de temporada, mas volta pro
  // campeonato em andamento em vez de começar outro. Uma vez por temporada.
  const MID_WINDOW_FROM = 19; // rodadas já jogadas (fim do 1º turno)
  const MID_WINDOW_UNTIL = 24; // fecha antes da rodada 25
  // Anúncios de terceiros (src/ads): desligados até configurar adConfig.js.
  // Nunca em sala/partida online nem no Modo Streamer; o script global
  // (Social Bar / In-Page Push) só é carregado numa tela de pausa (início
  // ou fim de campeonato), nunca no meio do draft ou de uma partida.
  const adsOn = adsAllowed({ inMultiplayer: !!multiPhase || !!roomSnap, streamer: streamerPrefs.enabled });
  useEffect(() => {
    if (adsOn && (phase === 'intro' || phase === 'results')) loadPushFormat();
  }, [adsOn, phase]);
  const [showAdBreak, setShowAdBreak] = useState(false);
  // Pulo extra no draft por anúncio: só no modo solo comum (Desafio do Dia,
  // desafio por link e Brasileirão Atual valem pro ranking/comparação).
  const rewardSkip = adsOn && !isDailyChallenge && !isLinkChallenge && !linkCreate && !isSerieAtual && rewardAvailable()
    ? () => { if (openRewardLink()) setSkipsLeft(s => s + 1); }
    : undefined;
  const midWindowAvailable = phase === 'playing' && !multiPhase && !roomSnap && !isDailyChallenge && !isSerieAtual
    && (gameMode === 'brasileirao' || gameMode === 'serieab') && fixtures.length >= 38
    && currentRound >= MID_WINDOW_FROM && currentRound < MID_WINDOW_UNTIL
    && midWindowUsedYear !== seasonYear && !promotionTie?.leg;
  const openMidWindow = () => {
    setIsMidWindow(true);
    setMidWindowUsedYear(seasonYear);
    setPhase('transfer');
    trackEvent('mid_window_open', { game_mode: gameMode });
  };
  const skipMidWindow = () => setMidWindowUsedYear(seasonYear);
  const finishMidWindow = () => {
    syncLineupToLeagueTeams(pitch, captainSlot);
    setIsMidWindow(false);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setPhase('playing');
  };

  // Libera as vagas escolhidas (até 2) e reabre o draft só pra elas — mantém
  // formação, elenco restante e (se não foi liberado) o capitão intactos.
  const confirmTransferReleases = (slotKeysToRelease) => {
    if (isMidWindow) {
      if (slotKeysToRelease.length === 0) { finishMidWindow(); return; }
    } else {
      setIsTransferSeason(true);
      if (slotKeysToRelease.length === 0) {
        newSeason();
        return;
      }
    }
    setPitch(prev => {
      const next = { ...prev };
      slotKeysToRelease.forEach(k => delete next[k]);
      return next;
    });
    setCaptainSlot(prev => (slotKeysToRelease.includes(prev) ? null : prev));
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setPhase('draft');
    rollWithAnimation(shuffle2(draftPool)[0], draftPool);
  };

  // Nomes já escalados (para bloquear o mesmo jogador de duas épocas diferentes).
  // Normaliza acento/maiúsculas antes de comparar — a base tem o mesmo jogador
  // grafado de formas diferentes em cartas de anos/times distintos (ex.:
  // "Rogerio Ceni" numa carta e "Rogério Ceni" noutra), e sem isso dava pra
  // escalar as duas cartas como se fossem jogadores diferentes.
  const pickedPlayerNames = useMemo(
    () => new Set(Object.values(pitch).map(p => normalizePlayerName(p.name))),
    [pitch]
  );

  // Estado de reposicionamento (mover jogador já escalado para outro slot)
  const [repositioningSlot, setRepositioningSlot] = useState(null); // slotKey original

  // Arrastar-e-soltar (alternativa ao clique-clique acima, mesmo resultado):
  // pointerdown num slot ocupado guarda a origem aqui; pointermove sobre
  // qualquer outro slot (mesmo em outro componente — Pitch e BenchDisplay são
  // dois containers separados) atualiza o destino em cima do cursor via
  // hit-test por `data-slot-key`; pointerup aplica a troca com
  // movePlayerBetweenSlots. Fica em refs pra não re-renderizar a cada pixel
  // de movimento — só `dragOverKey` vira estado de verdade, e só ele, pra
  // pintar o destino em destaque enquanto arrasta.
  const dragSourceKeyRef = useRef(null);
  const dragStartRef = useRef({ x: 0, y: 0, moved: false });
  const [dragOverKey, setDragOverKey] = useState(null);
  // Todo slot ocupado tem onClick (startReposition/clickPitchSlot) E
  // onPointerDown (arrastar) no MESMO elemento — depois de soltar o
  // ponteiro o navegador ainda dispara um `click` nativo em cima do slot
  // onde a solta aconteceu. Sem essa trava, um arrastar (às vezes só um
  // tremor do dedo/mouse que passa dos 6px) MOVIA o jogador E, na sequência,
  // o clique fantasma chamava startReposition de novo em cima de quem quer
  // que tenha ficado nesse slot — tirando um SEGUNDO jogador do campo sem
  // ninguém pedir (o bug real do "jogador sumindo").
  const suppressNextClickRef = useRef(false);

  // Posições que existem de verdade nesse esquema (ex.: 4-4-2 em linha não
  // tem PD/PE/MEI). Um jogador cujas posições não batem com NENHUMA delas não
  // tem pra onde ir — nem titular, nem banco, já que na hora de substituir ele
  // também não teria vaga compatível pra entrar.
  const formationPosSet = useMemo(
    () => new Set(
      formationKey === 'custom' ? Object.keys(customFormation?.counts || {})
        : formationKey ? Object.keys(FORMATIONS[formationKey].counts) : []
    ),
    [formationKey, customFormation]
  );
  const isPlayerBlockedByFormation = (player) => !player.pos.some(p => formationPosSet.has(p));

  const eligibleSlotsForPlayer = (player) => {
    if (repositioningSlot === null && pickedPlayerNames.has(normalizePlayerName(player.name))) return [];
    if (isPlayerBlockedByFormation(player)) return [];
    // Expande as posições do próprio jogador (Pelé ['ATA','MEI'] → cobre PE, PD, VOL, MC…)
    const canPlayAt = new Set(player.pos);
    // Escalando da pool: só vaga vazia conta. Reposicionando (jogador já em
    // campo/banco, pego pra mover): TODA vaga compatível conta, mesmo ocupada
    // — é isso que permite trocar de lugar com quem já está lá (ex.: Ceni no
    // lugar do Cássio), não só cair numa vaga livre.
    const candidateSlots = repositioningSlot !== null ? pitchSlots : remainingSlots;
    return candidateSlots.filter(slot => {
      if (slot.isBench) return true;
      return canPlayAt.has(slot.realPos);
    });
  };

  const clickPlayer = (player) => {
    if (repositioningSlot !== null) {
      // Cancela reposição — o jogador nunca saiu de `pitch[repositioningSlot]`
      // (ver startReposition), então cancelar é só limpar a seleção.
      setSelectedPlayer(null);
      setRepositioningSlot(null);
      return;
    }
    const slots = eligibleSlotsForPlayer(player);
    if (slots.length === 0) return;
    if (slots.length === 1) pickPlayerForSlot(player, slots[0].key);
    else setSelectedPlayer(player);
  };

  // Move (ou troca) o jogador de `sourceKey` pro slot `targetKey` direto,
  // sem passar pelo estado intermediário selectedPlayer/repositioningSlot —
  // é o núcleo que tanto o clique-clique (clickPitchSlot, repassando
  // repositioningSlot como origem) quanto o arrastar (pointerup calculando
  // origem/destino na hora) usam, pra não duplicar a mesma lógica de troca.
  const movePlayerBetweenSlots = (sourceKey, targetKey) => {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    const player = pitch[sourceKey];
    if (!player) return;
    const targetMeta = pitchSlots.find(s => s.key === targetKey);
    if (!targetMeta) return;
    const playerCanGoToTarget = targetMeta.isBench || player.pos.includes(targetMeta.realPos);
    if (!playerCanGoToTarget) return;
    const occupant = pitch[targetKey];
    const srcMeta = pitchSlots.find(s => s.key === sourceKey);
    // A braçadeira é por slot — se o capitão foi um dos jogadores movidos,
    // ela acompanha ele pro novo slot (null se ele saiu de campo: foi pro
    // banco ou foi deslocado de volta pro grupo por não caber na origem).
    let nextCaptainSlot = captainSlot;
    if (!occupant) {
      setPitch(prev => {
        const next = { ...prev };
        delete next[sourceKey];
        next[targetKey] = { ...player, slotKey: targetKey, isBench: !!targetMeta.isBench };
        return next;
      });
      if (sourceKey === captainSlot) nextCaptainSlot = targetMeta.isBench ? null : targetKey;
    } else {
      const occupantCanGoToSrc = !srcMeta || srcMeta.isBench || occupant.pos.includes(srcMeta.realPos);
      if (occupantCanGoToSrc) {
        setPitch(prev => ({
          ...prev,
          [targetKey]: { ...player, slotKey: targetKey, isBench: !!targetMeta.isBench },
          [sourceKey]: { ...occupant, slotKey: sourceKey, isBench: !!srcMeta?.isBench },
        }));
        if (sourceKey === captainSlot) nextCaptainSlot = targetMeta.isBench ? null : targetKey;
        else if (targetKey === captainSlot) nextCaptainSlot = srcMeta?.isBench ? null : sourceKey;
      } else {
        // Ocupante não joga na posição de origem — antes disso apagava o
        // ocupante do elenco inteiro (bug real: o jogador "sumia"). Agora
        // manda ele pro primeiro banco vazio em vez de perder o jogador;
        // se o banco também estiver cheio, recusa a troca (nenhuma das
        // duas alternativas — perder gente do elenco — é aceitável).
        const emptyBenchSlot = pitchSlots.find(s => s.isBench && s.key !== sourceKey && !pitch[s.key]);
        if (!emptyBenchSlot) return;
        setPitch(prev => {
          const next = { ...prev };
          delete next[sourceKey];
          next[emptyBenchSlot.key] = { ...occupant, slotKey: emptyBenchSlot.key, isBench: true };
          next[targetKey] = { ...player, slotKey: targetKey, isBench: !!targetMeta.isBench };
          return next;
        });
        if (sourceKey === captainSlot) nextCaptainSlot = targetMeta.isBench ? null : targetKey;
        else if (targetKey === captainSlot) nextCaptainSlot = null; // ocupante virou reserva, a braçadeira não o acompanha pro banco
      }
    }
    if (nextCaptainSlot !== captainSlot) setCaptainSlot(nextCaptainSlot);
  };

  const clickPitchSlot = (slotKey) => {
    if (suppressNextClickRef.current) { suppressNextClickRef.current = false; return; }
    if (repositioningSlot !== null) {
      movePlayerBetweenSlots(repositioningSlot, slotKey);
      setSelectedPlayer(null);
      setRepositioningSlot(null);
      return;
    }
    if (selectedPlayer) {
      if (!eligibleSlotsForPlayer(selectedPlayer).some(s => s.key === slotKey)) return;
      pickPlayerForSlot(selectedPlayer, slotKey);
    }
  };

  const startReposition = (slotKey) => {
    if (suppressNextClickRef.current) { suppressNextClickRef.current = false; return; }
    const player = pitch[slotKey];
    if (!player) return;
    // NÃO tira o jogador de `pitch` aqui — ele continua visível/no elenco o
    // tempo todo. A troca de verdade só acontece no segundo clique, via
    // movePlayerBetweenSlots (mesma lógica do arrastar). Antes este código
    // removia o jogador já nesse primeiro clique "pra liberar o slot"; se o
    // segundo clique nunca vinha (usuário navegava pra outro lugar, ou o
    // fluxo era interrompido), o jogador ficava preso fora do `pitch` e
    // "sumia" — inclusive some vezes sendo salvo assim no elenco.
    setSelectedPlayer(player);
    setRepositioningSlot(slotKey);
  };

  // Início do arrastar — só em slot ocupado (bench ou titular). Diferente do
  // clique (startReposition), NÃO tira o jogador do `pitch` aqui: ele só sai
  // de fato no pointerup, se realmente soltar em cima de outro slot válido —
  // arrastar e soltar de volta no mesmo lugar (ou cancelar) não deve mexer
  // em nada.
  const handleSlotPointerDown = (slotKey) => (e) => {
    if (!pitch[slotKey]) return;
    if (repositioningSlot !== null) return; // já no meio do fluxo de clique-clique
    dragSourceKeyRef.current = slotKey;
    dragStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
  };

  // Ouvintes globais (não presos a Pitch/BenchDisplay) porque o destino de um
  // arrastar pode estar no OUTRO componente (campo → banco ou banco →
  // campo) — hit-test por `data-slot-key` via elementFromPoint funciona
  // através da fronteira dos dois containers, coisa que setPointerCapture
  // sozinho não daria.
  useEffect(() => {
    const onMove = (e) => {
      if (!dragSourceKeyRef.current) return;
      const st = dragStartRef.current;
      if (!st.moved && (Math.abs(e.clientX - st.x) > 6 || Math.abs(e.clientY - st.y) > 6)) st.moved = true;
      if (!st.moved) return;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot-key]');
      const key = el?.getAttribute('data-slot-key') || null;
      setDragOverKey(prev => (prev === key ? prev : key));
    };
    const onUp = () => {
      const source = dragSourceKeyRef.current;
      const target = dragStartRef.current.moved ? dragOverKey : null;
      // O `click` nativo que o navegador dispara logo depois do pointerup
      // não pode reabrir startReposition/clickPitchSlot em cima do slot que
      // acabou de ser tocado — ver o comentário de suppressNextClickRef.
      if (dragStartRef.current.moved) suppressNextClickRef.current = true;
      dragSourceKeyRef.current = null;
      dragStartRef.current = { x: 0, y: 0, moved: false };
      setDragOverKey(null);
      if (source && target && target !== source) movePlayerBetweenSlots(source, target);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragOverKey, pitch, pitchSlots, captainSlot]);

  const pauseSim = () => {
    if (clockRef.current) clearTimeout(clockRef.current);
    clockRef.current = null;
    isPausedRef.current = true;
    setIsPaused(true);
    setShowSubPanel(true);
  };

  const resumeSim = () => {
    isPausedRef.current = false;
    setIsPaused(false);
    setShowSubPanel(false);
    setSubSelectStarter(null);
    setForcedSubReason(null);
    if (tickFnRef.current) {
      const MS = { 1: 250, 1.5: 125, 2: 55 };
      clockRef.current = setTimeout(tickFnRef.current, MS[speedRef.current] ?? 250);
    }
  };

  // Atalhos de teclado (só faz sentido no desktop, mas não atrapalha o
  // celular) — espaço pausa/retoma a partida ao vivo, setas mudam a
  // velocidade. Ignora quando o foco está num campo de texto (nome do time,
  // chat, etc.), senão espaço/setas quebrariam a digitação normal.
  useEffect(() => {
    const handler = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (phase !== 'playing') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (isSimulating && !isPaused) pauseSim();
        else if (isPaused) resumeSim();
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowRight') {
        e.preventDefault();
        setSimSpeed(s => (s === 1 ? 1.5 : s === 1.5 ? 2 : 2));
      } else if (e.code === 'ArrowDown' || e.code === 'ArrowLeft') {
        e.preventDefault();
        setSimSpeed(s => (s === 2 ? 1.5 : s === 1.5 ? 1 : 1));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [phase, isSimulating, isPaused]);

  const applyLiveSub = (starterKey, benchPlayer) => {
    const starter = liveLineupRef.current?.[starterKey];
    if (!starter || !benchPlayer) return;
    // Quem já saiu do jogo nesta partida não pode voltar (igual na vida real).
    if (subbedOutNames.includes(benchPlayer.name)) return;
    // Regra atual: 5 trocas em até 3 paradas (o intervalo não conta).
    if (!canMakeManualSub(manualSubsRef.current, clockMinute)) return;
    const starterMeta = pitchSlots.find(s => s.key === starterKey);
    if (starterMeta && !benchPlayer.pos.includes(starterMeta.realPos) && !starterMeta.isBench) return;
    setLiveLineup(prev => {
      const next = { ...prev };
      const benchKey = Object.keys(next).find(k => next[k].name === benchPlayer.name);
      next[starterKey] = { ...benchPlayer, slotKey: starterKey, isBench: false };
      if (benchKey) next[benchKey] = { ...starter, slotKey: benchKey, isBench: true };
      liveLineupRef.current = next;
      return next;
    });
    // Persiste no elenco da temporada — sem isso, a troca desaparecia assim
    // que a próxima rodada reconstruía o time do zero a partir do `pitch`.
    setPitch(prev => {
      const next = { ...prev };
      const benchKey = Object.keys(next).find(k => next[k].name === benchPlayer.name);
      next[starterKey] = { ...benchPlayer, slotKey: starterKey, isBench: false };
      if (benchKey) next[benchKey] = { ...starter, slotKey: benchKey, isBench: true };
      return next;
    });
    // Também sincroniza o `leagueTeams` — é ELE (não o `pitch`) que a
    // simulação usa (getStarters/teamsForRound) pra decidir quem joga na
    // PRÓXIMA rodada. Sem isso, a troca aparecia certa na tela (liveLineup
    // vem do pitch) mas a simulação seguinte continuava sorteando gols pro
    // titular antigo, porque leagueTeams só é reconstruído em startSeason/
    // newSeason, nunca durante a temporada.
    setLeagueTeams(prev => prev.map(t => {
      if (t.id !== myTeamId) return t;
      const nextPlayers = t.players.map(pl => {
        if (pl.name === starter.name) return { ...pl, isBench: true };
        if (pl.name === benchPlayer.name) return { ...pl, isBench: false };
        return pl;
      });
      return { ...t, players: nextPlayers, ovr: teamStrength(Object.fromEntries(nextPlayers.map((p, i) => [i, p]))) };
    }));
    setSubbedOutNames(prev => [...prev, starter.name]);
    manualSubsRef.current = [...manualSubsRef.current, { minute: clockMinute, playerOut: starter.name, playerIn: benchPlayer.name, inPos: starterMeta?.isBench ? benchPlayer.pos?.[0] : (starterMeta?.realPos || benchPlayer.pos?.[0]) }];
    setManualSubs(manualSubsRef.current);
    setSubSelectStarter(null);
    // Mostra a troca no feed da partida, igual gol/cartão/lesão — empurra no
    // MESMO array que o tick() usa (shownEventsRef), senão o próximo tick
    // sobrescrevia liveEvents com a lista antiga e a troca sumia do feed.
    shownEventsRef.current.push({
      type: 'substitution',
      minute: clockMinute,
      reason: forcedSubReason && forcedSubReason === starter.name ? 'injury' : undefined,
      teamId: myTeamId,
      teamLabel: myTeamName || 'Meu Time',
      playerOut: starter.name,
      playerIn: benchPlayer.name,
      homeScore: liveScore.home,
      awayScore: liveScore.away,
    });
    setLiveEvents([...shownEventsRef.current]);
  };
  useEffect(() => { applyLiveSubRef.current = applyLiveSub; });

  // Reposicionar TÁTICA (não substituição) durante a partida: arrasta um
  // titular já em campo pra outra vaga também titular — ex.: perdendo de
  // 1x0, tira o ME e coloca na vaga de PE, tira o MD e coloca na de PD,
  // avançando o time sem gastar nenhuma troca com o banco. Vale trocar
  // mesmo fora de posição (improvisar um ponta, como no jogo de verdade): o
  // campo marca quem está improvisado com a bolinha vermelha. Banco continua
  // exclusivo da substituição normal (applyLiveSub).
  const moveLiveLineupSlot = (sourceKey, targetKey) => {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    const lineup = liveLineupRef.current || {};
    const player = lineup[sourceKey];
    const occupant = lineup[targetKey];
    if (!player || !occupant || player.isBench || occupant.isBench) return;
    const targetMeta = pitchSlots.find(s => s.key === targetKey);
    const srcMeta = pitchSlots.find(s => s.key === sourceKey);
    if (!targetMeta || !srcMeta) return;
    const nextStarter = { ...occupant, slotKey: sourceKey };
    const nextTarget = { ...player, slotKey: targetKey };
    const next = { ...lineup, [sourceKey]: nextStarter, [targetKey]: nextTarget };
    liveLineupRef.current = next;
    setLiveLineup(next);
    // Persiste no `pitch` igual applyLiveSub — sem isso a mudança some assim
    // que a próxima rodada reconstrói o campo a partir dele.
    setPitch(prev => ({ ...prev, [sourceKey]: nextStarter, [targetKey]: nextTarget }));
  };

  // Troca de esquema na pausa (aba Ajuste tático): monta as vagas do esquema
  // novo e distribui os MESMOS titulares — primeiro quem joga naquela posição
  // (quem tem menos opções escolhe antes), depois o resto pela vaga mais
  // perto de onde estava. Quem sobrar numa posição que não é a dele fica
  // improvisado (bolinha vermelha). Banco e capitão (o jogador) se mantêm.
  const changeLiveFormation = (newKey) => {
    if (!FORMATIONS[newKey] || newKey === formationKey) return;
    const lineup = liveLineupRef.current || {};
    const oldMeta = Object.fromEntries(pitchSlots.map(sl => [sl.key, sl]));
    const starters = Object.entries(lineup)
      .filter(([k, pl]) => pl && !pl.isBench && oldMeta[k] && !oldMeta[k].isBench)
      .map(([k, pl]) => ({ pl, from: oldMeta[k] }));
    const newSlots = buildPitchSlots(newKey);
    const assigned = {};
    const free = new Set(newSlots.map(sl => sl.key));
    const left = [...starters].sort((a, b) => (a.pl.pos?.length || 0) - (b.pl.pos?.length || 0));
    const dist = (a, b) => Math.hypot((a.x ?? 50) - (b.x ?? 50), (a.y ?? 50) - (b.y ?? 50));
    // 1ª passada: posição natural (a mais perto, se houver mais de uma vaga).
    for (let i = 0; i < left.length; i++) {
      const st = left[i];
      const opts = newSlots.filter(sl => free.has(sl.key) && st.pl.pos?.includes(sl.realPos));
      if (!opts.length) continue;
      const best = opts.reduce((a, b) => (dist(b, st.from) < dist(a, st.from) ? b : a));
      assigned[best.key] = st.pl; free.delete(best.key); left.splice(i, 1); i--;
    }
    // 2ª passada: improvisados, pela vaga livre mais próxima.
    for (const st of left) {
      const opts = newSlots.filter(sl => free.has(sl.key));
      if (!opts.length) break;
      const best = opts.reduce((a, b) => (dist(b, st.from) < dist(a, st.from) ? b : a));
      assigned[best.key] = st.pl; free.delete(best.key);
    }
    const benchSlots = pitchSlots.filter(sl => sl.isBench);
    const next = {};
    for (const [k, pl] of Object.entries(lineup)) if (pl?.isBench || oldMeta[k]?.isBench) next[k] = pl;
    for (const [k, pl] of Object.entries(assigned)) next[k] = { ...pl, slotKey: k };
    const capName = captainSlot ? lineup[captainSlot]?.name : null;
    const newCapKey = capName ? Object.keys(assigned).find(k => assigned[k].name === capName) : null;
    liveLineupRef.current = next;
    setLiveLineup(next);
    setPitchSlots([...newSlots, ...benchSlots]);
    setFormationKey(newKey);
    setCustomFormation(null);
    if (newCapKey) setCaptainSlot(newCapKey);
    // `pitch` guarda também quem não está na partida (ex.: expulso fica fora
    // de liveLineup): reconstrói só a parte titular, mantém o banco.
    setPitch(prev => {
      const out = {};
      for (const [k, pl] of Object.entries(prev)) if (pl?.isBench || oldMeta[k]?.isBench) out[k] = pl;
      for (const [k, pl] of Object.entries(assigned)) out[k] = { ...pl, slotKey: k };
      return out;
    });
  };
  const liveTactics = { formationKey, onChangeFormation: changeLiveFormation };

  // Arrastar-e-soltar dentro da partida ao vivo — mesmo padrão do arrastar
  // de fora de campo (handleSlotPointerDown/dragOverKey, ver mais acima),
  // só que lendo/escrevendo em `liveLineup` em vez de `pitch` e restrito a
  // vagas titulares (banco usa o fluxo de substituição já existente).
  const liveDragSourceKeyRef = useRef(null);
  const liveDragStartRef = useRef({ x: 0, y: 0, moved: false });
  const [liveDragOverKey, setLiveDragOverKey] = useState(null);
  const handleLiveSlotPointerDown = (slotKey) => (e) => {
    const p = liveLineupRef.current?.[slotKey];
    if (!p || p.isBench) return;
    liveDragSourceKeyRef.current = slotKey;
    liveDragStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  useEffect(() => {
    const onMove = (e) => {
      if (!liveDragSourceKeyRef.current) return;
      const st = liveDragStartRef.current;
      if (!st.moved && (Math.abs(e.clientX - st.x) > 6 || Math.abs(e.clientY - st.y) > 6)) st.moved = true;
      if (!st.moved) return;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot-key]');
      const key = el?.getAttribute('data-slot-key') || null;
      setLiveDragOverKey(prev => (prev === key ? prev : key));
    };
    const onUp = () => {
      const source = liveDragSourceKeyRef.current;
      const target = liveDragStartRef.current.moved ? liveDragOverKey : null;
      liveDragSourceKeyRef.current = null;
      liveDragStartRef.current = { x: 0, y: 0, moved: false };
      setLiveDragOverKey(null);
      if (source && target && target !== source) moveLiveLineupSlot(source, target);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveDragOverKey, liveLineup, pitchSlots]);

  // Substituição escolhida pelo próprio jogo (modo automático): o melhor
  // reserva compatível com a vaga de quem saiu. Devolve true se conseguiu —
  // se o banco não tiver ninguém que jogue ali, o time segue com um a menos,
  // igual à troca manual quando tudo está bloqueado.
  const autoSubForSlot = (slotKey) => {
    const lineup = liveLineupRef.current || {};
    const slotMeta = pitchSlots.find(s => s.key === slotKey);
    const candidates = Object.values(lineup)
      .filter(p => p?.isBench && !subbedOutNames.includes(p.name))
      .filter(p => !slotMeta || slotMeta.isBench || (p.pos || []).includes(slotMeta.realPos))
      .sort((a, b) => (b.ovr || 0) - (a.ovr || 0));
    if (candidates.length === 0) return false;
    applyLiveSubRef.current?.(slotKey, candidates[0]);
    return true;
  };

  const pickPlayerForSlot = (player, slotKey) => {
    const isBench = pitchSlots.find(s => s.key === slotKey)?.isBench || false;
    const placedPlayer = { ...player, teamLabel: rolledTeam.label, teamId: rolledTeam.id, club: rolledTeam.club, year: rolledTeam.year, nat: player.nat || 'BRA', isBench, slotKey };
    setLog(prev => [...prev, { teamLabel: rolledTeam.label, playerName: player.name, slot: slotKey }]);
    setSelectedPlayer(null);

    if (isSerieAtual) {
      // Sem sorteio: o pool é sempre o MESMO elenco inteiro (rolledTeam
      // nunca troca) — só as vagas de campo (titulares) precisam de escolha
      // manual. Vaga de banco não tem posição própria pra decidir, então
      // assim que o último titular entra, quem sobrou do elenco cai
      // sozinho nas vagas de banco (que já têm o tamanho certo — ver
      // finishFormationChoice) e a escalação segue pra revisão/capitão.
      const starterSlotsStillEmpty = pitchSlots.filter(s => !s.isBench && s.key !== slotKey && !filledSlots.includes(s.key));
      setPitch(prev => {
        const withNewPlayer = { ...prev, [slotKey]: placedPlayer };
        if (starterSlotsStillEmpty.length > 0) return withNewPlayer;
        const placedNames = new Set(Object.values(withNewPlayer).map(p => normalizePlayerName(p.name)));
        const leftover = rolledTeam.players.filter(p => !placedNames.has(normalizePlayerName(p.name)));
        const emptyBenchSlots = pitchSlots.filter(s => s.isBench && !withNewPlayer[s.key]);
        const next = { ...withNewPlayer };
        leftover.forEach((p, i) => {
          const slot = emptyBenchSlots[i];
          if (!slot) return; // não deveria faltar vaga — banco já reserva uma por sobra do elenco
          next[slot.key] = { ...p, teamLabel: rolledTeam.label, teamId: rolledTeam.id, club: rolledTeam.club, year: rolledTeam.year, nat: p.nat || 'BRA', isBench: true, slotKey: slot.key };
        });
        return next;
      });
      if (starterSlotsStillEmpty.length === 0) {
        setPhase('squad');
        setRolledTeam(null);
      }
      return;
    }

    setPitch(prev => ({ ...prev, [slotKey]: placedPlayer }));
    setUsedTeamIds(prev => [...prev, rolledTeam.id]);
    const stillRemaining = pitchSlots.filter(s => s.key !== slotKey && !filledSlots.includes(s.key));
    if (stillRemaining.length === 0) {
      setPhase('squad');
      setRolledTeam(null);
    } else {
      const candidates = draftCandidates([...usedTeamIds, rolledTeam.id]);
      if (candidates.length === 0) { setPhase('squad'); }
      else rollWithAnimation(shuffle2(candidates)[0], candidates);
    }
  };

  // Time sorteado em que NENHUM jogador cabe nas vagas que sobraram (ex.: só
  // falta a vaga de PE, o banco já está cheio e o time não tem ponta esquerda).
  // Sem os 3 pulos na mão isso deixava a tela inteira sem uma única ação
  // possível — jogador nenhum clicável, "pular" desabilitado — e o único jeito
  // de sair era limpar o navegador. Nesse caso o pulo passa a ser de graça.
  const rolledTeamHasNoFit = useMemo(() => {
    if (!rolledTeam || isRolling || repositioningSlot !== null) return false;
    return rolledTeam.players.every(p => eligibleSlotsForPlayer(p).length === 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolledTeam, isRolling, repositioningSlot, remainingSlots, pickedPlayerNames, formationPosSet]);

  // Modo Streamer: enquetes prontas pro chat votar. O streamer aplica o
  // vencedor na mão (a enquete não mexe no jogo). Calculado só com o modo
  // ligado — é barato, mas não precisa rodar pra quem não faz live.
  const streamerPresets = !streamerPrefs.enabled ? [] : (() => {
    const fmtPos = (p) => `${(p.pos || []).join('/')} · ${p.ovr}`;
    const draftOpts = (() => {
      if (phase !== 'draft' || !rolledTeam || isRolling) return null;
      const fits = rolledTeam.players.filter(p => eligibleSlotsForPlayer(p).length > 0);
      const starters = fits.filter(p => eligibleSlotsForPlayer(p).some(s => !s.isBench));
      // Todos os que cabem viram escolha; os 3 melhores titulares vêm
      // marcados. O id leva o time pra seleção salva não valer no próximo.
      const pool = (starters.length >= 2 ? starters : fits).slice().sort((a, b) => b.ovr - a.ovr).slice(0, 3);
      const choices = fits.slice().sort((a, b) => b.ovr - a.ovr).map(p => ({ id: `${rolledTeam.id}:${p.name}`, label: p.name, sub: fmtPos(p) }));
      return { options: pool.map(p => ({ label: p.name, sub: fmtPos(p) })), choices, defaultPicked: pool.map(p => `${rolledTeam.id}:${p.name}`) };
    })();
    const starters = pitchSlots.filter(s => !s.isBench && pitch[s.key]).map(s => pitch[s.key]);
    const captainSorted = starters.slice().sort((a, b) => b.ovr - a.ovr);
    const captainOpts = starters.length >= 2 ? captainSorted.slice(0, 4).map(p => ({ label: p.name, sub: fmtPos(p) })) : null;
    const captainChoices = starters.length >= 2 ? captainSorted.map(p => ({ id: p.name, label: p.name, sub: fmtPos(p) })) : null;
    // Formação: o streamer marca quais entram (2 a 6) entre todas as do
    // jogo; a que ele está usando já vem marcada, mais as mais comuns.
    const formationChoices = Object.keys(FORMATIONS).map(k => ({ id: k, label: FORMATIONS[k].label }));
    const formationDefault = [...new Set([formationKey, '4-3-3-ofensivo', '4-4-2-linha', '4-2-3-1-classico', '3-5-2-equilibrio'])]
      .filter(k => k && FORMATIONS[k]).slice(0, 4);
    const formationOpts = formationDefault.map(k => ({ label: FORMATIONS[k].label }));
    return [
      { kind: 'draft', label: 'Qual jogador do draft?', question: `Quem eu pego do ${parseTeamLabel(rolledTeam?.label || '').baseName || 'time sorteado'}?`, options: draftOpts?.options || null, choices: draftOpts?.choices, defaultPicked: draftOpts?.defaultPicked, hint: 'Durante o draft, com um time sorteado' },
      { kind: 'formation', label: 'Qual formação?', question: 'Qual formação eu uso?', options: formationOpts, choices: formationChoices, defaultPicked: formationDefault },
      { kind: 'captain', label: 'Quem é o capitão?', question: 'Quem vai ser o capitão?', options: captainOpts, choices: captainChoices, defaultPicked: captainOpts?.map(o => o.label), hint: 'Depois de escalar os titulares' },
    ];
  })();

  const skipTeam = () => {
    if (!rolledTeam) return;
    if (skipsLeft <= 0 && !rolledTeamHasNoFit) return;
    // Pulo forçado (nada cabe) não consome a cota — a pessoa não escolheu isso.
    if (skipsLeft > 0) setSkipsLeft(s => s - 1);
    setUsedTeamIds(prev => [...prev, rolledTeam.id]);
    setLog(prev => [...prev, { teamLabel: rolledTeam.label, skipped: true }]);
    setSelectedPlayer(null);
    const candidates = draftCandidates([...usedTeamIds, rolledTeam.id]);
    if (candidates.length === 0) setPhase('squad');
    else rollWithAnimation(shuffle2(candidates)[0], candidates);
  };

  // Adversários da temporada: sorteio do acervo inteiro (o branch do torneio
  // só existe pra saves antigos do criador de torneio).
  // escolhidos; fora dele, sorteio do acervo inteiro (como sempre foi).
  const buildSeasonOpponents = (neededAI) => {
    let source;
    if (livreTournament && livreTeamIds?.length) {
      source = shuffle2(TEAMS.filter(t => livreTeamIds.includes(t.id)));
    } else {
      let pool = [];
      while (pool.length < neededAI) pool = [...pool, ...shuffle2([...TEAMS])];
      source = pool.slice(0, neededAI);
    }
    return source.map((t, idx) => {
      const playersWithMeta = applyDifficultyToPlayers(aiSquadPlayers(t), difficulty);
      return {
        id: `${t.id}_${idx}`, label: t.label, club: t.club, clubLogo: CLUB_LOGOS[t.club] || null,
        ovr: teamStrength(Object.fromEntries(playersWithMeta.map((p, i) => [i, p]))), players: playersWithMeta,
      };
    });
  };
  // Calendário da liga: turno único no torneio que pedir, ida e volta no resto.
  const buildLeagueFixtures = (ids) => (livreTournament?.format === 'liga1'
    ? generateRoundRobin(shuffle2(ids))
    : generateDoubleRoundRobin(shuffle2(ids)));

  const startSeason = () => {
    // Carreira nova (draft do zero): dinastia e janela começam do zero.
    setDynastyLog([]);
    setIsMidWindow(false);
    setMidWindowUsedYear(null);
    // Carreira nova do zero: o calendário volta a começar no ano real de
    // hoje, mesmo que a carreira anterior (via "Nova Temporada") já tivesse
    // avançado vários anos.
    setSeasonYear(new Date().getFullYear());
    // Aplica +2 OVR ao capitão antes de calcular o time
    const pitchWithCaptain = captainSlot && pitch[captainSlot]
      ? { ...pitch, [captainSlot]: { ...pitch[captainSlot], ovr: pitch[captainSlot].ovr + 2, isCaptain: true } }
      : pitch;
    const userOvr = teamStrength(pitchWithCaptain);
    const userPlayers = partitionStartersFirst(Object.values(pitchWithCaptain));

    const neededAI = (gameMode === 'brasileirao' || gameMode === 'serieab') ? 19 : 31;
    // club/year/nat de cada jogador são usados no hino, no áudio de gol e no elenco.
    const opps = buildSeasonOpponents(neededAI);

    const myTeamObj = { id: MY_TEAM_ID, label: myTeamName || 'Meu Time', badge: myTeamBadge, color: myTeamColor, logo: myTeamLogo, clubLogo: myTeamLogo || null, club: clubFromLogo(myTeamLogo), ovr: userOvr, players: userPlayers };
    const allTeams = [myTeamObj, ...opps];

    setLeagueTeams(allTeams);
    setClockMinute(0);
    setIsSimulating(false);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setRoundResults(null);
    setActiveUserMatch(null);
    setMatchHistory([]);
    setRoundHistory({});
    setCalendarCursor(null);
    calendarCursorRef.current = null;
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm({});
    setSeasonAwards([]);
    setEliminationRoundName(null);
    setBracketAdvance(null);
    resultsAfterBracketRef.current = false;
    // Mesmo vazamento do multiplayer (ver o efeito de `roomSnap.phase ===
    // 'simulation'`): sair no meio de um Desafio do Dia sem terminar (o
    // "voltar ao menu" de propósito não apaga o save) e começar uma
    // temporada normal em seguida prendia essa flag em `true` — a temporada
    // inteira caía no branch de Desafio do Dia dentro de `applySeasonAwards`
    // e nunca submetia o resultado de verdade pro ranking.
    setIsDailyChallenge(false);
    setDailyOpponent(null);
    setIsSerieAtual(false);
    setSerieAtualTeamId(null);
    setActiveMission(null);
    setShowLineupEditor(false);
    setShowFormationSwap(false);

    if (gameMode === 'brasileirao' || gameMode === 'serieab') {
      // Embaralha só a ordem passada pro gerador de tabela: o método do
      // círculo mantém o índice 0 fixo, então a POSIÇÃO no array determina em
      // que rodada cada dupla se enfrenta. Com o time do usuário sempre no
      // índice 0, o padrão de adversários saía idêntico toda temporada.
      const rounds = buildLeagueFixtures(allTeams.map(t => t.id));
      const table = allTeams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 }));
      setFixtures(rounds);
      setLeagueTable(table);
      setCurrentRound(0);
      setCupRounds([]);
      setCupRoundIdx(0);
      setCupLeg(1);
      setUserInCup(true);
      setCupWinnerId(null);
      if (gameMode === 'serieab') {
        // Começo de carreira sempre entra pela Série A — só a partir da
        // segunda temporada (via "Nova Temporada", depois de um rebaixamento)
        // é que da pra estar na B. idxOffset=19: os 19 adversários da divisão
        // do jogador já usaram os índices 0-18 no sorteio acima, então a
        // divisão espelho começa do 19 — sem isso os dois sorteios podiam
        // gerar o mesmo id de time em divisões diferentes.
        setMyDivision('A');
        setOtherDivision(buildMirrorDivision(difficulty, 19));
        setDivisionMove(null);
        setPromotionTie(null);
      }
    } else {
      // Copa do Brasil
      const firstMatches = generateCupFirstRound(allTeams.map(t => t.id));
      const firstRound = { name: CUP_ROUND_NAMES[0], matches: firstMatches, leg1Results: [], results: [] };
      setCupRounds([firstRound]);
      setCupRoundIdx(0);
      setCupLeg(1);
      setUserInCup(true);
      setCupWinnerId(null);
      setFixtures([firstMatches]);
      setCurrentRound(0);
      setLeagueTable([]);
    }
    setPhase('playing');
  };

  const startRound = useCallback(() => {
    if (isSimulating) return;
    const round = fixtures[currentRound];
    const um = round.find(m => m.homeId === myTeamId || m.awayId === myTeamId);
    const unavailableNames = unavailableNamesFrom(suspensionsRef.current, injuriesRef.current);
    const roundTeams = teamsForRound(leagueTeams, unavailableNames, teamForm);

    if (!um) {
      // Copa: user already eliminated — fast-simulate this AI-only round
      if (gameMode !== 'copa' || userInCupRef.current) return;
      const occurrences = [];
      const allGoals = [];
      const cleanSheetEntries = [];
      let ratingsAcc = seasonRatings;
      const allResults = round.map(m => {
        const h = roundTeams.find(t => t.id === m.homeId);
        const a = roundTeams.find(t => t.id === m.awayId);
        if (!h || !a) return { homeId: m.homeId, awayId: m.awayId, homeGoals: 0, awayGoals: 0 };
        const sim = simAiMatch(h, a, matchPrng(roomSnap?.seed, currentRound, m.homeId, m.awayId));
        occurrences.push(...(sim.discipline || []));
        allGoals.push(...(sim.goals || []));
        cleanSheetEntries.push(
          { teamId: h.id, teamLabel: h.label, gkName: sim.homeGkName, conceded: sim.awayGoals },
          { teamId: a.id, teamLabel: a.label, gkName: sim.awayGkName, conceded: sim.homeGoals },
        );
        ratingsAcc = applySeasonRatings(ratingsAcc, sim.ratings);
        return { homeId: m.homeId, awayId: m.awayId, homeGoals: sim.homeGoals, awayGoals: sim.awayGoals };
      });
      setRoundResults(allResults);
      // Pênaltis dos confrontos só de IA. Sem gravar isso, `cupMatchOutcome`
      // não conseguia dizer quem passou num agregado empatado (ele lê
      // `penaltyResults` da fase), e o chaveamento deixava o confronto sem
      // classificado: bloco sem dourado e a linha até a fase seguinte apagada,
      // mesmo com o time já classificado de fato. Só era gravado quando o
      // próprio usuário jogava a fase.
      setCupRounds(prev => prev.map((r, i) => {
        if (i !== cupRoundIdx) return r;
        const isFinalRound = (r.matches?.length || 0) === 1;
        if (cupLegRef.current !== 2 && !isFinalRound) return { ...r, results: allResults };
        const leg1Res = isFinalRound ? [] : (r.leg1Results || []);
        const penaltyResults = [];
        (r.matches || []).forEach((match, i2) => {
          const l2 = allResults[i2] || { homeGoals: 0, awayGoals: 0 };
          const l1 = leg1Res[i2] || { homeGoals: 0, awayGoals: 0 };
          const aggA = isFinalRound ? l2.homeGoals : l1.homeGoals + l2.awayGoals;
          const aggB = isFinalRound ? l2.awayGoals : l1.awayGoals + l2.homeGoals;
          if (aggA !== aggB) return;
          // Mesma chave de seed usada pelo goNextRound, pra o vencedor mostrado
          // no chaveamento ser exatamente o que avança.
          const penRand = matchPrng(roomSnap?.seed, `${cupRoundIdx}-${cupLegRef.current}-pen`, match.homeId, match.awayId);
          penaltyResults.push({ matchIdx: i2, ...simulatePenalties(match.homeId, match.awayId, leagueTeams, penRand) });
        });
        return { ...r, results: allResults, ...(penaltyResults.length > 0 ? { penaltyResults } : {}) };
      }));
      setTeamForm(prev => updateFormFromResults(prev, allResults));
      setScorers(prev => applyGoalsToScorers(prev, allGoals));
      setAssisters(prev => applyGoalsToAssisters(prev, allGoals));
      setCleanSheets(prev => applyCleanSheets(prev, cleanSheetEntries));
      setSeasonRatings(ratingsAcc);
      const { cards, suspensions: susp, injuries: inj } = applyRoundDiscipline(cardCounts, suspensions, injuries, occurrences);
      setCardCounts(cards); setSuspensions(susp); setInjuries(inj);
      setRedCards(prev => {
        const next = { ...prev };
        occurrences.forEach(o => { if (o.type === 'red') { const k = playerKey(o.teamId, o.player); next[k] = (next[k] || 0) + 1; } });
        return next;
      });
      return;
    }

    const homeTeam = roundTeams.find(t => t.id === um.homeId);
    const awayTeam = roundTeams.find(t => t.id === um.awayId);
    const homeXI = getStarters(homeTeam);
    const awayXI = getStarters(awayTeam);
    const matchRand = matchPrng(roomSnap?.seed, currentRound, um.homeId, um.awayId);
    const sim = simAiMatch(homeTeam, awayTeam, matchRand);
    const events = buildLiveMatchEvents(sim, homeTeam, homeXI, awayTeam, awayXI);

    setActiveUserMatch(um);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setClockMinute(0);
    setRoundResults(null);
    setLastMatchRatings(null);
    setIsSimulating(true);
    setIsPaused(false);
    isPausedRef.current = false;
    setShowSubPanel(false);
    setSubSelectStarter(null);
    setForcedSubReason(null);
    setPenaltyPhase(null);
    setSubbedOutNames([]);
    manualSubsRef.current = [];
    setManualSubs([]);
    // Init live lineup from current pitch — mas se algum titular do usuário
    // está suspenso/lesionado nesta rodada (mesma troca que o motor de
    // simulação já aplicou via getEligibleRoster/teamsForRound pro homeTeam/
    // awayTeam acima), espelha essa troca aqui também. Sem isso o painel de
    // troca e a cobrança de pênalti mostravam o titular "castigado" como se
    // estivesse em campo, mesmo ele nunca tendo entrado na simulação real.
    // Não persiste em `pitch`/`leagueTeams` — é só pra essa partida, igual
    // a troca automática nas outras rodadas (efêmera, recalculada do zero).
    let initLL = { ...pitch };
    const myLeagueTeam = leagueTeams.find(t => t.id === myTeamId);
    if (myLeagueTeam) {
      const { changes: myChanges } = getEligibleRoster(myLeagueTeam, unavailableNames);
      if (myChanges.length > 0) {
        const next = { ...initLL };
        myChanges.forEach(({ out, in: inName }) => {
          if (!inName) return;
          const outKey = Object.keys(next).find(k => next[k]?.name === out && !next[k]?.isBench);
          const inKey = Object.keys(next).find(k => next[k]?.name === inName);
          if (!outKey || !inKey) return;
          const outPlayer = next[outKey];
          const inPlayer = next[inKey];
          next[outKey] = { ...inPlayer, slotKey: outKey, isBench: false };
          next[inKey] = { ...outPlayer, slotKey: inKey, isBench: true };
        });
        initLL = next;
      }
    }
    setLiveLineup(initLL);
    liveLineupRef.current = initLL;

    const SPEED_MS = { 1: 250, 1.5: 125, 2: 55 };

    let minute = 0;
    let evIdx = 0;
    let hs = 0;
    let as_ = 0;
    shownEventsRef.current = [];

    const tick = () => {
      minute++;
      let lastGoalThisTick = null;
      let injuredMyPlayerEvent = null;

      while (evIdx < events.length && events[evIdx].minute <= minute) {
        // Lance de quem eu já tirei passa pra quem entrou no lugar dele.
        const ev = remapEventForSubs(events[evIdx], manualSubsRef.current, myTeamId);
        evIdx++;
        if (ev.type !== 'goal') {
          // Cartão/lesão: entra no feed mas não mexe no placar nem toca áudio de gol.
          shownEventsRef.current.push({ ...ev, homeScore: hs, awayScore: as_ });
          if ((ev.type === 'yellow' || ev.type === 'red') && ev.teamId === myTeamId) hapticPulse(HAPTIC.card);
          if (ev.type === 'penalty_miss') hapticPulse(HAPTIC.penaltyMiss);
          if (ev.type === 'injury') {
            if (ev.teamId === myTeamId) {
              // Lesão do meu jogador: para o jogo aqui — o resto dos eventos
              // deste minuto (se houver) só é processado depois que o usuário
              // escolher o substituto e retomar.
              injuredMyPlayerEvent = ev;
              break;
            }
            // Lesão do adversário: a troca dele já vem no próprio timeline
            // (evento 'substitution' gerado pelo motor, motivo 'injury').
          }
          continue;
        }
        if (ev.teamId === um.homeId) hs++;
        else as_++;
        shownEventsRef.current.push({ ...ev, homeScore: hs, awayScore: as_ });
        hapticPulse(ev.teamId === myTeamId ? HAPTIC.goal : HAPTIC.concede);
        // Record scorer (gols contra nao contam pro artilheiro). Chave por
        // time+nome — nomes reais se repetem em elencos de times/anos
        // diferentes (ex.: "Edmundo"), e uma chave só por nome fundia os
        // gols de dois jogadores distintos caso ambos caíssem na mesma liga.
        if (!ev.isOwnGoal) {
          const scorerKey = playerKey(ev.teamId, ev.scorer);
          setScorers(prev => ({
            ...prev,
            [scorerKey]: { goals: (prev[scorerKey]?.goals || 0) + 1, teamLabel: ev.teamLabel }
          }));
        }
        if (ev.assist) {
          const assistKey = playerKey(ev.teamId, ev.assist);
          setAssisters(prev => ({
            ...prev,
            [assistKey]: { assists: (prev[assistKey]?.assists || 0) + 1, teamLabel: ev.teamLabel }
          }));
        }
        lastGoalThisTick = {
          club: ev.teamId === homeTeam.id ? homeTeam.club : awayTeam.club,
          customUrl: ev.teamId === myTeamId ? currentUser?.goal_audio : null,
        };
      }

      setClockMinute(minute);
      setLiveScore({ home: hs, away: as_ });
      if (shownEventsRef.current.length > 0) setLiveEvents([...shownEventsRef.current]);

      if (minute >= 90) {
        setIsSimulating(false);

        // Placar oficial vem do `sim` (mesmo motor/seed usado por todos os
        // clientes pra essa partida) — não do `hs`/`as_` acumulado localmente
        // no tick, que por construção já deveria bater, mas usar `sim` direto
        // garante que o resultado registrado é exatamente o mesmo que
        // qualquer outro peer no multiplayer calcula pra esse confronto.
        const finalHs = sim.homeGoals;
        const finalAs = sim.awayGoals;

        const myIsHome = um.homeId === myTeamId;
        const ratings = withManualSubRatings(sim.ratings, manualSubsRef.current, {
          teamId: myTeamId, teamLabel: (myIsHome ? homeTeam : awayTeam).label,
          goalsFor: myIsHome ? finalHs : finalAs, goalsAgainst: myIsHome ? finalAs : finalHs,
          events: shownEventsRef.current,
        });
        setLastMatchRatings(ratings);
        let ratingsAcc = applySeasonRatings(seasonRatings, ratings);

        // Record match in history
        setMatchHistory(prev => [...prev, {
          round: currentRound + 1,
          homeLabel: homeTeam.label,
          awayLabel: awayTeam.label,
          hg: finalHs,
          ag: finalAs,
          isUser: true,
          gameMode,
          legLabel: gameMode === 'copa' ? (cupLegRef.current === 1 ? 'Ida' : 'Volta')
            : (gameMode === 'serieab' && promotionTie?.leg) ? (promotionTie.leg === 1 ? 'Ida — Acesso' : 'Volta — Acesso')
            : undefined,
          ratings,
        }]);

        // Simular todos os jogos da rodada
        const occurrences = events.map(ev => remapEventForSubs(ev, manualSubsRef.current, myTeamId)).filter(ev => ev.type !== 'goal' && ev.type !== 'substitution').map(ev => ({ type: ev.type, teamId: ev.teamId, player: ev.player, rounds: ev.rounds, secondYellow: ev.secondYellow }));
        const otherMatchGoals = [];
        const cleanSheetEntries = [
          { teamId: homeTeam.id, teamLabel: homeTeam.label, gkName: pickGkName(homeXI), conceded: finalAs },
          { teamId: awayTeam.id, teamLabel: awayTeam.label, gkName: pickGkName(awayXI), conceded: finalHs },
        ];
        const results = round.map(m => {
          if (m.homeId === um.homeId && m.awayId === um.awayId)
            return { homeId: m.homeId, awayId: m.awayId, homeGoals: finalHs, awayGoals: finalAs };
          const h = roundTeams.find(t => t.id === m.homeId);
          const a = roundTeams.find(t => t.id === m.awayId);
          const sim = simAiMatch(h, a, matchPrng(roomSnap?.seed, currentRound, m.homeId, m.awayId));
          occurrences.push(...(sim.discipline || []));
          otherMatchGoals.push(...(sim.goals || []));
          cleanSheetEntries.push(
            { teamId: h.id, teamLabel: h.label, gkName: sim.homeGkName, conceded: sim.awayGoals },
            { teamId: a.id, teamLabel: a.label, gkName: sim.awayGkName, conceded: sim.homeGoals },
          );
          ratingsAcc = applySeasonRatings(ratingsAcc, sim.ratings);
          return { homeId: m.homeId, awayId: m.awayId, homeGoals: sim.homeGoals, awayGoals: sim.awayGoals };
        });

        setRoundResults(results);
        setRoundHistory(prev => ({ ...prev, [currentRound]: results }));
        setTeamForm(prev => updateFormFromResults(prev, results));
        setSeasonRatings(ratingsAcc);
        if (otherMatchGoals.length > 0) {
          setScorers(prev => applyGoalsToScorers(prev, otherMatchGoals));
          setAssisters(prev => applyGoalsToAssisters(prev, otherMatchGoals));
        }
        setCleanSheets(prev => applyCleanSheets(prev, cleanSheetEntries));
        const { cards, suspensions: susp, injuries: inj } = applyRoundDiscipline(cardCounts, suspensions, injuries, occurrences);
        setCardCounts(cards); setSuspensions(susp); setInjuries(inj);
        setRedCards(prev => {
          const next = { ...prev };
          occurrences.forEach(o => { if (o.type === 'red') { const k = playerKey(o.teamId, o.player); next[k] = (next[k] || 0) + 1; } });
          return next;
        });
        setLastRoundDiscipline(occurrences.length > 0 ? occurrences : null);

        if (gameMode === 'brasileirao' || gameMode === 'serieab') {
          setLeagueTable(prev => {
            const tbl = prev.map(r => ({ ...r }));
            results.forEach(res => {
              const h = tbl.find(t => t.id === res.homeId);
              const a = tbl.find(t => t.id === res.awayId);
              if (!h || !a) return;
              h.pj++; a.pj++;
              h.gp += res.homeGoals; h.gc += res.awayGoals;
              a.gp += res.awayGoals; a.gc += res.homeGoals;
              if (res.homeGoals > res.awayGoals) { h.v++; h.pts += 3; a.d++; }
              else if (res.homeGoals < res.awayGoals) { a.v++; a.pts += 3; h.d++; }
              else { h.e++; h.pts++; a.e++; a.pts++; }
            });
            // Desempate oficial (pontos, vitórias, saldo, gols pró) — lib/standings.
            return sortStandings(tbl);
          });
        } else {
          // Copa: registrar resultado da rodada
          setCupRounds(prev => {
            const baseUpdated = prev.map((r, i) => i === cupRoundIdx ? { ...r, results } : r);
            const cupRoundDataPeek = baseUpdated[cupRoundIdx];
            // Final é jogo único (2 times = 1 partida) — decide tudo na hora,
            // sem esperar um jogo de volta que nunca vai existir.
            const isFinal = (cupRoundDataPeek?.matches?.length || 0) === 1;
            // Leg 2 (ou a final de jogo único, que nunca sai da leg 1): calcular pênaltis e verificar eliminação por agregado
            if (cupLegRef.current === 2 || (cupLegRef.current === 1 && isFinal)) {
              const cupRoundData = baseUpdated[cupRoundIdx];
              const leg1Res = isFinal ? [] : (cupRoundData?.leg1Results || []);
              const penaltyResults = [];

              // Compute penalties for all tied matches (regra do gol fora foi extinta — empate no agregado já vai para os pênaltis)
              cupRoundData?.matches?.forEach((match, i) => {
                const l2 = results[i] || { homeGoals: 0, awayGoals: 0 };
                let aggA, aggB;
                if (isFinal) { aggA = l2.homeGoals; aggB = l2.awayGoals; }
                else {
                  const l1 = leg1Res[i] || { homeGoals: 0, awayGoals: 0 };
                  aggA = l1.homeGoals + l2.awayGoals;
                  aggB = l1.awayGoals + l2.homeGoals;
                }
                if (aggA === aggB) {
                  const penRand = matchPrng(roomSnap?.seed, `${cupRoundIdx}-${cupLegRef.current}-pen`, match.homeId, match.awayId);
                  const pen = simulatePenalties(match.homeId, match.awayId, leagueTeams, penRand);
                  penaltyResults.push({ matchIdx: i, ...pen });
                }
              });

              // User elimination check
              const userMatchIdx = cupRoundData?.matches?.findIndex(m => m.homeId === myTeamId || m.awayId === myTeamId) ?? -1;
              if (userMatchIdx >= 0) {
                const match = cupRoundData.matches[userMatchIdx];
                const l2 = results[userMatchIdx] || { homeGoals: 0, awayGoals: 0 };
                const isHome = match.homeId === myTeamId;
                let userAgg, oppAgg;
                if (isFinal) {
                  userAgg = isHome ? l2.homeGoals : l2.awayGoals;
                  oppAgg = isHome ? l2.awayGoals : l2.homeGoals;
                } else {
                  const l1 = leg1Res[userMatchIdx] || { homeGoals: 0, awayGoals: 0 };
                  userAgg = isHome ? (l1.homeGoals + l2.awayGoals) : (l1.awayGoals + l2.homeGoals);
                  oppAgg = isHome ? (l1.awayGoals + l2.homeGoals) : (l1.homeGoals + l2.awayGoals);
                }
                if (userAgg < oppAgg) {
                  setUserInCup(false);
                  setEliminationRoundName(cupRoundData?.name || CUP_ROUND_NAMES[cupRoundIdx] || 'Copa');
                } else if (userAgg === oppAgg) {
                  // Empate no agregado (regra do gol fora foi extinta) — decide nos pênaltis
                  const userPen = penaltyResults.find(pr => pr.matchIdx === userMatchIdx);
                  if (userPen) {
                    if (userPen.winner !== myTeamId) {
                      setUserInCup(false);
                      setEliminationRoundName(cupRoundData?.name || CUP_ROUND_NAMES[cupRoundIdx] || 'Copa');
                    }
                    // homeTeam/awayTeam (topo do startRound) refletem a orientação do jogo de volta,
                    // enquanto isHome/match refletem a orientação do jogo de ida — não são a mesma coisa.
                    // Buscar direto pelo id evita trocar "meu time" pelo adversário quando o mando de campo inverte.
                    const myT = leagueTeams.find(t => t.id === myTeamId);
                    const opT = leagueTeams.find(t => t.id === (isHome ? match.awayId : match.homeId));
                    // Só quem termina em campo pode cobrar — 11 titulares (já
                    // considerando substituições feitas ao longo do jogo), nunca
                    // o banco inteiro de 16.
                    const myPlayers = liveLineupRef.current
                      ? Object.values(liveLineupRef.current).filter(p => !p.isBench)
                      : (myT?.players || []).slice(0, 11);
                    // Busca por posição, não por índice fixo — o elenco do usuário não
                    // garante o goleiro na posição 0 (só titulares-antes-de-reservas).
                    const myGk = (myPlayers || []).find(p => p.pos?.[0] === 'GOL')?.name || 'Goleiro';
                    const oppGk = (opT?.players || []).find(p => p.pos?.[0] === 'GOL')?.name || 'Goleiro';
                    setPenaltyPhase({
                      kicks: userPen.kicks,
                      winner: userPen.winner === myTeamId ? '__myteam__' : userPen.winner, // o modal compara com '__myteam__'; no multiplayer myTeamId é o peerId
                      homeId: match.homeId,
                      awayId: match.awayId,
                      myIsHome: isHome,
                      myTeamLabel: myT?.label || 'Meu Time',
                      oppTeamLabel: opT?.label || 'Adversario',
                      myGkName: myGk,
                      oppGkName: oppGk,
                      myPlayers,
                    });
                  }
                }
              }

              // Store penalty results on the cup round
              if (penaltyResults.length > 0) {
                return baseUpdated.map((r, i) => i === cupRoundIdx ? { ...r, penaltyResults } : r);
              }
            }
            return baseUpdated;
          });
        }
      } else if (injuredMyPlayerEvent) {
        const hurtSlotKey = Object.keys(liveLineupRef.current || {}).find(
          k => liveLineupRef.current[k]?.name === injuredMyPlayerEvent.player && !liveLineupRef.current[k]?.isBench
        );
        // Meu jogador se machucou: para o jogo e abre o painel de troca com
        // ele já pré-selecionado, igual uma pausa manual — só falta o usuário
        // escolher o reserva (ou seguir com um a menos, se não houver um
        // compatível) e clicar em retomar.
        const doForcedPause = () => {
          isPausedRef.current = true;
          setIsPaused(true);
          setShowSubPanel(true);
          setForcedSubReason(injuredMyPlayerEvent.player);
          if (hurtSlotKey) setSubSelectStarter(hurtSlotKey);
        };
        // ...menos no modo automático, onde não existe "o usuário escolher":
        // o jogo faz a troca sozinho e segue. Sem isso a partida ficava parada
        // pra sempre no painel de substituição, e o campeonato inteiro travava
        // na primeira lesão.
        const handleInjury = () => {
          if (simModeRef.current === 'auto') {
            if (hurtSlotKey) autoSubForSlot(hurtSlotKey);
            clockRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
            return;
          }
          doForcedPause();
        };
        if (lastGoalThisTick) playGoalAudio(lastGoalThisTick.club, lastGoalThisTick.customUrl, handleInjury);
        else handleInjury();
      } else if (lastGoalThisTick) {
        // Pausa o relogio ate o audio de gol (arquivo real, nao narracao por voz) terminar.
        playGoalAudio(lastGoalThisTick.club, lastGoalThisTick.customUrl, () => {
          if (isPausedRef.current) return;
          clockRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
        });
      } else {
        clockRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
      }
    };

    tickFnRef.current = tick;
    clockRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
  }, [fixtures, currentRound, leagueTeams, isSimulating, gameMode, cupRoundIdx, myTeamId, roomSnap?.seed, cardCounts, suspensions, injuries, teamForm]);

  // Calcula e aplica os prêmios de fim de temporada — só o elenco do próprio
  // usuário recebe o bônus permanente (é o único que atravessa pra próxima
  // temporada; os adversários são sorteados de novo em "newSeason").
  const applySeasonAwards = (copaChampionId, tableOverride, scorersOverride, assistersOverride, matchHistoryOverride, ratingsOverride, divisionMoveOverride) => {
    const myTeam = leagueTeams.find(t => t.id === myTeamId);
    // Overrides evitam closure velha quando chamado de dentro da simulação
    // direta (fastForward*): o estado real (scorers/assisters/leagueTable) só
    // é atualizado no próximo render, mas essa função já roda com os totais
    // acumulados localmente durante o loop assíncrono.
    const awards = computeSeasonAwards({
      myTeamId, myPlayers: myTeam?.players, leagueTable: tableOverride || leagueTable,
      scorers: scorersOverride || scorers, assisters: assistersOverride || assisters,
      seasonRatings: ratingsOverride || seasonRatings, gameMode,
    });
    setSeasonAwards(awards);
    if (awards.length > 0) {
      setPitch(prev => {
        const next = { ...prev };
        awards.forEach(a => {
          Object.entries(next).forEach(([k, p]) => {
            if (p?.name === a.name) next[k] = { ...p, ovr: (p.ovr || 70) + SEASON_AWARD_BONUS };
          });
        });
        return next;
      });
    }

    // Duelo 1x1 (Fase 9): entra no placar V/E/D online e no histórico.
    if (isDuel && currentUser && roomSnap?.seed != null) {
      const finalTable = tableOverride || leagueTable;
      const out = duelOutcome(finalTable, leagueTeams, roomSnap.seed);
      if (out) {
        const me = finalTable.find(t => t.id === myTeamId);
        const opp = finalTable.find(t => t.id !== myTeamId);
        api.submitMultiplayerResult({
          matchKey: `duel-${roomSnap.seed}`, gameMode: 'duelo', outcome: out.winnerId === myTeamId ? 'win' : 'loss',
          opponent: opp?.label || null, score: `${me?.gp ?? 0} x ${opp?.gp ?? 0}`,
        }).then(({ user, pointsEarned, counted }) => {
          if (user) setCurrentUser(user);
          setModePoints(counted === false ? { already: true } : { points: pointsEarned || 0, capped: !pointsEarned });
        }).catch(() => setModePoints({ error: true }));
        setModePoints({ pending: true });
      }
    } else if (isDuel && !currentUser) setModePoints({ guest: true });
    // Desafio por link: vale ponto fixo por resultado (servidor, até 5/dia).
    // Mesmo link no mesmo dia não conta de novo.
    if (isLinkChallenge) {
      const finalTable = tableOverride || leagueTable;
      const me = finalTable.find(t => t.id === myTeamId);
      const opp = finalTable.find(t => t.id !== myTeamId);
      const gf = me?.gp ?? 0, ga = opp?.gp ?? 0;
      const result = gf > ga ? 'win' : gf < ga ? 'loss' : 'draw';
      if (currentUser) {
        setModePoints({ pending: true });
        api.submitModeResult({ mode: 'link', key: `${shortHash(linkOpponent?.code || '')}-${localDateKey()}`, result })
          .then(({ user, pointsEarned, capped, alreadyCounted }) => {
            if (user) setCurrentUser(user);
            setModePoints(alreadyCounted ? { already: true } : { points: pointsEarned || 0, capped: !!capped });
          })
          .catch(() => setModePoints({ error: true }));
      } else setModePoints({ guest: true });
    }
    // Desafio por link e duelo 1x1 são amistosos: não valem ranking de
    // temporada, título nem conquista.
    if (isLinkChallenge || isDuel) {
      trackEvent('link_challenge_played', {});
      return;
    }

    // Desafio do dia do Atual: é meia temporada (a partir da tabela real),
    // então não conta como temporada no ranking/conquistas — só a missão:
    // cumpriu = +500 (servidor), registrado uma vez por dia.
    if (activeMission && isSerieAtual) {
      const finalTable = tableOverride || leagueTable;
      const finalPosition = finalTable.findIndex(t => t.id === myTeamId) + 1;
      const success = missionSucceeded(activeMission, finalPosition);
      setMissionOutcome({ finalPosition, success, pointsEarned: 0, synced: !currentUser });
      trackEvent('atual_mission_end', { mission_type: activeMission.type, success });
      if (currentUser) {
        api.submitAtualMissionResult({
          dateKey: activeMission.dateKey, teamId: activeMission.teamId, missionType: activeMission.type,
          startRound: activeMission.startRound, targetPosition: activeMission.targetPosition, finalPosition,
        })
          .then(({ user, pointsEarned, alreadyClaimed }) => {
            if (user) setCurrentUser(user);
            setMissionOutcome(o => ({ ...o, pointsEarned: pointsEarned || 0, alreadyClaimed: !!alreadyClaimed, synced: true }));
          })
          .catch(() => setMissionOutcome(o => ({ ...o, synced: true, failed: true })));
      }
      return;
    }

    // Desafio do Dia é uma partida avulsa pra divertir, não uma temporada de
    // verdade — não conta título/conquista/estatística de carreira. Só dá
    // +50 pontos soltos de ranking se vencer (endpoint dedicado, sem passar
    // pelas conquistas/temporada abaixo).
    if (isDailyChallenge) {
      const dailyTable = tableOverride || leagueTable;
      const myDailyRow = dailyTable.find(t => t.id === myTeamId);
      const oppDailyRow = dailyTable.find(t => t.id !== myTeamId);
      const goalsFor = myDailyRow?.gp ?? 0;
      const goalsAgainst = oppDailyRow?.gp ?? 0;
      const result = goalsFor > goalsAgainst ? 'win' : goalsFor < goalsAgainst ? 'loss' : 'draw';
      // Sequência no aparelho vale pra todo mundo (convidado inclusive); com
      // conta, o servidor é a fonte (sequência, ranking do dia e pontos).
      const local = recordLocalDailyPlay(dailyChallenge.dateKey);
      setDailyOutcome({ streak: local.streak, best: local.best, pointsEarned: 0, isBoss: !!dailyChallenge.isBoss, synced: !currentUser });
      if (currentUser) {
        api.submitDailyChallengeResult({ dateKey: dailyChallenge.dateKey, result, goalsFor, goalsAgainst })
          .then(({ user, pointsEarned, streak }) => {
            setCurrentUser(user);
            setDailyOutcome(o => ({ ...o, streak: streak ?? user?.daily_streak ?? o.streak, best: user?.daily_best_streak ?? o.best, pointsEarned: pointsEarned || 0, synced: true }));
          })
          .catch(() => setDailyOutcome(o => ({ ...o, synced: true })));
      }
      return;
    }
    // Ranking global e conquistas só valem com conta. Convidado: o resultado
    // fica guardado (pendingGuestSeasonRef) e é enviado se ele criar a conta
    // no modal obrigatório do fim do jogo (ClubSignupModal).
    const isCopa = gameMode === 'copa';
    const finalTable = tableOverride || leagueTable;
    const champion = isCopa ? copaChampionId === myTeamId : finalTable[0]?.id === myTeamId;
    const myRow = isCopa ? null : finalTable.find(t => t.id === myTeamId);
    const position = isCopa ? null : (finalTable.findIndex(t => t.id === myTeamId) + 1 || null);

    // Campanha completa desta temporada/copa (mesmo cálculo usado no card de
    // compartilhar) — usada pros marcos de carreira (gols/gols sofridos) e
    // pra decidir "invicto" também na Copa, que não tem coluna de derrotas
    // numa tabela geral como o Brasileirão.
    const myLabel = leagueTeams?.find(t => t.id === myTeamId)?.label || myTeamName || 'Meu Time';
    let goalsScored = 0, goalsConceded = 0, campaignLosses = 0, campaignWins = 0, campaignDraws = 0;
    (matchHistoryOverride || matchHistory || []).filter(m => m.gameMode === gameMode).forEach(m => {
      const isHome = m.homeLabel === myLabel;
      const my = isHome ? m.hg : m.ag;
      const opp = isHome ? m.ag : m.hg;
      goalsScored += my;
      goalsConceded += opp;
      if (my < opp) campaignLosses++;
      else if (my > opp) campaignWins++;
      else campaignDraws++;
    });
    const losses = campaignLosses;
    const unbeaten = campaignLosses === 0;
    const finalAssisters = assistersOverride || assisters;
    const assistsMade = Object.entries(finalAssisters)
      .filter(([k]) => k.startsWith(`${myTeamId}::`))
      .reduce((sum, [, d]) => sum + (d.assists || 0), 0);
    const gotTopScorerAward = awards.some(a => a.reason === 'Artilheiro da temporada');
    // Overall do time e do melhor jogador individual do elenco NESTA temporada
    // — o servidor só atualiza o recorde se isso superar o que já tinha salvo.
    const myTeamThisSeason = leagueTeams?.find(t => t.id === myTeamId);
    const teamOvr = myTeamThisSeason?.ovr ?? null;
    const squadOvrs = (myTeamThisSeason?.players || []).map(p => p.ovr || 0);
    const bestPlayerOvr = squadOvrs.length > 0 ? Math.max(...squadOvrs) : null;
    const seasonPayload = {
      gameMode, champion, position, losses, wins: campaignWins, draws: campaignDraws, gotTopScorerAward,
      goalsScored, goalsConceded, assistsMade, unbeaten, multiplayer: !!roomSnap,
      teamOvr, bestPlayerOvr,
      // Série B vale metade dos pontos de campanha da Série A no ranking —
      // o servidor decide o peso, aqui só avisa em qual divisão a temporada
      // rolou (só faz sentido no modo serieab).
      division: gameMode === 'serieab' ? myDivision : undefined,
      // Idem: só faz sentido no modo serieab, e só quando essa chamada é
      // justamente a de fim de temporada (senão fica undefined — não é toda
      // chamada de applySeasonAwards que decide promoção/queda).
      divisionMove: gameMode === 'serieab' ? (divisionMoveOverride ?? divisionMove) : undefined,
      // Dificuldade vale multiplicador no ranking. No multiplayer os times de
      // IA entram sem ajuste de dificuldade nenhum (ver o efeito de simulação
      // da sala), então mandar o valor guardado no localStorage daria pontos
      // de Lendário numa partida que não foi de Lendário.
      difficulty: roomSnap ? 'normal' : difficulty,
    };
    if (!currentUser) { pendingGuestSeasonRef.current = seasonPayload; return; }
    // Sala online (Brasileirão, Copa, Atual): histórico de partidas online.
    if (roomSnap?.seed != null) {
      api.submitMultiplayerResult({
        matchKey: `room-${roomSnap.seed}`, gameMode: roomSnap.gameMode || gameMode,
        outcome: champion ? 'title' : 'place', position: isCopa ? undefined : (position || undefined),
      }).catch(() => { /* histórico é bônus */ });
    }
    api.submitSeasonResult(seasonPayload)
      .then(({ user, newlyUnlocked }) => {
        setCurrentUser(user);
        if (newlyUnlocked?.length > 0) setNewAchievements(newlyUnlocked);
        trackEvent('season_complete', { game_mode: gameMode, champion });
      })
      .catch(() => { /* ranking é bônus — falha aqui não deve travar a tela de resultado */ });
  };

  // Simulação direta do Brasileirão: avança todas as rodadas restantes —
  // inclusive as do próprio usuário, que passam a ser resolvidas por
  // simAiMatch como qualquer outro jogo (sem tela de partida ao vivo) — uma
  // rodada por vez, com uma pausa curta e texto animado entre elas.
  // `targetRound` (exclusivo) para a simulação ANTES daquela rodada — é o que
  // o calendário usa pro "simular até esse jogo" (a pessoa joga essa rodada
  // ao vivo depois). Sem alvo, simula até o fim da temporada.
  // Cuidado: essa função também é passada direto como onClick (`onSimulateAll`),
  // e nesse caso o 1º argumento é o evento de clique — daí a checagem de tipo.
  const fastForwardBrasileirao = async (targetRound = null, { onCalendar = false } = {}) => {
    if (fastSimActive || isSimulating) return;
    // Mata-mata de acesso em andamento: ida/volta viram uma "rodada" extra
    // nesse mesmo `fixtures`, mas o placar agregado e o pênaltis dependem da
    // lógica turno-a-turno de `goNextRound` — simular batido aqui trataria
    // essas 2 partidas como jogos de tabela normais e corromperia a
    // classificação. Por isso essas 2 partidas só rolam ao vivo.
    if (gameMode === 'serieab' && promotionTie?.leg) return;
    const target = typeof targetRound === 'number' ? Math.min(targetRound, fixtures.length) : fixtures.length;
    if (currentRound >= target) return;
    setFastSimActive(true);
    setCalendarSimActive(onCalendar);
    fastSimCancelRef.current = false;
    setShowSubPanel(false);
    setSubSelectStarter(null);
    setForcedSubReason(null);

    let round = currentRound;
    let table = leagueTable.map(r => ({ ...r }));
    let otherDiv = otherDivision;
    let cards = { ...cardCounts };
    let susp = { ...suspensions };
    let inj = { ...injuries };
    let form = { ...teamForm };
    let history = [...matchHistory];
    let scorersAcc = { ...scorers };
    let assistersAcc = { ...assisters };
    let cleanSheetsAcc = { ...cleanSheets };
    let redCardsAcc = { ...redCards };
    let ratingsAcc = { ...seasonRatings };

    while (round < target && !fastSimCancelRef.current) {
      setFastSimStatusMsg(fastSimStatusText({ gameMode: 'brasileirao', round, totalRounds: fixtures.length, table, myTeamId }));

      // Animação "dia a dia" do calendário: anda pelos dias vazios até chegar
      // no dia dessa rodada, pra dar a sensação de tempo passando.
      if (onCalendar && seasonDates[round]) {
        const roundDay = seasonDates[round];
        let cursor = calendarCursorRef.current ? addDays(calendarCursorRef.current, 1) : roundDay;
        while (cursor < roundDay && !fastSimCancelRef.current) {
          calendarCursorRef.current = cursor;
          setCalendarCursor(cursor);
          await delay(CALENDAR_EMPTY_DAY_MS / calendarSpeedRef.current);
          cursor = addDays(cursor, 1);
        }
        calendarCursorRef.current = roundDay;
        setCalendarCursor(roundDay);
      }

      const unavailable = unavailableNamesFrom(susp, inj);
      const roundTeams = teamsForRound(leagueTeams, unavailable, form);
      const occurrences = [];
      const roundGoals = [];
      const cleanSheetEntries = [];
      const results = fixtures[round].map(m => {
        const h = roundTeams.find(t => t.id === m.homeId);
        const a = roundTeams.find(t => t.id === m.awayId);
        if (!h || !a) return { homeId: m.homeId, awayId: m.awayId, homeGoals: 0, awayGoals: 0 };
        const sim = simAiMatch(h, a, matchPrng(roomSnap?.seed, round, m.homeId, m.awayId));
        occurrences.push(...(sim.discipline || []));
        roundGoals.push(...(sim.goals || []));
        cleanSheetEntries.push(
          { teamId: h.id, teamLabel: h.label, gkName: sim.homeGkName, conceded: sim.awayGoals },
          { teamId: a.id, teamLabel: a.label, gkName: sim.awayGkName, conceded: sim.homeGoals },
        );
        ratingsAcc = applySeasonRatings(ratingsAcc, sim.ratings);
        if (m.homeId === myTeamId || m.awayId === myTeamId) {
          history.push({
            round: round + 1, homeLabel: h.label, awayLabel: a.label,
            hg: sim.homeGoals, ag: sim.awayGoals, isUser: true, gameMode,
          });
        }
        return { homeId: m.homeId, awayId: m.awayId, homeGoals: sim.homeGoals, awayGoals: sim.awayGoals };
      });
      scorersAcc = applyGoalsToScorers(scorersAcc, roundGoals);
      assistersAcc = applyGoalsToAssisters(assistersAcc, roundGoals);
      cleanSheetsAcc = applyCleanSheets(cleanSheetsAcc, cleanSheetEntries);

      results.forEach(res => {
        const h = table.find(t => t.id === res.homeId);
        const a = table.find(t => t.id === res.awayId);
        if (!h || !a) return;
        h.pj++; a.pj++;
        h.gp += res.homeGoals; h.gc += res.awayGoals;
        a.gp += res.awayGoals; a.gc += res.homeGoals;
        if (res.homeGoals > res.awayGoals) { h.v++; h.pts += 3; a.d++; }
        else if (res.homeGoals < res.awayGoals) { a.v++; a.pts += 3; h.d++; }
        else { h.e++; h.pts++; a.e++; a.pts++; }
      });
      table = sortStandings(table);

      const disc = applyRoundDiscipline(cards, susp, inj, occurrences);
      cards = disc.cards; susp = disc.suspensions; inj = disc.injuries;
      // Sempre um objeto novo (nunca muta redCardsAcc em cima) — o setRedCards
      // de cada rodada precisa de uma referência diferente da anterior, senão
      // o React vê Object.is(mesmaRef, mesmaRef) e pula o re-render daquela
      // chamada, deixando o placar de vermelhos "preso" na 1ª rodada da leva.
      redCardsAcc = { ...redCardsAcc };
      occurrences.forEach(o => { if (o.type === 'red') { const k = playerKey(o.teamId, o.player); redCardsAcc[k] = (redCardsAcc[k] || 0) + 1; } });
      form = updateFormFromResults(form, results);
      round++;
      // A divisão espelho tem que andar junto mesmo na simulação direta —
      // sem isso, "Simulação direta" (o jeito mais comum de jogar uma
      // temporada inteira) deixava a Série A/B espelho parada na rodada 0
      // o tempo todo, e a promoção/rebaixamento do lado da IA nunca existia.
      if (gameMode === 'serieab') {
        otherDiv = advanceMirrorDivision(otherDiv, roomSnap?.seed);
        setOtherDivision(otherDiv);
      }

      setLeagueTable(table);
      setCardCounts(cards);
      setSuspensions(susp);
      setInjuries(inj);
      setTeamForm(form);
      // Cópia nova: `history` é mutado com push a cada rodada, então mandar a
      // mesma referência faz o React pular o re-render (Object.is igual).
      setMatchHistory([...history]);
      setScorers(scorersAcc);
      setAssisters(assistersAcc);
      setCleanSheets(cleanSheetsAcc);
      setRedCards(redCardsAcc);
      setSeasonRatings(ratingsAcc);
      setCurrentRound(round);
      setRoundResults(results);
      setRoundHistory(prev => ({ ...prev, [round - 1]: results }));

      await delay(onCalendar ? CALENDAR_MATCH_DAY_MS / calendarSpeedRef.current : FAST_SIM_ROUND_DELAY_MS);
    }

    setFastSimActive(false);
    setCalendarSimActive(false);
    setFastSimStatusMsg('');
    // Acabaram as rodadas → temporada encerrada, mesmo que o "Parar" tenha
    // sido apertado justamente na última (senão o jogo ficava preso em
    // "Rodada 39 de 38"). O calendário TEM que fechar aqui: ele é renderizado
    // no root com z-index alto, e a tela de resultado apareceria atrás dele —
    // era o "cheguei no fim e não acontece nada".
    if (round >= fixtures.length) {
      // `move` precisa existir fora do if (era const dentro dele e o
      // applySeasonAwards abaixo quebrava com ReferenceError na Série A/B).
      let move;
      if (gameMode === 'serieab') {
        const end = resolveDivisionEnd(table, myTeamId, myDivision);
        move = end.move;
        const { tie } = end;
        if (tie) {
          // Mata-mata de acesso pela frente — não é algo pra passar batido
          // dentro da simulação direta; fecha o calendário e deixa a pessoa
          // jogar essas duas partidas de verdade, igual qualquer outro jogo.
          setShowCalendar(false);
          setPromotionTie({ opponentId: tie.opponentId, opponentLabel: tie.opponentLabel, myPos: tie.myPos, oppPos: tie.oppPos, leg: 1 });
          setFixtures(f => [...f, [tie.leg1Match]]);
          setCurrentRound(round);
          setRoundResults(null);
          return;
        }
        setDivisionMove(move);
      }
      setShowCalendar(false);
      if (openDuelPenalties(table)) return;
      applySeasonAwards(undefined, table, scorersAcc, assistersAcc, history, ratingsAcc, gameMode === 'serieab' ? move : undefined);
      setPhase('results');
    } else {
      // Cancelado no meio do caminho: roundResults ficou com o resultado da
      // ÚLTIMA rodada simulada, mas currentRound já aponta pra PRÓXIMA rodada
      // (ainda não jogada). Sem isso, "Próxima rodada" aparecia disponível
      // (roundDone = roundResults !== null) pra uma rodada que nunca rolou,
      // e clicar nela avançava o contador sem nunca atualizar a tabela —
      // exatamente o desalinhamento "PJ 32 mas Rodada 34" reportado.
      setRoundResults(null);
    }
  };

  // Simulação direta da Copa — mesma ideia, mas navegando o chaveamento
  // (ida/volta, pênaltis automáticos) até sair um campeão, respeitando as
  // suspensões/lesões/forma acumuladas (a versão antiga só rodava depois do
  // usuário já ter sido eliminado, e nem olhava pra isso).
  const fastForwardCopa = async () => {
    if (fastSimActive || isSimulating) return;
    setFastSimActive(true);
    fastSimCancelRef.current = false;
    setShowSubPanel(false);
    setSubSelectStarter(null);
    setForcedSubReason(null);

    let currCupRounds = cupRounds.map(r => ({ ...r }));
    let currCupRoundIdx = cupRoundIdx;
    let currCupLeg = cupLeg;
    let currFixtures = [...fixtures];
    let currRound = currentRound;
    let cards = { ...cardCounts };
    let susp = { ...suspensions };
    let inj = { ...injuries };
    let form = { ...teamForm };
    let history = [...matchHistory];
    let stillInCup = userInCup;
    let elimName = eliminationRoundName;
    let winnerId = null;
    let scorersAcc = { ...scorers };
    let assistersAcc = { ...assisters };
    let cleanSheetsAcc = { ...cleanSheets };
    let redCardsAcc = { ...redCards };
    let ratingsAcc = { ...seasonRatings };

    // Descarrega no estado tudo que o laço acumulou localmente. É chamado no
    // fim de CADA iteração e também logo antes do break que sai com o campeão
    // — a final é uma iteração como qualquer outra e precisa entrar nas
    // estatísticas igual às outras fases.
    const flushCupState = () => {
      setCupRounds(currCupRounds);
      setCupRoundIdx(currCupRoundIdx);
      setCupLeg(currCupLeg);
      setFixtures(currFixtures);
      setCurrentRound(currRound);
      setCardCounts(cards);
      setSuspensions(susp);
      setInjuries(inj);
      setTeamForm(form);
      // Cópia nova a cada descarga: `history` é o MESMO array a cada iteração
      // (history.push muta no lugar), então mandar a referência direta fazia o
      // React comparar o array consigo mesmo e pular o re-render. Funcionava
      // por acidente — a mutação vazava pro estado anterior — e por isso a
      // campanha do jogador às vezes incluía a final e às vezes não.
      setMatchHistory([...history]);
      setUserInCup(stillInCup);
      setEliminationRoundName(elimName);
      setScorers(scorersAcc);
      setAssisters(assistersAcc);
      setCleanSheets(cleanSheetsAcc);
      setRedCards(redCardsAcc);
      setSeasonRatings(ratingsAcc);
    };

    let iters = 0;
    while (iters++ < 20 && !fastSimCancelRef.current) {
      const round = currFixtures[currRound];
      const cupRoundData = currCupRounds[currCupRoundIdx];
      if (!round || !cupRoundData) break;

      const legSuffix = cupRoundData.matches.length === 1 ? ' (jogo único)' : (currCupLeg === 1 ? ' (ida)' : ' (volta)');
      setFastSimStatusMsg(fastSimStatusText({ gameMode: 'copa', round: currCupRoundIdx, totalRounds: CUP_ROUND_NAMES.length }) + legSuffix);

      const unavailable = unavailableNamesFrom(susp, inj);
      const roundTeams = teamsForRound(leagueTeams, unavailable, form);
      const occurrences = [];
      const roundGoals = [];
      const cleanSheetEntries = [];
      const results = round.map(m => {
        const h = roundTeams.find(t => t.id === m.homeId);
        const a = roundTeams.find(t => t.id === m.awayId);
        if (!h || !a) return { homeId: m.homeId, awayId: m.awayId, homeGoals: 0, awayGoals: 0 };
        const sim = simAiMatch(h, a, matchPrng(roomSnap?.seed, currRound, m.homeId, m.awayId));
        occurrences.push(...(sim.discipline || []));
        roundGoals.push(...(sim.goals || []));
        cleanSheetEntries.push(
          { teamId: h.id, teamLabel: h.label, gkName: sim.homeGkName, conceded: sim.awayGoals },
          { teamId: a.id, teamLabel: a.label, gkName: sim.awayGkName, conceded: sim.homeGoals },
        );
        ratingsAcc = applySeasonRatings(ratingsAcc, sim.ratings);
        if (m.homeId === myTeamId || m.awayId === myTeamId) {
          history.push({
            round: currRound + 1, homeLabel: h.label, awayLabel: a.label,
            hg: sim.homeGoals, ag: sim.awayGoals, isUser: true, gameMode: 'copa',
            legLabel: currCupLeg === 1 ? 'Ida' : 'Volta',
          });
        }
        return { homeId: m.homeId, awayId: m.awayId, homeGoals: sim.homeGoals, awayGoals: sim.awayGoals };
      });
      scorersAcc = applyGoalsToScorers(scorersAcc, roundGoals);
      assistersAcc = applyGoalsToAssisters(assistersAcc, roundGoals);
      cleanSheetsAcc = applyCleanSheets(cleanSheetsAcc, cleanSheetEntries);

      const disc = applyRoundDiscipline(cards, susp, inj, occurrences);
      cards = disc.cards; susp = disc.suspensions; inj = disc.injuries;
      redCardsAcc = { ...redCardsAcc };
      occurrences.forEach(o => { if (o.type === 'red') { const k = playerKey(o.teamId, o.player); redCardsAcc[k] = (redCardsAcc[k] || 0) + 1; } });
      form = updateFormFromResults(form, results);

      // Final é jogo único (2 times = 1 partida) — sem jogo de volta.
      const isFinal = cupRoundData.matches.length === 1;

      if (currCupLeg === 1 && !isFinal) {
        currCupRounds = currCupRounds.map((r, i) => i === currCupRoundIdx ? { ...r, leg1Results: results } : r);
        const leg2Matches = cupRoundData.matches.map(m => ({ homeId: m.awayId, awayId: m.homeId }));
        currFixtures = [...currFixtures, leg2Matches];
        currRound++;
        currCupLeg = 2;
      } else {
        const leg1Res = isFinal ? [] : (currCupRounds[currCupRoundIdx].leg1Results || []);
        const userMatchIdx = cupRoundData.matches.findIndex(m => m.homeId === myTeamId || m.awayId === myTeamId);
        // Guarda as disputas de pênalti da fase junto com o resultado — é daqui
        // que o chaveamento tira quem passou num agregado empatado. Sem isso o
        // confronto ficava sem classificado no desenho da chave.
        const penaltyResults = [];
        const aggregateWinners = cupRoundData.matches.map((match, i) => {
          const l2 = results[i] || { homeGoals: 0, awayGoals: 0 };
          let aggA, aggB;
          if (isFinal) { aggA = l2.homeGoals; aggB = l2.awayGoals; }
          else {
            const l1 = leg1Res[i] || { homeGoals: 0, awayGoals: 0 };
            aggA = l1.homeGoals + l2.awayGoals;
            aggB = l1.awayGoals + l2.homeGoals;
          }
          if (aggA !== aggB) return aggA > aggB ? match.homeId : match.awayId;
          const penRand = matchPrng(roomSnap?.seed, `${currCupRoundIdx}-pen`, match.homeId, match.awayId);
          const pen = simulatePenalties(match.homeId, match.awayId, leagueTeams, penRand);
          penaltyResults.push({ matchIdx: i, ...pen });
          return pen.winner;
        });

        if (stillInCup && userMatchIdx >= 0 && aggregateWinners[userMatchIdx] !== myTeamId) {
          stillInCup = false;
          elimName = cupRoundData.name || CUP_ROUND_NAMES[currCupRoundIdx] || 'Copa';
        }

        const nextMatches = [];
        for (let i = 0; i + 1 < aggregateWinners.length; i += 2)
          nextMatches.push({ homeId: aggregateWinners[i], awayId: aggregateWinners[i + 1] });

        currCupRounds = currCupRounds.map((r, i) => i === currCupRoundIdx
          ? { ...r, results, ...(penaltyResults.length > 0 ? { penaltyResults } : {}) }
          : r);

        if (nextMatches.length === 0) {
          winnerId = aggregateWinners[0] || null;
          currRound++;
          // Saiu campeão: essa iteração É a final. Antes daqui saía um `break`
          // seco, pulando o bloco de setters lá embaixo — e a final inteira
          // (gols, assistências, jogo sem sofrer gol, notas, cartões, e a
          // própria partida na campanha do jogador) nunca chegava ao estado.
          // A tela de campeão mostrava a Copa toda MENOS a decisão. Descarrega
          // tudo antes de sair.
          flushCupState();
          break;
        }

        const nextRoundName = CUP_ROUND_NAMES[currCupRoundIdx + 1] || 'Final';
        const newRound = { name: nextRoundName, matches: nextMatches, leg1Results: [], results: [] };
        currCupRounds = [...currCupRounds, newRound];
        currFixtures = [...currFixtures, nextMatches];
        currRound++;
        currCupRoundIdx++;
        currCupLeg = 1;
      }

      flushCupState();

      await delay(FAST_SIM_CUP_ROUND_DELAY_MS);
    }

    setFastSimActive(false);
    setFastSimStatusMsg('');
    if (!fastSimCancelRef.current) {
      setCupWinnerId(winnerId);
      applySeasonAwards(winnerId, undefined, scorersAcc, assistersAcc, history, ratingsAcc);
      // Mesmo fecho do caminho manual: o troféu sobe no chaveamento (que já
      // estava na tela durante a simulação) e só então vem o resultado.
      resultsAfterBracketRef.current = true;
      setBracketAdvance({ championId: winnerId });
    } else {
      // Mesmo motivo do fastForwardBrasileirao: sem isso, roundResults ficava
      // com o resultado da última rodada simulada (currCupLeg/currCupRoundIdx
      // já tinham avançado pra próxima), fazendo "Próxima rodada" aparecer
      // liberada pra uma rodada não jogada — e pior aqui, o goNextRound da
      // Copa usa roundResults como leg1Res/leg2Res pra calcular o agregado,
      // então dados requentados também estragavam esse cálculo.
      setRoundResults(null);
    }
  };

  const cancelFastSim = () => { fastSimCancelRef.current = true; };

  // Abre o calendário posicionando o cursor no dia da última rodada jogada
  // (ou pouco antes da 1ª), pra que a animação até a próxima rodada tenha
  // dias vazios pra percorrer.
  const openCalendar = () => {
    const anchor = seasonDates[currentRound - 1] || (seasonDates[0] ? addDays(seasonDates[0], -3) : null);
    calendarCursorRef.current = anchor;
    setCalendarCursor(anchor);
    setShowCalendar(true);
  };
  // "Simulação direta": abre o calendário e simula até o fim da temporada
  // com a animação dia a dia (em vez do overlay antigo de tela cheia).
  const simulateSeasonOnCalendar = () => {
    openCalendar();
    fastForwardBrasileirao(null, { onCalendar: true });
  };

  // Duelo 1x1 empatado no agregado: a decisão é nos pênaltis, e o jogador
  // bate (mesmas cobranças semeadas pela sala de duelOutcome, então os dois
  // lados veem o mesmo vencedor). Antes isso era só uma linha "x nos
  // pênaltis" no resultado, sem disputa nenhuma. Devolve true se abriu o
  // modal — quem chamou para ali e o fechar do modal (goNextRound) leva pro
  // resultado. Vale pro jogo a jogo e pra simulação direta.
  const openDuelPenalties = (table) => {
    const key = roomSnap?.seed ?? 'local';
    if (!isDuel || duelPensShownRef.current === key) return false;
    const out = duelOutcome(table, leagueTeams, roomSnap?.seed);
    if (!out?.pens) return false;
    duelPensShownRef.current = key;
    const ids = [out.a.id, out.b.id].sort();
    const myT = leagueTeams.find(t => t.id === myTeamId);
    const opT = leagueTeams.find(t => t.id === ids.find(id => id !== myTeamId));
    const myPlayers = liveLineupRef.current
      ? Object.values(liveLineupRef.current).filter(p => !p.isBench)
      : (myT?.players || []).slice(0, 11);
    const pp = {
      kicks: out.pens.kicks,
      winner: out.winnerId === myTeamId ? '__myteam__' : out.winnerId,
      homeId: ids[0], awayId: ids[1],
      myIsHome: ids[0] === myTeamId,
      myTeamLabel: myT?.label || 'Meu Time',
      oppTeamLabel: opT?.label || 'Adversário',
      myGkName: (myPlayers || []).find(p => p.pos?.[0] === 'GOL')?.name || 'Goleiro',
      oppGkName: (opT?.players || []).find(p => p.pos?.[0] === 'GOL')?.name || 'Goleiro',
      myPlayers,
    };
    penaltyPhaseRef.current = pp;
    setPenaltyPhase(pp);
    return true;
  };

  const goNextRound = useCallback(() => {
    // Pênaltis ainda sendo exibidos (usuário assistindo/clicando as cobranças
    // no modal) — não avança rodada nem declara campeão até ele fechar. Sem
    // isso, o auto-advance (modo automático) ou o clique em "Ver campeão"
    // corriam por cima do modal e mostravam o resultado final antes da hora.
    if (penaltyPhaseRef.current) return;
    const next = currentRound + 1;

    if (gameMode === 'brasileirao') {
      if (next >= fixtures.length) {
        if (openDuelPenalties(leagueTable)) return;
        applySeasonAwards();
        setPhase('results');
      } else {
        setCurrentRound(next);
        setRoundResults(null);
        setLiveEvents([]);
        setLiveScore({ home: 0, away: 0 });
        setClockMinute(0);
        setActiveUserMatch(null);
      }
      return;
    }

    if (gameMode === 'serieab') {
      // A divisão espelho (só IA) avança em lockstep com a do jogador —
      // é isso que faz ela "existir de verdade" (os 40 times, 20 e 20) sem
      // precisar de tela nenhuma pra ela.
      setOtherDivision(prev => advanceMirrorDivision(prev, roomSnap?.seed));

      // Já dentro do mata-mata de acesso — a ida/volta foi anexada ao fim de
      // `fixtures` quando a fase regular (38 rodadas) terminou, abaixo.
      if (promotionTie?.leg) {
        const legMatch = fixtures[currentRound][0];
        const legRes = (roundResults || [])[0] || { homeGoals: 0, awayGoals: 0 };
        const myGoals = legMatch.homeId === myTeamId ? legRes.homeGoals : legRes.awayGoals;
        const oppGoals = legMatch.homeId === myTeamId ? legRes.awayGoals : legRes.homeGoals;

        if (promotionTie.leg === 1) {
          // Fim da ida: guarda o placar e monta a volta com o mando
          // invertido — mesma convenção que a Copa já usa entre as pernas.
          const leg2Match = { homeId: legMatch.awayId, awayId: legMatch.homeId };
          setFixtures(f => [...f, [leg2Match]]);
          setPromotionTie(t => ({ ...t, leg: 2, myLeg1Goals: myGoals, oppLeg1Goals: oppGoals }));
          setCurrentRound(next);
          setRoundResults(null);
          setLiveEvents([]);
          setLiveScore({ home: 0, away: 0 });
          setClockMinute(0);
          setActiveUserMatch(null);
          return;
        }

        // Fim da volta: agregado decide; empatado, pênaltis (mesma regra
        // da Copa — sem gol fora, que foi extinta).
        const aggMine = promotionTie.myLeg1Goals + myGoals;
        const aggOpp = promotionTie.oppLeg1Goals + oppGoals;
        let promoted;
        if (aggMine !== aggOpp) promoted = aggMine > aggOpp;
        else {
          const pen = simulatePenalties(myTeamId, promotionTie.opponentId, leagueTeams, matchPrng(roomSnap?.seed, 'promotion-pen', myTeamId, promotionTie.opponentId));
          promoted = pen.winner === myTeamId;
        }
        setDivisionMove(promoted ? 'promoted' : 'stayed');
        setPromotionTie(t => ({ ...t, leg: null, aggMine, aggOpp, promoted }));
        applySeasonAwards(undefined, undefined, undefined, undefined, undefined, undefined, promoted ? 'promoted' : 'stayed');
        setPhase('results');
        return;
      }

      if (next >= fixtures.length) {
        // Fase regular terminou — decide promoção/rebaixamento (ou o
        // mata-mata, se a colocação cair na zona 3º-6º da Série B).
        const { move, tie } = resolveDivisionEnd(leagueTable, myTeamId, myDivision);
        if (tie) {
          setPromotionTie({ opponentId: tie.opponentId, opponentLabel: tie.opponentLabel, myPos: tie.myPos, oppPos: tie.oppPos, leg: 1 });
          setFixtures(f => [...f, [tie.leg1Match]]);
          setCurrentRound(next);
          setRoundResults(null);
          setLiveEvents([]);
          setLiveScore({ home: 0, away: 0 });
          setClockMinute(0);
          setActiveUserMatch(null);
        } else {
          setDivisionMove(move);
          applySeasonAwards(undefined, undefined, undefined, undefined, undefined, undefined, move);
          setPhase('results');
        }
      } else {
        setCurrentRound(next);
        setRoundResults(null);
        setLiveEvents([]);
        setLiveScore({ home: 0, away: 0 });
        setClockMinute(0);
        setActiveUserMatch(null);
      }
      return;
    }

    // Copa — jogo de ida → jogo de volta → próxima fase.
    //
    // Tudo abaixo roda DIRETO, não dentro de um `setCupRounds(prev => …)`.
    // Antes ficava tudo dentro do updater, e o StrictMode do React (que chama
    // updater duas vezes de propósito, pra denunciar updater impuro) executava
    // junto os setState de dentro: `setCupRoundIdx(r => r + 1)` entrava na fila
    // duas vezes e a Copa PULAVA uma fase inteira (16 avos → quartas). Updater
    // tem que ser função pura; efeito colateral fica fora.
    const currentCupRound = cupRounds[cupRoundIdx];
    if (!currentCupRound) return;

    const reset = () => {
      setRoundResults(null);
      setLiveEvents([]);
      setLiveScore({ home: 0, away: 0 });
      setClockMinute(0);
      setActiveUserMatch(null);
    };

    // Final é jogo único (2 times = 1 partida só) — sem jogo de volta, a
    // própria "ida" já decide tudo (no empate, pênaltis na hora).
    const isFinal = currentCupRound.matches.length === 1;

    if (cupLeg === 1 && !isFinal) {
      // Salvar resultados do jogo de ida e preparar jogo de volta
      const leg1Res = roundResults || [];
      const leg2Matches = currentCupRound.matches.map(m => ({ homeId: m.awayId, awayId: m.homeId }));
      // `results` ainda guarda o resultado do jogo de ida (o tick() grava ali
      // toda vez que uma rodada termina, ida ou volta) — sem limpar aqui, o
      // chaveamento tratava esse resultado antigo como se já fosse o jogo de
      // volta enquanto ele ainda estava rolando, e como agregado = ida+ida
      // (soma comutativa), o placar sempre dava empate por matemática.
      setCupRounds(prev => prev.map((r, i) => i === cupRoundIdx ? { ...r, leg1Results: leg1Res, results: [] } : r));
      setFixtures(f => [...f, leg2Matches]);
      setCupLeg(2);
      setCurrentRound(next);
      reset();
      return;
    }

    {
      // Leg 2 (ou a final de jogo único, que nunca sai do cupLeg 1) — calcular vencedores
      const leg1Res = isFinal ? [] : (currentCupRound.leg1Results || []);
      const leg2Res = roundResults || [];
      // Use pre-computed penalty results from tick if available
      const preComputedPenalties = currentCupRound.penaltyResults || [];
      // Pênaltis resolvidos aqui na hora (fase sem o usuário, sem nada
      // pré-computado) — precisam ser gravados na fase pro chaveamento.
      const latePenalties = [];

      const aggregateWinners = currentCupRound.matches.map((match, i) => {
        const l2 = leg2Res[i] || { homeGoals: 0, awayGoals: 0 };
        let aggA, aggB;
        if (isFinal) {
          // Jogo único: o placar da própria partida já é o agregado (sem
          // inversão de mando, já que não existe volta pra somar).
          aggA = l2.homeGoals;
          aggB = l2.awayGoals;
        } else {
          const l1 = leg1Res[i] || { homeGoals: 0, awayGoals: 0 };
          // leg1 home = match.homeId, leg2 home = match.awayId (invertido)
          aggA = l1.homeGoals + l2.awayGoals;
          aggB = l1.awayGoals + l2.homeGoals;
        }
        if (aggA !== aggB) return aggA > aggB ? match.homeId : match.awayId;
        // Empate no agregado (regra do gol fora foi extinta) — pênaltis
        // usar resultado pré-computado (já calculado no tick com a mesma seed) ou simular como fallback
        const precomputed = preComputedPenalties.find(pr => pr.matchIdx === i);
        if (precomputed) return precomputed.winner;
        const penRand = matchPrng(roomSnap?.seed, `${cupRoundIdx}-${cupLeg}-pen`, match.homeId, match.awayId);
        const pen = simulatePenalties(match.homeId, match.awayId, leagueTeams, penRand);
        // Guarda também quando cai no fallback, senão o chaveamento fica sem
        // saber quem passou nesse confronto (bloco sem dourado, linha apagada).
        latePenalties.push({ matchIdx: i, ...pen });
        return pen.winner;
      });

      const nextMatches = [];
      for (let i = 0; i + 1 < aggregateWinners.length; i += 2)
        nextMatches.push({ homeId: aggregateWinners[i], awayId: aggregateWinners[i + 1] });

      // Grava na fase os pênaltis resolvidos agora — é o que faz o chaveamento
      // saber quem passou num agregado empatado.
      const patchPens = (list) => (latePenalties.length === 0 ? list : list.map((r, i) => i === cupRoundIdx
        ? { ...r, penaltyResults: [...(r.penaltyResults || []), ...latePenalties] }
        : r));

      if (nextMatches.length === 0) {
        const championId = aggregateWinners[0] || null;
        setCupRounds(prev => patchPens(prev));
        setCupWinnerId(championId);
        applySeasonAwards(championId);
        // Fecho da Copa no próprio chaveamento: o campeão sobe pro bloco da
        // final com o troféu. A tela de resultado só entra depois que o
        // usuário sai daqui (ver `resultsAfterBracketRef`).
        resultsAfterBracketRef.current = true;
        setBracketAdvance({ championId });
        return;
      }

      const nextRoundName = CUP_ROUND_NAMES[cupRoundIdx + 1] || 'Final';
      const newRound = { name: nextRoundName, matches: nextMatches, leg1Results: [], results: [] };

      setCupRounds(prev => [...patchPens(prev), newRound]);
      setFixtures(f => [...f, nextMatches]);
      // Valor absoluto em vez de `r => r + 1`: o índice da fase é derivado do
      // que já sabemos aqui, então ele não depende da ordem da fila e não
      // anda duas vezes se algo disparar o avanço mais de uma vez.
      setCupRoundIdx(cupRoundIdx + 1);
      setCupLeg(1);
      setCurrentRound(next);
      reset();
      // Fase decidida: abre o chaveamento com os classificados subindo pros
      // blocos novos. Só acontece na virada de FASE — de ida pra volta nada
      // se classifica, então não faz sentido interromper o jogo ali.
      setBracketAdvance({ intoRoundIdx: cupRoundIdx + 1, winnerIds: aggregateWinners });
    }
  }, [currentRound, fixtures, gameMode, cupRounds, cupRoundIdx, cupLeg, roundResults, leagueTeams, myTeamId, roomSnap?.seed, leagueTable, scorers, assisters, promotionTie, myDivision, isDuel]);

  // Sai da transição do chaveamento. Na final é aqui que a tela de resultado
  // finalmente entra — o troféu no chaveamento vem primeiro.
  const dismissBracketAdvance = useCallback(() => {
    setBracketAdvance(null);
    if (resultsAfterBracketRef.current) {
      resultsAfterBracketRef.current = false;
      setPhase('results');
    }
  }, []);

  // No modo automático ninguém fecha o chaveamento — ele se fecha sozinho
  // depois de dar tempo de ver quem subiu, igual ao resumo da partida.
  useEffect(() => {
    if (!bracketAdvance || simMode !== 'auto') return;
    const t = setTimeout(dismissBracketAdvance, BRACKET_ADVANCE_AUTO_MS);
    return () => clearTimeout(t);
  }, [bracketAdvance, simMode, dismissBracketAdvance]);

  // Mantém refs atualizadas para os efeitos de auto não ficarem com closures velhas
  useEffect(() => { startRoundRef.current = startRound; }, [startRound]);
  useEffect(() => { goNextRoundRef.current = goNextRound; }, [goNextRound]);

  // Auto-save to localStorage
  useEffect(() => {
    // Estar na home NÃO apaga o save — só para de escrever nele. Isso é o
    // que permite "voltar ao menu" sem perder o jogo: quem apaga de
    // propósito é só restart() (jogar de novo / confirmar um jogo novo por
    // cima de um save existente), nunca só passar pela tela inicial.
    if (phase === 'intro' || phase === 'welcome') return;
    if (multiPhase || roomSnap) return; // don't persist multiplayer sessions
    // Supercopa do Brasil usa os MESMOS estados (pitch, leagueTeams,
    // fixtures...) de uma carreira normal — gravar aqui durante o desafio
    // sobrescreveria o save de uma carreira de verdade que já estava rolando
    // antes de abrir a Supercopa. Como o desafio nunca é retomável entre
    // sessões (1x por dia, sem "Continuar"), não custa nada não persistir.
    if (isDailyChallenge || isLinkChallenge || linkCreate) return;
    try {
      const save = {
        phase, formationKey, customFormation, pitchSlots, pitch, usedTeamIds, skipsLeft, log, captainSlot,
        gameMode, livreTeamIds, livreTournament, myTeamName, myTeamBadge, myTeamColor, myTeamCoach, myTeamCity, myTeamLogo,
        leagueTeams, leagueTable, fixtures, currentRound, roundHistory,
        cupRounds, cupRoundIdx, cupLeg, userInCup, eliminationRoundName, cupWinnerId,
        matchHistory, scorers, assisters, cleanSheets, seasonRatings, cardCounts, redCards, suspensions, injuries, teamForm, seasonAwards,
        myDivision, otherDivision, divisionMove, promotionTie,
        isDailyChallenge, dailyOpponent,
        // Sem isso, um reload no meio de uma temporada do Brasileirão Atual
        // (isSerieAtual só em memória) voltava sem saber que era esse modo —
        // fixtures/leagueTeams restauravam certo, mas a tela perdia o botão
        // "Escalação" e qualquer coisa que dependa de isSerieAtual, dando a
        // impressão de ter caído de volta no Brasileirão normal.
        isSerieAtual, serieAtualTeamId, activeMission,
        // Sem persistir isso, um reload no meio de um "Mercado de
        // transferências" (phase='squad', isTransferSeason=true só em
        // memória) voltava com a flag em false — o confirm do Squad então
        // chamava startSeason() em vez de newSeason(), o que reseta
        // myDivision pra 'A' e descarta silenciosamente uma queda pra Série B.
        isTransferSeason,
        seasonYear, isMidWindow, midWindowUsedYear, dynastyLog,
      };
      localStorage.setItem('brl_save', JSON.stringify(save));
    } catch (e) { }
  }, [phase, fixtures, currentRound, roundHistory, leagueTable, cupRounds, matchHistory, pitch, roundResults, cardCounts, redCards, suspensions, injuries, teamForm, seasonAwards, myDivision, otherDivision, divisionMove, promotionTie, isDailyChallenge, dailyOpponent, isSerieAtual, serieAtualTeamId, activeMission, isTransferSeason, seasonYear, isMidWindow, midWindowUsedYear, dynastyLog, formationKey, customFormation, captainSlot]);

  // Dispara a ação quando simMode muda ou rodada termina/começa
  useEffect(() => {
    setAutoCountdown(null);
    autoActionRef.current = null;
    if (simMode !== 'auto' || phase !== 'playing') return;
    // Pênaltis abertos: não inicia o avanço automático (senão ele conta 3s e
    // declara campeão por cima do modal que o usuário ainda está vendo).
    if (penaltyPhase) return;
    // Resumo da partida aberto: mesma lógica — não avança sozinho por cima
    // do resumo/notas que acabou de aparecer, senão a próxima rodada já
    // começa a rolar com o modal antigo ainda na tela.
    if (showMatchSummary) return;
    // Chaveamento em transição: mesma regra — não começa a próxima fase por
    // cima dos classificados ainda subindo na tela.
    if (bracketAdvance) return;
    if (roundResults !== null && !isSimulating) {
      autoActionRef.current = 'nextRound';
      setAutoCountdown(3);
    } else if (roundResults === null && !isSimulating) {
      autoActionRef.current = 'startRound';
      setAutoCountdown(3);
    }
  }, [simMode, phase, roundResults, isSimulating, penaltyPhase, showMatchSummary, bracketAdvance]);

  // ...e no modo automático ninguém clica em "Continuar" pra fechar esse
  // resumo. O efeito acima desistia de avançar enquanto ele estivesse aberto,
  // e como o resumo aparece DEPOIS de toda partida do usuário, o modo Auto
  // jogava a primeira rodada e travava pra sempre esperando um clique que
  // nunca vinha. Aqui o resumo se fecha sozinho — tempo suficiente pra ver as
  // notas, e aí o avanço automático destrava naturalmente.
  useEffect(() => {
    if (!showMatchSummary || simMode !== 'auto' || phase !== 'playing') return;
    const t = setTimeout(() => setShowMatchSummary(false), MATCH_SUMMARY_AUTO_MS);
    return () => clearTimeout(t);
  }, [showMatchSummary, simMode, phase]);

  // Modo automático: assim que uma rodada termina, abre o calendário e anda
  // os dias até a data da próxima rodada — é o "tempo passando" entre uma
  // partida e outra. Fecha sozinho antes do próximo jogo começar (o avanço
  // em si continua sendo o auto-advance que já existia, isso aqui é só a
  // camada visual).
  useEffect(() => {
    if (simMode !== 'auto' || gameMode !== 'brasileirao' || phase !== 'playing') return;
    if (roundResults === null || isSimulating || fastSimActive) return;
    const from = seasonDates[currentRound];
    const to = seasonDates[currentRound + 1];
    if (!from || !to) return;
    let cancelled = false;
    (async () => {
      setShowCalendar(true);
      let cursor = from;
      calendarCursorRef.current = from;
      setCalendarCursor(from);
      while (cursor < to && !cancelled) {
        cursor = addDays(cursor, 1);
        calendarCursorRef.current = cursor;
        setCalendarCursor(cursor);
        await delay(CALENDAR_EMPTY_DAY_MS / calendarSpeedRef.current);
      }
      if (!cancelled) {
        await delay(400);
        setShowCalendar(false);
      }
    })();
    return () => { cancelled = true; };
  }, [simMode, gameMode, phase, roundResults, isSimulating, fastSimActive, currentRound, seasonDates]);

  // Tique do contador regressivo
  useEffect(() => {
    if (autoCountdown === null) return;
    if (autoCountdown === 0) {
      const action = autoActionRef.current;
      autoActionRef.current = null;
      setAutoCountdown(null);
      if (action === 'nextRound') goNextRoundRef.current?.();
      else if (action === 'startRound') startRoundRef.current?.();
      return;
    }
    const t = setTimeout(() => setAutoCountdown(c => (c !== null && c > 0 ? c - 1 : null)), 1000);
    return () => clearTimeout(t);
  }, [autoCountdown]);

  const restart = () => {
    // Sai do registro público de salas na hora (não espera os 45s de TTL) —
    // só o líder tem uma sala publicada; pra convidado ou fora do multiplayer
    // `isLeader`/`roomCode` não batem os dois e isso vira um no-op.
    if (isLeader && roomCode) { api.closeRoom(roomCode).catch(() => { }); }
    try { localStorage.removeItem('brl_save'); } catch { }
    if (timerRef.current) clearTimeout(timerRef.current);
    if (clockRef.current) clearTimeout(clockRef.current);
    // destrói peer se estava no multiplayer
    if (peerRef.current) { try { peerRef.current.destroy(); } catch { } peerRef.current = null; }
    connsRef.current = {};
    leaderConnRef.current = null;
    setMultiPhase(null);
    setRoomCode('');
    setRoomSnap(null);
    setIsLeader(false);
    setJoinInput('');
    setPhase('intro');
    setSavedPhase(null);
    setMyDivision('A');
    setOtherDivision(null);
    setDivisionMove(null);
    setPromotionTie(null);
    setIsDailyChallenge(false);
    setDailyOpponent(null);
    setIsSerieAtual(false);
    setSerieAtualTeamId(null);
    setActiveMission(null);
    setShowLineupEditor(false);
    setShowFormationSwap(false);
    // Sem isso, abandonar um "Mercado de transferências" (isTransferSeason
    // vira true em confirmTransferReleases, só volta a false dentro de
    // newSeason) por aqui deixava a flag presa em true — a PRÓXIMA carreira
    // do zero então escondia "Voltar"/"Redo" na tela de escalação (Squad),
    // que ficam ocultos de propósito só durante um mercado de verdade.
    setIsTransferSeason(false);
    setFormationKey(null);
    setPitchSlots([]);
    setPitch({});
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    // Modo Livre é config de UMA carreira/draft — sem isso, os 16 times
    // escolhidos ficavam restringindo o sorteio de TODA carreira seguinte,
    // mesmo depois de escolher Brasileirão/Copa "normal" de novo.
    setLivreTeamIds(null);
    setLivreTournament(null);
    setIsMidWindow(false);
    setMidWindowUsedYear(null);
    setDynastyLog([]);
    setLog([]);
    setRolledTeam(null);
    setIsRolling(false);
    setRollingPreview(null);
    setSelectedPlayer(null);
    setRepositioningSlot(null);
    setCaptainSlot(null);
    setIsPaused(false);
    setShowSubPanel(false);
    setSubSelectStarter(null);
    setForcedSubReason(null);
    setLiveLineup(null);
    setPenaltyPhase(null);
    isPausedRef.current = false;
    tickFnRef.current = null;
    liveLineupRef.current = null;
    setLeagueTeams([]);
    setLeagueTable([]);
    setFixtures([]);
    setCurrentRound(0);
    setClockMinute(0);
    setIsSimulating(false);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setRoundResults(null);
    setActiveUserMatch(null);
    setCupRounds([]);
    setCupRoundIdx(0);
    setCupLeg(1);
    setUserInCup(true);
    setEliminationRoundName(null);
    setCupWinnerId(null);
    setBracketAdvance(null);
    resultsAfterBracketRef.current = false;
    setMatchHistory([]);
    setRoundHistory({});
    setCalendarCursor(null);
    calendarCursorRef.current = null;
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm({});
    setSeasonAwards([]);
    setChatMessages([]);
    setViewingTeam(null);
  };

  // "Voltar à home" ao SAIR da Supercopa do Brasil (tela de resultado do
  // Desafio do Dia) — de propósito NÃO é o restart() acima. restart() apaga
  // o `brl_save` do disco incondicionalmente; como o autosave já pula
  // enquanto isDailyChallenge é true (ver efeito de autosave), o disco ainda
  // guarda intacta uma eventual carreira real que já estava rolando antes de
  // abrir o desafio — só que a MEMÓRIA (pitch, leagueTeams, fixtures...)
  // ainda está com os dados da Supercopa que acabou de terminar. Recarregar
  // a página é o jeito seguro de re-hidratar esse estado a partir do disco
  // sem duplicar à mão a lógica inteira de restauração do save.
  const exitDailyChallenge = () => {
    window.location.reload();
  };

  // Sair do multiplayer (lobby, sala esperando, ou fim de uma temporada com
  // amigos) — de propósito NÃO é o restart() acima, pelo mesmo motivo do
  // exitDailyChallenge: o autosave já pula a sessão multiplayer inteira
  // (`if (multiPhase || roomSnap) return;`), então uma carreira solo real
  // que já estava salva antes de entrar na sala nunca foi tocada no disco.
  // restart() apagaria esse save de qualquer jeito (é incondicional), sem
  // nenhum aviso disso nos dois lugares que chamavam ele aqui (o "Sair da
  // sala" da tela de lobby nem tinha confirmação nenhuma). Fecha a sala/peer
  // igual restart() faz, e recarrega em vez de tentar restaurar o estado da
  // carreira solo à mão.
  const leaveMultiplayer = () => {
    if (isLeader && roomCode) { api.closeRoom(roomCode).catch(() => { }); }
    if (peerRef.current) { try { peerRef.current.destroy(); } catch { } peerRef.current = null; }
    window.location.reload();
  };

  // Revanche com o mesmo grupo — só o líder chama isso (é quem manda no
  // roomSnap; um convidado só manda `update` pro líder, nunca muta a sala
  // direto). Devolve a sala pra fase 'lobby' igual uma sala recém-criada:
  // mesma identidade (nome/cor/emblema/técnico/cidade) de cada humano, mas
  // sem elenco/prontidão da partida que acabou de terminar, e sem os times
  // de IA que preenchiam a sala (o próximo `multiLeaderStart` sorteia um
  // lote novo do tamanho certo pra quem sobrou). O broadcast do snap com
  // phase:'lobby' é o que faz o efeito abaixo levar TODOS os peers (líder
  // incluso) de volta pra RoomScreen sozinho.
  const multiLeaderRematch = () => {
    setRoomSnap(prev => {
      if (!prev) return prev;
      const players = {};
      Object.entries(prev.players).forEach(([pid, p]) => {
        if (p.isAI) return;
        players[pid] = { name: p.name, color: p.color, logo: p.logo || null, coach: p.coach || '', city: p.city || '', ready: false, pitch: null, ovr: 0 };
      });
      const next = { ...prev, phase: 'lobby', players, seed: null };
      leaderBroadcast({ type: 'snap', snap: next });
      return next;
    });
  };

  // Descrição curta de uma fase salva, pro botão "Continuar" na home e (se
  // um dia precisar) qualquer outro lugar que queira dizer onde a pessoa
  // parou. `p` é a fase (não necessariamente a `phase` atual — o botão
  // "Continuar" descreve `savedPhase` enquanto a tela ainda está em 'intro').
  const describePhase = (p) => {
    if (!p || p === 'intro' || p === 'results') return null;
    if (isDailyChallenge) return 'a Supercopa do Brasil';
    if (isLinkChallenge || linkCreate) return null;
    if (p === 'playing') {
      if (gameMode === 'copa') return CUP_ROUND_NAMES[cupRoundIdx] || 'Copa do Brasil';
      if (isSerieAtual) return `${activeMission ? `Desafio do dia (${activeMission.verb.toLowerCase()})` : 'Brasileirão Atual'} · Rodada ${currentRound + 1} de ${fixtures.length}`;
      if (gameMode === 'serieab') {
        if (promotionTie?.leg) return `Mata-mata de Acesso · Série ${myDivision}`;
        return `Rodada ${currentRound + 1} de 38 · Série ${myDivision}`;
      }
      return `Rodada ${currentRound + 1} de ${fixtures.length}`;
    }
    if (p === 'transfer') return 'o mercado de transferências';
    return 'a escalação do seu time'; // formation / draft / squad
  };

  // "Voltar ao menu" (título do cabeçalho) por si só NUNCA apaga nada — só
  // troca a tela pra home, deixando o jogo intacto em memória e no save,
  // pronto pra retomar pelo botão "Continuar". Antes disso ser assim, um
  // clique nesse título (visível o tempo todo, inclusive no meio de uma
  // partida) chamava restart() na hora e apagava a temporada sem avisar.
  // A única coisa que realmente precisa de confirmação aqui é sair de uma
  // sala multiplayer com gente de verdade esperando do outro lado — não há
  // "save" nenhum em risco no solo, só a pergunta de ficar ou sair da sala.
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const requestGoHome = () => {
    if (roomSnap) { setShowLeaveConfirm(true); return; }
    if (phase === 'intro') return;
    // Pausa a simulação/animação em andamento antes de sair — sem isso o
    // relógio da partida ou a animação do draft continuavam rodando em
    // segundo plano enquanto a pessoa via a home, e ao voltar o estado
    // estaria fora de sincronia com o que apareceu na tela.
    if (timerRef.current) clearTimeout(timerRef.current);
    if (clockRef.current) clearTimeout(clockRef.current);
    isPausedRef.current = true;
    setIsPaused(true);
    // Guarda a fase atual pra reaparecer o botão "Continuar" na home — sem
    // isso, só o save do MOUNT original (savedPhase inicial) alimentava o
    // botão; depois de usá-lo uma vez (continueSavedGame zera savedPhase),
    // "voltar ao menu" de novo mostrava a home sem nenhum jeito de retomar.
    setSavedPhase(phase);
    setPhase('intro');
  };

  // Retoma exatamente de onde parou — todo o estado (pitch, fixtures,
  // rodada, tabela etc.) já está carregado desde o mount a partir do save;
  // só falta trocar a fase visível de volta.
  const continueSavedGame = () => {
    const p = savedPhase;
    setSavedPhase(null);
    setPhase(p);
  };

  // Começar um jogo novo por cima de um save existente pede confirmação — é
  // a outra ponta do mesmo cuidado do "voltar ao menu": o botão mais visível
  // da home ("Escolher formação") não pode apagar uma temporada em
  // andamento com um clique só. Reaproveita restart() (que já zera TUDO
  // direito, inclusive coisas que um `setPhase` sozinho deixaria penduradas
  // de antes — cartões, lesões, histórico da temporada anterior) e, na
  // sequência síncrona, já avança pra 'formation': as duas chamadas de
  // setPhase são batelhadas pelo React, então a tela nunca chega a piscar
  // em 'intro'.
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);
  // Times do Modo Livre do jogo que está começando. restart() zera
  // livreTeamIds (de propósito — ver comentário lá), então quem inicia pelo
  // Modo Livre reaplica a escolha depois de zerar o save antigo.
  const startingLivreRef = useRef(null);
  const goToFormationPicker = (livreIds = null, tournament = null) => {
    trackStartMatch(Array.isArray(livreIds) ? 'livre' : (startModeRef.current || gameMode));
    startingLivreRef.current = Array.isArray(livreIds) ? { ids: livreIds, tournament } : null;
    // Só pede confirmação se há algo pra retomar. Jogo que já terminou
    // (savedPhase 'results') não tem "Continuar" — o aviso saía com o nome da
    // etapa em branco ("partida salva em ."). Nesse caso zera e segue direto.
    if (savedPhase && describePhase(savedPhase)) { setShowOverwriteConfirm(true); return; }
    if (savedPhase) { restart(); setSavedPhase(null); }
    if (startingLivreRef.current) { setLivreTeamIds(startingLivreRef.current.ids); setLivreTournament(startingLivreRef.current.tournament); }
    setPhase('formation');
  };
  const confirmNewGameOverSave = () => {
    setShowOverwriteConfirm(false);
    restart();
    if (startingLivreRef.current) { setLivreTeamIds(startingLivreRef.current.ids); setLivreTournament(startingLivreRef.current.tournament); }
    setPhase('formation');
  };
  // Modo Livre: os times escolhidos (2 a 16) só definem o sorteio do draft
  // (rodízio, ver draftCandidates). O campeonato é o Brasileirão Lendário de
  // sempre: o seu time e 19 adversários sorteados do acervo inteiro.
  const startLivre = (ids) => {
    setLivreTeamIds(ids);
    setLivreTournament(null);
    setGameMode('serieab');
    setShowLivrePicker(false);
    goToFormationPicker(ids, null);
    trackEvent('livre_started', { teams: ids.length });
  };

  // Nova temporada com o mesmo elenco
  const newSeason = useCallback(() => {
    // Dinastia: guarda como foi a temporada que acabou antes de zerar tudo.
    {
      const isCopa = gameMode === 'copa';
      const pos = isCopa ? null : (leagueTable.findIndex(t => t.id === myTeamId) + 1 || null);
      const entry = {
        year: seasonYear, mode: gameMode,
        division: gameMode === 'serieab' ? myDivision : null,
        pos, pts: isCopa ? null : (leagueTable.find(t => t.id === myTeamId)?.pts ?? null),
        champion: isCopa ? cupWinnerId === myTeamId : pos === 1,
        stage: isCopa ? (cupWinnerId === myTeamId ? 'Campeão' : eliminationRoundName === 'Final' ? 'Vice' : (eliminationRoundName || null)) : null,
      };
      setDynastyLog(prev => [...prev, entry].slice(-30));
    }
    setIsTransferSeason(false);
    setIsMidWindow(false);
    setSeasonYear(y => y + 1);
    const pitchWithCaptain = captainSlot && pitch[captainSlot]
      ? { ...pitch, [captainSlot]: { ...pitch[captainSlot], ovr: pitch[captainSlot].ovr + 2, isCaptain: true } }
      : pitch;
    const userOvr = teamStrength(pitchWithCaptain);
    const userPlayers = partitionStartersFirst(Object.values(pitchWithCaptain));

    setClockMinute(0);
    setIsSimulating(false);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setRoundResults(null);
    setActiveUserMatch(null);
    setCupRounds([]);
    setCupRoundIdx(0);
    setCupLeg(1);
    setUserInCup(true);
    setEliminationRoundName(null);
    setCupWinnerId(null);
    setBracketAdvance(null);
    resultsAfterBracketRef.current = false;
    setMatchHistory([]);
    setRoundHistory({});
    setCalendarCursor(null);
    calendarCursorRef.current = null;
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm({});
    setSeasonAwards([]);

    const neededAI = (gameMode === 'brasileirao' || gameMode === 'serieab') ? 19 : 31;
    const opps = buildSeasonOpponents(neededAI);

    const myTeamObj = { id: MY_TEAM_ID, label: myTeamName || 'Meu Time', badge: myTeamBadge, color: myTeamColor, logo: myTeamLogo, clubLogo: myTeamLogo || null, club: clubFromLogo(myTeamLogo), ovr: userOvr, players: userPlayers };
    const allTeams = [myTeamObj, ...opps];
    setLeagueTeams(allTeams);

    if (gameMode === 'brasileirao' || gameMode === 'serieab') {
      // Embaralha só a ordem passada pro gerador de tabela: o método do
      // círculo mantém o índice 0 fixo, então a POSIÇÃO no array determina em
      // que rodada cada dupla se enfrenta. Com o time do usuário sempre no
      // índice 0, o padrão de adversários saía idêntico toda temporada.
      const rounds = buildLeagueFixtures(allTeams.map(t => t.id));
      const table = allTeams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 }));
      setFixtures(rounds);
      setLeagueTable(table);
      setCurrentRound(0);
      if (gameMode === 'serieab') {
        // Aplica o resultado da temporada que acabou de terminar ANTES de
        // sortear a próxima — é isso que faz a promoção/rebaixamento
        // persistir de uma temporada pra outra, mesmo os adversários sendo
        // sorteados de novo (não tem "elenco fixo" de IA nesse jogo).
        setMyDivision(prev => divisionMove === 'promoted' ? 'A' : divisionMove === 'relegated' ? 'B' : prev);
        setOtherDivision(buildMirrorDivision(difficulty, 19));
        setDivisionMove(null);
        setPromotionTie(null);
      }
    } else {
      const firstMatches = generateCupFirstRound(allTeams.map(t => t.id));
      const firstRound = { name: CUP_ROUND_NAMES[0], matches: firstMatches, leg1Results: [], results: [] };
      setCupRounds([firstRound]);
      setCupRoundIdx(0);
      setCupLeg(1);
      setFixtures([firstMatches]);
      setCurrentRound(0);
      setLeagueTable([]);
    }
    setPhase('playing');
  }, [pitch, captainSlot, gameMode, myTeamName, myTeamBadge, myTeamColor, myTeamLogo, difficulty, divisionMove, leagueTable, seasonYear, myTeamId, myDivision, cupWinnerId, eliminationRoundName, livreTournament, livreTeamIds]);

  // Simula todas as fases restantes da Copa até o campeão (usuário eliminado)
  // ── MULTIPLAYER (PeerJS) ──────────────────────────────────────────────────
  // Helpers para broadcast / envio de mensagem
  const leaderBroadcast = (msg) => {
    Object.values(connsRef.current).forEach(c => { try { c.send(msg); } catch { } });
  };

  const leaderApplySnap = (snap) => {
    setRoomSnap({ ...snap });
    leaderBroadcast({ type: 'snap', snap });
  };

  // Chat/reações da sala — topologia estrela via líder (igual ao resto do
  // multiplayer): quem manda NÃO adiciona localmente na hora, só quando a
  // mensagem "volta" pelo líder (que ecoa pra todos, inclusive quem mandou).
  // O líder é exceção: como não tem conexão consigo mesmo, adiciona na hora
  // além de retransmitir. Isso evita mensagem duplicada sem precisar de id.
  const addLocalChatMessage = (msg) => setChatMessages(prev => [...prev.slice(-49), msg]);
  const sendChatPayload = (msg) => {
    if (isLeader) { addLocalChatMessage(msg); leaderBroadcast(msg); }
    else leaderConnRef.current?.send(msg);
  };
  const sendChatMessage = (text) => {
    const trimmed = (text || '').trim().slice(0, 200);
    if (!trimmed) return;
    sendChatPayload({ type: 'chat', pid: MY_PID, name: myTeamName || 'Você', text: trimmed, ts: Date.now() });
  };
  const sendReaction = (emoji) => {
    sendChatPayload({ type: 'reaction', pid: MY_PID, name: myTeamName || 'Você', emoji, ts: Date.now() });
  };

  const multiUpdateMyTeam = (fields) => {
    if (isLeader) {
      setRoomSnap(prev => {
        if (!prev) return prev;
        // Brasileirão Atual: dois jogadores não podem escolher o mesmo time
        // real — se alguém já reivindicou esse clube (inclusive eu mesmo,
        // numa corrida rara), ignora a atualização em vez de deixar dois
        // peers com o mesmo id de clube (quebraria fixtures/leagueTeams).
        if (fields.serieAtualTeamId && claimedByAnotherPlayer(prev.players, MY_PID, fields.serieAtualTeamId)) {
          return prev;
        }
        const next = { ...prev, players: { ...prev.players, [MY_PID]: { ...prev.players[MY_PID], ...fields } } };
        leaderBroadcast({ type: 'snap', snap: next });
        return next;
      });
    } else {
      leaderConnRef.current?.send({ type: 'update', pid: MY_PID, fields });
    }
  };

  const multiSetReady = () => multiUpdateMyTeam({ ready: true });

  const multiLeaderStart = () => {
    setRoomSnap(prev => {
      if (!prev) return prev;
      // Brasileirão Atual: não preenche vaga nenhuma com IA aqui — a "IA" desse
      // modo é cada um dos 20 clubes reais que ninguém escolheu, decidido só
      // depois (na fase 'simulation'), não um número fixo de vagas da sala.
      if (prev.gameMode === 'atual2026' || prev.gameMode === 'duelo') {
        const next = { ...prev, phase: 'team-setup' };
        leaderBroadcast({ type: 'snap', snap: next });
        return next;
      }
      const maxSlots = prev.gameMode === 'copa' ? 32 : 20;
      const humanCount = Object.keys(prev.players).length;
      const needed = Math.max(0, maxSlots - humanCount);
      const aiPlayers = {};
      if (needed > 0) {
        const shuffled = shuffle2(TEAMS).slice(0, needed);
        shuffled.forEach((t, i) => {
          const pp = t.players.map((pl, j) => ({ ...pl, club: t.club, year: t.year, nat: pl.nat || 'BRA', isBench: j >= 11 }));
          aiPlayers[`ai_${i}`] = {
            name: t.label, color: (t.colors && t.colors.p) || 'var(--muted)', logo: CLUB_LOGOS[t.club] || null,
            coach: t.coach || '', city: '', ready: true, formationReady: true, isAI: true, club: t.club,
            pitch: Object.fromEntries(pp.map((p, j) => [j, p])),
            ovr: teamStrength(Object.fromEntries(pp.map((p, j) => [j, p]))),
          };
        });
      }
      // 'team-setup' agora é só a fase 1 (cada humano escolhe a formação, sem
      // pressão de tempo — ver efeito "avança pra roster-draft" mais abaixo,
      // que troca a sala pra fase 2 sozinho assim que todo humano tiver
      // formationReady). IA já nasce pronta nas duas fases, não passa por
      // nenhuma delas de verdade.
      const next = {
        ...prev, phase: 'team-setup',
        players: { ...prev.players, ...aiPlayers },
      };
      leaderBroadcast({ type: 'snap', snap: next });
      return next;
    });
  };

  const multiLeaderSimulate = () => {
    const seed = Math.floor(Math.random() * 2147483647);
    setRoomSnap(prev => {
      if (!prev) return prev;
      const next = { ...prev, phase: 'simulation', seed };
      leaderBroadcast({ type: 'snap', snap: next });
      return next;
    });
  };

  // `opts` (Fase 6, partida rápida): { gameMode, quick } — sem isso usa o
  // modo escolhido no lobby (multiGameMode), como sempre.
  const multiCreateRoom = async (attemptsLeft = 5, opts = {}) => {
    if (attemptsLeft === 5) {
      if (multiConnectingRef.current) return; // evita Peer duplicado em duplo-toque antes do re-render
      multiConnectingRef.current = true;
    }
    setMultiConnecting(true);
    setMultiError('');
    const code = generateRoomCode();
    let peer;
    try {
      peer = new Peer(code, await peerOptions());
      peerRef.current = peer;
    } catch (e) {
      multiConnectingRef.current = false;
      setMultiConnecting(false);
      setMultiError('Erro ao criar conexão: ' + e.message);
      return;
    }

    const timeout = setTimeout(() => {
      multiConnectingRef.current = false;
      setMultiConnecting(false);
      setMultiError('Tempo esgotado — sem resposta do servidor de conexão. Verifique sua internet.');
      try { peer.destroy(); } catch { }
    }, MULTI_CONNECT_TIMEOUT_MS);

    peer.on('open', (id) => {
      clearTimeout(timeout);
      multiConnectingRef.current = false;
      setMultiConnecting(false);
      setIsLeader(true);
      setRoomCode(id.toUpperCase());
      const initialSnap = {
        gameMode: opts.gameMode || multiGameMode,
        quick: !!opts.quick,
        quickOpenedAt: opts.quick ? Date.now() : null,
        phase: 'lobby',
        leaderId: MY_PID,
        leaderPeerId: id,
        seed: null,
        players: {
          [MY_PID]: { name: myTeamName || 'Meu Time', color: myTeamColor, logo: myTeamLogo || null, coach: myTeamCoach || '', city: myTeamCity || '', ready: false, pitch: null, ovr: 0 }
        }
      };
      setRoomSnap(initialSnap);
      setMultiPhase('room');
      setChatMessages([]);
      trackEvent('multiplayer_room_created', { game_mode: opts.gameMode || multiGameMode, quick: !!opts.quick });
    });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        connsRef.current[conn.peer] = conn;
        // envia snapshot atual via ref para evitar stale closure
        setRoomSnap(current => { conn.send({ type: 'snap', snap: current }); return current; });
      });
      conn.on('data', (msg) => {
        if (msg.type === 'join') {
          conn._pid = msg.pid; // lembra qual jogador da sala esta conexão representa (p/ limpeza ao desconectar)
          setRoomSnap(prev => {
            if (!prev) return prev;
            const maxP = prev.gameMode === 'copa' ? 32 : prev.gameMode === 'duelo' ? 2 : 20;
            if (Object.keys(prev.players).length >= maxP) { conn.send({ type: 'error', msg: 'Sala cheia!' }); return prev; }
            const next = { ...prev, players: { ...prev.players, [msg.pid]: { name: msg.name, color: msg.color, logo: msg.logo || null, coach: msg.coach || '', city: msg.city || '', ready: false, pitch: null, ovr: 0 } } };
            leaderBroadcast({ type: 'snap', snap: next });
            return next;
          });
        }
        if (msg.type === 'update') {
          setRoomSnap(prev => {
            if (!prev) return prev;
            if (msg.fields.serieAtualTeamId && claimedByAnotherPlayer(prev.players, msg.pid, msg.fields.serieAtualTeamId)) {
              conn.send({ type: 'error', msg: 'Esse time já foi escolhido por outro jogador da sala.' });
              return prev;
            }
            const next = { ...prev, players: { ...prev.players, [msg.pid]: { ...(prev.players[msg.pid] || {}), ...msg.fields } } };
            leaderBroadcast({ type: 'snap', snap: next });
            return next;
          });
        }
        if (msg.type === 'chat' || msg.type === 'reaction') {
          addLocalChatMessage(msg);
          leaderBroadcast(msg);
        }
      });
      conn.on('close', () => {
        delete connsRef.current[conn.peer];
        // Remove o jogador que caiu enquanto ainda estava no lobby/draft, pra não travar o "todos prontos"
        // pra sempre. Depois que a simulação já começou, mantemos o time dele (já entrou nos confrontos).
        if (conn._pid) {
          setRoomSnap(prev => {
            if (!prev || (prev.phase !== 'lobby' && prev.phase !== 'team-setup')) return prev;
            if (!prev.players[conn._pid]) return prev;
            const players = { ...prev.players };
            delete players[conn._pid];
            const next = { ...prev, players };
            leaderBroadcast({ type: 'snap', snap: next });
            return next;
          });
        }
      });
    });

    peer.on('error', (e) => {
      if (e.type === 'unavailable-id' && attemptsLeft > 0) {
        clearTimeout(timeout);
        try { peer.destroy(); } catch { }
        multiCreateRoom(attemptsLeft - 1, opts);
        return;
      }
      clearTimeout(timeout);
      multiConnectingRef.current = false;
      setMultiConnecting(false);
      setMultiError('Erro: ' + (e.message || e.type));
      try { peer.destroy(); } catch { }
    });
  };

  // Heartbeat pro registro público de salas ("Ver salas") — só o líder
  // publica (o registro é só metadados pra descoberta; o jogo em si continua
  // 100% P2P). Publica na hora ao criar a sala (não espera o 1º tick) e
  // continua batendo durante team-setup/simulação — é assim que uma sala "em
  // andamento" segue visível (só que bloqueada) na lista em vez de sumir
  // assim que o jogo começa. Falha de rede aqui nunca pode virar erro visível
  // pro jogador, é só um canal auxiliar de descoberta.
  useEffect(() => {
    if (!isLeader || !roomCode) return;
    const publish = () => {
      setRoomSnap(current => {
        if (current) {
          api.publishRoom(roomCode, {
            label: current.players?.[MY_PID]?.name || 'Meu Time',
            gameMode: current.gameMode,
            playerCount: Object.keys(current.players || {}).length,
            phase: current.phase,
            quick: !!current.quick,
          }).catch(() => { });
        }
        return current;
      });
    };
    publish();
    const interval = setInterval(publish, 15000);
    return () => clearInterval(interval);
  }, [isLeader, roomCode]);
  // Fase e número de jogadores vão pro registro NA HORA (não esperam o
  // heartbeat de 15s) — senão uma sala rápida que já começou continuava
  // "esperando" na lista e alguém tentava entrar numa sala cheia.
  const publishedPlayers = Object.keys(roomSnap?.players || {}).length;
  useEffect(() => {
    if (!isLeader || !roomCode || !roomSnap) return;
    api.publishRoom(roomCode, {
      label: roomSnap.players?.[MY_PID]?.name || 'Meu Time',
      gameMode: roomSnap.gameMode,
      playerCount: publishedPlayers,
      phase: roomSnap.phase,
      quick: !!roomSnap.quick,
    }).catch(() => { });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLeader, roomCode, roomSnap?.phase, publishedPlayers]);
  // Fechou a aba: tira a sala da lista na hora (keepalive sobrevive ao unload).
  useEffect(() => {
    if (!isLeader || !roomCode) return undefined;
    const onHide = () => { try { fetch(`/api/rooms/${roomCode}`, { method: 'DELETE', keepalive: true }); } catch { /* ignore */ } };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [isLeader, roomCode]);

  // ── Partida rápida (Fase 6) ─────────────────────────────────────────
  // "Encontrar adversário": pega no servidor a sala de duelo rápido esperando
  // há mais tempo (já reservada pra mim) e entra; se não houver, cria uma e
  // espera. Ninguém precisa clicar "iniciar": com 2 na sala começa sozinho, e
  // quando os dois terminam o draft o duelo começa sozinho.
  const [quickSearching, setQuickSearching] = useState(false);
  // Aviso de partida rápida (push) abre /?quick=MODO: cai direto no lobby com
  // o modo já marcado; a pessoa só aperta "Entrar na fila".
  const [quickFromUrl] = useState(() => {
    try {
      const m = new URLSearchParams(window.location.search).get('quick');
      return ['duelo', 'serieab', 'copa'].includes(m) ? m : null;
    } catch { return null; }
  });
  useEffect(() => {
    if (!quickFromUrl) return;
    setMultiPhase('lobby');
    try { const u = new URL(window.location.href); u.searchParams.delete('quick'); window.history.replaceState(null, '', u.pathname + u.search + u.hash); } catch { /* ignore */ }
    trackEvent('quick_match_push_open', { game_mode: quickFromUrl });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Entrada numa sala rápida em andamento: se falhar (sala cheia, líder
  // fechou a aba, registro desatualizado), tenta de novo sozinha em vez de
  // mostrar erro — a sala que falhou fica reservada no servidor por 20s, então
  // a próxima busca já devolve outra (ou nenhuma, e aí cria a própria).
  const quickJoinRef = useRef(false);
  const quickRetriesRef = useRef(0);
  const quickRetryRef = useRef(null);
  // Modo escolhido no card (X1, Brasileirão ou Copa) — cada um tem a própria
  // fila: X1 fecha com 2; Brasileirão (até 20) e Copa (até 32) esperam 1
  // minuto por mais gente e completam as vagas com IA.
  const quickModeRef = useRef('duelo');
  const startQuickMatch = async (mode, isRetry = false) => {
    if (multiConnectingRef.current) return;
    if (mode) quickModeRef.current = mode;
    const qMode = quickModeRef.current;
    if (!isRetry) { if (quickSearching) return; quickRetriesRef.current = 0; trackEvent('quick_match_search', { game_mode: qMode }); }
    setMultiError('');
    setQuickSearching(true);
    try {
      const { room } = quickRetriesRef.current < 3 ? await api.findQuickMatch(qMode) : { room: null };
      if (room?.code) { setQuickSearching(false); multiJoinRoom(room.code, { quick: true }); return; }
    } catch { /* sem lista pública: cria a própria sala e espera */ }
    setQuickSearching(false);
    multiCreateRoom(5, { gameMode: qMode, quick: true });
  };
  quickRetryRef.current = () => { quickRetriesRef.current += 1; startQuickMatch(null, true); };
  // Sai da sala rápida vazia SEM recarregar a página (leaveMultiplayer
  // recarrega) — usado pra juntar duas pessoas que criaram sala ao mesmo tempo.
  const softLeaveQuickRoom = () => {
    if (roomCode) api.closeRoom(roomCode).catch(() => { });
    if (peerRef.current) { try { peerRef.current.destroy(); } catch { } peerRef.current = null; }
    connsRef.current = {};
    leaderConnRef.current = null;
    setRoomSnap(null);
    setRoomCode('');
    setIsLeader(false);
  };
  const quickPlayerCount = Object.keys(roomSnap?.players || {}).length;
  // Duas salas rápidas esperando ao mesmo tempo: a de código MAIOR entra na
  // de código menor (regra fixa, então nunca as duas trocam de lado juntas).
  useEffect(() => {
    if (!isLeader || !roomSnap?.quick || roomSnap.phase !== 'lobby' || quickPlayerCount !== 1 || !roomCode) return undefined;
    const iv = setInterval(async () => {
      try {
        const { rooms } = await api.fetchPublicRooms();
        const other = (rooms || []).filter(r => r.quick && r.gameMode === roomSnap.gameMode && r.status === 'lobby' && r.playerCount < r.maxPlayers && r.code < roomCode)
          .sort((a, b) => (a.code < b.code ? -1 : 1))[0];
        if (other) { softLeaveQuickRoom(); multiJoinRoom(other.code, { quick: true }); }
      } catch { /* tenta de novo no próximo ciclo */ }
    }, 7000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLeader, roomSnap?.quick, roomSnap?.phase, quickPlayerCount, roomCode]);
  // Início automático: X1 assim que o adversário chega; Brasileirão e Copa
  // quando a sala enche ou quando passa 1 minuto com pelo menos 2 jogadores
  // (as vagas que sobrarem viram times da IA, como em qualquer sala).
  const quickMax = roomSnap?.gameMode === 'copa' ? 32 : roomSnap?.gameMode === 'duelo' ? 2 : 20;
  useEffect(() => {
    if (!isLeader || !roomSnap?.quick || roomSnap.phase !== 'lobby' || quickPlayerCount < 2) return undefined;
    const full = quickPlayerCount >= quickMax;
    const elapsed = Date.now() - (roomSnap.quickOpenedAt || Date.now());
    const wait = full || roomSnap.gameMode === 'duelo' ? 1500 : Math.max(1500, QUICK_WAIT_MS - elapsed);
    const t = setTimeout(() => { trackEvent('quick_match_start', { game_mode: roomSnap.gameMode, players: quickPlayerCount }); multiLeaderStart(); }, wait);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLeader, roomSnap?.quick, roomSnap?.phase, quickPlayerCount, quickMax]);
  // Os dois montaram o time: o duelo começa sozinho.
  const quickAllDrafted = !!roomSnap?.quick && quickPlayerCount >= 2
    && Object.values(roomSnap.players || {}).every(p => p.ready && p.pitch);
  useEffect(() => {
    if (!isLeader || !quickAllDrafted || roomSnap?.phase === 'lobby' || roomSnap?.phase === 'simulation') return undefined;
    const t = setTimeout(() => multiLeaderSimulate(), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLeader, quickAllDrafted, roomSnap?.phase]);

  const multiJoinRoom = async (code, { quick = false } = {}) => {
    if (multiConnectingRef.current) return; // já tem uma tentativa de entrada em andamento — evita Peer duplicado no duplo-toque
    quickJoinRef.current = quick;
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) return;
    multiConnectingRef.current = true;
    setMultiConnecting(true);
    setMultiError('');
    const peer = new Peer(undefined, await peerOptions());
    peerRef.current = peer;

    // Entrar numa sala tem DUAS etapas que podem falhar, e elas pedem
    // recados diferentes:
    //   1. falar com o servidor de sinalização (o peer "abrir");
    //   2. abrir a conexão direta com o líder (WebRTC/ICE de verdade).
    // Antes existia um aviso só, de 12s, dizendo "sem resposta do servidor de
    // conexão — verifique sua internet". Quando o que falhava era a etapa 2
    // (rede que bloqueia P2P: Wi-Fi corporativo, 4G com CGNAT), o recado
    // mandava a pessoa olhar pro lugar errado — a internet dela estava ótima.
    // A etapa 2 também não tinha tratamento de erro nenhum: se o ICE morresse,
    // o botão ficava girando até o timeout sem nunca dizer o porquê.
    let peerOpened = false;
    let settled = false;
    const finishWith = (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      multiConnectingRef.current = false;
      setMultiConnecting(false);
      if (msg) { try { peer.destroy(); } catch { } }
      if (msg && quickJoinRef.current) { quickJoinRef.current = false; setTimeout(() => quickRetryRef.current?.(), 300); return; }
      if (msg) setMultiError(msg);
    };
    const timeout = setTimeout(() => {
      // Quando não há relay disponível, "tente outra rede" é o único conselho
      // honesto: em 4G ou Wi-Fi de faculdade a conexão não vai fechar por
      // tentativa nenhuma, e mandar a pessoa insistir só faz perder tempo.
      finishWith(peerOpened
        ? (hasRelay === false
          ? 'Não foi possível abrir a conexão com o líder. Esta rede (4G ou Wi-Fi de faculdade/empresa) bloqueia conexão direta, e o servidor de retransmissão não está configurado. Tente pelo Wi-Fi de casa.'
          : 'Não foi possível abrir a conexão com o líder. Costuma ser a rede bloqueando conexão direta (Wi-Fi de empresa/faculdade, ou 4G). Tente outra rede, ou peça pro outro jogador criar a sala.')
        : 'Tempo esgotado — sem resposta do servidor de conexão. Verifique sua internet.');
    }, MULTI_CONNECT_TIMEOUT_MS);

    peer.on('open', (myPeerId) => {
      peerOpened = true;
      // O codigo de 6 caracteres digitado pelo jogador É o peerId completo do lider
      // (o lider cria sua sala com esse mesmo codigo como ID via generateRoomCode()).
      const conn = peer.connect(normalizedCode, { reliable: true });
      leaderConnRef.current = conn;
      conn.on('open', () => {
        finishWith(null);
        conn.send({ type: 'join', pid: MY_PID, name: myTeamName || 'Meu Time', color: myTeamColor, logo: myTeamLogo || null, coach: myTeamCoach || '', city: myTeamCity || '' });
        setIsLeader(false);
        setRoomCode(normalizedCode);
        setMultiPhase('room');
        setChatMessages([]);
        trackEvent('multiplayer_room_joined');
      });
      conn.on('data', (msg) => {
        if (msg.type === 'snap') { setRoomSnap(msg.snap); setMultiGameMode(msg.snap.gameMode); }
        if (msg.type === 'error') {
          peer.destroy();
          setMultiPhase('lobby');
          // Partida rápida: sala encheu antes de eu chegar — busca outra sozinho.
          if (quickJoinRef.current) { quickJoinRef.current = false; setRoomSnap(null); setRoomCode(''); setTimeout(() => quickRetryRef.current?.(), 300); }
          else alert(msg.msg);
        }
        if (msg.type === 'chat' || msg.type === 'reaction') addLocalChatMessage(msg);
      });
      // Sem isso, uma conexão que morre no meio do caminho não avisava nada —
      // só o timeout genérico daqui a alguns segundos.
      conn.on('error', () => {
        finishWith('A conexão com o líder falhou. Confira se ele ainda está com a sala aberta e tente de novo.');
      });
      conn.on('close', () => {
        if (settled) alert('Conexão com o líder perdida.');
        else finishWith('A conexão com o líder caiu antes de entrar na sala. Tente de novo.');
      });
    });
    peer.on('error', (e) => {
      // `network` é a queda temporária do socket com o servidor de sinalização
      // — o PeerJS reconecta sozinho. Derrubar o peer aqui matava uma entrada
      // que ainda ia dar certo (e, depois de conectado, matava a sala inteira).
      if (e.type === 'network' && !settled) { try { peer.reconnect(); } catch { } return; }
      if (settled) return; // já está na sala: um erro avulso não pode derrubá-la
      if (e.type === 'peer-unavailable') finishWith('Sala não encontrada. Confira o código com quem criou a sala — ela também some se o criador fechar a aba.');
      else finishWith('Erro de conexão: ' + (e.message || e.type));
    });
  };

  // team-setup → cada jogador faz o draft normal (formação + escolha de jogadores + capitão)
  useEffect(() => {
    if (!roomSnap || roomSnap.phase !== 'team-setup') return;
    if (multiPhase === 'in-draft' || multiPhase === 'waiting') return;
    // reseta o estado do draft e inicia o fluxo solo normal
    setFormationKey(null);
    setPitchSlots([]);
    setPitch({});
    setUsedTeamIds([]);
    setSkipsLeft(MAX_SKIPS);
    setLog([]);
    setRolledTeam(null);
    setCaptainSlot(null);
    setRepositioningSlot(null);
    // Brasileirão Atual: antes da formação, cada humano escolhe qual dos 20
    // times reais vai representar (sem repetir na sala) — só depois disso
    // cai na tela normal de formação.
    const alreadyClaimed = roomSnap.gameMode === 'atual2026' && roomSnap.players?.[MY_PID]?.serieAtualTeamId;
    setPhase(roomSnap.gameMode === 'atual2026' && !alreadyClaimed ? 'multi-club-pick' : 'formation');
    setMultiPhase('in-draft');
  }, [roomSnap?.phase]);

  // Brasileirão Atual: assim que a escolha do clube chega no snapshot (minha
  // própria, refletida de volta pelo líder), sai do seletor pra escolha de
  // formação normal.
  useEffect(() => {
    if (phase !== 'multi-club-pick') return;
    if (roomSnap?.players?.[MY_PID]?.serieAtualTeamId) setPhase('formation');
  }, [phase, roomSnap?.players]);

  // Fase 1 (team-setup) → fase 2 (roster-draft): só o líder muta o roomSnap
  // de verdade, então só ele decide quando todo mundo já escolheu a
  // formação. Sem cronômetro nenhum — a sala espera o tempo que precisar;
  // assim que o último humano manda formationReady (via chooseFormation/
  // chooseCustomFormation), esse efeito dispara na hora e avança a sala
  // pra fase 2, onde todo mundo sorteia o elenco ao mesmo tempo. IA já
  // nasce com formationReady, nunca segura a virada de fase.
  useEffect(() => {
    if (!isLeader || !roomSnap || roomSnap.phase !== 'team-setup') return;
    const humans = Object.values(roomSnap.players || {}).filter(p => !p.isAI);
    if (humans.length === 0 || !humans.every(p => p.formationReady)) return;
    setRoomSnap(prev => {
      if (!prev || prev.phase !== 'team-setup') return prev;
      const next = { ...prev, phase: 'roster-draft' };
      leaderBroadcast({ type: 'snap', snap: next });
      return next;
    });
  }, [isLeader, roomSnap]);

  // Assim que a sala entra na fase 2, quem já escolheu a formação (estava
  // esperando os outros) parte pro sorteio de verdade — o formationKey/
  // pitchSlots que a pessoa já montou na tela de formação continuam intactos,
  // só falta rolar os times pra escalar.
  useEffect(() => {
    if (!roomSnap || roomSnap.phase !== 'roster-draft') return;
    if (phase !== 'multi-formation-wait') return;
    // Brasileirão Atual: nada de sortear — encaixa o melhor XI do elenco
    // real do clube que a pessoa escolheu na formação que ela já montou
    // (pitchSlots já tem os slots titulares; só faltava o banco/o elenco).
    if (roomSnap.gameMode === 'atual2026') {
      const myClubId = roomSnap.players?.[MY_PID]?.serieAtualTeamId;
      const team = TEAMS.find(t => t.id === myClubId);
      const starterSlots = pitchSlots.filter(s => !s.isBench);
      const built = team && starterSlots.length ? autoFillTeamIntoSlots(team, starterSlots, { fullBench: true }) : null;
      if (built) {
        setPitchSlots(built.pitchSlots);
        setPitch(built.pitch);
      }
      setPhase('squad');
      return;
    }
    setPhase('draft');
    rollWithAnimation(shuffle2(TEAMS)[0], TEAMS);
  }, [roomSnap?.phase, phase]);

  // Submete o draft do jogador para a sala
  const multiConfirmDraft = () => {
    if (multiPhase === 'waiting') return; // já submeteu
    const pitchWithCaptain = captainSlot && pitch[captainSlot]
      ? { ...pitch, [captainSlot]: { ...pitch[captainSlot], ovr: pitch[captainSlot].ovr + 2, isCaptain: true } }
      : pitch;
    const ovr = teamStrength(pitchWithCaptain);
    const safe = {};
    Object.entries(pitchWithCaptain).forEach(([k, p]) => {
      safe[k] = { name: p.name, pos: p.pos, ovr: p.ovr, club: p.club || '', year: p.year || 0, nat: p.nat || 'BRA', isBench: p.isBench || false, slotKey: k };
    });
    const fields = { pitch: safe, ovr, ready: true };
    if (isLeader) {
      setRoomSnap(prev => {
        if (!prev) return prev;
        const next = { ...prev, players: { ...prev.players, [MY_PID]: { ...(prev.players[MY_PID] || {}), ...fields } } };
        leaderBroadcast({ type: 'snap', snap: next });
        return next;
      });
    } else {
      leaderConnRef.current?.send({ type: 'update', pid: MY_PID, fields });
    }
    setMultiPhase('waiting');
    setPhase('multi-waiting');
  };

  // Quando o líder chama multiLeaderRematch (revanche) o snap volta pra
  // phase:'lobby' — esse efeito é o que leva QUALQUER peer (líder incluso)
  // de volta pra RoomScreen sozinho, assim que o snap chega (o handler de
  // 'data' já atualiza `roomSnap` na hora, não importa em que tela a pessoa
  // estava). Só dispara vindo de uma partida (`phase` ainda em 'playing'/
  // 'results') — não interfere no fluxo normal de criar/entrar numa sala,
  // que já usa `setMultiPhase('room')` direto e nunca passa por 'playing'/
  // 'results' antes disso.
  useEffect(() => {
    if (!roomSnap || roomSnap.phase !== 'lobby') return;
    if (phase !== 'playing' && phase !== 'results') return;
    setPhase('intro');
    setMultiPhase('room');
  }, [roomSnap?.phase, phase]);

  // Quando snapshot muda para 'simulation' → lança simulação local com seed compartilhado
  useEffect(() => {
    if (!roomSnap || roomSnap.phase !== 'simulation' || !roomSnap.seed) return;
    if (phase === 'playing' || phase === 'results') return;
    setScorers({});
    setAssisters({});
    setCleanSheets({});
    setSeasonRatings({});
    setCardCounts({});
    setRedCards({});
    setSuspensions({});
    setInjuries({});
    setLastRoundDiscipline(null);
    setLastMatchRatings(null);
    setTeamForm({});
    setSeasonAwards([]);
    // O `startSeason` do individual zera estes também; aqui eles ficavam de
    // fora, então uma campanha anterior podia vazar pra dentro da partida com
    // amigos (a "Campanha Completa" filtra só por modo de jogo, não por
    // sessão) e o calendário mostraria resultados de rodadas que não são
    // dessa liga.
    setMatchHistory([]);
    // Se a pessoa saiu no meio de um Desafio do Dia (botão "voltar ao menu",
    // que de propósito NUNCA apaga o save) e entrou direto numa sala com
    // amigos, essa flag ficava presa em `true`. Toda temporada de multiplayer
    // então caía no primeiro `if (isDailyChallenge)` de `applySeasonAwards`,
    // que retorna cedo e nunca chama o `submitSeasonResult` de verdade — o
    // jogador terminava a temporada e não ganhava ranking/título/conquista
    // nenhuma, em silêncio (o catch daquele branch é separado e não avisa).
    setIsDailyChallenge(false);
    setDailyOpponent(null);
    setIsSerieAtual(false);
    setSerieAtualTeamId(null);
    setActiveMission(null);
    setShowLineupEditor(false);
    setShowFormationSwap(false);
    setRoundHistory({});
    setCupWinnerId(null);
    setCupRoundIdx(0);
    setEliminationRoundName(null);
    setBracketAdvance(null);
    resultsAfterBracketRef.current = false;
    setRoundResults(null);
    setActiveUserMatch(null);
    setLiveEvents([]);
    setLiveScore({ home: 0, away: 0 });
    setClockMinute(0);
    setCalendarCursor(null);
    calendarCursorRef.current = null;
    const players = Object.entries(roomSnap.players || {});
    const gMode = roomSnap.gameMode || 'brasileirao';
    setGameMode(gMode);

    if (gMode === 'atual2026') {
      // Cada um dos 20 clubes reais: quem foi escolhido por um humano usa o
      // elenco que ele escalou (pitch, com id = pid dele); quem não foi
      // escolhido por ninguém vira IA com o PRÓPRIO elenco real do clube —
      // nunca um sorteio aleatório de outro time do jogo, senão perdia a
      // graça de ser "a Série A 2026 de verdade". O calendário oficial da
      // CBF é fixo (SERIE_A_2026_FIXTURES); só troca o id de cada clube
      // reivindicado pelo pid de quem reivindicou.
      const claimByClub = {};
      players.forEach(([pid, p]) => { if (p.serieAtualTeamId) claimByClub[p.serieAtualTeamId] = { pid, ...p }; });
      const allTeams = SERIE_A_2026_TEAM_IDS.map(clubId => {
        const teamData = TEAMS.find(t => t.id === clubId);
        const human = claimByClub[clubId];
        if (human) {
          const userPlayers = human.pitch ? partitionStartersFirst(Object.values(human.pitch)) : [];
          return {
            id: human.pid, label: teamData.label, badge: '', color: human.color || 'var(--gold-ink)',
            logo: CLUB_LOGOS[teamData.club] || human.logo || null, clubLogo: CLUB_LOGOS[teamData.club] || null,
            club: teamData.club, ovr: human.ovr || 70, players: userPlayers, isHuman: true,
          };
        }
        const pp = aiSquadPlayers(teamData);
        return {
          id: clubId, label: teamData.label, badge: '', color: 'var(--muted)', logo: null,
          clubLogo: CLUB_LOGOS[teamData.club] || null, club: teamData.club,
          ovr: teamStrength(Object.fromEntries(pp.map((p, j) => [j, p]))), players: pp, isHuman: false,
        };
      });
      const clubIdToId = {};
      SERIE_A_2026_TEAM_IDS.forEach(clubId => { clubIdToId[clubId] = claimByClub[clubId]?.pid || clubId; });
      const fixtures = SERIE_A_2026_FIXTURES.map(round => round.map(m => ({
        homeId: clubIdToId[m.homeId], awayId: clubIdToId[m.awayId],
      })));
      setLeagueTeams(allTeams);
      setFixtures(fixtures);
      setLeagueTable(allTeams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 })));
      setCurrentRound(0);
      setCupRounds([]);
      setCupLeg(1);
      setUserInCup(true);
      setPhase('playing');
      setMultiPhase(null);
      return;
    }

    if (gMode === 'duelo') {
      // Duelo 1x1: só os dois humanos, jogo de ida e jogo de volta. Quem
      // abre em casa sai da seed da sala (igual em todos os peers).
      const duelHumans = players.filter(([, p]) => !p.isAI).slice(0, 2);
      const sameName = duelHumans.length === 2 && (duelHumans[0][1].name || 'Jogador') === (duelHumans[1][1].name || 'Jogador');
      const duelTeams = duelHumans.map(([pid, p]) => ({
        // Nomes iguais (os dois com o padrão "Meu Time") ficavam impossíveis
        // de distinguir; quem não é o líder ganha "(convidado)".
        id: pid, label: `${p.name || 'Jogador'}${sameName && pid !== roomSnap.leaderId ? ' (convidado)' : ''}`, badge: '', color: p.color || 'var(--gold-ink)',
        logo: p.logo || null, clubLogo: p.logo || null, club: clubFromLogo(p.logo), ovr: p.ovr || 70,
        players: p.pitch ? partitionStartersFirst(Object.values(p.pitch)) : [], isHuman: true,
      }));
      const [a, b] = makePrng(roomSnap.seed + 4)() < 0.5 ? duelTeams : [...duelTeams].reverse();
      setGameMode('brasileirao');
      setIsDuel(true);
      setModePoints(null);
      setLeagueTeams(duelTeams);
      setFixtures([[{ homeId: a.id, awayId: b.id }], [{ homeId: b.id, awayId: a.id }]]);
      setLeagueTable(duelTeams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 })));
      setCurrentRound(0);
      setCupRounds([]);
      setCupLeg(1);
      setUserInCup(true);
      setPhase('playing');
      setMultiPhase(null);
      return;
    }
    setIsDuel(false);
    const maxSlots = gMode === 'copa' ? 32 : 20;
    const humanTeams = players.map(([pid, p]) => ({
      id: pid, label: p.name || 'Jogador', badge: '', color: p.color || 'var(--gold-ink)',
      // Tabela do Brasileirão, chaveamento da Copa e o card de partida ao
      // vivo leem `clubLogo` pra desenhar o escudo de QUALQUER linha que não
      // seja "meu time" (o próprio jogador tem um caso especial à parte, via
      // `myTeamLogo`) — com isso fixo em null, o escudo de todo humano que
      // não fosse "eu" simplesmente nunca aparecia pros outros jogadores da
      // sala. `logo` já guardava o emblema escolhido; só faltava espelhar em
      // `clubLogo`, que é o campo que esses componentes de fato leem.
      logo: p.logo || null, clubLogo: p.logo || null, club: clubFromLogo(p.logo), ovr: p.ovr || 70,
      players: p.pitch ? partitionStartersFirst(Object.values(p.pitch)) : [], isHuman: true,
    }));
    const needed = maxSlots - humanTeams.length;
    const prng = makePrng(roomSnap.seed);
    const shuffled = [...TEAMS].sort(() => prng() - 0.5).slice(0, needed);
    const aiTeams = shuffled.map((t, i) => {
      const pp = aiSquadPlayers(t);
      return { id: `ai_${i}`, label: t.label, badge: '', color: 'var(--muted)', logo: null, clubLogo: CLUB_LOGOS[t.club] || null, club: t.club, ovr: teamStrength(Object.fromEntries(pp.map((p, j) => [j, p]))), players: pp, isHuman: false };
    });
    const allTeams = [...humanTeams, ...aiTeams];
    setLeagueTeams(allTeams);
    if (gMode === 'brasileirao' || gMode === 'serieab') {
      // Mesma correção do single player (a posição no array decide em que
      // rodada cada dupla se enfrenta), mas aqui o embaralhamento PRECISA ser
      // semeado: com os humanos sempre nos primeiros índices, dois jogadores
      // caíam SEMPRE na 19ª e na 38ª rodada. Usa a seed compartilhada da sala
      // (+2 pra não repetir a sequência já usada no sorteio dos times de IA
      // acima) pra todos os peers gerarem exatamente o mesmo calendário.
      const rounds = generateDoubleRoundRobin(shuffle2(allTeams.map(t => t.id), makePrng(roomSnap.seed + 2)));
      setFixtures(rounds);
      setLeagueTable(allTeams.map(t => ({ id: t.id, label: t.label, clubLogo: t.clubLogo || null, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 })));
      setCurrentRound(0);
      setCupRounds([]);
      setCupLeg(1);
      setUserInCup(true);
      if (gMode === 'serieab') {
        // Série B da sala é só enfeite (sempre A pra todo mundo, ninguém joga
        // "na B" de verdade) — mas precisa nascer IDÊNTICA em todos os peers,
        // daí o `rand` semeado (+3, pra não repetir nenhuma sequência já usada
        // acima) em vez do Math.random cru que o singleplayer usa. Dificuldade
        // fixa em 'normal' pelo mesmo motivo do resto do preenchimento de IA
        // da sala (ver aiTeams acima): é lida do localStorage de cada peer,
        // então não é a mesma em todo mundo — usar teria feito essa Série B
        // "de mentira" simular resultados diferentes pra cada pessoa na sala.
        setMyDivision('A');
        setOtherDivision(buildMirrorDivision('normal', maxSlots - 1, makePrng(roomSnap.seed + 3)));
        setDivisionMove(null);
        setPromotionTie(null);
      }
    } else {
      // Copa do Brasil multiplayer
      const prng2 = makePrng(roomSnap.seed + 1);
      const shuffledIds = [...allTeams.map(t => t.id)].sort(() => prng2() - 0.5);
      const firstMatches = [];
      for (let i = 0; i + 1 < shuffledIds.length; i += 2)
        firstMatches.push({ homeId: shuffledIds[i], awayId: shuffledIds[i + 1] });
      const firstRound = { name: CUP_ROUND_NAMES[0], matches: firstMatches, leg1Results: [], results: [] };
      setCupRounds([firstRound]);
      setCupRoundIdx(0);
      setCupLeg(1);
      setUserInCup(true);
      setCupWinnerId(null);
      setFixtures([firstMatches]);
      setCurrentRound(0);
      setLeagueTable([]);
    }
    setPhase('playing');
    setMultiPhase(null);
  }, [roomSnap?.phase, roomSnap?.seed]);

  // Fases com painel de jogadores à esquerda + campinho fixo à direita
  // (Draft/Squad/Mercado) também sofriam com os 760px de sempre: a lista de
  // jogadores é quem sobra de espaço do grid (`1fr 380px`, o campinho já
  // cresceu pro tamanho máximo dele), e liberar o limite deixava cada linha
  // da lista enorme, com um vão vazio à direita do nome/overall — 1100 dá
  // folga real sem esvaziar as linhas. A home ('intro') já teve "sem
  // limite nenhum" (pedido anterior do usuário, pra ocupar a tela toda do
  // PC) — revertido depois a pedido do próprio usuário: "mais centralizado
  // e bonito" fica melhor numa coluna mais estreita, igual à maioria dos
  // sites desse estilo (menu/dashboard, não uma landing page larga).
  // Fluxo de novo jogo (redesenho 2026-11-13): esquema e draft têm o próprio
  // contêiner largo (ng-wrap/ng-dwrap), então o <main> não limita a largura.
  const wideMainMaxWidth = (simulatorOpen || phase === 'formation' || phase === 'draft') ? 1440 : multiPhase ? null : (phase === 'intro' || phase === 'playing') ? 1240 : ['squad', 'transfer'].includes(phase) ? 1100 : null;
  const classicModeLabel = multiPhase ? 'Multiplayer' : isDuel ? 'Duelo 1x1' : (isLinkChallenge || linkCreate) ? 'Desafio por link' : isDailyChallenge ? 'Supercopa do dia' : (isSerieAtual && activeMission) ? `Desafio do dia · ${activeMission.verb}` : (isSerieAtual || gameMode === 'atual2026') ? 'Brasileirão Atual' : (livreTeamIds?.length ? (livreTournament?.name || 'Modo Livre') : gameMode === 'copa' ? 'Copa do Brasil Lendária' : 'Brasileirão Lendário');
  const classicStep = { formation: 'Esquema tático', draft: 'Draft', squad: 'Capitão' }[phase] || null;
  // Liga em andamento: "{modo} › Rodada N" (a Copa tem o próprio fluxo)
  const leagueCrumb = phase === 'playing' && gameMode !== 'copa'
    ? ((isDailyChallenge || isLinkChallenge) ? 'Jogo único' : (gameMode === 'serieab' && promotionTie?.leg) ? 'Mata-mata de acesso' : `Rodada ${currentRound + 1}`)
    : null;
  const dailyOppName = dailyOpponent?.label || dailyChallenge?.opponent?.label || 'o adversário';
  const squadConfirmLabel = multiPhase === 'in-draft' ? 'Pronto'
    : linkCreate ? 'Gerar o link do desafio'
    : isLinkChallenge ? (linkOpponent?.name ? `Enfrentar ${linkOpponent.name}` : 'Enfrentar o time do seu amigo')
    : isDailyChallenge ? `Enfrentar ${dailyOppName} na Supercopa`
      : isMidWindow ? 'Voltar ao campeonato'
      : isTransferSeason ? 'Começar a nova temporada'
        : livreTournament ? 'Disputar o torneio'
        : gameMode === 'copa' ? 'Disputar a Copa do Brasil'
          : 'Disputar o Brasileirão';
  const newGameSteps = ['Esquema', 'Draft', 'Capitão', (linkCreate || isLinkChallenge) ? 'Desafio' : isDailyChallenge ? 'Supercopa' : gameMode === 'copa' ? 'Copa' : 'Temporada'];
  // Tema claro (creme) agora é o padrão do app inteiro — ver src/styles/tokens.css.

  return (
    <div style={styles.page} className="hl-theme">
      <style>{globalCss}</style>
      {roomSnap && (
        <MultiplayerChatWidget
          messages={chatMessages}
          myPid={MY_PID}
          open={chatOpen}
          onToggle={() => setChatOpen(o => !o)}
          onSendText={sendChatMessage}
          onSendReaction={sendReaction}
          myTeamColor={myTeamColor}
        />
      )}
      <AppHeader
        onBrand={requestGoHome}
        brandTitle="Voltar ao menu inicial"
        showSub={!careerOpen}
        wide={careerOpen}
        crumb={simulatorOpen ? { root: 'Início', current: 'Simulador 2027' }
          : (!careerOpen && (classicStep || leagueCrumb || newGameCrumb)) ? { root: (classicStep || leagueCrumb) ? classicModeLabel : newGameCrumb, current: classicStep || leagueCrumb || 'Novo jogo' }
            : (careerOpen && (careerHud?.active || careerHud?.crumb)) ? { root: careerHud.crumb?.root || 'Modo Carreira', current: careerHud.crumb?.section || careerHud.section || `${careerHud.clubLabel} · Temporada ${careerHud.season}` }
              : null}
      >
            {/* "Continuar" (partida salva) só fora da carreira. */}
            {phase === 'intro' && !multiPhase && !careerOpen && (
              <>
                {hasCareerSaveFlag && !CAREER_MODE_LOCKED && (
                  <button type="button" onClick={openCareer} className="ui-hbtn ui-hbtn-gold ui-hide-mobile" title="Voltar pra sua carreira salva">
                    <Icon name="money" size={16} /> Continuar carreira
                  </button>
                )}
                {describePhase(savedPhase) && (
                  <button type="button" onClick={continueSavedGame} className="ui-hbtn ui-hbtn-dark" title={describePhase(savedPhase)}>
                    <Icon name="play" size={14} /> Continuar
                  </button>
                )}
              </>
            )}
            {careerHud?.active && (
              <button
                type="button"
                onClick={openCareer}
                title={`Orçamento do ${careerHud.clubLabel} no Modo Carreira`}
                aria-label={`Orçamento: R$ ${careerHud.balance.toLocaleString('pt-BR')}`}
                className="ui-hbtn ui-hbtn-money ui-hide-xs"
              >
                <Icon name="money" size={15} /> {formatMoneyCompact(careerHud.balance)}
              </button>
            )}
            {dailyChallenge && (
              <button
                type="button"
                onClick={() => { if (dailyChallengeAlreadyPlayed) return; if (careerOpen) setCareerOpen(false); setShowDailyChallenge(true); }}
                disabled={dailyChallengeAlreadyPlayed}
                className="ui-hbtn ui-hide-mobile"
                style={dailyChallengeAlreadyPlayed ? { cursor: 'default' } : { color: 'var(--gold-ink)', borderColor: 'rgba(194,154,69,0.55)' }}
                title={dailyChallengeAlreadyPlayed
                  ? 'Você já jogou a Supercopa do Brasil de hoje — volta amanhã pra outro time lendário.'
                  : `${dailyChallenge.isBoss ? 'Chefão de domingo: ' : ''}Monte um time pra enfrentar o ${parseTeamLabel(dailyChallenge.opponent.label).baseName} · vencer dá +${dailyChallenge.isBoss ? 100 : 50} pontos no ranking`}
              >
                <Icon name={dailyChallengeAlreadyPlayed ? 'check' : 'trophy'} size={15} />
                {dailyChallengeAlreadyPlayed ? 'Supercopa feita' : 'Supercopa do dia'}
              </button>
            )}
            <button type="button" onClick={shareApp} title={appShareCopied ? 'Link copiado' : 'Compartilhar o jogo com amigos'} aria-label={appShareCopied ? 'Link copiado' : 'Compartilhar o jogo'} className="ui-hbtn ui-hbtn-icon ui-hide-mobile" style={appShareCopied ? { color: 'var(--success)' } : undefined}>
              <Icon name={appShareCopied ? 'check' : 'share'} size={17} />
            </button>
            <button type="button" onClick={toggleGoalAudioMuted} title={goalAudioMuted ? 'Áudio de gol desativado — clique pra reativar' : 'Desativar áudio de gol'} aria-label={goalAudioMuted ? 'Ativar áudio de gol' : 'Desativar áudio de gol'} className="ui-hbtn ui-hbtn-icon ui-hide-mobile" aria-pressed={!goalAudioMuted}>
              <Icon name={goalAudioMuted ? 'mute' : 'sound'} size={17} />
            </button>
            <button type="button" onClick={() => setShowStreamerSettings(true)} title={streamerPrefs.enabled ? 'Modo Streamer (ligado)' : 'Modo Streamer'} aria-label="Modo Streamer" aria-pressed={streamerPrefs.enabled} className="ui-hbtn ui-hbtn-icon ui-hide-mobile" style={streamerPrefs.enabled ? { color: 'var(--danger)', borderColor: 'var(--danger)' } : undefined}>
              <Icon name="mic" size={17} />
            </button>
            <button type="button" onClick={navigateToRanking} title="Ranking global" aria-label="Ranking global" className="ui-hbtn ui-hbtn-icon ui-hide-mobile">
              <Icon name="ranking" size={17} />
            </button>
            <button type="button" onClick={openNews} title={unseenNewsCount > 0 ? `Novidades (${unseenNewsCount} não lida${unseenNewsCount > 1 ? 's' : ''})` : 'Novidades'} aria-label={unseenNewsCount > 0 ? `Novidades, ${unseenNewsCount} não lidas` : 'Novidades'} className="ui-hbtn ui-hbtn-icon ui-hide-mobile">
              <Icon name="bell" size={17} />
              {unseenNewsCount > 0 && <span className="ui-unread-dot" aria-hidden="true" />}
            </button>
            {currentUser ? (
              <button type="button" onClick={() => setShowAccountPanel(true)} className="ui-avatar st-personal" title={`Minha conta · ${currentUser.username}`} aria-label={`Minha conta (${currentUser.username})`}>
                {initialsOf(currentUser.username)}
              </button>
            ) : (
              <button type="button" onClick={() => setShowAccountModal(true)} className="ui-hbtn ui-hbtn-dark" title="Entrar / Criar conta" aria-label="Entrar ou criar conta">
                <span className="ui-only-mobile"><Icon name="user" size={16} /></span>
                <span className="ui-hide-mobile">Entrar</span>
              </button>
            )}
            <HeaderMenu
              items={[
                ...(phase === 'intro' && !multiPhase && !careerOpen && hasCareerSaveFlag && !CAREER_MODE_LOCKED ? [{ icon: 'money', label: 'Continuar carreira', onClick: openCareer }] : []),
                ...(dailyChallenge && !dailyChallengeAlreadyPlayed ? [{ icon: 'trophy', label: 'Supercopa do dia', onClick: () => { if (careerOpen) setCareerOpen(false); setShowDailyChallenge(true); } }] : []),
                { icon: 'ranking', label: 'Ranking', onClick: navigateToRanking },
                { icon: 'mic', label: streamerPrefs.enabled ? 'Modo Streamer (ligado)' : 'Modo Streamer', onClick: () => setShowStreamerSettings(true) },
                { icon: 'bell', label: unseenNewsCount > 0 ? `Novidades (${unseenNewsCount > 9 ? '9+' : unseenNewsCount})` : 'Novidades', onClick: openNews },
                { icon: goalAudioMuted ? 'mute' : 'sound', label: goalAudioMuted ? 'Ativar áudio de gol' : 'Desativar áudio de gol', onClick: toggleGoalAudioMuted },
                { icon: appShareCopied ? 'check' : 'share', label: appShareCopied ? 'Link copiado' : 'Compartilhar o jogo', onClick: shareApp },
              ]}
              badge={unseenNewsCount > 0}
            />
      </AppHeader>
      {isOffline && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 'var(--z-toast)',
          background: 'var(--gold-soft)', color: 'var(--gold-ink)', textAlign: 'center',
          fontSize: 12, fontFamily: 'var(--font-mono)', padding: '6px 12px',
          borderBottom: '1px solid rgba(194,154,69,0.5)',
        }}>
          Sem conexão — jogando offline. Login, ranking e multiplayer ficam indisponíveis até a rede voltar.
        </div>
      )}
      {installPromptEvent && !installDismissed && (
        <div style={{
          position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 'var(--z-toast)',
          background: 'var(--surface)', borderTop: '1px solid var(--gold)',
          display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px',
          flexWrap: 'wrap', justifyContent: 'center',
        }}>
          <span style={{ fontSize: 12.5, color: 'var(--ink)' }}>Instale o Brasileirão Lendário como app pra abrir mais rápido</span>
          <button onClick={handleInstallClick} style={{ background: 'var(--green)', color: '#fff', border: 'none', borderRadius: 8, padding: '6px 14px', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Instalar</button>
          <button onClick={dismissInstallBanner} style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: 12, cursor: 'pointer' }}>Agora não</button>
        </div>
      )}
      {rankingPage && <RankingPage onBack={closeRankingPage} myUsername={currentUser?.username} myTeamColor={myTeamColor} />}
      {showNews && <NewsModal onClose={() => setShowNews(false)} currentUser={currentUser} myTeamColor={myTeamColor} />}
      {showSerieAtualPicker && (
        <TeamPickerModal
          onClose={() => setShowSerieAtualPicker(false)}
          onlyIds={SERIE_A_2026_TEAM_IDS}
          title="Brasileirão Atual — escolha seu time"
          onPick={startSerieAtual}
        />
      )}
      {showLivrePicker && (
        <LivreTeamPickerModal
          initialSelected={livreTeamIds || []}
          onClose={() => setShowLivrePicker(false)}
          onConfirm={startLivre}
        />
      )}
      {showLineupEditor && (
        <Layer onClose={() => { setShowFormationSwap(false); setShowLineupEditor(false); }}>
        <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ width: '100%', maxWidth: 480, maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto', overscrollBehavior: 'contain', background: 'var(--bg)', borderRadius: 20, padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: myTeamColor || 'var(--gold-ink)' }}>
                Escalação — {isSerieAtual ? 'Brasileirão Atual' : classicModeLabel}
              </div>
              {!showFormationSwap && (
                <button
                  onClick={() => setShowFormationSwap(true)}
                  className="tap-target-sm"
                  style={{ background: 'none', border: `1px solid ${hexToRgba(myTeamColor || '#C29A45', 0.4)}`, borderRadius: 999, color: myTeamColor || 'var(--gold-ink)', fontSize: 11.5, fontWeight: 600, padding: '5px 10px', cursor: 'pointer' }}
                >
                  Trocar formação
                </button>
              )}
            </div>
            {showFormationSwap ? (
              <FormationPicker
                onBack={() => setShowFormationSwap(false)}
                onChoose={applyFormationSwapPreset}
                onChooseCustom={applyFormationSwapCustom}
                myTeamColor={myTeamColor}
              />
            ) : (
              <SquadReadyScreen
                title="Escalação"
                subtitle="Troque titulares, posições e capitão para as próximas rodadas."
                modeLabel={isSerieAtual ? 'Brasileirão Atual' : classicModeLabel}
                pitch={pitch} pitchSlots={pitchSlots}
                formationLabel={formationKey === 'custom' ? (customFormation?.label || 'Formação livre') : formationKey ? FORMATIONS[formationKey].label : ''}
                captainSlot={captainSlot} onSetCaptain={setCaptainSlot}
                onConfirm={applyMidSeasonLineup}
                confirmLabel="Salvar e fechar"
                selectedPlayer={selectedPlayer}
                repositioningSlot={repositioningSlot}
                eligibleSlotsForPlayer={eligibleSlotsForPlayer}
                onClickPitchSlot={clickPitchSlot}
                onUnplacePlayer={startReposition}
                onSlotPointerDown={handleSlotPointerDown}
                dragOverKey={dragOverKey}
              />
            )}
          </div>
        </div>
        </Layer>
      )}
      {infoPage && <InfoPage tab={infoPage} onNavigate={navigateToInfo} onClose={closeInfoPage} onNavigateTeams={navigateToTeamsIndex} />}
      {teamsPage === 'index' && <TeamsIndexPage onBack={closeTeamsPage} onOpenTeam={navigateToTeam} onNavigateInfo={navigateToInfo} onNavigateTeams={navigateToTeamsIndex} />}
      {teamsPage && teamsPage !== 'index' && (
        <TeamDetailPage
          team={TEAMS.find(t => t.id === teamsPage)}
          onBack={closeTeamsPage}
          onOpenIndex={navigateToTeamsIndex}
          onNavigateInfo={navigateToInfo}
          onPlayWithTeam={team => { useReadyMadeSquad(team); closeTeamsPage(); }}
        />
      )}
      {newAchievements.length > 0 && (
        <AchievementToast achievements={newAchievements} onClose={() => setNewAchievements([])} />
      )}

      {simulatorOpen ? (
        <Simulator2027App onExit={() => setSimulatorOpen(false)} currentUser={currentUser} onUser={setCurrentUser} />
      ) : careerOpen ? (
        <CareerApp onExit={() => setCareerOpen(false)} onHudChange={setCareerHud} currentUser={currentUser} onUser={setCurrentUser} />
      ) : (
      <main style={{ ...styles.main, maxWidth: wideMainMaxWidth || styles.main.maxWidth }} className="main-pad">
        {/* TELAS MULTIPLAYER */}
        {multiPhase === 'lobby' && (
          <MultiLobby
            gameMode={multiGameMode} onSetGameMode={setMultiGameMode}
            myTeamName={myTeamName} myTeamColor={myTeamColor} myTeamLogo={myTeamLogo}
            myTeamCoach={myTeamCoach} myTeamCity={myTeamCity}
            joinInput={joinInput} onJoinInput={setJoinInput}
            onCreateRoom={multiCreateRoom}
            onJoinRoom={() => multiJoinRoom(joinInput)}
            onBrowseRooms={() => setMultiPhase('browse')}
            connecting={multiConnecting} error={multiError}
            onBack={() => { setMultiPhase(null); setGameMode('brasileirao'); setMultiError(''); }}
            onLinkChallenge={startLinkCreate}
            onQuickMatch={startQuickMatch}
            quickSearching={quickSearching}
            initialQuickMode={quickFromUrl || 'duelo'}
          />
        )}
        {multiPhase === 'browse' && (
          <PublicRoomsScreen
            onBack={() => setMultiPhase('lobby')}
            onJoinRoom={multiJoinRoom}
            myTeamColor={myTeamColor}
          />
        )}
        {multiPhase === 'room' && roomSnap && (
          <RoomScreen
            roomCode={roomCode} roomData={roomSnap} myId={MY_PID} isLeader={isLeader}
            myTeamName={myTeamName} myTeamColor={myTeamColor} myTeamLogo={myTeamLogo}
            myTeamCoach={myTeamCoach} myTeamCity={myTeamCity}
            onSetName={v => { setMyTeamName(v); multiUpdateMyTeam({ name: v }); }}
            onSetColor={v => { setMyTeamColor(v); multiUpdateMyTeam({ color: v }); }}
            onSetLogo={v => { setMyTeamLogo(v); multiUpdateMyTeam({ logo: v || null }); }}
            onSetCoach={v => { setMyTeamCoach(v); multiUpdateMyTeam({ coach: v }); }}
            onSetCity={v => { setMyTeamCity(v); multiUpdateMyTeam({ city: v }); }}
            onStartSetup={multiLeaderStart}
            onStartSimulation={multiLeaderSimulate}
            onReady={multiSetReady}
            onBack={leaveMultiplayer}
          />
        )}

        {phase === 'welcome' && !multiPhase && (
          <FirstVisitWelcome
            onQuickStart={() => { setGameMode('serieab'); chooseFormation('4-3-3-misto'); trackEvent('welcome_quick_start', {}); }}
            onPickFormation={() => { setGameMode('serieab'); setPhase('formation'); }}
            onSeeModes={() => setPhase('intro')}
            onLogin={() => openAccountModal('login')}
            stats={`${GAME_STATS.clubs} clubes · ${GAME_STATS.squads} elencos históricos · ${GAME_STATS.players.toLocaleString('pt-BR')} jogadores`}
          />
        )}
        {phase === 'results' && !currentUser && !authToken && !roomSnap && !multiPhase && !signupGateSkipped && (
          <ClubSignupModal
            initialName={myTeamName}
            initialColor={myTeamColor}
            initialLogo={myTeamLogo}
            headline={isLinkChallenge ? 'Desafio jogado' : isDailyChallenge ? 'Supercopa jogada' : 'Fim de jogo'}
            onDone={handleSignupGateDone}
            onSkip={() => setSignupGateSkipped(true)}
          />
        )}
        {phase === 'intro' && !multiPhase && (
          <Intro
            onNewGameCrumb={setNewGameCrumb}
            onStart={goToFormationPicker}
            gameMode={gameMode} onSetGameMode={(m) => { startModeRef.current = m; setGameMode(m); }}
            difficulty={difficulty} onSetDifficulty={setDifficulty}
            myTeamColor={myTeamColor} myTeamLogo={myTeamLogo} myTeamBadge={myTeamBadge}
            currentUser={currentUser}
            onUpdateFields={updateAccountFields}
            onMultiPlayer={() => { trackStartMatch('amigos'); setMultiPhase('lobby'); }}
            onNavigateInfo={navigateToInfo}
            onNavigateTeams={navigateToTeamsIndex}
            dailyChallenge={dailyChallenge}
            dailyChallengeAlreadyPlayed={dailyChallengeAlreadyPlayed}
            onOpenDailyChallenge={() => setShowDailyChallenge(true)}
            atualMission={atualMission}
            atualMissionAlreadyPlayed={atualMissionAlreadyPlayed}
            onOpenAtualMission={() => setShowAtualMission(true)}
            onOpenSerieAtual={() => setShowSerieAtualPicker(true)}
            onOpenSimulator2026={() => { trackStartMatch('simulador_2027'); setSimulatorOpen(true); }}
            livreTeamIds={livreTeamIds}
            onClearLivre={() => { setLivreTeamIds(null); setLivreTournament(null); }}
            onOpenLivrePicker={() => setShowLivrePicker(true)}
            onOpenCareer={() => { trackStartMatch('carreira'); openCareer(); }}
          />
        )}
        {showDailyChallenge && (
          <DailyChallengeModal
            opponent={dailyChallenge.opponent}
            isBoss={!!dailyChallenge.isBoss}
            streak={currentUser ? (currentUser.daily_streak || 0) : readLocalDailyStreak(dailyChallenge.dateKey).streak}
            myTeamColor={myTeamColor}
            onPick={startDailyChallenge}
            onClose={() => setShowDailyChallenge(false)}
          />
        )}
        {phase === 'multi-club-pick' && (
          <TeamPickerModal
            title="Brasileirão Atual — escolha seu time"
            onlyIds={SERIE_A_2026_TEAM_IDS.filter(id => !Object.values(roomSnap?.players || {}).some(p => p.serieAtualTeamId === id))}
            onPick={team => multiUpdateMyTeam({ serieAtualTeamId: team.id })}
          />
        )}
        {phase === 'formation' && <FormationPicker onChoose={chooseFormation} onChooseCustom={chooseCustomFormation} onBack={!multiPhase ? () => setPhase('intro') : undefined} gameMode={!multiPhase ? gameMode : undefined} onSetGameMode={!multiPhase && !isDailyChallenge && !isSerieAtual && !linkCreate && !isLinkChallenge ? setGameMode : undefined} onPlayReadyMade={!isSerieAtual && roomSnap?.gameMode !== 'atual2026' ? useReadyMadeSquad : undefined} isDailyChallenge={isDailyChallenge || linkCreate || isLinkChallenge} myTeamColor={myTeamColor} modeLabel={classicModeLabel} difficulty={multiPhase || linkCreate || isLinkChallenge ? null : difficulty} steps={newGameSteps} />}
        {phase === 'transfer' && (
          <TransferMarket
            midSeason={isMidWindow}
            pitch={pitch}
            pitchSlots={pitchSlots}
            myTeamColor={myTeamColor}
            onConfirm={confirmTransferReleases}
          />
        )}
        {phase === 'draft' && (
          <Draft
            onBack={(!multiPhase && !isTransferSeason && !isMidWindow) ? () => { setPhase('formation'); setPitch({}); setUsedTeamIds([]); setLog([]); setRolledTeam(null); setSkipsLeft(MAX_SKIPS); } : undefined}
            rolledTeam={rolledTeam}
            isRolling={isRolling}
            rollingPreview={rollingPreview}
            pitch={pitch}
            pitchSlots={pitchSlots}
            formationLabel={formationKey === 'custom' ? (customFormation?.label || 'Formação livre') : formationKey ? FORMATIONS[formationKey].label : ''}
            skipsLeft={skipsLeft}
            selectedPlayer={selectedPlayer}
            repositioningSlot={repositioningSlot}
            eligibleSlotsForPlayer={eligibleSlotsForPlayer}
            isPlayerBlockedByFormation={isPlayerBlockedByFormation}
            onClickPlayer={clickPlayer}
            onClickPitchSlot={clickPitchSlot}
            onUnplacePlayer={startReposition}
            // Brasileirão Atual: só existe UM time pra escalar (o real
            // escolhido) — não tem pra "pular", então nem o botão aparece.
            // Se a pessoa se enrolar (colocar num titular alguém que era o
            // único jeito de preencher outra vaga), o jeito de desfazer é
            // clicar o titular já escalado e reposicionar — mesma ação que
            // já existe pra qualquer escalação.
            onSkipTeam={isSerieAtual ? undefined : skipTeam}
            onRewardSkip={rewardSkip}
            mustSkip={isSerieAtual ? false : rolledTeamHasNoFit}
            myTeamColor={myTeamColor}
            captainSlot={captainSlot}
            onSlotPointerDown={handleSlotPointerDown}
            dragOverKey={dragOverKey}
            log={log}
          />
        )}
        {phase === 'squad' && (
          <SquadReadyScreen
            modeLabel={classicModeLabel}
            steps={newGameSteps}
            difficultyText={multiPhase ? null : `${DIFFICULTY_LEVELS[difficulty]?.short || ''} ${DIFFICULTY_UI[difficulty]?.mult || ''}`.trim()}
            confirmLabel={squadConfirmLabel}
            pitch={pitch} pitchSlots={pitchSlots}
            formationLabel={formationKey === 'custom' ? (customFormation?.label || 'Formação livre') : formationKey ? FORMATIONS[formationKey].label : ''}
            captainSlot={captainSlot} onSetCaptain={setCaptainSlot}
            onConfirm={multiPhase === 'in-draft' ? multiConfirmDraft : linkCreate ? () => shareSquadAsChallenge() : isLinkChallenge ? confirmLinkChallenge : isDailyChallenge ? confirmDailyChallenge : isSerieAtual ? confirmSerieAtual : isMidWindow ? finishMidWindow : (isTransferSeason ? newSeason : startSeason)}
            onRedo={!isTransferSeason && !isMidWindow && !isDailyChallenge && !isSerieAtual ? () => { setPhase('formation'); setCaptainSlot(null); } : undefined}
            myTeamColor={myTeamColor}
            selectedPlayer={selectedPlayer}
            repositioningSlot={repositioningSlot}
            eligibleSlotsForPlayer={eligibleSlotsForPlayer}
            onClickPitchSlot={clickPitchSlot}
            onUnplacePlayer={startReposition}
            onSlotPointerDown={handleSlotPointerDown}
            dragOverKey={dragOverKey}
          />
        )}
        {phase === 'multi-formation-wait' && roomSnap && (
          <MultiFormationWaitScreen roomData={roomSnap} myId={MY_PID} />
        )}
        {phase === 'multi-waiting' && roomSnap && (
          <MultiWaitingScreen
            roomData={roomSnap} myId={MY_PID} isLeader={isLeader}
            myTeamColor={myTeamColor} onSimulate={multiLeaderSimulate}
          />
        )}
        {midWindowAvailable && !fastSimActive && !isSimulating && (
          <MidWindowBanner
            roundsLeft={MID_WINDOW_UNTIL - currentRound}
            myTeamColor={myTeamColor}
            onOpen={openMidWindow}
            onSkip={skipMidWindow}
          />
        )}
        {phase === 'playing' && (
          <Playing
            modeLabel={classicModeLabel}
            captainName={captainSlot ? pitch[captainSlot]?.name : null}
            lastRoundResults={currentRound > 0 ? roundHistory[currentRound - 1] : null}
            allRoundResults={roundHistory}
            myTeamId={myTeamId}
            pitchSlots={pitchSlots}
            fixtures={fixtures}
            currentRound={currentRound}
            leagueTeams={leagueTeams}
            leagueTable={leagueTable}
            clockMinute={clockMinute}
            isSimulating={isSimulating}
            liveEvents={liveEvents}
            liveScore={liveScore}
            roundResults={roundResults}
            activeUserMatch={activeUserMatch}
            myTeamColor={myTeamColor}
            myTeamBadge={myTeamBadge}
            myTeamLogo={isSerieAtual && serieAtualTeamId ? (CLUB_LOGOS[TEAMS.find(t => t.id === serieAtualTeamId)?.club] || myTeamLogo) : myTeamLogo}
            gameMode={gameMode}
            cupRounds={cupRounds}
            cupRoundIdx={cupRoundIdx}
            cupLeg={cupLeg}
            userInCup={userInCup}
            eliminationRoundName={eliminationRoundName}
            simSpeed={simSpeed}
            onSetSpeed={setSimSpeed}
            simMode={simMode}
            onSetSimMode={setSimMode}
            autoCountdown={autoCountdown}
            onStartRound={startRound}
            onNextRound={goNextRound}
            matchHistory={matchHistory}
            scorers={scorers}
            assisters={assisters}
            cleanSheets={cleanSheets}
            seasonRatings={seasonRatings}
            cardCounts={cardCounts}
            redCards={redCards}
            suspensions={suspensions}
            injuries={injuries}
            lastRoundDiscipline={lastRoundDiscipline}
            lastMatchRatings={lastMatchRatings}
            teamForm={teamForm}
            viewingTeam={viewingTeam}
            onViewTeam={setViewingTeam}
            onSimulateAll={(isDailyChallenge || isLinkChallenge) ? () => fastForwardBrasileirao(null, { onCalendar: false }) : gameMode === 'copa' ? fastForwardCopa : (gameMode === 'serieab' && promotionTie?.leg) ? undefined : simulateSeasonOnCalendar}
            // Brasileirão Atual usa o mesmo formato de calendário/fixtures do
            // Brasileirão normal — só os confrontos são reais. No multiplayer
            // o gameMode LOCAL vira 'atual2026' (espelha roomSnap.gameMode),
            // então sem essa terceira opção o botão de calendário simplesmente
            // sumia numa sala desse modo (no solo isSerieAtual não mexe em
            // gameMode, por isso só aparecia lá).
            onOpenCalendar={!isDailyChallenge && !isLinkChallenge && !isDuel && (gameMode === 'brasileirao' || gameMode === 'serieab' || gameMode === 'atual2026') ? openCalendar : undefined}
            // Editor de escalação entre os jogos: Brasileirão Atual e todos os
            // modos lendários solo. Fora do multiplayer (a troca não chega aos
            // outros jogadores da sala) e da Supercopa (jogo único).
            onOpenLineupEditor={(isSerieAtual || (!multiPhase && !isDailyChallenge && !isLinkChallenge)) && !isSimulating ? () => setShowLineupEditor(true) : undefined}
            myDivision={myDivision}
            otherDivision={otherDivision}
            promotionTie={promotionTie}
            isDailyChallenge={isDailyChallenge || isLinkChallenge}
            competitionName={livreTournament && livreTeamIds?.length ? livreTournament.name : null}
            singleMatchLabels={isLinkChallenge ? { eyebrow: 'Desafio por link · jogo único', title: linkOpponent?.name ? `Desafio de ${linkOpponent.name}` : 'Desafio do seu amigo' }
              : isDuel ? { eyebrow: 'Duelo 1x1 · ida e volta', title: currentRound === 0 ? 'Jogo de ida' : 'Jogo de volta' } : null}
            // Durante a simulação pelo calendário o modal já mostra o
            // progresso — o overlay genérico "Simulando…" só atrapalharia.
            fastSimActive={fastSimActive && !calendarSimActive}
            fastSimStatusMsg={fastSimStatusMsg}
            onCancelFastSim={cancelFastSim}
            isPaused={isPaused}
            onPause={pauseSim}
            onResume={resumeSim}
            showSubPanel={showSubPanel}
            forcedSubReason={forcedSubReason}
            liveLineup={liveLineup}
            subSelectStarter={subSelectStarter}
            onSelectSubStarter={setSubSelectStarter}
            onApplySub={applyLiveSub}
            subbedOutNames={subbedOutNames}
            manualSubs={manualSubs}
            onLiveSlotPointerDown={handleLiveSlotPointerDown}
            liveDragOverKey={liveDragOverKey}
            liveTactics={liveTactics}
            bracketAdvance={bracketAdvance}
            onDismissBracketAdvance={dismissBracketAdvance}
            difficulty={difficulty}
          />
        )}
        {phase === 'results' && isDailyChallenge && (
          <DailyChallengeResults leagueTable={leagueTable} myTeamId={myTeamId} myTeamColor={myTeamColor} myTeamBadge={myTeamBadge} myTeamLogo={myTeamLogo} leagueTeams={leagueTeams} currentUser={currentUser} onExit={exitDailyChallenge} dailyChallenge={dailyChallenge} dailyOutcome={dailyOutcome} onOpenAccount={() => openAccountModal('signup')} />
        )}
        {phase === 'results' && isLinkChallenge && (
          <LinkChallengeResults modePoints={modePoints} leagueTable={leagueTable} myTeamId={myTeamId} myTeamColor={myTeamColor} opponentName={linkOpponent?.name} onChallengeBack={() => shareSquadAsChallenge()} onExit={() => window.location.reload()} />
        )}
        {phase === 'results' && !isDailyChallenge && !isLinkChallenge && (
          /* "Nova temporada" e "Mercado" reconstroem a liga em torno de
             MY_TEAM_ID, mas dentro de uma sala o time do jogador é o id do
             peer (ver `myTeamId`) — a temporada nascia sem ele em nenhum
             confronto e a tela de jogo abria sem botão de jogar. Numa
             partida com amigos o caminho certo é "Jogar de novo com o mesmo
             grupo" (onRematch, líder-only, volta a sala pra 'lobby') ou
             "Sair da sala" (onRestart aqui vira `leaveMultiplayer`, não
             `restart`: `restart` apaga o `brl_save` do disco
             incondicionalmente, e uma sessão multiplayer nunca escreve nele
             — autosave pula enquanto `multiPhase || roomSnap` —, então o
             save no disco, se existir, é de uma carreira solo real sem
             nada a ver com essa sala). */
          <>
          {isDuel && (
            <DuelResultPanel modePoints={modePoints} leagueTable={leagueTable} leagueTeams={leagueTeams} myTeamId={myTeamId} seed={roomSnap?.seed} mc={teamInk(myTeamColor || '#C29A45')} />
          )}
          {activeMission && isSerieAtual && (
            <AtualMissionResultPanel mission={activeMission} outcome={missionOutcome} leagueTable={leagueTable} myTeamId={myTeamId} currentUser={currentUser} onOpenAccount={() => openAccountModal('signup')} />
          )}
          <Results leagueTable={isDuel ? (() => { const o = duelOutcome(leagueTable, leagueTeams, roomSnap?.seed); return o ? [...leagueTable].sort((x, y) => (x.id === o.winnerId ? -1 : y.id === o.winnerId ? 1 : 0)) : leagueTable; })() : leagueTable} competitionName={livreTournament && livreTeamIds?.length ? livreTournament.name : null} eyebrowOverride={isDuel ? 'Fim do duelo 1x1' : livreTournament?.name ? `Fim · ${livreTournament.name}` : null} myTeamId={myTeamId} myTeamColor={myTeamColor} myTeamBadge={myTeamBadge} myTeamLogo={myTeamLogo} gameMode={gameMode} cupWinnerId={cupWinnerId} eliminationRoundName={eliminationRoundName} leagueTeams={leagueTeams} onRestart={roomSnap ? leaveMultiplayer : restart} isLeader={isLeader} onRematch={roomSnap ? multiLeaderRematch : undefined} scorers={scorers} assisters={assisters} cleanSheets={cleanSheets} seasonRatings={seasonRatings} cardCounts={cardCounts} redCards={redCards} seasonAwards={seasonAwards} onNewSeason={roomSnap || activeMission ? undefined : (adsOn ? () => setShowAdBreak(true) : newSeason)} onOpenTransferMarket={roomSnap || activeMission ? undefined : openTransferMarket} matchHistory={matchHistory} onViewTeam={setViewingTeam} currentUser={currentUser} onOpenAccount={() => openAccountModal('signup')} myDivision={myDivision} divisionMove={divisionMove} promotionTie={promotionTie} otherDivision={otherDivision} cupRounds={cupRounds} statsFromRound={activeMission && isSerieAtual ? activeMission.startRound : null} dynasty={roomSnap || isSerieAtual ? null : dynastyLog} seasonYear={seasonYear} />
          </>
        )}
        <AdBanner enabled={adsOn && (phase === 'intro' || phase === 'results')} placement={phase} />
        {showAdBreak && <AdBreak onDone={() => { setShowAdBreak(false); newSeason(); }} />}
        {incomingChallenge && phase === 'intro' && !multiPhase && (
          <IncomingChallengeModal challenge={incomingChallenge} myTeamColor={myTeamColor} onAccept={acceptIncomingChallenge} onClose={dismissIncomingChallenge} />
        )}
        {linkShareUrl && (
          <LinkShareModal url={linkShareUrl} myTeamColor={myTeamColor} onClose={() => window.location.reload()} />
        )}
        {showAtualMission && (
          <AtualMissionModal
            mission={atualMission}
            alreadyPlayed={atualMissionAlreadyPlayed}
            myTeamColor={myTeamColor}
            currentUser={currentUser}
            onStart={startAtualMission}
            onClose={() => setShowAtualMission(false)}
          />
        )}
        {viewingTeam && (
          <TeamViewModal team={viewingTeam} onClose={() => setViewingTeam(null)} myTeamColor={myTeamColor} suspensions={suspensions} injuries={injuries} />
        )}
        {/* `phase === 'playing'` é rede de segurança: o calendário nunca pode
            ficar por cima da tela de resultado no fim da temporada. */}
        {showCalendar && phase === 'playing' && (gameMode === 'brasileirao' || gameMode === 'serieab' || gameMode === 'atual2026') && fixtures.length > 0 && (
          <SeasonCalendarModal
            fixtures={fixtures}
            seasonDates={seasonDates}
            currentRound={currentRound}
            roundHistory={roundHistory}
            leagueTeams={leagueTeams}
            myTeamId={myTeamId}
            myTeamColor={myTeamColor}
            simActive={calendarSimActive}
            cursorDate={calendarCursor}
            speed={calendarSpeed}
            onSetSpeed={changeCalendarSpeed}
            onSimulateTo={(round) => fastForwardBrasileirao(round, { onCalendar: true })}
            onSimulateAll={() => fastForwardBrasileirao(null, { onCalendar: true })}
            onStop={cancelFastSim}
            onClose={() => setShowCalendar(false)}
          />
        )}
        {showMatchSummary && activeUserMatch && (
          (() => {
            // Situação depois do jogo e impacto na tabela (só no Brasileirão,
            // quando a tabela já tem esta rodada aplicada).
            const isLeague = gameMode !== 'copa' && !isDailyChallenge && !isLinkChallenge && leagueTable?.length > 2;
            const pos = isLeague ? positionsOf(leagueTable) : null;
            const sub = (id) => {
              if (!isLeague) return null;
              const row = leagueTable.find(r => r.id === id);
              return row ? `${pos.get(id)}º · ${row.pts} pts` : null;
            };
            const myPj = leagueTable?.find(r => r.id === myTeamId)?.pj ?? 0;
            const before = isLeague && roundResults && myPj >= currentRound + 1 ? revertResults(leagueTable, roundResults) : null;
            const labelOf = (id) => (id === myTeamId ? (leagueTeams.find(t => t.id === id)?.label || 'Meu Time') : parseTeamLabel(leagueTeams.find(t => t.id === id)?.label || '').baseName);
            return (
              <MatchSummaryModal
                ratings={lastMatchRatings}
                match={activeUserMatch}
                score={roundResults?.find(r => r.homeId === activeUserMatch.homeId && r.awayId === activeUserMatch.awayId)}
                homeTeam={leagueTeams.find(t => t.id === activeUserMatch.homeId)}
                awayTeam={leagueTeams.find(t => t.id === activeUserMatch.awayId)}
                myTeamId={myTeamId}
                myTeamColor={myTeamColor}
                events={liveEvents}
                eyebrow={gameMode === 'copa' ? 'Fim de jogo · Copa do Brasil' : isLinkChallenge ? 'Fim de jogo · Desafio por link' : isDailyChallenge ? 'Fim de jogo · Supercopa' : `Fim de jogo · Rodada ${currentRound + 1}`}
                homeSub={sub(activeUserMatch.homeId)}
                awaySub={sub(activeUserMatch.awayId)}
                impact={before ? classicImpact(before, leagueTable, myTeamId, labelOf) : null}
                onDismiss={() => setShowMatchSummary(false)}
              />
            );
          })()
        )}
        {penaltyPhase && (
          <PenaltyModal
            penaltyPhase={penaltyPhase}
            myTeamColor={myTeamColor}
            auto={simMode === 'auto'}
            onDismiss={() => {
              // Zera o ref ANTES de chamar goNextRound — setPenaltyPhase(null)
              // só reflete no próximo render, e goNextRound (closure velho)
              // ainda leria o penaltyPhase antigo se dependesse só do state.
              penaltyPhaseRef.current = null;
              setPenaltyPhase(null);
              goNextRound();
            }}
          />
        )}
      </main>
      )}
      {showLeaveConfirm && (
        <Layer onClose={() => setShowLeaveConfirm(false)}>
        <div onClick={() => setShowLeaveConfirm(false)} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 360, background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line)', borderRadius: 20, padding: 24, textAlign: 'center' }}>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700, marginBottom: 8 }}>Sair da sala?</div>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 6 }}>
              Você está numa partida com outros jogadores. Voltar ao menu agora desconecta você da sala.
            </p>
            <button onClick={() => { setShowLeaveConfirm(false); leaveMultiplayer(); }} style={{ ...styles.btnPrimary, width: '100%', background: 'var(--danger)', color: '#fff', marginTop: 16 }}>
              Sim, sair da sala
            </button>
            <button onClick={() => setShowLeaveConfirm(false)} style={{ ...styles.btnGhost, marginTop: 10 }}>
              Cancelar, continuar jogando
            </button>
          </div>
        </div>
        </Layer>
      )}
      {showOverwriteConfirm && (
        <Layer onClose={() => setShowOverwriteConfirm(false)}>
        <div onClick={() => setShowOverwriteConfirm(false)} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 360, background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line)', borderRadius: 20, padding: 24, textAlign: 'center' }}>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700, marginBottom: 8 }}>Começar um jogo novo?</div>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 6 }}>
              Você tem uma partida salva em <b>{describePhase(savedPhase)}</b>. Começar de novo substitui ela — não dá pra retomar depois.
            </p>
            <button onClick={confirmNewGameOverSave} style={{ ...styles.btnPrimary, width: '100%', background: 'var(--danger)', color: '#fff', marginTop: 16 }}>
              Começar mesmo assim
            </button>
            <button onClick={() => setShowOverwriteConfirm(false)} style={{ ...styles.btnGhost, marginTop: 10 }}>
              Cancelar, continuar meu jogo salvo
            </button>
          </div>
        </div>
        </Layer>
      )}
      {showAccountModal && (
        <AccountModal
          mode={accountModalMode}
          onGuestChoice={handleGuestChoice}
          onAuthSuccess={handleAuthSuccess}
          onClose={() => setShowAccountModal(false)}
        />
      )}
      {showStreamerSettings && <StreamerSettingsModal onClose={() => setShowStreamerSettings(false)} />}
      {streamerPrefs.enabled && <StreamerDock presets={streamerPresets} joinCode={multiPhase === 'room' && roomCode ? roomCode : null} />}
      {showAccountPanel && currentUser && (
        <AccountPanel
          user={currentUser}
          onUpdateFields={updateAccountFields}
          onClose={() => setShowAccountPanel(false)}
          onLogout={handleLogout}
          onDeleteAccount={handleDeleteAccount}
        />
      )}
    </div>
  );
}

// ============================================================
// TELAS
// ============================================================
// ============================================================
// CROP DE LOGO
// ============================================================
function ImageCropModal({ src, onConfirm, onCancel }) {
  const CROP = 200;
  const canvasRef = useRef(null);
  const imgRef = useRef(new Image());
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const drag = useRef({ active: false, sx: 0, sy: 0, spx: 0, spy: 0 });

  useEffect(() => {
    const img = imgRef.current;
    img.onload = () => {
      const fit = CROP / Math.min(img.naturalWidth, img.naturalHeight);
      setZoom(fit);
      setPan({ x: 0, y: 0 });
      setLoaded(true);
    };
    img.src = src;
  }, [src]);

  useEffect(() => {
    if (!loaded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const img = imgRef.current;
    ctx.clearRect(0, 0, CROP, CROP);
    ctx.save();
    ctx.beginPath();
    ctx.arc(CROP / 2, CROP / 2, CROP / 2, 0, Math.PI * 2);
    ctx.clip();
    const sw = img.naturalWidth * zoom;
    const sh = img.naturalHeight * zoom;
    ctx.drawImage(img, (CROP - sw) / 2 + pan.x, (CROP - sh) / 2 + pan.y, sw, sh);
    ctx.restore();
    ctx.strokeStyle = 'rgba(212,162,60,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(CROP / 2, CROP / 2, CROP / 2 - 1, 0, Math.PI * 2);
    ctx.stroke();
  }, [pan, zoom, loaded]);

  // Pointer Events (não Mouse Events) — cobrem mouse, touch e caneta com a
  // mesma API. Com só onMouse*, arrastar pra reposicionar o logo era
  // impossível no celular (touch não dispara mousemove/mouseup contínuo).
  // setPointerCapture mantém os eventos vindo pro canvas mesmo se o dedo/
  // cursor sair da área dele no meio do arraste.
  const onPD = e => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { active: true, sx: e.clientX, sy: e.clientY, spx: pan.x, spy: pan.y };
  };
  const onPM = e => {
    if (!drag.current.active) return;
    setPan({ x: drag.current.spx + e.clientX - drag.current.sx, y: drag.current.spy + e.clientY - drag.current.sy });
  };
  const onPU = () => { drag.current.active = false; };

  const confirm = () => {
    const out = document.createElement('canvas');
    out.width = 120; out.height = 120;
    const ctx = out.getContext('2d');
    const img = imgRef.current;
    const sc = 120 / CROP;
    ctx.save();
    ctx.beginPath();
    ctx.arc(60, 60, 60, 0, Math.PI * 2);
    ctx.clip();
    const sw = img.naturalWidth * zoom * sc;
    const sh = img.naturalHeight * zoom * sc;
    ctx.drawImage(img, ((CROP - img.naturalWidth * zoom) / 2 + pan.x) * sc, ((CROP - img.naturalHeight * zoom) / 2 + pan.y) * sc, sw, sh);
    ctx.restore();
    onConfirm(out.toDataURL('image/png'));
  };

  return (
    <Layer onClose={onCancel}>
    <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
      <div style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700 }}>Recortar logo do time</div>
      <div style={{ fontSize: 12, color: 'var(--muted)' }}>Arraste para reposicionar · Use o slider para zoom</div>
      <canvas
        ref={canvasRef} width={CROP} height={CROP}
        style={{ borderRadius: '50%', cursor: 'grab', display: 'block', touchAction: 'none' }}
        onPointerDown={onPD} onPointerMove={onPM} onPointerUp={onPU} onPointerCancel={onPU}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>−</span>
        <input type="range" min="0.3" max="4" step="0.05" value={zoom}
          onChange={e => setZoom(Number(e.target.value))}
          style={{ width: 160, accentColor: 'var(--gold-ink)' }}
        />
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>+</span>
      </div>
      <div style={{ display: 'flex', gap: 12 }}>
        <button onClick={onCancel} style={{ padding: '10px 22px', borderRadius: 9, border: '1px solid var(--line-strong)', background: 'transparent', color: 'var(--ink)', cursor: 'pointer', fontSize: 14 }}>Cancelar</button>
        <button onClick={confirm} style={{ padding: '10px 22px', borderRadius: 9, border: 'none', background: 'var(--green)', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: 14 }}>Confirmar recorte</button>
      </div>
    </div>
    </Layer>
  );
}

// ============================================================
// CONTA — modal de entrada (cadastro / login / convidado)
// ============================================================
// Só abre por ação explícita (botão "Entrar / Criar conta" no cabeçalho, ou
// convite contextual no fim de temporada) — nunca mais sozinho ao carregar a
// página. Por isso sempre pode ser fechado: quem abriu, decide quando sair.
function AccountModal({ mode: initialMode = 'choice', onGuestChoice, onAuthSuccess, onClose }) {
  const [mode, setMode] = useState(initialMode);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError('');
    if (mode === 'signup' && !username.trim()) { setError('Escolha um nome de usuário.'); return; }
    if (!email.trim() || !password) { setError('Preencha email e senha.'); return; }
    setLoading(true);
    try {
      const result = mode === 'signup' ? await api.signup(username, email, password) : await api.login(email, password);
      onAuthSuccess(result, mode);
    } catch (err) {
      setError(err.message || 'Algo deu errado. Tente de novo.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layer onClose={onClose}>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 380, background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line)', borderRadius: 20, padding: 28, position: 'relative' }}>
        <button onClick={onClose} aria-label="Fechar" className="tap-target-sm" style={{ position: 'absolute', top: 14, right: 14, background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, cursor: 'pointer', padding: 6, lineHeight: 1 }}><Icon name="close" size={18} /></button>

        {mode === 'choice' && (
          <>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 700, marginBottom: 8, textAlign: 'center' }}>Bem-vindo!</div>
            <p style={{ fontSize: 13, color: 'var(--muted)', textAlign: 'center', marginBottom: 24, lineHeight: 1.5 }}>
              Crie uma conta pra salvar seu time e acessar de qualquer lugar, ou jogue como convidado sem compromisso.
            </p>
            <button onClick={() => setMode('signup')} style={{ ...styles.btnIntro, width: '100%', background: 'var(--green)', color: '#fff', marginBottom: 10 }}>Criar conta</button>
            <button onClick={() => setMode('login')} style={{ ...styles.btnGhost, marginTop: 0, marginBottom: 10 }}>Já tenho conta</button>
            <button onClick={onGuestChoice} style={{ width: '100%', background: 'none', border: 'none', color: 'var(--muted)', fontSize: 13, padding: '8px 0', cursor: 'pointer' }}>
              Jogar como convidado →
            </button>
          </>
        )}

        {(mode === 'signup' || mode === 'login') && (
          <>
            <button onClick={() => setMode('choice')} className="tap-target-sm" style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer', padding: '6px 2px 14px', margin: '0 0 0 -2px', minHeight: 34 }}>&#8592; Voltar</button>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 20, fontWeight: 700, marginBottom: 18 }}>
              {mode === 'signup' ? 'Criar conta' : 'Entrar'}
            </div>
            {mode === 'signup' && (
              <input
                value={username} onChange={e => setUsername(e.target.value)} placeholder="Nome de usuário"
                autoFocus maxLength={20} style={{ ...styles.teamInput, marginBottom: 10 }}
              />
            )}
            <input
              value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" type="email"
              autoFocus={mode !== 'signup'} style={{ ...styles.teamInput, marginBottom: 10 }}
            />
            <input
              value={password} onChange={e => setPassword(e.target.value)} placeholder="Senha (mín. 6 caracteres)" type="password"
              onKeyDown={e => e.key === 'Enter' && submit()}
              style={{ ...styles.teamInput, marginBottom: 14 }}
            />
            {error && <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 12 }}>{error}</div>}
            <button onClick={submit} disabled={loading} style={{ ...styles.btnIntro, width: '100%', background: 'var(--green)', color: '#fff', opacity: loading ? 0.6 : 1 }}>
              {loading ? 'Aguarde…' : mode === 'signup' ? 'Criar conta' : 'Entrar'}
            </button>
          </>
        )}
      </div>
    </div>
    </Layer>
  );
}

// Barrinhas de equalizador — indicador de "tocando agora" reaproveitável.
function EqBars({ color = 'var(--gold)', height = 12 }) {
  return (
    <div style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height, flexShrink: 0 }}>
      {[6, 10, 7, 12, 5, 9, 7, 11, 6].map((h, i) => (
        <div key={i} style={{ width: 3, height: h * (height / 12), borderRadius: 2, background: color, animation: `pulse ${0.5 + i * 0.1}s ease-in-out infinite alternate`, opacity: 0.7 }} />
      ))}
    </div>
  );
}

// ============================================================
// CONTA — painel de edição (time, email/senha, excluir conta)
// ============================================================
function AccountPanel({ user, onUpdateFields, onClose, onLogout, onDeleteAccount }) {
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [error, setError] = useState('');
  const [credError, setCredError] = useState('');
  const [savingCred, setSavingCred] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setUsername(user.username);
    setEmail(user.email);
  }, [user]);

  const saveCredentials = async () => {
    setCredError('');
    const fields = {};
    const normalizedUsername = username.trim();
    if (normalizedUsername && normalizedUsername !== user.username) fields.username = normalizedUsername;
    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail && normalizedEmail !== user.email) fields.email = normalizedEmail;
    if (password) fields.password = password;
    if (Object.keys(fields).length === 0) return;
    // Email/senha são sensíveis o bastante pra exigir confirmação com a senha
    // atual (evita que um token vazado sequestre a conta sozinho).
    if ((fields.email || fields.password) && !currentPassword) {
      setCredError('Informe sua senha atual para confirmar.');
      return;
    }
    if (fields.email || fields.password) fields.currentPassword = currentPassword;
    setSavingCred(true);
    try {
      await onUpdateFields(fields);
      setPassword('');
      setCurrentPassword('');
    } catch (err) {
      setCredError(err.message || 'Erro ao salvar.');
    } finally {
      setSavingCred(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    if (!deletePassword) { setError('Informe sua senha para confirmar a exclusão.'); return; }
    setDeleting(true);
    try { await onDeleteAccount(deletePassword); }
    catch (err) { setError(err.message || 'Erro ao excluir conta.'); setDeleting(false); }
  };

  return (
    <Layer onClose={onClose}>
    <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, overflowY: 'auto' }}>
      <div style={{ width: '100%', maxWidth: 460, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, padding: 28, position: 'relative', maxHeight: '90vh', overflowY: 'auto' }}>
        <button onClick={onClose} aria-label="Fechar" className="tap-target-sm" style={{ position: 'absolute', top: 14, right: 14, background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, cursor: 'pointer', padding: 6, lineHeight: 1 }}><Icon name="close" size={18} /></button>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: 20, fontWeight: 700, marginBottom: 4 }}>{user.username}</div>
        <div className="st-hide-private" style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 20 }}>{user.email}</div>

        <div style={styles.teamEditSection}>
          <div style={styles.teamEditLabel}>Usuário, email e senha</div>
          <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Nome de usuário" maxLength={20} style={styles.teamInput} />
          <input value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" style={{ ...styles.teamInput, marginTop: 8 }} />
          <input value={password} onChange={e => setPassword(e.target.value)} type="password" placeholder="Nova senha (opcional)" style={{ ...styles.teamInput, marginTop: 8 }} />
          <input value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} type="password" placeholder="Senha atual (p/ alterar email ou senha)" style={{ ...styles.teamInput, marginTop: 8 }} />
          {credError && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 6 }}>{credError}</div>}
          <button onClick={saveCredentials} disabled={savingCred} style={{ ...styles.btnSmall, marginTop: 10 }}>
            {savingCred ? 'Salvando…' : 'Salvar'}
          </button>
        </div>

        {error && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 10 }}>{error}</div>}
        {confirmDelete && (
          <input value={deletePassword} onChange={e => setDeletePassword(e.target.value)} type="password" placeholder="Digite sua senha para confirmar" style={{ ...styles.teamInput, marginTop: 10 }} autoFocus />
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
          <button onClick={onLogout} style={{ ...styles.btnGhost, marginTop: 0, flex: 1 }}>Sair</button>
          <button onClick={handleDelete} disabled={deleting} style={{ ...styles.btnGhost, marginTop: 0, flex: 1, borderColor: 'rgba(178,59,59,0.5)', color: 'var(--danger)' }}>
            {confirmDelete ? (deleting ? 'Excluindo…' : 'Confirmar exclusão?') : 'Excluir conta'}
          </button>
        </div>
      </div>
    </div>
    </Layer>
  );
}

const TEAM_BADGES = ['⭐', '🔥', '🦅', '🐯', '🦁', '💎', '⚡', '🏆', '🌊', '🎯', '🛡️', '🌟'];
const TEAM_COLORS = ['#C29A45', '#e05050', '#4a90d9', '#27ae60', '#8e44ad', '#e67e22', '#16a085', '#e91e8c'];

// Estados brasileiros — usado no seletor de UF do time (Ver Clube) e no
// filtro de região do ranking global. Precisa bater com BRAZIL_UFS no
// backend (server/routes/me.ts).
const BRAZIL_UFS = [
  ['AC', 'Acre'], ['AL', 'Alagoas'], ['AP', 'Amapá'], ['AM', 'Amazonas'], ['BA', 'Bahia'],
  ['CE', 'Ceará'], ['DF', 'Distrito Federal'], ['ES', 'Espírito Santo'], ['GO', 'Goiás'],
  ['MA', 'Maranhão'], ['MT', 'Mato Grosso'], ['MS', 'Mato Grosso do Sul'], ['MG', 'Minas Gerais'],
  ['PA', 'Pará'], ['PB', 'Paraíba'], ['PR', 'Paraná'], ['PE', 'Pernambuco'], ['PI', 'Piauí'],
  ['RJ', 'Rio de Janeiro'], ['RN', 'Rio Grande do Norte'], ['RS', 'Rio Grande do Sul'],
  ['RO', 'Rondônia'], ['RR', 'Roraima'], ['SC', 'Santa Catarina'], ['SP', 'São Paulo'],
  ['SE', 'Sergipe'], ['TO', 'Tocantins'],
];

function parseYouTubeId(input) {
  if (!input) return null;
  const s = input.trim();
  // youtu.be/ID
  const short = s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/);
  if (short) return short[1];
  // youtube.com/watch?v=ID
  const long = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (long) return long[1];
  // youtube.com/embed/ID
  const embed = s.match(/embed\/([A-Za-z0-9_-]{11})/);
  if (embed) return embed[1];
  // raw 11-char ID
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  return null;
}

// Supercopa do Brasil (Desafio do Dia) — mostra o time lendário sorteado
// pra hoje e manda pra tela de formação/sorteio pra montar um time do zero
// pra enfrentá-lo, igual começar uma carreira nova.
function DailyChallengeModal({ opponent, myTeamColor, onPick, onClose, isBoss, streak }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const { baseName, achievement } = parseTeamLabel(opponent.label);
  return (
    <Layer onClose={onClose}>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line-strong)', borderRadius: 20, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Supercopa do Brasil</div>
          <button onClick={onClose} className="tap-target-sm" style={{ background: 'none', border: 'none', color: 'var(--ink)', fontSize: 20, cursor: 'pointer', width: 32, height: 32 }}>×</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 16 }}>
          {isBoss
            ? 'Domingo é dia de chefão: um dos times mais fortes da história, ainda mais forte que o normal. Vencer dá +100 pontos no ranking global. Só dá pra jogar uma vez — capricha na escalação!'
            : 'Monte um time do zero (mesmo sorteio de sempre) pra enfrentar o time lendário de hoje, numa partida única. Vencer dá +50 pontos no ranking global. O adversário muda todo dia, e só dá pra jogar uma vez — capricha na escalação!'}
        </p>
        {streak > 0 && (
          <p style={{ fontSize: 12.5, color: 'var(--gold-ink)', fontWeight: 600, margin: '-6px 0 14px' }}>
            Você está em {streak} dia{streak === 1 ? '' : 's'} seguido{streak === 1 ? '' : 's'}. Jogue hoje para não perder a sequência.
          </p>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 12, border: `1px solid ${hexToRgba(mc, 0.35)}`, background: hexToRgba(mc, 0.08), marginBottom: 16 }}>
          {CLUB_LOGOS[opponent.club] && (
            <img src={CLUB_LOGOS[opponent.club]} alt="" style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'contain', background: 'var(--surface)', flexShrink: 0 }} onError={e => { e.currentTarget.style.display = 'none'; }} />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, color: isBoss ? 'var(--danger)' : 'var(--muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4 }}>{isBoss ? 'Chefão de domingo' : 'Adversário de hoje'}</div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{baseName} <span style={{ opacity: 0.5, fontWeight: 400 }}>{opponent.year}</span></div>
            {achievement && <div style={{ fontSize: 11, color: mc, marginTop: 1 }}>{achievement}</div>}
          </div>
        </div>
        <button
          onClick={() => onPick(opponent)}
          style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff' }}
        >
          Montar meu time →
        </button>
      </div>
    </div>
    </Layer>
  );
}

// ── Desafio por link: telas ───────────────────────────────────────────
function squadHighlights(pitch) {
  return Object.values(pitch || {}).filter(p => !p.isBench).sort((a, b) => (b.ovr || 0) - (a.ovr || 0)).slice(0, 3);
}
function IncomingChallengeModal({ challenge, myTeamColor, onAccept, onClose }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  if (challenge?.invalid) {
    return (
      <Layer onClose={onClose}>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div role="dialog" aria-label="Desafio por link" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 420, background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 20, padding: 20 }}>
          <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>Link de desafio inválido</div>
          <p style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 14 }}>Esse link está incompleto ou é de uma versão antiga do jogo. Peça para seu amigo gerar outro.</p>
          <button onClick={onClose} style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff' }}>Ir para o início</button>
        </div>
      </div>
      </Layer>
    );
  }
  const starters = Object.fromEntries(Object.entries(challenge.pitch).filter(([, p]) => !p.isBench));
  const ovr = teamStrength(starters);
  const formationLabel = challenge.formationKey === 'custom' ? 'Formação livre' : (FORMATIONS[challenge.formationKey]?.label || '');
  const stars = squadHighlights(challenge.pitch);
  return (
    <Layer onClose={onClose}>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div role="dialog" aria-label="Desafio por link" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 460, maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto', background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line-strong)', borderRadius: 20, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>Desafio por link</div>
          <button onClick={onClose} aria-label="Fechar" className="tap-target-sm" style={{ background: 'none', border: 'none', color: 'var(--ink)', fontSize: 20, cursor: 'pointer', width: 32, height: 32 }}>×</button>
        </div>
        <div style={{ fontWeight: 700, fontSize: 20, margin: '4px 0 6px' }}>{challenge.name ? `${challenge.name} te desafiou` : 'Seu amigo te desafiou'}</div>
        <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 14 }}>Monte o seu time no draft e enfrente o time que seu amigo montou, num jogo único.</p>
        <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
          <div style={{ flex: 1, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)' }}>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>OVR do time</div>
            <div style={{ fontWeight: 700, fontSize: 20 }}>{Number(ovr).toFixed(1).replace('.', ',')}</div>
          </div>
          <div style={{ flex: 1, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)' }}>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>Esquema</div>
            <div style={{ fontWeight: 700, fontSize: 15, marginTop: 4 }}>{formationLabel}</div>
          </div>
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 }}>Destaques</div>
        {stars.map(p => (
          <div key={p.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '5px 0', borderTop: '1px solid var(--line)' }}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><b>{p.name}</b> <span style={{ color: 'var(--muted)' }}>{p.teamLabel}</span></span>
            <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, flexShrink: 0 }}>{p.ovr}</span>
          </div>
        ))}
        <button onClick={onAccept} style={{ ...styles.btnPrimary, width: '100%', marginTop: 16, background: mc, color: '#fff' }}>Aceitar o desafio →</button>
      </div>
    </div>
    </Layer>
  );
}

function LinkShareModal({ url, myTeamColor, onClose }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  };
  const share = async () => {
    try { await navigator.share({ title: 'Brasileirão Lendário', text: 'Te desafio: monte seu time e tente ganhar do meu.', url }); } catch { /* cancelado */ }
  };
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return (
    <Layer onClose={onClose}>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div role="dialog" aria-label="Link do desafio" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 460, background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 20, padding: 20 }}>
        <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>Desafio por link</div>
        <div style={{ fontWeight: 700, fontSize: 19, margin: '4px 0 6px' }}>Seu desafio está pronto</div>
        <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 12 }}>Mande o link para quem você quiser. Quem abrir monta o próprio time e joga contra o seu, na hora que puder. O link guarda o seu elenco.</p>
        <input readOnly value={url} onFocus={e => e.target.select()} aria-label="Link do desafio" style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line-strong)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 12.5, fontFamily: 'var(--font-mono)', marginBottom: 12 }} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={copy} style={{ ...styles.btnPrimary, flex: '1 1 140px', background: mc, color: '#fff' }}>{copied ? 'Link copiado' : 'Copiar link'}</button>
          {canShare && <button onClick={share} style={{ ...styles.btnPrimary, flex: '1 1 140px', background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--line-strong)' }}>Compartilhar</button>}
        </div>
        <button onClick={onClose} style={{ marginTop: 12, width: '100%', background: 'none', border: 'none', color: 'var(--muted)', fontSize: 13, cursor: 'pointer', padding: 8 }}>Voltar ao início</button>
      </div>
    </div>
    </Layer>
  );
}

function LinkChallengeResults({ modePoints, leagueTable, myTeamId, myTeamColor, opponentName, onChallengeBack, onExit }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const me = leagueTable.find(t => t.id === myTeamId);
  const opp = leagueTable.find(t => t.id !== myTeamId);
  const gf = me?.gp ?? 0;
  const ga = opp?.gp ?? 0;
  const result = gf > ga ? 'win' : gf < ga ? 'loss' : 'draw';
  const name = opponentName || 'seu amigo';
  const ofName = opponentName ? `de ${opponentName}` : 'do seu amigo';
  return (
    <div style={styles.card} className="card-mob">
      <div style={styles.eyebrow}>Desafio por link · resultado</div>
      <h2 style={styles.h2}>{result === 'win' ? `Você venceu o desafio ${ofName}!` : result === 'loss' ? `${opponentName || 'Seu amigo'} venceu o desafio` : 'Empate no desafio'}</h2>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18, margin: '18px 0', fontSize: 15 }}>
        <span style={{ fontWeight: 700, textAlign: 'right', flex: 1, minWidth: 0 }}>{me?.label || 'Meu Time'}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 30, flexShrink: 0 }}>{gf} × {ga}</span>
        <span style={{ fontWeight: 700, flex: 1, minWidth: 0 }}>{opp?.label || name}</span>
      </div>
      <p style={{ fontSize: 13, color: 'var(--muted)', textAlign: 'center', lineHeight: 1.5, marginBottom: 18 }}>
        Conte o resultado para {name} e devolva o desafio com o seu time.
      </p>
      <RankingPointsNote state={modePoints} style={{ marginTop: -8, marginBottom: 16 }} />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button onClick={onChallengeBack} style={{ ...styles.btnPrimary, flex: '1 1 200px', background: mc, color: '#fff' }}>Desafiar de volta com meu time</button>
        <button onClick={onExit} style={{ ...styles.btnPrimary, flex: '1 1 160px', background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--line-strong)' }}>Voltar ao início</button>
      </div>
    </div>
  );
}

// Duelo 1x1 (sala de amigos): ida e volta, decide o agregado; empate vai
// pros pênaltis, semeados pela sala (todo mundo vê o mesmo vencedor).
function duelOutcome(leagueTable, leagueTeams, seed) {
  const [a, b] = leagueTable;
  if (!a || !b) return null;
  let winnerId = a.gp > b.gp ? a.id : b.gp > a.gp ? b.id : null;
  let pens = null;
  if (!winnerId) {
    const ids = [a.id, b.id].sort();
    pens = simulatePenalties(ids[0], ids[1], leagueTeams, matchPrng(seed, 'duel-pen', ids[0], ids[1]));
    winnerId = pens.winner;
  }
  return { a, b, winnerId, pens };
}
function DuelResultPanel({ modePoints, leagueTable, leagueTeams, myTeamId, seed, mc }) {
  const out = duelOutcome(leagueTable, leagueTeams, seed);
  if (!out) return null;
  const { a, b, winnerId, pens } = out;
  const aggA = a.gp, aggB = b.gp;
  const nameOf = (id) => leagueTeams.find(t => t.id === id)?.label || 'Jogador';
  const iWon = winnerId === myTeamId;
  const penLine = pens ? (() => {
    const ids = [a.id, b.id].sort();
    const g = { [ids[0]]: pens.goalsA, [ids[1]]: pens.goalsB };
    return `${g[a.id]} × ${g[b.id]} nos pênaltis`;
  })() : null;
  return (
    <div style={{ borderRadius: 16, padding: '16px 18px', marginBottom: 16, border: `1px solid ${iWon ? 'var(--gold-ink)' : 'var(--line-strong)'}`, background: iWon ? 'var(--gold-tint)' : 'var(--surface)' }}>
      <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>Duelo 1x1 · ida e volta</div>
      <div style={{ fontWeight: 700, fontSize: 20, margin: '4px 0 8px', color: iWon ? mc : 'var(--ink)' }}>{iWon ? 'Você venceu o duelo!' : `${nameOf(winnerId)} venceu o duelo`}</div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, fontSize: 14 }}>
        <span style={{ flex: 1, textAlign: 'right', fontWeight: 600, minWidth: 0 }}>{nameOf(a.id)}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 26, flexShrink: 0 }}>{aggA} × {aggB}</span>
        <span style={{ flex: 1, fontWeight: 600, minWidth: 0 }}>{nameOf(b.id)}</span>
      </div>
      <div style={{ textAlign: 'center', fontSize: 12.5, color: 'var(--muted)', marginTop: 6 }}>Placar agregado{penLine ? ` · ${penLine}` : ''}</div>
      <RankingPointsNote state={modePoints} style={{ marginBottom: 0 }} />
    </div>
  );
}

// Brasileirão Atual — Desafio do dia: mostra a missão (time, rodada, tabela
// REAL daquele momento ao redor do time e o objetivo) antes de começar.
const atualTeamName = (id) => (TEAMS.find(t => t.id === id)?.label || id).replace(/\s+2026$/, '');
function MissionTableSnippet({ table, highlightId, targetPosition }) {
  const myIdx = table.findIndex(r => r.id === highlightId);
  // Janela de 6 linhas que mostra o time e a linha do objetivo.
  const lo = Math.max(0, Math.min(myIdx, targetPosition - 1) - 1);
  const hi = Math.min(table.length, Math.max(myIdx, targetPosition - 1) + 2);
  const rows = table.slice(lo, Math.max(hi, lo + 5)).map((r, k) => ({ ...r, pos: lo + k + 1 }));
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', fontSize: 12.5 }}>
      {rows.map(r => {
        const mine = r.id === highlightId;
        const boundary = r.pos === targetPosition;
        return (
          <div key={r.id} style={{ display: 'grid', gridTemplateColumns: '26px 1fr 34px 34px', gap: 6, alignItems: 'center', padding: '6px 10px', background: mine ? 'var(--gold-tint)' : 'var(--surface)', fontWeight: mine ? 700 : 500, borderBottom: boundary ? '2px dashed var(--gold-ink)' : '1px solid var(--line)' }}>
            <span style={{ fontFamily: 'var(--font-mono)', color: r.pos >= 17 ? 'var(--danger)' : 'var(--muted)' }}>{r.pos}º</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{atualTeamName(r.id)}</span>
            <span style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--muted)' }}>{r.pj}j</span>
            <span style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{r.pts}</span>
          </div>
        );
      })}
    </div>
  );
}

function AtualMissionModal({ mission, alreadyPlayed, myTeamColor, onStart, onClose, currentUser }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const team = TEAMS.find(t => t.id === mission.teamId);
  const name = atualTeamName(mission.teamId);
  const table = useMemo(() => missionTableBefore(mission.dateKey, mission.startRound), [mission.dateKey, mission.startRound]);
  const gapText = mission.gap > 0 ? `${mission.gap} ponto${mission.gap === 1 ? '' : 's'} atrás` : mission.gap === 0 ? 'empatado em pontos' : `${-mission.gap} à frente, mas atrás no desempate`;
  const refLabel = mission.type === 'titulo' ? 'do líder' : mission.type === 'g4' ? `do ${LIBERTADORES_SPOTS}º colocado` : 'do 16º colocado';
  return (
    <Layer onClose={onClose}>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div role="dialog" aria-label="Desafio do dia do Brasileirão 2027" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto', background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line-strong)', borderRadius: 20, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>Brasileirão 2027 · Desafio do dia</div>
          <button onClick={onClose} aria-label="Fechar" className="tap-target-sm" style={{ background: 'none', border: 'none', color: 'var(--ink)', fontSize: 20, cursor: 'pointer', width: 32, height: 32 }}>×</button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '6px 0 12px' }}>
          {team && CLUB_LOGOS[team.club] && (
            <img src={CLUB_LOGOS[team.club]} alt="" style={{ width: 44, height: 44, objectFit: 'contain', flexShrink: 0 }} onError={e => { e.currentTarget.style.display = 'none'; }} />
          )}
          <div>
            <div style={{ fontWeight: 700, fontSize: 19, lineHeight: 1.2 }}>{mission.verb}: {name}</div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>Assuma na rodada {mission.startRound} · {mission.remaining} rodadas pela frente</div>
          </div>
        </div>
        <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)', marginBottom: 12 }}>
          Brasileirão 2027, tabela antes da rodada {mission.startRound} (rodadas anteriores simuladas, iguais pra todo mundo hoje): {name} está em <b>{mission.startPos}º</b>, {gapText} {refLabel}. Seu objetivo é <b>{mission.goal}</b>.
        </p>
        <MissionTableSnippet table={table} highlightId={mission.teamId} targetPosition={mission.targetPosition} />
        <div style={{ fontSize: 12.5, color: 'var(--gold-ink)', fontWeight: 600, margin: '12px 0 14px' }}>
          Cumpriu: +{ATUAL_MISSION_POINTS} pontos no ranking{currentUser ? '' : ' (com conta)'}. Uma tentativa por dia.
        </div>
        {alreadyPlayed ? (
          <div style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--surface-2)', fontSize: 13, textAlign: 'center', color: 'var(--ink-2)' }}>
            Você já usou a tentativa de hoje. Amanhã sai uma missão nova.
          </div>
        ) : (
          <button onClick={onStart} style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff' }}>
            Aceitar a missão →
          </button>
        )}
      </div>
    </div>
    </Layer>
  );
}

function AtualMissionResultPanel({ mission, outcome, leagueTable, myTeamId, currentUser, onOpenAccount }) {
  const finalPosition = outcome?.finalPosition ?? (leagueTable.findIndex(t => t.id === myTeamId) + 1);
  const success = outcome?.success ?? missionSucceeded(mission, finalPosition);
  const name = atualTeamName(mission.teamId);
  let pointsLine = null;
  if (success) {
    if (!currentUser) pointsLine = <>Com uma conta, essa missão valeria +{ATUAL_MISSION_POINTS} pontos no ranking. <button onClick={onOpenAccount} style={{ background: 'none', border: 'none', padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Criar conta</button></>;
    else if (!outcome?.synced) pointsLine = 'Registrando os pontos…';
    else if (outcome?.failed) pointsLine = 'Não deu para registrar os pontos agora.';
    else if (outcome?.alreadyClaimed) pointsLine = 'A missão de hoje já tinha sido registrada.';
    else pointsLine = `+${outcome?.pointsEarned || ATUAL_MISSION_POINTS} pontos no ranking global.`;
  }
  return (
    <div style={{ borderRadius: 16, padding: '16px 18px', marginBottom: 16, border: `1px solid ${success ? 'var(--gold-ink)' : 'var(--line-strong)'}`, background: success ? 'var(--gold-tint)' : 'var(--surface)' }}>
      <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>Desafio do dia · {mission.verb}</div>
      <div style={{ fontWeight: 700, fontSize: 20, margin: '4px 0 6px' }}>{success ? 'Missão cumprida!' : 'Missão não cumprida'}</div>
      <div style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
        {name} assumiu em {mission.startPos}º na rodada {mission.startRound} e terminou em <b>{finalPosition}º</b>. O objetivo era {mission.goal}.
      </div>
      {pointsLine && <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--gold-ink)', marginTop: 8 }}>{pointsLine}</div>}
      {!success && <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 8 }}>Amanhã sai uma missão nova.</div>}
    </div>
  );
}

// Objetivos em destaque na home — curadoria de 4 (não a galeria de 25 inteira,
// pra não poluir a primeira tela). Mistura metas binárias (sem barra, ex.:
// título invicto) com metas quantitativas (com barra, via getAchievementProgress).
const FEATURED_ACHIEVEMENT_IDS = ['unbeaten_league_champion', 'goals_1000', 'dynasty', 'veteran'];

// Teto de emblemas mostrados no grid de "Meu Clube" antes de virar um "+N"
// que abre a galeria completa — o catálogo já passa de 200 conquistas, e
// listar todas as desbloqueadas de um jogador ativo sem limite virava uma
// parede de ícones.
const ACHIEVEMENTS_PREVIEW_LIMIT = 11;

// Selo de tamanho do acervo: quantos clubes, elencos e jogadores dá pra
// sortear. Substitui contagem de contas cadastradas/ativas (ver GAME_STATS
// acima) nos dois lugares em que a home e o ranking mostravam esse tipo de
// número de cara.
function GameStatsBar({ style }) {
  const items = [
    ['home', GAME_STATS.clubs, 'clubes'],
    ['list', GAME_STATS.squads, 'elencos históricos'],
    ['ball', GAME_STATS.players.toLocaleString('pt-BR'), 'jogadores'],
  ];
  return (
    <div style={style}>
      {items.map(([icon, n, label], i) => (
        <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px 0' }}>
          {i > 0 && <span style={styles.gameStatsDivider} />}
          <span style={styles.gameStatsPill}>
            <span style={{ opacity: 0.85, display: 'inline-flex' }}><Icon name={icon} size={13} /></span>
            <b style={{ color: 'var(--ink)' }}>{n}</b> {label}
          </span>
        </span>
      ))}
    </div>
  );
}

function Intro({ onNewGameCrumb, onStart, onSetGameMode, difficulty, onSetDifficulty, myTeamColor, myTeamLogo, myTeamBadge, currentUser, onUpdateFields, onMultiPlayer, onNavigateInfo, onNavigateTeams, onOpenSerieAtual, onOpenSimulator2026, livreTeamIds, onClearLivre, onOpenLivrePicker, onOpenCareer, dailyChallenge, dailyChallengeAlreadyPlayed, onOpenDailyChallenge, atualMission, atualMissionAlreadyPlayed, onOpenAtualMission }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [showClub, setShowClub] = useState(false);
  const [showAchievements, setShowAchievements] = useState(false);
  const [showWeeklyTeam, setShowWeeklyTeam] = useState(false);
  const [pendingMode, setPendingMode] = useState(null); // modo clicado aguardando escolha de dificuldade no modal
  useEffect(() => { onNewGameCrumb?.(pendingMode?.title || null); return () => onNewGameCrumb?.(null); }, [pendingMode, onNewGameCrumb]);
  const weeklyCraque = WEEKLY_TEAM_OF_THE_WEEK.players.find(p => p.craque);
  // Banner de lançamento do Modo Carreira — pedido explícito do usuário ao
  // liberar o modo pra produção (2026-11-09: "notificação muito chamativa"
  // sobre o modo liberado + elencos 100% atualizados). Dispensa igual o
  // banner de instalar o PWA: um "×" e lembra via localStorage, não volta a
  // incomodar depois de fechado uma vez.
  const [careerLaunchDismissed, setCareerLaunchDismissed] = useState(() => {
    try { return localStorage.getItem('brl_career_launch_dismissed') === '1'; } catch { return false; }
  });
  const dismissCareerLaunch = () => {
    setCareerLaunchDismissed(true);
    try { localStorage.setItem('brl_career_launch_dismissed', '1'); } catch { /* ignora */ }
  };

  // A home em si (hero em diante) foi reconstruída no redesign de tema claro
  // (2026-11-12) e vive em src/home/HomeLanding.jsx — o Intro continua só
  // dono do estado dos modais abaixo (nenhum deles mudou de comportamento),
  // repassando pra lá só os callbacks pra abri-los.
  return (
    <>
      <HomeLanding
        onStart={onStart}
        onSetGameMode={onSetGameMode}
        myTeamColor={mc}
        myTeamLogo={myTeamLogo}
        myTeamBadge={myTeamBadge}
        currentUser={currentUser}
        onMultiPlayer={onMultiPlayer}
        onNavigateInfo={onNavigateInfo}
        onNavigateTeams={onNavigateTeams}
        onOpenSerieAtual={onOpenSerieAtual}
        onOpenSimulator2026={onOpenSimulator2026}
        livreTeamIds={livreTeamIds}
        onClearLivre={onClearLivre}
        onOpenLivrePicker={onOpenLivrePicker}
        onOpenCareer={onOpenCareer}
        dailyChallenge={dailyChallenge}
        dailyChallengeAlreadyPlayed={dailyChallengeAlreadyPlayed}
        dailyStreak={(() => {
          if (!dailyChallenge) return 0;
          const local = readLocalDailyStreak(dailyChallenge.dateKey);
          if (!currentUser) return local.streak;
          const alive = [dailyChallenge.dateKey, previousDateKey(dailyChallenge.dateKey)].includes(currentUser.last_daily_played_date);
          return alive ? (currentUser.daily_streak || 0) : 0;
        })()}
        onOpenDailyChallenge={onOpenDailyChallenge}
        atualMission={atualMission}
        atualMissionAlreadyPlayed={atualMissionAlreadyPlayed}
        atualMissionLabel={atualMission ? `${atualMission.verb}: ${atualTeamName(atualMission.teamId)}` : ''}
        onOpenAtualMission={onOpenAtualMission}
        careerLocked={CAREER_MODE_LOCKED}
        careerLaunchDismissed={careerLaunchDismissed}
        onDismissCareerLaunch={dismissCareerLaunch}
        weeklyTeam={WEEKLY_TEAM_OF_THE_WEEK}
        weeklyCraque={weeklyCraque}
        weekRoleInfo={WEEK_ROLE_INFO}
        weekLineTopPct={WEEK_LINE_TOP_PCT}
        gameStats={GAME_STATS}
        achievementsTotal={Object.keys(ACHIEVEMENT_CATALOG).length}
        featuredAchievementIds={FEATURED_ACHIEVEMENT_IDS}
        FeaturedAchievementCard={FeaturedAchievementCard}
        onOpenClub={() => setShowClub(true)}
        onOpenAchievements={() => setShowAchievements(true)}
        onOpenWeeklyTeam={() => setShowWeeklyTeam(true)}
        onPickMode={mode => setPendingMode(mode)}
      />

      {showClub && (
        <ClubHistoryModal user={currentUser} myTeamLogo={myTeamLogo} myTeamBadge={myTeamBadge} myTeamColor={myTeamColor} onUpdateFields={onUpdateFields} onClose={() => setShowClub(false)} />
      )}
      {showAchievements && currentUser && (
        <AchievementsModal user={currentUser} onClose={() => setShowAchievements(false)} />
      )}
      {showWeeklyTeam && (
        <WeeklyTeamModal
          weeks={WEEKLY_TEAMS}
          roleInfo={WEEK_ROLE_INFO}
          lineTopPct={WEEK_LINE_TOP_PCT}
          onClose={() => setShowWeeklyTeam(false)}
          // "Montar time com esses cards": o mesmo começo de jogo do botão
          // "Começar a jogar" da home (Brasileirão Lendário → dificuldade).
          onBuildTeam={() => {
            setShowWeeklyTeam(false);
            setPendingMode({
              id: 'serieab', color: mc, title: 'Brasileirão Lendário', sub: '40 times · Série A e B',
              onConfirm: () => { onSetGameMode('serieab'); onClearLivre(); onStart(); },
            });
          }}
        />
      )}
      {pendingMode && (
        <ModeDifficultyModal
          mode={pendingMode}
          difficulty={difficulty}
          onSetDifficulty={onSetDifficulty}
          onConfirm={() => { pendingMode.onConfirm(); setPendingMode(null); }}
          onClose={() => setPendingMode(null)}
          myTeamColor={pendingMode.color || mc}
        />
      )}
    </>
  );
}

// Modal de dificuldade por modo — aberto ao clicar num dos cards de modo na
// home (exceto Modo Carreira, que não usa dificuldade). Junta escolha de
// dificuldade + entrar no modo num só passo, em vez de ter uma seção de
// dificuldade solta na home valendo pra "o modo atual" de forma implícita.
// Informações de cada modo para o modal de "Novo jogo" (redesenho de
// 2026-11-13, jogo-dificuldade-mockup.html). Modo sem entrada aqui usa o
// `sub` do próprio card da home.
const MODE_NEWGAME_INFO = {
  serieab: { tagline: 'Pontos corridos com campeões de todas as eras', chips: ['40 times', 'Série A e B', '38 rodadas', 'Draft de 16 jogadores'], cta: 'Escolher esquema tático' },
  copa: { tagline: 'Mata-mata com campeões de todas as eras', chips: ['32 times', 'Mata-mata', 'Ida e volta', 'Draft de 16 jogadores'], cta: 'Escolher esquema tático' },
  atual2026: { tagline: 'Os clubes reais da Série A de 2026', chips: ['20 times', 'Série A 2026', '38 rodadas', 'Elencos reais'], cta: 'Escolher clube' },
};
// Texto longo de cada dificuldade (o curto continua em DIFFICULTY_LEVELS.desc).
const DIFFICULTY_LONG = {
  facil: 'a IA joga abaixo do seu nível de papel. Bom para aprender o draft e testar esquemas sem pressão.',
  normal: 'a IA joga com o OVR original dos times sorteados. O resultado depende só das suas escolhas.',
  dificil: 'a IA joga acima do seu nível de papel. Um bom draft ainda briga pelo título, mas não dá para errar muito nas escolhas.',
  lendario: 'a IA fica bem mais forte. Só um elenco excepcional briga pelo título.',
};
const DIFFICULTY_BARS = { facil: [1, '#2E8B57'], normal: [2, '#8C9A91'], dificil: [3, '#B7791F'], lendario: [4, '#B23B3B'] };

function ModeDifficultyModal({ mode, difficulty, onSetDifficulty, onConfirm, onClose }) {
  const info = MODE_NEWGAME_INFO[mode.id] || { tagline: mode.sub, chips: [], cta: 'Continuar' };
  const goRef = useRef(null);
  useEffect(() => {
    goRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const keys = Object.keys(DIFFICULTY_LEVELS);
  const onRadioKey = (e) => {
    const i = keys.indexOf(difficulty);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); onSetDifficulty(keys[(i + 1) % keys.length]); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); onSetDifficulty(keys[(i - 1 + keys.length) % keys.length]); }
  };
  const aiText = (adj) => (adj === 0 ? 'IA com OVR original' : `IA ${adj > 0 ? '+' : '−'}${Math.abs(adj)} de OVR`);
  const cur = DIFFICULTY_LEVELS[difficulty];
  return (
    <Layer onClose={onClose}>
    <div className="ng-overlay" onClick={onClose} role="presentation">
      <div className="ng-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ng-modal-title">
        <div className="ng-mh">
          <div className="ng-mh-ic" aria-hidden="true"><Icon name="trophy" size={26} /></div>
          <div style={{ minWidth: 0 }}>
            <span className="ng-mono">Novo jogo</span>
            <h2 id="ng-modal-title">{mode.title}</h2>
            <small>{info.tagline}</small>
          </div>
          <button type="button" className="ng-x" onClick={onClose} aria-label="Fechar"><Icon name="close" size={16} /></button>
        </div>
        {info.chips.length > 0 && <div className="ng-fmt">{info.chips.map(c => <span key={c}>{c}</span>)}</div>}
        <div className="ng-lbl"><span className="ng-mono" id="ng-diff-lbl">Escolha a dificuldade</span><span className="ng-small">Multiplica seus pontos no ranking</span></div>
        <div className="ng-opts" role="radiogroup" aria-labelledby="ng-diff-lbl" onKeyDown={onRadioKey}>
          {keys.map(key => {
            const d = DIFFICULTY_LEVELS[key];
            const on = difficulty === key;
            const [n, color] = DIFFICULTY_BARS[key] || [1, '#8C9A91'];
            const mult = DIFFICULTY_UI[key]?.mult || '';
            return (
              <button
                key={key} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1}
                className={`ng-op${on ? ' ng-on' : ''}`} onClick={() => onSetDifficulty(key)}
              >
                <b>{d.short}</b>
                {on && <span className="ng-check" aria-hidden="true"><Icon name="check" size={13} strokeWidth={2.4} /></span>}
                <span className="ng-lv" aria-hidden="true">{[0, 1, 2, 3].map(i => <i key={i} style={i < n ? { background: color } : undefined} />)}</span>
                <span className="ng-ai">{aiText(d.aiOvrAdjust)}</span>
                <span className="ng-mult" style={on ? { color: 'var(--gold-ink)' } : undefined}>{mult} {mult === '× 1' ? 'ponto' : 'pontos'}</span>
              </button>
            );
          })}
        </div>
        <div className="ng-desc" aria-live="polite"><Icon name="star" size={18} /><span><b>{cur?.label}:</b> {DIFFICULTY_LONG[difficulty] || cur?.desc}</span></div>
        <div className="ng-mf">
          <span className="ng-small">A escolha fica salva para os próximos jogos.</span>
          <button type="button" ref={goRef} className="ng-go" onClick={onConfirm}>{info.cta}<Icon name="chevronRight" size={16} /></button>
        </div>
      </div>
    </div>
    </Layer>
  );
}


// Onde cada função entra no desenho do campo (0 = linha de fundo/goleiro,
// 5 = linha de ataque) e a sigla curta pra caber no chip do jogador. Posição
// que não bate com nenhuma chave aqui (rótulo inesperado) cai numa linha do
// meio por padrão, em vez de quebrar o layout.
const WEEK_ROLE_INFO = {
  'Goleiro': { line: 0, abbr: 'GOL' },
  'Lateral-Direito': { line: 1, abbr: 'LD' },
  'Lateral-Esquerdo': { line: 1, abbr: 'LE' },
  'Zagueiro': { line: 1, abbr: 'ZAG' },
  'Volante': { line: 2, abbr: 'VOL' },
  'Meia': { line: 3, abbr: 'MEI' },
  'Meia-Direita': { line: 3, abbr: 'MD' },
  'Meia-Esquerda': { line: 3, abbr: 'ME' },
  'Meio-Campo': { line: 3, abbr: 'MEI' },
  'Ponta-Direita': { line: 4, abbr: 'PD' },
  'Ponta-Esquerda': { line: 4, abbr: 'PE' },
  'Atacante': { line: 5, abbr: 'ATA' },
};
const WEEK_LINE_TOP_PCT = { 0: 90, 1: 74, 2: 58, 3: 42, 4: 24, 5: 8 };

// "Ver meu Clube" — histórico de carreira completo da conta (jogos, V/E/D,
// gols marcados/sofridos, títulos, conquistas). Reaproveita os campos
// career_* que o servidor já acumula a cada temporada registrada.
function ClubHistoryModal({ user, myTeamLogo, myTeamBadge, myTeamColor, onClose, onUpdateFields }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const mp = user?.career_matches_played || 0;
  const w = user?.career_wins || 0;
  const d = user?.career_draws || 0;
  const l = user?.career_losses || 0;
  const winPct = mp > 0 ? Math.round((w / mp) * 100) : 0;
  const gp = user?.career_goals || 0;
  const gc = user?.career_conceded || 0;
  const gd = gp - gc;
  const assists = user?.career_assists || 0;
  const unlockedCount = (user?.achievements || []).length;
  const totalAchievements = Object.keys(ACHIEVEMENT_CATALOG).length;
  // Recordes de carreira: o servidor já calcula e guarda tudo isso
  // (routes/me.ts, season-result) mas essa tela — que é justamente o lugar
  // certo pra mostrar a história do clube — não exibia nenhum deles.
  const bestPosition = user?.best_position ?? null;
  const bestGoalDiff = user?.best_goal_diff ?? null;
  const bestTeamOvr = user?.best_team_ovr ?? null;
  const bestPlayerOvr = user?.best_player_ovr ?? null;
  const rankingPoints = user?.ranking_points ?? 0;
  const unbeatenTitles = (user?.unbeaten_titles_brasileirao || 0) + (user?.unbeaten_titles_copa || 0);
  const multiplayerWins = user?.multiplayer_wins || 0;

  const fileInputRef = useRef(null);
  const [cropSrc, setCropSrc] = useState(null);
  const [name, setName] = useState(user?.team_name || '');
  const [city, setCity] = useState(user?.team_city || '');
  const [stadium, setStadium] = useState(user?.team_stadium || '');
  const [coach, setCoach] = useState(user?.team_coach || '');
  const [error, setError] = useState('');
  const [showAchievements, setShowAchievements] = useState(false);

  // 'off' | 'default' | 'hino' | 'youtube' — começava sempre em 'default'
  // (a trilha padrão tocando alto, sozinha, com autoplay) toda vez que essa
  // tela abria, mesmo pra quem tinha desligado da última vez — o estado
  // nunca sobrevivia ao fechar o modal. Persiste a escolha (ver
  // setAudioModePersist abaixo) e começa desligado por padrão na primeira
  // vez, em vez de assumir que todo mundo quer áudio tocando sozinho assim
  // que abre a tela.
  const [audioMode, setAudioMode] = useState(() => {
    try { return localStorage.getItem('brl_club_ambient_mode') || 'off'; } catch { return 'off'; }
  });
  const setAudioModePersist = (mode) => {
    setAudioMode(mode);
    try { localStorage.setItem('brl_club_ambient_mode', mode); } catch { /* ignore */ }
  };
  const [ytInput, setYtInput] = useState('');
  const [ytId, setYtId] = useState(null);

  const [goalAudioMode, setGoalAudioMode] = useState('idle'); // 'idle' | 'record' | 'link'
  const [goalAudioLinkInput, setGoalAudioLinkInput] = useState('');
  const [isRecordingGoal, setIsRecordingGoal] = useState(false);
  const [recordedGoalPreviewUrl, setRecordedGoalPreviewUrl] = useState(null);
  const [recordedGoalDataUrl, setRecordedGoalDataUrl] = useState(null);
  const [goalAudioError, setGoalAudioError] = useState('');
  const goalMediaRecorderRef = useRef(null);
  const goalRecordTimeoutRef = useRef(null);
  const goalAudioFileInputRef = useRef(null);

  const anthemClub = clubFromLogo(myTeamLogo);
  const anthemId = anthemClub && CLUB_ANTHEMS[anthemClub];
  // Só um dos três modos toca por vez ('hino' ou 'youtube' — 'default' é o
  // <audio> local, sem esse problema), então um hook só, apontado pro vídeo
  // do modo ativo, cobre os dois. Mesmo bug do hino do campeão: um <iframe
  // autoplay=1> cru nunca tocava som de verdade em navegador nenhum.
  const ambientVideoId = audioMode === 'hino' ? (anthemId || null) : audioMode === 'youtube' ? ytId : null;
  const ambientPlayer = useMutedAutoplayYouTube(ambientVideoId);

  useEffect(() => {
    setName(user?.team_name || '');
    setCity(user?.team_city || '');
    setStadium(user?.team_stadium || '');
    setCoach(user?.team_coach || '');
  }, [user]);

  const commitField = async (field, value) => {
    setError('');
    try { await onUpdateFields({ [field]: value }); }
    catch (err) { setError(err.message || 'Erro ao salvar.'); }
  };

  const handleFileChange = e => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setCropSrc(url);
    e.target.value = '';
  };

  const applyYoutube = () => {
    const id = parseYouTubeId(ytInput);
    if (id) setYtId(id);
  };

  const startGoalRecording = async () => {
    setGoalAudioError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      const mr = new MediaRecorder(stream);
      mr.ondataavailable = e => chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          setRecordedGoalDataUrl(reader.result);
          setRecordedGoalPreviewUrl(URL.createObjectURL(blob));
        };
        reader.readAsDataURL(blob);
        setIsRecordingGoal(false);
      };
      goalMediaRecorderRef.current = mr;
      mr.start();
      setIsRecordingGoal(true);
      goalRecordTimeoutRef.current = setTimeout(() => { if (mr.state === 'recording') mr.stop(); }, 5000);
    } catch {
      setGoalAudioError('Não foi possível acessar o microfone.');
    }
  };
  const stopGoalRecording = () => {
    clearTimeout(goalRecordTimeoutRef.current);
    if (goalMediaRecorderRef.current?.state === 'recording') goalMediaRecorderRef.current.stop();
  };
  const saveGoalRecording = async () => {
    if (!recordedGoalDataUrl) return;
    await commitField('goal_audio', recordedGoalDataUrl);
    setRecordedGoalDataUrl(null);
    setRecordedGoalPreviewUrl(null);
    setGoalAudioMode('idle');
  };
  const discardGoalRecording = () => {
    setRecordedGoalDataUrl(null);
    setRecordedGoalPreviewUrl(null);
  };
  const applyGoalAudioLink = () => {
    const url = goalAudioLinkInput.trim();
    if (!url) return;
    commitField('goal_audio', url);
    setGoalAudioMode('idle');
    setGoalAudioLinkInput('');
  };
  // Ver AccountPanel (removido) pro histórico dessa decisão: o limite tem que
  // caber no `express.json({ limit: '2mb' })` do servidor DEPOIS de virar
  // base64 (infla ~33%) — 1.4MB brutos dá ~1.87MB em base64, com folga.
  const MAX_GOAL_AUDIO_BYTES = 1.4 * 1024 * 1024;
  const handleGoalAudioFile = e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > MAX_GOAL_AUDIO_BYTES) {
      setGoalAudioError('Áudio muito grande (máx. 1,4MB). Escolha um arquivo mais curto.');
      e.target.value = '';
      return;
    }
    setGoalAudioError('');
    const reader = new FileReader();
    reader.onload = () => commitField('goal_audio', reader.result);
    reader.readAsDataURL(file);
    e.target.value = '';
  };
  const removeGoalAudio = () => commitField('goal_audio', null);

  // Cor fixa (não a cor do time) pro texto — a cor do time pode ser escura
  // (ex.: preto do Santos), o que deixava o número ilegível em cima do fundo
  // escuro do modal. Dourado fixo é sempre legível, é o acento padrão do app.
  const statColor = 'var(--gold-ink)';
  const Stat = ({ label, value }) => (
    <div style={{ textAlign: 'center', flex: 1, minWidth: 0 }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 19, fontWeight: 700, color: statColor }}>{value}</div>
      <div style={{ fontSize: 9.5, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 3 }}>{label}</div>
    </div>
  );

  return (
    <Layer onClose={onClose}>
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      {cropSrc && (
        <ImageCropModal
          src={cropSrc}
          onConfirm={dataUrl => { setCropSrc(null); commitField('team_logo', dataUrl); }}
          onCancel={() => setCropSrc(null)}
        />
      )}
      {showAchievements && <AchievementsModal user={user} onClose={() => setShowAchievements(false)} />}
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, maxHeight: '88vh', overflowY: 'auto', background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--line)', borderRadius: 20, position: 'relative' }}>
        <button onClick={onClose} aria-label="Fechar" className="tap-target-sm" style={{ position: 'absolute', top: 14, right: 14, background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, cursor: 'pointer', zIndex: 1, padding: 6, lineHeight: 1 }}><Icon name="close" size={18} /></button>
        <div style={{ padding: '28px 24px 20px', textAlign: 'center', background: `linear-gradient(180deg, ${hexToRgba(mc, 0.18)}, transparent)`, borderBottom: '1px solid var(--line)' }}>
          {myTeamLogo
            ? <img src={myTeamLogo} alt="" style={{ width: 64, height: 64, borderRadius: 16, objectFit: 'cover', marginBottom: 10 }} />
            : <div style={{ fontSize: 48, marginBottom: 6 }}>{myTeamBadge || ''}</div>
          }
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: 20, fontWeight: 700 }}>{user?.team_name || 'Meu Time'}</div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
            {user?.team_city || ''}{user?.team_coach ? ` · Téc. ${user.team_coach}` : ''}
          </div>
          {user?.team_stadium && (
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{user.team_stadium}</div>
          )}
          {user?.created_at && (
            <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 4 }}>
              Clube fundado em {new Date(user.created_at).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
            </div>
          )}
        </div>

        <div style={{ padding: '20px 24px 24px' }}>
          {onUpdateFields && (
            <div style={styles.teamEditCard}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      width: 76, height: 76, borderRadius: 16,
                      background: hexToRgba(mc, 0.15),
                      border: `2px dashed ${hexToRgba(mc, 0.6)}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      cursor: 'pointer', overflow: 'hidden', position: 'relative',
                    }}
                  >
                    {myTeamLogo
                      ? <img src={myTeamLogo} alt="logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <span style={{ color: 'var(--muted)' }}><Icon name="edit" size={22} /></span>
                    }
                  </div>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    style={{ fontSize: 11, fontWeight: 600, color: mc, background: hexToRgba(mc, 0.12), border: `1px solid ${hexToRgba(mc, 0.3)}`, borderRadius: 6, padding: '3px 10px', cursor: 'pointer' }}
                  >
                    Upload logo
                  </button>
                </div>
                <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileChange} style={{ display: 'none' }} />
                {myTeamLogo && (
                  <button onClick={() => commitField('team_logo', null)} style={{ fontSize: 11, color: 'var(--danger)', background: 'none', border: '1px solid rgba(178,59,59,0.4)', borderRadius: 5, padding: '2px 8px', cursor: 'pointer' }}>
                    Remover logo
                  </button>
                )}
              </div>

              <div style={styles.teamEditSep} />

              <div style={styles.teamEditSection}>
                <div style={styles.teamEditLabel}>Emblema do clube</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {Object.entries(CLUB_LOGOS).map(([club, url]) => (
                    <button
                      key={club}
                      onClick={() => commitField('team_logo', myTeamLogo === url ? null : url)}
                      title={club}
                      style={{
                        width: 44, height: 44, borderRadius: 10, padding: 5,
                        border: `2px solid ${myTeamLogo === url ? mc : 'var(--line)'}`,
                        background: myTeamLogo === url ? hexToRgba(mc, 0.15) : 'var(--surface)',
                        cursor: 'pointer', transition: 'all 0.12s',
                      }}
                    >
                      <img src={url} alt={club} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                    </button>
                  ))}
                </div>
              </div>

              <div style={styles.teamEditSection}>
                <div style={styles.teamEditLabel}>Cor principal</div>
                <div style={styles.colorGrid}>
                  {TEAM_COLORS.map(c => (
                    <button key={c} onClick={() => commitField('team_color', c)} className="tap-target-sm" style={{
                      width: 30, height: 30, borderRadius: '50%',
                      background: c,
                      border: `3px solid ${myTeamColor === c ? 'var(--surface)' : 'transparent'}`,
                      outline: myTeamColor === c ? `2px solid ${c}` : 'none',
                      outlineOffset: 2,
                      cursor: 'pointer', transition: 'all 0.12s', padding: 0,
                    }} />
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={styles.teamEditLabel}>Nome do time</label>
                  <input
                    value={name} onChange={e => setName(e.target.value)}
                    onBlur={() => name !== (user?.team_name || '') && commitField('team_name', name)}
                    placeholder="Meu Time" maxLength={24} style={styles.teamInput}
                  />
                </div>
                <div>
                  <label style={styles.teamEditLabel}>Cidade</label>
                  <input
                    value={city} onChange={e => setCity(e.target.value)}
                    onBlur={() => city !== (user?.team_city || '') && commitField('team_city', city)}
                    placeholder="Ex: São Paulo" maxLength={20} style={styles.teamInput}
                  />
                </div>
                <div>
                  <label style={styles.teamEditLabel}>Estado (UF)</label>
                  <select
                    value={user?.team_uf || ''}
                    onChange={e => commitField('team_uf', e.target.value || null)}
                    style={styles.teamInput}
                  >
                    <option value="" style={styles.selectOption}>Não informado</option>
                    {BRAZIL_UFS.map(([code, label]) => (
                      <option key={code} value={code} style={styles.selectOption}>{code} — {label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={styles.teamEditLabel}>Estádio</label>
                  <input
                    value={stadium} onChange={e => setStadium(e.target.value)}
                    onBlur={() => stadium !== (user?.team_stadium || '') && commitField('team_stadium', stadium)}
                    placeholder="Ex: Arena Lendária" maxLength={40} style={styles.teamInput}
                  />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={styles.teamEditLabel}>Técnico</label>
                  <input
                    value={coach} onChange={e => setCoach(e.target.value)}
                    onBlur={() => coach !== (user?.team_coach || '') && commitField('team_coach', coach)}
                    placeholder="Seu nome" maxLength={24} style={styles.teamInput}
                  />
                </div>
              </div>
              {error && <div style={{ color: 'var(--danger)', fontSize: 11.5, marginTop: 10 }}>{error}</div>}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginBottom: 22 }}>
            <Stat label="Brasileirões" value={user?.titles_brasileirao || 0} />
            <Stat label="Copas do Brasil" value={user?.titles_copa || 0} />
            <Stat label="Temporadas" value={user?.seasons_played || 0} />
            <Stat label="Pontos ranking" value={rankingPoints} />
          </div>

          <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 }}>Retrospecto de carreira</div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <Stat label="Jogos" value={mp} />
            <Stat label="Vitórias" value={w} />
            <Stat label="Empates" value={d} />
            <Stat label="Derrotas" value={l} />
          </div>
          {mp > 0 && (
            <div style={{ height: 6, borderRadius: 999, overflow: 'hidden', display: 'flex', marginBottom: 6 }}>
              <div style={{ width: `${(w / mp) * 100}%`, background: 'var(--success)' }} />
              <div style={{ width: `${(d / mp) * 100}%`, background: 'var(--gold)' }} />
              <div style={{ width: `${(l / mp) * 100}%`, background: 'var(--danger)' }} />
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'center', marginBottom: 22 }}>{winPct}% de aproveitamento</div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 22 }}>
            <Stat label="Gols marcados" value={gp} />
            <Stat label="Assistências" value={assists} />
            <Stat label="Gols sofridos" value={gc} />
            <Stat label="Saldo" value={gd >= 0 ? `+${gd}` : gd} />
          </div>

          {/* Recordes — melhor marca já batida em qualquer temporada da
              carreira, nunca diminui (ver applySeasonAwards no servidor).
              Só aparece o que já foi alcançado ao menos uma vez. */}
          {(bestPosition != null || bestGoalDiff != null || bestTeamOvr != null || bestPlayerOvr != null || unbeatenTitles > 0 || multiplayerWins > 0) && (
            <>
              <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 }}>Recordes</div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 22, flexWrap: 'wrap' }}>
                {bestPosition != null && <Stat label="Melhor posição" value={`${bestPosition}º`} />}
                {bestGoalDiff != null && <Stat label="Melhor saldo" value={bestGoalDiff >= 0 ? `+${bestGoalDiff}` : bestGoalDiff} />}
                {bestTeamOvr != null && <Stat label="Melhor time" value={Number(bestTeamOvr).toFixed(1)} />}
                {bestPlayerOvr != null && <Stat label="Melhor jogador" value={bestPlayerOvr} />}
                {unbeatenTitles > 0 && <Stat label="Títulos invictos" value={unbeatenTitles} />}
                {multiplayerWins > 0 && <Stat label="Títulos online" value={multiplayerWins} />}
              </div>
            </>
          )}

          {/* Online (Fase 9): placar de duelos X1 e últimas partidas online. */}
          {(user?.mp_games || 0) > 0 && <OnlineHistorySection user={user} />}

          {/* Antes era uma lista de pills de largura variável, sem limite —
              com o catálogo passando de 200 conquistas, um jogador ativo
              virava uma parede de textinho quebrando linha sem nenhuma
              organização. Agora é um grid de emblemas de tamanho fixo
              (mesmo tratamento visual dos cards de Áudio abaixo), com um
              teto de itens e um "+N" que abre a galeria completa.       */}
          <div style={{
            background: `linear-gradient(135deg, ${hexToRgba(mc, 0.14)}, var(--surface))`,
            border: `1px solid ${hexToRgba(mc, 0.3)}`,
            borderRadius: 16, padding: '18px 20px', marginBottom: onUpdateFields ? 24 : 0,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: hexToRgba(mc, 0.18), border: `1px solid ${hexToRgba(mc, 0.4)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="medal" size={16} /></div>
                <div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 1.5, textTransform: 'uppercase', color: mc, fontWeight: 700 }}>{unlockedCount}/{totalAchievements}</div>
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 700 }}>Conquistas</div>
                </div>
              </div>
              <button onClick={() => setShowAchievements(true)} style={{ background: 'none', border: 'none', color: mc, fontSize: 11.5, fontWeight: 600, cursor: 'pointer', padding: 0, flexShrink: 0 }}>
                Ver todas →
              </button>
            </div>
            {unlockedCount > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(64px, 1fr))', gap: 10 }}>
                {user.achievements.slice(0, ACHIEVEMENTS_PREVIEW_LIMIT).map(id => {
                  const a = ACHIEVEMENT_CATALOG[id];
                  if (!a) return null;
                  return (
                    <div key={id} title={`${a.label} — ${a.desc}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, textAlign: 'center' }}>
                      <MedalBadge tone="gold" icon={iconForAchievement(id)} size={42} />
                      <div style={{ fontSize: 9.5, color: 'var(--ink-2)', lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{a.label}</div>
                    </div>
                  );
                })}
                {unlockedCount > ACHIEVEMENTS_PREVIEW_LIMIT && (
                  <button
                    onClick={() => setShowAchievements(true)}
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--surface)', border: '1px dashed var(--line-strong)', borderRadius: 12, cursor: 'pointer', color: mc, minHeight: 42, padding: 0 }}
                  >
                    <span style={{ fontSize: 14, fontWeight: 700 }}>+{unlockedCount - ACHIEVEMENTS_PREVIEW_LIMIT}</span>
                  </button>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>Nenhuma conquista desbloqueada ainda.</div>
            )}
          </div>

          {onUpdateFields && (
            <>
              {/* Áudio ambiente — trilha padrão, hino do clube ou link próprio */}
              <div style={{
                background: `linear-gradient(135deg, ${hexToRgba(mc, 0.14)}, var(--surface))`,
                border: `1px solid ${hexToRgba(mc, 0.3)}`,
                borderRadius: 16, padding: '18px 20px', marginBottom: 24, position: 'relative', overflow: 'hidden',
              }}>
                <div style={{ position: 'absolute', inset: 0, opacity: 0.05, backgroundImage: 'repeating-linear-gradient(45deg, #fff 0, #fff 1px, transparent 1px, transparent 40px)', pointerEvents: 'none' }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, position: 'relative' }}>
                  <div style={{ width: 34, height: 34, borderRadius: 8, background: hexToRgba(mc, 0.18), border: `1px solid ${hexToRgba(mc, 0.4)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="mic" size={16} /></div>
                  <div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 1.5, textTransform: 'uppercase', color: mc, fontWeight: 700 }}>Transmissão</div>
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 700 }}>Áudio ambiente</div>
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 8, position: 'relative' }}>
                  <button
                    onClick={() => setAudioModePersist(audioMode === 'default' ? 'off' : 'default')}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                      border: `1px solid ${audioMode === 'default' ? hexToRgba(mc, 0.5) : 'var(--line)'}`,
                      background: audioMode === 'default' ? hexToRgba(mc, 0.12) : 'var(--surface)',
                      color: 'var(--ink)', textAlign: 'left', transition: 'all 0.15s',
                    }}
                  >
                    <span style={{ display: 'inline-flex' }}><Icon name="sound" size={18} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Trilha padrão</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>Som ambiente clássico do jogo</div>
                    </div>
                    {audioMode === 'default' && <EqBars color={mc} />}
                  </button>

                  <button
                    onClick={() => anthemId && setAudioModePersist(audioMode === 'hino' ? 'off' : 'hino')}
                    disabled={!anthemId}
                    title={!anthemId ? 'Escolha um emblema de clube oficial acima pra liberar o hino' : ''}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '10px 14px', borderRadius: 10, cursor: anthemId ? 'pointer' : 'not-allowed',
                      border: `1px solid ${audioMode === 'hino' ? hexToRgba(mc, 0.5) : 'var(--line)'}`,
                      background: audioMode === 'hino' ? hexToRgba(mc, 0.12) : 'var(--surface)',
                      color: 'var(--ink)', textAlign: 'left', transition: 'all 0.15s', opacity: anthemId ? 1 : 0.45,
                    }}
                  >
                    <span style={{ display: 'inline-flex' }}><Icon name="trophy" size={18} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Hino {anthemClub ? `do ${anthemClub.replace(/-/g, ' ')}` : 'do seu time'}</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{anthemId ? 'Hino oficial do clube' : 'Escolha um emblema oficial acima pra liberar'}</div>
                    </div>
                    {audioMode === 'hino' && anthemId && (
                      ambientPlayer.playing && ambientPlayer.muted ? (
                        <span
                          onClick={e => { e.stopPropagation(); ambientPlayer.activate(); }}
                          title="Autoplay só é permitido sem som — clique pra ativar"
                          style={{ fontSize: 10.5, fontWeight: 700, color: mc, background: hexToRgba(mc, 0.18), border: `1px solid ${hexToRgba(mc, 0.5)}`, borderRadius: 999, padding: '3px 8px', cursor: 'pointer', flexShrink: 0 }}
                        >
                          Ativar som
                        </span>
                      ) : ambientPlayer.playing ? <EqBars color={mc} /> : null
                    )}
                  </button>

                  <button
                    onClick={() => setAudioModePersist(audioMode === 'youtube' ? 'off' : 'youtube')}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                      border: `1px solid ${audioMode === 'youtube' ? hexToRgba(mc, 0.5) : 'var(--line)'}`,
                      background: audioMode === 'youtube' ? hexToRgba(mc, 0.12) : 'var(--surface)',
                      color: 'var(--ink)', textAlign: 'left', transition: 'all 0.15s',
                    }}
                  >
                    <span style={{ display: 'inline-flex' }}><Icon name="share" size={18} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Link personalizado</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>Cole um link do YouTube</div>
                    </div>
                    {audioMode === 'youtube' && ytId && (
                      ambientPlayer.playing && ambientPlayer.muted ? (
                        <span
                          onClick={e => { e.stopPropagation(); ambientPlayer.activate(); }}
                          title="Autoplay só é permitido sem som — clique pra ativar"
                          style={{ fontSize: 10.5, fontWeight: 700, color: mc, background: hexToRgba(mc, 0.18), border: `1px solid ${hexToRgba(mc, 0.5)}`, borderRadius: 999, padding: '3px 8px', cursor: 'pointer', flexShrink: 0 }}
                        >
                          Ativar som
                        </span>
                      ) : ambientPlayer.playing ? <EqBars color={mc} /> : null
                    )}
                  </button>
                </div>

                {audioMode === 'youtube' && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, position: 'relative' }}>
                    <input
                      value={ytInput} onChange={e => setYtInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && applyYoutube()}
                      placeholder="Link do YouTube…" style={{ ...styles.teamInput, flex: 1, margin: 0 }}
                    />
                    <button onClick={applyYoutube} style={{ background: mc, color: '#fff', border: 'none', borderRadius: 8, padding: '0 16px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                      Tocar
                    </button>
                  </div>
                )}
                {audioMode === 'youtube' && !ytId && ytInput && (
                  <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 6, position: 'relative' }}>Link inválido — cole um link do YouTube ou ID de 11 caracteres.</div>
                )}

                {audioMode === 'default' && (
                  <audio key="club-default-bg" src="/audio.mp3" autoPlay loop style={{ display: 'none' }} />
                )}
                {/* Um container só pro modo ativo (hino OU link — nunca os
                    dois ao mesmo tempo). O hook decide sozinho qual vídeo
                    carregar a partir de `ambientVideoId`. */}
                {ambientVideoId && (
                  <div style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0, pointerEvents: 'none' }}>
                    <div ref={ambientPlayer.containerRef} />
                  </div>
                )}
              </div>

              {/* Áudio de gol do meu time — grava, cola link ou envia arquivo */}
              <div style={{
                background: `linear-gradient(135deg, ${hexToRgba(mc, 0.14)}, var(--surface))`,
                border: `1px solid ${hexToRgba(mc, 0.3)}`,
                borderRadius: 16, padding: '18px 20px', position: 'relative', overflow: 'hidden',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <div style={{ width: 34, height: 34, borderRadius: 8, background: hexToRgba(mc, 0.18), border: `1px solid ${hexToRgba(mc, 0.4)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="ball" size={16} /></div>
                  <div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 1.5, textTransform: 'uppercase', color: mc, fontWeight: 700 }}>Comemoração</div>
                    <div style={{ fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 700 }}>Áudio de gol do meu time</div>
                  </div>
                </div>

                {user?.goal_audio ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, padding: '8px 12px', background: 'var(--surface)', borderRadius: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--ink-2)', flex: 1 }}>Áudio personalizado configurado</span>
                    <button onClick={() => { const a = new Audio(user.goal_audio); a.play().catch(() => { }); }} style={{ fontSize: 11, color: mc, background: 'none', border: `1px solid ${hexToRgba(mc, 0.4)}`, borderRadius: 6, padding: '3px 8px', cursor: 'pointer' }}>▶ Testar</button>
                    <button onClick={removeGoalAudio} style={{ fontSize: 11, color: 'var(--danger)', background: 'none', border: '1px solid rgba(178,59,59,0.4)', borderRadius: 6, padding: '3px 8px', cursor: 'pointer' }}>Remover</button>
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 12 }}>Sem áudio personalizado — toca o som padrão do clube (quando disponível) ao marcar gol.</div>
                )}

                <div style={{ display: 'grid', gap: 8 }}>
                  <button
                    onClick={() => setGoalAudioMode(m => m === 'record' ? 'idle' : 'record')}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                      border: `1px solid ${goalAudioMode === 'record' ? hexToRgba(mc, 0.5) : 'var(--line)'}`,
                      background: goalAudioMode === 'record' ? hexToRgba(mc, 0.12) : 'var(--surface)',
                      color: 'var(--ink)', textAlign: 'left', transition: 'all 0.15s',
                    }}
                  >
                    <span style={{ display: 'inline-flex' }}><Icon name="mic" size={18} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Gravar</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>Grave até 5 segundos pelo microfone</div>
                    </div>
                  </button>

                  <button
                    onClick={() => setGoalAudioMode(m => m === 'link' ? 'idle' : 'link')}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                      border: `1px solid ${goalAudioMode === 'link' ? hexToRgba(mc, 0.5) : 'var(--line)'}`,
                      background: goalAudioMode === 'link' ? hexToRgba(mc, 0.12) : 'var(--surface)',
                      color: 'var(--ink)', textAlign: 'left', transition: 'all 0.15s',
                    }}
                  >
                    <span style={{ display: 'inline-flex' }}><Icon name="share" size={18} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Link de áudio</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>Cole a URL direta de um arquivo de áudio</div>
                    </div>
                  </button>

                  <button
                    onClick={() => goalAudioFileInputRef.current?.click()}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                      border: '1px solid var(--line)', background: 'var(--surface)',
                      color: 'var(--ink)', textAlign: 'left', transition: 'all 0.15s',
                    }}
                  >
                    <span style={{ display: 'inline-flex' }}><Icon name="list" size={18} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Enviar arquivo</div>
                      <div style={{ fontSize: 11, color: 'var(--muted)' }}>Escolha um arquivo de áudio do seu dispositivo</div>
                    </div>
                  </button>
                  <input ref={goalAudioFileInputRef} type="file" accept="audio/*" onChange={handleGoalAudioFile} style={{ display: 'none' }} />
                </div>

                {goalAudioMode === 'record' && (
                  <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {!isRecordingGoal && !recordedGoalPreviewUrl && (
                      <button onClick={startGoalRecording} style={{ ...styles.btnSmall, margin: 0 }}>● Iniciar gravação</button>
                    )}
                    {isRecordingGoal && (
                      <button onClick={stopGoalRecording} style={{ ...styles.btnSmall, margin: 0, color: 'var(--danger)', borderColor: 'rgba(178,59,59,0.5)' }}>■ Parar (gravando…)</button>
                    )}
                    {recordedGoalPreviewUrl && (
                      <>
                        <audio src={recordedGoalPreviewUrl} controls style={{ height: 32 }} />
                        <button onClick={saveGoalRecording} style={{ ...styles.btnSmall, margin: 0 }}>Salvar</button>
                        <button onClick={discardGoalRecording} style={{ ...styles.btnSmall, margin: 0, color: 'var(--danger)', borderColor: 'rgba(178,59,59,0.5)' }}>Descartar</button>
                      </>
                    )}
                  </div>
                )}
                {goalAudioMode === 'link' && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <input
                      value={goalAudioLinkInput} onChange={e => setGoalAudioLinkInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && applyGoalAudioLink()}
                      placeholder="https://…/gol.mp3" style={{ ...styles.teamInput, flex: 1, margin: 0 }}
                    />
                    <button onClick={applyGoalAudioLink} style={{ background: mc, color: '#fff', border: 'none', borderRadius: 8, padding: '0 16px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                      Aplicar
                    </button>
                  </div>
                )}
                {goalAudioError && <div style={{ color: 'var(--danger)', fontSize: 11, marginTop: 8 }}>{goalAudioError}</div>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
    </Layer>
  );
}

// EmailLink, InfoPage, TeamsIndexPage e TeamDetailPage saíram daqui pra
// src/content/ContentPages.jsx (junto com CONTACT_EMAIL/INFO_TABS/
// INFO_ROUTES/HOW_TO_PLAY_STEPS/canonicalPathFor/canonicalTeamsPath/
// parseTeamsPathname, que foram pra src/data/info-content.js e
// src/lib/routes.js) — fica num bundle PRÓPRIO, separado do jogo, pra
// quem chega direto numa rota de conteúdo (/times, /times/{id},
// institucionais) não baixar o código do draft/simulador/multiplayer.
// Ver src/main.jsx (decide qual bundle carregar) e o import no topo
// deste arquivo (o jogo continua usando os MESMOS componentes pra
// navegação client-side sem reload).

// ============================================================
// TELAS MULTIPLAYER
// ============================================================
// Liga o Modo Streamer na hora de criar a sala (mesma preferência do menu).
function StreamerLobbyToggle() {
  const sp = useStreamerPrefs();
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 10, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontSize: 13 }}>
      <input type="checkbox" checked={sp.enabled} onChange={e => setStreamerPrefs({ enabled: e.target.checked })} style={{ width: 18, height: 18 }} />
      <span><b>Modo Streamer</b> <span style={{ color: 'var(--muted)' }}>· link e QR da sala fixos na tela, pra live</span></span>
    </label>
  );
}

function MultiLobby({ gameMode, onSetGameMode, myTeamName, myTeamColor, myTeamLogo, joinInput, onJoinInput, onCreateRoom, onJoinRoom, onBrowseRooms, connecting, error, onBack, onLinkChallenge, onQuickMatch, quickSearching, initialQuickMode = 'duelo' }) {
  const [quickMode, setQuickMode] = useState(initialQuickMode);
  const mc = teamInk(myTeamColor || '#C29A45');
  return (
    <div style={styles.card} className="card-mob">
      <button onClick={onBack} className="tap-target-sm" style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 13, marginBottom: 12, padding: '6px 2px', marginLeft: -2, minHeight: 34 }}>← Voltar</button>
      <div style={styles.eyebrow}>Multiplayer</div>
      <h2 style={styles.h2}>Jogar com Amigos</h2>

      {onQuickMatch && (
        <div style={{ marginBottom: 20, padding: '16px 18px', borderRadius: 16, background: 'var(--green)', color: '#fff' }} className="on-dark">
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase', opacity: 0.8 }}>Partida rápida</div>
          <div style={{ fontWeight: 700, fontSize: 17, margin: '4px 0 4px' }}>Jogue agora com quem estiver online</div>
          <div style={{ fontSize: 13, opacity: 0.85, lineHeight: 1.45, marginBottom: 10 }}>{QUICK_MODES.find(m => m.id === quickMode)?.desc}</div>
          <div role="radiogroup" aria-label="Modo da partida rápida" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 12 }}>
            {QUICK_MODES.map(m => (
              <button key={m.id} type="button" role="radio" aria-checked={quickMode === m.id} onClick={() => setQuickMode(m.id)}
                style={{ padding: '9px 6px', borderRadius: 10, border: `1.5px solid ${quickMode === m.id ? 'var(--gold)' : 'rgba(255,255,255,0.25)'}`, background: quickMode === m.id ? 'rgba(194,154,69,0.25)' : 'transparent', color: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                <b style={{ display: 'block', fontSize: 13.5 }}>{m.label}</b>
                <small style={{ fontSize: 11, opacity: 0.8 }}>{m.sub}</small>
              </button>
            ))}
          </div>
          <button onClick={() => onQuickMatch(quickMode)} disabled={quickSearching || connecting} style={{ ...styles.btnPrimary, width: '100%', margin: 0, background: 'var(--gold)', color: '#fff', opacity: quickSearching || connecting ? 0.7 : 1 }}>
            {quickSearching || connecting ? 'Procurando…' : quickMode === 'duelo' ? 'Encontrar adversário' : 'Entrar na fila'}
          </button>
        </div>
      )}

      <div style={{ marginBottom: 20 }}>
        <div style={styles.teamEditLabel}>Modo de jogo</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {[
            // Mesma mudança do singleplayer: "Brasileirão" já É a Série A/B —
            // a divisão B roda só de enfeite (100% IA), ninguém da sala joga
            // nela de verdade, mas o acesso/queda aparece no fim da temporada.
            { id: 'serieab', label: 'Brasileirão', sub: 'Até 20 jogadores · Série A e B', trophy: 'https://r2.thesportsdb.com/images/media/league/trophy/02ftjh1684945323.png' },
            { id: 'copa', label: 'Copa do Brasil', sub: 'Até 32 jogadores', trophy: 'https://r2.thesportsdb.com/images/media/league/trophy/jv27c41776553182.png' },
            {
              // Cada humano na sala escolhe um dos 20 times reais da Série A
              // 2026 (sem repetir) — quem ninguém escolher joga com IA usando
              // o próprio elenco real. Ocupa a linha inteira (span 2).
              id: 'atual2026', label: 'Brasileirão Atual', sub: 'Até 20 jogadores · 1 time real cada · calendário oficial da CBF', trophy: '📅', span2: true,
            },
            {
              // Duelo 1x1: só os 2 times da sala, ida e volta, agregado decide
              // (empate vai pros pênaltis).
              id: 'duelo', label: 'Duelo 1x1', sub: '2 jogadores · ida e volta · empate vai pros pênaltis', trophy: '1×1', span2: true,
            },
          ].map(m => (
            <button
              key={m.id}
              onClick={() => onSetGameMode(m.id)}
              className="mode-card-hover"
              aria-pressed={gameMode === m.id}
              style={{
                padding: '12px', borderRadius: 12, border: '2px solid',
                gridColumn: m.span2 ? 'span 2' : undefined,
                borderColor: gameMode === m.id ? mc : 'var(--line)',
                background: gameMode === m.id ? hexToRgba(mc, 0.1) : 'var(--surface)',
                color: 'var(--ink)', cursor: 'pointer', textAlign: 'left',
                display: m.span2 ? 'flex' : undefined, alignItems: m.span2 ? 'center' : undefined, gap: m.span2 ? 10 : undefined,
              }}
            >
              {m.trophy.startsWith('http') ? (
                <img src={m.trophy} alt={m.label} style={{ height: 32, objectFit: 'contain', marginBottom: m.span2 ? 0 : 6, display: 'block', flexShrink: 0 }} onError={e => { e.currentTarget.style.display = 'none'; }} />
              ) : (
                <span style={{ fontSize: 26, lineHeight: 1, flexShrink: 0 }}>{m.trophy}</span>
              )}
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, color: gameMode === m.id ? mc : 'var(--ink)' }}>{m.label}</div>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>{m.sub}</div>
              </div>
            </button>
          ))}
        </div>
      </div>

      <StreamerLobbyToggle />

      <button
        style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff', marginBottom: 12, opacity: connecting ? 0.7 : 1 }}
        onClick={onCreateRoom}
        disabled={connecting}
      >
        {connecting ? 'Conectando…' : 'Criar sala'}
      </button>
      {error && (
        <div style={{ fontSize: 12, color: 'var(--danger)', background: 'rgba(178,59,59,0.1)', border: '1px solid rgba(178,59,59,0.35)', borderRadius: 8, padding: '8px 12px', marginBottom: 10 }}>
          {error}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <div style={{ flex: 1, height: 1, background: 'var(--surface-2)' }} />
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>ou</span>
        <div style={{ flex: 1, height: 1, background: 'var(--surface-2)' }} />
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={joinInput}
          onChange={e => onJoinInput(e.target.value.trim())}
          onKeyDown={e => e.key === 'Enter' && !connecting && onJoinRoom()}
          placeholder="Cole o código da sala aqui…"
          disabled={connecting}
          style={{ ...styles.teamInput, flex: 1, margin: 0, fontFamily: 'monospace', fontSize: 13, opacity: connecting ? 0.6 : 1 }}
        />
        <button onClick={onJoinRoom} disabled={connecting} style={{ ...styles.btnPrimary, margin: 0, padding: '0 18px', whiteSpace: 'nowrap', opacity: connecting ? 0.7 : 1 }}>
          {connecting ? '…' : 'Entrar'}
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, textAlign: 'center' }}>Cole o código que o criador da sala compartilhou</div>

      <button
        onClick={onBrowseRooms}
        style={{
          width: '100%', marginTop: 16, padding: '10px 0', borderRadius: 10,
          background: 'var(--surface)', border: '1px solid var(--line-strong)',
          color: 'var(--ink)', fontSize: 13, fontWeight: 600, cursor: 'pointer',
        }}
      >
        Ver salas abertas
      </button>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6, textAlign: 'center' }}>Não conhece ninguém? Entre numa sala aberta pra estranhos</div>

      {onLinkChallenge && (
        <div style={{ marginTop: 22, padding: '14px 16px', borderRadius: 14, border: '1px solid var(--line-strong)', background: 'var(--surface-2)' }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Desafio por link</div>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5, margin: '4px 0 10px' }}>Sem sala e sem esperar ninguém: monte seu time, mande o link, e seu amigo joga contra ele quando puder.</div>
          <button onClick={onLinkChallenge} style={{ ...styles.btnPrimary, width: '100%', margin: 0, background: mc, color: '#fff' }}>Montar time e gerar link</button>
        </div>
      )}
    </div>
  );
}

// Lista pública de salas abertas — busca a cada 7s enquanto a tela estiver
// montada. Sala em andamento (status 'in_progress') continua aparecendo,
// só que bloqueada (sem botão de entrar) — é assim que a lista dá uma noção
// de "tem gente jogando" mesmo sem poder entrar naquela em específico.
function PublicRoomsScreen({ onBack, onJoinRoom, myTeamColor }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [rooms, setRooms] = useState(null);
  const [error, setError] = useState('');
  const [joiningCode, setJoiningCode] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      api.fetchPublicRooms()
        .then(({ rooms: list }) => { if (!cancelled) { setRooms(list); setError(''); } })
        .catch(() => { if (!cancelled) setError('Não foi possível carregar as salas agora.'); });
    };
    load();
    const interval = setInterval(load, 7000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  const handleJoin = (code) => {
    setJoiningCode(code);
    onJoinRoom(code);
  };

  return (
    <div style={styles.card} className="card-mob">
      <button onClick={onBack} className="tap-target-sm" style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 13, marginBottom: 12, padding: '6px 2px', marginLeft: -2, minHeight: 34 }}>← Voltar</button>
      <div style={styles.eyebrow}>Multiplayer</div>
      <h2 style={styles.h2}>Salas Abertas</h2>

      {error && <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 12 }}>{error}</div>}
      {!error && !rooms && <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 12 }}>Carregando...</div>}
      {rooms && rooms.length === 0 && (
        <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 12 }}>Nenhuma sala aberta agora — crie a sua!</div>
      )}

      {rooms && rooms.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
          {rooms.map(room => {
            const isOpen = room.status === 'lobby';
            return (
              <div
                key={room.code}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 10,
                  border: `1px solid ${isOpen ? hexToRgba(mc, 0.3) : 'var(--line)'}`,
                  background: isOpen ? hexToRgba(mc, 0.06) : 'var(--surface)',
                  opacity: isOpen ? 1 : 0.55,
                }}
              >
                <span style={{ fontSize: 18, flexShrink: 0 }}><Icon name={room.gameMode === 'copa' ? 'medal' : room.gameMode === 'atual2026' ? 'calendar' : 'trophy'} size={18} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{room.label}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {room.playerCount}/{room.maxPlayers} jogadores · {room.gameMode === 'copa' ? 'Copa do Brasil' : room.gameMode === 'atual2026' ? 'Brasileirão Atual' : room.gameMode === 'duelo' ? 'Duelo 1x1' : 'Brasileirão'}
                  </div>
                </div>
                {isOpen ? (
                  <button
                    onClick={() => handleJoin(room.code)}
                    disabled={joiningCode !== null}
                    style={{ ...styles.btnPrimary, margin: 0, padding: '7px 14px', fontSize: 12.5, flexShrink: 0, opacity: joiningCode !== null ? 0.7 : 1 }}
                  >
                    {joiningCode === room.code ? '…' : 'Entrar'}
                  </button>
                ) : (
                  <span title="Partida em andamento" style={{ flexShrink: 0 }}><Icon name="lock" size={16} /></span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RoomScreen({ roomCode, roomData, myId, isLeader, myTeamName, myTeamColor, myTeamLogo, myTeamCoach, myTeamCity, onSetName, onSetColor, onSetLogo, onSetCoach, onSetCity, onStartSetup, onStartSimulation, onReady, onBack }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const players = Object.entries(roomData.players || {});
  // RoomScreen só é visível de verdade durante 'lobby' — assim que o líder
  // clica em "Iniciar", o efeito de team-setup tira TODO peer daqui (vira
  // multiPhase='in-draft') antes de qualquer render seguinte. isSetupPhase
  // só sobra como guarda defensiva pro instante entre a sala virar
  // 'team-setup'/'roster-draft' e esse efeito rodar.
  const isSetupPhase = roomData.phase !== 'lobby';
  const maxSlots = roomData.gameMode === 'copa' ? 32 : roomData.gameMode === 'duelo' ? 2 : 20;
  const emptySlots = Math.max(0, maxSlots - players.length);

  // Revelação sequencial dos times fictícios sorteados ao iniciar
  const [revealNames, setRevealNames] = React.useState({});
  const seenAiIds = React.useRef(new Set());
  React.useEffect(() => {
    const aiIds = players.filter(([, p]) => p.isAI).map(([pid]) => pid);
    const freshIds = aiIds.filter(pid => !seenAiIds.current.has(pid));
    if (freshIds.length === 0) return;
    // Guarda todo timeout/interval criado aqui pra poder cancelar no cleanup
    // — sem isso, sair da sala (ou a lista de players mudar) no meio da
    // animação deixava timers órfãos chamando setState num componente já
    // desmontado.
    const timers = [];
    freshIds.forEach((pid, idx) => {
      seenAiIds.current.add(pid);
      const startDelay = idx * 130;
      const toId = setTimeout(() => {
        let step = 0;
        const totalSteps = 5;
        const iv = setInterval(() => {
          step++;
          if (step >= totalSteps) {
            clearInterval(iv);
            setRevealNames(prev => { const next = { ...prev }; delete next[pid]; return next; });
          } else {
            const decoy = TEAMS[Math.floor(Math.random() * TEAMS.length)].label;
            setRevealNames(prev => ({ ...prev, [pid]: decoy }));
          }
        }, 90);
        timers.push(iv);
      }, startDelay);
      timers.push(toId);
    });
    return () => timers.forEach(id => { clearTimeout(id); clearInterval(id); });
  }, [players.map(([pid]) => pid).join(',')]);

  const [copied, setCopied] = React.useState(false);
  const copyCode = () => {
    const code = roomData.leaderPeerId || roomCode;
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  // Convite direto — link com ?join=CODIGO já pré-preenche o código de quem
  // clicar (ver useEffect no componente raiz). Web Share API com fallback de
  // copiar link, mesmo padrão do ShareResultButton.
  const [inviteCopied, setInviteCopied] = React.useState(false);
  const shareInvite = async () => {
    const code = roomData.leaderPeerId || roomCode;
    const url = `${window.location.origin}/?join=${code}`;
    const text = `Bora jogar Brasileirão Lendário comigo? Entra na minha sala: ${url}`;
    trackEvent('share', { method: 'multiplayer_invite' });
    if (navigator.share) {
      try { await navigator.share({ title: 'Brasileirão Lendário', text, url }); } catch { /* usuário cancelou — sem problema */ }
    } else {
      navigator.clipboard?.writeText(url);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2000);
    }
  };

  return (
    <div style={styles.card} className="card-mob">
      <button onClick={onBack} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 13, marginBottom: 12 }}>← Sair da sala</button>

      {/* Código da sala */}
      <div style={{ textAlign: 'center', marginBottom: 20 }}>
        <div style={styles.eyebrow}>{roomData.gameMode === 'copa' ? 'Copa do Brasil' : roomData.gameMode === 'atual2026' ? 'Brasileirão Atual' : roomData.gameMode === 'duelo' ? 'Duelo 1x1' : 'Brasileirão'} · Sala</div>
        {isLeader && roomData.leaderPeerId && (
          <>
            <div style={{ fontFamily: 'monospace', fontSize: 13, fontWeight: 700, color: mc, margin: '10px 0 6px', wordBreak: 'break-all', background: 'var(--surface-2)', borderRadius: 8, padding: '10px 14px', letterSpacing: 1 }}>
              {roomData.leaderPeerId}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button onClick={copyCode} style={{ fontSize: 12, background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 8, padding: '5px 14px', color: copied ? 'var(--success)' : 'var(--muted)', cursor: 'pointer' }}>
                {copied ? 'Copiado!' : 'Copiar código'}
              </button>
              <button onClick={shareInvite} style={{ fontSize: 12, background: hexToRgba(mc, 0.12), border: `1px solid ${hexToRgba(mc, 0.4)}`, borderRadius: 8, padding: '5px 14px', color: inviteCopied ? 'var(--success)' : mc, cursor: 'pointer' }}>
                {inviteCopied ? 'Link copiado!' : 'Convidar amigos'}
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>Envie o código ou o link de convite pros seus amigos entrarem na sala</div>
          </>
        )}
        {!isLeader && (
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8 }}>Conectado à sala · Aguardando o líder iniciar</div>
        )}
      </div>

      {roomData.quick && roomData.phase === 'lobby' && <QuickMatchWait players={players.length} onInvite={shareInvite} gameMode={roomData.gameMode} openedAt={roomData.quickOpenedAt} max={maxSlots} />}

      {/* Grid de vagas — jogadores reais + vagas aguardando + times fictícios sorteados */}
      <div style={{ marginBottom: 16 }}>
        <div style={styles.sectionLabel}>Vagas ({players.length}/{maxSlots})</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
          {players.map(([pid, p]) => {
            const isRevealing = pid in revealNames;
            const displayName = isRevealing ? revealNames[pid] : (p.name || 'Jogador');
            return (
              <div key={pid} style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10,
                border: `1px solid ${p.isAI ? 'var(--line)' : hexToRgba(mc, 0.25)}`,
                background: p.isAI ? 'var(--surface)' : hexToRgba(mc, 0.06),
              }}>
                {p.logo
                  ? <img src={p.logo} alt="" style={{ width: 28, height: 28, borderRadius: 7, objectFit: 'contain', background: 'var(--surface)', flexShrink: 0 }} />
                  : <div style={{ width: 28, height: 28, borderRadius: 7, background: p.color || '#555', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="ball" size={13} /></div>
                }
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 12, fontWeight: 600, color: p.color || 'var(--ink)',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    opacity: isRevealing ? 0.55 : 1, transition: 'opacity 0.08s',
                  }}>
                    {displayName}
                  </div>
                  {p.isAI && !isRevealing && <div style={{ fontSize: 9.5, color: 'var(--muted)', letterSpacing: 0.5 }}>TIME SORTEADO</div>}
                  {pid === roomData.leaderId && !p.isAI && <div style={{ fontSize: 9.5, color: 'var(--gold-ink)' }}>LÍDER</div>}
                </div>
                {!isRevealing && <span style={{ fontSize: 13, flexShrink: 0 }}><Icon name={p.ready ? 'check' : 'clock'} size={14} /></span>}
              </div>
            );
          })}
          {Array.from({ length: emptySlots }).map((_, i) => (
            <div key={`empty-${i}`} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '8px 10px',
              borderRadius: 10, border: '1px dashed var(--line-strong)', minHeight: 44,
            }}>
              <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>Aguardando…</span>
            </div>
          ))}
        </div>
      </div>

      {/* Ações do líder (na partida rápida tudo começa sozinho; no Brasileirão
          e na Copa rápidos o líder ainda pode começar antes do minuto) */}
      {isLeader && !isSetupPhase && (!roomData.quick || (roomData.gameMode !== 'duelo' && players.length >= 2)) && (
        <button
          onClick={onStartSetup}
          disabled={players.length < 2}
          style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff', opacity: players.length < 2 ? 0.5 : 1 }}
        >
          {players.length < 2
            ? 'Aguardando mais jogadores... (mín. 2)'
            : roomData.gameMode === 'atual2026'
              ? '▶ Iniciar — escolher time e formação'
              : roomData.gameMode === 'duelo'
                ? '▶ Iniciar o duelo — escolher formação'
              : emptySlots > 0
                ? `▶ Iniciar — sorteia ${emptySlots} time${emptySlots !== 1 ? 's' : ''} pras vagas restantes`
                : '▶ Iniciar — escolher formação'}
        </button>
      )}
      {!isLeader && !isSetupPhase && (
        <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--muted)', padding: 12 }}>
          Aguardando o líder iniciar a partida…
        </div>
      )}
    </div>
  );
}

// Partida rápida — modos e espera (Brasileirão e Copa esperam 1 minuto).
const QUICK_WAIT_MS = 60_000;
const QUICK_MODES = [
  { id: 'duelo', label: 'X1', sub: '2 jogadores', desc: 'Duelo 1x1: começa assim que aparecer um adversário. Ida e volta; se empatar no agregado, decide nos pênaltis.' },
  { id: 'serieab', label: 'Brasileirão', sub: 'até 20', desc: 'A sala espera 1 minuto por mais gente (até 20). Depois começa sozinha e a IA completa as vagas.' },
  { id: 'copa', label: 'Copa', sub: 'até 32', desc: 'Copa do Brasil: a sala espera 1 minuto por mais gente (até 32). Depois começa sozinha e a IA completa a chave.' },
];

// Partida rápida: X1 mostra o tempo de busca; Brasileirão/Copa mostram a
// contagem de 1 minuto (igual pra todos, a partir de quando a sala abriu).
function QuickMatchWait({ players, onInvite, gameMode, openedAt, max }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);
  const secs = Math.max(0, Math.floor((now - (openedAt || now)) / 1000));
  const mmss = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  const isDuel = gameMode === 'duelo';
  if (isDuel && players >= 2) {
    return <div role="status" style={{ textAlign: 'center', padding: '12px 14px', borderRadius: 12, background: 'var(--gold-tint)', fontWeight: 700, marginBottom: 16 }}>Adversário encontrado! Começando…</div>;
  }
  if (!isDuel) {
    const left = Math.max(0, Math.ceil(QUICK_WAIT_MS / 1000) - secs);
    return (
      <div role="status" style={{ textAlign: 'center', padding: '14px', borderRadius: 12, background: players >= 2 ? 'var(--gold-tint)' : 'var(--surface-2)', marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>
          {players} de {max} jogadores · {left > 0 ? <>começa em <span style={{ fontFamily: 'var(--font-mono)' }}>{mmss(left)}</span></> : players >= 2 ? 'começando…' : 'esperando o 2º jogador'}
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>
          {players >= max ? 'Sala cheia. Começando…' : 'Quem entrar até lá joga junto; as vagas que sobrarem ficam com a IA.'}
        </div>
        {left === 0 && players < 2 && (
          <div style={{ fontSize: 12.5, marginTop: 8 }}>
            Ninguém entrou ainda. <button onClick={onInvite} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--gold-ink)', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Chamar amigos pelo link</button>
          </div>
        )}
      </div>
    );
  }
  const mm = mmss(secs);
  return (
    <div role="status" style={{ textAlign: 'center', padding: '14px', borderRadius: 12, background: 'var(--surface-2)', marginBottom: 16 }}>
      <div style={{ fontWeight: 700, fontSize: 15 }}>Procurando adversário… <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--muted)' }}>{mm}</span></div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>Assim que alguém entrar, o duelo começa sozinho.</div>
      {secs >= 60 && (
        <div style={{ fontSize: 12.5, marginTop: 8 }}>
          Pouca gente online agora. <button onClick={onInvite} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--gold-ink)', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Chamar um amigo pelo link</button>
        </div>
      )}
    </div>
  );
}

function MultiWaitingScreen({ roomData, myId, isLeader, myTeamColor, onSimulate }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const players = Object.entries(roomData.players || {});
  const readyCount = players.filter(([, p]) => p.ready).length;
  const allReady = readyCount === players.length && players.length > 0;

  return (
    <div style={styles.card} className="card-mob">
      <div style={{ textAlign: 'center', padding: '16px 0 20px' }}>
        <div style={{ marginBottom: 10 }}><Icon name="check" size={22} /></div>
        <div style={styles.eyebrow}>Time montado!</div>
        <h2 style={styles.h2}>Aguardando os outros jogadores…</h2>
        <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>{readyCount} de {players.length} prontos</div>
      </div>

      <div style={{ marginBottom: 20 }}>
        {players.map(([pid, p]) => (
          <div key={pid} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
            {p.logo
              ? <img src={p.logo} alt="" style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'contain', background: 'var(--surface)' }} />
              : <div style={{ width: 32, height: 32, borderRadius: 8, background: p.color || '#555', display: 'flex', alignItems: 'center', justifyContent: 'center', }}><Icon name="ball" size={14} /></div>
            }
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: p.color || 'var(--ink)' }}>{p.name || 'Jogador'}</div>
              {p.ovr > 0 && <div style={{ fontSize: 11, color: 'var(--muted)' }}>OVR {p.ovr}</div>}
            </div>
            {pid === myId && <span style={{ fontSize: 10, color: 'var(--muted)', border: '1px solid var(--line-strong)', borderRadius: 4, padding: '1px 6px' }}>VOCÊ</span>}
            <span style={{ fontSize: 16 }}><Icon name={p.ready ? 'check' : 'clock'} size={14} /></span>
          </div>
        ))}
      </div>

      {isLeader && allReady && !roomData.quick && (
        <button onClick={onSimulate} style={{ ...styles.btnPrimary, width: '100%', background: 'var(--success)', color: '#fff' }}>
          Todos prontos — Iniciar campeonato! →
        </button>
      )}
      {roomData.quick && allReady && (
        <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 700 }}>Os dois estão prontos. Começando o duelo…</div>
      )}
      {isLeader && !allReady && (
        <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>Aguardando todos terminarem o draft…</div>
      )}
      {!isLeader && !roomData.quick && (
        <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>Aguardando o líder iniciar o campeonato…</div>
      )}
    </div>
  );
}

// Fase 1 da sala: espera todo mundo escolher a formação antes de liberar o
// sorteio pra todo mundo ao mesmo tempo. Puramente informativa — não tem
// botão nenhum aqui, nem pro líder: a virada pra fase 2 é automática (ver
// o efeito "team-setup → roster-draft" em App()), assim que o último
// humano tiver formationReady. IA já nasce pronta, nunca aparece "esperando".
function MultiFormationWaitScreen({ roomData, myId }) {
  const players = Object.entries(roomData.players || {});
  const readyCount = players.filter(([, p]) => p.formationReady).length;

  return (
    <div style={styles.card} className="card-mob">
      <div style={{ textAlign: 'center', padding: '16px 0 20px' }}>
        <div style={{ marginBottom: 10 }}><Icon name="grid" size={22} /></div>
        <div style={styles.eyebrow}>Formação escolhida!</div>
        <h2 style={styles.h2}>Aguardando os outros escolherem…</h2>
        <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>{readyCount} de {players.length} prontos</div>
      </div>

      <div>
        {players.map(([pid, p]) => (
          <div key={pid} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
            {p.logo
              ? <img src={p.logo} alt="" style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'contain', background: 'var(--surface)' }} />
              : <div style={{ width: 32, height: 32, borderRadius: 8, background: p.color || '#555', display: 'flex', alignItems: 'center', justifyContent: 'center', }}><Icon name="ball" size={14} /></div>
            }
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: p.color || 'var(--ink)' }}>{p.name || 'Jogador'}</div>
              {p.serieAtualTeamId && (
                <div style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {TEAMS.find(t => t.id === p.serieAtualTeamId)?.club || p.serieAtualTeamId}{p.formationReady && p.formationLabel ? ` · ${p.formationLabel}` : ''}
                </div>
              )}
              {!p.serieAtualTeamId && p.formationReady && p.formationLabel && (
                <div style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.formationLabel}</div>
              )}
            </div>
            {pid === myId && <span style={{ fontSize: 10, color: 'var(--muted)', border: '1px solid var(--line-strong)', borderRadius: 4, padding: '1px 6px', flexShrink: 0 }}>VOCÊ</span>}
            <span style={{ fontSize: 16, flexShrink: 0 }}><Icon name={p.formationReady ? 'check' : 'clock'} size={14} /></span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================
// FIM DAS TELAS MULTIPLAYER
// ============================================================
const FORMATION_GROUPS = [
  { prefix: '4', title: 'Linha de 4 zagueiros', hint: 'Equilíbrio clássico entre defesa e ataque' },
  { prefix: '3', title: 'Linha de 3 zagueiros', hint: 'Mais volume ofensivo, alas cobrindo as laterais' },
  { prefix: '5', title: 'Linha de 5 zagueiros', hint: 'Retranca — prioriza solidez defensiva' },
];
const NG_SECTOR = { GOL: 'gk', ZAG: 'df', LD: 'df', LE: 'df', VOL: 'md', MC: 'md', MD: 'md', ME: 'md', MEI: 'md', PD: 'at', PE: 'at', ATA: 'at' };
const ngSector = (pos) => NG_SECTOR[pos] || 'md';
// Último esquema escolhido no fluxo de novo jogo (só preferência de tela,
// gravado em chooseFormation) — destaca o card com "Último usado".
const LAST_FORMATION_KEY = 'brl_last_formation';
function readLastFormation() { try { return localStorage.getItem(LAST_FORMATION_KEY); } catch { return null; } }

function MiniPitchPreview({ formationKey }) {
  const slots = useMemo(() => buildPitchSlots(formationKey), [formationKey]);
  return (
    <PitchSurface variant="mini" className="ng-mp" aria-hidden="true">
      {slots.map((s, i) => <i key={i} className={`ng-d ng-${ngSector(s.realPos)}`} style={{ left: `${s.x}%`, top: `${s.y}%` }} title={s.realPos} />)}
    </PitchSurface>
  );
}

// Escolha do esquema (redesenho de 2026-11-13, jogo-esquema-tatico-mockup).
// `modeLabel`/`difficulty`/`steps` só vêm do fluxo de novo jogo — na troca
// de formação no meio da temporada a tela aparece sem eles.
function FormationPicker({ onChoose, onChooseCustom, onBack, gameMode, onSetGameMode, onPlayReadyMade, isDailyChallenge, myTeamColor, modeLabel, difficulty, steps }) {
  const [line, setLine] = useState('all');
  const [style, setStyle] = useState('all');
  const [lastUsed] = useState(() => (steps ? readLastFormation() : null));
  const all = useMemo(() => Object.entries(FORMATIONS), []);
  const total = all.length;
  const groups = useMemo(() => (
    FORMATION_GROUPS
      .map(g => ({
        ...g,
        items: all.filter(([key, f]) => key.split('-')[0] === g.prefix && (line === 'all' || line === g.prefix)
          && (style === 'all' || (f.label.match(/^[\d-]+\s*(.*)$/)?.[1] || '') === style)),
      }))
      .filter(g => g.items.length > 0)
  ), [all, line, style]);
  const countBy = (prefix) => all.filter(([k]) => k.split('-')[0] === prefix).length;
  const [showTeamPicker, setShowTeamPicker] = useState(false);
  const [showCustomBuilder, setShowCustomBuilder] = useState(false);
  const diff = difficulty ? DIFFICULTY_LEVELS[difficulty] : null;

  return (
    <div className="ng-wrap">
      <div className="ng-top">
        <div style={{ minWidth: 0 }}>
          {onBack && <button type="button" className="ng-back" style={{ marginBottom: 16 }} onClick={onBack}><Icon name="chevronLeft" size={14} />Voltar</button>}
          <span className="ng-mono" style={{ display: 'block' }}>
            {modeLabel || 'Formação'}{diff ? ` · ${diff.short} ${DIFFICULTY_UI[difficulty]?.mult || ''}` : ''}
          </span>
          <h1>Escolha o esquema tático</h1>
          <p>{total} esquemas organizados pela linha de defesa. Clique em um para {steps ? 'começar o draft' : 'trocar a formação'}.</p>
        </div>
        {steps && (
          <FlowStepper steps={steps} current={0} />
        )}
      </div>

      {(onPlayReadyMade || onChooseCustom) && (
        <div className="ng-sc">
          {onPlayReadyMade && (
            <button type="button" className="ng-short" onClick={() => setShowTeamPicker(true)}>
              <span className="ng-short-ic" style={{ background: 'var(--gold-soft)', color: '#7A5B1C' }} aria-hidden="true"><Icon name="trophy" size={22} /></span>
              <span style={{ minWidth: 0 }}><b>Já sei qual time eu quero</b><small>Pula o sorteio e usa o elenco pronto de um time histórico</small></span>
              <span className="ng-ar" aria-hidden="true"><Icon name="chevronRight" size={14} /></span>
            </button>
          )}
          {onChooseCustom && (
            <button type="button" className="ng-short" onClick={() => setShowCustomBuilder(true)}>
              <span className="ng-short-ic" style={{ background: 'var(--success-soft)', color: 'var(--success)' }} aria-hidden="true"><Icon name="edit" size={22} /></span>
              <span style={{ minWidth: 0 }}><b>Criar minha própria formação</b><small>Arraste os jogadores pelo campo e monte do seu jeito</small></span>
              <span className="ng-ar" aria-hidden="true"><Icon name="chevronRight" size={14} /></span>
            </button>
          )}
        </div>
      )}
      {showTeamPicker && <TeamPickerModal onClose={() => setShowTeamPicker(false)} onPick={team => { setShowTeamPicker(false); onPlayReadyMade(team); }} />}
      {showCustomBuilder && (
        <CustomFormationBuilder
          myTeamColor={myTeamColor}
          onBack={() => setShowCustomBuilder(false)}
          onChoose={(slots, counts, shape) => { setShowCustomBuilder(false); onChooseCustom(slots, counts, shape); }}
        />
      )}

      <div className="ng-fbar">
        {onSetGameMode && (
          <>
            <div className="ng-seg" role="tablist" aria-label="Campeonato">
              {[{ id: 'serieab', label: 'Brasileirão' }, { id: 'copa', label: 'Copa do Brasil' }].map(m => (
                <button key={m.id} type="button" role="tab" aria-selected={gameMode === m.id} className={gameMode === m.id ? 'ng-on' : ''} onClick={() => onSetGameMode(m.id)}>{m.label}</button>
              ))}
            </div>
            <span className="ng-vsep" aria-hidden="true" />
          </>
        )}
        <div role="group" aria-label="Linha de defesa" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['all', `Todos ${total}`], ['4', 'Linha de 4'], ['3', 'Linha de 3'], ['5', 'Linha de 5']].filter(([k]) => k === 'all' || countBy(k) > 0).map(([k, l]) => (
            <button key={k} type="button" className={`ng-chip${line === k ? ' ng-on' : ''}`} aria-pressed={line === k} onClick={() => setLine(k)}>{l}</button>
          ))}
        </div>
        <span className="ng-vsep" aria-hidden="true" />
        <div role="group" aria-label="Estilo" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['Ofensivo', 'Equilibrado', 'Defensivo'].map(s => (
            <button key={s} type="button" className={`ng-chip${style === s ? ' ng-on' : ''}`} aria-pressed={style === s} onClick={() => setStyle(st => (st === s ? 'all' : s))}>{s}</button>
          ))}
        </div>
        <span className="ng-lg" aria-hidden="true"><span><i className="ng-gk" />GOL</span><span><i className="ng-df" />Defesa</span><span><i className="ng-md" />Meio</span><span><i className="ng-at" />Ataque</span></span>
      </div>

      {groups.length === 0 && <div className="ng-empty">Nenhum esquema com esse filtro. <button type="button" className="ng-chip" style={{ marginLeft: 8 }} onClick={() => { setLine('all'); setStyle('all'); }}>Limpar filtros</button></div>}
      {groups.map(g => (
        <section key={g.prefix} aria-label={g.title}>
          <div className="ng-grp"><span className="ng-mono">{g.title} · {g.items.length}</span><span className="ng-small">{g.hint}</span></div>
          <div className="ng-fg" style={{ marginTop: 18 }}>
            {g.items.map(([key, f]) => {
              const m = f.label.match(/^([\d-]+)\s*(.*)$/);
              const shape = m ? m[1] : f.label;
              const desc = m ? m[2] : '';
              const last = key === lastUsed;
              return (
                <button key={key} type="button" className={`ng-fc${last ? ' ng-last' : ''}`} onClick={() => onChoose(key)} aria-label={`${shape} ${desc}${last ? ', último usado' : ''}`}>
                  {last && <span className="ng-lt">Último usado</span>}
                  <MiniPitchPreview formationKey={key} />
                  <b>{shape}</b><small>{desc}</small>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}


// Modal de busca pra escolher um dos 100 times históricos e jogar direto com
// o elenco pronto deles — usado tanto no solo quanto numa sala com amigos
// (FormationPicker é a mesma tela nos dois casos).
// Redesenho de 2026-11-13: o visual novo vive em src/game/ReadyMadeTeamModal.jsx
// (mesmas props). Mantido com este nome porque é usado em 3 lugares: atalho
// "Já sei qual time eu quero", Brasileirão Atual e multiplayer (onlyIds).
function TeamPickerModal(props) {
  return <ReadyMadeTeamModal {...props} />;
}

// Modo Livre: o mesmo seletor do Time pronto (ReadyMadeTeamModal), em modo de
// seleção múltipla: escolhe de 2 a 16 times pro sorteio do draft.
function LivreTeamPickerModal({ onClose, onConfirm, initialSelected = [] }) {
  return (
    <ReadyMadeTeamModal
      onClose={onClose}
      multi={{ initial: initialSelected, minPick: 2, maxPick: 16, onConfirm }}
    />
  );
}


// Ordem fixa de exibição por posição primária (lista de jogadores no Draft).
// Editor de formação livre: 10 jogadores de linha (goleiro fixo, só
// ilustrativo) que a pessoa arrasta pelo campinho — mesmo padrão de
// Pointer Events + setPointerCapture do ImageCropModal, cobrindo mouse e
// toque com o mesmo código. O esquema ("3-2-5" etc.) e a leitura tática
// são recalculados ao vivo a cada solta, via classifyCustomSlots /
// describeCustomFormation — nenhum dos dois é hardcoded, vêm só da
// posição de cada bolinha.
// Redesenho de 2026-11-13: o editor vive em src/game/CustomFormationModal.jsx
// (mesmas props); as regras continuam aqui em cima (classifyCustomSlots etc.).
function CustomFormationBuilder(props) {
  return <CustomFormationModal {...props} />;
}

function Pitch({ pitch, pitchSlots, highlightSlots = [], previewSlots = [], onClickSlot, onUnplace, myTeamColor, captainSlot, onSlotPointerDown, dragOverKey, variant, targetName, showOffPosition = false }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const dark = needsDark(mc);
  const highlightKeys = new Set(highlightSlots.map(s => s.key));
  const previewKeys = new Set(previewSlots.map(s => s.key));

  return (
    <div style={styles.pitchWrap}>
      <PitchSurface style={styles.pitchField} className={`pitch-field${variant === 'draft' ? ' ng-pitch' : ''}`}>

        {/* ── Jogadores ── */}
        {pitchSlots.filter(slot => !slot.isBench).map(slot => {
          const occupant = pitch[slot.key];
          const isHighlighted = highlightKeys.has(slot.key);
          // Preview de hover: só faz sentido em vaga vazia e quando não há
          // seleção ativa (Draft já garante isso ao computar previewSlots) —
          // é só um "olhar antes de escalar", não é clicável.
          const isPreviewed = !occupant && !isHighlighted && previewKeys.has(slot.key);
          // Vaga ocupada TAMBÉM entra em canPlace quando destacada — é o que
          // permite trocar de lugar com quem já está lá durante reposição
          // (fora da reposição, isHighlighted nunca inclui vaga ocupada, então
          // isso não muda nada do fluxo normal de escalar da pool).
          const canPlace = isHighlighted && !!onClickSlot;
          const canUnplace = !!occupant && !!onUnplace;
          const clickable = canPlace || canUnplace;
          const isCap = captainSlot && slot.key === captainSlot;
          const isDropTarget = dragOverKey === slot.key;
          const draggable = !!occupant && !!onSlotPointerDown;

          const circleColor = isDropTarget ? 'rgba(127,217,154,0.5)' : occupant ? mc : isHighlighted ? 'rgba(127,217,154,0.35)' : isPreviewed ? 'rgba(212,162,60,0.22)' : 'rgba(255,255,255,0.1)';
          // Seleção da Semana: fora dos estados de interação de fato
          // (arrastando, destacado pra reposição), o card do jogador com
          // bônus vigente (weeklyBoost) ganha um anel dourado — craque num
          // tom mais forte. `canUnplace` NÃO conta como "em interação": ele é
          // true pra QUALQUER vaga ocupada fora de uma reposição ativa (é só
          // "dá pra clicar"), então excluí-lo aqui deixava o anel dourado
          // nunca aparecer no uso normal da tela.
          const weeklyRing = occupant?.weeklyBoost && !isDropTarget && !isHighlighted
            ? (occupant.weeklyCraque ? '#ffd700' : '#d4a23c')
            : null;
          const borderColor = isDropTarget
            ? '2.5px solid #7fd99a'
            : canUnplace
              ? `2px dashed ${weeklyRing || mc}`
              : isHighlighted
                ? '2px solid #7fd99a'
                : isPreviewed
                  ? '2px dashed #d4a23c'
                  : weeklyRing
                    ? `2.5px solid ${weeklyRing}`
                    : occupant
                      ? '2.5px solid rgba(255,255,255,0.65)'
                      : '1.5px solid rgba(255,255,255,0.28)';
          const shadow = isDropTarget
            ? '0 0 16px rgba(127,217,154,0.55)'
            : weeklyRing
              ? `0 0 12px ${hexToRgba(weeklyRing, 0.5)}, 0 3px 10px rgba(0,0,0,0.5)`
              : occupant
                ? `0 3px 10px rgba(0,0,0,0.5), 0 0 0 1px rgba(0,0,0,0.25)`
                : isHighlighted
                  ? '0 0 14px rgba(127,217,154,0.45)'
                  : isPreviewed
                    ? '0 0 10px rgba(212,162,60,0.3)'
                    : 'none';

          // Visual do draft (redesenho 2026-11-13): OVR no círculo com anel da
          // cor do setor e o nome numa pílula embaixo; vaga possível em dourado.
          // Mesmos handlers do visual padrão — só a aparência muda.
          if (variant === 'draft') {
            const ring = { gk: '#C29A45', df: '#4E86C2', md: '#3FA372', at: '#D2604F' }[ngSector(slot.realPos)];
            const target = !occupant && isHighlighted;
            const swapTarget = !!occupant && isHighlighted;
            const act = () => (canPlace ? onClickSlot(slot.key) : onUnplace(slot.key));
            return (
              <div
                key={slot.key}
                data-slot-key={slot.key}
                onClick={clickable ? act : undefined}
                onPointerDown={draggable ? onSlotPointerDown(slot.key) : undefined}
                onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } } : undefined}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={occupant ? `${slot.label}: ${occupant.name}, OVR ${occupant.ovr}${canPlace ? '. Trocar de lugar' : '. Mover'}` : `Vaga de ${slot.label}${target ? ', disponível' : ''}`}
                title={occupant ? `${occupant.name}${occupant.teamLabel ? ` · ${occupant.teamLabel}` : ''} — clique ou arraste para mover` : slot.label}
                className={`pitch-spot ng-sl${occupant ? '' : ' ng-sl-e'}${target || swapTarget ? ' ng-sl-t' : ''}${isPreviewed ? ' ng-sl-pv' : ''}${isDropTarget ? ' ng-sl-drop' : ''}`}
                style={{ left: `${slot.x}%`, top: `${slot.y}%`, '--ring': ring, cursor: clickable ? 'pointer' : 'default', touchAction: draggable ? 'none' : undefined, zIndex: occupant ? 3 : 2 }}
              >
                <div className="ng-sl-c pitch-spot-circle">
                  {isCap && <span className="ng-sl-cap" aria-hidden="true"><Icon name="star" size={16} /></span>}
                  {occupant ? occupant.ovr : slot.label}
                </div>
                {occupant
                  ? <span className="ng-sl-n">{shortName(occupant.name)}</span>
                  : target && targetName ? <span className="ng-sl-n">{shortName(targetName)} aqui</span> : null}
              </div>
            );
          }
          return (
            <div
              key={slot.key}
              data-slot-key={slot.key}
              onClick={clickable ? () => canPlace ? onClickSlot(slot.key) : onUnplace(slot.key) : undefined}
              onPointerDown={draggable ? onSlotPointerDown(slot.key) : undefined}
              title={occupant ? `${occupant.name}${occupant.teamLabel ? ` · ${occupant.teamLabel}` : ''} — clique ou arraste para mover` : slot.label}
              style={{
                position: 'absolute',
                left: `${slot.x}%`,
                top: `${slot.y}%`,
                transform: `translate(-50%,-50%) ${isDropTarget ? 'scale(1.1)' : ''}`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 2,
                zIndex: occupant ? 3 : 2,
                cursor: clickable ? 'pointer' : 'default',
                touchAction: draggable ? 'none' : undefined,
                transition: 'transform 0.15s',
              }}
              className="pitch-spot"
            >
              {/* Círculo principal — flexShrink:0 é essencial aqui: o wrapper
                  ".pitch-spot" é um flex column, e sem isso o mobile (que só
                  limitava a ALTURA do wrapper) encolhia só a altura do
                  círculo, achatando-o numa elipse em vez de manter o círculo. */}
              <div className="pitch-spot-circle" style={{
                width: 44, height: 44, borderRadius: '50%', flexShrink: 0,
                background: circleColor,
                border: borderColor,
                boxShadow: shadow,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexDirection: 'column',
                position: 'relative',
                transform: (isHighlighted || isPreviewed) && !occupant ? 'scale(1.12)' : 'scale(1)',
                transition: 'all 0.15s',
              }}>
                {isCap && (
                  <span style={{ position: 'absolute', top: -8, left: '50%', transform: 'translateX(-50%)', lineHeight: 1, filter: 'drop-shadow(0 1px 2px rgba(15,31,23,0.18))' }}><Icon name="star" size={11} /></span>
                )}
                {weeklyRing && (
                  <span style={{ position: 'absolute', top: -7, right: -6, fontSize: 11, lineHeight: 1, filter: 'drop-shadow(0 1px 2px rgba(15,31,23,0.18))' }}>
                    <Icon name="star" size={11} />
                  </span>
                )}
                {showOffPosition && occupant && Array.isArray(occupant.pos) && !occupant.pos.includes(slot.realPos) && (
                  <span className="pitch-offpos" role="img" aria-label={`${occupant.name} fora de posição (joga de ${occupant.pos.join('/')})`} title={`Fora de posição: joga de ${occupant.pos.join('/')}`} />
                )}
                {occupant ? (
                  <span style={{ fontSize: 8, fontWeight: 700, color: dark ? '#0F1F17' : '#fff', textAlign: 'center', lineHeight: 1.15, padding: '0 3px', maxWidth: 42, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} className="pitch-spot-name" title={occupant.name}>
                    {shortName(occupant.name)}
                  </span>
                ) : (
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, color: isHighlighted ? 'var(--success)' : isPreviewed ? 'var(--gold-ink)' : 'var(--muted)', lineHeight: 1 }}>
                    {slot.label}
                  </span>
                )}
              </div>

              {/* Badge OVR */}
              {occupant && (
                <div style={{
                  background: '#FBF9F4',
                  borderRadius: 4,
                  padding: '1px 5px',
                  fontSize: 8,
                  fontWeight: 700,
                  fontFamily: 'var(--font-mono)',
                  color: ovrColor(occupant.ovr),
                  border: 'none',
                  lineHeight: 1.5,
                  marginTop: 1,
                }}>
                  {occupant.ovr}
                </div>
              )}
            </div>
          );
        })}
      </PitchSurface>
    </div>
  );
}

// Exibe os jogadores do banco de reservas (interativo durante o draft)
function BenchDisplay({ pitch, pitchSlots, myTeamColor, highlightSlots = [], previewSlots = [], onClickSlot, onUnplace, onSlotPointerDown, dragOverKey, variant }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const benchSlots = pitchSlots.filter(s => s.isBench);
  const filled = benchSlots.filter(s => pitch[s.key]);
  const highlightKeys = new Set(highlightSlots.map(s => s.key));
  const previewKeys = new Set(previewSlots.map(s => s.key));
  if (benchSlots.length === 0) return null;
  // Visual do draft (redesenho 2026-11-13): 5 caixas lado a lado, a vaga
  // possível em dourado — mesmos handlers do visual padrão.
  if (variant === 'draft') {
    return (
      <div className="ng-bench" role="group" aria-label={`Banco (${filled.length} de ${benchSlots.length})`}>
        {benchSlots.map((slot, i) => {
          const p = pitch[slot.key];
          const isHighlighted = highlightKeys.has(slot.key);
          const isPreviewed = !p && !isHighlighted && previewKeys.has(slot.key);
          const canPlace = isHighlighted && !!onClickSlot;
          const canUnplace = !!p && !!onUnplace;
          const clickable = canPlace || canUnplace;
          const isDropTarget = dragOverKey === slot.key;
          const draggable = !!p && !!onSlotPointerDown;
          const act = () => (canPlace ? onClickSlot(slot.key) : onUnplace(slot.key));
          return (
            <div
              key={slot.key} data-slot-key={slot.key}
              className={`ng-bs${p ? ' ng-bs-f' : ''}${canPlace ? ' ng-bs-t' : ''}${isPreviewed ? ' ng-bs-pv' : ''}${isDropTarget ? ' ng-bs-drop' : ''}`}
              onClick={clickable ? act : undefined}
              onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } } : undefined}
              onPointerDown={draggable ? onSlotPointerDown(slot.key) : undefined}
              role={clickable ? 'button' : undefined} tabIndex={clickable ? 0 : undefined}
              aria-label={p ? `Banco ${i + 1}: ${p.name}, OVR ${p.ovr}` : `Banco ${i + 1}${canPlace ? ', disponível' : ''}`}
              style={{ cursor: clickable ? 'pointer' : 'default', touchAction: draggable ? 'none' : undefined }}
            >
              {p ? <><b>{shortName(p.name)}</b><small>{p.pos[0]} · {p.ovr}</small></> : <span>Banco {i + 1}{canPlace ? <><br />ou aqui</> : ''}</span>}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div style={{ marginTop: 10, padding: '10px 14px', background: 'var(--surface)', borderRadius: 10, border: '1px solid var(--line)' }}>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: 1 }}>
        Banco ({filled.length}/{benchSlots.length})
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {benchSlots.map(slot => {
          const p = pitch[slot.key];
          const isHighlighted = highlightKeys.has(slot.key);
          const isPreviewed = !p && !isHighlighted && previewKeys.has(slot.key);
          const canPlace = isHighlighted && !!onClickSlot;
          const canUnplace = !!p && !!onUnplace;
          const clickable = canPlace || canUnplace;
          const isDropTarget = dragOverKey === slot.key;
          const draggable = !!p && !!onSlotPointerDown;
          return (
            <div
              key={slot.key}
              data-slot-key={slot.key}
              onClick={clickable ? () => canPlace ? onClickSlot(slot.key) : onUnplace(slot.key) : undefined}
              onPointerDown={draggable ? onSlotPointerDown(slot.key) : undefined}
              title={p ? (canPlace ? `Trocar de lugar com ${p.name}` : `${p.name} — clique ou arraste para mover`) : canPlace ? 'Colocar no banco' : slot.label}
              style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, minWidth: 80, textAlign: 'center',
                background: isDropTarget ? 'rgba(31,122,77,0.14)' : canPlace ? 'rgba(31,122,77,0.12)' : isPreviewed ? 'rgba(194,154,69,0.1)' : p ? `${mc}22` : 'var(--surface)',
                border: `1px ${isPreviewed ? 'dashed' : 'solid'} ${isDropTarget ? 'var(--success)' : canPlace ? 'rgba(31,122,77,0.5)' : isPreviewed ? 'rgba(194,154,69,0.55)' : p ? mc + '55' : 'var(--line)'}`,
                cursor: clickable ? 'pointer' : 'default',
                touchAction: draggable ? 'none' : undefined,
                transform: isDropTarget || canPlace ? 'scale(1.06)' : 'scale(1)',
                transition: 'all 0.15s',
                boxShadow: isDropTarget ? '0 0 12px rgba(31,122,77,0.3)' : canPlace ? '0 0 10px rgba(31,122,77,0.25)' : 'none',
              }}
            >
              {p ? (
                <>
                  <div style={{ fontWeight: 600, color: p.weeklyBoost ? (p.weeklyBoost === 5 ? 'var(--gold-ink)' : 'var(--gold-ink)') : mc }}>
                    {shortName(p.name)}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>{p.pos[0]} · {p.ovr}</div>
                </>
              ) : (
                <div style={{ color: canPlace ? 'var(--success)' : isPreviewed ? 'var(--gold-ink)' : 'var(--muted)', fontSize: 11, fontWeight: (canPlace || isPreviewed) ? 600 : 400 }}>
                  {canPlace ? '+ ' : ''}{slot.label}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Chaveamento visual da Copa
// Desfecho de um confronto do mata-mata: agregado ida+volta (com o mando
// invertido na volta), ou o placar simples quando é jogo único (final), já
// levando em conta os pênaltis quando o agregado empata — mesma regra que
// `goNextRound` usa pra decidir quem avança de verdade.
function cupMatchOutcome(round, matchIdx) {
  const match = round?.matches?.[matchIdx];
  if (!match) return { decided: false, aggH: null, aggA: null };
  const isFinal = (round.matches?.length || 0) === 1;
  const leg1 = round.leg1Results?.[matchIdx];
  const leg2 = round.results?.[matchIdx];
  if (!leg2) return { decided: false, aggH: null, aggA: null };
  const aggH = isFinal ? leg2.homeGoals : (leg1 ? leg1.homeGoals + leg2.awayGoals : null);
  const aggA = isFinal ? leg2.awayGoals : (leg1 ? leg1.awayGoals + leg2.homeGoals : null);
  if (aggH == null || aggA == null) return { decided: false, aggH: null, aggA: null };
  if (aggH !== aggA) {
    const winnerId = aggH > aggA ? match.homeId : match.awayId;
    return { decided: true, aggH, aggA, winnerId, loserId: winnerId === match.homeId ? match.awayId : match.homeId, onPens: false };
  }
  const pen = round.penaltyResults?.find(p => p.matchIdx === matchIdx);
  if (!pen?.winner) return { decided: false, aggH, aggA };
  return {
    decided: true, aggH, aggA, winnerId: pen.winner,
    loserId: pen.winner === match.homeId ? match.awayId : match.homeId, onPens: true,
  };
}

export function CupBracketModal({
  cupRounds, leagueTeams, myTeamId, myTeamColor, myTeamLogo, myTeamBadge, onViewTeam, onClose,
  // Transição: `advance` é o momento em que uma fase acabou de ser decidida.
  // { intoRoundIdx, winnerIds } numa fase comum; { championId } na final.
  advance = null, simActive = false, simStatus = '', onSimulateAll, onCancelSim, competitionName = null,
}) {
  // Visual único do chaveamento (components/football/CupBracket, referência:
  // Copa da carreira). Os dados vêm do cupRounds/cupMatchOutcome de sempre.
  const mc = teamInk(myTeamColor || '#C29A45');
  // "Parar" a simulação termina as animações do chaveamento na hora.
  const [stopped, setStopped] = useState(false);
  const advancingIds = useMemo(() => new Set(advance?.winnerIds || []), [advance]);
  const intoRoundIdx = advance?.intoRoundIdx ?? -1;
  const championId = advance?.championId ?? null;
  const isChampionMoment = !!championId;
  const decidedRoundIdx = isChampionMoment ? (cupRounds?.length || 5) - 1 : intoRoundIdx - 1;
  const teamOf = (id) => leagueTeams?.find(t => t.id === id);
  const nameOf = (id) => (id === myTeamId ? (teamOf(id)?.label || 'Meu Time') : parseTeamLabel(teamOf(id)?.label || '?').baseName);
  const crestOf = (id, size) => (id === myTeamId
    ? <ClubCrest logo={myTeamLogo} badge={myTeamBadge} name={teamOf(id)?.label || 'Meu Time'} color={mc} size={size} />
    : <ClubCrest team={teamOf(id)} size={size} />);

  // cupRounds[r] (r = 0 → 16 avos) vira a fase r + 1 da chave.
  const ties = {};
  let lastKnown = null;
  let alive = true;
  (cupRounds || []).forEach((round, r) => {
    ties[r + 1] = (round?.matches || []).map((m, i) => {
      const out = cupMatchOutcome(round, i);
      if (m.homeId === myTeamId || m.awayId === myTeamId) {
        lastKnown = { phase: r + 1, idx: i };
        if (out.decided && out.winnerId !== myTeamId) alive = false;
      }
      return {
        aId: m.homeId, bId: m.awayId, aggA: out.aggH, aggB: out.aggA,
        decided: out.decided, winnerId: out.winnerId, onPens: out.onPens,
        leg1: round.leg1Results?.[i] || null, leg2: round.results?.[i] || null,
        single: (round.matches?.length || 0) === 1 ? (round.results?.[i] || null) : null,
        justDecided: !!advance && r === decidedRoundIdx,
        landing: r === intoRoundIdx && (advancingIds.has(m.homeId) || advancingIds.has(m.awayId)),
      };
    });
  });
  const { myKeys, mySide, nextPathKey } = bracketPathKeys(lastKnown, alive);
  const championTeam = isChampionMoment ? teamOf(championId) : null;
  const sc = (r) => (r ? `${r.homeGoals}–${r.awayGoals}` : '×');
  const popover = (t, phase) => (
    <>
      {phase === 5 || t.single ? (
        <div className="cp-pop-r"><span>Jogo único</span><b>{nameOf(t.aId)} {sc(t.single)} {nameOf(t.bId)}</b></div>
      ) : (
        <>
          <div className="cp-pop-r"><span>Ida</span><b>{nameOf(t.aId)} {sc(t.leg1)} {nameOf(t.bId)}</b></div>
          <div className="cp-pop-r"><span>Volta</span><b>{nameOf(t.bId)} {t.leg2 ? `${t.leg2.homeGoals}–${t.leg2.awayGoals}` : '×'} {nameOf(t.aId)}</b></div>
        </>
      )}
      <div className="cp-pop-r"><span>Agregado</span><b>{t.aggA != null ? `${t.aggA}–${t.aggB}` : 'a jogar'}{t.decided ? ` · passa ${nameOf(t.winnerId)}${t.onPens ? ' nos pênaltis' : ''}` : ''}</b></div>
      {onViewTeam && (
        <div className="cp-pop-r" style={{ gap: 8 }}>
          {[t.aId, t.bId].filter(id => id !== myTeamId).map(id => (
            <button key={id} type="button" className="ch-link" onClick={() => onViewTeam(teamOf(id))}>Ver elenco do {nameOf(id)}</button>
          ))}
        </div>
      )}
    </>
  );

  const faseDestino = CUP_ROUND_NAMES[intoRoundIdx];
  const nomeComArtigo = faseDestino ? `${/^(16 Avos|Oitavas|Quartas)/.test(faseDestino) ? 'as' : 'a'} ${faseDestino}` : 'a fase seguinte';
  const title = isChampionMoment
    ? `${championTeam ? nameOf(championId) : 'Campeão'}: campeão ${competitionName ? `de ${competitionName}` : 'da Copa do Brasil'}`
    : advance ? `Classificados para ${nomeComArtigo}`
      : simActive ? (simStatus || 'Simulando a Copa…') : competitionName ? `Chaveamento · ${competitionName}` : 'Chaveamento da Copa do Brasil';
  const nextGames = advance && !isChampionMoment ? (cupRounds?.[intoRoundIdx]?.matches || []) : [];

  return (
    <Modal onClose={!simActive && !isChampionMoment ? onClose : undefined} maxWidth={1460} labelledBy="cbk-title" className="cbk-modal">
      <div className="cbk-head">
        <span className="ui-label">{competitionName || 'Copa do Brasil Lendária'}</span>
        <h2 id="cbk-title">{isChampionMoment && <Icon name="trophy" size={24} />}{title}</h2>
      </div>
      {isChampionMoment && championTeam && (
        <div className="cbk-champ bk-trophy">
          {crestOf(championId, 56)}
          <div><span className="ui-label">Campeão</span><b>{nameOf(championId)}</b></div>
        </div>
      )}
      <CupBracket
        title={null}
        ties={ties}
        nameOf={nameOf}
        crestOf={crestOf}
        myId={myTeamId}
        myKeys={myKeys}
        mySide={mySide}
        nextPathKey={nextPathKey}
        renderPopover={popover}
        initialMobilePhase={Math.max(1, intoRoundIdx >= 0 ? intoRoundIdx + 1 : (cupRounds?.length || 1))}
        // 1x = 1600ms por etapa — o mesmo ritmo da simulação direta da Copa
        // (FAST_SIM_CUP_ROUND_DELAY_MS); "Parar" encerra tudo no estado final.
        animSpeed={FAST_SIM_CUP_ROUND_DELAY_MS / 1600}
        instant={stopped}
        finalPlaceholder={<><Icon name="trophy" size={20} /><span>Final</span></>}
        legend={(
          <div className="cp-bkl">
            <span><i style={{ background: '#F6EEDB', border: '2px solid var(--gold)' }} />Seu confronto e seu caminho</span>
            <span><i style={{ border: '1px dashed var(--line-strong)' }} />A definir</span>
            <span>Eliminados ficam apagados · * decidido nos pênaltis</span>
          </div>
        )}
      />
      {nextGames.length > 0 && (
        <section className="cbk-next">
          <h3>Confrontos {CUP_ROUND_NAMES[intoRoundIdx] ? `das ${CUP_ROUND_NAMES[intoRoundIdx].replace(/^(16 Avos de Final)$/, '16 avos')}` : 'da próxima fase'}</h3>
          <RoundGames games={nextGames.map((m, i) => ({
            key: i,
            home: { name: nameOf(m.homeId), crest: crestOf(m.homeId, 18) },
            away: { name: nameOf(m.awayId), crest: crestOf(m.awayId, 18) },
            score: null, status: 'pending', mine: m.homeId === myTeamId || m.awayId === myTeamId,
          }))} />
        </section>
      )}
      <div className="cbk-ctrl">
        {simActive ? (
          <>
            <p className="scal-hint" role="status">{simStatus || 'Simulando…'}</p>
            {onCancelSim && <Button variant="ghost" block onClick={() => { setStopped(true); onCancelSim(); }}>Parar</Button>}
          </>
        ) : (
          <>
            {!advance && onSimulateAll && <Button variant="ghost" block icon="forward" onClick={onSimulateAll}>Simular até o campeão</Button>}
            <Button variant="dark" block iconRight={advance ? 'arrowRight' : undefined} onClick={onClose}>{isChampionMoment ? 'Ver resultado final' : advance ? 'Continuar' : 'Fechar'}</Button>
          </>
        )}
      </div>
    </Modal>
  );
}

// Painel de estatísticas da temporada (artilheiros, assistências, goleiros,
// notas e cartões) — usado tanto no Brasileirão quanto na Copa.
function SeasonStatsPanel({ scorers, assisters, cleanSheets, seasonRatings, cardCounts, redCards, leagueTeams, myTeamId }) {
  const teamName = (id, fallback) => parseTeamLabel(leagueTeams?.find(t => t.id === id)?.label || fallback || '').baseName;
  const boards = buildLeaderboards({ scorers, assisters, cleanSheets, seasonRatings, cardCounts, redCards, teamName });
  const empty = !Object.values(boards).some(l => l.length);
  if (empty) return <EmptyState icon="trophy" title="Ainda sem estatísticas">Elas aparecem depois do primeiro jogo.</EmptyState>;
  const crestOf = (id, size) => <ClubCrest team={leagueTeams?.find(t => t.id === id)} size={size} />;
  return <LeaderboardGrid boards={boards} crestOf={crestOf} myIds={myTeamId ? [myTeamId] : []} />;
}

// Modal para ver o elenco COMPLETO (titulares + banco) de um time — aberto
// ao clicar num time em qualquer lugar do app (tabela, chaveamento da Copa,
// cabeçalho da partida ao vivo, resultado final). Importante sobretudo no
// mobile, onde não dá pra "passar o olho" no elenco adversário sem um modal.
function TeamViewModal({ team, onClose, suspensions, injuries }) {
  if (!team) return null;
  const { starters, bench, unavailable } = buildSquadView(team, suspensions, injuries);
  const understaffed = unavailable.some(p => p.shortOnSubs);
  const players = team.players || [];
  const { baseName, achievement } = parseTeamLabel(team.label || '');
  const groups = [
    { key: 'tit', label: 'Titulares', dot: 'var(--green)', players: starters },
    { key: 'res', label: 'Banco', dot: 'var(--gold)', players: bench },
    { key: 'out', label: 'Desfalques', dot: 'var(--danger)', players: unavailable },
  ].filter(g => g.players.length);
  return (
    <Modal onClose={onClose} maxWidth={480} labelledBy="tv-title">
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 12, paddingRight: 36 }}>
        <ClubCrest team={team} size={48} />
        <div style={{ minWidth: 0 }}>
          <h3 id="tv-title" style={{ fontFamily: 'var(--font-serif)', fontWeight: 500, fontSize: 22, margin: 0 }}>{baseName}</h3>
          {achievement && <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--gold-ink)' }}>{achievement}</div>}
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>OVR {String(team.ovr).replace('.', ',')} · {players.length} jogadores</div>
        </div>
      </div>
      {understaffed && <Alert tone="danger" style={{ marginBottom: 10 }}>Time desfalcado: sem reserva disponível para uma posição.</Alert>}
      <PlayerList
        className="pl-compact"
        groups={groups}
        getId={(p) => `${p.name}-${p.reason || 'ok'}`}
        getSub={(p) => [(p.pos || []).join(' · '), p.replacementName ? `entra ${p.replacementName}` : null, p.shortOnSubs ? 'sem reserva na posição' : null].filter(Boolean).join(' · ')}
        getTags={(p) => (p.reason ? [{ id: 'susp', label: p.reason === 'suspenso' ? 'Suspenso' : 'Lesionado' }] : [])}
        ariaLabel={`Elenco do ${baseName}`}
      />
    </Modal>
  );
}

// Zonas da tabela do Brasileirão
export function getZoneInfo(pos, total) {
  // Zonas e cores vêm de lib/standings (única fonte; paleta da carreira).
  const z = standingsZoneFor('A', pos, total);
  return z ? { color: z.color, label: z.short, title: z.title } : null;
}

// Barra do topo do draft (redesenho de 2026-11-13, jogo-draft-mockup):
// voltar ao esquema, passo/formação, progresso por vaga (titulares |
// banco) e os pulos restantes com o botão de sortear outro time.
function DraftTopBar({ formationLabel, pitch, pitchSlots, skipsLeft, onSkip, onRewardSkip, onBack, mustSkip = false, round, modeLabel }) {
  const field = pitchSlots.filter(s => !s.isBench);
  const bench = pitchSlots.filter(s => s.isBench);
  const fieldFilled = field.filter(s => pitch[s.key]).length;
  const benchFilled = bench.filter(s => pitch[s.key]).length;
  const filled = fieldFilled + benchFilled;
  // `mustSkip`: nenhum jogador do time sorteado cabe nas vagas restantes. O
  // pulo continua disponível mesmo com a cota zerada (ver skipTeam).
  const canSkip = skipsLeft > 0 || mustSkip;
  return (
    <div className="ng-card ng-tb">
      {onBack && <button type="button" className="ng-back" onClick={onBack}><Icon name="chevronLeft" size={14} />Esquema</button>}
      <div style={{ minWidth: 0 }}>
        <span className="ng-mono">Passo 2 · Draft · {formationLabel}</span>
        <h1>Monte seu elenco</h1>
      </div>
      <div className="ng-prog">
        <div className="ng-r">
          <span><b>{filled} de {pitchSlots.length}</b> posições · {fieldFilled}/{field.length} titulares · {benchFilled}/{bench.length} banco</span>
          <span>rodada {round}</span>
        </div>
        <div className="ng-cells" style={{ gridTemplateColumns: `repeat(${field.length}, 1fr)${bench.length ? ` 8px repeat(${bench.length}, 1fr)` : ''}` }} role="progressbar" aria-valuemin={0} aria-valuemax={pitchSlots.length} aria-valuenow={filled} aria-label={`${filled} de ${pitchSlots.length} posições preenchidas`}>
          {field.map(s => <i key={s.key} className={pitch[s.key] ? 'ng-f' : ''} />)}
          {bench.length > 0 && <i className="ng-sp0" />}
          {bench.map(s => <i key={s.key} className={`ng-bn${pitch[s.key] ? ' ng-f' : ''}`} />)}
        </div>
      </div>
      {/* Sem onSkip (Brasileirão Atual: só existe o time real para escalar) o bloco nem aparece. */}
      {onSkip && (
        <div className="ng-skip">
          <span className="ng-small">Pulos</span>
          <span className="ng-dots" aria-label={`${skipsLeft} de ${MAX_SKIPS} pulos restantes`}>
            {Array.from({ length: MAX_SKIPS }, (_, i) => <i key={i} className={i < skipsLeft ? '' : 'ng-u'} />)}
          </span>
          <button type="button" className="ng-skip-b" onClick={onSkip} disabled={!canSkip} title={!canSkip ? 'Sem pulos restantes' : mustSkip && skipsLeft <= 0 ? 'Pulo livre: nenhum jogador cabe' : 'Pular este time'}>
            <Icon name="forward" size={15} />Sortear outro
          </button>
          {/* Pulo extra por anúncio (src/ads): só aparece com os pulos zerados
              e o Direct Link configurado; abre em aba nova. */}
          {onRewardSkip && skipsLeft <= 0 && !mustSkip && (
            <button type="button" className="ng-skip-b" onClick={onRewardSkip} title="Abre um anúncio em outra aba e libera 1 pulo">
              +1 pulo (anúncio)
            </button>
          )}
        </div>
      )}
      {mustSkip && <div className="ng-warn" role="status">Nenhum jogador deste time cabe nas vagas que sobraram. Sorteie outro sem gastar seus pulos.</div>}
    </div>
  );
}

function useIsMobile(bp = 768) {
  const [mob, setMob] = useState(() => typeof window !== 'undefined' && window.innerWidth <= bp);
  useEffect(() => {
    const fn = () => setMob(window.innerWidth <= bp);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, [bp]);
  return mob;
}

const ngOvrClass = (ovr) => (ovr >= 85 ? 'ng-o-hi' : ovr >= 78 ? 'ng-o-md' : 'ng-o-lo');

// Draft (redesenho de 2026-11-13): time sorteado com a lista de jogadores e
// onde cada um cabe, campo + banco no meio e, ao lado, o resumo do elenco e
// a lista de escolhas. Toda a lógica (clickPlayer/clickPitchSlot/arrastar/
// pular) continua a mesma do App — aqui só muda a apresentação.
function Draft({ onRewardSkip, onBack, rolledTeam, isRolling, rollingPreview, pitch, pitchSlots, formationLabel, skipsLeft, selectedPlayer, repositioningSlot, eligibleSlotsForPlayer, isPlayerBlockedByFormation, onClickPlayer, onClickPitchSlot, onUnplacePlayer, onSkipTeam, mustSkip, myTeamColor, captainSlot, onSlotPointerDown, dragOverKey, log = [] }) {
  const isMobile = useIsMobile();
  const highlightSlots = selectedPlayer ? eligibleSlotsForPlayer(selectedPlayer) : [];
  const [filter, setFilter] = useState('fit');
  const [sortBy, setSortBy] = useState('ovr');
  // Preview no hover (só desktop, sem seleção ativa) — debounce na entrada
  // para não animar o campo a cada linha sobrevoada.
  const [hoveredPlayer, setHoveredPlayer] = useState(null);
  const hoverTimeoutRef = useRef(null);
  useEffect(() => () => clearTimeout(hoverTimeoutRef.current), []);
  const handlePlayerHoverStart = (p) => { clearTimeout(hoverTimeoutRef.current); hoverTimeoutRef.current = setTimeout(() => setHoveredPlayer(p), 60); };
  const handlePlayerHoverEnd = (p) => { clearTimeout(hoverTimeoutRef.current); setHoveredPlayer(prev => (prev?.name === p.name ? null : prev)); };
  const previewSlots = !isMobile && !selectedPlayer && hoveredPlayer ? eligibleSlotsForPlayer(hoveredPlayer) : [];

  const players = useMemo(() => {
    if (!rolledTeam) return [];
    return rolledTeam.players.map(p => {
      const slots = eligibleSlotsForPlayer(p);
      const field = [...new Set(slots.filter(s => !s.isBench).map(s => s.label))];
      const bench = slots.some(s => s.isBench);
      return { p, canPick: slots.length > 0, field, bench, blocked: slots.length === 0 && isPlayerBlockedByFormation(p) };
    });
  }, [rolledTeam, eligibleSlotsForPlayer, isPlayerBlockedByFormation]);
  const fitCount = players.filter(x => x.canPick).length;
  const shown = useMemo(() => {
    const list = filter === 'fit' ? players.filter(x => x.canPick) : players;
    return [...list].sort((a, b) => (sortBy === 'ovr' ? b.p.ovr - a.p.ovr : posOrderIndex(a.p.pos[0]) - posOrderIndex(b.p.pos[0])) || b.p.ovr - a.p.ovr);
  }, [players, filter, sortBy]);

  // Resumo do elenco: média dos titulares e por setor (pela vaga, não pela posição do jogador)
  const fieldSlots = pitchSlots.filter(s => !s.isBench);
  const starters = fieldSlots.filter(s => pitch[s.key]);
  const avg = (arr) => (arr.length ? arr.reduce((t, s) => t + pitch[s.key].ovr, 0) / arr.length : null);
  const fmt = (x) => (x == null ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const sector = (sec) => avg(starters.filter(s => ngSector(s.realPos) === sec));
  const picks = log.map((e, i) => ({ ...e, n: i + 1 })).reverse();
  const usedTeams = new Set(log.map(e => e.teamLabel)).size;
  const pickedPlayer = (name) => Object.values(pitch).find(p => p?.name === name);
  const slotOf = (key) => pitchSlots.find(s => s.key === key);
  const round = log.length + 1;
  const teamOvr = rolledTeam ? teamStrength(Object.fromEntries([...rolledTeam.players].sort((a, b) => b.ovr - a.ovr).slice(0, 11).map((p, i) => [i, p]))) : null;

  const topBar = <DraftTopBar formationLabel={formationLabel} pitch={pitch} pitchSlots={pitchSlots} skipsLeft={skipsLeft} onSkip={onSkipTeam} onRewardSkip={onRewardSkip} onBack={onBack} mustSkip={!isRolling && mustSkip} round={round} />;

  const pitchCard = (
    <div className="ng-card ng-pitchc">
      <Pitch
        pitch={pitch} pitchSlots={pitchSlots} highlightSlots={highlightSlots} previewSlots={previewSlots}
        onClickSlot={isRolling ? undefined : onClickPitchSlot}
        onUnplace={!isRolling && repositioningSlot === null ? onUnplacePlayer : undefined}
        myTeamColor={myTeamColor} captainSlot={captainSlot}
        onSlotPointerDown={isRolling ? undefined : onSlotPointerDown} dragOverKey={dragOverKey}
        variant="draft" targetName={selectedPlayer?.name}
      />
      <BenchDisplay
        pitch={pitch} pitchSlots={pitchSlots} myTeamColor={myTeamColor}
        highlightSlots={highlightSlots} previewSlots={previewSlots}
        onClickSlot={isRolling ? undefined : onClickPitchSlot}
        onUnplace={!isRolling && repositioningSlot === null ? onUnplacePlayer : undefined}
        onSlotPointerDown={isRolling ? undefined : onSlotPointerDown} dragOverKey={dragOverKey}
        variant="draft"
      />
    </div>
  );

  const side = (
    <div className="ng-side">
      <div className="ng-card ng-sum">
        <span className="ng-mono">Seu time até agora</span>
        <b className="ng-big">{fmt(avg(starters))}</b>
        <span className="ng-small">{starters.length === 1 ? 'OVR do único titular' : starters.length ? `OVR médio dos ${starters.length} titulares` : 'Nenhum titular escalado ainda'}</span>
        <div className="ng-secs">
          {[['at', 'Ataque'], ['md', 'Meio'], ['df', 'Defesa'], ['gk', 'Goleiro']].map(([k, l]) => {
            const v = sector(k);
            return <div key={k}><small>{l}</small><b style={v == null ? { color: 'var(--muted)' } : undefined}>{fmt(v)}</b></div>;
          })}
        </div>
      </div>
      <div className="ng-card" style={{ overflow: 'hidden' }}>
        <div className="ng-ch"><h3>Escolhas</h3><span className="ng-small">{usedTeams} time{usedTeams === 1 ? '' : 's'} usado{usedTeams === 1 ? '' : 's'}</span></div>
        {picks.length === 0 && <div className="ng-it ng-skipped">Nenhuma escolha ainda.</div>}
        {picks.map(e => {
          if (e.skipped) return <div key={e.n} className="ng-it ng-skipped"><span className="ng-k">{e.n}</span><div><b>Pulou</b><small>{e.teamLabel}</small></div></div>;
          const pl = pickedPlayer(e.playerName);
          const sl = slotOf(e.slot);
          return (
            <div key={e.n} className="ng-it">
              <span className="ng-k">{e.n}</span>
              <div style={{ minWidth: 0 }}><b>{e.playerName}</b><small>{e.teamLabel}{sl ? ` · ${sl.isBench ? 'banco' : sl.label}` : ''}</small></div>
              {pl && <span className="ng-ov">{pl.ovr}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );

  let teamCard;
  if (isRolling) {
    teamCard = (
      <div className="ng-card ng-tcard">
        <div className="ng-rolling" role="status">
          <span className="ng-mono">Sorteando time</span>
          <b>{rollingPreview ? rollingPreview.label : '…'}</b>
        </div>
      </div>
    );
  } else if (!rolledTeam) {
    teamCard = (
      <div className="ng-card ng-tcard">
        <div className="ng-rolling">
          <b>Os times disponíveis se esgotaram.</b>
          {/* Rede de segurança: sem isto a tela ficava sem saída (ver comentário antigo). */}
          {onBack && <button type="button" className="ng-skip-b" style={{ marginTop: 16 }} onClick={onBack}>Recomeçar a escalação</button>}
        </div>
      </div>
    );
  } else {
    const logo = CLUB_LOGOS[rolledTeam.club];
    const cp = rolledTeam.colors?.p || '#0D3A29';
    const cs = rolledTeam.colors?.s || '#FBF9F4';
    teamCard = (
      <div className="ng-card ng-tcard">
        <div className="ng-th">
          <span className="ng-th-band" style={{ background: `linear-gradient(90deg, ${cp} 0 33%, ${cs} 33% 66%, ${cp} 66%)` }} aria-hidden="true" />
          <TeamBadge src={logo} name={rolledTeam.club} color={cp} size={58} radius={29} />
          <div style={{ minWidth: 0 }}>
            <span className="ng-mono">Time sorteado</span>
            <h2>{rolledTeam.label}</h2>
            <small>{rolledTeam.coach ? `Técnico: ${rolledTeam.coach}` : displayName(rolledTeam.club)}</small>
          </div>
          {teamOvr != null && <div className="ng-th-ovr"><b>{Math.round(teamOvr)}</b><span className="ng-mono">OVR do time</span></div>}
        </div>
        <div className={`ng-hint${selectedPlayer ? ' ng-hint-sel' : ''}`} aria-live="polite">
          <Icon name="star" size={16} />
          {selectedPlayer
            ? (repositioningSlot !== null
              ? <span>Mova <b>{selectedPlayer.name}</b> para outra vaga, ou clique num jogador para cancelar.</span>
              : <span>Escolha a vaga de <b>{selectedPlayer.name}</b> no campo ou no banco.</span>)
            : hoveredPlayer && previewSlots.length
              ? <span><b>{hoveredPlayer.name}</b> pode jogar em: {previewSlots.map(s => (s.isBench ? 'banco' : s.label)).filter((v, i, a) => a.indexOf(v) === i).join(', ')}</span>
              : <span>Escolha <b>1 jogador</b> deste time e depois a vaga dele no campo ou no banco.</span>}
        </div>
        <div className="ng-fl">
          <button type="button" className={`ng-chip${filter === 'fit' ? ' ng-on' : ''}`} aria-pressed={filter === 'fit'} onClick={() => setFilter('fit')}>Cabem no time · {fitCount}</button>
          <button type="button" className={`ng-chip${filter === 'all' ? ' ng-on' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos · {players.length}</button>
          <button type="button" className="ng-chip" onClick={() => setSortBy(s => (s === 'ovr' ? 'pos' : 'ovr'))}>Ordenar: {sortBy === 'ovr' ? 'OVR' : 'posição'}</button>
        </div>
        <div>
          {shown.length === 0 && <div className="ng-it ng-skipped" style={{ padding: '14px 20px' }}>Nenhum jogador deste time cabe nas vagas que sobraram.</div>}
          {shown.map(({ p, canPick, field, bench, blocked }) => {
            const isSelected = selectedPlayer?.name === p.name;
            const fit = field.length ? `Vaga de ${field.join(' ou ')}${bench ? ' ou banco' : ''}` : bench ? 'Só banco' : blocked ? 'Fora do esquema' : 'Sem vaga livre';
            const weekly = p.weeklyBoost ? `${p.weeklyCraque ? `Craque · ${weeklyTitle(WEEKLY_TEAM_OF_THE_WEEK)}` : weeklyTitle(WEEKLY_TEAM_OF_THE_WEEK)}, +${p.weeklyBoost} de OVR` : null;
            return (
              <button
                key={p.name} type="button"
                className={`ng-pr${isSelected ? ' ng-sel' : ''}${p.weeklyBoost ? ' ng-weekly' : ''}`}
                onClick={() => canPick && onClickPlayer(p)}
                onMouseEnter={() => handlePlayerHoverStart(p)} onMouseLeave={() => handlePlayerHoverEnd(p)}
                disabled={!canPick}
                aria-pressed={isSelected}
                aria-label={`${p.name}, OVR ${p.ovr}, ${p.pos.join(' e ')}. ${fit}${weekly ? `. ${weekly}` : ''}`}
                title={weekly || (blocked ? 'Sem posição compatível nesse esquema, nem titular nem banco' : undefined)}
              >
                <span className={`ng-o ${ngOvrClass(p.ovr)}`}>{p.ovr}</span>
                <span style={{ minWidth: 0 }}>
                  <b>{p.name}</b>
                  <span className="ng-pps">
                    {p.pos.map(pos => <span key={pos} className={`ng-pos ${field.includes(pos) ? `ng-p-${ngSector(pos)}` : 'ng-off'}`}>{pos}</span>)}
                    {blocked && <span className="ng-pos ng-lock">FORA DO ESQUEMA</span>}
                  </span>
                </span>
                <span className={`ng-fit${!field.length && bench ? ' ng-bench' : ''}${!canPick ? ' ng-none' : ''}`}>{fit}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="ng-dwrap">
      {topBar}
      <div className="ng-lay">
        {teamCard}
        {pitchCard}
        {side}
      </div>
    </div>
  );
}


// Mercado de transferências entre temporadas: libera até 2 jogadores do
// elenco pra sortear substitutos (reaproveita o dado do draft original,
// só que preenchendo apenas as vagas liberadas — sem orçamento).
// Aviso da janela do meio do ano (Lendário/Modo Livre) em cima da tela de
// jogo, entre as rodadas 19 e 24. "Agora não" fecha a janela da temporada.
function MidWindowBanner({ roundsLeft, myTeamColor, onOpen, onSkip }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  return (
    <div role="region" aria-label="Janela do meio do ano" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', padding: '14px 16px', marginBottom: 14, borderRadius: 16, border: '1px solid var(--gold-ink)', background: 'var(--gold-tint)' }}>
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.6 }}>Janela do meio do ano</div>
        <div style={{ fontSize: 14, lineHeight: 1.45, marginTop: 2 }}>
          Fim do 1º turno: troque até 2 jogadores do elenco. Fecha {roundsLeft <= 1 ? 'depois desta rodada' : `em ${roundsLeft} rodadas`}.
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
        <button onClick={onSkip} className="ui-btn ui-btn-ghost" style={{ padding: '9px 14px', borderRadius: 999, border: '1px solid var(--line-strong)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Agora não</button>
        <button onClick={onOpen} style={{ padding: '9px 16px', borderRadius: 999, border: 'none', background: mc, color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Abrir a janela</button>
      </div>
    </div>
  );
}

function TransferMarket({ pitch, pitchSlots, myTeamColor, onConfirm, midSeason = false }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [releasedKeys, setReleasedKeys] = useState([]);
  const starterSlots = pitchSlots.filter(s => !s.isBench).sort((a, b) => posOrderIndex(a.realPos) - posOrderIndex(b.realPos));
  const benchSlots = pitchSlots.filter(s => s.isBench);

  const toggle = (key) => {
    setReleasedKeys(prev => {
      if (prev.includes(key)) return prev.filter(k => k !== key);
      if (prev.length >= 2) return prev;
      return [...prev, key];
    });
  };

  const renderRow = (slot) => {
    const p = pitch[slot.key];
    if (!p) return null;
    const isReleased = releasedKeys.includes(slot.key);
    return (
      <button
        key={slot.key}
        onClick={() => toggle(slot.key)}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
          padding: '9px 12px', borderRadius: 9, marginBottom: 4,
          border: `1px solid ${isReleased ? 'rgba(178,59,59,0.6)' : 'var(--line)'}`,
          background: isReleased ? 'rgba(178,59,59,0.12)' : 'var(--surface)',
          color: 'var(--ink)', cursor: 'pointer',
        }}
      >
        <span style={{ width: 34, fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--font-mono)' }}>{slot.realPos === 'bench' ? (p.pos?.[0] || '-') : slot.realPos}</span>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, textDecoration: isReleased ? 'line-through' : 'none', opacity: isReleased ? 0.6 : 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: ovrColor(p.ovr), flexShrink: 0 }}>{p.ovr}</span>
        {isReleased && <span style={{ color: 'var(--danger)', fontSize: 11, fontWeight: 700, flexShrink: 0 }}>LIBERADO</span>}
      </button>
    );
  };

  return (
    <div style={styles.card} className="card-mob">
      <div style={styles.eyebrow}>{midSeason ? 'Janela do meio do ano' : 'Mercado de Transferências'}</div>
      <h2 style={styles.h2}>Libere até 2 jogadores pra sortear substitutos</h2>
      <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16, lineHeight: 1.5 }}>
        Toque em quem você quer dispensar (até 2, titular ou banco). Pra cada um, você volta a rolar o dado igual no draft original até achar alguém pra vaga. Sem orçamento — é troca direta.
        {midSeason && ' Depois o campeonato continua de onde parou, com a tabela como está. A janela abre uma vez por temporada.'}
      </p>

      <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Titulares</div>
      {starterSlots.map(renderRow)}
      <div style={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, margin: '14px 0 6px' }}>Banco</div>
      {benchSlots.map(renderRow)}

      <button
        style={{ ...styles.btnPrimary, marginTop: 20, width: '100%', background: mc, color: '#fff' }}
        onClick={() => onConfirm(releasedKeys)}
      >
        {releasedKeys.length === 0
          ? (midSeason ? 'Manter elenco e voltar ao campeonato →' : 'Manter elenco e seguir →')
          : `Liberar ${releasedKeys.length} e sortear substituto${releasedKeys.length > 1 ? 's' : ''} →`}
      </button>
    </div>
  );
}

// ============================================================
// COMPONENTE: Resumo da partida (placar + notas) — abre sozinho assim que
// o jogo do usuário termina, em vez de ficar escondido atrás de um link lá
// embaixo depois de toda a tabela/estatísticas da liga.
// ============================================================
// Fim de jogo — visual único (components/football/MatchSummary), usado pelo
// Brasileirão clássico, Brasileirão Atual e Simulador 2026. As partes extras
// (situação depois do jogo, impacto na tabela, próximo jogo) chegam por prop.
export function MatchSummaryModal({
  ratings, match, score, homeTeam, awayTeam, myTeamId, myTeamColor, onDismiss,
  events = [], eyebrow = 'Fim de jogo', eyebrowRight, homeSub, awaySub, homeName, awayName, impact = null,
  secondary = null, nextText, primaryLabel = 'Continuar', primaryIcon, onClose,
}) {
  if (!ratings?.length || !match) return null;
  const mc = teamInk(myTeamColor || '#C29A45');
  const side = (t, id, sub, nameOverride) => {
    const mine = id === myTeamId;
    return {
      id,
      name: nameOverride || (mine ? (t?.label || 'Meu Time') : parseTeamLabel(t?.label || '?').baseName),
      sub,
      crest: <ClubCrest team={t} color={mine ? mc : undefined} size={60} frame frameClass="fb-crest-ring" scale={0.72} />,
      miniCrest: <ClubCrest team={t} color={mine ? mc : undefined} size={18} />,
    };
  };
  return (
    <MatchSummary
      eyebrow={eyebrow}
      eyebrowRight={eyebrowRight}
      home={side(homeTeam, match.homeId, homeSub, homeName)}
      away={side(awayTeam, match.awayId, awaySub, awayName)}
      score={{ home: score?.homeGoals ?? 0, away: score?.awayGoals ?? 0 }}
      events={events}
      ratings={ratings}
      impact={impact}
      secondary={secondary}
      nextText={nextText}
      primary={{ label: primaryLabel, onClick: onDismiss, icon: primaryIcon }}
      onClose={onClose}
    />
  );
}

// Impacto na tabela para o fim de jogo do modo clássico: o meu time (antes →
// depois da rodada) e os times que trocaram de posição com ele.
function classicImpact(before, after, myTeamId, labelOf) {
  if (!before?.length || !after?.length) return null;
  const pb = positionsOf(before), pa = positionsOf(after);
  const myB = pb.get(myTeamId), myA = pa.get(myTeamId);
  if (!myB || !myA) return null;
  const rows = [{ id: myTeamId, b: myB, a: myA }];
  after.forEach(r => {
    if (r.id === myTeamId) return;
    const b = pb.get(r.id), a = pa.get(r.id);
    if ((b < myB && a > myA) || (b > myB && a < myA)) rows.push({ id: r.id, b, a });
  });
  return rows.slice(0, 5).map(r => ({
    key: r.id, name: labelOf(r.id),
    text: r.b === r.a ? `segue ${r.a}º` : `${r.b}º → ${r.a}º`,
    tone: r.a < r.b ? 'up' : r.a > r.b ? 'down' : null,
  }));
}

// ============================================================
// COMPONENTE: Modal de Pênaltis Interativo
// ============================================================
// `auto`: modo automático — a disputa se resolve sozinha (escolhe o cobrador e
// fecha no fim), senão o modo automático parava de vez na primeira decisão por
// pênaltis esperando um clique que nunca vinha.
function PenaltyModal({ penaltyPhase, onDismiss, myTeamColor, auto = false }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [inner, setInner] = React.useState(() => ({
    kickNum: 0,     // 0,1,...: even=home, odd=away
    // A cobrança 0 é sempre do time da casa — se eu sou o visitante, quem
    // bate primeiro é o adversário (antes isso vinha fixo em 'pick', me
    // deixando escolher cobrador pra uma cobrança que não era minha).
    phase: penaltyPhase?.myIsHome === false ? 'auto_kick' : 'pick',
    countdown: null,
    takerName: null,
    lastResult: null,
    myGoals: 0,
    opGoals: 0,
    myKickResults: [],
    opKickResults: [],
  }));
  const tiRef = React.useRef(null);

  if (!penaltyPhase) return null;
  const { kicks, winner, myIsHome, myTeamLabel, oppTeamLabel, myGkName, oppGkName, myPlayers } = penaltyPhase;

  const { kickNum, phase, countdown, takerName, lastResult, myGoals, opGoals, myKickResults, opKickResults } = inner;

  // Is this kick (by kickNum) my team's kick?
  const pairIdx = Math.floor(kickNum / 2);
  const isHomeKick = kickNum % 2 === 0;
  const isMyKick = myIsHome ? isHomeKick : !isHomeKick;

  const currentKickPair = kicks[pairIdx];

  const clearT = () => { if (tiRef.current) clearTimeout(tiRef.current); };

  // `kind` e `side` só servem pro desenho do gol (onde a bola vai parar).
  const getResultText = (scored, isMine) => {
    if (scored) return { text: isMine ? 'GOOOOOL!' : 'GOL', kind: 'goal' };
    const r = Math.random();
    // Quem defende é sempre o goleiro do OUTRO lado de quem está cobrando —
    // se sou eu cobrando, quem pode ter defendido é o goleiro adversário, e
    // vice-versa (antes o goleiro citado era sempre o mesmo, do lado errado).
    if (r < 0.35) return { text: `DEFENDE O ${isMine ? oppGkName : myGkName}!`, kind: 'save' };
    if (r < 0.65) return { text: isMine ? 'ISOLOOOOU!' : 'ISOLOU', kind: 'over' };
    return { text: isMine ? 'ERROOOOU!' : 'ERROU', kind: 'wide' };
  };

  const resolveKick = (taker) => {
    if (!currentKickPair) { advanceKick(null); return; }
    const scored = isHomeKick ? currentKickPair.a : currentKickPair.b;
    const { text: resultText, kind } = getResultText(scored, isMyKick);
    const side = ['l', 'r', 'c'][Math.floor(Math.random() * (kind === 'wide' ? 2 : 3))];
    const newMy = isMyKick ? myGoals + (scored ? 1 : 0) : myGoals;
    const newOp = !isMyKick ? opGoals + (scored ? 1 : 0) : opGoals;
    const newMyK = isMyKick ? [...myKickResults, { scored, name: taker }] : myKickResults;
    const newOpK = !isMyKick ? [...opKickResults, { scored }] : opKickResults;
    hapticPulse(scored ? (isMyKick ? HAPTIC.goal : HAPTIC.concede) : HAPTIC.penaltyMiss);
    setInner(p => ({ ...p, phase: 'result', takerName: taker, lastResult: { scored, scorer: taker, isMyKick, resultText, kind, side }, myGoals: newMy, opGoals: newOp, myKickResults: newMyK, opKickResults: newOpK }));
    clearT();
    tiRef.current = setTimeout(() => advanceKick({ myGoals: newMy, opGoals: newOp, myK: newMyK, opK: newOpK }), 2200);
  };

  const advanceKick = (scores) => {
    clearT();
    const nextKickNum = kickNum + 1;
    const nextPairIdx = Math.floor(nextKickNum / 2);
    if (nextPairIdx >= kicks.length) {
      setInner(p => ({ ...p, phase: 'done' }));
      return;
    }
    const nextIsHome = nextKickNum % 2 === 0;
    const nextIsMyKick = myIsHome ? nextIsHome : !nextIsHome;
    // Disputa já decidida no meio do par: a cobrança seguinte não existe
    // (`b: null` do simulatePenalties) ou, nas 5 regulamentares, quem está
    // atrás não alcança mais nem acertando tudo o que falta.
    const REG = 5;
    const g = { my: scores?.myGoals ?? myGoals, op: scores?.opGoals ?? opGoals, myN: (scores?.myK ?? myKickResults).length, opN: (scores?.opK ?? opKickResults).length };
    const decided = g.myN <= REG && g.opN <= REG && !kicks[pairIdx]?.suddenDeath
      && (g.my + (REG - g.myN) < g.op || g.op + (REG - g.opN) < g.my);
    if (decided || (!nextIsHome && kicks[nextPairIdx]?.b == null) || (nextIsHome && kicks[nextPairIdx]?.a == null)) {
      setInner(p => ({
        ...p, phase: 'done',
        myGoals: g.my, opGoals: g.op,
        myKickResults: scores?.myK ?? p.myKickResults,
        opKickResults: scores?.opK ?? p.opKickResults,
      }));
      return;
    }
    setInner(p => ({
      ...p,
      kickNum: nextKickNum,
      phase: nextIsMyKick ? 'pick' : 'auto_kick',
      countdown: null, takerName: null, lastResult: null,
      myGoals: scores?.myGoals ?? p.myGoals,
      opGoals: scores?.opGoals ?? p.opGoals,
      myKickResults: scores?.myK ?? p.myKickResults,
      opKickResults: scores?.opK ?? p.opKickResults,
    }));
  };

  // Auto-kick for opponent
  React.useEffect(() => {
    if (inner.phase !== 'auto_kick') return;
    clearT();
    tiRef.current = setTimeout(() => startCountdown('auto'), 500);
    return clearT;
  }, [inner.phase, kickNum]);

  React.useEffect(() => () => clearT(), []);

  const startCountdown = (taker) => {
    setInner(p => ({ ...p, phase: 'countdown', countdown: 3, takerName: taker }));
  };

  React.useEffect(() => {
    if (inner.phase !== 'countdown' || inner.countdown === null) return;
    if (inner.countdown === 0) {
      resolveKick(inner.takerName);
      return;
    }
    clearT();
    tiRef.current = setTimeout(() => setInner(p => ({ ...p, countdown: (p.countdown || 1) - 1 })), 1000);
    return clearT;
  }, [inner.phase, inner.countdown]);

  // Quem ainda pode cobrar: quem já bateu só volta pra fila depois que todo
  // mundo cobrou uma vez, como na disputa de verdade.
  const availableKickers = () => {
    const usedNames = new Set(myKickResults.map(r => r.name));
    return (usedNames.size >= (myPlayers || []).length
      ? (myPlayers || [])
      : (myPlayers || []).filter(p => !usedNames.has(p.name))
    ).slice().sort((a, b) => posOrderIndex(a.pos?.[0]) - posOrderIndex(b.pos?.[0]));
  };

  // No modo automático ninguém escolhe o cobrador — a disputa se resolve
  // sozinha (o melhor batedor disponível vai à marca). Sem isso, o modo
  // automático parava de vez na primeira decisão por pênaltis, esperando um
  // clique que nunca vinha.
  React.useEffect(() => {
    if (!auto || inner.phase !== 'pick') return;
    const list = availableKickers();
    if (list.length === 0) return;
    const best = list.reduce((a, b) => ((b.ovr || 0) > (a.ovr || 0) ? b : a), list[0]);
    const t = setTimeout(() => startCountdown(best.name), 700);
    return () => clearTimeout(t);
  }, [auto, inner.phase, kickNum]);

  // ...e ninguém fecha o resultado da disputa no fim, pelo mesmo motivo.
  React.useEffect(() => {
    if (!auto || inner.phase !== 'done') return;
    const t = setTimeout(() => onDismiss?.(), 2200);
    return () => clearTimeout(t);
  }, [auto, inner.phase, onDismiss]);

  const availablePlayers = phase === 'pick' ? availableKickers() : [];
  const bestKickerName = availablePlayers.length
    ? availablePlayers.reduce((a, b) => ((b.ovr || 0) > (a.ovr || 0) ? b : a), availablePlayers[0]).name
    : null;

  const isSuddenDeath = kicks[pairIdx]?.suddenDeath;
  const regulationKicks = kicks.filter(k => !k.suddenDeath).length || 5;
  const kickLive = phase !== 'done' && phase !== 'result';

  // Bolinhas: 5 slots fixos (ou mais, na morte súbita). O próximo slot do
  // time que vai bater fica destacado em dourado.
  const renderKickDots = (results, isActive, right = false) => {
    const total = Math.max(Math.max(5, regulationKicks), results.length + (isActive && kickLive ? 1 : 0));
    return (
      <div className={`pk-dots${right ? ' is-right' : ''}`}>
        {Array.from({ length: total }, (_, i) => {
          const r = results[i];
          const cls = r ? (r.scored ? 'is-goal' : 'is-miss') : (isActive && kickLive && i === results.length ? 'is-next' : '');
          return (
            <span key={i} className={`pk-dot ${cls}`} aria-label={r ? (r.scored ? 'convertido' : 'perdido') : 'a cobrar'}>
              {r ? (r.scored ? '✓' : '✕') : ''}
            </span>
          );
        })}
      </div>
    );
  };

  // Desenho do gol: bola na marca durante a escolha/contagem; no resultado ela
  // vai pro canto (gol), pra luva do goleiro (defesa), por cima ou pra fora.
  const renderGoal = () => {
    const res = phase === 'result' ? lastResult : null;
    const side = res?.side || 'c';
    const dir = side === 'l' ? -1 : side === 'r' ? 1 : 0;
    let ball = [0, 0];
    let keeper = 'translate(0px, 0px) rotate(0deg)';
    if (res) {
      if (res.kind === 'goal') {
        ball = [dir * 78, -74];
        const kDir = dir === 0 ? 1 : -dir; // goleiro vai pro lado errado
        keeper = `translate(${kDir * 48}px, -6px) rotate(${kDir * 70}deg)`;
      } else if (res.kind === 'save') {
        ball = [dir * 52, -58];
        keeper = dir === 0 ? 'translate(0px, -10px) rotate(0deg)' : `translate(${dir * 46}px, -6px) rotate(${dir * 70}deg)`;
      } else if (res.kind === 'over') {
        ball = [dir * 40, -116];
        keeper = 'translate(0px, -8px) rotate(0deg)';
      } else {
        ball = [(dir || 1) * 134, -64];
        keeper = `translate(${-(dir || 1) * 30}px, -4px) rotate(${-(dir || 1) * 40}deg)`;
      }
    }
    const netLines = [];
    for (let x = 52; x < 250; x += 14) netLines.push(<line key={`v${x}`} x1={x} y1={22} x2={x} y2={100} />);
    for (let y = 34; y < 100; y += 12) netLines.push(<line key={`h${y}`} x1={42} y1={y} x2={258} y2={y} />);
    return (
      <svg className="pk-goal" viewBox="0 0 300 132" aria-hidden="true">
        <line x1={0} y1={100} x2={300} y2={100} stroke="rgba(251,249,244,0.25)" strokeWidth={1.5} />
        <g stroke="rgba(251,249,244,0.16)" strokeWidth={1}>{netLines}</g>
        <path d="M40 100 V20 H260 V100" fill="none" stroke="#FBF9F4" strokeWidth={5} strokeLinejoin="round" />
        <g className="pk-keeper" style={{ transform: keeper, transformBox: 'fill-box', transformOrigin: '50% 100%' }}>
          <rect x={141} y={66} width={18} height={30} rx={6} fill="var(--gold)" />
          <circle cx={150} cy={58} r={7} fill="#E8C9A0" />
          <rect x={128} y={68} width={13} height={6} rx={3} fill="var(--gold)" />
          <rect x={159} y={68} width={13} height={6} rx={3} fill="var(--gold)" />
        </g>
        <circle cx={150} cy={122} r={2.5} fill="rgba(251,249,244,0.55)" />
        <g className="pk-ball" style={{ transform: `translate(${ball[0]}px, ${ball[1]}px)` }}>
          <circle cx={150} cy={116} r={7} fill="#fff" stroke="#0F1F17" strokeWidth={1.2} />
          <path d="M150 112.5 l3 2.2 -1.1 3.5 h-3.8 l-1.1 -3.5 z" fill="#0F1F17" />
        </g>
      </svg>
    );
  };

  const leftActive = kickLive && isMyKick;
  const rightActive = kickLive && !isMyKick;
  const roundLabel = isSuddenDeath ? 'Morte súbita' : `Cobrança ${Math.min(pairIdx + 1, regulationKicks)} de ${regulationKicks}`;

  return (
    <Layer>
    <div className="pk-screen" role="dialog" aria-modal="true" aria-label="Disputa de pênaltis">
      <div className="pk-wrap">
        {/* Placar */}
        <div className="pk-board on-dark">
          <div className="pk-board-top">
            <span className="pk-title">Disputa de Pênaltis</span>
            {isSuddenDeath && phase !== 'done' && <span className="pk-sd-tag">MORTE SÚBITA</span>}
          </div>
          <div className="pk-names">
            <div className={`pk-team-name${leftActive ? ' is-active' : ''}`} title={myTeamLabel}><span className="pk-you">VOCÊ</span>{myTeamLabel}</div>
            <div className={`pk-team-name is-right${rightActive ? ' is-active' : ''}`} title={oppTeamLabel}>{oppTeamLabel}</div>
          </div>
          <div className="pk-score">
            {renderKickDots(myKickResults, leftActive)}
            <div className="pk-nums" aria-label={`Placar ${myGoals} a ${opGoals}`}>
              <span>{myGoals}</span><span className="pk-sep">–</span><span>{opGoals}</span>
            </div>
            {renderKickDots(opKickResults, rightActive, true)}
          </div>
          {phase !== 'done' && renderGoal()}
        </div>

        {/* Painel de ação */}
        <div className="pk-panel" aria-live="polite">
          {phase === 'pick' && (auto ? (
            <div className="pk-center pk-waiting">
              <div className="pk-who">{myTeamLabel}</div>
              <div>Escolhendo o cobrador...</div>
            </div>
          ) : (
            <>
              <div className="pk-status">
                <span className="pk-status-label">Escolha o cobrador</span>
                <span className="pk-status-round">{roundLabel}</span>
              </div>
              <div className="pk-kickers">
                {availablePlayers.map((p, i) => (
                  <button
                    key={`${p.name}-${i}`}
                    type="button"
                    className={`pk-kicker${p.name === bestKickerName ? ' is-best' : ''}`}
                    onClick={() => startCountdown(p.name)}
                  >
                    <span className="pk-kicker-info">
                      <span className="pk-kicker-name" style={{ display: 'block' }}>{p.name}</span>
                      <span className="pk-kicker-pos" style={{ display: 'block' }}>{(p.pos || []).join(' / ')}</span>
                    </span>
                    {p.ovr != null && <span className="pk-kicker-ovr">{p.ovr}</span>}
                  </button>
                ))}
              </div>
            </>
          ))}

          {phase === 'auto_kick' && (
            <div className="pk-center pk-waiting">
              <div className="pk-who">{oppTeamLabel}</div>
              <div>Preparando cobrança...</div>
            </div>
          )}

          {phase === 'countdown' && (
            <div className="pk-center">
              <div className="pk-taker">
                {takerName && takerName !== 'auto' ? takerName : oppTeamLabel}
              </div>
              <div key={countdown} className={`pk-count is-${countdown}`}>{countdown}</div>
            </div>
          )}

          {phase === 'result' && lastResult && (
            <div className="pk-center">
              <div className={`pk-result ${lastResult.scored === lastResult.isMyKick ? 'is-good' : 'is-bad'}`}>
                {lastResult.resultText}
              </div>
              <div className="pk-result-sub">
                {lastResult.scorer && lastResult.scorer !== 'auto' ? lastResult.scorer : oppTeamLabel}
              </div>
            </div>
          )}

          {phase === 'done' && (
            <div className="pk-center">
              <span className={`pk-final-badge ${winner === '__myteam__' ? 'is-win' : 'is-loss'}`}>
                {winner === '__myteam__' ? 'Classificado' : 'Eliminado'}
              </span>
              <div className="pk-final-title">
                {winner === '__myteam__' ? 'Classificado nos pênaltis!' : 'Eliminado nos pênaltis'}
              </div>
              <div className="pk-final-line">{myTeamLabel} {myGoals} × {opGoals} {oppTeamLabel}</div>
              <button type="button" className="pk-btn" onClick={onDismiss}>Continuar →</button>
            </div>
          )}

          {(phase === 'auto_kick' || phase === 'countdown' || phase === 'result') && (
            <div className="pk-status-round pk-center" style={{ marginTop: 12 }}>
              {roundLabel} · {isMyKick ? myTeamLabel : oppTeamLabel}
            </div>
          )}
        </div>
      </div>
    </div>
    </Layer>
  );
}

// ============================================================
// TELA DE JOGO: liga com cronômetro e tabela
// ============================================================
// Toast de conquista desbloqueada — some sozinho depois de alguns segundos.
function AchievementToast({ achievements, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [achievements, onClose]);
  return (
    <div style={{ position: 'fixed', top: 70, left: '50%', transform: 'translateX(-50%)', zIndex: 'var(--z-toast)', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {achievements.map(id => {
        const a = ACHIEVEMENT_CATALOG[id];
        if (!a) return null;
        return (
          <div key={id} onClick={onClose} style={{
            background: 'var(--surface)', border: '1px solid var(--gold)', borderRadius: 12,
            padding: '10px 18px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
            boxShadow: 'var(--shadow)', minWidth: 240,
          }}>
            <MedalBadge tone="gold" icon={iconForAchievement(id)} size={34} />
            <div>
              <div style={{ fontSize: 10, opacity: 0.6, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--gold-ink)' }}>Conquista desbloqueada</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>{a.label}</div>
              <div style={{ fontSize: 11, color: 'var(--muted)' }}>{a.desc}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const LEADERBOARD_PAGE_SIZE = 30;

// Ranking global — busca no backend ao abrir, público (não exige login pra
// ver). Paginado com "carregar mais" (dá pra ver todo mundo, não só um top
// fixo), filtrável por UF e por escudo do time, e com um botão "Ver minha
// classificação" que pula direto pra posição do jogador (com uma animação de
// contagem rápida até o número real, tipo velocímetro) e destaca a linha dele.
// Explicação da pontuação, dentro do próprio ranking — é onde a pergunta
// nasce ("por que fulano está na minha frente?"). Fechada por padrão pra não
// empurrar a tabela pra baixo de quem só quer ver as posições.
// Os números aqui espelham o cálculo do servidor em routes/me.ts
// (POST /me/season-result): mexeu lá, mexe aqui.
function PontosDoRanking() {
  const [aberto, setAberto] = useState(false);
  const linha = (oQue, quanto) => (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 0' }}>
      <span style={{ flex: 1, minWidth: 0 }}>{oQue}</span>
      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--gold-ink)', whiteSpace: 'nowrap' }}>{quanto}</span>
    </div>
  );
  return (
    <div style={{ marginBottom: 12 }}>
      <button
        onClick={() => setAberto(a => !a)}
        className="tap-target-sm"
        style={{ background: 'none', border: 'none', minHeight: 34, color: 'var(--gold-ink)', fontFamily: 'var(--font-mono)', fontSize: 11.5, cursor: 'pointer', padding: '4px 0' }}
      >
        {aberto ? 'v' : '>'} Como funcionam os pontos
      </button>
      {aberto && (
        <div style={{ fontSize: 12, lineHeight: 1.55, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', marginTop: 4 }}>
          <div style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 6 }}>1 · Campanha</div>
          {linha('Campeão do Brasileirão', '50 pts')}
          {linha('Campeão da Copa do Brasil', '40 pts')}
          {linha('Brasileirão, do 2º ao 15º lugar', '19 a 6 pts')}
          {linha('Do 16º pra baixo, ou Copa sem título', '5 pts')}

          <div style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--muted)', margin: '10px 0 6px' }}>2 · Dificuldade (multiplica a campanha)</div>
          {Object.entries(DIFFICULTY_LEVELS).map(([k, lv]) => linha(lv.label, DIFFICULTY_UI[k].mult))}

          <div style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--muted)', margin: '10px 0 6px' }}>3 · Gols (valem igual em toda dificuldade)</div>
          {linha('Cada gol que seu time marcou', '+1 pt')}
          {linha('Cada gol que seu time sofreu', '−1 pt')}

          <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--line)', opacity: 0.8 }}>
            Exemplo: campeão do Brasileirão no <b>Difícil</b>, com 60 gols marcados e 47 sofridos:{' '}
            <b style={{ color: 'var(--gold-ink)' }}>50 × 1,75 + 60 − 47 = 101 pts</b>. O mesmo título no Fácil daria 38.
          </div>
          <div style={{ marginTop: 8, opacity: 0.8 }}>
            Numa temporada de 38 rodadas os gols pesam mais que a colocação — quem ataca sobe,
            quem leva goleada desce. Uma campanha ruim pode render <b>saldo negativo</b> e
            derrubar seus pontos. Os totais somam de uma temporada pra outra.
          </div>
          <div style={{ marginTop: 8, opacity: 0.8 }}>
            É por isso que o Lendário compensa: lá a IA joga muito acima do papel, o título é raro
            e vale o triplo. No Fácil o título sai fácil e vale metade.
          </div>
          <div style={{ marginTop: 8, opacity: 0.8 }}>
            Empatou? Fica na frente quem tem mais títulos do Brasileirão; depois, mais títulos de Copa.
          </div>

          {/* Regras dos outros modos — batem com server/routes/me.ts
              (daily-challenge-result, atual-mission-result, multiplayer-result
              e mode-result). Mexeu lá, mexe aqui. */}
          <div style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--muted)', margin: '12px 0 6px', paddingTop: 10, borderTop: '1px solid var(--line)' }}>4 · Outros modos</div>
          {linha('Supercopa do dia (vitória)', '+50 pts')}
          {linha('Supercopa de domingo, contra o chefão', '+100 pts')}
          {linha('Desafio do dia do Brasileirão 2027 (cumprido)', '+500 pts')}
          {linha('X1 com amigo: vitória · derrota (até 10/dia)', '+30 · +5')}
          {linha('Desafio por link: vitória · empate · derrota (até 5/dia)', '+20 · +8 · +3')}
          {linha('Simulador 2027: temporada inteira simulada (1/dia)', '+25 pts')}

          <div style={{ fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--muted)', margin: '10px 0 6px' }}>5 · Modo Carreira (cada temporada, até 5/dia)</div>
          {linha('Campeão da Série A', '60 pts')}
          {linha('Série A, do 2º ao 20º lugar', '19 a 5 pts')}
          {linha('Campeão da Série B · vice', '30 · 25 pts')}
          {linha('Subiu pra Série A', '20 pts')}
          {linha('Resto da Série B', '3 a 9 pts')}
          {linha('Copa do Brasil: campeão · vice · semifinal', '+40 · +15 · +5')}
          {linha('Saldo de gols na Série A (limite ±60)', '±1 por gol')}
          {linha('Saldo de gols na Série B (limite ±30)', '±1 a cada 2 gols')}
          <div style={{ marginTop: 6, opacity: 0.8 }}>
            Demitido no fim da temporada: a campanha não vale nada, só Copa e saldo.
          </div>
          <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--muted)' }}>
            Só entra no ranking quem termina a temporada <b>logado</b>. Como convidado nada é registrado.
          </div>
        </div>
      )}
    </div>
  );
}

const RANKING_PERIODS = [
  { id: 'geral', label: 'Geral' },
  { id: 'monthly', label: 'Mensal' },
  { id: 'weekly', label: 'Semanal' },
  { id: 'daily', label: 'Diário' },
  { id: 'online', label: 'Online' },
];

// "Meu Clube" → Online: placar do X1 e as 10 últimas partidas online.
const MP_MODE_LABEL = { duelo: 'X1', serieab: 'Brasileirão', brasileirao: 'Brasileirão', copa: 'Copa do Brasil', atual2026: 'Brasileirão Atual' };
function OnlineHistorySection({ user }) {
  const [history, setHistory] = useState(null);
  useEffect(() => {
    let alive = true;
    api.fetchMultiplayerHistory().then(({ history: h }) => { if (alive) setHistory(h || []); }).catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [user?.mp_games]);
  const w = user?.mp_duel_wins || 0, d = user?.mp_duel_draws || 0, l = user?.mp_duel_losses || 0;
  const line = (h) => {
    if (h.gameMode === 'duelo') return `${h.outcome === 'win' ? 'Vitória' : h.outcome === 'draw' ? 'Empate' : 'Derrota'}${h.opponent ? ` contra ${h.opponent}` : ''}${h.score ? ` · ${h.score}` : ''}`;
    if (h.outcome === 'title') return 'Campeão';
    return h.position ? `${h.position}º lugar` : 'Participou';
  };
  return (
    <>
      <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 }}>Online</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <Stat label="Partidas online" value={user?.mp_games || 0} />
        {(w + d + l) > 0 && <Stat label="Duelos X1" value={`${w}V ${d}E ${l}D`} />}
      </div>
      {history && history.length > 0 && (
        <div style={{ marginBottom: 22 }}>
          {history.map((h, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '6px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><b>{MP_MODE_LABEL[h.gameMode] || h.gameMode}</b> · {line(h)}</span>
              <span style={{ color: 'var(--muted)', fontFamily: 'var(--font-mono)', fontSize: 11.5, flexShrink: 0 }}>{(() => { try { return new Date(h.at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); } catch { return ''; } })()}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Aba "Online" do ranking (Fase 9): X1 = vitórias em duelos 1x1 (partida
// rápida ou sala); Títulos = campeonatos ganhos em salas online.
function OnlineRanking({ myUsername, mc }) {
  const [mode, setMode] = useState('duelo');
  const [state, setState] = useState({ loading: true, rows: [], error: false });
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true }));
    api.fetchOnlineLeaderboard(mode)
      .then(({ rows }) => { if (alive) setState({ loading: false, rows: rows || [], error: false }); })
      .catch(() => { if (alive) setState({ loading: false, rows: [], error: true }); });
    return () => { alive = false; };
  }, [mode]);
  return (
    <div>
      <div role="radiogroup" aria-label="Ranking online" style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {[{ id: 'duelo', label: 'X1 · vitórias' }, { id: 'titulos', label: 'Títulos online' }].map(m => (
          <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} onClick={() => setMode(m.id)}
            style={{ flex: 1, padding: '7px 10px', borderRadius: 999, cursor: 'pointer', fontWeight: 600, fontSize: 12.5, border: `1.5px solid ${mode === m.id ? mc : 'var(--line-strong)'}`, background: mode === m.id ? hexToRgba(mc, 0.12) : 'var(--surface)', color: mode === m.id ? mc : 'var(--ink)' }}>
            {m.label}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 10 }}>
        {mode === 'duelo' ? 'Duelos 1x1 com conta, na partida rápida ou em sala. Empate em vitórias: menos derrotas na frente.' : 'Brasileirão, Copa e Atual ganhos em salas online.'}
      </div>
      {state.loading ? <div style={{ padding: 20, textAlign: 'center', color: 'var(--muted)' }}>Carregando…</div>
        : state.error ? <div style={{ padding: 20, textAlign: 'center', color: 'var(--danger)', fontSize: 13 }}>Não foi possível carregar o ranking online agora.</div>
          : state.rows.length === 0 ? <div style={{ padding: 20, textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>Ninguém pontuou aqui ainda. Que tal ser o primeiro? Partida rápida em Jogar com Amigos.</div>
            : state.rows.map(r => (
              <div key={r.username} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 8px', borderBottom: '1px solid var(--line)', borderRadius: 8, background: r.username === myUsername ? hexToRgba(mc, 0.1) : 'transparent' }}>
                <span style={{ width: 26, textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700, color: r.position <= 3 ? 'var(--gold-ink)' : 'var(--muted)' }}>{r.position}</span>
                {r.teamLogo ? <img src={r.teamLogo} alt="" style={{ width: 24, height: 24, objectFit: 'contain' }} /> : <span style={{ width: 24 }} />}
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><b>{r.teamName || r.username}</b></span>
                {mode === 'duelo'
                  ? <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}><b>{r.wins}V</b> {r.draws}E {r.losses}D</span>
                  : <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}><b>{r.titles}</b> título{r.titles === 1 ? '' : 's'}</span>}
              </div>
            ))}
    </div>
  );
}

// Ranking global — página própria (URL /ranking, não modal), pública (não
// exige login pra ver). 4 abas de período: geral (ranking_points vitalício)
// ou diário/semanal/mensal (soma de ranking_events dentro da janela — só
// aparece quem pontuou alguma coisa nela). Paginado com "carregar mais" (dá
// pra ver todo mundo, não só um top fixo), filtrável por UF e por escudo do
// time, e com um botão "Ver minha classificação" que pula direto pra posição
// do jogador (com uma animação de contagem rápida até o número real, tipo
// velocímetro) e destaca a linha dele.
function RankingPage({ onBack, myUsername, myTeamColor }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [period, setPeriod] = useState('geral');
  const [rows, setRows] = useState(null);
  const [baseOffset, setBaseOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [uf, setUf] = useState('');
  const [logo, setLogo] = useState('');
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [finding, setFinding] = useState(false);
  const [findDisplay, setFindDisplay] = useState(1);
  const [notRanked, setNotRanked] = useState(false);
  const [highlightRank, setHighlightRank] = useState(null);
  const rowRefs = useRef({});

  const load = (reset, offset, overrides = {}) => {
    const effectiveUf = 'uf' in overrides ? overrides.uf : uf;
    const effectiveLogo = 'logo' in overrides ? overrides.logo : logo;
    const effectivePeriod = 'period' in overrides ? overrides.period : period;
    api.fetchLeaderboard({ limit: LEADERBOARD_PAGE_SIZE, offset, uf: effectiveUf, logo: effectiveLogo, period: effectivePeriod })
      .then(({ leaderboard, total: t, hasMore: hm }) => {
        setRows(prev => reset || !prev ? leaderboard : [...prev, ...leaderboard]);
        if (reset) setBaseOffset(offset);
        setTotal(t);
        setHasMore(hm);
        setError('');
      })
      .catch(() => setError('Não foi possível carregar o ranking agora.'))
      .finally(() => setLoadingMore(false));
  };

  useEffect(() => {
    load(true, 0, { uf: '', logo: '', period });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyFilters = (nextUf, nextLogo) => {
    setUf(nextUf);
    setLogo(nextLogo);
    setHighlightRank(null);
    setNotRanked(false);
    setRows(null);
    load(true, 0, { uf: nextUf, logo: nextLogo, period });
  };

  const changePeriod = (nextPeriod) => {
    if (nextPeriod === period) return;
    setPeriod(nextPeriod);
    setUf('');
    setLogo('');
    setHighlightRank(null);
    setNotRanked(false);
    setRows(null);
    if (nextPeriod === 'online') return; // aba própria (OnlineRanking), outra fonte
    load(true, 0, { uf: '', logo: '', period: nextPeriod });
  };

  const loadMore = () => {
    setLoadingMore(true);
    load(false, baseOffset + (rows?.length || 0));
  };

  // "Efeito de velocidade": conta rápido do 1 até a colocação real (com
  // desaceleração no final), depois busca a janela do ranking em volta dela
  // e rola/realça a linha do jogador — sem filtro nenhum ativo, é sobre o
  // recorte inteiro daquele período, não faria sentido misturar com uma
  // fatia filtrada. Num período (não geral), quem não pontuou nada ali
  // simplesmente não tem posição — `rank` vem null, sem número pra animar.
  const findMe = async () => {
    if (finding) return;
    setError('');
    try {
      const { rank } = await api.fetchMyRank({ period });
      if (rank == null) {
        setNotRanked(true);
        return;
      }
      setNotRanked(false);
      setFinding(true);
      setFindDisplay(1);
      const startedAt = performance.now();
      const DURATION = 900;
      const animate = (now) => {
        const t = Math.min(1, (now - startedAt) / DURATION);
        const eased = 1 - Math.pow(1 - t, 3);
        setFindDisplay(Math.max(1, Math.round(1 + (rank - 1) * eased)));
        if (t < 1) {
          requestAnimationFrame(animate);
        } else {
          setFinding(false);
          setUf('');
          setLogo('');
          setHighlightRank(rank);
          setRows(null);
          load(true, Math.max(0, rank - 4), { uf: '', logo: '', period });
        }
      };
      requestAnimationFrame(animate);
    } catch {
      setError('Não foi possível buscar sua classificação agora.');
    }
  };

  useEffect(() => {
    if (highlightRank == null || !rows) return;
    const el = rowRefs.current[highlightRank];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = setTimeout(() => setHighlightRank(null), 2500);
    return () => clearTimeout(t);
  }, [rows, highlightRank]);

  return (
    <Layer onClose={onBack}>
    <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', overflowY: 'auto', padding: '70px 16px 40px' }}>
      <button
        onClick={onBack}
        title="Voltar pro app"
        style={{
          position: 'fixed', top: 14, left: 14, zIndex: 'calc(var(--z-modal) + 1)',
          display: 'flex', alignItems: 'center', gap: 6,
          background: 'var(--surface)', border: `1px solid ${hexToRgba(mc, 0.4)}`,
          borderRadius: 999, padding: '8px 14px', color: mc,
          fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
        }}
      >
        ← Voltar pro app
      </button>
      <div style={{ width: '100%', maxWidth: 640, margin: '0 auto', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, padding: 24 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: mc, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4 }}>Ranking Global</div>
        <GameStatsBar style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }} />

        <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap' }}>
          {RANKING_PERIODS.map(p => (
            <button
              key={p.id}
              onClick={() => changePeriod(p.id)}
              aria-pressed={period === p.id}
              style={{
                flex: '1 1 0%', minWidth: 76, padding: '8px 10px', borderRadius: 10, cursor: 'pointer',
                border: `2px solid ${period === p.id ? mc : 'var(--line-strong)'}`,
                background: period === p.id ? hexToRgba(mc, 0.12) : 'var(--surface)',
                color: period === p.id ? mc : 'var(--ink)', fontWeight: 700, fontSize: 13,
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        {period !== 'geral' && period !== 'online' && (
          <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 14, lineHeight: 1.4 }}>
            {period === 'daily' && 'Pontos de campanha ganhos nas últimas 24h.'}
            {period === 'weekly' && 'Pontos de campanha ganhos nos últimos 7 dias.'}
            {period === 'monthly' && 'Pontos de campanha ganhos nos últimos 30 dias.'}
            {' '}Só entra quem terminou alguma temporada logado nessa janela.
          </div>
        )}

        {period === 'online' ? <OnlineRanking myUsername={myUsername} mc={mc} /> : <>
        <PontosDoRanking />

        {finding ? (
          <div style={{ textAlign: 'center', padding: '34px 0' }}>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 }}>Buscando sua posição...</div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 42, fontWeight: 700, color: mc }}>#{findDisplay}</div>
          </div>
        ) : (
          <>
            {myUsername && (
              <button
                onClick={findMe}
                style={{
                  width: '100%', marginBottom: 12, padding: '9px 0', borderRadius: 8,
                  background: hexToRgba(mc, 0.14), border: `1px solid ${hexToRgba(mc, 0.4)}`,
                  color: mc, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
                }}
              >
                Ver minha classificação
              </button>
            )}
            {notRanked && (
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', textAlign: 'center', marginBottom: 12, padding: '8px 0' }}>
                Você ainda não pontuou nesse período — termine uma temporada logado pra entrar.
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <select
                value={uf}
                onChange={e => applyFilters(e.target.value, logo)}
                style={{ ...styles.teamInput, flex: 1 }}
              >
                <option value="" style={styles.selectOption}>Todos os estados</option>
                {BRAZIL_UFS.map(([code, label]) => (
                  <option key={code} value={code} style={styles.selectOption}>{code} — {label}</option>
                ))}
              </select>
              <select
                value={logo}
                onChange={e => applyFilters(uf, e.target.value)}
                style={{ ...styles.teamInput, flex: 1 }}
              >
                <option value="" style={styles.selectOption}>Todos os escudos</option>
                {Object.entries(CLUB_LOGOS).map(([club, url]) => (
                  <option key={club} value={url} style={styles.selectOption}>{club.replace(/-/g, ' ')}</option>
                ))}
              </select>
            </div>

            {error && <div style={{ fontSize: 13, color: 'var(--muted)' }}>{error}</div>}
            {!error && !rows && <div style={{ fontSize: 13, color: 'var(--muted)' }}>Carregando...</div>}
            {rows && rows.length === 0 && (
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                {uf || logo ? 'Ninguém com esse filtro no ranking ainda.' : 'Ninguém no ranking ainda — jogue uma temporada logado pra entrar!'}
              </div>
            )}
            {rows && rows.length > 0 && (
              <div style={{ fontSize: 10.5, color: 'var(--muted)', marginBottom: 4 }}>{total} {total === 1 ? 'jogador' : 'jogadores'}{uf ? ` em ${uf}` : ''}</div>
            )}
            {rows && rows.map((r, i) => {
              const rank = baseOffset + i + 1;
              const isMe = r.username === myUsername;
              const isHighlighted = rank === highlightRank;
              return (
                <div
                  key={r.username}
                  ref={el => { rowRefs.current[rank] = el; }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '7px 6px',
                    borderRadius: 8,
                    borderBottom: '1px solid var(--line)',
                    fontWeight: isMe ? 700 : 400,
                    color: isMe ? mc : 'var(--ink)',
                    background: isHighlighted ? hexToRgba(mc, 0.18) : 'transparent',
                    transition: 'background 0.4s ease',
                  }}
                >
                  <span style={{ width: 26, textAlign: 'right', color: 'var(--muted)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>{rank}.</span>
                  {r.team_logo
                    ? <img src={r.team_logo} alt="" style={{ width: 22, height: 22, borderRadius: 5, objectFit: 'contain', background: 'var(--surface)', flexShrink: 0 }} onError={e => { e.currentTarget.style.display = 'none'; }} />
                    : <span style={{ width: 22, height: 22, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}><Icon name="ball" size={13} /></span>
                  }
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }}>{r.team_name || r.username}</span>
                  {r.team_uf && !uf && <span style={{ fontSize: 10, color: 'var(--muted)', fontFamily: 'var(--font-mono)' }}>{r.team_uf}</span>}
                  <span style={{ fontSize: 11, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: 2 }}><Icon name="trophy" size={11} />{r.titles_brasileirao + r.titles_copa}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 13 }}>{r.ranking_points} pts</span>
                </div>
              );
            })}
            {hasMore && (
              <button
                onClick={loadMore}
                disabled={loadingMore}
                style={{
                  width: '100%', marginTop: 12, padding: '9px 0', borderRadius: 8,
                  background: hexToRgba(mc, 0.1), border: `1px solid ${hexToRgba(mc, 0.3)}`,
                  color: mc, fontSize: 12.5, fontWeight: 600, cursor: loadingMore ? 'default' : 'pointer',
                  opacity: loadingMore ? 0.6 : 1,
                }}
              >
                {loadingMore ? 'Carregando...' : 'Carregar mais'}
              </button>
            )}
          </>
        )}
        </>}
      </div>
    </div>
    </Layer>
  );
}

// Changelog resumido, mais recente primeiro — o botão 💡 no header mostra um
// ponto vermelho enquanto `id` do primeiro item aqui for diferente do último
// visto (guardado em localStorage). Atualize essa lista a cada leva de
// novidades relevante pro jogador (não precisa registrar todo commit interno).
const WHATS_NEW = [
  {
    id: '2026-12-modo-streamer',
    date: 'Dezembro de 2026',
    title: 'Modo Streamer: o chat vota pelo celular',
    desc: 'Faz live? Ligue o Modo Streamer no ícone de microfone (no celular, no menu). O link da live fica fixo na tela com QR code, e quem assiste vota pelo celular, só com um apelido, no jogador do draft, na formação e no capitão. Tem overlay transparente pro OBS, suspense no sorteio e opção de esconder seus dados. E o card de resultado agora sai em 1080×1080 e no formato stories. Tudo em brasileiraolendario.com.br/streamers.',
  },
  {
    id: '2026-12-modo-livre-rodizio',
    date: 'Dezembro de 2026',
    title: 'Modo Livre: você escolhe os times do sorteio',
    desc: 'Agora você escolhe de 2 a 16 times de qualquer época, e o sorteio do draft fica só entre eles, em rodízio: nenhum time escolhido sai do sorteio. Com 2 times, ele alterna entre os dois até fechar o elenco. No campeonato, você enfrenta 19 adversários sorteados do acervo inteiro.',
  },
  {
    id: '2026-12-ajuste-tatico',
    date: 'Dezembro de 2026',
    title: 'Ajuste tático na pausa: troque o esquema e improvise',
    desc: 'Na pausa do jogo, a aba Ajuste tático ganhou a troca de esquema: escolha outro e o time se reorganiza na hora. Também dá para arrastar qualquer titular para outra vaga, mesmo fora de posição (um ponta num time que não tinha ponta, por exemplo). Quem está improvisado aparece com uma bolinha vermelha. Nada disso gasta troca.',
  },
  {
    id: '2026-12-desafio-do-dia-2027',
    date: 'Dezembro de 2026',
    title: 'Desafio do dia agora é no Brasileirão 2027',
    desc: 'A missão diária passou pra Série A 2027, já com Novorizontino, Juventude, Vila Nova e Fortaleza e sem Botafogo, Internacional, Remo e Chapecoense. Como a temporada 2027 ainda não começou, as rodadas antes de você assumir são simuladas, e a tabela é a mesma pra todo mundo no dia. Cumpriu, continua valendo +500 no ranking.',
  },
  {
    id: '2026-12-ranking-todos-modos',
    date: 'Dezembro de 2026',
    title: 'Todo modo agora vale ponto no ranking',
    desc: 'X1 com amigo (+30 na vitória, +5 na derrota), Desafio por link (+20, +8 ou +3), Modo Carreira (cada temporada vale pela colocação, Copa do Brasil e saldo de gols) e Simulador 2027 (+25 por temporada inteira simulada) passaram a somar no ranking, com limite por dia. As regras completas estão em Ranking, em "Como funcionam os pontos".',
  },
  {
    id: '2026-12-simulador-2027',
    date: 'Dezembro de 2026',
    title: 'Chegou o Simulador do Brasileirão 2027',
    desc: 'O Simulador 2026 deu lugar ao de 2027. A Série A 2027 já tem quem subiu da Série B (Novorizontino, Juventude, Vila Nova e Fortaleza) e não tem quem caiu (Botafogo, Internacional, Remo e Chapecoense). São as 38 rodadas, 380 jogos, simulados um a um do zero, ao vivo ou só o resultado, com classificação, disputas e artilharia.',
  },
  {
    id: '2026-12-penaltis',
    date: 'Dezembro de 2026',
    title: 'Disputa de pênaltis de cara nova',
    desc: 'A disputa de pênaltis ganhou placar com as cinco cobranças de cada lado, um gol desenhado onde dá pra ver a bola entrar no canto, parar na luva do goleiro ou ir pra fora, e a lista de cobradores em cards com o OVR de cada um, com o melhor batedor destacado.',
  },
  {
    id: '2026-12-selecao-cbf',
    date: 'Dezembro de 2026',
    title: 'Seleção do Brasileirão 2026 da CBF',
    desc: 'A Seleção da 38ª rodada deu lugar à seleção oficial do campeonato, escolhida pela CBF no Prêmio Brasileirão: Weverton; Giay, Gustavo Gómez, Léo Pereira e Luciano Juba; Marlon Freitas, Jorginho, Arrascaeta e Matheus Pereira; Samuel Lino (craque do Brasileirão) e Viveros. Os 11 ganham +5 de OVR (o Samuel Lino, +10) e aparecem com o card dourado no draft, no banco e no campo.',
  },
  {
    id: '2026-12-lendas-2026',
    date: 'Dezembro de 2026',
    title: 'Três times de 2026 viram lenda',
    desc: 'O Flamengo campeão brasileiro de 2026, o Palmeiras campeão da Libertadores e finalista da Copa do Brasil e o Santos do Neymar e seus amigos entraram nos modos lendários, com todos os jogadores acima do elenco atual: +5 de OVR no Flamengo e no Palmeiras e +3 no Santos. Agora são 223 times para sortear no draft, montar no Modo Livre ou escolher pronto. O Simulador 2026 também fechou com a tabela final real.',
  },
  {
    id: '2026-11-g7',
    date: 'Novembro de 2026',
    title: 'Tabela no G-7 e Seleção da 37ª rodada',
    desc: 'O Brasileirão agora é G-7, como na temporada real: do 1º ao 5º vão à fase de grupos da Libertadores, 6º e 7º à pré-Libertadores e do 8º ao 13º à Sul-Americana. Vale para a tabela do Simulador 2026, do Brasileirão Lendário e do Modo Carreira, para a disputa por vaga e para a missão do dia. A Seleção da Rodada foi atualizada com a 37ª rodada, com Neymar de craque.',
  },
  {
    id: '2026-11-ranking-online',
    date: 'Novembro de 2026',
    title: 'Ranking online e histórico de partidas com amigos',
    desc: 'Duelos X1 agora contam: o Ranking ganhou a aba Online, com quem mais vence no X1 e quem mais ganhou títulos em salas online. No Meu Clube aparece o seu placar de duelos (vitórias, empates e derrotas) e as últimas 10 partidas online, com adversário e placar.',
  },
  {
    id: '2026-11-avisos',
    date: 'Novembro de 2026',
    title: 'Avisos no celular: desafios do dia, sequência e partida rápida',
    desc: 'Ative os avisos (no fim da Supercopa ou em Novidades) e a gente te lembra às 10h quando a Supercopa e a missão do dia saírem, às 19h se a sua sequência estiver em risco, e, se você quiser, quando tiver gente esperando na partida rápida (no máximo um aviso a cada 6 horas). Dá pra escolher cada tipo de aviso.',
  },
  {
    id: '2026-11-partida-rapida',
    date: 'Novembro de 2026',
    title: 'Partida rápida: jogue agora com quem estiver online',
    desc: 'Em Jogar com Amigos, escolha o modo da partida rápida: X1 (duelo 1x1, começa assim que aparece um adversário), Brasileirão (até 20) ou Copa do Brasil (até 32). No Brasileirão e na Copa a sala espera 1 minuto por mais gente e começa sozinha; as vagas que sobrarem ficam com a IA. Sem código e sem precisar de amigo.',
  },
  {
    id: '2026-11-boas-vindas-conta',
    date: 'Novembro de 2026',
    title: 'Boas-vindas nova e conta ao fim do primeiro jogo',
    desc: 'Quem entra pela primeira vez agora vê o jogo explicado em 3 passos e pode começar o draft na hora, com um clique. E ao terminar um jogo sem conta, você escolhe o nome, a cor e o escudo do seu clube e cria a conta ali mesmo: o resultado que acabou de jogar já entra no ranking.',
  },
  {
    id: '2026-11-carreira-gestao-completa',
    date: 'Novembro de 2026',
    title: 'Modo Carreira: salários, contratos, lesões, bilheteria e diretoria',
    desc: 'O Modo Carreira ficou bem mais de gestão. Todo dia 1 do mês o clube paga a folha salarial e recebe as cotas de TV e patrocínio; cada jogo em casa rende bilheteria. Os jogadores têm contrato: quem chega ao fim sai de graça, a não ser que você renove no Elenco (com luvas e aumento de salário). As lesões da partida agora contam: o jogador fica fora algumas rodadas, como o suspenso. E a diretoria cobra a meta: se a confiança despencar, você é demitido e recebe convites de outros clubes para continuar a carreira.',
  },
  {
    id: '2026-11-duelo-link-torneio',
    date: 'Novembro de 2026',
    title: 'Duelo 1x1, desafio por link e criador de torneio no Modo Livre',
    desc: 'Jogar com Amigos ganhou o Duelo 1x1: só você e um amigo na sala, jogo de ida e de volta, decide o placar agregado (empate vai para os pênaltis). E o desafio por link: monte seu time, mande o link, e seu amigo monta o dele e joga contra o seu quando puder, sem precisar estar online junto. No fim dá para desafiar de volta. O Modo Livre virou um criador de torneio: dê um nome, escolha o formato (pontos corridos de ida e volta, turno único ou mata-mata) e o tamanho (8, 12, 16, 20 ou 32 times), e os times escolhidos formam o torneio de verdade.',
  },
  {
    id: '2026-11-desafio-do-dia-atual',
    date: 'Novembro de 2026',
    title: 'Desafio do dia no Brasileirão Atual, janela do meio do ano e dinastia no Lendário',
    desc: 'Todo dia uma missão nova, igual para todo mundo: assuma um clube real numa rodada do Brasileirão 2026, com a tabela e a forma de verdade daquele momento, e cumpra o objetivo até o fim (tirar do Z4, levar ao G4 ou ser campeão). Missão cumprida vale +500 pontos no ranking. Uma tentativa por dia. No Brasileirão Lendário, o fim do 1º turno abre a janela do meio do ano (troque até 2 jogadores e siga o campeonato), e a partir da 2ª temporada com o mesmo elenco a tela final mostra sua dinastia: temporadas, títulos e sequência. O Modo Livre também voltou a começar o campeonato logo depois de escolher os 16 times.',
  },
  {
    id: '2026-11-recordes-supercopa-artilharia',
    date: 'Novembro de 2026',
    title: 'Sequência e chefão na Supercopa, recorde na Copa e artilharia no Simulador',
    desc: 'Supercopa do dia: agora conta quantos dias seguidos você jogou, tem ranking de hoje com quem enfrentou o mesmo time e, todo domingo, um chefão (um dos times mais fortes da história, mais forte ainda) que vale +100 pontos. Copa do Brasil Lendária: o fim da Copa mostra seu recorde pessoal (até onde você já chegou e com qual time) e as últimas campanhas. Simulador 2026: artilharia com os gols reais até 23/11 somados aos dos jogos simulados, e cada artilheiro marca no ritmo que tem na vida real. Também corrigimos o aviso de "partida salva" que aparecia sem motivo depois de um jogo já terminado.',
  },
  {
    id: '2026-11-card-compartilhar',
    date: 'Novembro de 2026',
    title: 'Card de resultado para compartilhar e Modo Livre em destaque',
    desc: 'No fim do Brasileirão Lendário, da Copa do Brasil, da Supercopa do dia e do Simulador 2026 agora tem um card novo para mandar no WhatsApp ou postar: título, placar, seus números, artilheiro e prêmios, e a campanha jogo a jogo em quadradinhos. No celular abre o compartilhar direto; no computador, baixa a imagem. E o Modo Livre ganhou destaque na tela inicial.',
  },
  {
    id: '2026-11-galeria-conquistas',
    date: 'Novembro de 2026',
    title: 'Galeria de conquistas repaginada',
    desc: 'A tela de conquistas virou uma galeria: um anel com quantas você já tem, seus números de carreira, as conquistas que estão quase lá e as categorias ao lado. Os níveis de uma mesma meta (gols, títulos, temporadas, vitórias…) agora aparecem numa trilha só, com os marcos alcançados, o próximo e quanto falta. Dá pra filtrar por desbloqueadas, em progresso ou bloqueadas e buscar por nome. Nenhuma conquista mudou: tudo o que você já tinha continua lá.',
  },
  {
    id: '2026-11-copa-animacao-classificacao',
    date: 'Novembro de 2026',
    title: 'Chaveamento da Copa com animação de classificação',
    desc: 'Quando um confronto da Copa do Brasil é decidido, o vencedor acende, uma linha percorre o chaveamento até a vaga da fase seguinte e o time aparece lá. Na final, o campeão ganha destaque com o troféu. Cada caminho fica marcado até o fim, em dourado quando é o do seu time. Os jogos de ida só atualizam o placar, e no fim de uma fase os confrontos animam juntos, terminando no seu. Vale na Copa do Brasil Lendária, no multiplayer e na Copa do Modo Carreira.',
  },
  {
    id: '2026-11-selecao-modal-e-janelas',
    date: 'Novembro de 2026',
    title: 'Seleção da Rodada repaginada e janelas que não ficam mais atrás do topo',
    desc: 'A tela da Seleção da Rodada foi refeita: o mesmo campo do card da home, a faixa do craque, a lista dos 11 por setor com o OVR antes e depois do bônus, navegação entre as rodadas e um atalho para montar o time com esses cards. No card da home, os nomes em campo nunca se encostam, em qualquer tamanho de tela. E todas as janelas do jogo (Seleção, Supercopa, conquistas, time pronto, formação livre, fim de jogo, substituições e as do Modo Carreira) agora abrem por cima do topo da página, sem cortar o começo, travam a rolagem do fundo e fecham com Esc.',
  },
  {
    id: '2026-11-painel-substituicoes',
    date: 'Novembro de 2026',
    title: 'Painel de substituições novo',
    desc: 'Ao pausar o jogo, as trocas agora abrem num painel próprio: o campo com seus titulares (amarelos marcados), quem sai, o banco ordenado pelos compatíveis com a vaga e uma fila de trocas. Dá para montar várias trocas, desfazer qualquer uma e confirmar tudo de uma vez, gastando uma parada só. O painel mostra quantas trocas e paradas restam e como fica o OVR do time em campo. Na lesão, ele abre direto no substituto, com a opção de jogar com um a menos. O ajuste tático (arrastar jogadores entre as vagas) continua lá, na outra aba.',
  },
  {
    id: '2026-11-escalacao-lendario',
    date: 'Novembro de 2026',
    title: 'Mude a escalação entre os jogos nos modos lendários',
    desc: 'O botão Escalação, que só existia no Brasileirão Atual, agora aparece também no Brasileirão Lendário, na Série A/B, na Copa do Brasil e no Modo Livre. Entre um jogo e outro dá para trocar titular por reserva, mudar jogadores de posição, escolher outro capitão e até trocar a formação. O elenco montado no draft é reencaixado no esquema novo. O capitão continua jogando com +2 de OVR depois da troca.',
  },
  {
    id: '2026-11-selecao-home-e-fim-de-jogo',
    date: 'Novembro de 2026',
    title: 'Seleção da rodada repaginada e fim de jogo que dá pra fechar',
    desc: 'O card da Seleção da rodada na home ganhou visual novo: destaque para o craque da rodada, os 11 em campo, o bônus de OVR que eles levam pro draft e a fonte das notas (rodada real do Brasileirão, notas Sofascore), com atalhos para os cards dourados e a Supercopa do dia. No Simulador 2026, o X do resumo de fim de jogo agora só fecha o resumo: dá pra rever o lance a lance, a linha do tempo e as substituições, reabrir o resumo e seguir para o próximo jogo quando quiser.',
  },
  {
    id: '2026-11-substituicoes',
    date: 'Novembro de 2026',
    title: 'Substituições durante o jogo',
    desc: 'Os times da IA agora fazem substituições, como no futebol de verdade: até 5 trocas em no máximo 3 paradas, mais o intervalo, tirando quem está pendurado, cansado ou mal no jogo. Time perdendo coloca atacante; time ganhando segura com zagueiro e volante. Cada troca aparece no placar, na linha do tempo, no lance a lance e num card lateral, e quem entrou pode marcar. Seu time continua só com as suas trocas, agora com o mesmo limite de 5 em 3 paradas e o contador no placar. No fim do jogo, quem entrou ganha nota e conta o jogo nas estatísticas. Vale em todos os modos, inclusive no Modo Carreira e no Simulador 2026. As trocas não mudam o placar.',
  },
  {
    id: '2026-11-simulador-ao-vivo',
    date: 'Novembro de 2026',
    title: 'Simulador 2026: jogo ao vivo e fim de jogo novos',
    desc: 'No Simulador do Brasileirão 2026, cada jogo agora tem prévia com forma recente e chances, placar ao vivo com pausa e três velocidades, e um painel lateral mostrando como a tabela fica se terminar assim, o que está em jogo e os próximos jogos. O fim de jogo ganhou tela nova, a mesma do Brasileirão clássico: craque da partida, autores dos gols, impacto na tabela e notas de todos os jogadores.',
  },
  {
    id: '2026-11-escalacoes-2026',
    date: 'Novembro de 2026',
    title: 'Clubes de 2026 com escalação de verdade',
    desc: 'Os 40 clubes da temporada 2026 entravam em campo com os primeiros 11 do elenco, que eram quase só goleiros e zagueiros. Agora cada um joga com o melhor XI na formação que mais encaixa com o elenco: goleiro, defesa, meio e ataque, cada jogador na posição em que atua, e o resto no banco. Vale no Simulador 2026, no Brasileirão Atual e sempre que um clube de 2026 for sorteado como adversário. A força do time passa a ser a dos titulares, não a média do elenco inteiro.',
  },
  {
    id: '2026-11-tabela-unica',
    date: 'Novembro de 2026',
    title: 'Uma tabela só, com o desempate oficial',
    desc: 'Todas as classificações do jogo (temporada, resultado final, Simulador 2026 e Modo Carreira) agora usam a mesma tabela, com as mesmas cores de zona. O desempate segue o critério oficial da CBF em todos os modos: pontos, vitórias, saldo e gols pró. Na Série B, a tabela mostra só o acesso direto e o mata-mata, porque ninguém cai da Série B. E a simulação direta da Série A/B não trava mais no fim da temporada.',
  },
  {
    id: '2026-11-liga-redesenhada',
    date: 'Novembro de 2026',
    title: 'Temporada do Brasileirão com visual novo',
    desc: 'A tela da temporada foi refeita. O cabeçalho mostra rodada, posição, dificuldade e capitão. A aba Partida tem prévia com forma recente e chances de cada resultado, placar ao vivo com linha do tempo dos gols e cartões, lance a lance, outros jogos da rodada e a tabela ao vivo. A Tabela ganhou zonas nomeadas, setas de quanto cada time subiu ou caiu e um card de cada clube. O Elenco mostra a posição em que cada jogador atua, de onde ele veio e jogos, gols, assistências e nota. E as Estatísticas têm o resumo do seu time, rankings com top 20 e os destaques da liga.',
  },
  {
    id: '2026-11-jogo-capitao-time-pronto-formacao',
    date: 'Novembro de 2026',
    title: 'Time pronto, formação livre e escolha do capitão redesenhados',
    desc: 'Escolher um time histórico ficou mais fácil: busca sem acento, filtros por era, clube e conquista, ordenação e uma prévia com OVR, força por setor e destaques. O editor de formação livre ganhou Desfazer, Espelhar, esquemas para começar e um resumo do esquema com o que está faltando. E a tela de "Seu time está pronto" agora mostra o OVR com uma casa decimal e o ganho do capitão, sugestões de capitão, de onde veio cada jogador e um menu para trocar posições. O capitão escolhido também passou a ficar salvo se você recarregar a página.',
  },
  {
    id: '2026-11-simulador-2026-visual',
    date: 'Novembro de 2026',
    title: 'Simulador do Brasileirão 2026 redesenhado',
    desc: 'O simulador ganhou uma faixa com o progresso de cada rodada, um card do próximo jogo com escudos, forma recente, probabilidades e o que cada time ganha se vencer, a lista de jogos da rodada, o bloco Disputas (título, G4 e Z4, com campeão e rebaixados quando a matemática decide) e a classificação com setas mostrando quanto cada time subiu ou caiu desde a tabela real. Dá para jogar ao vivo ou ver só o resultado, e os dois dão o mesmo placar.',
  },
  {
    id: '2026-11-novo-jogo',
    date: 'Novembro de 2026',
    title: 'Novo jogo redesenhado: dificuldade, esquema e draft',
    desc: 'Começar um jogo ficou mais claro: a escolha de dificuldade mostra o quanto a IA fica mais forte e quanto isso multiplica seus pontos; os 22 esquemas táticos ganharam filtros por linha de defesa e estilo, com o último usado em destaque; e o draft agora mostra onde cada jogador do time sorteado cabe, o campo com o OVR de quem já foi escalado, o banco, o seu OVR médio por setor e a lista de escolhas.',
  },
  {
    id: '2026-11-carreira-base',
    date: 'Novembro de 2026',
    title: 'Categoria de base do Modo Carreira redesenhada',
    desc: 'Cada jovem da base ganhou um card com o overall atual e a faixa de potencial estimada pelo olheiro, em que lugar ele entraria no elenco, quando sobe sozinho aos 20 anos, a evolução por temporada e o valor de mercado — com destaque para as joias raras e para quem supre uma carência do elenco. Também entraram o "O que esperar" com as chances reais de revelação do porte do seu clube, a lista de jogadores formados no clube (inclusive os vendidos) e uma confirmação antes de promover.',
  },
  {
    id: '2026-11-carreira-final-copa',
    date: 'Novembro de 2026',
    title: 'Final da Copa do Brasil agora é jogada',
    desc: 'No Modo Carreira, a temporada terminava logo depois da última rodada do Brasileirão (15/nov) e a final da Copa do Brasil (18/nov) nunca acontecia — sem campeão e sem a premiação de R$ 78M para o campeão e R$ 34M para o vice. Agora a temporada só termina depois da final, e se o seu clube estiver nela o botão da Visão geral vira "Jogar a final da Copa".',
  },
  {
    id: '2026-11-carreira-inicio',
    date: 'Novembro de 2026',
    title: 'Nova entrada do Modo Carreira',
    desc: 'Continuar, trocar de carreira e começar uma nova agora ficam numa página só: a carreira ativa aparece em destaque com posição, fase da Copa, orçamento, valor do elenco e o próximo jogo com a forma recente, e as outras carreiras viram cards com a última vez que você jogou. Dá para carregar ou apagar cada uma direto no card (com confirmação), e começar uma carreira nova continua mantendo as outras salvas.',
  },
  {
    id: '2026-11-carreira-copa',
    date: 'Novembro de 2026',
    title: 'Copa do Brasil do Modo Carreira redesenhada',
    desc: 'O chaveamento saiu do modal e agora fica na própria página, com os dois lados da chave, linhas ligando os confrontos, seu caminho até a final destacado e os placares de ida e volta ao tocar em cada confronto. Também entraram: a linha das fases com o resultado de cada uma, o card do seu confronto com o agregado e uma estimativa de chance de classificação, os possíveis adversários em cada fase, a premiação por avançar, os jogos de cada fase e a artilharia só da Copa.',
  },
  {
    id: '2026-11-carreira-calendario',
    date: 'Novembro de 2026',
    title: 'Calendário do Modo Carreira redesenhado',
    desc: 'O Calendário ganhou a faixa da temporada com as 38 rodadas pintadas pelo seu resultado (toque numa rodada para ir até a data), os jogos da Copa do Brasil em azul ao lado dos do Brasileirão, filtro por competição, visão em Lista, os dias da janela de transferências destacados e um card do dia com as probabilidades do jogo, os 10 jogos da rodada e as datas importantes da temporada.',
  },
  {
    id: '2026-11-carreira-tabela',
    date: 'Novembro de 2026',
    title: 'Tabela do Modo Carreira redesenhada',
    desc: 'A Tabela agora mostra a classificação após qualquer rodada, as visões Mandante, Visitante e Últimos 5, quanto cada clube subiu ou caiu na rodada, os últimos 5 resultados com adversário e placar, as faixas de Libertadores, Sul-Americana e rebaixamento e um resumo do seu clube: distância para o Z4, para a meta da diretoria e para o líder, além da projeção de pontos. Ao lado aparecem a próxima rodada (com os jogos entre rivais diretos marcados) e a artilharia só do Brasileirão. Também corrigimos o calendário das carreiras novas: agora cada clube alterna jogos em casa e fora, em vez de passar várias rodadas seguidas como mandante.',
  },
  {
    id: '2026-11-carreira-mercado',
    date: 'Novembro de 2026',
    title: 'Mercado do Modo Carreira redesenhado',
    desc: 'O Mercado ganhou a aba Contratar, com busca em todos os 40 clubes, filtros por posição, idade, OVR, valor, divisão e clube, e a chance real de o clube aceitar sua proposta antes de enviar. Também entraram: lista de jogadores Observados (com a variação de OVR e valor), linha do tempo da janela de transferências, carências do elenco, balanço de compras e vendas e histórico em tabela. Novidade de regra: com a janela fechada dá para agendar propostas e pedidos de empréstimo — eles são enviados automaticamente no dia em que a janela abrir.',
  },
  {
    id: '2026-11-carreira-elenco',
    date: 'Novembro de 2026',
    title: 'Elenco do Modo Carreira redesenhado',
    desc: 'O Elenco ganhou resumo do time (titulares, banco, OVR, valor, idade), profundidade por posição com alerta onde só tem 1 jogador, destaques da temporada (artilheiro, garçom, mais jogos e goleiro menos vazado), tabela agrupada por setor com jogos, gols e assistências, ordenação por OVR/idade/valor/potencial/gols/jogos e um painel com os detalhes do jogador. Dá pra listar para venda e listar para empréstimo direto dali.',
  },
  {
    id: '2026-11-carreira-formacao',
    date: 'Novembro de 2026',
    title: 'Formação do Modo Carreira redesenhada',
    desc: 'A tela de Formação ganhou campo grande com anel por setor, filtro de esquemas por linha de defesa, força por setor comparada com o próximo adversário (com a chance de vitória), alertas com troca em 1 clique (suspenso, pendurado, fora de posição, banco sem goleiro), "Poupar pendurados", banco de 12 com preenchimento automático, lista de quem está fora do jogo e presets que dá pra renomear. Ao trocar de esquema, quem sobra vai pro banco.',
  },
  {
    id: '2026-11-carreira-visao-geral',
    date: 'Novembro de 2026',
    title: 'Modo Carreira com Visão geral nova',
    desc: 'O Modo Carreira ganhou um menu lateral fixo (vira barra inferior no celular) e uma Visão geral redesenhada: objetivo da diretoria com confiança, moral do elenco, próximo jogo com leitura do auxiliar e probabilidades, agenda com a dificuldade de cada jogo, recorte da tabela, avisos do elenco (suspensos, pendurados, base, listas) e uma Caixa de entrada com resultados, mercado e recados da diretoria. Também entrou a tela de Finanças com a evolução do saldo.',
  },
  {
    id: '2026-11-tema-claro-app-inteiro',
    date: 'Novembro de 2026',
    title: 'O jogo inteiro no visual novo',
    desc: 'O visual claro da home agora vale pro site todo: draft, montagem de elenco, liga, Copa do Brasil, Modo Carreira, Simulador 2026, multiplayer e as páginas de elencos. Nomes de clubes com cor clara (amarelo, branco) voltaram a aparecer legíveis, a partida ganhou placar maior com escudos e linha do tempo dos lances, a liga mostra a tabela ao lado do jogo no computador, a escolha de clube da carreira virou uma grade de cards e o cabeçalho cabe numa linha só no celular. Também corrigimos os acentos nos nomes de times e títulos (São Paulo, Grêmio, Taça Brasil...).',
  },
  {
    id: '2026-11-home-redesign',
    date: 'Novembro de 2026',
    title: 'Nova cara pra tela inicial',
    desc: 'A home foi redesenhada do zero: visual mais claro e editorial, destaque pra Seleção da Semana e pra Supercopa do dia logo de cara, e os 7 modos de jogo organizados num grid único em vez de uma lista comprida. ',
  },
  {
    id: '2026-11-carreira-liberado',
    date: 'Novembro de 2026',
    title: 'Modo Carreira liberado pra todo mundo + elencos 100% atualizados',
    desc: 'O Modo Carreira saiu da manutenção e já está disponível pra qualquer jogador. Os 40 clubes (Série A e B) tiveram o elenco inteiro substituído por dados reais e atualizados do Transfermarkt — nome, posição, idade, overall e valor de mercado de cada um dos mais de 1.300 jogadores. A Copa do Brasil também ficou mais realista: ida e volta agora acontecem em dias de calendário separados, igual no futebol de verdade, em vez de resolver os dois jogos juntos. E no fim de cada temporada tem um relatório completo — estatísticas do time, de cada jogador (jogos, gols, assistências, cartões) e quem subiu/caiu de divisão — antes de avançar pra próxima.',
  },
  {
    id: '2026-11-copa-do-brasil-carreira',
    date: 'Novembro de 2026',
    title: 'Novidade: Copa do Brasil dentro do Modo Carreira',
    desc: 'O Modo Carreira ganhou a Copa do Brasil de verdade, rodando em paralelo ao Brasileirão, com a premiação real da CBF: R$2 milhões pra entrar na fase de 32, R$3 milhões nas oitavas, R$4 milhões nas quartas, R$9 milhões na semifinal, R$34 milhões pro vice e R$78 milhões pro campeão. Também ficou mais vivo o mercado de transferências: agora dá pra colocar um jogador na lista de transferências (aumenta a chance de vir proposta por ele), as propostas geralmente vêm abaixo do valor de mercado (só 1 em cada 5 vem acima), e dá pra mandar uma contraproposta em vez de só aceitar ou rejeitar. A premiação do Brasileirão Série A/B também foi atualizada com os valores reais da CBF, e agora dá pra escolher um orçamento inicial personalizado (até R$1 bilhão) ao criar uma carreira nova.',
  },
  {
    id: '2026-11-modo-carreira',
    date: 'Novembro de 2026',
    title: 'Novidade: Modo Carreira',
    desc: 'Escolha um dos 40 clubes reais da Série A ou B de 2026 e assuma o comando: orçamento de verdade (renda de público em casa, premiação por posição e venda de jogadores), mercado de transferências com os 39 outros clubes (preço real do Transfermarkt ou calculado pelo overall), propostas de outros clubes pelos seus jogadores, categoria de base gerando novos talentos a cada temporada — com chance rara de sair uma joia mesmo num clube pequeno — e acesso/queda entre as duas séries. O tempo passa dia a dia: a janela de transferências abre em janeiro e julho/agosto, e o jogo para sozinho sempre que tiver um jogo seu ou uma negociação pra responder. É só clicar em "Modo de jogo" na home.',
  },
  {
    id: '2026-11-serie-b-times',
    date: 'Novembro de 2026',
    title: 'Adição: times da Série B 2026 nos Times Históricos (eram 200, agora são 220)',
    desc: 'Entraram os elencos reais dos 20 times que estão disputando a Série B do Brasileirão 2026, com overall estimado a partir do valor de mercado real (Transfermarkt) — dá pra conferir o elenco completo de cada um na aba Times Históricos. É o primeiro passo pro Modo Carreira, que está vindo: Série A e B juntas, com orçamento, renda por partida e transferências entre times de verdade.',
  },
  {
    id: '2026-09-atual-escalacao-manual',
    date: 'Setembro de 2026',
    title: 'Ajuste: escalação manual no Brasileirão Atual',
    desc: 'O Brasileirão Atual voltou a ser 100% na mão: depois de escolher o time real e a formação, o elenco inteiro fica disponível pra você escalar titular por titular, igual ao draft clássico — o jogo não encaixa mais sozinho os 11 melhores. Quem sobrar entra automaticamente no banco assim que o último titular for escalado.',
  },
  {
    id: '2026-09-copa-chaveamento-resultado',
    date: 'Setembro de 2026',
    title: 'Ajuste: chaveamento da Copa depois de terminar',
    desc: 'A tela de resultado da Copa do Brasil agora tem um botão "🏆 Ver chaveamento" — antes, depois que a Copa acabava (jogando rodada a rodada ou usando "Simulação direta"), não tinha mais como rever como ficaram os confrontos. A "Simulação direta" também ficou mais lenta e dramática — cada fase do chaveamento agora fica mais tempo em tela antes de avançar pra próxima.',
  },
  {
    id: '2026-09-modo-livre',
    date: 'Setembro de 2026',
    title: 'Novidade: Modo Livre',
    desc: 'Agora dá pra escolher exatamente os 16 times históricos que você quer ver no draft — o sorteio passa a rolar só entre eles, em vez dos 200. É só abrir "Modo de jogo" na home e escolher "Modo Livre": uma tela só com a lista de times de um lado e o formato do campeonato (Brasileirão ou Copa do Brasil) do outro. Aproveitamos e trocamos "Modo de jogo" de um grid fixo pra um botão que abre um modalzinho com as opções — cabe melhor agora que são 4 (Brasileirão, Copa do Brasil, Brasileirão Atual e Modo Livre).',
  },
  {
    id: '2026-09-selecao-da-semana',
    date: 'Setembro de 2026',
    title: 'Novidade: Seleção da Semana',
    desc: 'Toda rodada do Brasileirão 2026 de verdade, os 11 melhores da rodada (notas Sofascore) ganham um upgrade de +3 OVR — e o craque da rodada, +5. Enquanto durar a seleção, esses jogadores aparecem com o card dourado em qualquer lugar do jogo: no draft, no banco e no campo. Dá uma olhada na seleção completa no banner "🌟 Seleção da Semana" logo na home. Também demos uma repaginada na home pra ficar menos amontoada no celular.',
  },
  {
    id: '2026-08-arrastar-jogador',
    date: 'Agosto de 2026',
    title: 'Novidade: arraste o jogador pra trocar de posição',
    desc: 'Agora dá pra pegar e arrastar um jogador direto pra outra vaga do time — na escalação antes do jogo e também durante a partida ao vivo, sem precisar clicar duas vezes. Novo painel "↔ Ajuste tático" aparece junto das trocas: dá pra puxar um titular de uma posição pra outra no meio do jogo (tipo virar um 4-5-1 num esquema mais ofensivo trocando ME/MD de lado) sem mexer no banco — isso continua separado da substituição normal.',
  },
  {
    id: '2026-08-brasileirao-atual-multiplayer',
    date: 'Agosto de 2026',
    title: 'Brasileirão Atual chega no multiplayer',
    desc: 'Agora dá pra jogar o Brasileirão Atual numa sala com amigos: cada um escolhe um dos 20 times reais da Série A 2026 (sem repetir — quem pegar o Flamengo tira ele da lista pros outros), até 20 jogadores por sala. Quem não tem dono na sala joga com IA usando o próprio elenco real do clube — nunca um time sorteado. O calendário oficial da CBF continua igual, então se dois amigos pegarem, por exemplo, Flamengo e Palmeiras, o clássico entre vocês cai exatamente na rodada real.',
  },
  {
    id: '2026-08-brasileirao-atual',
    date: 'Agosto de 2026',
    title: 'Novidade: Brasileirão Atual — o campeonato de 2026 de verdade',
    desc: 'Ao lado do Brasileirão e da Copa do Brasil na tela inicial: escolha 1 dos 20 times que estão disputando a Série A 2026 de verdade e jogue as 38 rodadas seguindo o calendário oficial da CBF — cada adversário entra com o elenco real dele. Sem sorteio nem draft: você escolhe a formação que quiser (pronta ou livre) e o jogo encaixa sozinho o melhor XI do elenco real naquela formação, com todo o resto do elenco disponível no banco. Dá pra trocar de formação — inclusive no meio da temporada, tipo passar de um 4-3-3 pra um 4-1-2-3 — e o jogo valida se o elenco fecha antes de aplicar. "📋 Escalação" continua aberta a qualquer momento entre rodadas pra trocar titular por reserva.',
  },
  {
    id: '2026-08-notificacoes',
    date: 'Agosto de 2026',
    title: 'Novidade: avise-me quando sair novidade',
    desc: 'Quem tem conta agora pode ativar aviso de novidade por notificação push do navegador (mesmo com o jogo fechado) e/ou por email — é só abrir esse mural (💡) e marcar as opções lá em cima. Também adicionamos os escudos que faltavam (Mirassol, Remo, Portuguesa, Bangu) e agora os Times Históricos mostram o escudo do clube também.',
  },
  {
    id: '2026-08-200-times',
    date: 'Agosto de 2026',
    title: 'Adição: mais 100 times históricos no draft (era 100, agora são 200)',
    desc: 'O draft dobrou de novo: são 200 elencos e 4.000 jogadores. Entraram elencos que faltavam de eras passadas e também os elencos atuais (2026) dos 20 times que estão disputando o Brasileirão agora — dá pra sortear ou jogar direto com o time do ano. Com o dobro de times na roleta, cada draft fica ainda mais variado.',
  },
  {
    id: '2026-08-editor-formacao-livre',
    date: 'Agosto de 2026',
    title: 'Novidade: monte sua própria formação tática',
    desc: 'Além dos esquemas prontos, agora dá pra criar sua própria formação arrastando os jogadores no campo — o jogo calcula automaticamente as posições (ZAG, LD, VOL, MEI, PD, etc.) e mostra uma análise tática na hora, tipo "ataque forte, mas cuidado com o contra-ataque pelos lados". Tem marcação amarela mostrando o limite entre lateral e ponta, dá pra clicar numa bolinha pra trocar a posição dela na hora, e o jogo valida o mínimo de defensores e meio-campistas (e não deixa repetir 2 LD, 2 ME, 2 PD etc.) antes de liberar. Funciona no solo e também nas salas com amigos, na Copa do Brasil e no Brasileirão completo.',
  },
  {
    id: '2026-08-multiplayer-fases',
    date: 'Agosto de 2026',
    title: 'Multiplayer: sem cronômetro, agora em 2 fases',
    desc: 'A sala com amigos tirou o cronômetro do draft e passou a rodar em duas fases separadas: primeiro todo mundo escolhe sua formação (esquema pronto ou o editor livre), e só depois que todos estão prontos começa o sorteio dos elencos. Menos pressa, mais tempo pra pensar no esquema.',
  },
  {
    id: '2026-08-escudos-ranking',
    date: 'Agosto de 2026',
    title: 'Escudos dos clubes na tabela e no Ranking Global',
    desc: 'Os escudos dos times voltaram a aparecer certinho na tabela do Brasileirão e da Copa no multiplayer, e agora também aparecem do lado do nome de cada jogador no Ranking Global.',
  },
  {
    id: '2026-08-formacoes-revisao',
    date: 'Agosto de 2026',
    title: 'Revisão das formações táticas: nomes batendo com o esquema',
    desc: 'Conferimos todas as formações do jogo pra garantir que nenhuma tivesse o mesmo esquema com nome diferente e que o nome realmente correspondesse ao time em campo — por exemplo, o 4-3-1-2 agora tem uma versão equilibrada (3 meias + 1 armador) e uma defensiva (3 volantes + 1 armador), cada uma jogando de um jeito diferente de verdade.',
  },
  {
    id: '2026-08-mobile-botoes',
    date: 'Agosto de 2026',
    title: 'Botões e textos mais organizados no celular e tablet',
    desc: 'Revisão geral de toque no mobile/tablet: botões desproporcionais foram ajustados, textos de botão que quebravam feio agora se ajustam à tela, e o rodapé ficou menos poluído. Os campos táticos da escalação também ficaram menos exagerados de tamanho, inclusive no desktop.',
  },
  {
    id: '2026-08-meu-clube-melhorias',
    date: 'Agosto de 2026',
    title: '"Meu Clube" com Recordes, estádio e conquistas mais bonitas',
    desc: 'A tela "Meu Clube" ganhou uma seção de Recordes (melhor posição, melhor saldo de gols, maior overall de elenco e de jogador, sequências de invencibilidade, vitórias no multiplayer), um campo pra cadastrar o estádio do seu clube do lado do estado, e o mural de conquistas foi redesenhado — agora é uma grade de ícones em vez de uma parede de pílulas, com "+N" pra ver o resto. E o Galvão Bueno parou de gritar sozinho toda vez que a tela abre: o áudio ambiente agora só toca se você ligar.',
  },
  {
    id: '2026-08-supercopa',
    date: 'Agosto de 2026',
    title: 'Desafio do Dia virou Supercopa do Brasil',
    desc: 'O antigo "Desafio do Dia" foi redesenhado: agora você monta seu próprio time do zero, no draft, pra enfrentar um adversário lendário escolhido do dia, num confronto único estilo Supercopa. Continua valendo pontos de ranking e só dá pra jogar uma vez por dia.',
  },
  {
    id: '2026-08-fix-pontos-save',
    date: 'Agosto de 2026',
    title: 'Correção: pontos do multiplayer e saves cruzados',
    desc: 'Corrigimos um bug em que partidas do multiplayer às vezes não somavam pontos no ranking, e outro mais sério em que, em certos casos, sair de uma sala de multiplayer podia sobrescrever o save da sua campanha solo. Os dois já estão resolvidos.',
  },
  {
    id: '2026-08-seguranca-conta',
    date: 'Agosto de 2026',
    title: 'Mais segurança pra sua conta',
    desc: 'Agora é preciso confirmar sua senha atual pra trocar e-mail/senha ou excluir a conta, e adicionamos limites de requisição pra evitar abuso em alguns endpoints. Nada muda no seu dia a dia — é proteção nos bastidores.',
  },
  {
    id: '2026-08-desafio-do-dia-pontos',
    date: 'Agosto de 2026',
    title: 'Desafio do Dia agora vale ranking — e só dá pra jogar 1x por dia',
    desc: 'Vencer o Desafio do Dia agora soma +50 pontos direto no seu ranking global (pra quem tem conta) — antes era só uma partida avulsa, sem nenhum efeito fora dela. Em troca, agora só dá pra jogar o desafio uma vez por dia: depois de confirmar a escalação, o confronto de hoje fica marcado como usado até virar a data (mesmo desistindo ou perdendo no meio). O atalho pra ele também apareceu de novo no rodapé da home, além do cabeçalho.',
  },
  {
    id: '2026-08-ranking-periodos',
    date: 'Agosto de 2026',
    title: 'Ranking Global ganha página própria e 4 períodos',
    desc: 'O Ranking Global deixou de ser um modal pequeno e virou uma página inteira (com URL própria, /ranking) — mais espaço pra ver a lista. E agora tem 4 abas: Geral (o total de sempre), Mensal, Semanal e Diário — cada um mostra só quem pontuou alguma campanha logada dentro daquela janela de tempo. De brinde, o cabeçalho ficou menos apertado: "Continuar" e "Desafio do Dia" saíram do corpo da home e foram pra lá, ao lado dos ícones de compartilhar/áudio/ranking/novidades — que em telas bem largas agora mostram o nome ao lado do ícone.',
  },
  {
    id: '2026-08-time-pronto',
    date: 'Agosto de 2026',
    title: 'Novo atalho: jogar direto com um time histórico pronto',
    desc: 'Não quer sortear? Agora dá pra pular o draft inteiro e jogar com o elenco real de um dos 100 times históricos, titulares e banco já escalados — seu nome, escudo e cor continuam os seus, só o time em campo muda. A escalação escolhida é sempre a que mais soma overall entre os 16 do elenco, então ninguém fraco entra só por sorte de posição enquanto um craque melhor fica no banco. É só clicar em "Já sei qual time eu quero" na escolha de esquema tático (funciona também nas salas com amigos), ou entrar em "Times Históricos" e clicar em "Jogar com este time" na página de qualquer clube.',
  },
  {
    id: '2026-08-serie-ab',
    date: 'Agosto de 2026',
    title: 'O Brasileirão agora é Série A e B',
    desc: 'O modo "Brasileirão" avulso saiu de cena: agora é direto Série A e B, com 40 times sorteados desde o início (20 em cada divisão), no solo e também nas salas com amigos. No fim de cada temporada, os 2 últimos colocados da Série A caem e os 2 primeiros da Série B sobem direto — quem fica entre 3º e 6º na Série B disputa um mata-mata de acesso, ida e volta. A divisão em que você está persiste de uma temporada pra outra, e o ranking global agora também reflete isso: pontos de campanha na Série B valem metade dos da Série A.',
  },
  {
    id: '2026-08-100-times',
    date: 'Agosto de 2026',
    title: 'Adição: 100 times históricos no draft (era 56)',
    desc: 'O draft quase dobrou de tamanho: são 100 elencos e 2.000 jogadores, e agora a linha do tempo começa de verdade em 1959. Entraram as eras que faltavam — o Santos de Pelé (1961, 62 e 63), a Academia do Palmeiras, o Botafogo de Gérson e Jairzinho, o Fluminense de 1970, o Inter de Falcão e Figueroa, o Vasco de Roberto Dinamite, o Cruzeiro de 1966 e muito mais. Como são mais times na roleta, cada draft fica mais variado e montar um elenco de OVR alto ficou mais fácil: os craques da era clássica estão entre os melhores do jogo.',
  },
  {
    id: '2026-08-chaveamento-copa',
    date: 'Agosto de 2026',
    title: 'Adição: chaveamento da Copa do Brasil',
    desc: 'A Copa do Brasil ganhou o chaveamento no formato clássico, num modal grande: 16 confrontos de cada lado e a final no meio. A cada fase que termina, quem foi eliminado escurece e quem passou fica com contorno dourado, com a linha levando o classificado até o bloco da próxima fase. Abre pelo botão "Ver chaveamento" — e no lugar dele, a tela da Copa agora mostra as estatísticas do torneio (artilheiros, assistências, goleiros, notas e cartões).',
  },
  {
    id: '2026-08-calendario',
    date: 'Agosto de 2026',
    title: 'Adição: calendário de jogos da temporada',
    desc: 'O Brasileirão agora tem um calendário de verdade, de abril a dezembro, com as 38 rodadas espalhadas em sábados e rodadas de meio de semana. Dá pra abrir pelo botão "Ver calendário", clicar no dia de um jogo futuro pra simular dia a dia até ele, e acompanhar o resultado de cada rodada com selo colorido (🟢 V, 🔴 D, ⚪ E) e placar. No modo automático ele abre sozinho entre as partidas mostrando o tempo passar.',
  },
  {
    id: '2026-08-fix-tabela-multiplayer',
    date: 'Agosto de 2026',
    title: 'Correção de bug: confronto entre amigos sempre na mesma rodada',
    desc: 'No multiplayer, os dois jogadores caíam sempre na 19ª e na 38ª rodada — o gerador de tabela fixava o primeiro time da lista, e os humanos sempre entravam nas primeiras posições. Agora a ordem é sorteada antes de montar a tabela (de forma idêntica em todos os jogadores da sala), então o clássico entre vocês cai numa rodada diferente a cada campeonato.',
  },
  {
    id: '2026-08-ranking-uf',
    date: 'Agosto de 2026',
    title: 'Ranking Global mostra todo mundo e filtra por estado',
    desc: 'O Ranking Global agora lista todos os jogadores (com "carregar mais", não só um top fixo), dá pra filtrar por estado (UF) e mostra quantos jogadores estão ativos. Também corrigimos um bug em que o placar de partidas no multiplayer podia ficar diferente entre os jogadores da mesma sala.',
  },
  {
    id: '2026-08-migracao-mysql',
    date: 'Agosto de 2026',
    title: 'Site novo no ar, com conta e ranking mais estáveis',
    desc: 'Migramos o site pra hospedagem definitiva (brasileiraolendario.com.br) e trocamos o banco de dados pra um mais robusto — login, conquistas e ranking agora persistem com muito mais confiabilidade entre atualizações do jogo.',
  },
  {
    id: '2026-08-clube-conquistas',
    date: 'Agosto de 2026',
    title: '"Ver meu Clube" e dezenas de conquistas novas',
    desc: 'A tela inicial agora mostra um histórico completo de carreira (jogos, vitórias, empates, derrotas, gols marcados e sofridos) e um mural de conquistas — incluindo marcos de overall de elenco e de time, não só de gols.',
  },
  {
    id: '2026-08-convite-instalar',
    date: 'Agosto de 2026',
    title: 'Convide amigos por link e instale como app',
    desc: 'No multiplayer, agora dá pra compartilhar um link direto de convite pra sala (em vez de só o código). O jogo também pode ser instalado como aplicativo no celular ou computador.',
  },
];

// Chave pública VAPID vem em base64url — PushManager.subscribe() exige um
// Uint8Array (applicationServerKey), não a string direto.
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

// Pede permissão e inscreve o navegador no push (mesmo fluxo do painel de
// novidades) — reaproveitado pelo convite no fim da Supercopa. Devolve
// { ok } ou { ok: false, error } com uma frase pronta pra mostrar.
const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function enablePushNotifications() {
  try {
    const { publicKey } = await api.fetchVapidPublicKey();
    if (!publicKey) return { ok: false, error: 'Os avisos ainda não estão disponíveis.' };
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return { ok: false, error: 'Permissão de notificação negada no navegador.' };
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
    await api.subscribePush(sub.toJSON());
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não foi possível ativar os avisos agora.' };
  }
}

// Convite no fim da Supercopa: lembrete amanhã às 10h (missão + Supercopa)
// e às 19h se a sequência estiver em risco. Só pra quem tem conta e ainda
// não ativou; some depois de ativar ou dispensar (guardado no aparelho).
function PushReminderInvite({ currentUser, onEnabled }) {
  const [state, setState] = useState(() => {
    try { return localStorage.getItem('brl_push_invite_dismissed') === '1' ? 'dismissed' : 'idle'; } catch { return 'idle'; }
  });
  const [error, setError] = useState('');
  if (!currentUser || currentUser.push_enabled || !pushSupported() || state === 'dismissed') return null;
  if (state === 'done') return <div role="status" style={{ marginTop: 12, padding: '10px 14px', borderRadius: 12, background: 'var(--gold-tint)', fontSize: 13, fontWeight: 600 }}>Pronto: amanhã às 10h a gente avisa quando os desafios do dia saírem.</div>;
  const enable = async () => {
    setState('busy'); setError('');
    const r = await enablePushNotifications();
    if (r.ok) { setState('done'); trackEvent('push_enabled', { from: 'supercopa' }); onEnabled?.(); } else { setState('idle'); setError(r.error); }
  };
  const dismiss = () => { setState('dismissed'); try { localStorage.setItem('brl_push_invite_dismissed', '1'); } catch { /* ignore */ } };
  return (
    <div style={{ marginTop: 12, padding: '12px 14px', borderRadius: 12, border: '1px solid var(--line-strong)', background: 'var(--surface)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 220px', fontSize: 13, lineHeight: 1.45 }}>
        <b>Quer um lembrete amanhã?</b> A gente avisa às 10h quando a Supercopa e a missão do dia saírem, e às 19h se a sua sequência estiver em risco.
        {error && <div style={{ color: 'var(--danger)', fontSize: 12, marginTop: 4 }}>{error}</div>}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={dismiss}>Agora não</button>
        <button type="button" className="ui-btn ui-btn-dark ui-btn-sm" disabled={state === 'busy'} onClick={enable}>{state === 'busy' ? 'Ativando…' : 'Ativar lembrete'}</button>
      </div>
    </div>
  );
}

// Ativar/desativar aviso por push do navegador + toggle de email de
// novidade — vive dentro do mural (💡) porque é literalmente sobre a
// própria lista abaixo: "quer saber quando isso mudar sem abrir o jogo?".
function NewsNotifyPanel({ currentUser, myTeamColor }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [pushEnabled, setPushEnabled] = useState(!!currentUser?.push_enabled);
  const [emailEnabled, setEmailEnabled] = useState(currentUser?.email_notifications_enabled !== false);
  const [notifyDaily, setNotifyDaily] = useState(currentUser?.notify_daily !== false);
  const [notifyQuick, setNotifyQuick] = useState(!!currentUser?.notify_quick);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const supportsPush = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;

  const togglePush = async () => {
    setError(''); setBusy(true);
    try {
      if (pushEnabled) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) await sub.unsubscribe();
        await api.unsubscribePush();
        setPushEnabled(false);
      } else {
        const r = await enablePushNotifications();
        if (!r.ok) { setError(r.error); return; }
        setPushEnabled(true);
      }
    } catch {
      setError('Não foi possível atualizar a notificação agora.');
    } finally {
      setBusy(false);
    }
  };

  // Tipos de aviso automático (Fase 8): lembrete diário e partida rápida.
  const togglePref = async (key, value, setter) => {
    setError(''); setBusy(true);
    try { await api.updateNotificationPrefs({ [key]: value }); setter(value); }
    catch { setError('Não foi possível salvar a preferência agora.'); }
    finally { setBusy(false); }
  };

  const toggleEmail = async () => {
    setError(''); setBusy(true);
    const next = !emailEnabled;
    try {
      await api.updateNotificationPrefs({ emailNotifications: next });
      setEmailEnabled(next);
    } catch {
      setError('Não foi possível salvar a preferência agora.');
    } finally {
      setBusy(false);
    }
  };

  if (!currentUser) {
    return (
      <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px', marginBottom: 14, fontSize: 12, color: 'var(--muted)' }}>
        Crie uma conta pra receber aviso (push ou email) toda vez que sair uma novidade.
      </div>
    );
  }

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--muted)', marginBottom: 8 }}>Avisar de novidade</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {supportsPush && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
            <input type="checkbox" checked={pushEnabled} disabled={busy} onChange={togglePush} style={{ accentColor: mc }} />
            Notificação push no navegador
          </label>
        )}
        {supportsPush && pushEnabled && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 22 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
              <input type="checkbox" checked={notifyDaily} disabled={busy} onChange={() => togglePref('notifyDaily', !notifyDaily, setNotifyDaily)} style={{ accentColor: mc }} />
              Lembrete diário: desafios às 10h e sequência em risco às 19h
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
              <input type="checkbox" checked={notifyQuick} disabled={busy} onChange={() => togglePref('notifyQuick', !notifyQuick, setNotifyQuick)} style={{ accentColor: mc }} />
              Avisar quando tiver gente na partida rápida (no máximo 1 a cada 6h)
            </label>
          </div>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
          <input type="checkbox" checked={emailEnabled} disabled={busy} onChange={toggleEmail} style={{ accentColor: mc }} />
          Email pra {currentUser.email}
        </label>
        {error && <div style={{ fontSize: 11, color: 'var(--danger)' }}>{error}</div>}
      </div>
    </div>
  );
}

// Mural de novidades — acessado pelo ícone 💡 no header.
function NewsModal({ onClose, currentUser, myTeamColor }) {
  return (
    <Layer onClose={onClose}>
    <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay)', zIndex: 'var(--z-modal)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div style={{ background: 'var(--surface)', boxShadow: '0 30px 60px -20px rgba(15,31,23,0.35)', border: '1px solid var(--gold)', borderRadius: 20, padding: 20, width: '100%', maxWidth: 460, maxHeight: '80vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--gold-ink)', letterSpacing: 1, textTransform: 'uppercase' }}>Novidades</div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--ink)', fontSize: 18, cursor: 'pointer' }}>×</button>
        </div>
        <NewsNotifyPanel currentUser={currentUser} myTeamColor={myTeamColor} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {WHATS_NEW.map(item => (
            <div key={item.id} style={{ borderLeft: '2px solid var(--gold)', paddingLeft: 12 }}>
              <div style={{ fontSize: 10, color: 'var(--muted)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 3 }}>{item.date}</div>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>{item.title}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>{item.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
    </Layer>
  );
}

const CHAT_QUICK_EMOJIS = ['⚽', '😱', '🔥', '👏', '😂', '😡', '💪'];

// Chat + reações rápidas da sala — flutuante, disponível em qualquer fase
// enquanto existir uma sala (lobby, draft, ao vivo, resultado).
function MultiplayerChatWidget({ messages, myPid, open, onToggle, onSendText, onSendReaction, myTeamColor }) {
  const [text, setText] = useState('');
  const mc = teamInk(myTeamColor || '#C29A45');
  const listRef = useRef(null);
  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open]);

  const submit = (e) => {
    e.preventDefault();
    onSendText(text);
    setText('');
  };

  return (
    <div style={{ position: 'fixed', bottom: 12, right: 12, zIndex: 'var(--z-sheet)', width: open ? 260 : 'auto' }}>
      {open && (
        <div style={{ background: 'var(--surface)', border: `1px solid ${mc}55`, borderRadius: 12, marginBottom: 8, display: 'flex', flexDirection: 'column', maxHeight: 320 }}>
          <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--line)', fontSize: 11, fontWeight: 700, color: mc, letterSpacing: 1, textTransform: 'uppercase' }}>
            Chat da sala
          </div>
          <div ref={listRef} style={{ overflowY: 'auto', flex: 1, padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 4, minHeight: 60 }}>
            {messages.length === 0 && <span style={{ fontSize: 12, color: 'var(--muted)' }}>Sem mensagens ainda.</span>}
            {messages.map((m, i) => (
              <div key={i} style={{ fontSize: 12, color: 'var(--ink)' }}>
                <b style={{ color: m.pid === myPid ? mc : 'var(--info)' }}>{m.name}:</b>{' '}
                {m.type === 'reaction' ? <span style={{ fontSize: 16 }}>{m.emoji}</span> : m.text}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 4, padding: '6px 8px', borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
            {CHAT_QUICK_EMOJIS.map(e => (
              <button key={e} onClick={() => onSendReaction(e)} style={{ background: 'none', border: 'none', fontSize: 16, cursor: 'pointer', padding: 2 }}>{e}</button>
            ))}
          </div>
          <form onSubmit={submit} style={{ display: 'flex', gap: 6, padding: '6px 8px 8px' }}>
            <input
              value={text} onChange={e => setText(e.target.value)} maxLength={200}
              placeholder="Mensagem..."
              style={{ flex: 1, background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 8, padding: '6px 8px', color: 'var(--ink)', fontSize: 12, fontFamily: 'var(--font-mono)' }}
            />
            <button type="submit" style={{ background: mc, color: '#fff', border: 'none', borderRadius: 8, padding: '0 10px', fontWeight: 700, cursor: 'pointer', fontSize: 12 }}>▶</button>
          </form>
        </div>
      )}
      <button
        onClick={onToggle}
        style={{
          width: 48, height: 48, borderRadius: '50%', border: `1px solid ${mc}55`, background: 'var(--surface)',
          color: mc, fontSize: 20, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          marginLeft: 'auto', boxShadow: 'var(--shadow)',
        }}
        title="Chat da sala"
      ><Icon name="chat" size={20} /></button>
    </div>
  );
}

// Painel de substituição / ajuste tático durante o jogo (pausado). Extraído
// do LiveMatchBox para ser usado também pela aba Partida da liga.
function LiveSubPanel({ myTeamId, liveEvents, forcedSubReason, liveLineup, onApplySub, subbedOutNames, manualSubs = [], minute = 0, myTeamColor, pitchSlots, myUnavailableNames, onLiveSlotPointerDown, liveDragOverKey, liveTactics, onResume, header }) {
  // Visual em game/SubstitutionModal.jsx; aqui só liga o campo de arrastar
  // do ajuste tático (Pitch deste arquivo) e repassa as regras/handlers.
  return (
    <SubstitutionModal
      header={header}
      myTeamId={myTeamId}
      liveEvents={liveEvents || []}
      forcedSubReason={forcedSubReason}
      lineup={liveLineup}
      slots={pitchSlots || []}
      subbedOutNames={subbedOutNames || []}
      manualSubs={manualSubs}
      minute={minute}
      unavailableNames={myUnavailableNames}
      onApplySub={onApplySub}
      onResume={onResume}
      tacticalPitch={onLiveSlotPointerDown ? (
        <div className="tac-wrap">
          {liveTactics?.onChangeFormation && (
            <label className="tac-form">
              <span>Esquema</span>
              <select value={FORMATIONS[liveTactics.formationKey] ? liveTactics.formationKey : ''} onChange={e => liveTactics.onChangeFormation(e.target.value)}>
                {!FORMATIONS[liveTactics.formationKey] && <option value="" disabled>Personalizado</option>}
                {Object.entries(FORMATIONS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
              </select>
            </label>
          )}
          <Pitch pitch={liveLineup} pitchSlots={pitchSlots || []} myTeamColor={myTeamColor} onSlotPointerDown={onLiveSlotPointerDown} dragOverKey={liveDragOverKey} showOffPosition />
          <p className="tac-legend"><i aria-hidden="true" /> Fora de posição. Vale improvisar: arraste um titular pra outra vaga ou troque o esquema.</p>
        </div>
      ) : <p style={{ color: 'var(--muted)', fontSize: 13 }}>Ajuste tático indisponível neste jogo.</p>}
    />
  );
}

function LiveMatchBox({ phaseLabel, um, homeTeam, awayTeam, myTeamId, myTeamBadge, myTeamLogo, mc, liveScore, clockDisplay, isSimulating, roundDone, liveEvents, simSpeed, onSetSpeed, simMode, onSetSimMode, autoCountdown, onStartRound, roundLabel, isPaused, onPause, onResume, showSubPanel, forcedSubReason, liveLineup, subSelectStarter, onSelectSubStarter, onApplySub, subbedOutNames, manualSubs = [], myTeamColor, onSimulateAll, pitchSlots, myUnavailableNames, onViewTeam, onLiveSlotPointerDown, liveDragOverKey, liveTactics }) {
  // Copa do Brasil Lendária: mesma apresentação do jogo ao vivo da liga
  // (components/football/LiveMatchView); o motor e os handlers são os de sempre.
  if (!um || !homeTeam || !awayTeam) return null;
  const status = isSimulating ? (isPaused ? 'paused' : 'live') : roundDone ? 'done' : 'pre';
  const side = (t) => {
    const mine = t.id === myTeamId;
    return {
      id: t.id, raw: t, mine,
      name: mine ? t.label : parseTeamLabel(t.label || '').baseName,
      sub: mine ? 'Seu time' : parseTeamLabel(t.label || '').achievement,
      crest: <ClubCrest logo={mine ? myTeamLogo : t.clubLogo} badge={mine ? myTeamBadge : null} name={t.label} color={mine ? mc : (t.colors?.p || t.color)} size={64} frame scale={0.68} frameClass={`fb-crest-frame fb-lv-crest${mine ? ' fb-lv-crest-mine' : ''}`} />,
    };
  };
  const stadium = CLUB_STADIUMS[homeTeam.club];
  const MODES = [{ id: 'manual', label: 'Manual' }, { id: 'auto', label: 'Auto' }];
  const SPEEDS = [{ id: 1, label: '1x' }, { id: 1.5, label: '1,5x' }, { id: 2, label: '2x' }];
  const minute = parseInt(clockDisplay, 10) || 0;
  return (
    <div className="card-mob" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <LiveScoreboard
        eyebrow={[stadium, um.homeId === myTeamId ? 'você em casa' : 'você fora'].filter(Boolean).join(' · ')}
        badges={isRivalryMatch(homeTeam.club, awayTeam.club) ? <span className="fb-lv-classic">Clássico</span> : null}
        status={status}
        home={side(homeTeam)}
        away={side(awayTeam)}
        score={liveScore}
        minute={minute}
        events={liveEvents}
        onViewTeam={onViewTeam}
        controls={(
          <>
            <LiveSeg label="Modo de avanço" options={MODES} value={simMode} onChange={onSetSimMode} />
            {status === 'pre' && simMode !== 'auto' && <LiveButton icon="play" grow onClick={onStartRound}>{roundLabel}</LiveButton>}
            {status === 'pre' && simMode === 'auto' && autoCountdown !== null && <span className="fb-lv-cd" role="status">Começa em <b>{autoCountdown}s</b></span>}
            {(status === 'live' || status === 'paused') && <LiveSeg label="Velocidade" options={SPEEDS} value={simSpeed} onChange={onSetSpeed} />}
            {status === 'live' && <LiveButton icon="clock" onClick={onPause} title="Pausar para fazer substituições">Pausar · {MAX_SUBS - manualSubs.length} trocas</LiveButton>}
            {status === 'paused' && <LiveButton icon="play" onClick={onResume}>Continuar</LiveButton>}
          </>
        )}
      >
        {status === 'pre' && onSimulateAll && (
          <div style={{ marginTop: 16 }}>
            <LiveButton tone="ghost" icon="forward" full onClick={onSimulateAll} title="Avança todas as rodadas restantes, inclusive as suas, sem parar para jogar cada uma">
              Simulação direta — ir até o fim
            </LiveButton>
          </div>
        )}
      </LiveScoreboard>
      {showSubPanel && liveLineup && (
        <LiveSubPanel
          myTeamId={myTeamId} liveEvents={liveEvents} forcedSubReason={forcedSubReason} liveLineup={liveLineup}
          onApplySub={onApplySub} onResume={onResume}
          subbedOutNames={subbedOutNames} manualSubs={manualSubs} minute={minute} myTeamColor={myTeamColor} pitchSlots={pitchSlots} myUnavailableNames={myUnavailableNames}
          onLiveSlotPointerDown={onLiveSlotPointerDown} liveDragOverKey={liveDragOverKey} liveTactics={liveTactics}
          header={{
            eyebrow: phaseLabel,
            home: { name: side(homeTeam).name, crest: <ClubCrest logo={homeTeam.id === myTeamId ? myTeamLogo : homeTeam.clubLogo} badge={homeTeam.id === myTeamId ? myTeamBadge : null} name={homeTeam.label} color={homeTeam.id === myTeamId ? mc : (homeTeam.colors?.p || homeTeam.color)} size={28} /> },
            away: { name: side(awayTeam).name, crest: <ClubCrest logo={awayTeam.id === myTeamId ? myTeamLogo : awayTeam.clubLogo} badge={awayTeam.id === myTeamId ? myTeamBadge : null} name={awayTeam.label} color={awayTeam.id === myTeamId ? mc : (awayTeam.colors?.p || awayTeam.color)} size={28} /> },
            score: liveScore,
          }}
        />
      )}
      {status !== 'pre' && (
        <LiveFeed events={liveEvents} homeId={homeTeam.id} homeName={side(homeTeam).name} awayName={side(awayTeam).name} minute={minute} status={status} />
      )}
      {status !== 'pre' && (
        <LiveSubsCard
          events={liveEvents}
          home={{ id: homeTeam.id, name: side(homeTeam).name, crest: <ClubCrest logo={homeTeam.id === myTeamId ? myTeamLogo : homeTeam.clubLogo} badge={homeTeam.id === myTeamId ? myTeamBadge : null} name={homeTeam.label} color={homeTeam.id === myTeamId ? mc : (homeTeam.colors?.p || homeTeam.color)} size={20} /> }}
          away={{ id: awayTeam.id, name: side(awayTeam).name, crest: <ClubCrest logo={awayTeam.id === myTeamId ? myTeamLogo : awayTeam.clubLogo} badge={awayTeam.id === myTeamId ? myTeamBadge : null} name={awayTeam.label} color={awayTeam.id === myTeamId ? mc : (awayTeam.colors?.p || awayTeam.color)} size={20} /> }}
        />
      )}
    </div>
  );
}

// Resultado do usuário numa rodada já jogada: {res:'V'|'D'|'E', gf, ga} ou
// null se a rodada ainda não aconteceu. Usado nos selos do calendário.
function userRoundResult(roundResults, myTeamId) {
  if (!roundResults) return null;
  const m = roundResults.find(r => r.homeId === myTeamId || r.awayId === myTeamId);
  if (!m) return null;
  const isHome = m.homeId === myTeamId;
  const gf = isHome ? m.homeGoals : m.awayGoals;
  const ga = isHome ? m.awayGoals : m.homeGoals;
  return { res: gf > ga ? 'V' : gf < ga ? 'D' : 'E', gf, ga };
}
const RESULT_COLORS = { V: '#1F7A4D', D: '#B23B3B', E: '#8A938C' };


function SeasonCalendarModal({
  fixtures, seasonDates, currentRound, roundHistory, leagueTeams, myTeamId, myTeamColor,
  simActive, cursorDate, speed, onSetSpeed, onSimulateTo, onSimulateAll, onStop, onClose,
}) {
  const dateMap = useMemo(() => roundDateMap(seasonDates), [seasonDates]);
  const refDate = seasonDates[Math.min(currentRound, seasonDates.length - 1)] || new Date();
  const [view, setView] = useState({ year: refDate.getFullYear(), month: refDate.getMonth() });
  const [selectedRound, setSelectedRound] = useState(Math.min(currentRound, fixtures.length - 1));
  const [emptyMsg, setEmptyMsg] = useState('');

  // Durante a animação o calendário segue o cursor (vira o mês sozinho).
  useEffect(() => {
    if (!cursorDate) return;
    setView(v => (v.year === cursorDate.getFullYear() && v.month === cursorDate.getMonth()
      ? v : { year: cursorDate.getFullYear(), month: cursorDate.getMonth() }));
  }, [cursorDate]);

  // ...e o painel de jogos embaixo troca junto: quando o cursor cai num dia de
  // jogo, é aquela rodada que passa a ser exibida. Sem isso o painel ficava
  // preso na rodada em que o modal foi aberto enquanto a temporada inteira
  // corria por cima.
  useEffect(() => {
    if (!cursorDate) return;
    const r = dateMap[dateKey(cursorDate)];
    if (r !== undefined) setSelectedRound(r);
  }, [cursorDate, dateMap]);

  // Fora da simulação (modo automático entre partidas, ou logo depois de
  // parar), o painel acompanha a rodada atual do campeonato.
  useEffect(() => {
    if (simActive) return;
    setSelectedRound(Math.min(currentRound, fixtures.length - 1));
  }, [currentRound, simActive, fixtures.length]);

  useEffect(() => {
    if (!emptyMsg) return;
    const t = setTimeout(() => setEmptyMsg(''), 2000);
    return () => clearTimeout(t);
  }, [emptyMsg]);

  const shiftMonth = (delta) => setView(v => {
    const d = new Date(v.year, v.month + delta, 1);
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const handleDayClick = (day) => {
    if (simActive) return;
    const round = dateMap[dateKey(day)];
    if (round === undefined) { setEmptyMsg('Não há jogo nesse dia.'); return; }
    setSelectedRound(round);
    if (round > currentRound) onSimulateTo(round);
  };

  const teamById = (id) => leagueTeams?.find(t => t.id === id) || null;
  const teamLabel = (id) => teamById(id)?.label || '—';

  // Adversário do jogador em cada rodada — é o que dá sentido ao escudo no
  // dia. Sem isso o calendário só dizia "R30", que não conta nada sobre o
  // jogo que vem.
  const roundOpponent = useMemo(() => {
    const map = {};
    (fixtures || []).forEach((matches, r) => {
      const m = (matches || []).find(x => x.homeId === myTeamId || x.awayId === myTeamId);
      if (!m) return;
      const isHome = m.homeId === myTeamId;
      map[r] = { team: leagueTeams?.find(t => t.id === (isHome ? m.awayId : m.homeId)) || null, isHome };
    });
    return map;
  }, [fixtures, leagueTeams, myTeamId]);

  const selectedMatches = fixtures[selectedRound] || [];
  const selectedResults = roundHistory?.[selectedRound] || null;
  const cursorKey = cursorDate ? dateKey(cursorDate) : null;
  const shortName = (t) => parseTeamLabel(t?.label || '').baseName;
  const fmtDay = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

  // Faixa da temporada (mesma da carreira): uma célula por rodada com V/E/D.
  const strip = (fixtures || []).map((_, r) => {
    const res = roundHistory?.[r] ? userRoundResult(roundHistory[r], myTeamId) : null;
    const opp = roundOpponent[r];
    return {
      key: r, label: r + 1,
      res: res ? res.res : null,
      next: !res && r === currentRound,
      selected: r === selectedRound,
      turn: r === Math.floor(fixtures.length / 2) - 1,
      disabled: simActive,
      onClick: () => { setSelectedRound(r); const d = seasonDates[r]; if (d) setView({ year: d.getFullYear(), month: d.getMonth() }); },
      aria: `Rodada ${r + 1}${seasonDates[r] ? `, ${fmtDay(seasonDates[r])}` : ''}${opp?.team ? `, ${opp.isHome ? 'em casa contra' : 'fora contra'} ${shortName(opp.team)}` : ''}${res ? `, ${res.res === 'V' ? 'vitória' : res.res === 'D' ? 'derrota' : 'empate'} ${res.gf} a ${res.ga}` : ''}`,
      title: `R${r + 1}${seasonDates[r] ? ` · ${fmtDay(seasonDates[r])}` : ''}${opp?.team ? ` · ${opp.isHome ? '' : '@ '}${shortName(opp.team)}` : ''}${res ? ` · ${res.gf}–${res.ga}` : ''}`,
    };
  });
  const played = strip.filter(r => r.res);
  const tally = { V: played.filter(r => r.res === 'V').length, E: played.filter(r => r.res === 'E').length, D: played.filter(r => r.res === 'D').length };

  const cells = monthMatrix(view.year, view.month).flat().map((day, i) => {
    if (!day) return { key: `o${i}`, out: true, dom: '' };
    const key = dateKey(day);
    const round = dateMap[key];
    const hasRound = round !== undefined;
    const res = hasRound && roundHistory?.[round] ? userRoundResult(roundHistory[round], myTeamId) : null;
    const opp = hasRound ? roundOpponent[round] : null;
    return {
      key, dom: day.getDate(),
      today: cursorKey === key,
      selected: hasRound && round === selectedRound,
      aria: hasRound ? `${fmtDay(day)}: rodada ${round + 1}${opp?.team ? `, ${opp.isHome ? 'em casa contra' : 'fora contra'} ${shortName(opp.team)}` : ''}${res ? `, ${res.res} ${res.gf} a ${res.ga}` : ''}` : `${fmtDay(day)}: sem jogo`,
      onClick: () => handleDayClick(day),
      ev: hasRound ? {
        color: COMP_COLORS.br,
        crest: <ClubCrest team={opp?.team} size={16} unknown="q" unknownClass="cl-crest-q" />,
        abbr: opp?.team ? shortName(opp.team).split(' ')[0].slice(0, 3).toUpperCase() : `R${round + 1}`,
        side: opp ? (opp.isHome ? 'casa' : 'fora') : '',
        chip: <ResultChip result={res} next={!res && round === currentRound} label={`R${round + 1}`} />,
      } : null,
    };
  });

  return (
    <Modal onClose={simActive ? undefined : onClose} maxWidth={860} labelledBy="scal-title" className="scal-modal">
      <div className="scal-head">
        <span className="ui-label">Brasileirão · {played.length} de {fixtures.length} rodadas · {tally.V}V {tally.E}E {tally.D}D</span>
        <h2 id="scal-title">Calendário da temporada</h2>
      </div>
      <div className="cl-strip-scroll scal-strip"><RoundStrip rounds={strip} /></div>
      <MonthGrid
        title={`${MONTH_NAMES[view.month]} ${view.year}`}
        onPrev={() => shiftMonth(-1)}
        onNext={() => shiftMonth(1)}
        prevDisabled={simActive}
        nextDisabled={simActive}
        cells={cells}
        ariaLabel={`${MONTH_NAMES[view.month]}: dias da temporada`}
        todayLabel="agora"
        legend={[
          { label: 'Brasileirão', dot: true, style: { background: COMP_COLORS.br } },
          { label: 'Dia em simulação', style: { border: '2px solid var(--ink)' } },
          { label: 'Rodada selecionada', style: { background: '#F6EEDB', border: '2px solid var(--gold)' } },
        ]}
      />
      {emptyMsg && <div className="scal-empty" role="status">{emptyMsg}</div>}

      <section className="scal-games">
        <div className="scal-games-h">
          <h3>Jogos da rodada {selectedRound + 1}</h3>
          {seasonDates[selectedRound] && <span className="lg-small">{fmtDay(seasonDates[selectedRound])}</span>}
        </div>
        <RoundGames games={selectedMatches.map((m, i) => {
          const r = selectedResults?.[i];
          return {
            key: `${m.homeId}-${m.awayId}`,
            home: { name: shortName(teamById(m.homeId)) || teamLabel(m.homeId), crest: <ClubCrest team={teamById(m.homeId)} size={18} /> },
            away: { name: shortName(teamById(m.awayId)) || teamLabel(m.awayId), crest: <ClubCrest team={teamById(m.awayId)} size={18} /> },
            score: r ? { h: r.homeGoals, a: r.awayGoals } : null,
            status: r ? 'played' : 'pending',
            mine: m.homeId === myTeamId || m.awayId === myTeamId,
          };
        })} />
      </section>

      <div className="scal-ctrl">
        <div className="scal-speed">
          <span className="ui-label">Velocidade</span>
          <Segmented size="sm" role="group" label="Velocidade da simulação" options={CALENDAR_SPEEDS.map(s2 => ({ id: s2, label: `${s2}x` }))} value={speed} onChange={onSetSpeed} />
        </div>
        {simActive ? (
          <Button variant="danger" block icon="clock" onClick={onStop}>Parar no próximo jogo</Button>
        ) : (
          <>
            <p className="scal-hint">Toque no dia de um jogo futuro para simular até ele.</p>
            <Button variant="ghost" block icon="forward" onClick={onSimulateAll}>Simular até o fim da temporada</Button>
            <Button variant="dark" block onClick={onClose}>Voltar para a liga</Button>
          </>
        )}
      </div>
    </Modal>
  );
}

// Tabela resumida que fica ao lado da partida no desktop (some abaixo de
// 1024px — no celular a aba "Tabela" continua sendo o caminho).
// Próximo jogo de um clube a partir da rodada `fromIdx` (0-based) — usado no
// card do clube das abas Tabela/Série B. Só lê o calendário já sorteado.
function nextGameIn(fixtures, fromIdx, id, labelOf) {
  for (let r = Math.max(0, fromIdx); r < (fixtures?.length || 0); r++) {
    const m = fixtures[r]?.find(x => x.homeId === id || x.awayId === id);
    if (m) {
      const home = m.homeId === id;
      return { round: r + 1, home, oppLabel: labelOf(home ? m.awayId : m.homeId) || '—' };
    }
  }
  return null;
}

function Playing({ singleMatchLabels = null, competitionName = null, myTeamId, pitchSlots, fixtures, currentRound, leagueTeams, leagueTable, clockMinute, isSimulating, liveEvents, liveScore, roundResults, activeUserMatch, myTeamColor, myTeamBadge, myTeamLogo, gameMode, cupRounds, cupRoundIdx, cupLeg, userInCup, eliminationRoundName, simSpeed, onSetSpeed, simMode, onSetSimMode, autoCountdown, onStartRound, onNextRound, matchHistory, scorers, assisters, cleanSheets, seasonRatings, cardCounts, redCards, suspensions, injuries, lastRoundDiscipline, lastMatchRatings, teamForm, viewingTeam, onViewTeam, onSimulateAll, onOpenCalendar, onOpenLineupEditor, fastSimActive, fastSimStatusMsg, onCancelFastSim, isPaused, onPause, onResume, showSubPanel, forcedSubReason, liveLineup, subSelectStarter, onSelectSubStarter, onApplySub, subbedOutNames, manualSubs = [], bracketAdvance, onDismissBracketAdvance, difficulty, myDivision, otherDivision, promotionTie, isDailyChallenge, onLiveSlotPointerDown, liveDragOverKey, liveTactics, modeLabel, captainName, lastRoundResults, allRoundResults }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  // Nomes (não as chaves compostas) dos jogadores do PRÓPRIO time atualmente
  // suspensos ou machucados — usado só pra filtrar o painel de troca/cobrança
  // de pênalti na tela ao vivo, pra não deixar escalar/selecionar quem está
  // fora por disciplina/lesão mesmo depois da troca automática pré-jogo.
  const [showBracket, setShowBracket] = useState(false);
  const myUnavailableNames = useMemo(() => {
    const names = new Set();
    const prefix = `${myTeamId}::`;
    const add = obj => Object.entries(obj || {}).forEach(([k, left]) => { if (left > 0 && k.startsWith(prefix)) names.add(k.slice(prefix.length)); });
    add(suspensions);
    add(injuries);
    return names;
  }, [suspensions, injuries, myTeamId]);
  const round = fixtures[currentRound] || [];
  const um = activeUserMatch || round.find(m => m.homeId === myTeamId || m.awayId === myTeamId);
  const homeTeam = um ? leagueTeams.find(t => t.id === um.homeId) : null;
  const awayTeam = um ? leagueTeams.find(t => t.id === um.awayId) : null;
  // Label do próprio time — o histórico guarda só os nomes (homeLabel/
  // awayLabel), então é assim que dá pra saber o mando e quem foi o
  // adversário em cada partida (mesmo critério usado na tela de resultado).
  const myLabel = leagueTeams?.find(t => t.id === myTeamId)?.label || 'Meu Time';
  const roundDone = roundResults !== null;
  const clockDisplay = `${clockMinute}'`;
  const [showHistory, setShowHistory] = useState(false);
  const [showRatings, setShowRatings] = useState(false);
  // Navegação por abas (só faz sentido no Brasileirão — a Copa é mata-mata,
  // sem tabela/estatísticas de temporada pra separar; ela mantém a tela única).
  const [activeTab, setActiveTab] = useState('partida');
  // Divisão espelho (só IA) da Série A/B: existia calculada há tempos
  // (promoção/rebaixamento depende dela), mas não tinha NENHUM jeito de ver
  // — nem essa aba, nem em lugar nenhum. `myDivision` é a MINHA divisão;
  // `otherDivision.table` é sempre da outra.
  const otherDivisionLabel = myDivision === 'A' ? 'B' : 'A';
  const TABS = [
    { id: 'partida', label: 'Partida', icon: 'play', badge: isSimulating && !fastSimActive ? 'ao vivo' : null, live: true },
    { id: 'tabela', label: 'Tabela', icon: 'table' },
    { id: 'elenco', label: 'Elenco', icon: 'shirt' },
    { id: 'estatisticas', label: 'Estatísticas', icon: 'trophy' },
    ...(gameMode === 'serieab' && otherDivision ? [{ id: 'outra-serie', label: `Série ${otherDivisionLabel}`, icon: 'list' }] : []),
  ];

  // Simulação direta da Copa: em vez do overlay genérico de "Simulando…", ela
  // roda DENTRO do chaveamento — cada fase que fecha acende suas linhas e
  // preenche a fase seguinte na frente da pessoa. É o mesmo papel que o
  // calendário faz no Brasileirão, andando dia a dia.
  if (fastSimActive && gameMode === 'copa' && cupRounds.length > 0) {
    return (
      <div style={styles.card} className="card-mob">
        <CupBracketModal
          competitionName={competitionName}
          cupRounds={cupRounds} leagueTeams={leagueTeams} myTeamId={myTeamId} myTeamColor={mc}
          myTeamLogo={myTeamLogo} myTeamBadge={myTeamBadge} onViewTeam={onViewTeam}
          simActive simStatus={fastSimStatusMsg} onCancelSim={onCancelFastSim}
          onClose={() => { }}
        />
      </div>
    );
  }

  // Simulação direta em andamento — sobrepõe qualquer outra tela (Copa ou
  // Brasileirão, eliminado ou não) até chegar no fim ou o usuário cancelar.
  if (fastSimActive) {
    return (
      <div style={styles.card} className="card-mob">
        <div style={{ textAlign: 'center', padding: '54px 20px' }}>
          <div style={{ marginBottom: 16 }}><Icon name="forward" size={22} /></div>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: 19, fontWeight: 700, color: mc, marginBottom: 10, minHeight: 26 }}>
            {fastSimStatusMsg || 'Simulando...'}
          </div>
          {(gameMode === 'brasileirao' || gameMode === 'serieab') && (
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>
              Rodada {currentRound + 1} de {fixtures.length}
            </div>
          )}
          <div style={{ marginBottom: 22 }}><DifficultyBadge difficulty={difficulty} /></div>
          <div style={{ ...styles.clockPulse, margin: '0 auto' }} />
          {onCancelFastSim && (
            <button style={{ ...styles.btnGhost, marginTop: 28 }} onClick={onCancelFastSim}>Cancelar</button>
          )}
        </div>
      </div>
    );
  }

  // ── COPA DO BRASIL ──────────────────────────────────────────
  if (gameMode === 'copa') {
    const cupRound = cupRounds[cupRoundIdx] || {};
    const roundName = cupRound.name || CUP_ROUND_NAMES[cupRoundIdx] || 'Copa';
    // Final é jogo único (2 times = 1 partida) — sem jogo de volta.
    const isFinal = (cupRound.matches?.length || 0) === 1;
    const isLastCupRound = cupRoundIdx >= CUP_ROUND_NAMES.length - 1;
    const legLabel = isFinal ? 'Jogo Único' : (cupLeg === 1 ? 'Jogo de Ida' : 'Jogo de Volta');

    // Contexto do jogo de ida para exibir no leg 2
    const leg1Results = cupLeg === 2 ? (cupRound.leg1Results || []) : null;
    const userOrigIdx = cupRound.matches ? cupRound.matches.findIndex(m => m.homeId === myTeamId || m.awayId === myTeamId) : -1;
    const userLeg1 = leg1Results && userOrigIdx >= 0 ? leg1Results[userOrigIdx] : null;
    const origMatch = userOrigIdx >= 0 ? cupRound.matches[userOrigIdx] : null;

    // Rodapé comum às três telas da Copa (jogando, eliminado, eliminado com
    // resultados): estatísticas do torneio + botão que abre o chaveamento no
    // modal. O chaveamento saiu de dentro da tela porque em 5 fases ele nunca
    // coube — no modal dá pra desenhar o formato clássico inteiro.
    const cupExtras = (
      <>
        {cupRounds.length > 0 && (
          <button
            style={{ ...styles.btnGhost, width: '100%', marginTop: 14 }}
            onClick={() => setShowBracket(true)}
          >
            Ver chaveamento
          </button>
        )}
        <div style={{ marginTop: 14 }}>
          <div style={styles.sectionLabel}>Estatísticas da Copa</div>
          <SeasonStatsPanel
            scorers={scorers} assisters={assisters} cleanSheets={cleanSheets} seasonRatings={seasonRatings}
            cardCounts={cardCounts} redCards={redCards} leagueTeams={leagueTeams} myTeamId={myTeamId}
          />
        </div>
        {/* Duas portas pro mesmo chaveamento: o botão "Ver chaveamento" (a
            pessoa quis olhar) e a transição de fase (o jogo mostrou sozinho).
            A transição manda, porque é ela que tem a animação e o CTA certo. */}
        {(showBracket || bracketAdvance) && (
          <CupBracketModal
          competitionName={competitionName}
            cupRounds={cupRounds} leagueTeams={leagueTeams} myTeamId={myTeamId} myTeamColor={mc}
            myTeamLogo={myTeamLogo} myTeamBadge={myTeamBadge} onViewTeam={onViewTeam}
            advance={bracketAdvance}
            onSimulateAll={!bracketAdvance && onSimulateAll ? () => { setShowBracket(false); onSimulateAll(); } : undefined}
            onClose={bracketAdvance ? onDismissBracketAdvance : () => setShowBracket(false)}
          />
        )}
      </>
    );

    // Usuário eliminado
    if (!userInCup) {
      const elimRoundName = eliminationRoundName || roundName;

      // Quando !roundDone (fase AI sem user), mostrar botão de avançar em modo manual
      if (!roundDone) {
        return (
          <div style={styles.card} className="card-mob">
            <div style={{ textAlign: 'center', padding: '24px 0 16px' }}>
              <div style={{ marginBottom: 10 }}><Icon name="info" size={22} /></div>
              <div style={{ fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 700, marginBottom: 6 }}>Eliminado nas {elimRoundName}</div>
              <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 20 }}>O torneio continua sem você.</div>
              {simMode === 'manual' && <button style={styles.btnSmall} onClick={onStartRound}>Simular próxima fase</button>}
              {simMode === 'manual' && onSimulateAll && (
                <button style={{ ...styles.btnPrimary, background: 'var(--green)', color: '#fff', margin: '8px auto', display: 'block' }} onClick={onSimulateAll}>
                  Simular até o campeão
                </button>
              )}
              {simMode === 'auto' && autoCountdown !== null && (
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--gold-ink)' }}>Simulando em {autoCountdown}s...</div>
              )}
            </div>
            {cupExtras}
          </div>
        );
      }

      // roundDone: mostrar resultados desta fase e avançar
      const elimL2 = roundResults && userOrigIdx >= 0 ? roundResults[userOrigIdx] || { homeGoals: 0, awayGoals: 0 } : null;
      const elimIsHome = origMatch ? origMatch.homeId === myTeamId : false;
      const elimUserAgg = elimL2 && userLeg1
        ? (elimIsHome ? userLeg1.homeGoals + elimL2.awayGoals : userLeg1.awayGoals + elimL2.homeGoals) : null;
      const elimOppAgg = elimL2 && userLeg1
        ? (elimIsHome ? userLeg1.awayGoals + elimL2.homeGoals : userLeg1.homeGoals + elimL2.awayGoals) : null;

      return (
        <div style={styles.card} className="card-mob">
          <div style={{ textAlign: 'center', padding: '20px 0 10px' }}>
            <div style={{ marginBottom: 12 }}><Icon name="info" size={22} /></div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Eliminado!</div>
            <div style={{ fontSize: 14, color: 'var(--muted)', marginBottom: 6 }}>Seu time foi eliminado nas {elimRoundName}.</div>
            {elimUserAgg !== null && elimOppAgg !== null && (
              <div style={{ fontSize: 13, fontFamily: 'var(--font-mono)', color: 'var(--danger)', marginBottom: 20 }}>
                Agregado: {elimUserAgg} x {elimOppAgg}
              </div>
            )}
            {simMode === 'manual' && <button style={styles.btnSmall} onClick={onNextRound}>Ver campeão</button>}
            {simMode === 'manual' && onSimulateAll && (
              <button style={{ ...styles.btnPrimary, background: 'var(--green)', color: '#fff', margin: '8px auto', display: 'block' }} onClick={onSimulateAll}>
                Simular até o campeão
              </button>
            )}
            {simMode === 'auto' && autoCountdown !== null && (
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--gold-ink)' }}>Avancando em {autoCountdown}s...</div>
            )}
          </div>
          {roundResults && cupRound.matches && leg1Results && (
            <div style={styles.otherMatchesBox}>
              <div style={styles.sectionLabel}>Agregado — {roundName}</div>
              {cupRound.matches.map((origM, i) => {
                const l1 = leg1Results[i] || { homeGoals: 0, awayGoals: 0 };
                const l2 = roundResults[i] || { homeGoals: 0, awayGoals: 0 };
                const aggHome = l1.homeGoals + l2.awayGoals;
                const aggAway = l1.awayGoals + l2.homeGoals;
                const h = leagueTeams.find(t => t.id === origM.homeId);
                const a = leagueTeams.find(t => t.id === origM.awayId);
                const hw = aggHome > aggAway;
                const aw = aggAway > aggHome;
                const isUserRow = origM.homeId === myTeamId || origM.awayId === myTeamId;
                return (
                  <div key={i} style={{ ...styles.otherMatchRow, background: isUserRow ? 'rgba(178,59,59,0.1)' : undefined }}>
                    <span style={{ ...styles.otherTeam, fontWeight: hw ? 700 : 400, color: hw ? 'var(--success)' : undefined }}>{h?.label}</span>
                    <span style={styles.otherScore}>{aggHome} - {aggAway}</span>
                    <span style={{ ...styles.otherTeam, textAlign: 'left', fontWeight: aw ? 700 : 400, color: aw ? 'var(--success)' : undefined }}>{a?.label}</span>
                  </div>
                );
              })}
            </div>
          )}
          {cupExtras}
        </div>
      );
    }

    return (
      <div style={styles.card} className="card-mob">
        <div style={styles.draftTopRow}>
          <div>
            <div style={styles.eyebrow}>Copa do Brasil · {legLabel}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
              <span style={{ fontFamily: 'var(--font-serif)', fontSize: 18, fontWeight: 700 }}>{roundName}</span>
              <DifficultyBadge difficulty={difficulty} />
            </div>
          </div>
          {onOpenLineupEditor && userInCup && (
            <button type="button" className="lg-btn" onClick={onOpenLineupEditor} title="Trocar titular por reserva, posições, formação e capitão para o próximo jogo"><Icon name="list" size={16} />Escalação</button>
          )}
          {roundDone && userInCup && simMode === 'manual' && (
            <button style={{ ...styles.btnSmall, background: mc, color: '#fff' }} onClick={onNextRound}>
              {isFinal ? 'Ver campeão →' : (isLastCupRound && cupLeg === 2 ? 'Ver campeão →' : cupLeg === 1 ? 'Jogo de Volta →' : 'Próxima fase →')}
            </button>
          )}
          {roundDone && userInCup && simMode === 'auto' && autoCountdown !== null && (
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: mc }}>
              Avançando em {autoCountdown}s…
            </div>
          )}
        </div>

        {/* Contexto do jogo de ida + agregado ao vivo quando estamos no jogo de volta */}
        {cupLeg === 2 && userLeg1 && origMatch && um && (() => {
          const myLeg1 = origMatch.homeId === myTeamId ? userLeg1.homeGoals : userLeg1.awayGoals;
          const oppLeg1 = origMatch.homeId === myTeamId ? userLeg1.awayGoals : userLeg1.homeGoals;
          // Placar ao vivo do jogo de volta (não o resultado final salvo em roundResults,
          // que só existe depois que a partida termina) — soma ao 1º jogo pra dar o
          // agregado em tempo real, minuto a minuto.
          const isUserHomeLeg2 = um.homeId === myTeamId;
          const myLeg2Live = isUserHomeLeg2 ? liveScore.home : liveScore.away;
          const oppLeg2Live = isUserHomeLeg2 ? liveScore.away : liveScore.home;
          const myAggLive = myLeg1 + myLeg2Live;
          const oppAggLive = oppLeg1 + oppLeg2Live;
          return (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, padding: '8px 14px', background: 'var(--surface-2)', borderRadius: 10, marginBottom: 12, fontSize: 12, flexWrap: 'wrap' }}>
              <span style={{ opacity: 0.55 }}>1º jogo:</span>
              <span style={{ fontWeight: 700, fontFamily: 'monospace', color: 'var(--ink)' }}>{myLeg1} × {oppLeg1}</span>
              <span style={{ opacity: 0.4 }}>·</span>
              <span style={{ opacity: 0.55 }}>Agregado:</span>
              <span style={{ fontWeight: 700, fontFamily: 'monospace', color: myAggLive > oppAggLive ? 'var(--success)' : myAggLive < oppAggLive ? 'var(--danger)' : mc }}>{myAggLive} × {oppAggLive}</span>
            </div>
          );
        })()}

        <LiveMatchBox
          um={um} homeTeam={homeTeam} awayTeam={awayTeam}
          myTeamId={myTeamId} myTeamBadge={myTeamBadge} myTeamLogo={myTeamLogo} mc={mc}
          liveScore={liveScore} clockDisplay={clockDisplay}
          isSimulating={isSimulating} roundDone={roundDone}
          liveEvents={liveEvents} simSpeed={simSpeed}
          onSetSpeed={onSetSpeed} simMode={simMode} onSetSimMode={onSetSimMode}
          autoCountdown={autoCountdown} onStartRound={onStartRound}
          roundLabel={`Jogar — ${roundName} (${legLabel})`}
          phaseLabel={`${roundName} · ${legLabel}`}
          isPaused={isPaused} onPause={onPause} onResume={onResume}
          showSubPanel={showSubPanel} forcedSubReason={forcedSubReason} liveLineup={liveLineup}
          subSelectStarter={subSelectStarter}
          onSelectSubStarter={onSelectSubStarter}
          onApplySub={onApplySub} subbedOutNames={subbedOutNames} manualSubs={manualSubs} myTeamColor={myTeamColor} onSimulateAll={onSimulateAll} pitchSlots={pitchSlots}
          myUnavailableNames={myUnavailableNames} onViewTeam={onViewTeam}
          onLiveSlotPointerDown={onLiveSlotPointerDown} liveDragOverKey={liveDragOverKey} liveTactics={liveTactics}
        />

        {/* Placar agregado após jogo de volta */}
        {roundDone && cupLeg === 2 && userLeg1 && origMatch && roundResults && (() => {
          const l2 = roundResults[userOrigIdx] || { homeGoals: 0, awayGoals: 0 };
          const isUserHome = origMatch.homeId === myTeamId;
          const userAgg = isUserHome ? (userLeg1.homeGoals + l2.awayGoals) : (userLeg1.awayGoals + l2.homeGoals);
          const oppAgg = isUserHome ? (userLeg1.awayGoals + l2.homeGoals) : (userLeg1.homeGoals + l2.awayGoals);
          return (
            <div style={{ textAlign: 'center', padding: '10px 0 4px', fontSize: 13 }}>
              <span style={{ opacity: 0.55, marginRight: 8 }}>Placar agregado:</span>
              <span style={{ fontWeight: 700, fontFamily: 'monospace', fontSize: 16, color: userAgg > oppAgg ? 'var(--success)' : userAgg < oppAgg ? 'var(--danger)' : mc }}>
                {userAgg} × {oppAgg}
              </span>
              {userAgg > oppAgg && <span style={{ marginLeft: 8, color: 'var(--success)', fontSize: 12 }}>Classificado</span>}
              {userAgg < oppAgg && <span style={{ marginLeft: 8, color: 'var(--danger)', fontSize: 12 }}>Eliminado</span>}
              {userAgg === oppAgg && <span style={{ marginLeft: 8, color: 'var(--muted)', fontSize: 12 }}>Pênaltis</span>}
            </div>
          );
        })()}

        {roundDone && (
          <div style={styles.otherMatchesBox}>
            <div style={styles.sectionLabel}>
              {cupLeg === 2 ? `Agregado — ${roundName}` : `Outros jogos — ${roundName} · Jogo de Ida`}
            </div>
            {cupLeg === 2 && cupRound.matches && leg1Results
              ? cupRound.matches
                .map((origM, i) => ({ origM, i }))
                .filter(({ origM }) => origM.homeId !== myTeamId && origM.awayId !== myTeamId)
                .map(({ origM, i }) => {
                  const l1 = leg1Results[i] || { homeGoals: 0, awayGoals: 0 };
                  const l2 = roundResults[i] || { homeGoals: 0, awayGoals: 0 };
                  const aggHome = l1.homeGoals + l2.awayGoals;
                  const aggAway = l1.awayGoals + l2.homeGoals;
                  const h = leagueTeams.find(t => t.id === origM.homeId);
                  const a = leagueTeams.find(t => t.id === origM.awayId);
                  const winH = aggHome > aggAway, winA = aggAway > aggHome;
                  return (
                    <div key={i} style={styles.otherMatchRow}>
                      <span style={{ ...styles.otherTeam, fontWeight: winH ? 700 : 400, color: winH ? 'var(--success)' : undefined }}>{h?.label}</span>
                      <span style={styles.otherScore}>{aggHome} – {aggAway}</span>
                      <span style={{ ...styles.otherTeam, textAlign: 'left', fontWeight: winA ? 700 : 400, color: winA ? 'var(--success)' : undefined }}>{a?.label}</span>
                    </div>
                  );
                })
              : roundResults.filter(r => r.homeId !== myTeamId && r.awayId !== myTeamId).map((r, i) => {
                const h = leagueTeams.find(t => t.id === r.homeId);
                const a = leagueTeams.find(t => t.id === r.awayId);
                const winH = r.homeGoals > r.awayGoals, winA = r.awayGoals > r.homeGoals;
                return (
                  <div key={i} style={styles.otherMatchRow}>
                    <span style={{ ...styles.otherTeam, fontWeight: winH ? 700 : 400, color: winH ? 'var(--success)' : undefined }}>{h?.label}</span>
                    <span style={styles.otherScore}>{r.homeGoals} – {r.awayGoals}</span>
                    <span style={{ ...styles.otherTeam, textAlign: 'left', fontWeight: winA ? 700 : 400, color: winA ? 'var(--success)' : undefined }}>{a?.label}</span>
                  </div>
                );
              })
            }
          </div>
        )}

        {/* Pênaltis */}
        {roundDone && cupLeg === 2 && (() => {
          const penRes = cupRound.penaltyResults || [];
          if (!penRes.length) return null;
          return (
            <div style={{ marginTop: 12, padding: '10px 14px', background: 'var(--surface)', borderRadius: 10 }}>
              <div style={styles.sectionLabel}>Pênaltis</div>
              {penRes.map((pr, pi) => {
                const hTeam = leagueTeams.find(t => t.id === cupRound.matches[pr.matchIdx]?.homeId);
                const aTeam = leagueTeams.find(t => t.id === cupRound.matches[pr.matchIdx]?.awayId);
                return (
                  <div key={pi} style={{ marginBottom: 8 }}>
                    <div style={{ fontSize: 12, color: 'var(--ink-2)', marginBottom: 4 }}>{hTeam?.label} {pr.goalsA} x {pr.goalsB} {aTeam?.label}</div>
                    <div style={{ fontFamily: 'monospace', fontSize: 12 }}>{hTeam?.label}: {pr.kicks.map(k => k.a ? 'O' : 'X').join(' ')}</div>
                    <div style={{ fontFamily: 'monospace', fontSize: 12 }}>{aTeam?.label}: {pr.kicks.filter(k => k.b != null).map(k => k.b ? 'O' : 'X').join(' ')}</div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {cupExtras}
      </div>
    );
  }

  // ── BRASILEIRÃO ─────────────────────────────────────────────
  const totalRounds = fixtures.length;
  // Série A/B pode ter 39 ou 40 "rodadas" quando o jogador cai no mata-mata
  // de acesso (2 rodadas extras anexadas no fim) — sem tratar isso à parte,
  // a última rodada regular mostraria "Rodada 38 de 40" (confuso) em vez de
  // avisar que virou mata-mata.
  const inPromotionTie = gameMode === 'serieab' && promotionTie?.leg;
  const regularRounds = gameMode === 'serieab' ? 38 : totalRounds;
  // A última rodada regular pode levar direto pro resultado OU pro jogo de
  // ida do mata-mata — só se sabe depois que ela termina de verdade (a
  // colocação final decide). O rótulo do botão assume "resultado final" nos
  // dois casos; quem cai no mata-mata vê a rodada seguinte já anunciada como
  // tal, então o desencontro dura só um clique.
  const isFinalRegularRound = !inPromotionTie && currentRound + 1 >= regularRounds;
  const isFinalPlayoffLeg = inPromotionTie && promotionTie.leg === 2;
  const isLastRound = isFinalRegularRound || isFinalPlayoffLeg;

  // ── Aba Partida (fase 3): dados prontos para o MatchTab ──
  const matchStatus = isSimulating ? (isPaused ? 'paused' : 'live') : roundDone ? 'done' : 'pre';
  const tableNow = leagueTable || [];
  const posNow = positionsOf(tableNow);
  const splitLabel = (label = '') => {
    const { baseName, achievement } = parseTeamLabel(label || '');
    return { name: baseName, conquest: achievement };
  };
  const matchSide = (t) => {
    const mine = t.id === myTeamId;
    const row = tableNow.find(r => r.id === t.id);
    const pos = posNow.get(t.id);
    const { name, conquest } = splitLabel(t.label);
    const situ = row && row.pj > 0 ? `${pos}º · ${row.pts} pts` : null;
    return {
      id: t.id, raw: t, mine, label: mine ? t.label : name,
      logo: mine ? myTeamLogo : t.clubLogo, badge: mine ? myTeamBadge : null,
      color: mine ? mc : (t.colors?.p || t.color || '#0D3A29'),
      sub: [mine ? 'Seu time' : conquest, situ].filter(Boolean).join(' · ') || ' ',
      form: teamForm?.[t.id] || [],
    };
  };
  const matchProbs = homeTeam && awayTeam && typeof homeTeam.ovr === 'number' && typeof awayTeam.ovr === 'number'
    ? matchOutcomeProbabilities(homeTeam, awayTeam) : null;
  const smallTeam = (id) => {
    const t = leagueTeams.find(x => x.id === id);
    const mine = id === myTeamId;
    return { label: mine ? (t?.label || myLabel) : splitLabel(t?.label).name, logo: mine ? myTeamLogo : t?.clubLogo, badge: mine ? myTeamBadge : null, color: mine ? mc : (t?.colors?.p || t?.color || '#0D3A29') };
  };
  const otherGames = (roundDone ? roundResults : round)
    .filter(m => m.homeId !== myTeamId && m.awayId !== myTeamId)
    .map((m, i) => ({ key: `${m.homeId}-${m.awayId}-${i}`, home: smallTeam(m.homeId), away: smallTeam(m.awayId), score: roundDone ? { h: m.homeGoals, a: m.awayGoals } : null }));
  // Tabela ao vivo: só o placar parcial do MEU jogo entra durante a partida
  // (os outros jogos só têm resultado no apito final). Movimento = posição
  // antes desta rodada (ou da última, antes de começar).
  let mtTable = tableNow;
  let mtPrev = null;
  const myPj = tableNow.find(r => r.id === myTeamId)?.pj ?? 0;
  if (matchStatus === 'live' || matchStatus === 'paused') {
    if (um) mtTable = applyResults(tableNow, [{ homeId: um.homeId, awayId: um.awayId, homeGoals: liveScore.home, awayGoals: liveScore.away }]);
    mtPrev = positionsOf(tableNow);
  } else if (matchStatus === 'done' && roundResults) {
    const includesRound = myPj >= currentRound + 1;
    if (includesRound) mtPrev = positionsOf(revertResults(tableNow, roundResults));
    else { mtTable = applyResults(tableNow, roundResults); mtPrev = positionsOf(tableNow); }
  } else if (lastRoundResults && myPj >= currentRound && currentRound > 0) {
    mtPrev = positionsOf(revertResults(tableNow, lastRoundResults));
  }
  const tableDivision = gameMode === 'serieab' ? myDivision : 'A';
  // ── Abas Tabela / Série B (fase 4) ──
  const playedRounds = Math.min(myPj, regularRounds);
  let standingsPrev = null;
  if (roundDone && roundResults && myPj >= currentRound + 1) standingsPrev = positionsOf(revertResults(tableNow, roundResults));
  else if (!roundDone && lastRoundResults && currentRound > 0 && myPj >= currentRound) standingsPrev = positionsOf(revertResults(tableNow, lastRoundResults));
  const crestOf = (id, size) => {
    if (id === myTeamId) return <ClubCrest logo={myTeamLogo} badge={myTeamBadge} name={myLabel} color={mc} size={size} />;
    const t = leagueTeams.find(x => x.id === id) || otherDivision?.teams?.find(x => x.id === id) || otherDivision?.table?.find(x => x.id === id);
    return <ClubCrest logo={t?.clubLogo} name={t?.label || ''} color={t?.colors?.p || t?.color || '#0D3A29'} size={size} />;
  };
  const matchLiveTable = mtTable.length > 0 && !isDailyChallenge && !inPromotionTie ? {
    title: matchStatus === 'live' || matchStatus === 'paused' ? 'Tabela ao vivo' : 'Classificação',
    myId: myTeamId,
    note: matchStatus === 'live' || matchStatus === 'paused' ? 'Com o placar parcial do seu jogo; os outros jogos entram no apito final.' : null,
    rows: compactRows(mtTable, myTeamId).map(r => r.gap ? r : ({
      ...r,
      label: r.row.id === myTeamId ? (r.row.label || myLabel) : splitLabel(leagueTeams.find(t => t.id === r.row.id)?.label || r.row.label).name,
      move: mtPrev && mtPrev.get(r.row.id) ? mtPrev.get(r.row.id) - r.pos : 0,
      zone: standingsZoneFor(tableDivision, r.pos, mtTable.length),
    })),
  } : null;
  const partidaExtras = (
<>
            {(() => {
              const prefix = `${myTeamId}::`;
              const desfalques = [
                ...Object.entries(suspensions || {}).filter(([k, left]) => left > 0 && k.startsWith(prefix)).map(([k]) => ({ name: k.slice(prefix.length), reason: 'suspenso' })),
                ...Object.entries(injuries || {}).filter(([k, left]) => left > 0 && k.startsWith(prefix)).map(([k]) => ({ name: k.slice(prefix.length), reason: 'lesionado' })),
              ];
              if (desfalques.length === 0) return null;
              const hasInjury = desfalques.some(d => d.reason === 'lesionado');
              return (
                <section className="lg-card lg-out">
                  <div className="lg-ch"><h3>Desfalques</h3>{hasInjury && <span className="lg-small">boletim de {MEDICAL_CHIEF_NAME}</span>}</div>
                  {desfalques.map((d, i) => (
                    <div key={`${d.name}-${i}`} className="lg-out-r"><b>{d.name}</b><span className={`lg-out-t${d.reason === 'lesionado' ? ' lg-out-inj' : ''}`}>{d.reason}</span></div>
                  ))}
                </section>
              );
            })()}
  
            {lastMatchRatings?.length > 0 && (
              <section className="lg-card">
                <button type="button" className="lg-acc" aria-expanded={showRatings} onClick={() => setShowRatings(s => !s)}>
                  <h3>Notas da última partida</h3><Icon name={showRatings ? 'chevronDown' : 'chevronRight'} size={16} />
                </button>
                {showRatings && (
                  <div className="lg-acc-b" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                    {[activeUserMatch?.homeId, activeUserMatch?.awayId].map((tid, side) => (
                      <div key={side}>
                        {[...lastMatchRatings].filter(r => r.teamId === tid).sort((a, b) => b.rating - a.rating).map((r, i) => (
                          <div key={`${r.name}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, padding: '3px 0', borderBottom: '1px solid var(--line)' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                            <span style={{
                              fontFamily: 'var(--font-mono)', fontWeight: 700, flexShrink: 0,
                              color: r.rating >= 7.5 ? 'var(--success)' : r.rating < 5.5 ? 'var(--danger)' : 'var(--ink)',
                            }}>{r.rating.toFixed(1)}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
  
            {/* Historico de partidas */}
            {matchHistory && matchHistory.length > 0 && (
              <section className="lg-card">
                <button type="button" className="lg-acc" aria-expanded={showHistory} onClick={() => setShowHistory(h => !h)}>
                  <h3>Histórico</h3><span className="lg-small">{matchHistory.length} partida{matchHistory.length !== 1 ? 's' : ''}</span><Icon name={showHistory ? 'chevronDown' : 'chevronRight'} size={16} />
                </button>
                {showHistory && (
                  <div className="lg-acc-b" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {/* Uma linha por partida do usuário: rodada, selo V/D/E, mando
                    (vs = casa, @ = fora), adversário e placar. Só o adversário
                    aparece — o outro time é sempre o do usuário, e mostrar os
                    dois nomes era justamente o que estourava a largura e
                    quebrava a linha (o grid de 3 colunas recebia 4 filhos). */}
                    {[...matchHistory].reverse().map((m, i) => {
                      const isHome = m.homeLabel === myLabel;
                      const gf = isHome ? m.hg : m.ag;
                      const ga = isHome ? m.ag : m.hg;
                      const res = gf > ga ? 'V' : gf < ga ? 'D' : 'E';
                      const opponent = isHome ? m.awayLabel : m.homeLabel;
                      return (
                        <div key={i} style={{
                          display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px',
                          borderRadius: 8, background: 'var(--surface)',
                          border: `1px solid ${hexToRgba(RESULT_COLORS[res], 0.28)}`, fontSize: 12.5,
                        }}>
                          <span style={{ fontSize: 9.5, color: 'var(--muted)', fontFamily: 'var(--font-mono)', width: 30, flexShrink: 0 }}>
                            {m.gameMode === 'copa' ? (m.legLabel || '').slice(0, 5) : `R${m.round}`}
                          </span>
                          <span style={{
                            width: 20, height: 20, borderRadius: '50%', flexShrink: 0,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: RESULT_COLORS[res], color: 'var(--ink)', fontSize: 11, fontWeight: 800,
                          }}>{res}</span>
                          <span style={{ fontSize: 10, color: 'var(--muted)', width: 16, flexShrink: 0, textAlign: 'center' }}>{isHome ? 'vs' : '@'}</span>
                          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{opponent}</span>
                          <span style={{
                            fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 13, flexShrink: 0,
                            color: RESULT_COLORS[res] === RESULT_COLORS.E ? 'var(--ink)' : RESULT_COLORS[res],
                          }}>{gf}-{ga}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </>
  );

  // Cabeçalho da liga (fase 2 do redesenho, liga-partida-mockup.html)
  const myRowIdx = (leagueTable || []).findIndex(r => r.id === myTeamId);
  const myRow = myRowIdx >= 0 ? leagueTable[myRowIdx] : null;
  const diffKey = singleMatchLabels ? null : isDailyChallenge ? 'lendario' : difficulty;
  const diffLevel = DIFFICULTY_LEVELS[diffKey];
  const diffUi = DIFFICULTY_UI[diffKey];
  const dailyOpp = isDailyChallenge ? leagueTeams.find(t => t.id !== myTeamId)?.label : null;
  const leagueEyebrow = singleMatchLabels ? singleMatchLabels.eyebrow : isDailyChallenge
    ? 'Supercopa do dia · jogo único'
    : `${modeLabel || 'Brasileirão Lendário'} · ${inPromotionTie ? 'Mata-mata de acesso' : `Série ${gameMode === 'serieab' ? myDivision : 'A'}`}`;
  const leagueTitle = singleMatchLabels ? singleMatchLabels.title : isDailyChallenge
    ? 'Supercopa do Brasil'
    : inPromotionTie
      ? (promotionTie.leg === 1 ? 'Jogo de ida' : 'Jogo de volta')
      : `Rodada ${currentRound + 1} de ${regularRounds}`;
  const headerTags = [];
  if (isDailyChallenge) headerTags.push({ label: `${myLabel} × ${dailyOpp || (singleMatchLabels ? 'seu amigo' : 'time lendário de hoje')}`, tone: 'ok' });
  else if (inPromotionTie) headerTags.push({ label: `${myLabel} × ${promotionTie.opponentLabel}`, tone: 'ok' });
  else if (myRow && myRow.pj > 0) headerTags.push({ label: `${myLabel} · ${myRowIdx + 1}º · ${myRow.pts} pts`, tone: 'ok' });
  else headerTags.push({ label: myLabel, tone: 'ok' });
  if (diffLevel && diffUi) headerTags.push({ label: `${diffLevel.short} ${diffUi.mult}`, title: `Dificuldade ${diffLevel.label}: campanha vale ${diffUi.mult} no ranking. ${diffLevel.desc}` });
  if (captainName) headerTags.push({ label: `Capitão: ${captainName}`, tone: 'gold', title: 'O capitão joga com +2 de OVR' });

  return (
    <div style={styles.card} className="card-mob">
      <LeagueHeader
        crest={<ClubCrest logo={myTeamLogo} badge={myTeamBadge} name={myLabel} color={mc} size={58} frame scale={0.7} frameRadius={16} />}
        eyebrow={leagueEyebrow}
        title={leagueTitle}
        tags={headerTags}
        actions={(
          <>
            {onOpenCalendar && (
              <button type="button" className="lg-btn" onClick={onOpenCalendar}><Icon name="calendar" size={16} />Calendário</button>
            )}
            {onOpenLineupEditor && (
              <button type="button" className="lg-btn" onClick={onOpenLineupEditor} title="Trocar titular por reserva para a próxima rodada; sem jogo ao vivo, dá para usar o elenco todo"><Icon name="list" size={16} />Escalação</button>
            )}
            {roundDone && simMode === 'manual' && (
              <button type="button" className="lg-btn lg-btn-pri" onClick={onNextRound}>
                {isLastRound ? 'Ver resultado final' : inPromotionTie ? 'Jogo de volta' : 'Próxima rodada'}<Icon name="arrowRight" size={16} />
              </button>
            )}
            {roundDone && simMode === 'auto' && autoCountdown !== null && (
              <span className="lg-countdown" role="status">
                {isLastRound ? <>Revelando o campeão em <b>{autoCountdown}s</b></> : <>Avançando em <b>{autoCountdown}s</b></>}
              </span>
            )}
          </>
        )}
        tabs={TABS}
        activeTab={activeTab}
        onTab={setActiveTab}
      />

      <div id="lg-panel" role="tabpanel" aria-labelledby={`lg-tab-${activeTab}`}>
      <div style={{ minWidth: 0 }}>
      {activeTab === 'partida' && um && homeTeam && awayTeam && (
        <MatchTab
          roundNumber={currentRound + 1}
          venueText={[CLUB_STADIUMS[homeTeam.club], um.homeId === myTeamId ? 'você em casa' : 'você fora'].filter(Boolean).join(' · ')}
          isClassic={isRivalryMatch(homeTeam.club, awayTeam.club)}
          home={matchSide(homeTeam)}
          away={matchSide(awayTeam)}
          status={matchStatus}
          score={liveScore}
          minute={clockMinute}
          events={liveEvents}
          probs={matchProbs}
          simMode={simMode} onSetSimMode={onSetSimMode}
          simSpeed={simSpeed} onSetSpeed={onSetSpeed}
          onPause={onPause} onResume={onResume}
          onStart={onStartRound} startLabel={`Jogar rodada ${currentRound + 1}`}
          autoCountdown={autoCountdown}
          onSimulateAll={onSimulateAll}
          onViewTeam={onViewTeam}
          subsLeft={MAX_SUBS - manualSubs.length}
          subPanel={showSubPanel && liveLineup ? (
            <LiveSubPanel
              myTeamId={myTeamId} liveEvents={liveEvents} forcedSubReason={forcedSubReason} liveLineup={liveLineup}
              onApplySub={onApplySub} onResume={onResume}
              subbedOutNames={subbedOutNames} manualSubs={manualSubs} minute={clockMinute} myTeamColor={myTeamColor} pitchSlots={pitchSlots} myUnavailableNames={myUnavailableNames}
              onLiveSlotPointerDown={onLiveSlotPointerDown} liveDragOverKey={liveDragOverKey} liveTactics={liveTactics}
              header={(() => {
                const h = matchSide(homeTeam), a = matchSide(awayTeam);
                const cr = (t) => <ClubCrest logo={t.logo} badge={t.badge} name={t.label} color={t.color} size={28} />;
                return { eyebrow: `Rodada ${currentRound + 1}`, home: { name: h.label, crest: cr(h) }, away: { name: a.label, crest: cr(a) }, score: liveScore };
              })()}
            />
          ) : null}
          otherGames={otherGames}
          otherNote={roundDone ? 'Final' : isSimulating ? 'placares no apito final' : `Rodada ${currentRound + 1}`}
          liveTable={matchLiveTable}
          onOpenTable={() => setActiveTab('tabela')}
        >
          {partidaExtras}
        </MatchTab>
      )}

      {activeTab === 'tabela' && (
        <TableTab
          eyebrow={`${modeLabel || 'Brasileirão Lendário'} · Série ${tableDivision} · ${playedRounds} de ${regularRounds} rodadas`}
          title="Classificação"
          rows={leagueTable}
          division={tableDivision}
          myId={myTeamId}
          prevPositions={standingsPrev}
          formOf={(id) => teamForm?.[id] || null}
          crestOf={crestOf}
          nextGameOf={(id) => nextGameIn(fixtures, roundDone ? currentRound + 1 : currentRound, id, (oid) => leagueTeams.find(t => t.id === oid)?.label)}
          teamOf={(id) => leagueTeams.find(t => t.id === id)}
          onViewTeam={onViewTeam}
          criteria="Critérios: pontos, saldo, gols pró"
        />
      )}

      {activeTab === 'outra-serie' && otherDivision && (
        <TableTab
          eyebrow={`Série ${otherDivisionLabel} · ${Math.min(otherDivision.round, otherDivision.fixtures.length)} de ${otherDivision.fixtures.length} rodadas`}
          title={`Série ${otherDivisionLabel}`}
          note={`Só times da IA disputando em paralelo. Quando a temporada acabar, quem sobe ou desce daqui também conta para a sua Série ${myDivision} do ano que vem.`}
          rows={otherDivision.table}
          division={otherDivisionLabel}
          myId={null}
          prevPositions={null}
          formOf={null}
          crestOf={crestOf}
          nextGameOf={(id) => nextGameIn(otherDivision.fixtures, otherDivision.round, id, (oid) => otherDivision.teams?.find(t => t.id === oid)?.label || otherDivision.table.find(t => t.id === oid)?.label)}
          teamOf={(id) => otherDivision.teams?.find(t => t.id === id)}
          onViewTeam={onViewTeam}
          criteria="Critérios: pontos, vitórias, saldo, gols pró"
        />
      )}

      {activeTab === 'elenco' && (() => {
        const myTeam = leagueTeams.find(t => t.id === myTeamId);
        // Titulares já com a troca automática de suspensos/lesionados
        // (getEligibleRoster), igual à simulação da rodada (teamsForRound).
        const { starters, bench, unavailable } = buildSquadView(myTeam, suspensions, injuries);
        // p.pos é a lista de posições que o jogador PODE jogar; a posição em
        // que ele joga vem da vaga (slotKey) do draft, ignorando vagas de banco
        // (um reserva promovido mantém o slotKey "benchN").
        const assignedPosOf = (p) => pitchSlots.find(s => s.key === p.slotKey && !s.isBench)?.realPos || null;
        const statsOf = (p) => {
          const k = playerKey(myTeamId, p.name);
          const r = seasonRatings?.[k];
          return { j: r?.count || 0, g: scorers?.[k]?.goals || 0, a: assisters?.[k]?.assists || 0, avg: r?.count ? r.sum / r.count : null };
        };
        return (
          <SquadTab
            starters={starters} bench={bench} unavailable={unavailable}
            assignedPosOf={assignedPosOf} statsOf={statsOf} hasStats
          />
        );
      })()}

      {activeTab === 'estatisticas' && (
        <StatsTab
          scorers={scorers} assisters={assisters} cleanSheets={cleanSheets} seasonRatings={seasonRatings}
          cardCounts={cardCounts} redCards={redCards}
          table={leagueTable} results={allRoundResults ? Object.values(allRoundResults).flat() : []}
          myId={myTeamId} myLabel={myLabel} playedRounds={playedRounds}
          teamLabelOf={(id) => leagueTeams.find(t => t.id === id)?.label}
          crestOf={crestOf}
        />
      )}

      </div>
      </div>
    </div>
  );
}

// ============================================================
// RESULTADO FINAL
// ============================================================
function getMostCommonClub(players = []) {
  const counts = {};
  for (const p of players) { if (p.club) counts[p.club] = (counts[p.club] || 0) + 1; }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

// Botão de compartilhar o card de resultado (src/components/share) com o
// evento de analytics do jogo.
function ShareResultButton({ cardData }) {
  return (
    <ShareCardButton
      cardData={cardData}
      onShared={(outcome) => trackEvent('share', { method: 'result_card', outcome })}
      style={{ width: '100%', marginTop: 10 }}
    />
  );
}

// Carrega o script da API de verdade do YouTube uma única vez por sessão
// (mesmo que vários AnthemPlayer sejam montados ao longo do jogo — Copa e
// Brasileirão podem terminar na mesma sessão). `window.onYouTubeIframeAPIReady`
// é o callback que a própria API do YouTube chama sozinha quando carrega.
let _ytApiPromise = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (_ytApiPromise) return _ytApiPromise;
  _ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(tag);
  });
  return _ytApiPromise;
}

// Antes disso era um <iframe src="...&autoplay=1"> cru, sem mute — e por
// isso NENHUM áudio via YouTube tocava de verdade neste jogo: testado
// direto, os 18 hinos ficavam parados em t=0.00 (paused=true). Navegador
// nenhum autoriza autoplay COM SOM num iframe de terceiro sem gesto do
// usuário; a barrinha animada "tocando" era só estado local do React, não
// refletia áudio nenhum saindo da caixa. O único jeito de tocar som de
// verdade é: 1) autoplay MUDO (isso sim é permitido sempre) via API de
// verdade do YouTube (não dá pra silenciar um iframe cru depois de
// carregado, só via API), e 2) um clique real da pessoa pra desmutar — o
// clique É o gesto que libera o som.
//
// Um hook só, usado pelos TRÊS lugares que tocam áudio via YouTube no jogo
// (hino do campeão, hino no painel de áudio ambiente, link personalizado no
// mesmo painel) — os três tinham exatamente esse bug, cada um com seu
// próprio <iframe> cru.
function useMutedAutoplayYouTube(videoId) {
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  // 'loading' | 'ready' | 'error' — 'error' cobre tanto vídeo removido
  // quanto incorporação desativada pelo dono.
  const [status, setStatus] = useState('loading');
  const [muted, setMuted] = useState(true);
  const [userPaused, setUserPaused] = useState(false);

  useEffect(() => {
    setStatus('loading');
    setMuted(true);
    setUserPaused(false);
    if (!videoId) return;
    let cancelled = false;
    let player = null;
    loadYouTubeApi().then((YT) => {
      if (cancelled || !containerRef.current) return;
      player = new YT.Player(containerRef.current, {
        videoId,
        playerVars: { autoplay: 1, mute: 1, controls: 0, playsinline: 1 },
        events: {
          onReady: (e) => { e.target.playVideo(); setStatus('ready'); },
          onError: () => setStatus('error'),
        },
      });
      playerRef.current = player;
    });
    return () => {
      cancelled = true;
      try { player?.destroy(); } catch { }
      playerRef.current = null;
    };
  }, [videoId]);

  const activate = () => {
    try { playerRef.current?.unMute(); playerRef.current?.setVolume(100); } catch { }
    setMuted(false);
  };
  const togglePause = () => {
    try { userPaused ? playerRef.current?.playVideo() : playerRef.current?.pauseVideo(); } catch { }
    setUserPaused(p => !p);
  };

  return { containerRef, status, muted, userPaused, activate, togglePause, playing: status === 'ready' && !userPaused };
}

function AnthemPlayer({ club }) {
  const videoId = CLUB_ANTHEMS[club];
  const { containerRef, status, muted, activate, togglePause, playing } = useMutedAutoplayYouTube(videoId);

  if (!videoId || status === 'error') return null;
  return (
    <div style={{ marginTop: 24, borderRadius: 12, border: '1px solid var(--gold)', background: 'var(--surface)', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 14 }}>
      {/* Player de verdade, escondido — só áudio */}
      <div style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0, pointerEvents: 'none' }}>
        <div ref={containerRef} />
      </div>

      {/* Indicador visual */}
      <div style={{ }}><Icon name="sound" size={22} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--gold-ink)' }}>Hino do Campeão</div>
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>{club}{playing && muted ? ' · mudo até você ativar o som' : ''}</div>
        {playing && (
          <div style={{ display: 'flex', gap: 3, marginTop: 6, alignItems: 'flex-end', height: 16 }}>
            {[8, 14, 10, 16, 6, 12, 10, 14, 8].map((h, i) => (
              <div key={i} style={{ width: 3, height: h, borderRadius: 2, background: 'var(--gold)', animation: `pulse ${0.6 + i * 0.1}s ease-in-out infinite alternate`, opacity: muted ? 0.35 : 0.8 }} />
            ))}
          </div>
        )}
      </div>
      {/* Enquanto está mudo, "ativar som" é a ação que importa — é o clique
          que os navegadores exigem pra liberar áudio. Só depois disso faz
          sentido oferecer pausar/retomar. */}
      {status === 'ready' && muted && playing ? (
        <button
          onClick={activate}
          style={{ background: 'rgba(194,154,69,0.15)', border: '1px solid var(--gold)', borderRadius: 8, color: 'var(--gold-ink)', cursor: 'pointer', padding: '6px 14px', fontSize: 13, fontWeight: 700 }}
        >
          Ativar som
        </button>
      ) : status === 'ready' && (
        <button
          onClick={togglePause}
          style={{ background: playing ? 'rgba(194,154,69,0.15)' : 'var(--surface)', border: `1px solid ${playing ? 'var(--gold)' : 'var(--line-strong)'}`, borderRadius: 8, color: playing ? 'var(--gold-ink)' : 'var(--muted)', cursor: 'pointer', padding: '6px 14px', fontSize: 13, fontWeight: 600 }}
        >
          {playing ? 'Pausar' : 'Tocar'}
        </button>
      )}
    </div>
  );
}



// Convite pra criar conta no melhor momento possível — logo que a pessoa
// termina uma temporada jogando como convidado (satisfação alta, e sem
// conta esse resultado nem entra no Ranking Global). Dispensa só nessa
// sessão (sem localStorage) — não é a mesma decisão "definitiva" do modal
// de primeira visita, então pode aparecer de novo numa próxima temporada.
function GuestConversionBanner({ myTeamColor, onOpenAccount }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18, padding: '12px 14px',
      borderRadius: 12, background: hexToRgba(mc, 0.1), border: `1px solid ${hexToRgba(mc, 0.35)}`,
    }}>
      <span style={{ flexShrink: 0 }}><Icon name="trophy" size={22} /></span>
      <div style={{ flex: 1, fontSize: 12.5, lineHeight: 1.4 }}>
        <b>Curtiu a temporada?</b> Crie uma conta pra salvar seu time, entrar no Ranking Global e não perder esse progresso.
      </div>
      <button onClick={onOpenAccount} style={{ background: mc, color: '#fff', border: 'none', borderRadius: 8, padding: '7px 12px', fontWeight: 700, fontSize: 12, cursor: 'pointer', flexShrink: 0, whiteSpace: 'nowrap' }}>
        Criar conta
      </button>
      <button onClick={() => setDismissed(true)} title="Dispensar" aria-label="Dispensar" style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, lineHeight: 1, cursor: 'pointer', flexShrink: 0, padding: 0, width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>×</button>
    </div>
  );
}

// Bloco agrupador da tela de fim de campeonato — moldura com a cor do time,
// igual ao padrão já usado no painel de conta (🎙️ Transmissão, ⚽ Comemoração).
// Antes a tela inteira (Copa e Brasileirão) era uma pilha de ~12 blocos soltos
// no mesmo fundo, sem nada separando um do outro visualmente — daí a
// confusão. Cada ResultSection é um "cartão" próprio, com título e ícone.
function ResultSection({ label, children, style }) {
  // Seção da tela de resultado no padrão creme (sem emoji no título).
  return (
    <section className="rs-sec" style={style}>
      {label && <h3 className="rs-h">{label}</h3>}
      {children}
    </section>
  );
}


// Rodapé de ações da tela de fim de campeonato. Antes eram 3 botões
// empilhados (2 "ghost" + 1 "primary") sem deixar claro qual era a ação
// principal — e o mais provável de continuar jogando ("Nova temporada com
// o mesmo elenco") vinha estilizado como secundário, enquanto "Jogar de
// novo" (começar um time do ZERO) é que levava o destaque visual. Invertido
// aqui: continuar é o CTA principal; recomeçar do zero fica disponível mas
// discreto. Em multiplayer (onNewSeason indisponível) "Jogar de novo" vira
// o principal, por ser a única opção.
function ResultActions({ mc, onNewSeason, onOpenTransferMarket, onRestart, isLeader, onRematch }) {
  return (
    <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {onNewSeason ? (
        <>
          <button style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff' }} onClick={onNewSeason}>
            ▶ Nova temporada com o mesmo elenco
          </button>
          {onOpenTransferMarket && (
            <button style={{ ...styles.btnGhost, width: '100%', marginTop: 0 }} onClick={onOpenTransferMarket}>
              Mercado de transferências (trocar até 2)
            </button>
          )}
          <button style={{ ...styles.btnGhost, width: '100%', marginTop: 0, opacity: 0.75 }} onClick={onRestart}>
            Jogar de novo (time novo, do zero)
          </button>
        </>
      ) : onRematch ? (
        // Multiplayer: sem "Nova temporada"/"Mercado" (reconstroem em torno
        // de MY_TEAM_ID, que não existe numa sala — ver comentário no
        // chamador). Só o líder decide a revanche; convidado só acompanha
        // (o efeito de `roomSnap.phase === 'lobby'` já leva todo mundo de
        // volta pra sala sozinho assim que o líder confirma).
        isLeader ? (
          <>
            <button style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff' }} onClick={onRematch}>
              Jogar de novo com o mesmo grupo
            </button>
            <button style={{ ...styles.btnGhost, width: '100%', marginTop: 0, opacity: 0.75 }} onClick={onRestart}>
              Sair da sala
            </button>
          </>
        ) : (
          <>
            <div style={{ textAlign: 'center', fontSize: 12.5, color: 'var(--muted)', padding: '4px 0 2px' }}>
              Aguardando o líder decidir a próxima partida…
            </div>
            <button style={{ ...styles.btnGhost, width: '100%', marginTop: 0 }} onClick={onRestart}>
              Sair da sala
            </button>
          </>
        )
      ) : (
        <button style={{ ...styles.btnPrimary, width: '100%', background: mc, color: '#fff' }} onClick={onRestart}>
          Jogar de novo
        </button>
      )}
    </div>
  );
}


// Resultado do Desafio do Dia — tela própria, mais simples que a de uma
// temporada de verdade (sem tabela, sem prêmios, sem "Nova Temporada"): é
// uma partida avulsa só pra divertir, então o placar e um "volte amanhã"
// já contam a história inteira.
// Ranking da Supercopa do dia (público) — quem jogou o mesmo confronto hoje.
function SupercopaDayRanking({ dateKey, myUsername, refreshKey }) {
  const [state, setState] = useState({ loading: true, rows: [], total: 0, error: false });
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true }));
    api.fetchSupercopaLeaderboard(dateKey)
      .then(({ rows, total }) => { if (alive) setState({ loading: false, rows: rows || [], total: total || 0, error: false }); })
      .catch(() => { if (alive) setState({ loading: false, rows: [], total: 0, error: true }); });
    return () => { alive = false; };
  }, [dateKey, refreshKey]);
  if (state.error) return null;
  const resultLabel = { win: 'V', draw: 'E', loss: 'D' };
  const resultColor = { win: 'var(--success)', draw: 'var(--muted)', loss: 'var(--danger)' };
  return (
    <div style={{ marginTop: 18, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 16px 10px', gap: 10 }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: 19 }}>Ranking de hoje</div>
        <span style={{ fontSize: 12, color: 'var(--muted)', fontFamily: 'var(--font-mono)' }}>{state.loading ? 'carregando…' : `${state.total} jogador${state.total === 1 ? '' : 'es'}`}</span>
      </div>
      {!state.loading && state.rows.length === 0 && (
        <div style={{ padding: '0 16px 16px', fontSize: 13, color: 'var(--muted)' }}>Ninguém com conta jogou a Supercopa de hoje ainda.</div>
      )}
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {state.rows.slice(0, 10).map(r => {
          const me = myUsername && r.username === myUsername;
          return (
            <li key={r.username} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 16px', borderTop: '1px solid var(--line)', background: me ? 'var(--gold-tint)' : undefined }}>
              <span style={{ width: 22, textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--muted)' }}>{r.position}</span>
              <span style={{ flex: 1, minWidth: 0, fontWeight: me ? 700 : 500, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {r.teamName || r.username}{me ? ' (você)' : ''}
                {r.streak > 1 && <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--gold-ink)', fontFamily: 'var(--font-mono)' }}>{r.streak} dias</span>}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}>{r.goalsFor} × {r.goalsAgainst}</span>
              <span style={{ width: 22, height: 22, borderRadius: 6, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, color: '#fff', background: resultColor[r.result] }}>{resultLabel[r.result]}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function DailyChallengeResults({ leagueTable, myTeamId, myTeamColor, myTeamBadge, myTeamLogo, leagueTeams, currentUser, onExit, dailyChallenge, dailyOutcome, onOpenAccount }) {
  const mc = teamInk(myTeamColor || '#C29A45');
  const myRow = leagueTable.find(t => t.id === myTeamId) || {};
  const oppRow = leagueTable.find(t => t.id !== myTeamId) || {};
  const oppTeam = leagueTeams?.find(t => t.id !== myTeamId);
  const myGoals = myRow.gp ?? 0;
  const oppGoals = oppRow.gp ?? 0;
  const result = myGoals > oppGoals ? 'win' : myGoals < oppGoals ? 'loss' : 'draw';
  // Vitória mostra o MEU escudo (fui campeão do confronto), não o do
  // adversário — mesmo padrão do Results de temporada (championLogo).
  const crestLogo = result === 'win' ? myTeamLogo : oppTeam?.clubLogo;
  const myLabel = leagueTeams?.find(t => t.id === myTeamId)?.label || 'Meu Time';
  const isBoss = !!(dailyOutcome?.isBoss ?? dailyChallenge?.isBoss);
  const winPoints = isBoss ? 100 : 50;
  // Sem dailyOutcome (ex.: recarregou a página na tela de resultado), lê o
  // que já está salvo no aparelho/conta.
  const localStreak = dailyChallenge ? readLocalDailyStreak(dailyChallenge.dateKey) : null;
  const streak = dailyOutcome?.streak ?? currentUser?.daily_streak ?? localStreak?.streak ?? 0;
  const best = Math.max(dailyOutcome?.best ?? 0, currentUser?.daily_best_streak ?? 0, localStreak?.best ?? 0);
  return (
    <div style={styles.card} className="card-mob">
      <SeasonEndSummary
        eyebrow={isBoss ? 'Supercopa do Brasil · chefão de domingo' : 'Supercopa do Brasil · jogo único'}
        title={result === 'win' ? 'Vitória!' : result === 'draw' ? 'Empate' : 'Derrota'}
        mine={result === 'win'}
        championLabel={result === 'win' ? 'Campeão da Supercopa de hoje' : 'Placar final'}
        crest={<ClubCrest logo={crestLogo} badge={result === 'win' ? myTeamBadge : null} name={result === 'win' ? myLabel : oppTeam?.label} color={result === 'win' ? mc : (oppTeam?.colors?.p || oppTeam?.color)} size={92} frame frameClass="fb-crest-ring" scale={0.72} />}
        championName={`${myLabel} ${myGoals} × ${oppGoals} ${parseTeamLabel(oppTeam?.label || '').baseName}`}
        stats={streak > 0 ? [{ label: 'Dias seguidos', value: streak }, { label: 'Melhor sequência', value: best || streak }] : []}
        facts={[
          { title: 'O que aconteceu', text: result === 'win' ? (isBoss ? 'Você derrubou o chefão de domingo, um dos times mais fortes da história!' : 'O time montado do zero derrubou o time lendário de hoje e levou a Supercopa!') : result === 'draw' ? 'Ficou tudo igual contra o time lendário de hoje. Amanhã tem outro adversário.' : 'O time lendário de hoje levou a melhor. Amanhã tem outro confronto.' },
          ...(result === 'win' && currentUser ? [{ title: 'Ranking', text: dailyOutcome?.synced === false ? 'Registrando os pontos…' : `+${dailyOutcome?.pointsEarned || winPoints} pontos no ranking global.` }] : []),
          ...(!currentUser ? [{ title: 'Sequência', text: 'Sua sequência fica guardada neste aparelho. Crie uma conta para entrar no ranking do dia e ganhar pontos.' }] : []),
          { title: 'Uma por dia', text: 'Só dá para jogar a Supercopa uma vez por dia. Domingo é dia de chefão: um dos times mais fortes da história, valendo +100.' },
        ]}
        actions={(
          <>
            <ShareCardButton
              onShared={(outcome) => trackEvent('share', { method: 'result_card', mode: 'supercopa', outcome })}
              cardData={{
                mode: isBoss ? 'Chefão de domingo' : 'Supercopa do dia',
                title: result === 'win' ? 'Vitória!' : result === 'draw' ? 'Empate' : 'Derrota',
                subtitle: `${myLabel} ${myGoals} × ${oppGoals} ${oppTeam?.label || ''}`.trim(),
                teamLabel: myLabel, teamLogo: myTeamLogo, teamColor: myTeamColor,
                stats: [{ label: 'Gols pró', value: myGoals }, { label: 'Gols contra', value: oppGoals }, ...(streak > 1 ? [{ label: 'Dias seguidos', value: streak }] : [])],
                highlights: [
                  ...(oppTeam?.label ? [{ label: isBoss ? 'Chefão de domingo' : 'Adversário lendário de hoje', text: oppTeam.label }] : []),
                  ...(result === 'win' && currentUser ? [{ label: 'Ranking', text: `+${winPoints} pontos no ranking global` }] : []),
                  { label: 'Amanhã', text: 'Outro time lendário. Uma Supercopa por dia.' },
                ],
              }}
            />
            <Button variant="gold" iconRight="arrowRight" onClick={onExit}>Voltar ao início</Button>
          </>
        )}
      />
      <PushReminderInvite currentUser={currentUser} />
      {dailyChallenge && <SupercopaDayRanking dateKey={dailyChallenge.dateKey} myUsername={currentUser?.username} refreshKey={dailyOutcome?.synced ? 1 : 0} />}
      {!currentUser && onOpenAccount && (
        <button type="button" onClick={onOpenAccount} className="ui-btn ui-btn-ghost ui-btn-md" style={{ width: '100%', marginTop: 12 }}>Criar conta para entrar no ranking</button>
      )}
    </div>
  );
}

// Recorde pessoal da Copa do Brasil Lendária: registra a campanha que acabou
// (uma vez por campanha — `campaignKey` sai das próprias partidas) e mostra
// a melhor campanha e as últimas. Com conta, vale o servidor; sem conta, o
// aparelho (lib/localRecords).
// Dinastia (Lendário): temporadas seguidas com o mesmo elenco montado no
// draft — sem envelhecer ninguém. Só aparece a partir da 2ª temporada.
function dynastyLine(e) {
  if (e.mode === 'copa') return e.champion ? 'Campeão da Copa' : e.stage ? `Copa: ${e.stage}` : 'Copa do Brasil';
  const div = e.division ? `Série ${e.division} · ` : '';
  return `${div}${e.pos ? `${e.pos}º lugar` : '-'}${e.pts != null ? ` · ${e.pts} pts` : ''}`;
}
function DynastyPanel({ dynasty, current, mc }) {
  if (!dynasty?.length) return null;
  const all = [...dynasty, current];
  const titles = all.filter(e => e.champion).length;
  let streak = 0;
  for (let i = all.length - 1; i >= 0 && all[i].champion; i--) streak++;
  const summary = [`${all.length}ª temporada com este elenco`, `${titles} título${titles === 1 ? '' : 's'}`];
  if (streak >= 2) summary.push(`${streak} seguidos`);
  return (
    <ResultSection label="Sua dinastia" mc={mc}>
      <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>{summary.join(' · ')}</div>
      {all.slice(-8).map((e, i, arr) => {
        const isNow = i === arr.length - 1;
        return (
          <div key={`${e.year}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '5px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--muted)' }}>{e.year}{isNow ? ' · agora' : ''}</span>
            <span style={{ fontWeight: e.champion ? 700 : 500, color: e.champion ? 'var(--gold-ink)' : 'var(--ink-2)' }}>{e.champion && e.mode !== 'copa' ? 'Campeão · ' : ''}{dynastyLine(e)}</span>
          </div>
        );
      })}
      {all.length > 8 && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>Mostrando as últimas 8 de {all.length} temporadas.</div>}
    </ResultSection>
  );
}

function copaStageOf({ userWon, eliminationRoundName }) {
  if (userWon) return 5;
  if (eliminationRoundName === 'Final') return 4;
  const idx = CUP_ROUND_NAMES.indexOf(eliminationRoundName);
  return idx >= 0 && idx <= 3 ? idx : null;
}

function CopaRecordPanel({ stage, teamLabel, campaignLines, currentUser, mc }) {
  const [rec, setRec] = useState(null);
  const campaignKey = useMemo(
    () => `c${hashSeed(`${teamLabel}|${campaignLines.map(l => l.text).join('|')}`).toString(36)}`,
    [teamLabel, campaignLines],
  );
  useEffect(() => {
    if (stage == null || !campaignLines.length) return undefined;
    let alive = true;
    if (currentUser) {
      api.submitCopaCampaign({ campaignKey, stage, teamLabel })
        .then(r => {
          if (!alive) return;
          const best = r.user?.copa_best_stage != null ? { stage: r.user.copa_best_stage, teamLabel: r.user.copa_best_team, at: r.user.copa_best_at } : null;
          const first = rememberCopaOutcome(campaignKey, { isNewRecord: r.isNewRecord, previousBest: r.previousBest });
          setRec({ best, history: r.history || [], total: r.total || 0, ...first });
        })
        .catch(() => { if (alive) setRec(recordLocalCopaCampaign({ campaignKey, stage, teamLabel })); });
    } else {
      setRec(recordLocalCopaCampaign({ campaignKey, stage, teamLabel }));
    }
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignKey, stage, !!currentUser]);

  if (stage == null || !rec) return null;
  const fmtDate = (at) => { try { return new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); } catch { return ''; } };
  const bestStage = rec.best?.stage;
  const isTie = !rec.isNewRecord && bestStage === stage;
  return (
    <ResultSection label="Seu recorde na Copa" mc={mc}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 12, background: rec.isNewRecord ? 'var(--gold-tint)' : 'var(--surface-2)', marginBottom: 10 }}>
        <Icon name="trophy" size={20} style={{ color: 'var(--gold-ink)' }} />
        <div style={{ fontSize: 13.5, lineHeight: 1.4 }}>
          {rec.isNewRecord
            ? (rec.previousBest == null ? <><b>Primeira campanha registrada:</b> {COPA_STAGE_LABELS[stage]}.</> : <><b>Nova melhor campanha!</b> Antes, seu melhor era {COPA_STAGE_LABELS[rec.previousBest].toLowerCase()}.</>)
            : isTie ? <><b>Igualou seu recorde:</b> {COPA_STAGE_LABELS[stage].toLowerCase()}.</>
              : <>Seu recorde: <b>{COPA_STAGE_LABELS[bestStage]}</b>{rec.best?.teamLabel ? ` com ${rec.best.teamLabel}` : ''}{rec.best?.at ? ` (${fmtDate(rec.best.at)})` : ''}.</>}
        </div>
      </div>
      {rec.history?.length > 1 && (
        <>
          <div style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: 0.6, margin: '4px 0 6px' }}>
            Últimas campanhas{rec.total > rec.history.length ? ` · ${rec.total} no total` : ''}
          </div>
          {rec.history.slice(0, 6).map((h, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '5px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.teamLabel}</span>
              <span style={{ flexShrink: 0, fontWeight: h.stage === bestStage ? 700 : 500, color: h.stage === 5 ? 'var(--gold-ink)' : 'var(--ink-2)' }}>
                {COPA_STAGE_LABELS[h.stage]} <span style={{ color: 'var(--muted)', fontWeight: 400, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>{fmtDate(h.at)}</span>
              </span>
            </div>
          ))}
        </>
      )}
      {!currentUser && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>Guardado neste aparelho. Com uma conta, o recorde vai com você.</div>}
    </ResultSection>
  );
}

function Results({ leagueTable, myTeamId, myTeamColor, myTeamBadge, myTeamLogo, gameMode, cupWinnerId, eliminationRoundName, leagueTeams, onRestart, isLeader, onRematch, scorers, assisters, cleanSheets, seasonRatings, cardCounts, redCards, seasonAwards, onNewSeason, onOpenTransferMarket, matchHistory, onViewTeam, currentUser, onOpenAccount, myDivision, divisionMove, promotionTie, otherDivision, cupRounds, statsFromRound = null, dynasty = null, seasonYear = null, eyebrowOverride = null, competitionName = null }) {
  const dynastyCurrent = (() => {
    if (!dynasty?.length) return null;
    if (gameMode === 'copa') {
      const won = cupWinnerId === myTeamId;
      return { year: seasonYear, mode: 'copa', champion: won, stage: won ? 'Campeão' : eliminationRoundName === 'Final' ? 'Vice' : (eliminationRoundName || null) };
    }
    const pos = leagueTable.findIndex(t => t.id === myTeamId) + 1 || null;
    return { year: seasonYear, mode: gameMode, division: gameMode === 'serieab' ? myDivision : null, pos, pts: leagueTable.find(t => t.id === myTeamId)?.pts ?? null, champion: pos === 1 };
  })();
  // Desafio do dia do Atual: as estatísticas só contam do início da missão.
  const topScorerLabel = statsFromRound ? `Artilheiro desde a rodada ${statsFromRound}` : 'Artilheiro';
  const mc = teamInk(myTeamColor || '#C29A45');
  const [showCampaign, setShowCampaign] = useState(false);
  const [showOtherDivision, setShowOtherDivision] = useState(false);
  // A Copa terminada (manual ou via "Simular tudo") não deixava rever o
  // chaveamento depois — a tela de resultado nunca recebia `cupRounds`, só
  // quem ganhou. Igual ao botão que já existe durante a Copa.
  const [showBracket, setShowBracket] = useState(false);
  // Nome do time dono da chave time::nome — jogadores reais se repetem entre
  // elencos de anos diferentes (Gabigol no Flamengo 2019 e no 2020), e sem
  // isso os rankings mostravam o mesmo nome duas vezes seguidas, parecendo
  // bug. O painel de estatísticas durante a temporada já fazia certo.
  const teamOf = (key, d) => d?.teamLabel || leagueTeams?.find(t => t.id === splitPlayerKey(key).teamId)?.label || '';
  // Destaques (mesmos rankings da aba Estatísticas — lib/leaders).
  const resultBoards = buildLeaderboards({
    scorers, assisters, cleanSheets, seasonRatings, cardCounts, redCards,
    teamName: (id, fallback) => parseTeamLabel(leagueTeams?.find(t => t.id === id)?.label || fallback || '').baseName,
  });
  const resultCrestOf = (id, size) => <ClubCrest team={leagueTeams?.find(t => t.id === id)} size={size} />;

  // Campanha completa (todas as partidas do usuario nesta temporada/copa, na ordem) —
  // usada tanto na tela de resultado quanto no card compartilhavel.
  const myLabel = leagueTeams?.find(t => t.id === myTeamId)?.label || 'Meu Time';
  // Card de resultado: artilheiro do SEU time e gols pró/contra da campanha.
  const myTopScorer = (resultBoards.goals || []).filter(g => g.teamId === myTeamId && g.v > 0).sort((a, b) => b.v - a.v)[0];
  const shareTopScorer = myTopScorer ? { label: 'Artilheiro do seu time', text: `${myTopScorer.name} · ${myTopScorer.v} ${myTopScorer.v === 1 ? 'gol' : 'gols'}` } : null;
  const shareGoals = (matchHistory || []).filter(m => m.gameMode === gameMode).reduce((acc, m) => {
    const home = m.homeLabel === myLabel;
    acc.for += (home ? m.hg : m.ag) || 0; acc.against += (home ? m.ag : m.hg) || 0;
    return acc;
  }, { for: 0, against: 0 });
  const campaignLines = (matchHistory || [])
    .filter(m => m.gameMode === gameMode)
    .map(m => {
      const isHome = m.homeLabel === myLabel;
      const my = isHome ? m.hg : m.ag;
      const opp = isHome ? m.ag : m.hg;
      const result = my > opp ? 'v' : my < opp ? 'd' : 'e';
      const oppLabel = isHome ? m.awayLabel : m.homeLabel;
      const roundLabel = gameMode === 'copa'
        ? `${CUP_ROUND_NAMES[Math.min((m.round || 1) - 1, CUP_ROUND_NAMES.length - 1)]}${m.legLabel ? ` (${m.legLabel})` : ''}`
        : m.legLabel ? m.legLabel : `Rodada ${m.round}`;
      return { result, text: `${roundLabel}: ${isHome ? 'vs' : '@'} ${oppLabel} ${my}-${opp}` };
    });

  // ── COPA ────────────────────────────────────────────────────
  if (gameMode === 'copa') {
    const winner = leagueTeams?.find(t => t.id === cupWinnerId);
    const userWon = cupWinnerId === myTeamId;
    // Quem perde a DECISÃO é vice-campeão, não "eliminado antes da final".
    // A mensagem antiga era a mesma pra quem caiu nos 16 avos e pra quem
    // chegou à final — apagava justamente a melhor campanha possível sem o
    // título. `eliminationRoundName` já guarda "Final" nesse caso.
    const wasRunnerUp = !userWon && eliminationRoundName === 'Final';
    const champClub = winner?.club || getMostCommonClub(winner?.players);
    // Escudo de verdade no lugar do emoji genérico — o campeão pode ser o
    // PRÓPRIO time do jogador (emblema escolhido por ele) ou um rival
    // histórico (escudo oficial do clube, vindo de leagueTeams).
    const championLogo = userWon ? myTeamLogo : winner?.clubLogo;
    return (
      <div style={styles.card} className="card-mob">
        <SeasonEndSummary
          eyebrow={eyebrowOverride || 'Copa do Brasil · resultado final'}
          title={userWon ? 'Campeão!' : wasRunnerUp ? 'Vice-campeão' : 'Copa encerrada'}
          mine={userWon}
          crest={<ClubCrest logo={championLogo} badge={userWon ? myTeamBadge : null} name={winner?.label} color={userWon ? mc : (winner?.colors?.p || winner?.color)} size={92} frame frameClass="fb-crest-ring" scale={0.72} />}
          championName={userWon ? (winner?.label || 'Meu Time') : parseTeamLabel(winner?.label || '-').baseName}
          facts={[
            { title: 'Sua campanha', text: userWon ? 'Seu time conquistou a Copa do Brasil!' : wasRunnerUp ? 'Chegou à decisão e perdeu a final. Faltou pouco!' : `Eliminado${eliminationRoundName ? ` nas ${eliminationRoundName}`.replace('nas Final', 'na Final').replace('nas Semifinal', 'na Semifinal') : ''}. Tente de novo!` },
            ...(resultBoards.goals[0] ? [{ title: 'Artilheiro da Copa', text: `${resultBoards.goals[0].name} (${resultBoards.goals[0].team}) · ${resultBoards.goals[0].v} gols` }] : []),
          ]}
        />
        <AnthemPlayer club={champClub} />
        {!currentUser && <GuestConversionBanner myTeamColor={myTeamColor} onOpenAccount={onOpenAccount} />}

        {!eyebrowOverride && <CopaRecordPanel stage={copaStageOf({ userWon, eliminationRoundName })} teamLabel={myLabel} campaignLines={campaignLines} currentUser={currentUser} mc={mc} />}

        <DynastyPanel dynasty={dynasty} current={dynastyCurrent} mc={mc} />
        {seasonAwards?.length > 0 && (
          <ResultSection label="Prêmios da Temporada" mc={mc}>
            {seasonAwards.map(a => (
              <div key={a.reason} style={{ fontSize: 13, padding: '3px 0' }}>
                <b>{a.name}</b> — {a.reason} <span style={{ color: mc, fontWeight: 700 }}>(+{SEASON_AWARD_BONUS} OVR)</span>
              </div>
            ))}
          </ResultSection>
        )}

        <ResultSection label="Destaques da Copa" mc={mc}><LeaderboardGrid boards={resultBoards} crestOf={resultCrestOf} myIds={[myTeamId]} /></ResultSection>

        {cupRounds?.length > 0 && (
          <button
            onClick={() => setShowBracket(true)}
            className="tap-target-sm"
            style={{
              width: '100%', marginTop: 4, marginBottom: 4, padding: '11px 14px', borderRadius: 10,
              border: `1.5px solid ${hexToRgba(mc, 0.4)}`, background: hexToRgba(mc, 0.08),
              color: mc, fontWeight: 700, fontSize: 13, cursor: 'pointer',
            }}
          >
            Ver chaveamento
          </button>
        )}
        {showBracket && (
          <CupBracketModal
          competitionName={competitionName}
            cupRounds={cupRounds} leagueTeams={leagueTeams} myTeamId={myTeamId} myTeamColor={mc}
            myTeamLogo={myTeamLogo} myTeamBadge={myTeamBadge} onViewTeam={onViewTeam}
            onClose={() => setShowBracket(false)}
          />
        )}

        {campaignLines.length > 0 && (
          <ResultSection label="Campanha" mc={mc}>
            <button onClick={() => setShowCampaign(s => !s)} className="tap-target-sm" style={{ background: 'none', border: 'none', minHeight: 34, color: mc, fontFamily: 'var(--font-mono)', fontSize: 12, cursor: 'pointer', padding: '4px 0' }}>
              {showCampaign ? '▾' : '▸'} Ver todas as partidas ({campaignLines.length})
            </button>
            {showCampaign && campaignLines.map((l, i) => (
              <div key={i} style={{ fontSize: 13, padding: '3px 0', color: l.result === 'v' ? 'var(--success)' : l.result === 'd' ? 'var(--danger)' : 'var(--ink)' }}>{l.text}</div>
            ))}
          </ResultSection>
        )}

        <div style={{ marginTop: 16 }}>
          <ShareResultButton cardData={{
            mode: 'Copa do Brasil Lendária',
            title: userWon ? 'Campeão!' : wasRunnerUp ? 'Vice-campeão' : 'Eliminado',
            subtitle: userWon ? 'Conquistou a Copa do Brasil' : wasRunnerUp ? 'Chegou à final da Copa do Brasil' : `Caiu ${eliminationRoundName ? `nas ${eliminationRoundName}`.replace('nas Final', 'na Final').replace('nas Semifinal', 'na Semifinal') : 'na Copa do Brasil'}`,
            teamLabel: myLabel, teamLogo: myTeamLogo, teamColor: myTeamColor,
            topScorer: shareTopScorer, goals: shareGoals,
            stats: [
              { label: 'Jogos', value: campaignLines.length },
              { label: 'Vitórias', value: campaignLines.filter(l => l.result === 'v').length },
              { label: 'Gols pró', value: (matchHistory || []).filter(m => m.gameMode === gameMode).reduce((n, m) => n + (m.homeLabel === myLabel ? m.hg : m.ag), 0) },
            ],
            highlights: [
              ...(!userWon && winner ? [{ label: 'Campeão', text: winner.label }] : []),
              ...(resultBoards.goals[0] ? [{ label: 'Artilheiro da Copa', text: `${resultBoards.goals[0].name} (${resultBoards.goals[0].team}) · ${resultBoards.goals[0].v} gols` }] : []),
              ...(seasonAwards || []).slice(0, 2).map(a => ({ label: a.reason, text: a.name })),
            ],
            campaign: campaignLines.map(l => l.result),
          }} />
        </div>
        <ResultActions mc={mc} onNewSeason={onNewSeason} onOpenTransferMarket={onOpenTransferMarket} onRestart={onRestart} isLeader={isLeader} onRematch={onRematch} />
      </div>
    );
  }

  // ── BRASILEIRAO ─────────────────────────────────────────────
  const pos = leagueTable.findIndex(t => t.id === myTeamId) + 1;
  const myRow = leagueTable.find(t => t.id === myTeamId) || {};
  const champion = leagueTable[0];
  const isChampion = pos === 1;
  const podium = pos <= 3;
  const divisionText = divisionMove === 'relegated' ? `Terminou em ${pos}º lugar na Série A e caiu para a Série B na próxima temporada.`
    : divisionMove === 'promoted' ? (promotionTie?.aggMine != null ? `Venceu o mata-mata de acesso contra ${promotionTie.opponentLabel} (agregado ${promotionTie.aggMine}-${promotionTie.aggOpp}) e subiu para a Série A!` : `Terminou em ${pos}º lugar na Série B: acesso direto à Série A na próxima temporada!`)
      : myDivision === 'B' ? (promotionTie?.aggMine != null ? `Perdeu o mata-mata de acesso contra ${promotionTie.opponentLabel} (agregado ${promotionTie.aggMine}-${promotionTie.aggOpp}) e segue na Série B.` : `Terminou em ${pos}º lugar na Série B e segue na mesma divisão.`)
        : `Terminou em ${pos}º lugar na Série A e segue na mesma divisão.`;
  const champTeam = leagueTeams?.find(t => t.id === champion?.id);
  const champClub = champTeam?.club || getMostCommonClub(champTeam?.players);
  const championLogo = isChampion ? myTeamLogo : champTeam?.clubLogo;

  return (
    <div style={styles.card} className="card-mob">
      <SeasonEndSummary
        eyebrow={eyebrowOverride || (gameMode === 'serieab' ? `Fim da Série ${myDivision}` : 'Fim do Brasileirão · Série A')}
        title={leagueTable.length === 2 ? (isChampion ? 'Venceu o duelo!' : 'Perdeu o duelo') : isChampion ? 'Campeão!' : podium ? `${pos}º lugar: pódio!` : `${pos}º lugar`}
        mine={isChampion}
        crest={<ClubCrest logo={championLogo} badge={isChampion ? myTeamBadge : null} name={champion?.label} color={isChampion ? mc : (champTeam?.colors?.p || champTeam?.color)} size={92} frame frameClass="fb-crest-ring" scale={0.72} />}
        championName={isChampion ? (champion?.label || 'Meu Time') : parseTeamLabel(champion?.label || '').baseName}
        championSub={`${champion?.pts ?? 0} pts · ${champion?.v ?? 0} vitórias · saldo ${(champion?.gp ?? 0) - (champion?.gc ?? 0) > 0 ? '+' : ''}${(champion?.gp ?? 0) - (champion?.gc ?? 0)}`}
        stats={[
          { label: 'Pontos', value: myRow.pts ?? 0 }, { label: 'Vitórias', value: myRow.v ?? 0 }, { label: 'Empates', value: myRow.e ?? 0 },
          { label: 'Derrotas', value: myRow.d ?? 0 }, { label: 'Gols pró', value: myRow.gp ?? 0 }, { label: 'Gols contra', value: myRow.gc ?? 0 },
        ]}
        facts={[
          ...(gameMode === 'serieab' && divisionMove ? [{ title: divisionMove === 'promoted' ? 'Acesso!' : divisionMove === 'relegated' ? 'Rebaixado' : 'Situação', text: divisionText }] : []),
          // Zonas (G-7, rebaixados, acesso) só existem na liga de 20 — torneio
          // do Modo Livre e duelo têm menos times.
          ...(leagueTable.length < 20 ? [] : (gameMode === 'serieab' ? myDivision : 'A') === 'A' ? [
            { title: `Libertadores (${LIBERTADORES_SHORT})`, text: leagueTable.slice(0, LIBERTADORES_SPOTS).map(r => (r.id === myTeamId ? r.label : parseTeamLabel(r.label).baseName)).join(', ') },
            { title: 'Rebaixados', text: leagueTable.slice(-4).map(r => (r.id === myTeamId ? r.label : parseTeamLabel(r.label).baseName)).join(', ') },
          ] : [
            { title: 'Acesso direto', text: leagueTable.slice(0, 2).map(r => (r.id === myTeamId ? r.label : parseTeamLabel(r.label).baseName)).join(', ') },
          ]),
          ...(resultBoards.goals[0] ? [{ title: topScorerLabel, text: `${resultBoards.goals[0].name} (${resultBoards.goals[0].team}) · ${resultBoards.goals[0].v} gols` }] : []),
        ]}
      />
      <AnthemPlayer club={champClub} />
      {!currentUser && <GuestConversionBanner myTeamColor={myTeamColor} onOpenAccount={onOpenAccount} />}

      {/* Acesso/queda — o aviso que faltava pra "Série A/B" fazer sentido de
          verdade: sem ele, promoção e rebaixamento aconteciam por baixo dos
          panos e só se refletiam na temporada seguinte, sem nenhum
          reconhecimento na hora. */}
      {/* Divisão espelho (só IA) — existia calculada há tempos (é dela que
          vem quem sobe/desce do outro lado), mas não tinha jeito nenhum de
          ver o resultado final, nem aqui nem durante a temporada. */}
      {gameMode === 'serieab' && otherDivision && (
        <ResultSection label={`Como terminou a Série ${myDivision === 'A' ? 'B' : 'A'}`} mc={mc}>
          <button
            onClick={() => setShowOtherDivision(v => !v)}
            style={{ background: 'none', border: 'none', color: mc, cursor: 'pointer', fontSize: 13, fontWeight: 600, padding: 0, marginBottom: showOtherDivision ? 12 : 0 }}
          >
            {showOtherDivision ? '▾' : '▸'} Ver classificação final ({otherDivision.table.length} times)
          </button>
          {showOtherDivision && (
            <StandingsTable
              rows={otherDivision.table}
              zoneFor={(pos, total) => standingsZoneFor(myDivision === 'A' ? 'B' : 'A', pos, total)}
              showMovement={false}
              showForm={false}
              compact
              renderCrest={(id) => <ClubCrest team={otherDivision.table.find(r => r.id === id)} size={20} />}
              renderTeamName={(row) => parseTeamLabel(row.label).baseName}
              caption={`Classificação final da Série ${myDivision === 'A' ? 'B' : 'A'}`}
              legend={ZONE_LEGEND[myDivision === 'A' ? 'B' : 'A']}
            />
          )}
        </ResultSection>
      )}


      <DynastyPanel dynasty={dynasty} current={dynastyCurrent} mc={mc} />

      {seasonAwards?.length > 0 && (
        <ResultSection label="Prêmios da Temporada" mc={mc}>
          {seasonAwards.map(a => (
            <div key={a.reason} style={{ fontSize: 13, padding: '3px 0' }}>
              <b>{a.name}</b> — {a.reason} <span style={{ color: mc, fontWeight: 700 }}>(+{SEASON_AWARD_BONUS} OVR)</span>
            </div>
          ))}
        </ResultSection>
      )}

      <ResultSection label="Destaques da temporada" mc={mc}><LeaderboardGrid boards={resultBoards} crestOf={resultCrestOf} myIds={[myTeamId]} /></ResultSection>

      <ResultSection label="Classificação Final" mc={mc}>
      <StandingsTable
        rows={leagueTable}
        zoneFor={(pos, total) => standingsZoneFor(gameMode === 'serieab' ? myDivision : 'A', pos, total)}
        showMovement={false}
        showForm={false}
        highlightIds={[myTeamId]}
        onRowClick={onViewTeam ? (id) => { if (id !== myTeamId) onViewTeam(leagueTeams.find(t => t.id === id)); } : null}
        renderCrest={(id) => (id === myTeamId
          ? <ClubCrest logo={myTeamLogo} badge={myTeamBadge} name={leagueTeams.find(t => t.id === id)?.label || 'Meu Time'} color={mc} size={22} />
          : <ClubCrest team={leagueTable.find(r => r.id === id)} size={22} />)}
        renderTeamName={(row) => parseTeamLabel(row.label).baseName}
        caption="Classificação final"
        legend={ZONE_LEGEND[gameMode === 'serieab' ? myDivision : 'A']}
      />
      </ResultSection>

      {campaignLines.length > 0 && (
        <ResultSection label="Campanha" mc={mc}>
          <button onClick={() => setShowCampaign(s => !s)} className="tap-target-sm" style={{ background: 'none', border: 'none', minHeight: 34, color: mc, fontFamily: 'var(--font-mono)', fontSize: 12, cursor: 'pointer', padding: '4px 0' }}>
            {showCampaign ? '▾' : '▸'} Ver todas as partidas ({campaignLines.length})
          </button>
          {showCampaign && campaignLines.map((l, i) => (
            <div key={i} style={{ fontSize: 13, padding: '3px 0', color: l.result === 'v' ? 'var(--success)' : l.result === 'd' ? 'var(--danger)' : 'var(--ink)' }}>{l.text}</div>
          ))}
        </ResultSection>
      )}

      <div style={{ marginTop: 16 }}>
        <ShareResultButton cardData={{
          mode: gameMode === 'serieab' ? `Série ${myDivision}` : 'Brasileirão Lendário',
          title: isChampion ? 'Campeão!' : `${pos}º lugar`,
          subtitle: divisionMove === 'promoted' ? `Subiu para a Série A` : divisionMove === 'relegated' ? 'Caiu para a Série B' : isChampion ? `Campeão com ${myRow.pts ?? 0} pontos` : `Campeão: ${champion?.label ?? '-'}`,
          teamLabel: myLabel, teamLogo: myTeamLogo, teamColor: myTeamColor,
          topScorer: shareTopScorer, goals: shareGoals,
          stats: [
            { label: 'Pontos', value: myRow.pts ?? 0 },
            { label: 'Vitórias', value: myRow.v ?? 0 },
            { label: 'Empates', value: myRow.e ?? 0 },
            { label: 'Saldo', value: `${(myRow.gp ?? 0) - (myRow.gc ?? 0) > 0 ? '+' : ''}${(myRow.gp ?? 0) - (myRow.gc ?? 0)}` },
          ],
          highlights: [
            ...(resultBoards.goals[0] ? [{ label: topScorerLabel, text: `${resultBoards.goals[0].name} (${resultBoards.goals[0].team}) · ${resultBoards.goals[0].v} gols` }] : []),
            ...(seasonAwards || []).slice(0, 2).map(a => ({ label: a.reason, text: a.name })),
          ],
          campaign: campaignLines.map(l => l.result),
        }} />
      </div>
      <ResultActions mc={mc} onNewSeason={onNewSeason} onOpenTransferMarket={onOpenTransferMarket} onRestart={onRestart} isLeader={isLeader} onRematch={onRematch} />
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div style={styles.statBox}>
      <div style={styles.finalStatValue}>{value}</div>
      <div style={styles.statLabel}>{label}</div>
    </div>
  );
}

// ============================================================
// ESTILO
// ============================================================
const globalCss = `
  * { box-sizing: border-box; }
  body { margin: 0; }
  button { cursor: pointer; font-family: inherit; }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
  button, input, select, textarea { font-family: inherit; }
  h1, h2, h3 { font-weight: 500; letter-spacing: -0.01em; }
  button:disabled { cursor: not-allowed; }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
  @keyframes fadeSlideIn { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
  @keyframes shimmer { 0%{background-position:-200% center} 100%{background-position:200% center} }
  @keyframes marquee { from { transform: translateX(0); } to { transform: translateX(-50%); } }
  /* Entrada da home: cards sobem com um leve atraso em cascata via
     --rise-delay (inline, por item), em vez de tudo aparecer estático de
     uma vez — pedido do usuário pra tirar a cara de "tela morta/padrão". */
  .anim-rise { animation: fadeSlideIn 0.5s ease-out both; animation-delay: var(--rise-delay, 0ms); }
  @media (prefers-reduced-motion: reduce) {
    .anim-rise { animation: none !important; }
  }

  /* ── Transição do chaveamento ────────────────────────────────
     Quando uma fase termina, os confrontos novos entram com um pequeno salto
     (bk-land) e o card do campeão aparece (bk-trophy). */
  @keyframes bkLand {
    0%   { opacity: 0; transform: scale(0.9); }
    60%  { opacity: 1; transform: scale(1.04); }
    100% { opacity: 1; transform: scale(1); }
  }
  @keyframes bkTrophy {
    0%   { opacity: 0; transform: translateY(10px) scale(0.7); }
    70%  { opacity: 1; transform: translateY(0) scale(1.15); }
    100% { opacity: 1; transform: translateY(0) scale(1); }
  }
  .bk-land  { animation: bkLand 0.45s cubic-bezier(0.2,0.9,0.3,1.2) both; }
  .bk-trophy { animation: bkTrophy 0.7s cubic-bezier(0.2,0.9,0.3,1.3) both; }
  @media (prefers-reduced-motion: reduce) {
    .bk-land, .bk-trophy { animation: none !important; }
  }

  .marquee-track { animation: marquee 48s linear infinite; will-change: transform; }
  .marquee-track:hover { animation-play-state: paused; }
  .champion-marquee-track { animation: marquee 10s linear infinite; will-change: transform; }
  @keyframes suspensePulse {
    0%, 100% { opacity: 0.55; transform: scale(0.97); }
    50% { opacity: 1; transform: scale(1.04); }
  }
  .champion-suspense { animation: suspensePulse 0.65s ease-in-out infinite; }
  .feat-card-hover:hover { border-color: var(--line-strong) !important; transform: translateY(-2px); }
  /* Rótulo dos ícones do cabeçalho (Compartilhar/Áudio/Ranking/Novidades) só
     aparece com bastante espaço sobrando — abaixo disso vira só ícone (com
     tooltip via title) pra não espremer contra "Continuar"/"Desafio do Dia"
     e o botão de conta na mesma linha. */
  .header-action-label { display: none; }
  @media (min-width: 1500px) {
    .header-action-label { display: inline; }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
  /* Área de toque mínima recomendada (~44px) sem inflar o botão visualmente —
     um pseudo-elemento invisível estica a região clicável ao redor. Vale por
     TIPO DE PONTEIRO, não por largura de tela: um iPad em paisagem tem 1024px
     e continua sendo dedo. */
  @media (pointer: coarse) {
    .tap-target-sm { position: relative; }
    .tap-target-sm::after { content: ''; position: absolute; inset: -10px; }
  }
  @media (max-width: 768px) {
    .draft-layout-grid { grid-template-columns: 1fr !important; }
    .draft-layout-grid > div:first-child { order: 2; }
    .draft-layout-grid > div:last-child { order: 1; max-height: none !important; position: static !important; }
    .draft-left { max-height: 50vh !important; }
    .pitch-field { max-width: 300px !important; margin: 0 auto; }
    .main-pad { padding: 16px 12px 60px !important; }
    .header-inner-pad { padding: 12px 14px !important; flex-wrap: wrap !important; row-gap: 8px !important; }
    /* "Supercopa do Brasil" / "Supercopa de hoje feita" — a cauda some no
       mobile (fica só "Supercopa"), senão esse botão
       sozinho já empurrava a fileira de ações pra quebrar em 2-3 linhas. */
    .header-supercopa-tail { display: none; }
    .header-actions-h { gap: 6px !important; }
    .header-title-h { font-size: 15px !important; line-height: 1.2 !important; }
    .header-subtitle-h { font-size: 9px !important; }
    /* Título+logo numa "linha" e os botões (áudio/ranking/conta) na linha de
       baixo, ocupando a largura toda — sem isso eles brigavam pelo mesmo
       espaço e o botão de login quebrava em 3 linhas espremido num canto. */
    .header-actions-h { flex-basis: 100% !important; margin-left: 0 !important; justify-content: flex-end !important; flex-wrap: wrap !important; row-gap: 6px !important; }
    .header-account-btn { padding: 6px 10px !important; font-size: 11px !important; }
    .intro-title-h { font-size: 26px !important; line-height: 1.2 !important; }
    .feat-grid-3 { grid-template-columns: 1fr 1fr !important; }
    .difficulty-grid { grid-template-columns: 1fr 1fr !important; }
    .stats-grid-3 { grid-template-columns: 1fr 1fr !important; }
    .table-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
    /* GP/GC somem no mobile (sobra SG, que já resume os dois) — sem isso as
       tabelas de classificação empurravam o PTS (a coluna mais importante)
       pra fora da tela, escondido atrás de um scroll horizontal que ninguém
       descobria sozinho. */
    .table-col-hide-mobile { display: none !important; }
    .card-mob { padding: 16px 12px !important; }
    .squad-row-g { grid-template-columns: 36px 1fr auto 36px !important; gap: 8px !important; }
    .pitch-spot { font-size: 8px !important; }
    .pitch-spot-circle { width: 40px !important; height: 40px !important; }
    .pitch-spot-name { font-size: 7px !important; }
    .h1-mob { font-size: 24px !important; }
    .h2-mob { font-size: 18px !important; }
    .intro-card-mob { padding: 28px 16px 24px !important; }
    .formation-grid { grid-template-columns: 1fr 1fr !important; gap: 8px !important; }
    .tab-bar-scroll button { font-size: 11px !important; padding: 8px 4px 10px !important; gap: 3px !important; }
  }
  /* Faixa "N times lendários no elenco" rolando na home: em telas bem
     estreitas (iPhone SE/Android pequeno) o chip no tamanho normal mal
     cabe inteiro, então quase sempre só aparece metade de um chip cortado
     em cada ponta — fica com cara de quebrado. Encolhe o chip pra caber
     mais de um por vez. */
  @media (max-width: 420px) {
    .marquee-track { gap: 6px !important; }
    .intro-marquee-chip { font-size: 9.5px !important; padding: 4px 9px 4px 5px !important; gap: 4px !important; }
    .intro-marquee-chip-crest { width: 13px !important; height: 13px !important; }
  }
  input::placeholder, textarea::placeholder { color: var(--muted); opacity: 0.8; }
  input:focus, select:focus, textarea:focus { border-color: var(--gold) !important; outline: none; box-shadow: 0 0 0 3px rgba(194,154,69,0.18); }
  /* Barra de rolagem discreta em todo o app — a padrão do Chrome/Windows é
     larga e cinza-claro, e ficava gritando dentro dos modais escuros. */
  * { scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--line-strong); border-radius: 999px; border: 2px solid transparent; background-clip: padding-box; }
  ::-webkit-scrollbar-thumb:hover { background: var(--muted); background-clip: padding-box; border: 2px solid transparent; }
  ::-webkit-scrollbar-corner { background: transparent; }
  .draft-left::-webkit-scrollbar { width: 3px; }
  .formation-card:hover { background: var(--surface) !important; border-color: var(--gold) !important; transform: translateY(-3px); box-shadow: var(--shadow); }
  .formation-card:active { transform: translateY(0); }
  .mode-card-hover:hover { transform: translateY(-2px); box-shadow: var(--shadow-sm); }
  .mode-card-hover:active { transform: translateY(0); }
  /* Setinha dos cards da home desliza levemente e acende ao passar o mouse
     — reforça o "isso é clicável" sem precisar de mais nenhum elemento. */
  .mode-card-arrow-el { display: inline-block; }
  .mode-card-hover:hover .mode-card-arrow-el { transform: translateX(3px); opacity: 0.9 !important; }
`;

const styles = {
  page: { minHeight: '100vh', background: 'var(--bg)', color: 'var(--ink)', fontFamily: 'var(--font-body)', position: 'relative', overflowX: 'clip' },
  main: { maxWidth: 760, margin: '0 auto', padding: '32px 24px 80px', position: 'relative', zIndex: 1 },
  card: { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 20, padding: 28, boxShadow: 'var(--shadow-sm)' },
  h2: { fontFamily: 'var(--font-serif)', fontSize: 22, margin: '4px 0 20px' },
  eyebrow: { fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--gold-ink)' },
  draftTopRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  btnPrimary: { background: 'var(--green)', color: '#fff', border: 'none', borderRadius: 999, padding: '14px 28px', minHeight: 48, fontSize: 15, fontWeight: 600 },
  btnGhost: { background: 'transparent', color: 'var(--ink)', border: '1px solid var(--line-strong)', borderRadius: 999, padding: '12px 24px', minHeight: 44, fontSize: 14, fontWeight: 500, marginTop: 16, width: '100%' },
  btnSmall: { background: 'var(--green)', color: '#fff', border: 'none', borderRadius: 999, padding: '8px 16px', minHeight: 40, fontSize: 13, fontWeight: 600 },

  // minmax era 200px com um campinho de aspect-ratio 0.66 (mais alto que
  // largo) — cada card passava de 350px de altura só na área do campinho, e
  // no mobile (que forçava 1 coluna) virava quase uma tela inteira por
  // formação. Card menor + texto mais compacto (a descrição agora é uma
  // palavra só, sem o detalhamento entre parênteses) deixam mais formações
  // visíveis de uma vez, sem precisar rolar tanto.
  formationCard: {
    background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 12,
    padding: '12px 10px', color: 'var(--ink)', textAlign: 'center', cursor: 'pointer',
    transition: 'background 0.15s, border-color 0.15s, transform 0.15s, box-shadow 0.15s',
  },
  miniPitch: {
    position: 'relative', width: '100%', aspectRatio: '0.66',
    background: 'repeating-linear-gradient(180deg,var(--pitch) 0 14%,var(--pitch-2) 14% 28%)', borderRadius: 10,
    border: '1px solid rgba(15,31,23,0.15)', overflow: 'hidden',
  },
  miniDot: {
    position: 'absolute', width: 22, height: 22, borderRadius: '50%', transform: 'translate(-50%,-50%)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: '1px solid rgba(0,0,0,0.3)', boxShadow: '0 1px 3px rgba(0,0,0,0.35)', zIndex: 2,
  },

  pitchWrap: { margin: '20px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 },
  pitchField: { width: '100%', maxWidth: 380, aspectRatio: '0.68', boxShadow: 'var(--shadow)' },



  // Jogo ao vivo
  clockPulse: { width: 8, height: 8, borderRadius: '50%', background: 'var(--success)', animation: 'pulse 1s ease-in-out infinite' },

  // Outros jogos da rodada
  otherMatchesBox: { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: '16px', marginBottom: 20 },
  otherMatchRow: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', gap: 8, alignItems: 'center', padding: '6px 4px', fontSize: 13 },
  otherTeam: { textAlign: 'right', opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  otherScore: { fontFamily: 'var(--font-mono)', fontWeight: 700, textAlign: 'center', minWidth: 48, flexShrink: 0, background: 'var(--surface)', borderRadius: 6, padding: '2px 6px' },

  // Tabela de classificação
  sectionLabel: { fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--gold-ink)', marginBottom: 8, marginTop: 20 },

  // Resultado final
  statBox: { background: 'var(--surface)', borderRadius: 10, padding: '14px 10px', textAlign: 'center' },
  finalStatValue: { fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 700, color: 'var(--gold-ink)' },
  statLabel: { fontSize: 11, color: 'var(--muted)', marginTop: 4, textTransform: 'uppercase', letterSpacing: 0.5 },

  // Editor de time
  teamEditCard: { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, padding: '20px', marginBottom: 28, textAlign: 'left' },
  teamEditSep: { height: 1, background: 'var(--surface)', margin: '0 0 16px' },
  teamEditSection: { marginBottom: 14 },
  teamEditLabel: { display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 },
  colorGrid: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  teamInput: { width: '100%', background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 8, padding: '9px 12px', color: 'var(--ink)', fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' },
  // O popup nativo de <option> ignora o background semi-transparente do
  // <select> pai (a maioria dos navegadores desenha a lista com o fundo
  // padrão do sistema) — sem uma cor sólida explícita aqui, o texto claro
  // herdado ficava quase ilegível em cima de um fundo claro.
  selectOption: { background: 'var(--surface)', color: 'var(--ink)' },
  gameStatsBar: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap',
    gap: '6px 0', fontSize: 11.5, marginBottom: 22,
  },
  gameStatsPill: {
    display: 'inline-flex', alignItems: 'center', gap: 5,
    padding: '4px 12px', color: 'var(--ink-2)',
  },
  gameStatsDivider: { width: 3, height: 3, borderRadius: '50%', background: 'rgba(194,154,69,0.2)', flexShrink: 0 },

  // Intro screen
  introGlow: {
    position: 'absolute', top: '-18%', left: '50%', transform: 'translateX(-50%)',
    width: 560, height: 360, borderRadius: '50%', pointerEvents: 'none', zIndex: 0,
    background: 'radial-gradient(circle, rgba(194,154,69,0.16), rgba(194,154,69,0.1) 70%)',
  },
  introTitleAccent: {
    background: 'linear-gradient(135deg, var(--gold), var(--gold) 60%, #a87a28)',
    WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
  },
  // Rótulo de seção "— TEXTO —" com linhas finas dos dois lados, em vez de
  // texto solto centralizado: dá uma separação visual mais elegante entre
  // os blocos da home sem precisar de uma borda/divisória cheia.
  introSectionLabel: {
    display: 'flex', alignItems: 'center', gap: 14, justifyContent: 'center',
    fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 11, letterSpacing: 2,
    textTransform: 'uppercase', opacity: 0.55, marginBottom: 16, color: 'var(--ink)',
  },
  // Título de seção da home (Conquistas em destaque, Escolha o modo) — bem
  // maior/mais chamativo que teamEditLabel (que é um rótulo de campo
  // pequeno, usado em formulário/dificuldade/etc e não pode crescer senão
  // quebra essas outras telas). Barrinha dourada à esquerda marca o início
  // de cada seção (pedido: layout mais moderno/limpo pra home).
  homeSectionTitle: {
    display: 'flex', alignItems: 'center', gap: 10,
    fontFamily: 'var(--font-serif)', fontWeight: 700, fontSize: 18, letterSpacing: 0.2,
    opacity: 0.95, marginBottom: 14, color: 'var(--ink)',
  },
  introMarqueeWrap: {
    overflow: 'hidden', marginBottom: 36,
    maskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)',
    WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)',
  },
  // Card base reusada por todo mode-card/spotlight/social da home — ícone
  // num badge quadrado arredondado (em vez do emoji solto flutuando), pra
  // ler como um sistema de cards único em vez de botões com estilos soltos.
  btnIntro: { background: 'var(--green)', color: '#fff', border: 'none', borderRadius: 999, padding: '16px 40px', fontSize: 17, fontWeight: 700, cursor: 'pointer', letterSpacing: 0.3 },

  // Draft side-by-side layout
  // 380px = o maxWidth do próprio campinho (`pitchField`) — dar mais que
  // isso à coluna não deixaria ele maior, só sobraria vão vazio ao lado.
};
