// Dados do mapa: continentes, territórios e fronteiras.
// Usado pelo servidor (require) e pelo navegador (window.MAPA).
(function (raiz) {

  const CONTINENTES = [
    { id: 'an', nome: 'América do Norte', bonus: 5, cor: '#A8651C', elipse: [150, 140, 135, 120] },
    { id: 'as', nome: 'América do Sul', bonus: 3, cor: '#2F7A3A', elipse: [205, 360, 70, 100] },
    { id: 'eu', nome: 'Europa', bonus: 5, cor: '#2A5C9A', elipse: [390, 115, 105, 85] },
    { id: 'af', nome: 'África', bonus: 5, cor: '#9C3D24', elipse: [385, 315, 90, 115] },
    { id: 'om', nome: 'Oriente Médio', bonus: 4, cor: '#6A4391', elipse: [500, 200, 62, 70] },
    { id: 'asi', nome: 'Ásia', bonus: 7, cor: '#94801A', elipse: [595, 160, 80, 130] },
    { id: 'oc', nome: 'Oceania', bonus: 3, cor: '#1C7A73', elipse: [620, 380, 70, 80] },
  ];

  // [id, nome, nome curto, continente, x, y] (posições do esboço aprovado)
  const BRUTO = [
    ['alasca', 'Alasca', 'Alasca', 'an', 45, 65],
    ['canada-o', 'Canadá Oeste', 'Canadá O.', 'an', 115, 75],
    ['canada-l', 'Canadá Leste', 'Canadá L.', 'an', 185, 75],
    ['groenlandia', 'Groenlândia', 'Groenlândia', 'an', 255, 40],
    ['eua-o', 'EUA Oeste', 'EUA O.', 'an', 85, 135],
    ['eua-c', 'EUA Central', 'EUA C.', 'an', 140, 140],
    ['eua-l', 'EUA Leste', 'EUA L.', 'an', 195, 140],
    ['mexico', 'México', 'México', 'an', 110, 195],
    ['am-central', 'América Central', 'Am. Central', 'an', 160, 240],
    ['colombia', 'Colômbia', 'Colômbia', 'as', 180, 290],
    ['venezuela', 'Venezuela', 'Venezuela', 'as', 240, 282],
    ['peru', 'Peru', 'Peru', 'as', 165, 340],
    ['brasil-n', 'Brasil Norte', 'Brasil N.', 'as', 235, 335],
    ['brasil-s', 'Brasil Sul', 'Brasil S.', 'as', 240, 385],
    ['chile', 'Chile', 'Chile', 'as', 170, 395],
    ['argentina', 'Argentina', 'Argentina', 'as', 210, 430],
    ['islandia', 'Islândia', 'Islândia', 'eu', 315, 65],
    ['reino-unido', 'Reino Unido', 'R. Unido', 'eu', 335, 105],
    ['escandinavia', 'Escandinávia', 'Escandinávia', 'eu', 390, 50],
    ['franca', 'França', 'França', 'eu', 350, 150],
    ['iberica', 'Península Ibérica', 'Ibérica', 'eu', 305, 180],
    ['alemanha', 'Alemanha', 'Alemanha', 'eu', 395, 110],
    ['italia', 'Itália', 'Itália', 'eu', 400, 160],
    ['leste-europeu', 'Leste Europeu', 'Leste Eur.', 'eu', 450, 125],
    ['russia-oc', 'Rússia Ocidental', 'Rússia Oc.', 'eu', 465, 70],
    ['magrebe', 'Magrebe', 'Magrebe', 'af', 330, 220],
    ['egito', 'Egito', 'Egito', 'af', 395, 215],
    ['africa-oc', 'África Ocidental', 'Áfr. Ocid.', 'af', 310, 270],
    ['chifre', 'Chifre da África', 'Chifre', 'af', 440, 265],
    ['congo', 'Congo', 'Congo', 'af', 370, 300],
    ['africa-or', 'África Oriental', 'Áfr. Orient.', 'af', 430, 325],
    ['angola', 'Angola', 'Angola', 'af', 360, 355],
    ['africa-sul', 'África do Sul', 'Áfr. do Sul', 'af', 390, 410],
    ['madagascar', 'Madagascar', 'Madagascar', 'af', 460, 390],
    ['turquia', 'Turquia', 'Turquia', 'om', 480, 165],
    ['levante', 'Levante', 'Levante', 'om', 450, 210],
    ['iraque', 'Iraque', 'Iraque', 'om', 500, 205],
    ['arabia', 'Arábia', 'Arábia', 'om', 495, 255],
    ['ira', 'Irã', 'Irã', 'om', 545, 200],
    ['asia-central', 'Ásia Central', 'Ásia Central', 'om', 530, 140],
    ['siberia-oc', 'Sibéria Ocidental', 'Sib. Ocid.', 'asi', 525, 85],
    ['siberia-c', 'Sibéria Central', 'Sib. Central', 'asi', 580, 65],
    ['extremo-oriente', 'Extremo Oriente Russo', 'Ext. Oriente', 'asi', 645, 40],
    ['mongolia', 'Mongólia', 'Mongólia', 'asi', 600, 110],
    ['china-n', 'China Norte', 'China N.', 'asi', 590, 160],
    ['coreia', 'Coreia', 'Coreia', 'asi', 645, 140],
    ['japao', 'Japão', 'Japão', 'asi', 662, 190],
    ['china-s', 'China Sul', 'China S.', 'asi', 600, 210],
    ['india', 'Índia', 'Índia', 'asi', 555, 255],
    ['sudeste', 'Sudeste Asiático', 'Sudeste As.', 'asi', 610, 270],
    ['indonesia', 'Indonésia', 'Indonésia', 'oc', 600, 320],
    ['filipinas', 'Filipinas', 'Filipinas', 'oc', 652, 235],
    ['papua', 'Papua-Nova Guiné', 'Papua', 'oc', 655, 320],
    ['australia-o', 'Austrália Oeste', 'Aus. Oeste', 'oc', 580, 385],
    ['australia-l', 'Austrália Leste', 'Aus. Leste', 'oc', 645, 390],
    ['nova-zelandia', 'Nova Zelândia', 'N. Zelândia', 'oc', 650, 440],
  ];

  const TERRA = [
    'alasca|canada-o', 'canada-o|canada-l', 'canada-o|eua-o', 'canada-o|eua-c', 'canada-l|eua-c', 'canada-l|eua-l',
    'eua-o|eua-c', 'eua-c|eua-l', 'eua-o|mexico', 'eua-c|mexico', 'mexico|am-central', 'am-central|colombia',
    'colombia|venezuela', 'colombia|peru', 'venezuela|brasil-n', 'peru|brasil-n', 'peru|chile', 'brasil-n|brasil-s',
    'brasil-s|argentina', 'chile|argentina',
    'franca|iberica', 'franca|alemanha', 'franca|italia', 'alemanha|italia', 'alemanha|leste-europeu',
    'escandinavia|russia-oc', 'leste-europeu|russia-oc', 'leste-europeu|turquia', 'russia-oc|siberia-oc', 'russia-oc|asia-central',
    'magrebe|egito', 'magrebe|africa-oc', 'egito|chifre', 'africa-oc|congo', 'chifre|africa-or', 'congo|africa-or',
    'congo|angola', 'angola|africa-sul', 'africa-or|africa-sul', 'egito|levante',
    'turquia|levante', 'turquia|iraque', 'levante|iraque', 'levante|arabia', 'iraque|arabia', 'iraque|ira',
    'ira|asia-central', 'ira|india', 'asia-central|siberia-oc', 'asia-central|china-n',
    'siberia-oc|siberia-c', 'siberia-c|extremo-oriente', 'siberia-c|mongolia', 'extremo-oriente|mongolia',
    'mongolia|china-n', 'china-n|coreia', 'china-n|china-s', 'china-s|india', 'china-s|sudeste', 'india|sudeste',
    'australia-o|australia-l',
  ];
  const MAR = [
    'canada-l|groenlandia', 'groenlandia|islandia', 'brasil-n|africa-oc', 'islandia|reino-unido', 'islandia|escandinavia',
    'reino-unido|escandinavia', 'reino-unido|franca', 'alemanha|escandinavia', 'iberica|magrebe',
    'africa-or|madagascar', 'africa-sul|madagascar', 'chifre|arabia', 'extremo-oriente|japao', 'coreia|japao',
    'sudeste|indonesia', 'sudeste|filipinas', 'indonesia|filipinas', 'indonesia|papua', 'indonesia|australia-o',
    'papua|australia-l', 'australia-l|nova-zelandia',
  ];
  const BORDA = ['alasca|extremo-oriente'];

  // Mapa oficial: formas reais e fronteiras por terra vêm de mapa-geo.js (gerado).
  const GEO = typeof module !== 'undefined' && module.exports ? require('./mapa-geo.js') : raiz.MAPA_GEO;

  const TERRITORIOS = BRUTO.map(([id, nome, curto, cont]) => {
    const g = GEO.territorios[id];
    return { id, nome, curto, cont, x: g.p[0], y: g.p[1], forma: g.d };
  });

  const LIGACOES = [];
  const terraReal = new Set(GEO.terra);
  const chave = p => p.split('|').sort().join('|');
  GEO.terra.forEach(p => LIGACOES.push([...p.split('|'), 'terra']));
  MAR.filter(p => !terraReal.has(chave(p))).forEach(p => LIGACOES.push([...p.split('|'), 'mar']));
  BORDA.forEach(p => LIGACOES.push([...p.split('|'), 'borda']));
  void TERRA; // fronteiras do esboço; ficam só como referência

  const VIZ = {};
  TERRITORIOS.forEach(t => { VIZ[t.id] = []; });
  LIGACOES.forEach(([a, b]) => {
    if (!VIZ[a] || !VIZ[b]) throw new Error('Ligação com território desconhecido: ' + a + ' / ' + b);
    VIZ[a].push(b); VIZ[b].push(a);
  });

  const MAPA = { CONTINENTES, TERRITORIOS, LIGACOES, VIZ, LARGURA: GEO.largura, ALTURA: GEO.altura, LINHAS: GEO.linhas, ENFEITES: GEO.enfeites };
  if (typeof module !== 'undefined' && module.exports) module.exports = MAPA;
  else raiz.MAPA = MAPA;
})(this);
