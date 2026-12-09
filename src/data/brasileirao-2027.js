// Brasileirão 2027 — composição das divisões do Simulador 2027
// (src/simulator2027/Simulator2027App.jsx). Módulo-folha: só dados.
//
// Acesso e queda da temporada 2026 (dados reais, dez/2026):
// - Série A → B: Botafogo, Internacional, Remo e Chapecoense (17º–20º).
// - Série B → A: Novorizontino (campeão) e Juventude (vice), direto;
//   Vila Nova e Fortaleza, pelos playoffs de acesso.
// - Série B → C: Avaí, Londrina, América-MG e Ponte Preta.
// - Série C → B: Maringá, Santa Cruz, Ferroviária e Inter de Limeira.
//
// A tabela de jogos vem da planilha do usuário (brasileirao-2027-fixtures.js).
// Os elencos são os de 2026 que já existem em src/data/teams.js (os ids
// continuam com o sufixo 2026).
export { SERIE_A_2027_FIXTURES, SERIE_B_2027_FIXTURES } from './brasileirao-2027-fixtures.js';
import { SERIE_A_2027_FIXTURES, SERIE_B_2027_FIXTURES } from './brasileirao-2027-fixtures.js';

const teamsOf = (fixtures) => [...new Set(fixtures[0].flatMap(m => [m.homeId, m.awayId]))];

export const SERIE_A_2027_TEAM_IDS = teamsOf(SERIE_A_2027_FIXTURES);
export const SERIE_B_2027_TEAM_IDS = teamsOf(SERIE_B_2027_FIXTURES);

export const PROMOTED_TO_A_2027 = ['novorizontino2026', 'juventude2026', 'vilanova2026', 'fortaleza2026'];
export const RELEGATED_TO_B_2027 = ['botafogo2026', 'internacional2026', 'remo2026', 'chapecoense2026'];
// Subiram da Série C: ainda sem elenco em teams.js (o usuário vai mandar).
// Enquanto faltar elenco, a Série B não entra no Simulador.
export const PROMOTED_TO_B_2027 = ['maringa2027', 'santacruz2027', 'ferroviaria2027', 'interlimeira2027'];
