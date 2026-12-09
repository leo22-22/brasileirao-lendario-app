// Linha "+N pontos no ranking" das telas de resultado dos modos que pontuam
// por /me/mode-result ou /me/multiplayer-result (X1, Desafio por link, Modo
// Carreira, Simulador 2027). `state`:
//   null                       → nada (ainda não enviou)
//   { guest: true }            → sem conta: convida a entrar
//   { pending: true }          → enviando
//   { points, capped }         → contou (capped = teto do dia já batido)
//   { already: true }          → esse resultado já tinha contado
//   { error: true }            → servidor falhou
export default function RankingPointsNote({ state, style }) {
  if (!state) return null;
  let text;
  let strong = false;
  if (state.guest) text = 'Entre na sua conta pra esse resultado valer pontos no ranking.';
  else if (state.pending) text = 'Registrando no ranking…';
  else if (state.error) text = 'Não deu pra registrar no ranking agora.';
  else if (state.already) text = 'Esse resultado já contou no ranking.';
  else if (state.points > 0) { text = `+${state.points} pontos no ranking`; strong = true; }
  else if (state.points < 0) { text = `${state.points} pontos no ranking`; strong = true; }
  else if (state.capped) text = 'Teto de pontos do dia nesse modo já atingido — amanhã volta a valer.';
  else text = 'Esse resultado não somou pontos no ranking.';
  return (
    <div
      data-testid="ranking-points-note"
      style={{
        textAlign: 'center', fontSize: strong ? 14 : 12.5, fontWeight: strong ? 700 : 500,
        color: strong ? (state.points > 0 ? 'var(--gold-ink, #8a6a1f)' : 'var(--muted)') : 'var(--muted)',
        margin: '10px 0', ...style,
      }}
    >
      {text}
    </div>
  );
}

/** Hash curto (FNV-1a, base36) pra montar chaves de deduplicação. */
export function shortHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Chave do dia local (AAAA-M-D). */
export function localDateKey(now = new Date()) {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}
