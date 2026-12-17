// Anúncios de terceiros (Adsterra / Monetag) nas telas do JOGO.
//
// Tudo começa DESLIGADO: com ADS_ENABLED = false, ou com o placeholder ainda
// no lugar, nenhum script é carregado e nenhum espaço é reservado na tela.
// Para ligar um formato, cole a tag gerada no painel da rede no lugar do
// placeholder correspondente (a tag inteira, com <script>…</script>) e mude
// ADS_ENABLED para true.
//
// AdSense NÃO passa por aqui: ele só roda nas páginas de conteúdo
// (src/content/adsense.js), e este módulo só é usado pelo bundle do jogo.

export const ADS_ENABLED = false;

export const AD_TAGS = {
  // Banner 728x90 (desktop). Tag "Banner 728x90" da Adsterra.
  bannerDesktop: 'INSERIR_SCRIPT_ADSTERRA_AQUI',
  // Banner 320x50 (celular). Tag "Banner 320x50" da Adsterra.
  bannerMobile: 'INSERIR_SCRIPT_ADSTERRA_AQUI',
  // Social Bar (Adsterra) OU In-Page Push (Monetag): use só UM dos dois.
  // É um script global; entra uma vez só, fora de partida online.
  socialBar: 'INSERIR_SCRIPT_ADSTERRA_AQUI',
  inPagePush: 'INSERIR_SCRIPT_MONETAG_AQUI',
  // Banner da pausa entre temporadas (300x250). Tag Adsterra 300x250.
  breakBanner: 'INSERIR_SCRIPT_ADSTERRA_AQUI',
};

// Direct Link (Adsterra "Smartlink" ou Monetag "Direct Link"): só a URL.
export const DIRECT_LINK_URL = 'INSERIR_DIRECT_LINK_AQUI';

// Limites de frequência (em minutos).
export const BREAK_MIN_INTERVAL_MIN = 10; // pausa entre temporadas: no máximo 1 a cada 10 min
export const REWARD_COOLDOWN_MIN = 5;     // pulo extra por anúncio: no máximo 1 a cada 5 min

export function isTagSet(tag) {
  return typeof tag === 'string' && tag.trim() !== '' && !/^INSERIR_/.test(tag.trim());
}
