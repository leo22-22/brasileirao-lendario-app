// Dicionário manual pra scripts/accents.mjs (forma sem acento -> com acento).
// Conferido palavra por palavra a partir da lista que scripts/team-notes.mjs
// imprime. Inclui as ambíguas já resolvidas pelo contexto das notas.
export const MANUAL = {
  // ambíguas no vocabulário do projeto — resolvidas pelo uso nas notas
  america: 'américa', antonio: 'antônio', apos: 'após', armacao: 'armação', ate: 'até',
  atletico: 'atlético', basilio: 'basílio', bicampeao: 'bicampeão', bobo: 'bobô',
  brasileirao: 'brasileirão', campea: 'campeã', campeao: 'campeão', capitao: 'capitão',
  cassio: 'cássio', ceara: 'ceará', classico: 'clássico', classificacao: 'classificação',
  decada: 'década', dede: 'dedé', edicao: 'edição', elivelton: 'elivélton', equilibrio: 'equilíbrio',
  fabio: 'fábio', facil: 'fácil', falcao: 'falcão', felipao: 'felipão', formacao: 'formação',
  gaucho: 'gaúcho', gerson: 'gérson', gremio: 'grêmio', historia: 'história', historico: 'histórico',
  inedito: 'inédito', inicio: 'início', joao: 'joão', junior: 'júnior', kleber: 'kléber', leao: 'leão',
  lendaria: 'lendária', lendario: 'lendário', lesao: 'lesão', lider: 'líder', luizao: 'luizão',
  maquina: 'máquina', maracana: 'maracanã', milesimo: 'milésimo', moises: 'moisés', olimpico: 'olímpico',
  operario: 'operário', parana: 'paraná', pe: 'pé', pele: 'pelé', penaltis: 'pênaltis',
  pentacampeao: 'pentacampeão', pre: 'pré', rapida: 'rápida', revelacao: 'revelação', robertao: 'robertão',
  rodizio: 'rodízio', rogerio: 'rogério', romario: 'romário', sao: 'são', savio: 'sávio',
  seguranca: 'segurança', selecao: 'seleção', serie: 'série', socrates: 'sócrates', taca: 'taça',
  tatico: 'tático', tele: 'telê', tetracampeao: 'tetracampeão', titulo: 'título', titulos: 'títulos',
  tostao: 'tostão', tricampeao: 'tricampeão', triplice: 'tríplice', ultimo: 'último', unica: 'única',
  verissimo: 'veríssimo', visao: 'visão', vitoria: 'vitória', vitorias: 'vitórias', ze: 'zé',
  pais: 'país', furacao: 'furacão',
  // fora do vocabulário do projeto
  adversaria: 'adversária', adversarias: 'adversárias', aerea: 'aérea', aereo: 'aéreo', agil: 'ágil',
  apice: 'ápice', arabe: 'árabe', avancos: 'avanços', azulao: 'azulão', bicampea: 'bicampeã',
  caninde: 'canindé', canhao: 'canhão', carismatico: 'carismático', chines: 'chinês',
  cirurgica: 'cirúrgica', cirurgico: 'cirúrgico', cirurgicos: 'cirúrgicos', criticos: 'críticos',
  curriculo: 'currículo', dinamica: 'dinâmica', distribuia: 'distribuía', elastico: 'elástico',
  enciclopedia: 'enciclopédia', engenhao: 'engenhão', epica: 'épica', eximio: 'exímio',
  fantastico: 'fantástico', fenomeno: 'fenômeno', fisica: 'física', fisico: 'físico', folego: 'fôlego',
  gauchos: 'gaúchos', gavea: 'gávea', gemeas: 'gêmeas', gracas: 'graças', holandes: 'holandês',
  idolos: 'ídolos', imparaveis: 'imparáveis', incendiario: 'incendiário', incomparaveis: 'incomparáveis',
  ingles: 'inglês', inumeras: 'inúmeras', irmao: 'irmão', italia: 'itália', lanus: 'lanús',
  magica: 'mágica', magneticas: 'magnéticas', mangueirao: 'mangueirão', mexico: 'méxico', milao: 'milão',
  milimetrico: 'milimétrico', milimetricos: 'milimétricos', mistica: 'mística', mistico: 'místico',
  monaco: 'mônaco', montevideu: 'montevidéu', multicampeao: 'multicampeão', oficio: 'ofício',
  paredao: 'paredão', perigosissimas: 'perigosíssimas', pes: 'pés', pivo: 'pivô', plasticos: 'plásticos',
  politico: 'político', portugues: 'português', pulmao: 'pulmão', raca: 'raça', rarissimos: 'raríssimos',
  revolucionario: 'revolucionário', sacrificio: 'sacrifício', saidas: 'saídas', seculo: 'século',
  simbolo: 'símbolo', tacas: 'taças', talisma: 'talismã', tecnica: 'técnica', telepatico: 'telepático',
  termometro: 'termômetro', timao: 'timão', toquio: 'tóquio', trajetoria: 'trajetória', verdao: 'verdão',
  versatil: 'versátil', vestiario: 'vestiário', xerem: 'xerém', xodo: 'xodó',
};
// Ficam como estão mesmo havendo forma acentuada no vocabulário: palavras
// gramaticais ambíguas (e/é, da/dá...) e nomes próprios que mudam de grafia
// conforme a pessoa (Emerson, Everton, Luis, Vitor, Marco, Réver/rever...).
export const KEEP = new Set([
  'e', 'a', 'o', 'as', 'os', 'da', 'de', 'do', 'das', 'dos', 'em', 'no', 'na', 'por', 'para', 'com',
  'que', 'se', 'um', 'uma', 'mas', 'nos', 'nas', 'ao', 'aos', 'esta', 'to', 'marco', 'emerson',
  'everton', 'edilson', 'fernandez', 'suarez', 'rincon', 'muller', 'rever', 'mazaropi', 'vitor', 'luis', 'leo',
  'olimpia', 'bestia', 'capita', 'cobracas', 'garcon', 'servio', 'terrao',
]);
