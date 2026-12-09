import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import pool, { toPublicUser, USERNAME_RE, type UserRow } from '../db.js';
import { requireAuth } from '../auth.js';

const router = Router();
router.use(requireAuth);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Colunas que o cliente pode atualizar diretamente (sem tratamento especial).
const SIMPLE_FIELDS = ['team_name', 'team_color', 'team_logo', 'team_coach', 'team_city', 'team_stadium', 'goal_audio'] as const;

// 26 estados + Distrito Federal — usado tanto pra validar team_uf quanto pro
// filtro de região do ranking global.
export const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

async function getUserOr404(userId: number, res: import('express').Response): Promise<UserRow | null> {
  const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
  const row = rows[0];
  if (!row) {
    res.status(404).json({ error: 'Conta não encontrada.' });
    return null;
  }
  return row;
}

router.get('/', async (req, res) => {
  const row = await getUserOr404(req.userId!, res);
  if (!row) return;
  // Chamado sempre que o app carrega com uma sessão válida — melhor sinal de
  // "jogador ativo" que login sozinho (o token fica salvo entre sessões).
  pool.query('UPDATE users SET last_active_at = NOW() WHERE id = ?', [row.id]).catch(err => console.error('[touch last_active_at]', err));
  res.json({ user: toPublicUser(row) });
});

router.put('/', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;

    const body = req.body ?? {};
    const updates: Record<string, unknown> = {};

    // Trocar email ou senha é o tipo de mudança que, se um token vazado
    // (XSS, log, device compartilhado) chegasse à mão errada, sequestraria a
    // conta pro invasor sem o dono perceber — exige a senha atual como
    // segunda confirmação, igual qualquer conta de verdade faz.
    if ('email' in body || 'password' in body) {
      if (typeof body.currentPassword !== 'string' || !body.currentPassword) {
        return res.status(400).json({ error: 'Informe sua senha atual para alterar email ou senha.' });
      }
      const ok = await bcrypt.compare(body.currentPassword, current.password_hash);
      if (!ok) {
        return res.status(401).json({ error: 'Senha atual incorreta.' });
      }
    }

    for (const field of SIMPLE_FIELDS) {
      if (field in body) {
        if (body[field] !== null && typeof body[field] !== 'string') {
          return res.status(400).json({ error: `Campo ${field} inválido.` });
        }
        updates[field] = body[field];
      }
    }

    if ('team_uf' in body) {
      if (body.team_uf !== null && typeof body.team_uf !== 'string') {
        return res.status(400).json({ error: 'UF inválida.' });
      }
      const normalizedUf = body.team_uf ? body.team_uf.trim().toUpperCase() : null;
      if (normalizedUf !== null && !BRAZIL_UFS.includes(normalizedUf)) {
        return res.status(400).json({ error: 'UF inválida.' });
      }
      updates.team_uf = normalizedUf;
    }

    if ('username' in body) {
      if (typeof body.username !== 'string') {
        return res.status(400).json({ error: 'Nome de usuário inválido.' });
      }
      const normalizedUsername = body.username.trim();
      if (!USERNAME_RE.test(normalizedUsername)) {
        return res.status(400).json({ error: 'Nome de usuário deve ter de 3 a 20 caracteres (letras, números, ponto, hífen ou underscore).' });
      }
      if (normalizedUsername !== current.username) {
        const [existing] = await pool.query<RowDataPacket[]>('SELECT id FROM users WHERE username = ? AND id != ?', [normalizedUsername, userId]);
        if (existing.length > 0) {
          return res.status(409).json({ error: 'Esse nome de usuário já está em uso.' });
        }
      }
      updates.username = normalizedUsername;
    }

    if ('email' in body) {
      if (typeof body.email !== 'string') {
        return res.status(400).json({ error: 'Email inválido.' });
      }
      const normalizedEmail = body.email.trim().toLowerCase();
      if (!EMAIL_RE.test(normalizedEmail)) {
        return res.status(400).json({ error: 'Email inválido.' });
      }
      if (normalizedEmail !== current.email) {
        const [existing] = await pool.query<RowDataPacket[]>('SELECT id FROM users WHERE email = ? AND id != ?', [normalizedEmail, userId]);
        if (existing.length > 0) {
          return res.status(409).json({ error: 'Já existe uma conta com esse email.' });
        }
      }
      updates.email = normalizedEmail;
    }

    if ('password' in body) {
      if (typeof body.password !== 'string' || body.password.length < 6) {
        return res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres.' });
      }
      updates.password_hash = await bcrypt.hash(body.password, 10);
    }

    const columns = Object.keys(updates);
    if (columns.length === 0) {
      return res.json({ user: toPublicUser(current) });
    }

    const setClause = columns.map(col => `${col} = ?`).join(', ');
    const values = columns.map(col => updates[col]);
    await pool.query(`UPDATE users SET ${setClause} WHERE id = ?`, [...values, userId]);

    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]) });
  } catch (err) {
    console.error('[update me]', err);
    return res.status(500).json({ error: 'Erro interno ao atualizar a conta.' });
  }
});

// Registra o resultado de uma temporada encerrada (Brasileirão ou Copa) e
// atualiza títulos/pontos de ranking/conquistas da conta. Chamado pelo cliente
// ao chegar na tela de resultado, só quando o usuário está logado.
router.post('/season-result', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;

    const body = req.body ?? {};
    // Série B (modo "serieab") entra no ranking como um Brasileirão normal —
    // títulos, posição e conquistas contam do mesmo jeito — mas os pontos de
    // campanha valem metade: é uma divisão mais fraca que a Série A.
    const gameMode = body.gameMode === 'copa' ? 'copa' : 'brasileirao';
    const isSerieB = body.gameMode === 'serieab' && body.division === 'B';
    const champion = !!body.champion;
    const position = Number.isFinite(body.position) ? Number(body.position) : null;
    const losses = Number.isFinite(body.losses) ? Number(body.losses) : null;
    const gotTopScorerAward = !!body.gotTopScorerAward;
    // V/E/D da campanha que acabou de terminar — acumulados na carreira pro
    // "Ver Clube". matchesPlayed é derivado aqui (soma dos 3), não confiado
    // direto do cliente, pra nunca ficar inconsistente com wins+draws+losses.
    const wins = Number.isFinite(body.wins) ? Math.max(0, Number(body.wins)) : 0;
    const draws = Number.isFinite(body.draws) ? Math.max(0, Number(body.draws)) : 0;
    const lossesCount = losses ?? 0;
    const matchesPlayed = wins + draws + lossesCount;
    // Estatísticas de carreira (acumuladas em todas as temporadas/copas) e
    // flags desse resultado específico — usadas pras conquistas de marcos
    // (gols/assistências/gols sofridos/saldo) e de campanha invicta/multiplayer.
    const goalsScored = Number.isFinite(body.goalsScored) ? Math.max(0, Number(body.goalsScored)) : 0;
    const goalsConceded = Number.isFinite(body.goalsConceded) ? Math.max(0, Number(body.goalsConceded)) : 0;
    const assistsMade = Number.isFinite(body.assistsMade) ? Math.max(0, Number(body.assistsMade)) : 0;
    const unbeaten = !!body.unbeaten;
    const isMultiplayer = !!body.multiplayer;
    // Overall do time (média do XI, com casa decimal) e do melhor jogador
    // individual escalado NESTA temporada — comparados com o recorde salvo
    // pra decidir se bateu marco novo (nunca diminui, só o maior dos dois).
    const teamOvr = Number.isFinite(body.teamOvr) ? Number(body.teamOvr) : null;
    const seasonBestPlayerOvr = Number.isFinite(body.bestPlayerOvr) ? Number(body.bestPlayerOvr) : null;

    // Blindagem contra resultado forjado (chamada direta à API, sem passar
    // pelo cliente): nenhum campeonato real passa desses tetos — Brasileirão/
    // Série A-B têm 38 rodadas (Copa, bem menos), e overall vai de 40 a 99.
    // Sem isso, um POST manual com números arbitrários (goalsScored: 999999,
    // champion: true) inflava ranking_points e destravava conquistas na hora.
    const MAX_SEASON_MATCHES = 40;
    const MAX_SEASON_STAT = 500;
    if (
      matchesPlayed > MAX_SEASON_MATCHES ||
      goalsScored > MAX_SEASON_STAT ||
      goalsConceded > MAX_SEASON_STAT ||
      assistsMade > MAX_SEASON_STAT ||
      (position != null && (position < 1 || position > 20)) ||
      (teamOvr != null && (teamOvr < 0 || teamOvr > 99)) ||
      (seasonBestPlayerOvr != null && (seasonBestPlayerOvr < 0 || seasonBestPlayerOvr > 99))
    ) {
      return res.status(400).json({ error: 'Resultado de temporada inválido.' });
    }

    let titlesBr = current.titles_brasileirao;
    let titlesCopa = current.titles_copa;
    let bestPosition = current.best_position;
    const seasonsPlayed = current.seasons_played + 1;
    let unbeatenTitlesBr = current.unbeaten_titles_brasileirao;
    let unbeatenTitlesCopa = current.unbeaten_titles_copa;
    let multiplayerWins = current.multiplayer_wins;

    if (champion) {
      if (gameMode === 'brasileirao') titlesBr += 1; else titlesCopa += 1;
      if (unbeaten) {
        if (gameMode === 'brasileirao') unbeatenTitlesBr += 1; else unbeatenTitlesCopa += 1;
      }
      if (isMultiplayer) multiplayerWins += 1;
    }
    if (gameMode === 'brasileirao' && position != null) {
      bestPosition = bestPosition == null ? position : Math.min(bestPosition, position);
    }

    const careerGoals = current.career_goals + goalsScored;
    const careerAssists = current.career_assists + assistsMade;
    const careerConceded = current.career_conceded + goalsConceded;
    const seasonGoalDiff = goalsScored - goalsConceded;
    const bestGoalDiff = current.best_goal_diff == null ? seasonGoalDiff : Math.max(current.best_goal_diff, seasonGoalDiff);

    // Pontos da temporada = campanha × dificuldade + gols feitos - gols sofridos.
    //
    // Os gols valem 1:1 em qualquer dificuldade: são o sinal de time e tática,
    // e numa temporada de 38 rodadas vêm às dezenas, então é o que mais pesa.
    // Quem marca muito sobe, quem leva goleada desce — e o saldo pode ficar
    // NEGATIVO numa campanha ruim (é essa a intenção; ranking_points é INT
    // com sinal).
    //
    // O multiplicador cai só sobre a campanha (título/colocação) porque medimos
    // que, sem ele, a regra dos gols PUNIA quem jogava difícil: no Lendário a
    // média era 16º lugar com 48 gols feitos e 61 sofridos (-7,7 pts por
    // temporada), enquanto no Fácil dava 5,5º com 62x51 (+26). Farmar o Fácil
    // rendia mais que encarar o Lendário. Com o peso, um título no Lendário
    // vale ~4x um no Fácil e uma campanha ruim lá fica perto de zero em vez de
    // negativa — arriscar a dificuldade alta deixa de ser prejuízo.
    const DIFFICULTY_WEIGHT: Record<string, number> = {
      facil: 0.5, normal: 1, dificil: 1.75, lendario: 3,
    };
    const difficulty = typeof body.difficulty === 'string' ? body.difficulty : 'normal';
    const weight = DIFFICULTY_WEIGHT[difficulty] ?? 1;

    let campaignPoints = 5; // participação
    if (champion) campaignPoints = gameMode === 'brasileirao' ? 50 : 40;
    else if (gameMode === 'brasileirao' && position != null) campaignPoints = Math.max(5, 21 - position);
    if (isSerieB) campaignPoints *= 0.5;
    // Arredonda só a campanha (o peso gera fração); os gols já são inteiros.
    const pointsEarned = Math.round(campaignPoints * weight) + goalsScored - goalsConceded;
    const rankingPoints = current.ranking_points + pointsEarned;

    const newBestTeamOvr = teamOvr != null ? Math.max(Number(current.best_team_ovr) || 0, teamOvr) : current.best_team_ovr;
    const newBestPlayerOvr = seasonBestPlayerOvr != null ? Math.max(current.best_player_ovr || 0, seasonBestPlayerOvr) : current.best_player_ovr;
    const totalMatchesPlayed = current.career_matches_played + matchesPlayed;
    const totalWins = current.career_wins + wins;

    const before = new Set(JSON.parse(current.achievements || '[]'));
    const after = new Set(before);
    const totalTitles = titlesBr + titlesCopa;
    if (totalTitles >= 1) after.add('first_title');
    if (totalTitles >= 3) after.add('dynasty');
    if (seasonsPlayed >= 10) after.add('veteran');
    if (bestPosition != null && bestPosition <= 3) after.add('podium_finish');
    if (bestPosition != null && bestPosition <= 5) after.add('top5_finish');
    if (bestPosition != null && bestPosition <= 10) after.add('top10_finish');
    if (gameMode === 'brasileirao' && losses === 0) after.add('unbeaten_season');
    if (gotTopScorerAward) after.add('golden_boot');
    // Campanha turbulenta (humor) e artilharia de uma única temporada — usam
    // o resultado DESSA temporada, não o total acumulado de carreira.
    if (lossesCount >= 15) after.add('turbulent_season');
    if (goalsScored >= 50) after.add('season_goals_50');
    if (goalsScored >= 100) after.add('season_goals_100');
    if (goalsScored >= 150) after.add('season_goals_150');
    // Título por dificuldade — o multiplicador de pontos já existia, mas
    // nenhuma conquista reconhecia especificamente ter encarado (e vencido)
    // no nível mais duro.
    if (champion) after.add(`champion_${difficulty}`);
    if (champion && unbeaten && (difficulty === 'dificil' || difficulty === 'lendario')) after.add(`unbeaten_${difficulty}`);
    // Série A/B: subiu de divisão ou foi campeão da Série B.
    if (body.divisionMove === 'promoted') after.add('serieab_promoted');
    if (champion && isSerieB) after.add('serieab_champion_b');

    // Gera os `after.add` de uma família de marcos por contador (mesmo campo
    // pra todos os thresholds) — evita repetir o mesmo `.forEach` de novo pra
    // cada família (gols, assistências, partidas, etc.), que só mudavam a
    // lista de números e o prefixo do id.
    const addTiers = (value: number, prefix: string, thresholds: number[]) => {
      thresholds.forEach(n => { if (value >= n) after.add(`${prefix}_${n}`); });
    };
    // Mesmas listas do catálogo no cliente (App.jsx, ACHIEVEMENT_CATALOG) —
    // manter os dois em sincronia é o que faz uma conquista existir E
    // conseguir ser desbloqueada.
    const CAREER_TIERS = [10, 25, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 10000, 12500, 15000, 17500, 20000, 25000, 30000, 40000, 50000, 75000, 100000];
    const VOLUME_TIERS = [10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000];
    const SQUAD_OVR_TIERS = Array.from({ length: 25 }, (_, i) => 75 + i); // 75..99
    const TEAM_OVR_TIERS = Array.from({ length: 20 }, (_, i) => 80 + i); // 80..99
    const GOAL_DIFF_TIERS = [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 100, 120, 150, 200];
    const TITLE_TIERS = [5, 10, 15, 25, 50, 100];
    const SEASON_TIERS = [15, 20, 25, 50, 75, 100, 150, 200];
    const MP_WINS_TIERS = [5, 15, 25, 50, 100, 250];

    // Marcos de carreira (gols/assistências/gols sofridos acumulados)
    addTiers(careerGoals, 'goals', CAREER_TIERS);
    addTiers(careerAssists, 'assists', CAREER_TIERS);
    addTiers(careerConceded, 'conceded', CAREER_TIERS);

    // Saldo de gols (melhor campanha individual)
    addTiers(Math.max(0, bestGoalDiff), 'goal_diff', GOAL_DIFF_TIERS);

    // Campeão invicto (Brasileirão e/ou Copa do Brasil) e o "dose dupla" das duas
    if (champion && unbeaten && gameMode === 'brasileirao') after.add('unbeaten_league_champion');
    if (champion && unbeaten && gameMode === 'copa') after.add('unbeaten_cup_champion');
    if (unbeatenTitlesBr > 0 && unbeatenTitlesCopa > 0) after.add('perfect_double');
    addTiers(unbeatenTitlesBr, 'unbeaten_br', [5, 10]);
    addTiers(unbeatenTitlesCopa, 'unbeaten_copa', [5, 10]);

    // Multiplayer
    if (isMultiplayer && champion) after.add('multiplayer_win');
    if (multiplayerWins >= 10) after.add('multiplayer_veteran');
    addTiers(multiplayerWins, 'mpwins', MP_WINS_TIERS);

    // Elenco de encher os olhos (melhor jogador individual já escalado) e
    // time de encher os olhos (melhor overall médio do XI já alcançado)
    if (newBestPlayerOvr != null) addTiers(newBestPlayerOvr, 'squad_ovr', SQUAD_OVR_TIERS);
    if (newBestTeamOvr != null) addTiers(newBestTeamOvr, 'team_ovr', TEAM_OVR_TIERS);

    // Volume de carreira (jogos disputados, vitórias, empates e derrotas)
    const totalDraws = current.career_draws + draws;
    const totalLosses = current.career_losses + lossesCount;
    addTiers(totalMatchesPlayed, 'matches', VOLUME_TIERS);
    addTiers(totalWins, 'wins', VOLUME_TIERS);
    addTiers(totalDraws, 'draws', VOLUME_TIERS);
    addTiers(totalLosses, 'losses', VOLUME_TIERS);

    // Títulos e temporadas em maior escala (as versões "uma vez" já existem acima)
    addTiers(totalTitles, 'titles', TITLE_TIERS);
    addTiers(seasonsPlayed, 'seasons', SEASON_TIERS);

    const newlyUnlocked = [...after].filter(a => !before.has(a));

    await pool.query(
      `UPDATE users SET titles_brasileirao=?, titles_copa=?, seasons_played=?, best_position=?, ranking_points=?, achievements=?,
       career_goals=?, career_assists=?, career_conceded=?, best_goal_diff=?, unbeaten_titles_brasileirao=?, unbeaten_titles_copa=?, multiplayer_wins=?,
       career_matches_played=career_matches_played+?, career_wins=career_wins+?, career_draws=career_draws+?, career_losses=career_losses+?,
       best_team_ovr=?, best_player_ovr=?
       WHERE id=?`,
      [
        titlesBr, titlesCopa, seasonsPlayed, bestPosition, rankingPoints, JSON.stringify([...after]),
        careerGoals, careerAssists, careerConceded, bestGoalDiff, unbeatenTitlesBr, unbeatenTitlesCopa, multiplayerWins,
        matchesPlayed, wins, draws, lossesCount,
        newBestTeamOvr, newBestPlayerOvr,
        userId,
      ]
    );
    // Um evento por temporada, com os pontos ganhos NESSA hora — é o que
    // sustenta o ranking diário/semanal/mensal (soma dos eventos numa janela
    // de tempo, ver GET /api/leaderboard). Grava até quando pointsEarned é
    // zero ou negativo (campanha ruim): uma semana fraca tem que puxar a
    // soma da janela pra baixo igual puxa o total vitalício.
    await pool.query('INSERT INTO ranking_events (user_id, points) VALUES (?, ?)', [userId, pointsEarned]);

    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]), newlyUnlocked });
  } catch (err) {
    console.error('[season-result]', err);
    return res.status(500).json({ error: 'Erro interno ao registrar o resultado da temporada.' });
  }
});

// Supercopa do dia (Desafio do Dia). Registra TODO resultado (vitória,
// empate ou derrota) — é o que alimenta a sequência de dias seguidos e o
// ranking do dia. Pontos de ranking só na vitória: +50, ou +100 no chefão
// de domingo. `dateKey` vem do cliente no formato "AAAA-M-D" (a mesma
// semente do sorteio do adversário, hora local); aceitamos só hoje/ontem/
// amanhã em relação ao servidor (fuso), pra não dar pra farmar dias.
// Cliente antigo só mandava { dateKey } e só na vitória — vira 'win'.
const DAILY_CHALLENGE_POINTS = 50;
const DAILY_BOSS_POINTS = 100;
const DATE_KEY_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;

function parseDateKey(key: string): Date | null {
  const m = key.match(DATE_KEY_RE);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3]) ? null : d;
}
const toDateKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
export const isBossDateKey = (key: string) => parseDateKey(key)?.getUTCDay() === 0;

router.post('/daily-challenge-result', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;

    const dateKey = typeof req.body?.dateKey === 'string' ? req.body.dateKey.slice(0, 10) : '';
    const day = parseDateKey(dateKey);
    if (!day) return res.status(400).json({ error: 'dateKey inválido.' });
    const now = Date.now();
    if (Math.abs(day.getTime() - now) > 2 * 86400000) {
      return res.status(400).json({ error: 'Supercopa de outro dia.' });
    }
    const rawResult = req.body?.result;
    const result = rawResult === 'draw' || rawResult === 'loss' ? rawResult : 'win';
    const clampGoals = (v: unknown) => (Number.isFinite(v) ? Math.min(20, Math.max(0, Math.round(Number(v)))) : 0);
    const goalsFor = clampGoals(req.body?.goalsFor);
    const goalsAgainst = clampGoals(req.body?.goalsAgainst);
    const isBoss = isBossDateKey(dateKey);

    // Um registro por conta por dia (UNIQUE) — repetir a chamada não muda nada.
    const [ins] = await pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO daily_challenge_results (user_id, date_key, result, goals_for, goals_against, is_boss) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, dateKey, result, goalsFor, goalsAgainst, isBoss ? 1 : 0],
    );
    if (ins.affectedRows === 0) {
      return res.json({ user: toPublicUser(current), alreadyClaimed: true });
    }

    const yesterday = toDateKey(new Date(day.getTime() - 86400000));
    const streak = current.last_daily_played_date === yesterday ? (current.daily_streak || 0) + 1
      : current.last_daily_played_date === dateKey ? (current.daily_streak || 1) : 1;
    const bestStreak = Math.max(current.daily_best_streak || 0, streak);

    let pointsEarned = 0;
    if (result === 'win' && current.last_daily_points_date !== dateKey) {
      pointsEarned = isBoss ? DAILY_BOSS_POINTS : DAILY_CHALLENGE_POINTS;
    }
    await pool.query(
      `UPDATE users SET ranking_points = ranking_points + ?, daily_streak = ?, daily_best_streak = ?, last_daily_played_date = ?${pointsEarned ? ', last_daily_points_date = ?' : ''} WHERE id = ?`,
      pointsEarned ? [pointsEarned, streak, bestStreak, dateKey, dateKey, userId] : [0, streak, bestStreak, dateKey, userId],
    );
    if (pointsEarned) await pool.query('INSERT INTO ranking_events (user_id, points) VALUES (?, ?)', [userId, pointsEarned]);

    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]), pointsEarned, streak, isBoss });
  } catch (err) {
    console.error('[daily-challenge-result]', err);
    return res.status(500).json({ error: 'Erro interno ao registrar o Desafio do Dia.' });
  }
});

// Brasileirão Atual — Desafio do dia: a missão (time, rodada inicial e
// objetivo) sai da data no cliente, igual pra todo mundo. Uma por conta por
// dia (UNIQUE); como a missão pode levar alguns dias pra terminar (até 19
// rodadas, com save), aceita dateKey de até 7 dias atrás.
const ATUAL_MISSION_POINTS = 500;
const ATUAL_MISSION_TYPES = new Set(['z4', 'g4', 'titulo', 'g6']);
router.post('/atual-mission-result', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;
    const dateKey = typeof req.body?.dateKey === 'string' ? req.body.dateKey.slice(0, 10) : '';
    const day = parseDateKey(dateKey);
    if (!day) return res.status(400).json({ error: 'dateKey inválido.' });
    const diff = Date.now() - day.getTime();
    if (diff < -2 * 86400000 || diff > 8 * 86400000) {
      return res.status(400).json({ error: 'Missão de outro dia.' });
    }
    const teamId = typeof req.body?.teamId === 'string' ? req.body.teamId.slice(0, 40) : '';
    const missionType = String(req.body?.missionType || '');
    const startRound = Number(req.body?.startRound);
    const targetPosition = Number(req.body?.targetPosition);
    const finalPosition = Number(req.body?.finalPosition);
    const validInt = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
    if (!teamId || !ATUAL_MISSION_TYPES.has(missionType) || !validInt(startRound, 1, 38)
      || !validInt(targetPosition, 1, 20) || !validInt(finalPosition, 1, 20)) {
      return res.status(400).json({ error: 'Missão inválida.' });
    }
    const success = finalPosition <= targetPosition;
    const [ins] = await pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO atual_mission_results (user_id, date_key, team_id, mission_type, start_round, target_position, final_position, success) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, dateKey, teamId, missionType, startRound, targetPosition, finalPosition, success ? 1 : 0],
    );
    if (ins.affectedRows === 0) {
      return res.json({ user: toPublicUser(current), alreadyClaimed: true, success, pointsEarned: 0 });
    }
    const pointsEarned = success ? ATUAL_MISSION_POINTS : 0;
    if (pointsEarned) {
      await pool.query('UPDATE users SET ranking_points = ranking_points + ? WHERE id = ?', [pointsEarned, userId]);
      await pool.query('INSERT INTO ranking_events (user_id, points) VALUES (?, ?)', [userId, pointsEarned]);
    }
    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]), success, pointsEarned });
  } catch (err) {
    console.error('[atual-mission-result]', err);
    return res.status(500).json({ error: 'Erro interno ao registrar a missão.' });
  }
});

// Multiplayer (Fase 9): registra o resultado de uma partida online (sala,
// partida rápida ou duelo) uma vez por conta (`matchKey` = seed da sala,
// igual pra todos os peers). Duelo soma no placar V/E/D; ligas e Copa só
// entram no histórico (o título já conta em multiplayer_wins via
// season-result).
const MP_MODES = new Set(['duelo', 'serieab', 'brasileirao', 'copa', 'atual2026']);
const DUEL_POINTS: Record<string, number> = { win: 30, draw: 10, loss: 5 };
const DUEL_DAILY_CAP = 10;

async function addRankingPoints(userId: number, points: number) {
  if (!points) return;
  await pool.query('UPDATE users SET ranking_points = ranking_points + ? WHERE id = ?', [points, userId]);
  await pool.query('INSERT INTO ranking_events (user_id, points) VALUES (?, ?)', [userId, points]);
}
const MP_OUTCOMES = new Set(['win', 'draw', 'loss', 'title', 'place']);
async function mpHistory(userId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT game_mode, outcome, position, opponent, score, created_at FROM multiplayer_matches WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 10',
    [userId],
  );
  return rows.map(r => ({ gameMode: r.game_mode, outcome: r.outcome, position: r.position, opponent: r.opponent, score: r.score, at: r.created_at }));
}
router.post('/multiplayer-result', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;
    const matchKey = typeof req.body?.matchKey === 'string' ? req.body.matchKey.slice(0, 64) : '';
    const gameMode = String(req.body?.gameMode || '');
    const outcome = String(req.body?.outcome || '');
    const position = Number.isInteger(req.body?.position) && req.body.position >= 1 && req.body.position <= 40 ? req.body.position : null;
    const opponent = typeof req.body?.opponent === 'string' ? req.body.opponent.trim().slice(0, 40) || null : null;
    const score = typeof req.body?.score === 'string' && /^\d{1,2} x \d{1,2}$/.test(req.body.score) ? req.body.score : null;
    if (!matchKey || !MP_MODES.has(gameMode) || !MP_OUTCOMES.has(outcome)) return res.status(400).json({ error: 'Resultado inválido.' });
    const [ins] = await pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO multiplayer_matches (user_id, match_key, game_mode, outcome, position, opponent, score) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, matchKey, gameMode, outcome, position, opponent, score],
    );
    let pointsEarned = 0;
    if (ins.affectedRows > 0) {
      const col = gameMode === 'duelo' ? ({ win: 'mp_duel_wins', draw: 'mp_duel_draws', loss: 'mp_duel_losses' } as Record<string, string>)[outcome] : null;
      await pool.query(`UPDATE users SET mp_games = mp_games + 1${col ? `, ${col} = ${col} + 1` : ''} WHERE id = ?`, [userId]);
      // X1 vale ranking: vitória +30, derrota +5 (jogou até o fim), até
      // DUEL_DAILY_CAP duelos pontuados por dia — o teto segura conta
      // combinada jogando duelo atrás de duelo só pra farmar ponto.
      // Ligas e Copa em sala já pontuam por season-result.
      if (gameMode === 'duelo') {
        const base = DUEL_POINTS[outcome] || 0;
        if (base > 0) {
          const [cnt] = await pool.query<RowDataPacket[]>(
            "SELECT COUNT(*) AS n FROM multiplayer_matches WHERE user_id = ? AND game_mode = 'duelo' AND points > 0 AND created_at >= CURDATE()",
            [userId],
          );
          if (Number(cnt[0]?.n || 0) < DUEL_DAILY_CAP) pointsEarned = base;
        }
        if (pointsEarned) {
          await pool.query('UPDATE multiplayer_matches SET points = ? WHERE id = ?', [pointsEarned, ins.insertId]);
          await addRankingPoints(userId, pointsEarned);
        }
      }
    }
    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]), counted: ins.affectedRows > 0, pointsEarned, history: await mpHistory(userId) });
  } catch (err) {
    console.error('[multiplayer-result]', err);
    return res.status(500).json({ error: 'Erro interno ao registrar a partida.' });
  }
});
router.get('/multiplayer-history', async (req, res) => {
  try { return res.json({ history: await mpHistory(req.userId!) }); }
  catch (err) { console.error('[multiplayer-history]', err); return res.status(500).json({ error: 'Erro interno.' }); }
});

// Pontos dos modos que não têm season-result: Desafio por link, Modo
// Carreira e Simulador 2027. O cliente manda o resultado; a conta de pontos
// é toda aqui (o cliente só exibe). `key` deduplica (mesmo resultado não
// conta duas vezes) e cada modo tem um teto por dia.
// Mexeu aqui, mexe no PontosDoRanking (App.jsx), que explica as regras.
const MODE_DAILY_CAP: Record<string, number> = { link: 5, career: 5, simulador: 1 };
const LINK_POINTS: Record<string, number> = { win: 20, draw: 8, loss: 3 };
const SIMULADOR_POINTS = 25;
const clampInt = (v: unknown, lo: number, hi: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

/** Temporada do Modo Carreira: campanha por divisão + Copa + saldo de gols. */
function careerSeasonPoints(b: Record<string, unknown>): number | null {
  const division = b.division === 'A' || b.division === 'B' ? b.division : null;
  const position = clampInt(b.position, 1, 20);
  const goalsFor = clampInt(b.goalsFor, 0, 200);
  const goalsAgainst = clampInt(b.goalsAgainst, 0, 200);
  const copaStage = b.copaStage == null ? null : clampInt(b.copaStage, 0, 5);
  if (!division || position == null || goalsFor == null || goalsAgainst == null) return null;
  const promoted = !!b.promoted;
  const fired = !!b.fired;
  let campaign: number;
  if (division === 'A') campaign = position === 1 ? 60 : Math.max(5, 21 - position);
  else campaign = position === 1 ? 30 : position === 2 ? 25 : promoted ? 20 : Math.max(3, Math.round((21 - position) / 2));
  if (fired) campaign = 0;
  const copa = copaStage === 5 ? 40 : copaStage === 4 ? 15 : copaStage === 3 ? 5 : 0;
  // Na Série B o saldo vale metade: lá a diferença técnica é maior e o
  // campeão da B não pode render mais que o campeão da A.
  const rawSaldo = Math.max(-60, Math.min(60, goalsFor - goalsAgainst));
  const saldo = division === 'A' ? rawSaldo : Math.round(rawSaldo / 2);
  return campaign + copa + saldo;
}

router.post('/mode-result', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const mode = String(b.mode || '');
    const key = typeof b.key === 'string' ? b.key.slice(0, 64) : '';
    if (!MODE_DAILY_CAP[mode] || !key) return res.status(400).json({ error: 'Resultado inválido.' });

    let points: number | null = null;
    if (mode === 'link') points = LINK_POINTS[String(b.result)] ?? null;
    else if (mode === 'career') points = careerSeasonPoints(b);
    else if (mode === 'simulador') points = clampInt(b.matches, 380, 380) != null ? SIMULADOR_POINTS : null;
    if (points == null) return res.status(400).json({ error: 'Resultado inválido.' });

    // Teto do dia: só contam os resultados que já renderam ponto hoje.
    const [cnt] = await pool.query<RowDataPacket[]>(
      'SELECT COUNT(*) AS n FROM mode_results WHERE user_id = ? AND mode = ? AND points <> 0 AND created_at >= CURDATE()',
      [userId, mode],
    );
    const capped = Number(cnt[0]?.n || 0) >= MODE_DAILY_CAP[mode];
    const pointsEarned = capped ? 0 : points;
    const [ins] = await pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO mode_results (user_id, mode, result_key, points) VALUES (?, ?, ?, ?)',
      [userId, mode, key, pointsEarned],
    );
    if (ins.affectedRows === 0) return res.json({ user: toPublicUser(current), alreadyCounted: true, pointsEarned: 0 });
    await addRankingPoints(userId, pointsEarned);
    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]), pointsEarned, capped, dailyCap: MODE_DAILY_CAP[mode] });
  } catch (err) {
    console.error('[mode-result]', err);
    return res.status(500).json({ error: 'Erro interno ao registrar os pontos.' });
  }
});

// Copa do Brasil Lendária: registra a campanha que acabou e devolve o
// recorde + as últimas campanhas. `campaignKey` (gerado no cliente a partir
// da campanha) evita contar a mesma Copa duas vezes ao reabrir a tela.
// stage: 0 = 16 avos, 1 = oitavas, 2 = quartas, 3 = semifinal, 4 = vice, 5 = campeão.
async function copaHistory(userId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT stage, team_label, created_at FROM copa_campaigns WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 10',
    [userId],
  );
  const [countRows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM copa_campaigns WHERE user_id = ?', [userId]);
  return { history: rows.map(r => ({ stage: Number(r.stage), teamLabel: r.team_label, at: r.created_at })), total: Number(countRows[0]?.total || 0) };
}

router.post('/copa-campaign', async (req, res) => {
  try {
    const userId = req.userId!;
    const current = await getUserOr404(userId, res);
    if (!current) return;
    const campaignKey = typeof req.body?.campaignKey === 'string' ? req.body.campaignKey.slice(0, 64) : '';
    const stage = Number(req.body?.stage);
    const teamLabel = typeof req.body?.teamLabel === 'string' ? req.body.teamLabel.trim().slice(0, 80) : '';
    if (!campaignKey || !Number.isInteger(stage) || stage < 0 || stage > 5 || !teamLabel) {
      return res.status(400).json({ error: 'Campanha inválida.' });
    }
    const previousBest = current.copa_best_stage;
    const [ins] = await pool.query<ResultSetHeader>(
      'INSERT IGNORE INTO copa_campaigns (user_id, campaign_key, stage, team_label) VALUES (?, ?, ?, ?)',
      [userId, campaignKey, stage, teamLabel],
    );
    const counted = ins.affectedRows > 0;
    const isNewRecord = counted && (previousBest == null || stage > previousBest);
    if (isNewRecord) {
      await pool.query('UPDATE users SET copa_best_stage = ?, copa_best_team = ?, copa_best_at = CURRENT_TIMESTAMP WHERE id = ?', [stage, teamLabel, userId]);
    }
    const [rows] = await pool.query<(UserRow & RowDataPacket)[]>('SELECT * FROM users WHERE id = ?', [userId]);
    return res.json({ user: toPublicUser(rows[0]), counted, isNewRecord, previousBest, ...(await copaHistory(userId)) });
  } catch (err) {
    console.error('[copa-campaign]', err);
    return res.status(500).json({ error: 'Erro interno ao registrar a campanha.' });
  }
});

router.get('/copa-campaigns', async (req, res) => {
  try {
    return res.json(await copaHistory(req.userId!));
  } catch (err) {
    console.error('[copa-campaigns]', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

router.delete('/', async (req, res) => {
  try {
    const userId = req.userId!;
    // Ação irreversível (some com títulos, conquistas e pontos de ranking de
    // vez) — exige a senha, não só um token válido. Um Bearer sozinho pode
    // vir de uma sessão vazada; a senha é a prova de que é o dono mesmo.
    const current = await getUserOr404(userId, res);
    if (!current) return;
    const { password } = req.body ?? {};
    if (typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Informe sua senha para excluir a conta.' });
    }
    const ok = await bcrypt.compare(password, current.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Senha incorreta.' });
    }

    const [result] = await pool.query<ResultSetHeader>('DELETE FROM users WHERE id = ?', [userId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Conta não encontrada.' });
    }
    return res.status(204).send();
  } catch (err) {
    console.error('[delete me]', err);
    return res.status(500).json({ error: 'Erro interno ao excluir a conta.' });
  }
});

export default router;
