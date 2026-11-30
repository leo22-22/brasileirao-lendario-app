// Clubes da Série A 2026 que já estão na Libertadores 2027 por fora do
// Brasileirão (Copa do Brasil, título continental…). Aparecem na tabela do
// Simulador com o selo verde de classificado.
//
// opensSpotIfRelegated: se o clube cair para a Série B, a vaga dele volta
// para a tabela e o G-7 vira G-8 (1º–6º fase de grupos, 7º–8º pré). Cada
// clube nessa situação abre uma vaga (serieARules(extraSpots)).
//
// Para mudar na próxima temporada: só editar esta lista.
import { serieARules } from '../lib/standings.js';

export const LIBERTADORES_QUALIFIED_2026 = [
  { id: 'gremio2026', via: 'finalista da Copa do Brasil', opensSpotIfRelegated: true },
];

const byId = new Map(LIBERTADORES_QUALIFIED_2026.map(q => [q.id, q]));
export const qualifiedInfo = (clubId) => byId.get(clubId) || null;

/** relegatedIds: clubes rebaixados de fato (relegatedOf). Devolve as regras de vagas. */
export function rules2026(relegatedIds = []) {
  const rel = new Set(relegatedIds);
  const extra = LIBERTADORES_QUALIFIED_2026.filter(q => q.opensSpotIfRelegated && rel.has(q.id)).length;
  return serieARules(extra);
}

/** Classificados por fora que estão no Z4 mas ainda não caíram — a vaga extra está em jogo. */
export function spotsAtStake(table, relegatedIds = []) {
  const rel = new Set(relegatedIds);
  const z4 = new Set(table.slice(-4).map(r => r.id));
  return LIBERTADORES_QUALIFIED_2026.filter(q => q.opensSpotIfRelegated && z4.has(q.id) && !rel.has(q.id));
}
