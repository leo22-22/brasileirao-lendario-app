// Simulador do Brasileirão 2027 — sub-app própria (igual o Modo Carreira),
// montada por App.jsx no lugar do corpo normal do jogo (ver `simulatorOpen`
// em App.jsx). Substituiu o Simulador 2026 quando a temporada real acabou
// (pedido do usuário, 2026-12-09). Liga inteira, JOGO POR JOGO, cada um pela
// mesma simulação ao vivo "tradicional" do Brasileirão clássico/Atual (placar
// e feed de eventos + MatchSummaryModal) — nunca o motor do Modo Carreira
// (liveMatchUI.jsx), que o usuário rejeitou para este modo.
// Começa do zero (rodada 1, todos com 0 pontos) com a tabela de jogos da
// planilha do usuário (src/data/brasileirao-2027-fixtures.js) e os 20 times
// da Série A 2027 (src/data/brasileirao-2027.js), com os elencos de 2026.
import { useEffect, useMemo, useRef, useState } from 'react';
import { TEAMS } from '../data/teams.js';
import { CLUB_LOGOS } from '../data/club-logos.js';
import { SERIE_A_2027_TEAM_IDS, SERIE_A_2027_FIXTURES } from '../data/brasileirao-2027.js';
import { ShareResultButton } from '../components/share/ShareResultButton.jsx';
import { teamStrength, aiSquadPlayers, simAiMatch, applyRoundToTable, matchPrng, buildLiveMatchEvents, MatchSummaryModal } from '../App.jsx';
import { matchOutcomeProbabilities } from '../lib/probability.js';
import { zoneOf, formOf, remainingByClub, stakesFor, disputes, realBaselinePositions } from '../lib/insights.js';
import { Icon, Modal, ConfirmInline } from '../ui/index.jsx';
import { LiveScoreboard, LiveFeed, LiveSeg, LiveButton, LiveSubsCard } from '../components/football/LiveMatchView.jsx';
import { CLUB_STADIUMS } from '../data/info-content.js';
import '../game/league/matchTab.css';
import '../game/league/league.css';
import './simulator2027.css';
import { displayName } from '../lib/displayName.js';
import { ClubCrest } from '../components/football/ClubCrest.jsx';
import { StandingsTable } from '../components/football/StandingsTable.jsx';
import { zoneFor, zoneLegendA, DEFAULT_SERIE_A_RULES } from '../lib/standings.js';
import { MatchPreviewCard, RoundGames } from '../components/football/MatchPreviewCard.jsx';
import { SeasonEndSummary } from '../components/football/SeasonEndSummary.jsx';
import RankingPointsNote from '../components/ranking/RankingPointsNote.jsx';
import * as api from '../api.js';

const SAVE_KEY = 'brl_simulator2027_save';
const TOTAL_ROUNDS = 38;
// Regra de vagas da Série A 2027: G-7 (1º–5º Libertadores, 6º–7º pré),
// 8º–13º Sul-Americana, Z4. Ninguém classificado por fora ainda.
const RULES = DEFAULT_SERIE_A_RULES;

// Todos os 380 jogos, um por um, na ordem da planilha (rodada a rodada e,
// dentro da rodada, pela coluna "Jogo").
const REMAINING_MATCHES = SERIE_A_2027_FIXTURES.flatMap((round, i) => round.map(m => ({ round: i + 1, homeId: m.homeId, awayId: m.awayId })));
// Muda quando a tabela de jogos muda: save de outra tabela é descartado.
const SAVE_BASE = `2027-A-${REMAINING_MATCHES.length}-${REMAINING_MATCHES[0].homeId}-${REMAINING_MATCHES[0].awayId}`;

function buildTeams() {
  return SERIE_A_2027_TEAM_IDS.map(id => {
    const t = TEAMS.find(tm => tm.id === id);
    const playersWithMeta = aiSquadPlayers(t);
    return {
      id: t.id, label: t.label, club: t.club, clubLogo: CLUB_LOGOS[t.club] || null, color: t.colors?.p,
      ovr: teamStrength(Object.fromEntries(playersWithMeta.map((p, i) => [i, p]))),
      players: playersWithMeta,
    };
  });
}

// Artilharia: só os gols dos jogos simulados aqui (a temporada começa do zero).
// Gol contra não conta. Empate: quem marcou primeiro fica na frente.
const playerLabel = (name) => name.replace(/\s*\([A-Z]{2,3}\)$/, '');
function buildArtilharia(log) {
  const rows = new Map();
  log.forEach(r => (r.goals || []).forEach(g => {
    if (g.own || !g.scorer) return;
    const key = `${g.teamId}::${g.scorer}`;
    const row = rows.get(key) || { key, teamId: g.teamId, name: g.scorer, total: 0 };
    row.total += 1;
    rows.set(key, row);
  }));
  return [...rows.values()].sort((a, b) => b.total - a.total);
}

function emptyTableRow(t) {
  return { id: t.id, label: t.label, club: t.club, clubLogo: t.clubLogo, pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 };
}

// Seed aleatória por temporada simulada: dentro da mesma temporada cada jogo
// é determinístico (ver `prepareMatch`); "recomeçar" sorteia outra.
function randomSeed() {
  return `sim2027-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Estado inicial: rodada 1, todo mundo zerado (em ordem alfabética até o
// primeiro jogo, igual a tabela antes da bola rolar).
function buildInitialState(teams, seed = randomSeed()) {
  const table = teams.map(emptyTableRow).sort((a, b) => displayName(a.club).localeCompare(displayName(b.club), 'pt-BR'));
  return { seed, base: SAVE_BASE, matchIdx: 0, table, log: [] };
}

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    // Save de antes de virar "jogo por jogo" (tinha roundIdx/history, não
    // matchIdx/log) — descarta e recomeça em vez de quebrar.
    if (parsed && typeof parsed.matchIdx !== 'number') return null;
    if (parsed && parsed.base !== SAVE_BASE) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistSave(save) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // ignora
  }
}

// Escudo do clube; sem logo, um círculo com a cor do clube. `ring` põe o
// escudo num círculo branco (cards escuros do redesenho de 2026-11-13).
const TeamCrest = ({ team, size = 22, ring = false }) => (ring
  ? <ClubCrest team={team} size={size} frame frameClass="fb-crest-ring" scale={0.72} />
  : <ClubCrest team={team} size={size} />);

// Monta o pacote de UMA partida (placar + timeline minuto a minuto já
// prontos) — o placar sai de uma seed determinística (matchPrng) derivada
// da seed da rodada de simulação (`save.seed`), então assistir ao vivo ou
// pular pro resultado final desse jogo nunca diverge.
function prepareMatch(seed, teamById, m) {
  const homeTeam = teamById[m.homeId];
  const awayTeam = teamById[m.awayId];
  const rand = matchPrng(seed, m.round, m.homeId, m.awayId);
  const sim = simAiMatch(homeTeam, awayTeam, rand);
  const homeXI = homeTeam.players.slice(0, 11);
  const awayXI = awayTeam.players.slice(0, 11);
  const events = buildLiveMatchEvents(sim, homeTeam, homeXI, awayTeam, awayXI);
  return {
    homeTeam, awayTeam,
    sim: { homeGoals: sim.homeGoals, awayGoals: sim.awayGoals, ratings: sim.ratings, events, homeGkName: sim.homeGkName, awayGkName: sim.awayGkName },
    result: {
      round: m.round, homeId: m.homeId, awayId: m.awayId, homeGoals: sim.homeGoals, awayGoals: sim.awayGoals,
      // Autores dos gols (pra artilharia). Gol contra fica marcado e não conta.
      goals: (sim.goals || []).map(g => ({ teamId: g.teamId, scorer: g.scorer, own: !!g.isOwnGoal })),
    },
  };
}

const SPEED_MS = { 1: 250, 1.5: 125, 2: 55 };

// Processa todo evento cujo minuto já passou, acumulando placar/feed em `st`
// (mutável) — mesma lógica do `tick()` do LiveMatchBox (App.jsx): cartão,
// lesão e substituição (já geradas pelo motor) entram no feed sem mexer no
// placar; gol soma no lado certo.
function advanceEvents(st, events, homeId) {
  while (st.evIdx < events.length && events[st.evIdx].minute <= st.minute) {
    const ev = events[st.evIdx];
    st.evIdx++;
    if (ev.type !== 'goal') {
      st.shown.push({ ...ev, homeScore: st.hs, awayScore: st.as });
      continue;
    }
    if (ev.teamId === homeId) st.hs++; else st.as++;
    st.shown.push({ ...ev, homeScore: st.hs, awayScore: st.as });
  }
}

// Motor de partida ao vivo "tradicional" — mesmo ritmo minuto a minuto
// (SPEED_MS) do LiveMatchBox do Brasileirão clássico/Atual, só que
// autocontido (sem o resto do estado de rodada/substituição/tática do jogo
// principal, que não existe aqui — não tem "meu time" nem escalação).
function useTraditionalLiveMatch(pending) {
  const [phase, setPhase] = useState('intro');
  const [minute, setMinute] = useState(0);
  const [score, setScore] = useState({ home: 0, away: 0 });
  const [shownEvents, setShownEvents] = useState([]);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const speedRef = useRef(1);
  const timerRef = useRef(null);
  const stateRef = useRef({ minute: 0, evIdx: 0, hs: 0, as: 0, shown: [] });

  useEffect(() => { speedRef.current = speed; }, [speed]);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    stateRef.current = { minute: 0, evIdx: 0, hs: 0, as: 0, shown: [] };
    setPhase('intro');
    setMinute(0);
    setScore({ home: 0, away: 0 });
    setShownEvents([]);
    setSpeed(1);
    setPaused(false);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [pending?.key]);

  if (!pending) return { phase: 'intro', minute: 0, score, shownEvents, speed, setSpeed, paused, start: () => {}, skipToEnd: () => {}, pause: () => {}, resume: () => {} };

  const homeId = pending.homeTeam.id;
  const events = pending.sim.events;

  const tick = () => {
    const st = stateRef.current;
    st.minute++;
    advanceEvents(st, events, homeId);
    setMinute(st.minute);
    setScore({ home: st.hs, away: st.as });
    if (st.shown.length > 0) setShownEvents([...st.shown]);
    if (st.minute >= 90) {
      setScore({ home: pending.sim.homeGoals, away: pending.sim.awayGoals });
      setPhase('done');
      return;
    }
    timerRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
  };

  const start = () => {
    setPhase('playing');
    timerRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
  };

  // Pausar só segura o relógio: o resultado e os eventos já saíram prontos de prepareMatch.
  const pause = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setPaused(true);
  };
  const resume = () => {
    setPaused(false);
    timerRef.current = setTimeout(tick, SPEED_MS[speedRef.current] ?? 250);
  };

  const skipToEnd = () => {
    setPaused(false);
    if (timerRef.current) clearTimeout(timerRef.current);
    const st = stateRef.current;
    st.minute = 1000;
    advanceEvents(st, events, homeId);
    st.minute = 90;
    setMinute(90);
    setShownEvents([...st.shown]);
    setScore({ home: pending.sim.homeGoals, away: pending.sim.awayGoals });
    setPhase('done');
  };

  return { phase, minute, score, shownEvents, speed, setSpeed, paused, start, skipToEnd, pause, resume };
}

// Tela de partida ao vivo — mesmo motor/feed "tradicional" e o mesmo
// MatchSummaryModal do Brasileirão clássico/Atual; o redesenho de
// 2026-11-13 só troca cores e componentes para o padrão creme (estrutura,
// velocidades 1x/1.5x/2x e "Pular pro resultado" iguais).
function LiveMatchScreen({ pending, matchNo, totalMatches, table, upcoming, teamById, nameOf, onFinish, onBack, onQuick, isLast, seasonLeftAfter }) {
  const { homeTeam, awayTeam, result } = pending;
  const { phase, minute, score, shownEvents, speed, setSpeed, paused, start, skipToEnd, pause, resume } = useTraditionalLiveMatch(pending);
  // Resumo do fim de jogo aberto por padrão; o X só fecha (não avança).
  const [summaryOpen, setSummaryOpen] = useState(true);
  useEffect(() => { if (phase === 'done') setSummaryOpen(true); }, [phase, pending?.key]);
  const [confirmBack, setConfirmBack] = useState(false);
  const posOf = (t, id) => t.findIndex(r => r.id === id) + 1;
  const rowOf = (t, id) => t.find(r => r.id === id);
  const status = phase === 'intro' ? 'pre' : phase === 'done' ? 'done' : paused ? 'paused' : 'live';
  const title = `Rodada ${result.round}`;
  const hp = posOf(table, homeTeam.id), ap = posOf(table, awayTeam.id);
  const stadium = CLUB_STADIUMS[homeTeam.club];

  // "Se terminar assim": placar parcial aplicado numa CÓPIA da tabela
  // (mesma conta do simulador). Recalcula só quando o placar muda.
  const partial = useMemo(() => applyRoundToTable(table, [{ homeId: homeTeam.id, awayId: awayTeam.id, homeGoals: score.home, awayGoals: score.away }]), [table, score.home, score.away, homeTeam.id, awayTeam.id]);
  const moves = useMemo(() => table.map(r => ({ id: r.id, b: posOf(table, r.id), a: posOf(partial, r.id) })).filter(m => m.b !== m.a && m.id !== homeTeam.id && m.id !== awayTeam.id), [table, partial, homeTeam.id, awayTeam.id]);
  const finalTable = useMemo(() => applyRoundToTable(table, [result]), [table, result]);
  const rulesBefore = RULES;
  const rulesAfter = RULES;
  const decidedAfter = useMemo(() => disputes(finalTable, seasonLeftAfter, nameOf, rulesAfter), [finalTable, seasonLeftAfter, nameOf, rulesAfter]);

  const crest = (t, size) => <TeamCrest team={t} size={size} ring />;
  const side = (t) => {
    const r = rowOf(table, t.id);
    return { id: t.id, raw: t, name: displayName(t.club), crest: crest(t, 72), sub: `${posOf(table, t.id)}º · ${r?.pts ?? 0} pts` };
  };
  const odds = matchOutcomeProbabilities(homeTeam, awayTeam);
  const SPEEDS = [{ id: 1, label: '1x' }, { id: 1.5, label: '1,5x' }, { id: 2, label: '2x' }];
  const afterSub = (id) => {
    const p2 = posOf(finalTable, id);
    const r = rowOf(finalTable, id);
    if (decidedAfter.title.decided && decidedAfter.title.leader === id) return `${p2}º · campeão`;
    if (decidedAfter.z4.relegated.includes(id)) return `${p2}º · rebaixado`;
    return `${p2}º · ${r?.pts ?? 0} pts`;
  };
  const impact = table.map(r => ({ id: r.id, b: posOf(table, r.id), a: posOf(finalTable, r.id) }))
    .filter(m => m.b !== m.a || m.id === homeTeam.id || m.id === awayTeam.id)
    .sort((x, y) => (y.b - y.a) - (x.b - x.a))
    .slice(0, 6)
    .map(m => ({
      key: m.id, name: nameOf(m.id),
      text: decidedAfter.z4.relegated.includes(m.id) && m.b === m.a ? 'rebaixado' : m.b === m.a ? `segue ${m.a}º` : `${m.b}º → ${m.a}º`,
      tone: m.a < m.b ? 'up' : m.a > m.b || decidedAfter.z4.relegated.includes(m.id) ? 'down' : null,
    }));

  const header = (
    <div className="sl-h">
      <div className="sl-mono-crest" aria-hidden="true">2027</div>
      <div style={{ minWidth: 0 }}>
        <span className="ng-mono">Simulador do Brasileirão 2027 · jogo {matchNo} de {totalMatches}</span>
        <h1>{title}</h1>
        <div className="lg-tags">
          <span className="lg-tag">{displayName(homeTeam.club)} {hp}º × {displayName(awayTeam.club)} {ap}º</span>
          {status === 'live' && <span className="lg-tag lg-tag-gold">Ao vivo</span>}
          {status === 'paused' && <span className="lg-tag lg-tag-gold">Pausado</span>}
        </div>
      </div>
      <button type="button" className="lg-btn sl-back" onClick={() => (status === 'live' || status === 'paused' ? setConfirmBack(true) : onBack())}><Icon name="chevronLeft" size={14} />Voltar ao simulador</button>
    </div>
  );

  return (
    <div className="sl-wrap">
      {header}
      {confirmBack && (
        <ConfirmInline
          text="Voltar agora não muda o placar: o resultado deste jogo já está definido e volta igual quando você jogar de novo."
          confirmLabel="Voltar ao simulador" tone="dark"
          onConfirm={() => { setConfirmBack(false); onBack(); }} onCancel={() => setConfirmBack(false)}
        />
      )}
      <div className="sl-lay">
        <div className="sl-lc">
          {status === 'pre' ? (
            <MatchPreviewCard
              size="md"
              eyebrow={`Mando do ${displayName(homeTeam.club)}${stadium ? ` · ${stadium}` : ''}`}
              home={{ crest: crest(homeTeam, 72), name: displayName(homeTeam.club), sub: `${hp}º · ${rowOf(table, homeTeam.id)?.pts ?? 0} pts`, form: formOf(homeTeam.id, [], upcoming.log) }}
              away={{ crest: crest(awayTeam, 72), name: displayName(awayTeam.club), sub: `${ap}º · ${rowOf(table, awayTeam.id)?.pts ?? 0} pts`, form: formOf(awayTeam.id, [], upcoming.log) }}
              probs={{ home: odds.homeWin, draw: odds.draw, away: odds.awayWin }}
              actions={(
                <>
                  <button type="button" className="sm-b-o" onClick={onQuick}><Icon name="forward" size={16} />Só o resultado</button>
                  <button type="button" className="sm-b-g" onClick={start}><Icon name="play" size={16} />Jogar ao vivo</button>
                </>
              )}
            />
          ) : (
            <LiveScoreboard
              eyebrow={`Mando do ${displayName(homeTeam.club)}${stadium ? ` · ${stadium}` : ''}`}
              status={status}
              home={side(homeTeam)}
              away={side(awayTeam)}
              score={score}
              minute={minute}
              events={shownEvents}
              controls={status === 'done' ? (
                // Fechou o resumo pelo X: dá pra rever o jogo (lance a lance,
                // linha do tempo, trocas) e seguir quando quiser.
                <>
                  <LiveButton tone="ghost" icon="list" onClick={() => setSummaryOpen(true)}>Ver resumo</LiveButton>
                  <LiveButton icon={isLast ? 'trophy' : 'chevronRight'} onClick={() => onFinish(isLast ? 'end' : 'next')}>{isLast ? 'Ver campeão' : 'Próximo jogo'}</LiveButton>
                </>
              ) : (
                <>
                  <LiveSeg label="Velocidade" options={SPEEDS} value={speed} onChange={setSpeed} />
                  <LiveButton tone="ghost" icon="forward" onClick={skipToEnd}>Pular para o resultado</LiveButton>
                  {status === 'live' ? <LiveButton icon="clock" onClick={pause}>Pausar</LiveButton> : <LiveButton icon="play" onClick={resume}>Continuar</LiveButton>}
                </>
              )}
            />
          )}
          {status !== 'pre' && <LiveFeed events={shownEvents} homeId={homeTeam.id} homeName={displayName(homeTeam.club)} awayName={displayName(awayTeam.club)} minute={minute} status={status} />}
        </div>
        <div className="sl-side">
          {status !== 'pre' && (
            <section className="lg-card">
              <div className="lg-ch"><h3>Se terminar assim</h3><span className="lg-small">impacto na tabela</span></div>
              {[homeTeam, awayTeam].map(t => {
                const b = posOf(table, t.id), a2 = posOf(partial, t.id);
                return (
                  <div key={t.id} className="sl-imp">
                    <TeamCrest team={t} size={20} />
                    <div style={{ minWidth: 0 }}><b>{displayName(t.club)}</b><small>{rowOf(table, t.id)?.pts ?? 0} → {rowOf(partial, t.id)?.pts ?? 0} pts</small></div>
                    <span className={a2 < b ? 'tb-up' : a2 > b ? 'tb-dn' : 'sl-eq'}>{a2 === b ? `segue ${a2}º` : `${b}º → ${a2}º`}</span>
                  </div>
                );
              })}
              {moves.slice(0, 4).map(m => (
                <div key={m.id} className="sl-imp">
                  <TeamCrest team={teamById[m.id]} size={20} />
                  <div style={{ minWidth: 0 }}><b>{nameOf(m.id)}</b><small>{rowOf(table, m.id)?.pts ?? 0} pts</small></div>
                  <span className={m.a < m.b ? 'tb-up' : 'tb-dn'}>{m.b}º → {m.a}º</span>
                </div>
              ))}
            </section>
          )}
          <section className="lg-card">
            <div className="lg-ch"><h3>O que está em jogo</h3></div>
            {[homeTeam, awayTeam].map(t => (
              <div key={t.id} className="sl-imp sl-stk"><div><b>{displayName(t.club)}</b><small>{stakesFor(table, result, t.id, nameOf, rulesBefore)}</small></div></div>
            ))}
          </section>
          {status !== 'pre' && (
            <LiveSubsCard
              events={shownEvents}
              home={{ id: homeTeam.id, name: displayName(homeTeam.club), crest: <TeamCrest team={homeTeam} size={20} /> }}
              away={{ id: awayTeam.id, name: displayName(awayTeam.club), crest: <TeamCrest team={awayTeam} size={20} /> }}
            />
          )}
          {upcoming.next.length > 0 && (
            <section className="lg-card">
              <div className="lg-ch"><h3>Na sequência</h3><span className="lg-small">{`Rodada ${upcoming.next[0].m.round}`}</span></div>
              {upcoming.next.map(({ m, no }) => (
                <div key={no} className="sl-imp">
                  <TeamCrest team={teamById[m.homeId]} size={20} />
                  <div style={{ minWidth: 0 }}><b>{nameOf(m.homeId)} × {nameOf(m.awayId)}</b><small>jogo {no} de {totalMatches}</small></div>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>

      {status === 'done' && summaryOpen && (
        <MatchSummaryModal
          ratings={pending.sim.ratings}
          match={{ homeId: homeTeam.id, awayId: awayTeam.id }}
          score={{ homeGoals: score.home, awayGoals: score.away }}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          homeName={displayName(homeTeam.club)}
          awayName={displayName(awayTeam.club)}
          myTeamId={null}
          myTeamColor="#C29A45"
          events={shownEvents}
          eyebrow={`Fim de jogo · rodada ${result.round}`}
          eyebrowRight={`jogo ${matchNo} de ${totalMatches}`}
          homeSub={afterSub(homeTeam.id)}
          awaySub={afterSub(awayTeam.id)}
          impact={impact}
          secondary={{ label: 'Ver tabela', onClick: () => onFinish('table') }}
          nextText={upcoming.next[0] ? `Próximo: ${nameOf(upcoming.next[0].m.homeId)} × ${nameOf(upcoming.next[0].m.awayId)} · ${`Rodada ${upcoming.next[0].m.round}`}` : null}
          primaryLabel={isLast ? 'Ver campeão' : 'Próximo jogo'}
          primaryIcon={isLast ? 'trophy' : 'chevronRight'}
          onDismiss={() => onFinish(isLast ? 'end' : 'next')}
          onClose={() => setSummaryOpen(false)}
        />
      )}
    </div>
  );
}

// Agrupamento da faixa de progresso: uma célula por rodada (1 a 38).
const ROUND_GROUPS = (() => {
  const groups = [];
  REMAINING_MATCHES.forEach((m, idx) => {
    const key = `r${m.round}`;
    let g = groups.find(x => x.key === key);
    if (!g) { g = { key, round: m.round, idxs: [] }; groups.push(g); }
    g.idxs.push(idx);
  });
  return groups;
})();


export function Simulator2027App({ onExit, currentUser, onUser }) {
  const [teams] = useState(buildTeams);
  const [save, setSave] = useState(() => {
    const saved = loadSave();
    if (saved) return saved;
    // Grava a seed já na criação: sem isso, recarregar antes do 1º resultado
    // sorteava outra seed e o mesmo jogo saía com outro placar.
    const fresh = buildInitialState(teams);
    persistSave(fresh);
    return fresh;
  });
  const [pendingMatch, setPendingMatch] = useState(null); // { key, ...prepareMatch() } | null
  const [confirmReset, setConfirmReset] = useState(false);
  const [toast, setToast] = useState(null);
  const [viewGroup, setViewGroup] = useState(null);
  const roundCardRef = useRef(null);
  const stripRef = useRef(null);

  const teamById = Object.fromEntries(teams.map(t => [t.id, t]));
  const nameOf = (id) => displayName(teamById[id]?.club || '');
  const totalMatches = REMAINING_MATCHES.length;
  const nextMatch = save.matchIdx >= totalMatches ? null : REMAINING_MATCHES[save.matchIdx];
  const curRound = nextMatch ? nextMatch.round : TOTAL_ROUNDS + 1;

  // Temporada simulada inteira (380 jogos) vale +25 no ranking, uma por dia
  // (servidor). A chave é a seed da temporada: "Simular tudo novamente"
  // sorteia outra seed.
  const seasonDone = save.matchIdx >= totalMatches;
  const [rankingPoints, setRankingPoints] = useState(null);
  const rankingSentRef = useRef(null);
  useEffect(() => {
    if (!seasonDone) { setRankingPoints(null); return; }
    const key = `sim27-${save.seed}`;
    if (rankingSentRef.current === key) return;
    rankingSentRef.current = key;
    if (!currentUser) { setRankingPoints({ guest: true }); return; }
    setRankingPoints({ pending: true });
    api.submitModeResult({ mode: 'simulador', key, matches: totalMatches })
      .then(({ user, pointsEarned, capped, alreadyCounted }) => {
        if (user) onUser?.(user);
        setRankingPoints(alreadyCounted ? { already: true } : { points: pointsEarned || 0, capped: !!capped });
      })
      .catch(() => setRankingPoints({ error: true }));
  }, [seasonDone, save.seed, currentUser, onUser, totalMatches]);

  // Setas da classificação: posição em relação ao início da rodada atual.
  const roundStartPositions = useMemo(() => {
    const start = applyRoundToTable(buildInitialState(teams, 'base').table, save.log.filter(r => r.round < curRound));
    return realBaselinePositions(start);
  }, [teams, save.log, curRound]);

  // Faixa das 38 rodadas rola sozinha até a rodada atual (só na horizontal).
  useEffect(() => {
    const box = stripRef.current;
    const cur = box?.querySelector('[data-cur="1"]');
    if (box && cur) box.scrollLeft = Math.max(0, cur.offsetLeft - box.clientWidth / 2 + cur.offsetWidth / 2);
  }, [curRound, pendingMatch]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  function applyResult(current, result) {
    const table = applyRoundToTable(current.table, [result]);
    const next = { ...current, table, matchIdx: current.matchIdx + 1, log: [...current.log, result] };
    persistSave(next);
    return next;
  }

  const resultText = (r) => `R${r.round}: ${nameOf(r.homeId)} ${r.homeGoals} × ${r.awayGoals} ${nameOf(r.awayId)}`;

  const handlePlayMatch = () => {
    if (!nextMatch) return;
    setPendingMatch({ key: save.matchIdx, ...prepareMatch(save.seed, teamById, nextMatch) });
  };

  // "Só o resultado": o MESMO pacote do ao vivo (mesma seed/prepareMatch),
  // aplicado direto, sem tela de partida.
  const handleQuickResult = () => {
    if (!nextMatch) return;
    const { result } = prepareMatch(save.seed, teamById, nextMatch);
    setSave(prev => applyResult(prev, result));
    setToast(resultText(result));
  };

  // mode: 'next' (já abre o próximo jogo), 'table' (volta e rola até a
  // classificação), 'end' (último jogo: volta para o campeão).
  const handleFinishMatch = (mode) => {
    if (!pendingMatch) return;
    const r = pendingMatch.result;
    const nextSave = applyResult(save, r);
    setSave(nextSave);
    setToast(resultText(r));
    const nm = REMAINING_MATCHES[nextSave.matchIdx];
    if (mode === 'next' && nm) {
      setPendingMatch({ key: nextSave.matchIdx, ...prepareMatch(nextSave.seed, teamById, nm) });
      window.scrollTo?.(0, 0);
      return;
    }
    setPendingMatch(null);
    if (mode === 'table') requestAnimationFrame(() => document.getElementById('sm-tbl-h')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // Recomeça da rodada 1 com uma seed NOVA (aleatória).
  const handleSimulateAgain = () => {
    setPendingMatch(null);
    setConfirmReset(false);
    setViewGroup(null);
    const fresh = buildInitialState(teams);
    persistSave(fresh);
    setSave(fresh);
  };

  if (pendingMatch) {
    const idx = pendingMatch.key;
    const next = [idx + 1, idx + 2].filter(i => i < totalMatches).map(i => ({ m: REMAINING_MATCHES[i], no: i + 1 }));
    return (
      <LiveMatchScreen
        pending={pendingMatch}
        matchNo={idx + 1}
        totalMatches={totalMatches}
        table={save.table}
        upcoming={{ next, log: save.log }}
        seasonLeftAfter={remainingByClub(REMAINING_MATCHES, idx + 1)}
        teamById={teamById}
        nameOf={nameOf}
        isLast={idx + 1 >= totalMatches}
        onFinish={handleFinishMatch}
        onBack={() => setPendingMatch(null)}
        onQuick={() => { const r = pendingMatch.result; setSave(prev => applyResult(prev, r)); setPendingMatch(null); setToast(resultText(r)); }}
      />
    );
  }

  const table = save.table;
  const left = remainingByClub(REMAINING_MATCHES, save.matchIdx);
  const rules = RULES;
  const dsp = disputes(table, left, nameOf, rules);
  const pos = (id) => table.findIndex(r => r.id === id) + 1;
  const curGroup = nextMatch ? ROUND_GROUPS.find(g => g.idxs.includes(save.matchIdx)) : ROUND_GROUPS[ROUND_GROUPS.length - 1];
  const shownGroup = ROUND_GROUPS.find(g => g.key === viewGroup) || curGroup;
  const logByIdx = (idx) => (idx < save.matchIdx ? save.log[idx] : null);
  const playedInShown = shownGroup.idxs.filter(i => i < save.matchIdx).length;
  const lastResults = [...save.log].reverse().slice(0, 3);
  const artilharia = buildArtilharia(save.log);
  const topScorer = artilharia[0];
  const topScorers = topScorer ? artilharia.filter(r => r.total === topScorer.total) : [];
  const topScorerText = topScorers.map(r => `${playerLabel(r.name)} (${nameOf(r.teamId)})`).join(' e ') + (topScorer ? ` · ${topScorer.total} gols` : '');
  const topScorerTitle = topScorers.length > 1 ? 'Artilheiros' : 'Artilheiro';
  const hl = nextMatch ? new Set([nextMatch.homeId, nextMatch.awayId]) : new Set();
  const started = save.matchIdx > 0;

  const openGroup = (g) => {
    setViewGroup(g.key);
    requestAnimationFrame(() => roundCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // ── Card do próximo jogo / encerramento ──
  let hero;
  if (nextMatch) {
    const h = teamById[nextMatch.homeId], a = teamById[nextMatch.awayId];
    const odds = matchOutcomeProbabilities(h, a);
    const side = (t) => {
      const p = pos(t.id);
      const z = started ? zoneOf(p, table.length, rules) : null;
      return {
        crest: <TeamCrest team={t} size={76} ring />,
        name: displayName(t.club),
        sub: started ? `${p}º · ${table[p - 1].pts} pts${z && (z.key === 'g4' || z.key === 'z4') ? ` · ${z.label}` : ''}` : '1ª rodada',
        form: formOf(t.id, [], save.log),
      };
    };
    hero = (
      <MatchPreviewCard
        id="sm-next-h"
        eyebrow={`Próximo jogo · Rodada ${nextMatch.round} · jogo ${save.matchIdx + 1} de ${totalMatches}`}
        eyebrowRight={`Mando do ${displayName(h.club)}`}
        home={side(h)}
        away={side(a)}
        probs={{ home: odds.homeWin, draw: odds.draw, away: odds.awayWin }}
        stakes={started ? [h, a].map(t => ({ title: displayName(t.club), text: stakesFor(table, nextMatch, t.id, nameOf, rules) })) : undefined}
        actions={(
          <>
            <button type="button" className="sm-b-o" onClick={handleQuickResult}><Icon name="forward" size={16} />Só o resultado</button>
            <button type="button" className="sm-b-g" onClick={handlePlayMatch}><Icon name="play" size={16} />Jogar ao vivo</button>
          </>
        )}
      />
    );
  } else {
    const champ = table[0];
    const rel = table.slice(-4);
    const saldo = `${champ.gp - champ.gc > 0 ? '+' : ''}${champ.gp - champ.gc}`;
    hero = (
      <SeasonEndSummary
        id="sm-end-h"
        eyebrow="Brasileirão 2027 · simulação encerrada"
        crest={<TeamCrest team={teamById[champ.id]} size={92} ring />}
        championName={nameOf(champ.id)}
        championSub={`${champ.pts} pts · ${champ.v} vitórias · saldo ${saldo}`}
        facts={[
          { title: `Libertadores (${rules.short})`, text: table.slice(0, rules.libSpots).map(r => nameOf(r.id)).join(', ') },
          { title: 'Rebaixados', text: rel.map(r => nameOf(r.id)).join(', ') },
          ...(topScorer ? [{ title: topScorerTitle, text: topScorerText }] : []),
        ]}
        actions={(
          <>
            <ShareResultButton
              className="sm-b-o"
              cardData={{
                mode: 'Simulador 2027',
                title: `Campeão: ${nameOf(champ.id)}`,
                subtitle: 'Meu Brasileirão 2027, simulado jogo a jogo',
                teamLabel: nameOf(champ.id), teamLogo: teamById[champ.id]?.clubLogo, teamColor: teamById[champ.id]?.color,
                ...(topScorer ? { topScorer: { label: topScorerTitle, text: topScorerText } } : {}),
                goals: { for: champ.gp, against: champ.gc },
                stats: [
                  { label: 'Pontos', value: champ.pts },
                  { label: 'Vitórias', value: champ.v },
                  { label: 'Saldo', value: saldo },
                ],
                highlights: [
                  { label: `Libertadores (${rules.short})`, text: table.slice(0, rules.libSpots).map(r => nameOf(r.id)).join(', ') },
                  { label: 'Rebaixados', text: rel.map(r => nameOf(r.id)).join(', ') },
                  ...(topScorer ? [{ label: topScorerTitle, text: topScorerText }] : []),
                ],
              }}
            />
            <button type="button" className="sm-b-g" onClick={handleSimulateAgain}><Icon name="forward" size={16} />Simular tudo novamente</button>
          </>
        )}
      />
    );
  }

  return (
    <div className={`sm-wrap${nextMatch ? ' sm-has-next' : ''}`}>
      <div className="sm-top">
        <div style={{ minWidth: 0 }}>
          <button type="button" className="ng-back" style={{ marginBottom: 14 }} onClick={onExit}><Icon name="chevronLeft" size={14} />Voltar ao menu</button>
          <span className="ng-mono" style={{ display: 'block' }}>Série A 2027 · 38 rodadas · todos os jogos simulados um a um</span>
          <h1>Simulador do <em>Brasileirão 2027</em></h1>
        </div>
        <button type="button" className="ui-btn ui-btn-ghost ui-btn-md" onClick={() => setConfirmReset(true)} disabled={save.matchIdx === 0}><Icon name="forward" size={16} />Recomeçar a temporada</button>
      </div>

      <div className="ng-card sm-strip">
        <div className="sm-big">{save.matchIdx} <small>de {totalMatches} jogos</small></div>
        <div className="sm-rds-scroll" ref={stripRef}>
          <div className="sm-rds" style={{ gridTemplateColumns: `repeat(${ROUND_GROUPS.length}, minmax(64px, 1fr))` }}>
            {ROUND_GROUPS.map(g => {
              const isCur = g === curGroup && !!nextMatch;
              const done = g.idxs.filter(i => i < save.matchIdx).length;
              return (
                <button key={g.key} type="button" className="sm-rd" data-cur={isCur ? 1 : undefined} onClick={() => openGroup(g)} aria-label={`Rodada ${g.round}: ${done} de ${g.idxs.length} jogados. Ver jogos`}>
                  <small>{isCur ? <b>R{g.round}</b> : `R${g.round}`}{isCur ? ` · ${done}/${g.idxs.length}` : ''}</small>
                  <span className="sm-cells">{g.idxs.map(i => <i key={i} className={i < save.matchIdx ? 'sm-cf' : i === save.matchIdx ? 'sm-cn' : ''} />)}</span>
                </button>
              );
            })}
          </div>
        </div>
        <span className="ng-small">{totalMatches - save.matchIdx} jogo{totalMatches - save.matchIdx === 1 ? '' : 's'} restante{totalMatches - save.matchIdx === 1 ? '' : 's'}</span>
      </div>

      <div className="sm-lay">
        <div className="sm-lc">
          {hero}
          {seasonDone && <RankingPointsNote state={rankingPoints} />}
          <div className="sm-two">
            <section className="ng-card" ref={roundCardRef} aria-labelledby="sm-round-h" style={{ overflow: 'hidden', scrollMarginTop: 16 }}>
              <div className="ng-ch">
                <h3 id="sm-round-h">Rodada {shownGroup.round}</h3>
                <span className="ng-small">{playedInShown} de {shownGroup.idxs.length} jogado{shownGroup.idxs.length === 1 ? '' : 's'}</span>
              </div>
              <RoundGames games={shownGroup.idxs.map(i => {
                const m = REMAINING_MATCHES[i];
                const r = logByIdx(i);
                return {
                  key: i,
                  home: { name: nameOf(m.homeId), crest: <TeamCrest team={teamById[m.homeId]} size={20} /> },
                  away: { name: nameOf(m.awayId), crest: <TeamCrest team={teamById[m.awayId]} size={20} /> },
                  score: r ? { h: r.homeGoals, a: r.awayGoals } : null,
                  status: r ? 'played' : i === save.matchIdx ? 'now' : 'pending',
                };
              })} />
              {shownGroup !== curGroup && <div className="sm-more"><button type="button" className="ch-link" onClick={() => setViewGroup(null)}>Voltar para a rodada atual</button></div>}
            </section>

            <section className="ng-card" aria-labelledby="sm-disp-h" style={{ overflow: 'hidden' }}>
              <div className="ng-ch"><h3 id="sm-disp-h">Disputas</h3><span className="ng-small">{dsp.maxLeft ? `até ${dsp.maxLeft} pts em jogo por time` : 'tudo decidido'}</span></div>
              {!started ? (
                <div className="sm-race"><small>A bola ainda não rolou: os 20 times começam com 0 ponto. Novorizontino, Juventude, Vila Nova e Fortaleza estreiam depois de subir da Série B.</small></div>
              ) : (
                <>
                  <div className="sm-race">
                    <div className="sm-rr"><span><b>{dsp.title.decided ? 'Campeão' : 'Título'}</b> · {nameOf(dsp.title.leader)}{dsp.title.decided ? '' : ` × ${nameOf(dsp.title.second)}`}</span><b className="sm-num">{dsp.title.decided ? '✓' : `${dsp.title.gap} pts`}</b></div>
                    {!dsp.title.decided && dsp.title.pointsLeft > 0 && (
                      <div className="sm-bar2" role="img" aria-label={`O líder precisa de ${dsp.title.need} dos ${dsp.title.pointsLeft} pontos restantes`}>
                        <i style={{ left: 0, width: '100%', background: 'var(--success-soft)' }} />
                        <i style={{ left: 0, width: `${Math.min(100, (dsp.title.need / dsp.title.pointsLeft) * 100)}%`, background: 'var(--green-2)' }} />
                      </div>
                    )}
                    <small>{dsp.title.text}</small>
                  </div>
                  <div className="sm-race">
                    <div className="sm-rr"><span><b>{rules.short}</b> · {nameOf(dsp.g4.a)} × {nameOf(dsp.g4.b)}</span><b className="sm-num">{dsp.g4.gap} pt{dsp.g4.gap === 1 ? '' : 's'}</b></div>
                    <small>{dsp.g4.text}</small>
                  </div>
                  <div className="sm-race">
                    <div className="sm-rr"><span><b>Z4</b> · {dsp.z4.open ? `${dsp.z4.count} times em 4 pts` : 'definido'}</span><b className="sm-num" style={{ color: dsp.z4.open ? 'var(--danger)' : 'var(--ink-2)' }}>{dsp.z4.open ? 'Aberto' : 'Definido'}</b></div>
                    <small>{dsp.z4.text}</small>
                  </div>
                </>
              )}
              <div className="sm-race">
                <div className="sm-rr"><span><b>Últimos resultados</b></span></div>
                <small>{lastResults.length ? lastResults.map((r, i) => <span key={i} style={{ display: 'block' }}>{resultText(r)}</span>) : 'Nenhum jogo simulado ainda.'}</small>
              </div>
            </section>
          </div>
        </div>

        <div className="sm-rc">
        <section className="ng-card sm-tbl" aria-labelledby="sm-tbl-h">
          <div className="sm-tbl-hd"><h3 id="sm-tbl-h">Classificação</h3><span className="ng-small">{started ? 'setas: posição em relação ao início da rodada' : 'todos com 0 ponto'}</span></div>
          <StandingsTable
            rows={table}
            zoneFor={(p, total) => zoneFor('A', p, total, { rules })}
            prevPositions={started ? roundStartPositions : undefined}
            showForm={false}
            highlightIds={[...hl]}
            renderCrest={(id) => <TeamCrest team={teamById[id]} size={18} />}
            renderTeamName={(row) => nameOf(row.id)}
            caption={`Classificação do Brasileirão 2027 após ${save.matchIdx} jogos simulados`}
            legend={zoneLegendA(rules)}
            legendNote={nextMatch ? 'Em destaque: os dois times do próximo jogo' : null}
          />
        </section>

        <section className="ng-card sm-tbl sm-art" aria-labelledby="sm-art-h">
          <div className="sm-tbl-hd"><h3 id="sm-art-h">Artilharia</h3><span className="ng-small">gols nos jogos simulados</span></div>
          {artilharia.length ? (
            <ol className="sm-art-list">
              {artilharia.slice(0, 10).map((r, i) => (
                <li key={r.key}>
                  <span className="sm-art-pos">{i + 1}</span>
                  <TeamCrest team={teamById[r.teamId]} size={18} />
                  <span className="sm-art-nm"><b>{playerLabel(r.name)}</b><small>{nameOf(r.teamId)}</small></span>
                  <span className="sm-art-sim" />
                  <b className="sm-art-tot" aria-label={`${r.total} gols`}>{r.total}</b>
                </li>
              ))}
            </ol>
          ) : <p className="ng-small" style={{ margin: 0 }}>Ninguém marcou ainda. A artilharia aparece com os primeiros gols.</p>}
        </section>
        </div>
      </div>

      {nextMatch && (
        <div className="sm-mobile-cta">
          <button type="button" className="sm-b-g" onClick={handlePlayMatch}><Icon name="play" size={16} />Jogar ao vivo</button>
        </div>
      )}

      <div className="sr-only" aria-live="polite">{toast ? `Fim de jogo. ${toast}` : ''}</div>
      {toast && <div className="sm-toast" role="status"><Icon name="check" size={16} /><span>{toast}</span><button type="button" onClick={() => setToast(null)} aria-label="Fechar aviso"><Icon name="close" size={14} /></button></div>}

      {confirmReset && (
        <Modal onClose={() => setConfirmReset(false)} maxWidth={420} labelledBy="sm-reset-h">
          <h3 id="sm-reset-h" style={{ fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 24, margin: '0 0 8px' }}>Recomeçar a temporada?</h3>
          <p style={{ color: 'var(--muted)', margin: '0 0 18px', lineHeight: 1.5 }}>Os {save.matchIdx} jogo{save.matchIdx === 1 ? '' : 's'} já simulado{save.matchIdx === 1 ? '' : 's'} são apagados e a temporada recomeça da rodada 1, com novos resultados.</p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="ui-btn ui-btn-ghost ui-btn-md" style={{ flex: 1 }} onClick={() => setConfirmReset(false)} autoFocus>Cancelar</button>
            <button type="button" className="ui-btn ui-btn-danger ui-btn-md" style={{ flex: 1 }} onClick={handleSimulateAgain}>Recomeçar</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
