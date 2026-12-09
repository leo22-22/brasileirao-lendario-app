import mysql from 'mysql2/promise';

// MySQL gerenciado da Hostinger, não SQLite — a hospedagem "Web App" refaz o
// diretório do app do zero a cada deploy (checkout novo do git), então um
// arquivo local (SQLite) não sobrevive entre deploys. O banco gerenciado é
// externo a esse ciclo e persiste normalmente.

// Node resolve "localhost" pra IPv6 (::1) em vários ambientes, e o usuário
// MySQL da Hostinger só tinha permissão liberada pra IPv4 — trocando por um
// IP literal não rola resolução de DNS nenhuma (sem ambiguidade v4/v6),
// então força 127.0.0.1 sempre que o host vier vazio ou como "localhost".
const resolvedHost = (!process.env.DB_HOST || process.env.DB_HOST === 'localhost') ? '127.0.0.1' : process.env.DB_HOST;

const pool = mysql.createPool({
  host: resolvedHost,
  port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
});

// MEDIUMTEXT (não TEXT, limite de 64KB) em team_logo/goal_audio porque os
// dois guardam data URLs em base64 que podem passar de 1MB (áudio de gol).
//
// Exportado como função (chamada por index.ts antes do app.listen), não como
// top-level await aqui — o loader Node da Hostinger (lsnode.js, via
// LiteSpeed) carrega o entry file com require(), que não aceita um grafo de
// módulos ESM com top-level await ("ERR_REQUIRE_ASYNC_MODULE").
export async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT PRIMARY KEY AUTO_INCREMENT,
      username VARCHAR(20) UNIQUE NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      team_name VARCHAR(64),
      team_color VARCHAR(32),
      team_logo MEDIUMTEXT,
      team_coach VARCHAR(64),
      team_city VARCHAR(64),
      team_uf VARCHAR(2),
      goal_audio MEDIUMTEXT,
      titles_brasileirao INT NOT NULL DEFAULT 0,
      titles_copa INT NOT NULL DEFAULT 0,
      seasons_played INT NOT NULL DEFAULT 0,
      best_position INT,
      ranking_points INT NOT NULL DEFAULT 0,
      achievements MEDIUMTEXT,
      career_goals INT NOT NULL DEFAULT 0,
      career_assists INT NOT NULL DEFAULT 0,
      career_conceded INT NOT NULL DEFAULT 0,
      best_goal_diff INT,
      unbeaten_titles_brasileirao INT NOT NULL DEFAULT 0,
      unbeaten_titles_copa INT NOT NULL DEFAULT 0,
      multiplayer_wins INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_active_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // O banco já está em produção com conta de verdade, então "CREATE TABLE IF
  // NOT EXISTS" sozinho não basta mais pra colunas novas (não altera tabela
  // já existente) — cada uma entra por ALTER TABLE, ignorando erro de coluna
  // duplicada (equivalente ao "ensureColumn" que a versão SQLite tinha).
  const ensureColumn = async (ddl: string) => {
    try {
      await pool.query(`ALTER TABLE users ADD COLUMN ${ddl}`);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== 'ER_DUP_FIELDNAME') throw err;
    }
  };
  await ensureColumn('career_matches_played INT NOT NULL DEFAULT 0');
  await ensureColumn('career_wins INT NOT NULL DEFAULT 0');
  await ensureColumn('career_draws INT NOT NULL DEFAULT 0');
  await ensureColumn('career_losses INT NOT NULL DEFAULT 0');
  // Melhor overall de TIME (média do XI, pode ter casa decimal) e do melhor
  // jogador INDIVIDUAL já escalado (inteiro) — marcos pras conquistas de
  // "elenco de encher os olhos" e "time de encher os olhos".
  await ensureColumn('best_team_ovr DECIMAL(5,1)');
  await ensureColumn('best_player_ovr INT');
  // UF (estado brasileiro) do time — usado pra filtrar o ranking global por
  // região. Índice separado porque o ranking filtra por essa coluna.
  await ensureColumn('team_uf VARCHAR(2)');
  // Última vez que a conta esteve ativa (login ou GET /me) — alimenta a
  // contagem de "jogadores ativos" no ranking global.
  await ensureColumn('last_active_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
  // Data (string YYYY-M-D, mesmo formato do dateKey do cliente) da última
  // vitória premiada no Desafio do Dia — trava os +50 pontos em uma vez por
  // dia mesmo que o cliente tente mandar a mesma vitória de novo.
  await ensureColumn('last_daily_points_date VARCHAR(10)');
  // Nome do estádio do clube do jogador — puramente narrativo (igual
  // team_city/team_coach), editado em "Meu Clube".
  await ensureColumn('team_stadium VARCHAR(64)');
  // Inscrição de push do navegador (JSON do PushSubscription: endpoint +
  // chaves p256dh/auth) — NULL enquanto o jogador não ativa notificações.
  // MEDIUMTEXT por consistência com os outros campos de blob (não é grande,
  // mas evita mais uma decisão de tamanho de coluna).
  await ensureColumn('push_subscription MEDIUMTEXT');
  // Opt-out de email de novidade (POST /api/admin/notify-news) — começa
  // ligado pra quem já tem conta, já que é aviso do próprio produto que a
  // pessoa se cadastrou pra usar, não propaganda de terceiro.
  await ensureColumn('email_notifications_enabled TINYINT(1) NOT NULL DEFAULT 1');
  // Avisos automáticos (Fase 8, scheduler.ts): lembrete diário (missão,
  // Supercopa, sequência) ligado por padrão pra quem ativou push; aviso de
  // gente na partida rápida é opt-in (desligado) e tem cooldown de 6h.
  await ensureColumn('notify_daily TINYINT(1) NOT NULL DEFAULT 1');
  await ensureColumn('notify_quick TINYINT(1) NOT NULL DEFAULT 0');
  await ensureColumn('last_quick_notify_at TIMESTAMP NULL');
  // Multiplayer (Fase 9): placar de duelos 1x1 e histórico de partidas online.
  await ensureColumn('mp_duel_wins INT NOT NULL DEFAULT 0');
  await ensureColumn('mp_duel_draws INT NOT NULL DEFAULT 0');
  await ensureColumn('mp_duel_losses INT NOT NULL DEFAULT 0');
  await ensureColumn('mp_games INT NOT NULL DEFAULT 0');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS multiplayer_matches (
      id INT PRIMARY KEY AUTO_INCREMENT,
      user_id INT NOT NULL,
      match_key VARCHAR(64) NOT NULL,
      game_mode VARCHAR(16) NOT NULL,
      outcome VARCHAR(8) NOT NULL,
      position INT NULL,
      opponent VARCHAR(40) NULL,
      score VARCHAR(16) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mp_user_match (user_id, match_key),
      KEY idx_mp_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notification_runs (
      kind VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (kind, date_key)
    )
  `);
  try {
    await pool.query('CREATE INDEX idx_users_team_uf ON users (team_uf)');
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ER_DUP_KEYNAME') throw err;
  }

  // Um evento por temporada registrada (POST /me/season-result), com os
  // pontos ganhos NAQUELE momento — é o que dá pra montar ranking diário/
  // semanal/mensal (soma dos eventos numa janela de tempo), já que
  // `users.ranking_points` sozinho só guarda o total vitalício, sem nenhuma
  // noção de QUANDO cada ponto foi ganho.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ranking_events (
      id INT PRIMARY KEY AUTO_INCREMENT,
      user_id INT NOT NULL,
      points INT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  try {
    await pool.query('CREATE INDEX idx_ranking_events_created_at ON ranking_events (created_at)');
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ER_DUP_KEYNAME') throw err;
  }
  try {
    await pool.query('CREATE INDEX idx_ranking_events_user_id ON ranking_events (user_id)');
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ER_DUP_KEYNAME') throw err;
  }

  // Supercopa do dia: sequência de dias seguidos jogando (qualquer resultado)
  // e um registro por conta por dia — é o que monta o ranking do dia.
  await ensureColumn('daily_streak INT NOT NULL DEFAULT 0');
  await ensureColumn('daily_best_streak INT NOT NULL DEFAULT 0');
  await ensureColumn('last_daily_played_date VARCHAR(10)');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS daily_challenge_results (
      id INT PRIMARY KEY AUTO_INCREMENT,
      user_id INT NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      result VARCHAR(5) NOT NULL,
      goals_for INT NOT NULL DEFAULT 0,
      goals_against INT NOT NULL DEFAULT 0,
      is_boss TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_daily_user_date (user_id, date_key),
      KEY idx_daily_date (date_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Copa do Brasil Lendária: melhor campanha da conta + histórico.
  // stage: 0 = caiu nos 16 avos … 4 = vice, 5 = campeão.
  await ensureColumn('copa_best_stage INT');
  await ensureColumn('copa_best_team VARCHAR(80)');
  await ensureColumn('copa_best_at TIMESTAMP NULL');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS copa_campaigns (
      id INT PRIMARY KEY AUTO_INCREMENT,
      user_id INT NOT NULL,
      campaign_key VARCHAR(64) NOT NULL,
      stage INT NOT NULL,
      team_label VARCHAR(80) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_copa_user_campaign (user_id, campaign_key),
      KEY idx_copa_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Brasileirão Atual — Desafio do dia (missão a partir da tabela real):
  // uma missão por conta por dia; +500 no ranking se cumprir.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS atual_mission_results (
      id INT PRIMARY KEY AUTO_INCREMENT,
      user_id INT NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      team_id VARCHAR(40) NOT NULL,
      mission_type VARCHAR(16) NOT NULL,
      start_round INT NOT NULL,
      target_position INT NOT NULL,
      final_position INT NOT NULL,
      success TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_atual_mission_user_date (user_id, date_key),
      KEY idx_atual_mission_date (date_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Pontos de ranking dos modos que não passam por season-result: Desafio
  // por link, Modo Carreira (fim de temporada) e Simulador 2027 (temporada
  // simulada inteira). `result_key` evita contar o mesmo resultado duas vezes
  // (UNIQUE por conta+modo); `points` guarda quanto valeu (0 quando o teto
  // do dia já tinha sido atingido). O X1 usa multiplayer_matches.points.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mode_results (
      id INT PRIMARY KEY AUTO_INCREMENT,
      user_id INT NOT NULL,
      mode VARCHAR(16) NOT NULL,
      result_key VARCHAR(64) NOT NULL,
      points INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mode_result (user_id, mode, result_key),
      KEY idx_mode_result_user_day (user_id, mode, created_at),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  // X1: quanto cada duelo rendeu no ranking (teto diário, ver /me/multiplayer-result).
  try {
    await pool.query('ALTER TABLE multiplayer_matches ADD COLUMN points INT NOT NULL DEFAULT 0');
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ER_DUP_FIELDNAME') throw err;
  }
}

export interface UserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  team_name: string | null;
  team_color: string | null;
  team_logo: string | null;
  team_coach: string | null;
  team_city: string | null;
  team_uf: string | null;
  team_stadium: string | null;
  goal_audio: string | null;
  titles_brasileirao: number;
  titles_copa: number;
  seasons_played: number;
  best_position: number | null;
  ranking_points: number;
  achievements: string | null;
  career_goals: number;
  career_assists: number;
  career_conceded: number;
  best_goal_diff: number | null;
  unbeaten_titles_brasileirao: number;
  unbeaten_titles_copa: number;
  multiplayer_wins: number;
  career_matches_played: number;
  career_wins: number;
  career_draws: number;
  career_losses: number;
  best_team_ovr: number | null;
  best_player_ovr: number | null;
  created_at: string;
  last_active_at: string;
  last_daily_points_date: string | null;
  daily_streak: number;
  daily_best_streak: number;
  last_daily_played_date: string | null;
  copa_best_stage: number | null;
  copa_best_team: string | null;
  copa_best_at: string | null;
  push_subscription: string | null;
  email_notifications_enabled: number;
  notify_daily?: number;
  notify_quick?: number;
  mp_duel_wins?: number;
  mp_duel_draws?: number;
  mp_duel_losses?: number;
  mp_games?: number;
}

export interface PublicUser {
  id: number;
  username: string;
  email: string;
  team_name: string | null;
  team_color: string | null;
  team_logo: string | null;
  team_coach: string | null;
  team_city: string | null;
  team_uf: string | null;
  team_stadium: string | null;
  goal_audio: string | null;
  titles_brasileirao: number;
  titles_copa: number;
  seasons_played: number;
  best_position: number | null;
  ranking_points: number;
  achievements: string[];
  career_goals: number;
  career_assists: number;
  career_conceded: number;
  best_goal_diff: number | null;
  unbeaten_titles_brasileirao: number;
  unbeaten_titles_copa: number;
  multiplayer_wins: number;
  career_matches_played: number;
  career_wins: number;
  career_draws: number;
  career_losses: number;
  best_team_ovr: number | null;
  best_player_ovr: number | null;
  created_at: string;
  daily_streak: number;
  daily_best_streak: number;
  last_daily_played_date: string | null;
  copa_best_stage: number | null;
  copa_best_team: string | null;
  copa_best_at: string | null;
  push_enabled: boolean;
  email_notifications_enabled: boolean;
  notify_daily: boolean;
  notify_quick: boolean;
  mp_duel_wins: number;
  mp_duel_draws: number;
  mp_duel_losses: number;
  mp_games: number;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    team_name: row.team_name,
    team_color: row.team_color,
    team_logo: row.team_logo,
    team_coach: row.team_coach,
    team_city: row.team_city,
    team_uf: row.team_uf,
    team_stadium: row.team_stadium,
    goal_audio: row.goal_audio,
    titles_brasileirao: row.titles_brasileirao,
    titles_copa: row.titles_copa,
    seasons_played: row.seasons_played,
    best_position: row.best_position,
    ranking_points: row.ranking_points,
    achievements: JSON.parse(row.achievements || '[]'),
    career_goals: row.career_goals,
    career_assists: row.career_assists,
    career_conceded: row.career_conceded,
    best_goal_diff: row.best_goal_diff,
    unbeaten_titles_brasileirao: row.unbeaten_titles_brasileirao,
    unbeaten_titles_copa: row.unbeaten_titles_copa,
    multiplayer_wins: row.multiplayer_wins,
    career_matches_played: row.career_matches_played,
    career_wins: row.career_wins,
    career_draws: row.career_draws,
    career_losses: row.career_losses,
    best_team_ovr: row.best_team_ovr,
    best_player_ovr: row.best_player_ovr,
    created_at: row.created_at,
    daily_streak: row.daily_streak ?? 0,
    daily_best_streak: row.daily_best_streak ?? 0,
    last_daily_played_date: row.last_daily_played_date ?? null,
    copa_best_stage: row.copa_best_stage ?? null,
    copa_best_team: row.copa_best_team ?? null,
    copa_best_at: row.copa_best_at ?? null,
    push_enabled: !!row.push_subscription,
    email_notifications_enabled: !!row.email_notifications_enabled,
    notify_daily: row.notify_daily !== 0,
    notify_quick: !!row.notify_quick,
    mp_duel_wins: row.mp_duel_wins ?? 0,
    mp_duel_draws: row.mp_duel_draws ?? 0,
    mp_duel_losses: row.mp_duel_losses ?? 0,
    mp_games: row.mp_games ?? 0,
  };
}

// Letras, números, ponto/underscore/hífen, 3 a 20 caracteres — sem espaço.
export const USERNAME_RE = /^[a-zA-Z0-9._-]{3,20}$/;

export default pool;
