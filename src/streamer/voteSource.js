// "Fonte de votos": de onde chegam os votos de uma enquete da live.
//
// Hoje existe UMA fonte: o próprio site — o espectador abre
// brasileiraolendario.com.br/s/CODIGO no celular e vota; o servidor
// (server/routes/live.ts) conta e o placar das opções volta pelo polling.
//
// A interface existe pra, no futuro, plugar o chat da Twitch/YouTube sem
// mexer no resto (painel, overlay, celular). NÃO há integração com essas
// APIs agora. Um adaptador futuro implementaria:
//
//   {
//     id: 'twitch',                  // identificador estável
//     label: 'Chat da Twitch',       // nome mostrado no painel do streamer
//     // Começa a ouvir votos de uma enquete aberta. `emit(optionIndex, voterKey)`
//     // é chamado a cada voto válido (ex.: mensagem "!1" no chat); voterKey
//     // identifica o votante na plataforma (pra "1 voto por pessoa").
//     start(poll, emit) {},
//     stop() {},
//   }
//
// e o painel do streamer repassaria esses votos ao servidor por um endpoint
// autenticado com o token da sessão (ainda não existe — seria criado junto
// com o primeiro adaptador, somando ao contador da fonte do site).

export const SITE_VOTE_SOURCE = {
  id: 'site',
  label: 'Link da live (celular)',
  // Na fonte do site quem conta é o servidor; nada a fazer no navegador.
  start() {},
  stop() {},
};

export const VOTE_SOURCES = [SITE_VOTE_SOURCE];
