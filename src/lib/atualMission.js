// Desafio do dia — Brasileirão 2027.
//
// Uma missão por dia, igual pra todo mundo (semeada pela data, como a
// Supercopa): "assuma o Grêmio na rodada 27 e tire o time do Z4 até o fim".
// A liga é a Série A 2027 (tabela de jogos da planilha, ver
// data/brasileirao-2027.js). Como 2027 ainda não tem placar real, as
// rodadas anteriores à inicial são SIMULADAS de forma determinística pela
// data (missionResultsBefore): todo mundo vê a mesma tabela no mesmo dia.
// Dali em diante é o motor de sempre. Cumpriu = +500 no ranking (servidor:
// /me/atual-mission-result). Módulo puro (sem React, sem App.jsx) pra
// poder testar em Node.

import { SERIE_A_2027_TEAM_IDS, SERIE_A_2027_FIXTURES } from '../data/brasileirao-2027.js';
import { TEAMS } from '../data/teams.js';
import { applyResults, LIBERTADORES_SPOTS as G } from './standings.js';

export const ATUAL_MISSION_POINTS = 500;
export const MISSION_SEASON = 2027;
export const MISSION_TEAM_IDS = SERIE_A_2027_TEAM_IDS;
export const MISSION_FIXTURES = SERIE_A_2027_FIXTURES;

// Rodada em que a pessoa assume (1-based). 22..33 = de 6 a 17 rodadas pela frente.
const START_MIN = 22;
const START_MAX = 33;
const TOTAL_ROUNDS = 38;

export const MISSION_TYPES = {
  z4: { target: 16, verb: 'Tirar do Z4', goal: 'terminar fora da zona de rebaixamento (16º ou melhor)' },
  // chave 'g4' mantida (missões salvas); a meta hoje é o G-7.
  g4: { target: G, verb: `Levar ao G${G}`, goal: `terminar entre os ${G} primeiros` },
  titulo: { target: 1, verb: 'Ser campeão', goal: 'terminar em 1º lugar' },
};

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
  return h >>> 0;
}

export function missionDateKey(now = new Date()) {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

// Força de cada clube pro sorteio dos placares simulados: média dos 11
// melhores OVR do elenco (dados de teams.js).
const STRENGTH = new Map(MISSION_TEAM_IDS.map(id => {
  const ovrs = (TEAMS.find(t => t.id === id)?.players || []).map(p => p.ovr || 70).sort((a, b) => b - a).slice(0, 11);
  return [id, ovrs.length ? ovrs.reduce((a, b) => a + b, 0) / ovrs.length : 72];
}));
function poisson(lambda, rand) {
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rand(); } while (p > L && k < 10);
  return k - 1;
}
function simulatedScore(dateKey, round, homeId, awayId) {
  const rand = makePrng(hashSeed(`mission${MISSION_SEASON}|${dateKey}|${round}|${homeId}|${awayId}`));
  const diff = (STRENGTH.get(homeId) - STRENGTH.get(awayId)) / 10;
  return {
    round, homeId, awayId,
    homeGoals: poisson(1.3 * Math.exp(0.55 * diff), rand),
    awayGoals: poisson(0.98 * Math.exp(-0.55 * diff), rand),
  };
}

/**
 * Placares das rodadas ANTERIORES a startRound (1-based), simulados pela
 * data — cada jogo tem a própria seed, então a rodada 5 sai igual seja qual
 * for a rodada inicial do dia.
 */
export function missionResultsBefore(dateKey, startRound) {
  const out = [];
  for (let r = 1; r < startRound; r++) {
    for (const m of MISSION_FIXTURES[r - 1] || []) out.push(simulatedScore(dateKey, r, m.homeId, m.awayId));
  }
  return out;
}

/** Tabela (ordenada) antes da rodada startRound. labelOf(id) opcional. */
export function missionTableBefore(dateKey, startRound, labelOf = (id) => id) {
  const zero = MISSION_TEAM_IDS.map(id => ({ id, label: labelOf(id), pts: 0, pj: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 }));
  return applyResults(zero, missionResultsBefore(dateKey, startRound));
}

// Missões possíveis numa tabela: só as que têm chance real (distância em
// pontos compatível com as rodadas que faltam) e que ainda não estão
// cumpridas (quem já está fora do Z4 não ganha "tire do Z4").
function candidatesFor(table, remaining) {
  const out = [];
  const ptsAt = (pos) => table[pos - 1]?.pts ?? 0;
  table.forEach((row, i) => {
    const pos = i + 1;
    if (pos >= 17) {
      const gap = ptsAt(16) - row.pts;
      if (gap <= Math.max(3, Math.round(remaining * 1.2))) out.push({ type: 'z4', teamId: row.id, startPos: pos, gap });
    } else if (pos >= G + 1 && pos <= G + 5) {
      const gap = ptsAt(G) - row.pts;
      if (gap <= Math.max(3, Math.round(remaining * 0.9))) out.push({ type: 'g4', teamId: row.id, startPos: pos, gap });
    } else if (pos >= 2 && pos <= G) {
      const gap = ptsAt(1) - row.pts;
      if (gap <= Math.max(3, Math.round(remaining * 0.8))) out.push({ type: 'titulo', teamId: row.id, startPos: pos, gap });
    }
  });
  return out;
}

/**
 * Missão do dia. Determinística pela data. Devolve
 * { dateKey, teamId, type, targetPosition, startRound, remaining, startPos, gap, verb, goal }.
 */
export function getAtualMission(now = new Date()) {
  const dateKey = missionDateKey(now);
  const prng = makePrng(hashSeed(`atual-mission-${dateKey}`));
  // Z4 aparece mais (é o exemplo-base do modo); G-7 e título se alternam.
  const typeOrder = prng() < 0.5 ? ['z4', 'g4', 'titulo'] : prng() < 0.5 ? ['g4', 'z4', 'titulo'] : ['titulo', 'z4', 'g4'];
  for (let attempt = 0; attempt < 24; attempt++) {
    const startRound = START_MIN + Math.floor(prng() * (START_MAX - START_MIN + 1));
    const remaining = TOTAL_ROUNDS - startRound + 1;
    const cands = candidatesFor(missionTableBefore(dateKey, startRound), remaining);
    for (const type of typeOrder) {
      const ofType = cands.filter(c => c.type === type);
      if (!ofType.length) continue;
      const pick = ofType[Math.floor(prng() * ofType.length)];
      const meta = MISSION_TYPES[type];
      return { dateKey, season: MISSION_SEASON, ...pick, startRound, remaining, targetPosition: meta.target, verb: meta.verb, goal: meta.goal };
    }
  }
  // Não deve acontecer (sempre há alguém no Z4); fallback fixo.
  const startRound = START_MAX;
  const table = missionTableBefore(dateKey, startRound);
  const last = table[table.length - 1];
  return { dateKey, season: MISSION_SEASON, type: 'z4', teamId: last.id, startPos: 20, gap: table[15].pts - last.pts, startRound, remaining: TOTAL_ROUNDS - startRound + 1, targetPosition: 16, ...MISSION_TYPES.z4 };
}

export function missionSucceeded(mission, finalPosition) {
  return Number.isInteger(finalPosition) && finalPosition <= mission.targetPosition;
}

// ── Tentativa do dia (no aparelho) ──────────────────────────────────────
const DONE_KEY = 'brl_atual_mission_done';
export function readAtualMissionDone() {
  try { return localStorage.getItem(DONE_KEY); } catch { return null; }
}
export function markAtualMissionDone(dateKey) {
  try { localStorage.setItem(DONE_KEY, dateKey); } catch { /* sem storage */ }
}
