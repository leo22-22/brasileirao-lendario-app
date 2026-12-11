// Texto das páginas institucionais (Sobre, Termos, Privacidade, Contato) como
// HTML puro — UMA fonte só, usada:
//  - por scripts/generate-seo.mjs, no HTML pré-renderizado (o que o Google
//    e quem não roda JS leem);
//  - pelo React (InfoPage em ContentPages.jsx), via dangerouslySetInnerHTML,
//    pra o texto que aparece depois do JS ser exatamente o mesmo.
// Sem React e sem DOM aqui: precisa rodar no Node também.
//
// Termos e Privacidade NÃO são parecer jurídico — vale revisão de alguém da
// área antes de tratar como definitivos.
import { CONTACT_EMAIL, HOW_TO_PLAY_STEPS } from '../data/info-content.js';

export const LEGAL_UPDATED_AT = '10 de dezembro de 2026';
export const INSTAGRAM_HANDLE = 'leonardo_ranuci';
const INSTAGRAM_URL = `https://www.instagram.com/${INSTAGRAM_HANDLE}/`;

const mail = `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;
const insta = `<a href="${INSTAGRAM_URL}" rel="noopener" target="_blank">@${INSTAGRAM_HANDLE}</a>`;

// Rótulo/rota de cada página — o rodapé de todas as páginas de conteúdo usa
// esta lista (pré-renderizado e React).
export const FOOTER_NAV = [
  { href: '/sobre', label: 'Sobre', tab: 'sobre' },
  { href: '/artigos', label: 'Artigos' },
  { href: '/times', label: 'Elencos' },
  { href: '/como-jogar', label: 'Como Jogar', tab: 'como-jogar' },
  { href: '/privacidade', label: 'Política de Privacidade', tab: 'privacidade' },
  { href: '/termos-de-uso', label: 'Termos de Uso', tab: 'termos' },
  { href: '/contato', label: 'Contato', tab: 'contato' },
  { href: '/streamers', label: 'Para streamers', tab: 'streamers' },
];

export function footerHtml(year = new Date().getFullYear()) {
  const links = FOOTER_NAV.map(l => `<a href="${l.href}">${l.label}</a>`).join('\n        ');
  return `<footer class="pre-foot">
      <nav aria-label="Páginas do site">
        ${links}
      </nav>
      <p>© ${year} Brasileirão Lendário · simulador de futebol feito por fã, sem vínculo com a CBF ou com os clubes.</p>
    </footer>`;
}

export function sobreHtml() {
  return `
        <h1>Sobre o Brasileirão Lendário</h1>
        <p>O Brasileirão Lendário é um simulador de futebol gratuito, jogado direto no navegador, em que você monta um time com jogadores de elencos marcantes da história do futebol brasileiro e disputa campeonatos com ele. O jogo é feito por Leonardo Ranuci, torcedor e desenvolvedor, que cria, mantém e atualiza o site sozinho, de forma independente, sem patrocínio de clube, federação ou empresa.</p>

        <h2>Por que o jogo existe</h2>
        <p>A ideia nasceu de uma discussão que todo torcedor já teve: quem ganharia um jogo entre o time de um ano e o de outro? O Santos de 1962 contra o Flamengo de 1981, a Academia do Palmeiras contra o Cruzeiro de 2003. Essas comparações não têm resposta oficial, mas dá pra brincar com elas. O Brasileirão Lendário transforma essa conversa em jogo: você sorteia elencos de épocas diferentes, escolhe um jogador de cada um e vê como o time montado se sai num campeonato inteiro. O acervo foi crescendo aos poucos e hoje passa de duzentos times, de 1959 até a temporada atual.</p>
        <p>Além do modo principal, o site cresceu com outros modos pensados para quem acompanha o futebol de hoje: o Brasileirão Atual, com os clubes e elencos da temporada corrente e uma missão nova por dia; o Simulador do Brasileirão, que simula a Série A inteira jogo a jogo; o Modo Carreira, em que você administra um clube com orçamento, contratos e mercado; e partidas contra amigos, por sala online ou por link.</p>

        <h2>Como os overalls são definidos</h2>
        <p>Cada jogador do jogo tem um overall (OVR), uma nota de força usada pelo simulador. O overall <strong>não é uma estatística oficial</strong> e não sai de nenhuma base de dados pública: é uma avaliação editorial feita para o jogo, que procura refletir a importância do jogador naquele elenco específico e naquela época. O mesmo jogador pode ter notas diferentes em times de anos diferentes, porque a fase da carreira muda. Na prática, pesam coisas como ser titular ou reserva naquele time, o papel do jogador na campanha e o tamanho que ele teve no futebol da época. Nos elencos históricos, a maioria dos titulares fica entre 79 e 90 e a maioria dos reservas entre 75 e 82; acima de 95 há só 26 jogadores, entre mais de cinco mil.</p>
        <p>No simulador, a força de um time é a média de overall dos onze titulares. O capitão ganha dois pontos de overall, o time da casa tem uma pequena vantagem e os clássicos tendem a ter mais gols. Cartões e lesões tiram jogadores das partidas seguintes, e aí entra o reserva. A partir das forças dos dois times, o jogo sorteia o placar: um time mais forte vence com mais frequência, mas não sempre, como no futebol de verdade.</p>

        <h2>De onde vêm os dados históricos</h2>
        <p>Os elencos, técnicos e anos de cada time foram montados a partir de pesquisa em fontes públicas sobre a história do futebol brasileiro, cruzando mais de uma fonte quando a informação diverge. Para os elencos da temporada atual, os dados seguem as listas de inscritos e as escalações divulgadas ao longo do campeonato. Os valores de mercado usados no Modo Carreira têm como referência valores públicos de mercado, convertidos de euro para real.</p>
        <p>Futebol antigo tem lacunas: nem sempre há registro confiável de reservas, de posições ou até da grafia de um nome. Quando você encontrar um erro, por favor avise. Correções de elenco são bem-vindas e entram nas atualizações do jogo.</p>

        <h2>Sem vínculo oficial</h2>
        <p>O Brasileirão Lendário é um projeto de fã. Não tem vínculo com a CBF, com federações nem com os clubes citados. Nomes de clubes e de jogadores aparecem em caráter informativo e de homenagem. O jogo é gratuito, não tem apostas, não vende nada dentro dele e se mantém com publicidade exibida nas páginas de conteúdo do site, nunca durante as partidas.</p>

        <h2>Contato</h2>
        <p>Sugestões de times, correções de elenco, bugs ou qualquer outra conversa: escreva para ${mail} ou mande mensagem no Instagram ${insta}. Toda sugestão é lida.</p>`;
}

export function privacidadeHtml() {
  return `
        <h1>Política de Privacidade</h1>
        <p><em>Última atualização: ${LEGAL_UPDATED_AT}.</em></p>
        <p>Esta política explica quais dados o Brasileirão Lendário (brasileiraolendario.com.br) coleta, para que usa, com quem compartilha e quais são os seus direitos, de acordo com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018, LGPD). O responsável pelo tratamento é o mantenedor do site, que pode ser contatado em ${mail}.</p>

        <h2>Dados que coletamos</h2>
        <p><strong>Conta.</strong> Ao criar uma conta: nome de usuário, e-mail e senha. A senha é guardada só como hash, nunca em texto puro.</p>
        <p><strong>Jogo.</strong> Estatísticas e resultados associados à sua conta (temporadas, gols, títulos, pontos de ranking). O nome de usuário e a pontuação aparecem publicamente no ranking do site.</p>
        <p><strong>Técnicos.</strong> O endereço IP das requisições, usado só para limitar tentativas de login e evitar abuso, não para rastreamento. Se você ativar as notificações, guardamos a inscrição de push do navegador para enviar avisos de novidades; dá para desativar a qualquer momento nas configurações do navegador.</p>
        <p><strong>No seu navegador.</strong> O progresso da partida em andamento, as preferências (como o tema claro ou escuro) e o token de login ficam salvos no armazenamento local do seu próprio navegador (localStorage), não nos nossos servidores.</p>

        <h2>Publicidade (Google AdSense)</h2>
        <p>As páginas de conteúdo do site (artigos, páginas de elencos e guias) podem exibir anúncios do Google AdSense. As telas do jogo não exibem anúncios.</p>
        <p>Fornecedores terceiros, incluindo o Google, usam cookies para veicular anúncios com base nas visitas anteriores do usuário a este e a outros sites. O uso do cookie de publicidade DART (DoubleClick) e de outros cookies de publicidade permite que o Google e os seus parceiros veiculem anúncios para você com base nas suas visitas a este site e a outros sites da internet.</p>
        <p>Você pode desativar a publicidade personalizada nas <a href="https://adssettings.google.com" rel="noopener" target="_blank">Configurações de anúncios do Google</a>. Também é possível desativar cookies de fornecedores terceiros para publicidade personalizada em <a href="https://www.aboutads.info/choices/" rel="noopener" target="_blank">www.aboutads.info</a>. Saiba como o Google usa os dados dos sites parceiros em <a href="https://policies.google.com/technologies/ads" rel="noopener" target="_blank">policies.google.com/technologies/ads</a>.</p>
        <p>Não vendemos seus dados pessoais e não os compartilhamos com anunciantes. Os cookies de publicidade são definidos diretamente pelo Google no seu navegador.</p>

        <h2>Google Analytics</h2>
        <p>Usamos o Google Analytics para entender, de forma agregada, como o site é usado: páginas vistas, tempo de visita, tipo de dispositivo e eventos como criar conta ou completar uma temporada. O Google Analytics usa cookies próprios e recebe dados como o endereço IP e informações do navegador. Você pode bloquear o Analytics com o <a href="https://tools.google.com/dlpage/gaoptout" rel="noopener" target="_blank">complemento de desativação do Google Analytics</a> ou nas configurações de cookies do seu navegador.</p>

        <h2>Cookies</h2>
        <p>Cookies são pequenos arquivos que o site ou terceiros gravam no seu navegador. Usamos armazenamento local para o funcionamento do jogo e cookies de terceiros (Google) para estatísticas de uso e publicidade, descritos acima. Você pode apagar ou bloquear cookies nas configurações do navegador; o jogo continua funcionando, mas pode perder o progresso salvo localmente.</p>

        <h2>Bases legais (LGPD)</h2>
        <p>Tratamos dados com base em: <strong>execução de contrato</strong> (art. 7º, V), para criar e manter a sua conta e o ranking; <strong>legítimo interesse</strong> (art. 7º, IX), para segurança, prevenção de abuso e estatísticas agregadas de uso; e <strong>consentimento</strong> (art. 7º, I), para notificações push e, quando exigido, para cookies de publicidade personalizada. O consentimento pode ser retirado a qualquer momento.</p>

        <h2>Com quem compartilhamos</h2>
        <p>Com o Google (Analytics e AdSense), nos termos acima, e com o provedor de hospedagem do site, que armazena o banco de dados. Os serviços do Google podem tratar dados fora do Brasil, conforme as políticas do próprio Google. Não compartilhamos dados com outras empresas.</p>

        <h2>Por quanto tempo guardamos</h2>
        <p>Os dados da conta ficam guardados enquanto a conta existir. Ao excluir a conta, o registro e as estatísticas associadas são apagados de forma permanente do nosso banco de dados. Registros técnicos de acesso são mantidos pelo tempo necessário para segurança.</p>

        <h2>Seus direitos</h2>
        <p>Pelo art. 18 da LGPD, você pode pedir: confirmação de que tratamos seus dados; acesso aos dados; correção de dados incompletos ou desatualizados; anonimização, bloqueio ou eliminação de dados desnecessários; portabilidade; eliminação dos dados tratados com consentimento; informação sobre com quem compartilhamos; e revisão do consentimento. A exclusão da conta pode ser feita direto no painel de conta; os outros pedidos, por e-mail para ${mail}. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>

        <h2>Menores de idade</h2>
        <p>O jogo não é direcionado a crianças menores de 13 anos e não coleta intencionalmente dados delas. Se você é responsável e acredita que uma criança criou conta, escreva para ${mail} que a conta é excluída.</p>

        <h2>Mudanças nesta política</h2>
        <p>Esta política pode mudar conforme o site evolui. A data de atualização no topo sempre indica a versão em vigor.</p>`;
}

export function termosHtml() {
  return `
        <h1>Termos de Uso</h1>
        <p><em>Última atualização: ${LEGAL_UPDATED_AT}.</em></p>
        <p>Ao usar o Brasileirão Lendário (brasileiraolendario.com.br), você concorda com estes termos.</p>

        <h2>Sobre o jogo</h2>
        <p>O Brasileirão Lendário é um simulador de futebol gratuito, feito por fã, sem vínculo oficial com a CBF, federações ou clubes. Nomes de clubes e de jogadores históricos aparecem em caráter informativo e de homenagem. Os overalls são avaliações editoriais para o jogo, não estatísticas oficiais.</p>

        <h2>Sem apostas e sem dinheiro real</h2>
        <p>Não há aposta, prêmio em dinheiro nem compra dentro do jogo. Pontos de ranking e moedas do Modo Carreira são fictícios, não têm valor fora do jogo e não podem ser trocados por dinheiro.</p>

        <h2>Publicidade</h2>
        <p>O site se mantém com anúncios do Google AdSense exibidos nas páginas de conteúdo. O tratamento de dados ligado aos anúncios está descrito na <a href="/privacidade">Política de Privacidade</a>.</p>

        <h2>Sua conta</h2>
        <p>Você é responsável por manter a sua senha em segurança e pelas ações feitas na sua conta. Nomes de usuário ofensivos, que se passem por outra pessoa ou que violem a lei podem ser alterados ou removidos. Você pode excluir a sua conta e os dados associados a qualquer momento, no painel de conta.</p>

        <h2>Jogo com outras pessoas</h2>
        <p>Nas salas online, nos desafios por link e no ranking, espera-se conduta respeitosa. Usar falhas do jogo, automações ou contas múltiplas para inflar o ranking pode levar à remoção dos pontos ou da conta.</p>

        <h2>Conteúdo do site</h2>
        <p>Os textos, o código e o visual do site pertencem ao Brasileirão Lendário. Escudos, nomes e marcas dos clubes pertencem aos seus titulares. Se você é titular de algum direito e quer a remoção de um conteúdo, escreva para ${mail}.</p>

        <h2>Sem garantias</h2>
        <p>O serviço é oferecido como está, sem garantia de funcionamento ininterrupto ou livre de erros. Progresso salvo só no navegador pode se perder se você limpar os dados do navegador.</p>

        <h2>Mudanças</h2>
        <p>Estes termos podem ser atualizados conforme o jogo evolui. A data no topo indica a versão em vigor.</p>
        <p>Dúvidas: ${mail}.</p>`;
}

export function contatoHtml() {
  return `
        <h1>Contato</h1>
        <p>O Brasileirão Lendário é feito por uma pessoa só, Leonardo Ranuci, e toda mensagem é lida. Os canais são estes:</p>
        <ul>
          <li><strong>E-mail:</strong> ${mail}</li>
          <li><strong>Instagram:</strong> ${insta}</li>
        </ul>

        <h2>Quer um time histórico que ainda não está no jogo?</h2>
        <p>Mande o elenco completo, com cerca de 20 jogadores (titulares e reservas), a posição de cada um, o técnico e o ano. Se der, diga também a fonte de onde tirou a lista. A gente confere e, se o time entrar, avisa quem sugeriu.</p>

        <h2>Achou um erro?</h2>
        <p>Nome escrito errado, jogador no time errado, posição trocada ou bug durante a partida: conte o que aconteceu e, se for bug, em qual modo e em qual aparelho. Print ajuda muito.</p>

        <h2>Dados pessoais</h2>
        <p>Pedidos sobre os seus dados (acesso, correção ou exclusão) também vão para ${mail}. Os detalhes estão na <a href="/privacidade">Política de Privacidade</a>.</p>`;
}

// Modos de jogo — usado na home pré-renderizada e no Como Jogar.
export function modosListHtml() {
  return `<ul>
          <li><strong>Brasileirão Lendário.</strong> Pontos corridos com Série A e Série B: 38 rodadas, acesso, rebaixamento e mata-mata de acesso. Com a janela do meio do ano dá pra trocar até dois jogadores, e as temporadas seguidas com o mesmo elenco viram uma dinastia.</li>
          <li><strong>Copa do Brasil Lendária.</strong> Mata-mata de 32 times, ida e volta, pênaltis e final em jogo único. O jogo guarda o seu recorde pessoal: até onde você já chegou e com qual time.</li>
          <li><strong>Brasileirão Atual e Desafio do dia.</strong> Os clubes da Série A com os elencos reais da temporada. Todo dia sai uma missão nova, com as rodadas anteriores já disputadas: tirar um time do Z4 a poucas rodadas do fim, segurar uma vaga na Libertadores, buscar o título.</li>
          <li><strong>Modo Carreira.</strong> Assuma um clube da Série A ou da Série B: orçamento, folha salarial, contratos, mercado de transferências, empréstimos, categoria de base, lesões e uma diretoria que cobra resultado.</li>
          <li><strong>Simulador do Brasileirão.</strong> A Série A inteira simulada jogo a jogo, ao vivo ou só o resultado, com classificação e artilharia.</li>
          <li><strong>Supercopa do dia.</strong> Um confronto por dia contra um time lendário, igual para todo mundo, com sequência de dias e ranking do dia.</li>
          <li><strong>Modo Livre.</strong> Escolha de 2 a 16 times de qualquer época: só eles aparecem no sorteio do draft, em rodízio. Os 19 adversários da liga são sorteados do acervo inteiro.</li>
          <li><strong>Jogar com amigos.</strong> Salas online, partida rápida com quem estiver online (X1, Brasileirão ou Copa) e desafio por link.</li>
        </ul>`;
}

export function comoJogarHtml() {
  const steps = HOW_TO_PLAY_STEPS.map(s => `<li><strong>${s.title}.</strong> ${s.text}</li>`).join('\n          ');
  return `
        <h1>Como jogar o Brasileirão Lendário</h1>
        <p>O Brasileirão Lendário é um simulador de futebol em que você monta o seu time escolhendo jogadores de elencos históricos do futebol brasileiro e disputa campeonatos com ele. Não precisa instalar nada nem criar conta para começar: o jogo roda no navegador, no celular ou no computador. Este guia explica o caminho de uma temporada, do draft ao título.</p>

        <h2>Passo a passo</h2>
        <ol>
          ${steps}
        </ol>

        <h2>Durante a partida</h2>
        <p>As partidas são simuladas lance a lance, e você acompanha o placar, os gols e os cartões em tempo real. No intervalo e nas pausas dá para fazer substituições e mexer na tática: trocar o esquema, arrastar um titular para outra vaga ou improvisar um jogador fora de posição. Quem está improvisado aparece com um ponto vermelho no campinho, para você saber quem está jogando fora da posição de origem.</p>
        <p>Cartões e lesões contam ao longo da temporada. Três amarelos ou um vermelho direto suspendem o jogador, e o reserva da mesma posição entra no lugar dele. Por isso o banco importa: um elenco sem reserva para a lateral, por exemplo, sofre quando o titular fica fora.</p>

        <h2>Modos de jogo</h2>
        ${modosListHtml()}

        <h2>Ranking e conta</h2>
        <p>Você começa a jogar sem cadastro. Ao terminar o primeiro campeonato, o jogo pede uma conta gratuita, que guarda o seu histórico de temporadas e faz os resultados valerem pontos no ranking geral do site: títulos, campanhas, vitórias contra amigos e desafios do dia somam pontos, com limites diários para ninguém inflar a tabela.</p>

        <h2>Dicas para começar</h2>
        <ul>
          <li>Comece no nível Normal até entender o ritmo das partidas; o Lendário é para quem já conhece o jogo.</li>
          <li>Não gaste os pulos do draft logo nas primeiras rodadas: as vagas mais difíceis de preencher costumam aparecer no fim.</li>
          <li>Escolha o capitão no setor em que o bônus faz mais diferença para a sua formação.</li>
          <li>Monte o banco pensando em suspensões: pelo menos um reserva para cada setor.</li>
        </ul>
        <p>Quer conhecer os times antes de jogar? Veja os <a href="/times">elencos históricos</a>. Dúvidas ou sugestões: <a href="/contato">fale com a gente</a>.</p>
        <p><a class="pre-cta" href="/">Jogar agora</a></p>`;
}

// Kit de imprensa para streamers. Os trechos entre colchetes ([VIDEO], [IMG],
// [EMAIL], [INSTAGRAM], downloads) são marcadores pra trocar pelo material
// real antes de divulgar a página.
export function streamersHtml() {
  return `
        <h1>Brasileirão Lendário para streamers</h1>
        <p class="pre-lead">Um simulador de futebol grátis, jogado no navegador, em que você monta um time com craques de mais de duzentos elencos históricos do futebol brasileiro e disputa campeonatos com ele. Cada time sai de um sorteio: um jogador por elenco, uma vaga por vez. Dá pra jogar sozinho, contra amigos numa sala online ou deixar o chat decidir as escolhas.</p>

        <h2>Por que funciona bem em live</h2>
        <ul>
          <li><strong>Sorteio na tela:</strong> o draft gira os times e revela um de cada vez. No Modo Streamer dá pra segurar a revelação por 3, 5 ou 10 segundos, pra dar tempo do chat reagir.</li>
          <li><strong>O chat vota pelo celular:</strong> você abre uma enquete (jogador do draft, formação ou capitão) e quem assiste vota em brasileiraolendario.com.br/s/SEUCODIGO, só com um apelido, sem cadastro. A apuração aparece ao vivo.</li>
          <li><strong>Overlay pronto pro OBS:</strong> uma fonte de navegador com fundo transparente mostra o link pra votar (com QR code), o placar da partida e a enquete com as barras subindo.</li>
          <li><strong>Tela limpa:</strong> letras maiores, mais contraste, link da sala fixo num canto e a opção de esconder o nome e o email da sua conta.</li>
          <li><strong>Partidas curtas ou temporada inteira:</strong> uma Supercopa do dia é um jogo só; o Brasileirão tem 38 rodadas, que você joga uma a uma ou simula direto.</li>
          <li><strong>Resultado pra postar:</strong> no fim, o jogo gera uma imagem da campanha em 1080×1080 ou 1080×1920 (stories), pronta pra baixar ou compartilhar.</li>
        </ul>
        <p>Tudo isso é gratuito e roda no navegador, sem instalar nada. O site não tem anúncio durante as partidas, no overlay nem no Modo Streamer.</p>

        <h2>Comece em 3 passos</h2>
        <ol>
          <li><strong>Ligue o Modo Streamer.</strong> No jogo, clique no ícone de microfone no topo da tela (no celular ele fica no menu) ou marque "Modo Streamer" na hora de criar uma sala.</li>
          <li><strong>Crie o link da live e adicione o overlay.</strong> No painel que aparece no canto, clique em "Criar link da live" e depois em "Copiar link do overlay". No OBS, adicione uma fonte "Navegador" com esse endereço, em 1920×1080. O passo a passo completo está em <a href="/overlay?ajuda=1">como usar o overlay no OBS</a>.</li>
          <li><strong>Deixe o chat decidir.</strong> Abra uma votação de 15, 30 ou 60 segundos. Quando ela fechar, o resultado fica na tela e você faz a escolha que o chat mandou.</li>
        </ol>
        <p><a class="pre-cta" href="/">Abrir o jogo</a></p>

        <h2>Veja como fica</h2>
        <div class="pk-media pk-video">[VIDEO] Vídeo curto de uma live usando o Modo Streamer (sorteio, votação do chat e overlay).</div>
        <div class="pk-gallery">
          <figure class="pk-media">[IMG] Tela do jogo com o Modo Streamer ligado<figcaption>Link da live e QR code fixos no canto da tela.</figcaption></figure>
          <figure class="pk-media">[IMG] Votação aberta no celular<figcaption>O espectador vota com botões grandes, sem cadastro.</figcaption></figure>
          <figure class="pk-media">[IMG] Overlay no OBS sobre a partida<figcaption>Placar, enquete e link pra votar com fundo transparente.</figcaption></figure>
        </div>

        <h2>Logo e artes</h2>
        <ul>
          <li>[DOWNLOAD] Logo do Brasileirão Lendário (PNG com fundo transparente)</li>
          <li>[DOWNLOAD] Logo em versão clara, pra fundo escuro (PNG)</li>
          <li>[DOWNLOAD] Arte pra thumbnail ou painel da live (1920×1080)</li>
        </ul>
        <p>O Brasileirão Lendário é um projeto de fã, sem vínculo com a CBF ou com os clubes. Use o nome e a logo do jogo à vontade nas suas lives e vídeos; os escudos e nomes de clubes pertencem aos próprios clubes.</p>

        <h2>Proposta para criadores</h2>
        <p>Você não precisa pedir autorização pra jogar o Brasileirão Lendário em live ou em vídeo, monetizado ou não. Se quiser conversar, a ideia é simples:</p>
        <ul>
          <li>sugestões de quem transmite entram na lista de prioridades do jogo, principalmente o que facilita a live;</li>
          <li>se você achar um erro num elenco histórico, a correção entra numa próxima atualização;</li>
          <li>dá pra combinar a divulgação de lives e vídeos sobre o jogo nas redes do Brasileirão Lendário.</li>
        </ul>
        <p>Não existe, por enquanto, programa de pagamento, patrocínio ou afiliados. O jogo é feito por uma pessoa só e se mantém com publicidade nas páginas de conteúdo do site.</p>

        <h2>Contato</h2>
        <p>Email: [EMAIL] · Instagram: [INSTAGRAM]</p>`;
}

export const STATIC_PAGE_HTML = {
  streamers: streamersHtml,
  'como-jogar': comoJogarHtml,
  sobre: sobreHtml,
  privacidade: privacidadeHtml,
  termos: termosHtml,
  contato: contatoHtml,
};
