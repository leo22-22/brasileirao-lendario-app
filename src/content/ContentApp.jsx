// Shell leve pro load "frio" de uma rota de conteúdo (índice de times, time
// individual, ou página institucional) — ver src/main.jsx, que decide entre
// importar este arquivo ou o jogo (App.jsx) ANTES de baixar qualquer um dos
// dois. Não tem estado de partida nenhum: quem chega aqui direto do Google
// só está lendo uma escalação ou "Como Jogar"; "Jogar agora"/"Voltar pro
// app" leva pra home de verdade (carrega o bundle do jogo do zero lá).
import { useState, useEffect } from 'react';
import { TEAMS } from '../data/teams.js';
import { INFO_ROUTES } from '../data/info-content.js';
import { canonicalPathFor, canonicalTeamsPath, parseTeamsPathname } from '../lib/routes.js';
import { InfoPage, TeamsIndexPage, TeamDetailPage, PrerenderedPage } from './ContentPages.jsx';
import { isAdEligiblePath, loadAdSense } from './adsense.js';

function goHome() {
  window.location.href = '/';
}

export default function ContentApp() {
  const [infoPage, setInfoPage] = useState(() => INFO_ROUTES[window.location.pathname] || null);
  const [teamsPage, setTeamsPage] = useState(() => parseTeamsPathname(window.location.pathname));

  useEffect(() => {
    const onPopState = () => {
      setInfoPage(INFO_ROUTES[window.location.pathname] || null);
      setTeamsPage(parseTeamsPathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // AdSense só em rota de conteúdo elegível (ver adsense.js). Este bundle
  // nunca é carregado nas telas do jogo, e "Jogar agora" recarrega a página
  // (goHome), então o script não "vaza" pro draft/partida.
  useEffect(() => {
    if (isAdEligiblePath(window.location.pathname)) loadAdSense();
  }, [infoPage, teamsPage]);

  const navigateToInfo = (tab) => {
    window.history.pushState(null, '', canonicalPathFor(tab));
    setInfoPage(tab);
    setTeamsPage(null);
  };
  const navigateToTeamsIndex = () => {
    window.history.pushState(null, '', '/times');
    setTeamsPage('index');
    setInfoPage(null);
  };
  // Página de elenco: recarrega pra vir o HTML pré-renderizado completo
  // (escalação, notas, comparações), que só existe no servidor.
  const navigateToTeam = (id) => {
    window.location.href = canonicalTeamsPath(id);
  };

  // Artigos, 404 e páginas de elenco: o texto vem pronto do HTML
  // pré-renderizado (ver main.jsx). Navegação entre elas é por <a href> comum.
  const pre = window.__PRERENDER__;
  if (pre && ['404', 'article', 'articles', 'team'].includes(pre.kind) && !infoPage && teamsPage !== 'index') {
    return <PrerenderedPage html={pre.html} onHome={goHome} onNavigateInfo={navigateToInfo} onNavigateTeams={navigateToTeamsIndex} />;
  }
  if (infoPage) {
    return <InfoPage tab={infoPage} onNavigate={navigateToInfo} onClose={goHome} onNavigateTeams={navigateToTeamsIndex} />;
  }
  if (teamsPage === 'index') {
    return <TeamsIndexPage onBack={goHome} onOpenTeam={navigateToTeam} onNavigateInfo={navigateToInfo} onNavigateTeams={navigateToTeamsIndex} />;
  }
  if (teamsPage) {
    const team = TEAMS.find(t => t.id === teamsPage);
    return (
      <TeamDetailPage
        team={team}
        onBack={goHome}
        onOpenIndex={navigateToTeamsIndex}
        onNavigateInfo={navigateToInfo}
      />
    );
  }
  // main.jsx só carrega este bundle pra rotas de conteúdo conhecidas — não
  // deveria cair aqui, mas por segurança volta pra home em vez de tela em branco.
  goHome();
  return null;
}
