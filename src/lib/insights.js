// Leituras da tabela para a tela do Simulador 2026 (redesenho de 2026-11-13).
// Tudo puro: recebe a tabela/listas e devolve números e frases. Não simula
// nada — o placar de cada jogo continua saindo só de prepareMatch
// (matchPrng + simAiMatch) em Simulator2026App.jsx.
import { applyResults as applyRoundToTable, zoneFor, DEFAULT_SERIE_A_RULES, RELEGATION_SPOTS } from './standings.js';

// Mesmas faixas da Tabela da carreira (getZoneInfo): G-7 (1º–5º Libertadores,
// 6º–7º pré), 8º–13º Sul-Americana, 17º–20º Z4.
// rules: serieARules(n) — G-7 por padrão, G-8 se abrir vaga.
export function zoneOf(pos, total = 20, rules = DEFAULT_SERIE_A_RULES) {
  const z = zoneFor('A', pos, total, { rules });
  if (!z) return null;
  return { key: z.key, label: { g4: 'Libertadores', g6: 'Pré-Liberta', sa: 'Sul-Americana', z4: 'Z4' }[z.key], color: z.color };
}

const posOf = (table, id) => table.findIndex(r => r.id === id) + 1;

// Forma dos últimos `count` jogos (reais + simulados), mais antigo → mais recente.
export function formOf(clubId, realResults, log, count = 5) {
  // jogo atrasado entra na ordem em que foi jogado: `playedAt` (reais) ou
  // a ordem do log (simulados)
  const all = [...realResults].sort((a, b) => (a.playedAt ?? a.round) - (b.playedAt ?? b.round));
  const games = [...all, ...log].filter(m => m.homeId === clubId || m.awayId === clubId);
  return games.slice(-count).map(m => {
    const home = m.homeId === clubId;
    const gf = home ? m.homeGoals : m.awayGoals;
    const ga = home ? m.awayGoals : m.homeGoals;
    return gf > ga ? 'V' : gf < ga ? 'D' : 'E';
  });
}

// Jogos que ainda faltam para cada clube (a partir do jogo atual).
export function remainingByClub(remainingMatches, fromIdx) {
  const left = {};
  for (const m of remainingMatches.slice(fromIdx)) {
    left[m.homeId] = (left[m.homeId] || 0) + 1;
    left[m.awayId] = (left[m.awayId] || 0) + 1;
  }
  return left;
}

const names = (rows, nameOf) => {
  const ns = rows.map(r => nameOf(r.id));
  if (ns.length <= 2) return ns.join(' e ');
  return `${ns.slice(0, 2).join(', ')} e mais ${ns.length - 2}`;
};

// "O que está em jogo" para um dos lados do próximo jogo: aplica uma
// vitória hipotética (1×0) com a mesma applyRoundToTable e compara posições.
// Se a vitória não muda nada de relevante, olha o risco de uma derrota.
export function stakesFor(table, match, clubId, nameOf, rules = DEFAULT_SERIE_A_RULES) {
  const G = rules.libSpots, GL = rules.short;
  const isHome = match.homeId === clubId;
  const win = { homeId: match.homeId, awayId: match.awayId, homeGoals: isHome ? 1 : 0, awayGoals: isHome ? 0 : 1 };
  const loss = { homeId: match.homeId, awayId: match.awayId, homeGoals: isHome ? 0 : 1, awayGoals: isHome ? 1 : 0 };
  const before = posOf(table, clubId);
  const row = table.find(r => r.id === clubId);
  const afterWinTable = applyRoundToTable(table, [win]);
  const afterWin = posOf(afterWinTable, clubId);
  const passed = table.filter((r, i) => i + 1 < before && posOf(afterWinTable, r.id) > afterWin && r.id !== clubId);
  const n = table.length;
  if (afterWin === 1 && before > 1) return 'Se vencer, assume a liderança.';
  if (before === 1) {
    const second = table[1];
    return `Se vencer, abre ${row.pts + 3 - second.pts} pts para o ${nameOf(second.id)}.`;
  }
  if (before > n - 4 && afterWin <= n - 4) return `Se vencer, sai do Z4${passed.length ? ` e passa ${names(passed, nameOf)}` : ''}.`;
  if (before > n - 4) {
    // Ainda no Z4 mesmo vencendo: a régua é o 16º, não o G-7.
    const gap = table[n - 5].pts - (row.pts + 3);
    return gap > 0 ? `Mesmo vencendo, segue no Z4, a ${gap} pt${gap === 1 ? '' : 's'} do ${nameOf(table[n - 5].id)}.` : 'Se vencer, encosta no 16º e briga para sair do Z4.';
  }
  if (before > G && afterWin <= G) return `Se vencer, entra no ${GL}${passed.length ? ` e passa ${names(passed, nameOf)}` : ''}.`;
  const afterLossTable = applyRoundToTable(table, [loss]);
  const afterLoss = posOf(afterLossTable, clubId);
  if (before <= n - 4 && afterLoss > n - 4) return 'Uma derrota pode deixá-lo no Z4.';
  if (before <= G && afterLoss > G) return `Uma derrota pode tirá-lo do ${GL}.`;
  if (passed.length) return `Se vencer, chega a ${row.pts + 3} pts e passa ${names(passed, nameOf)}.`;
  if (before > G) {
    const gap = table[G - 1].pts - (row.pts + 3);
    if (gap > 0 && gap <= 6) return `Se vencer, fica a ${gap} pt${gap === 1 ? '' : 's'} do ${GL}.`;
  }
  return `Se vencer, chega a ${row.pts + 3} pts.`;
}

// Rebaixados de verdade: pelo menos 16 clubes já fora de alcance. Sem
// jogos restantes, são simplesmente os 4 últimos (o desempate já ordenou).
export function relegatedOf(table, left = {}) {
  const n = table.length;
  if (!Object.values(left).some(v => v > 0)) return table.slice(n - RELEGATION_SPOTS).map(r => r.id);
  const maxPts = (r) => r.pts + 3 * (left[r.id] || 0);
  return table.filter(r => table.filter(o => o.id !== r.id && o.pts > maxPts(r)).length >= n - RELEGATION_SPOTS).map(r => r.id);
}

// Blocos "Disputas": título, G-7 e Z4 a partir da tabela atual e dos pontos
// ainda em jogo (3 por jogo restante de cada clube).
export function disputes(table, left, nameOf, rules = DEFAULT_SERIE_A_RULES) {
  const G = rules.libSpots, GL = rules.short;
  const maxPts = (r) => r.pts + 3 * (left[r.id] || 0);
  const n = table.length;
  const [leader, second] = table;
  const others = table.slice(1);
  const bestOther = Math.max(...others.map(maxPts));
  const leaderLeft = 3 * (left[leader.id] || 0);
  // Pontos que o líder precisa para ninguém mais alcançar (estritamente à
  // frente — empate em pontos iria para vitórias, então não conta como garantido).
  const need = Math.max(0, bestOther - leader.pts + 1);
  // Desempate oficial: pontos, depois vitórias. Para empatar em pontos com o
  // líder no máximo, o rival precisa vencer todos os jogos que faltam; se
  // nem assim chega ao número de vitórias que o líder já tem, não alcança.
  const canCatch = (r) => maxPts(r) > leader.pts
    || (maxPts(r) === leader.pts && (r.v || 0) + (left[r.id] || 0) >= (leader.v || 0));
  const championDecided = !others.some(canCatch);
  const title = {
    leader: leader.id, second: second.id, gap: leader.pts - second.pts, pointsLeft: leaderLeft,
    decided: championDecided, need,
    text: championDecided
      ? `${nameOf(leader.id)} é campeão: ninguém mais alcança.`
      : need <= leaderLeft
        ? `${nameOf(second.id)} ainda alcança. Com ${need} dos ${leaderLeft} pontos o ${nameOf(leader.id)} é campeão sem depender de ninguém.`
        : `O ${nameOf(leader.id)} depende de tropeços: mesmo vencendo tudo, alguém pode chegar a ${bestOther} pts.`,
  };
  // Última vaga do G-7 (7º) contra o primeiro de fora (8º).
  const fourth = table[G - 1], fifth = table[G];
  const g4 = {
    a: fourth.id, b: fifth.id, gap: fourth.pts - fifth.pts,
    text: fourth.pts === fifth.pts
      ? `${nameOf(fourth.id)} e ${nameOf(fifth.id)} empatados em ${fourth.pts}. Decide no saldo de vitórias.`
      : `${nameOf(fifth.id)} é o primeiro de fora, a ${fourth.pts - fifth.pts} pt${fourth.pts - fifth.pts === 1 ? '' : 's'} do ${GL}.`,
  };
  const relegated = relegatedOf(table, left);
  const safeLine = table[n - 5]; // 16º
  const z4Row = table[n - 4];    // 17º
  const nearZ4 = table.filter(r => Math.abs(r.pts - z4Row.pts) <= 4);
  const z4Open = relegated.length < 4;
  const z4 = {
    count: nearZ4.length, open: z4Open, relegated,
    text: !z4Open
      ? `Rebaixados: ${relegated.map(nameOf).join(', ')}.`
      : `${nearZ4.length} times em 4 pts do ${n - 3}º lugar, do ${nameOf(nearZ4[0].id)} (${nearZ4[0].pts}) ao ${nameOf(nearZ4[nearZ4.length - 1].id)} (${nearZ4[nearZ4.length - 1].pts}).${relegated.length ? ` Rebaixado${relegated.length > 1 ? 's' : ''}: ${relegated.map(nameOf).join(', ')}.` : ''}`,
    safeGap: safeLine.pts - z4Row.pts,
  };
  const maxLeft = Math.max(0, ...table.map(r => 3 * (left[r.id] || 0)));
  return { title, g4, z4, maxLeft };
}

// Classificação real ao fim da rodada 34 (ponto de partida das setas de movimento).
export function realBaselinePositions(initialTable) {
  return Object.fromEntries(initialTable.map((r, i) => [r.id, i + 1]));
}
