'use strict';
// Regras do jogo (versão 1 do documento de regras). Roda só no servidor:
// os navegadores mandam ações, o servidor valida e devolve o estado.
const MAPA = require('./public/mapa.js');

const DADO = [2, 3, 3, 4, 4, 5];
const CORES = ['#E5484D', '#3E8EF7', '#F5C518', '#46C16B', '#E85DB0', '#F28C28', '#2EC4D6', '#E8E8E8'];
const PRECO = { quartel: 5000, banco: 8000, fabrica: 10000, tanque: 3000 };
// renda por rodada (a simulação em ferramentas/simular.js testa outros valores)
// extraOrdem: soldados a mais na 1ª rodada para quem joga depois (2º +1×, 3º +2×...)
// Escolhido em 19/12/2026 após simular 800 partidas: deixa a ordem dos turnos quase justa.
// extraOrdem null = usa a tabela EXTRA_POR_JOGADORES (decidido em 19/12/2026 simulando de 3 a 8 jogadores)
// extraOrdem -1 (19/12/2026): com todos posicionando juntos a cada rodada, quem ataca por último
// leva vantagem; então na 1ª rodada quem joga ANTES ganha soldados a mais (1º +n-1 ... último +0).
const ECON = { rendaTerr: 500, rendaBanco: 1000, extraOrdem: -1, rodizio: 0 };
const EXTRA_POR_JOGADORES = { 3: 4, 4: 2, 5: 1, 6: 1, 7: 1, 8: 1 };
// elimTerr: além de eliminar o alvo, controlar este número de territórios (0 = só eliminar)
// escala: os objetivos de territórios pedem menos quando há mais jogadores (tabelas abaixo;
// escolhido em 19/12/2026 após simular 1.600 partidas por opção)
// elimAte: até quantos jogadores o objetivo de eliminar entra no sorteio (8 = sempre)
const AJUSTE_OBJ = { elimTerr: 0, escala: 1, elimAte: 8, terr2Menos: 0 };
const META_POR_JOGADORES = {
  terr: { 3: 30, 4: 27, 5: 24, 6: 22, 7: 20, 8: 20 },
  terr2: { 3: 18, 4: 16, 5: 14, 6: 12, 7: 11, 8: 10 },
};
const NOME_CONSTR = { quartel: 'Quartel', banco: 'Banco', fabrica: 'Fábrica de Tanques' };
const MAX_TANQUES_RODADA = 2;
const SIMBOLOS = ['Âncora', 'Estrela', 'Engrenagem', 'Coringa'];

const OBJETIVOS = [
  { id: 1, tipo: 'cont', conts: ['asi', 'as'], texto: 'Controlar a Ásia e a América do Sul' },
  { id: 2, tipo: 'cont', conts: ['an', 'af'], texto: 'Controlar a América do Norte e a África' },
  { id: 3, tipo: 'cont', conts: ['eu', 'af'], texto: 'Controlar a Europa e a África' },
  { id: 4, tipo: 'cont', conts: ['asi', 'oc'], texto: 'Controlar a Ásia e a Oceania' },
  { id: 5, tipo: 'cont', conts: ['an', 'as'], texto: 'Controlar a América do Norte e a América do Sul' },
  { id: 6, tipo: 'cont', conts: ['eu', 'om'], texto: 'Controlar a Europa e o Oriente Médio' },
  { id: 7, tipo: 'cont', conts: ['eu', 'oc'], extra: 1, texto: 'Controlar a Europa, a Oceania e mais 1 continente à sua escolha' },
  { id: 8, tipo: 'cont', conts: ['eu', 'as'], extra: 1, texto: 'Controlar a Europa, a América do Sul e mais 1 continente à sua escolha' },
  { id: 9, tipo: 'terr', n: 30, texto: 'Controlar 30 territórios' },
  { id: 10, tipo: 'terr2', n: 22, texto: 'Controlar 22 territórios com pelo menos 2 pontos de exército em cada' },
  { id: 11, tipo: 'elim', lado: 1, texto: 'Eliminar o jogador à sua esquerda' },
  { id: 12, tipo: 'elim', lado: -1, texto: 'Eliminar o jogador à sua direita' },
];

const T = {};
MAPA.TERRITORIOS.forEach(t => { T[t.id] = t; });
const TERR_DO_CONT = {};
MAPA.TERRITORIOS.forEach(t => { (TERR_DO_CONT[t.cont] = TERR_DO_CONT[t.cont] || []).push(t.id); });

const reais = n => 'R$ ' + n.toLocaleString('pt-BR');
function valorTroca(n) {
  const tab = [4, 6, 8, 10, 12, 15];
  return n < tab.length ? tab[n] : 15 + 5 * (n - 5);
}
function inteiro(v, min, max) {
  v = Number(v);
  return Number.isInteger(v) && v >= min && v <= max ? v : null;
}
function trocaValida(cartas) {
  if (cartas.length !== 3) return false;
  if (cartas.some(c => c.simb === 3)) return true;
  const s = new Set(cartas.map(c => c.simb));
  return s.size === 1 || s.size === 3;
}
const pontos = t => t.s + 2 * t.t;

// Tira "dano" pontos de um grupo: soldados primeiro, depois tanques; 1 ponto
// num tanque o transforma em soldado. Quem vence sempre fica com 1 unidade.
function aplicarDano(s, t, dano, manterUm) {
  const k = Math.min(s, dano); s -= k; dano -= k;
  while (dano >= 2 && t > 0) { t--; dano -= 2; }
  if (dano === 1 && t > 0) { t--; s++; dano = 0; }
  if (manterUm && s + t === 0) s = 1;
  return { s, t };
}

function chanceAtaque(pA, pD) {
  let v = 0;
  for (const a of DADO) for (const d of DADO) if (a * pA > d * pD) v++;
  return v / 36;
}

class Partida {
  constructor(rand = Math.random) {
    this.rand = rand;
    this.fase = 'lobby';
    this.jogadores = [];
    this.hostId = null;
    this.log = [];
    this.batalha = null;
    this.seqBatalha = 0;
    this.vencedor = null;
    this.territorios = {};
    this.pend = { livre: 0, cont: {} };
    this.chat = [];       // { seq, de, vis (null = todos, ou lista de ids), texto, sis? }
    this.seqMsg = 0;
    this.propostas = [];  // { id, de, para, dou: {din, terrs}, peco: {din, terrs}, nota }
    this.seqProp = 0;
    this.tempoTurno = 120; // segundos por turno (0 = sem limite); quem cria a sala escolhe
    this.prazo = null;     // quando acaba o tempo da vez (ms)
    this.stats = {};       // números de cada jogador para a tela final
    this.destaques = { maiorBatalha: null, maiorAcordo: null };
    this.rastro = [];      // últimas jogadas, para desenhar no mapa
    this.seqRastro = 0;
    this.versao = 0;       // sobe a cada mudança (usado nas cópias de segurança)
  }

  // ---------- cópia de segurança ----------
  paraJSON() { const o = { ...this }; delete o.rand; return o; }
  static deJSON(o, rand = Math.random) { const p = new Partida(rand); Object.assign(p, o); return p; }

  marcar(ev) {
    this.rastro.push({ seq: ++this.seqRastro, rodada: this.rodada, ...ev });
    if (this.rastro.length > 80) this.rastro.shift();
  }
  st(id) { return this.stats[id] || (this.stats[id] = { conquistas: 0, ataques: 0, vitorias: 0, perdidos: 0, eliminou: 0, gasto: 0, enviado: 0, recebido: 0, acordos: 0, baixas: 0 }); }

  configurar(id, tempo) {
    if (this.fase !== 'lobby') return 'A partida já começou';
    if (id !== this.hostId) return 'Só quem criou a sala muda isso';
    tempo = Number(tempo);
    if (![0, 60, 120, 180, 300].includes(tempo)) return 'Tempo inválido';
    this.tempoTurno = tempo;
    return null;
  }

  sortear(n) { return Math.floor(this.rand() * n); }
  embaralhar(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = this.sortear(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  registrar(txt) { this.log.push(txt); if (this.log.length > 80) this.log.shift(); }
  jog(id) { return this.jogadores.find(j => j.id === id); }
  get atual() { return this.jogadores[this.vez]; }
  meus(id) { return Object.keys(this.territorios).filter(k => this.territorios[k].dono === id); }
  controla(id, cont) { return TERR_DO_CONT[cont].every(k => this.territorios[k].dono === id); }
  pendTotal() { return this.pend.livre + Object.values(this.pend.cont).reduce((a, b) => a + b, 0); }

  // ---------- sala ----------
  adicionarJogador(id, nome, robo = false) {
    if (this.fase !== 'lobby') return 'A partida já começou';
    if (this.jogadores.length >= 8) return 'Sala cheia (máximo 8 jogadores)';
    const usadas = new Set(this.jogadores.map(j => j.cor));
    const cor = CORES.find(c => !usadas.has(c));
    this.jogadores.push({ id, nome, cor, dinheiro: 0, cartas: [], opcoes: [], objetivo: null, eliminado: false, conectado: true, robo });
    if (!this.hostId) this.hostId = id;
    return null;
  }
  removerJogador(id) {
    if (this.fase !== 'lobby') return;
    this.jogadores = this.jogadores.filter(j => j.id !== id);
    if (this.hostId === id) this.hostId = this.jogadores.length ? this.jogadores[0].id : null;
  }

  iniciar(id) {
    if (this.fase !== 'lobby') return 'A partida já começou';
    if (id !== this.hostId) return 'Só quem criou a sala pode começar';
    const n = this.jogadores.length;
    if (n < 3) return 'São precisos pelo menos 3 jogadores';
    this.embaralhar(this.jogadores); // ordem dos turnos sorteada
    const ids = this.embaralhar(MAPA.TERRITORIOS.map(t => t.id));
    const porJogador = Math.floor(ids.length / n);
    this.territorios = {};
    ids.forEach((tid, i) => {
      const dono = i < porJogador * n ? this.jogadores[i % n].id : null;
      this.territorios[tid] = { dono, s: dono ? 1 : 2, t: 0, c: null, fixS: 0, fixT: 0, tanqRod: 0 };
    });
    this.baralho = this.embaralhar([
      ...MAPA.TERRITORIOS.map((t, i) => ({ terr: t.id, simb: i % 3 })),
      { terr: null, simb: 3 }, { terr: null, simb: 3 },
    ]);
    this.descarte = [];
    this.trocas = 0;
    this.rodada = 1;
    this.vez = 0;
    const sorteio = OBJETIVOS.filter(o => o.tipo !== 'elim' || n <= AJUSTE_OBJ.elimAte).map(o => o.id);
    for (const j of this.jogadores) { j.opcoes = this.embaralhar(sorteio.slice()).slice(0, 3); this.st(j.id); }
    this.fase = 'objetivos';
    this.prazo = this.tempoTurno ? Date.now() + Math.max(60, this.tempoTurno) * 1000 : null;
    this.inicioPartida = Date.now();
    this.registrar('A partida começou! Cada jogador escolhe o seu objetivo secreto.');
    return null;
  }

  alvoDe(j, lado) {
    const n = this.jogadores.length, k = this.jogadores.indexOf(j);
    return this.jogadores[(k + lado + n) % n];
  }

  escolherObjetivo(id, i) {
    if (this.fase !== 'objetivos') return 'Não é hora de escolher objetivo';
    const j = this.jog(id);
    if (!j) return 'Jogador desconhecido';
    if (j.objetivo) return 'Você já escolheu o seu objetivo';
    i = inteiro(i, 0, 2);
    if (i === null) return 'Opção inválida';
    const obj = OBJETIVOS.find(o => o.id === j.opcoes[i]);
    j.objetivo = { id: obj.id };
    if (obj.tipo === 'elim') j.objetivo.alvo = this.alvoDe(j, obj.lado).id;
    if (this.jogadores.every(x => x.objetivo)) {
      this.fase = 'jogo';
      this.comecarPreparo();
    }
    return null;
  }

  // ---------- começo de cada rodada: todos posicionam ao mesmo tempo, em segredo ----------
  // Cada um monta o seu "rascunho" (j.prep): soldados, construções, tanques e troca de cartas.
  // Ninguém vê o dos outros até todos ficarem prontos; aí tudo é revelado junto e começam
  // os turnos de ataque, na ordem. Na rodada 1 só há a preparação (ninguém ataca).
  comecarPreparo() {
    this.etapa = 'preparo';
    this.vez = 0;
    const primeira = this.rodada === 1;
    const extra = primeira ? this.extraOrdem() : 0;
    let quarteis = 0;
    for (const [ordem, j] of this.jogadores.entries()) {
      if (j.eliminado) { delete j.prep; continue; }
      const meus = this.meus(j.id);
      for (const k of meus) if (this.territorios[k].c === 'quartel') { this.territorios[k].s++; quarteis++; }
      // extra positivo: quem joga depois ganha mais; negativo: quem joga antes ganha mais
      const pos = extra >= 0 ? ordem : this.jogadores.length - 1 - ordem;
      const pend = { livre: Math.max(3, Math.floor(meus.length / 2)) + Math.abs(extra) * pos, cont: {} };
      for (const c of MAPA.CONTINENTES) if (this.controla(j.id, c.id)) pend.cont[c.id] = c.bonus;
      const renda = this.rendaDe(j.id).total;
      j.dinheiro += renda;
      j.prep = { pend, add: {}, pronto: false, dinheiroInicio: j.dinheiro };
    }
    for (const t of Object.values(this.territorios)) { t.fixS = 0; t.fixT = 0; t.tanqRod = 0; }
    this.inicioTurno = Date.now();
    this.prazo = this.tempoTurno ? this.inicioTurno + Math.max(90, this.tempoTurno) * 1000 : null;
    this.registrar(primeira
      ? 'Rodada 1: todos posicionam ao mesmo tempo, sem ataques. As peças de cada um só aparecem quando todos terminarem.'
      : `Rodada ${this.rodada}: todos recebem soldados e dinheiro e posicionam ao mesmo tempo${quarteis ? ` (os quartéis deram +${quarteis})` : ''}.`);
    if (extra) {
      const n = this.jogadores.length;
      const bonus = (i) => Math.abs(extra) * (extra >= 0 ? i : n - 1 - i);
      const extras = this.jogadores.map((j, i) => ({ j, b: bonus(i) })).filter(x => x.b).map(x => `${x.j.nome} +${x.b}`).join(', ');
      this.registrar(`Para compensar a ordem dos turnos, quem ataca ${extra >= 0 ? 'depois' : 'antes'} ganha soldados a mais: ${extras}.`);
    }
  }

  // territórios como um jogador os vê durante a preparação: os de verdade + o rascunho dele
  // soldados a mais por posição na ordem dos turnos, na 1ª rodada
  extraOrdem() {
    if (ECON.extraOrdem !== null) return ECON.extraOrdem;
    return EXTRA_POR_JOGADORES[Math.min(8, Math.max(3, this.jogadores.length))];
  }

  vistaTerritorios(id) {
    const j = this.jog(id);
    if (this.etapa !== 'preparo' || !j || !j.prep) return this.territorios;
    const r = {};
    for (const [k, t] of Object.entries(this.territorios)) {
      const a = j.prep.add[k];
      r[k] = a ? { ...t, s: t.s + a.s, t: t.t + a.t, c: t.c || a.c, tanqRod: a.t } : t;
    }
    return r;
  }

  validarPreparo(id) {
    const j = this.jog(id);
    if (!j || !j.prep || j.eliminado) return 'Você não está na partida';
    if (j.prep.pronto) return 'Você já está pronto: espere os outros';
    return null;
  }
  addDe(j, tid) { return j.prep.add[tid] || (j.prep.add[tid] = { s: 0, t: 0, c: null }); }

  prepPosicionar(id, tid, qtd) {
    const e = this.validarPreparo(id); if (e) return e;
    const j = this.jog(id), t = this.territorios[tid], pend = j.prep.pend;
    if (!t || t.dono !== id) return 'Escolha um território seu';
    qtd = inteiro(qtd, 1, 1e7);
    if (qtd === null) return 'Quantidade inválida';
    const c = T[tid].cont, doCont = pend.cont[c] || 0;
    if (qtd > doCont + pend.livre) return 'Você não tem tantos soldados para este território';
    const usaCont = Math.min(qtd, doCont);
    if (doCont - usaCont > 0) pend.cont[c] = doCont - usaCont; else delete pend.cont[c];
    pend.livre -= qtd - usaCont;
    this.addDe(j, tid).s += qtd;
    return null;
  }

  prepConstruir(id, tid, tipo) {
    const e = this.validarPreparo(id); if (e) return e;
    if (!NOME_CONSTR[tipo]) return 'Construção desconhecida';
    const j = this.jog(id), t = this.territorios[tid];
    if (!t || t.dono !== id) return 'Construa num território seu';
    if (t.c || (j.prep.add[tid] && j.prep.add[tid].c)) return 'Este território já tem uma construção';
    if (j.dinheiro < PRECO[tipo]) return 'Dinheiro insuficiente';
    j.dinheiro -= PRECO[tipo];
    this.st(id).gasto += PRECO[tipo];
    this.addDe(j, tid).c = tipo;
    return null;
  }

  prepTanque(id, tid, qtd) {
    const e = this.validarPreparo(id); if (e) return e;
    const j = this.jog(id), t = this.territorios[tid], a = j.prep.add[tid];
    if (!t || t.dono !== id || (t.c || (a && a.c)) !== 'fabrica') return 'Tanques só saem de uma Fábrica sua';
    qtd = inteiro(qtd, 1, MAX_TANQUES_RODADA);
    if (qtd === null) return 'Quantidade inválida';
    if ((a ? a.t : 0) + qtd > MAX_TANQUES_RODADA) return `Esta Fábrica faz no máximo ${MAX_TANQUES_RODADA} tanques por rodada`;
    const custo = PRECO.tanque * qtd;
    if (j.dinheiro < custo) return 'Dinheiro insuficiente';
    j.dinheiro -= custo;
    this.st(id).gasto += custo;
    this.addDe(j, tid).t += qtd;
    return null;
  }

  prepPronto(id) {
    const e = this.validarPreparo(id); if (e) return e;
    const j = this.jog(id), falta = this.pendTotalDe(j.prep.pend);
    if (j.cartas.length >= 5) return 'Com 5 cartas, a troca é obrigatória';
    if (falta > 0) return `Ainda faltam ${falta} soldados para posicionar`;
    j.prep.pronto = true;
    if (this.jogadores.every(x => x.eliminado || x.prep.pronto)) this.revelar();
    return null;
  }

  // posiciona o que faltar (tempo acabou ou robô travou) e marca como pronto
  prepAutomatico(id) {
    const j = this.jog(id);
    if (!j || !j.prep || j.prep.pronto) return;
    while (j.cartas.length >= 5) {
      const idx = trios(j.cartas.length).find(tr => trocaValida(tr.map(i => j.cartas[i])));
      if (!idx || this.prepTrocar(id, idx)) break;
    }
    for (const [c, n] of Object.entries(j.prep.pend.cont)) {
      const seus = TERR_DO_CONT[c].filter(k => this.territorios[k].dono === id);
      this.prepPosicionar(id, seus[this.sortear(seus.length)], n);
    }
    const meus = this.meus(id);
    while (j.prep.pend.livre > 0) this.prepPosicionar(id, meus[this.sortear(meus.length)], 1);
    this.prepPronto(id);
  }

  pendTotalDe(pend) { return pend.livre + Object.values(pend.cont).reduce((a, b) => a + b, 0); }

  revelar() {
    for (const j of this.jogadores) {
      if (!j.prep) continue;
      for (const [k, a] of Object.entries(j.prep.add)) {
        const t = this.territorios[k];
        t.s += a.s; t.t += a.t;
        if (a.c) {
          t.c = a.c;
          this.registrar(`${j.nome} construiu ${NOME_CONSTR[a.c]} em ${T[k].nome}.`);
        }
      }
      delete j.prep;
    }
    this.registrar('Todos terminaram: as peças foram reveladas! Agora cada um ataca na sua vez.');
    if (this.rodada === 1) this.rodada = 2; // a rodada 1 é só a preparação
    // rodízio: a cada rodada, quem começa a atacar é o próximo da ordem
    const n = this.jogadores.length;
    this.inicioRodada = ECON.rodizio ? (this.rodada - 2) % n : 0;
    this.vez = this.inicioRodada;
    while (this.atual.eliminado) this.vez = (this.vez + 1) % n;
    this.comecarTurno();
  }

  // troca de cartas durante a preparação: os soldados entram no rascunho
  prepTrocar(id, idx) {
    const e = this.validarPreparo(id); if (e) return e;
    const j = this.jog(id);
    if (!Array.isArray(idx) || idx.length !== 3) return 'Escolha 3 cartas';
    idx = idx.map(i => inteiro(i, 0, j.cartas.length - 1));
    if (idx.some(i => i === null) || new Set(idx).size !== 3) return 'Cartas inválidas';
    const cartas = idx.map(i => j.cartas[i]);
    if (!trocaValida(cartas)) return 'Essas cartas não formam uma troca (3 iguais ou 3 diferentes)';
    const valor = valorTroca(this.trocas);
    this.trocas++;
    j.prep.pend.livre += valor;
    const extras = [];
    for (const c of cartas) {
      if (c.terr && this.territorios[c.terr].dono === id) { this.addDe(j, c.terr).s += 2; extras.push(T[c.terr].nome); }
    }
    j.cartas = j.cartas.filter((_, i) => !idx.includes(i));
    this.descarte.push(...cartas);
    this.registrar(`${j.nome} trocou cartas por ${valor} soldados.`); // onde os +2 entraram fica em segredo
    return null;
  }

  rendaDe(id) {
    const meus = this.meus(id);
    const bancos = meus.filter(k => this.territorios[k].c === 'banco').length;
    return { total: ECON.rendaTerr * meus.length + ECON.rendaBanco * bancos, bancos };
  }

  // ---------- turno ----------
  // turno de cada um: só ataques e remanejamento (os soldados já entraram na preparação)
  comecarTurno() {
    const j = this.atual;
    for (const t of Object.values(this.territorios)) { t.fixS = 0; t.fixT = 0; }
    this.pend = { livre: 0, cont: {} };
    this.conquistou = false;
    this.etapa = 'atacar';
    this.inicioTurno = Date.now();
    this.prazo = this.tempoTurno ? this.inicioTurno + this.tempoTurno * 1000 : null;
    this.registrar(`Rodada ${this.rodada}: vez de ${j.nome} atacar.`);
  }

  validarVez(id, etapa) {
    if (this.fase !== 'jogo') return 'A partida não está em andamento';
    if (!this.atual || this.atual.id !== id) return 'Não é a sua vez';
    if (etapa && this.etapa !== etapa) return 'Esta ação não vale nesta etapa do turno';
    return null;
  }

  posicionar(id, tid, qtd) {
    if (this.etapa === 'preparo' && this.fase === 'jogo') return this.prepPosicionar(id, tid, qtd);
    const e = this.validarVez(id, 'posicionar'); if (e) return e;
    if (this.atual.cartas.length >= 5) return 'Com 5 cartas, troque antes de posicionar';
    const t = this.territorios[tid];
    if (!t || t.dono !== id) return 'Escolha um território seu';
    qtd = inteiro(qtd, 1, 1e7);
    if (qtd === null) return 'Quantidade inválida';
    const c = T[tid].cont, doCont = this.pend.cont[c] || 0;
    if (qtd > doCont + this.pend.livre) return 'Você não tem tantos soldados para este território';
    const usaCont = Math.min(qtd, doCont);
    if (doCont - usaCont > 0) this.pend.cont[c] = doCont - usaCont; else delete this.pend.cont[c];
    this.pend.livre -= qtd - usaCont;
    t.s += qtd;
    return null;
  }

  trocar(id, idx) {
    if (this.etapa === 'preparo' && this.fase === 'jogo') return this.prepTrocar(id, idx);
    const e = this.validarVez(id, 'posicionar'); if (e) return e;
    const j = this.atual;
    if (!Array.isArray(idx) || idx.length !== 3) return 'Escolha 3 cartas';
    idx = idx.map(i => inteiro(i, 0, j.cartas.length - 1));
    if (idx.some(i => i === null) || new Set(idx).size !== 3) return 'Cartas inválidas';
    const cartas = idx.map(i => j.cartas[i]);
    if (!trocaValida(cartas)) return 'Essas cartas não formam uma troca (3 iguais ou 3 diferentes)';
    const valor = valorTroca(this.trocas);
    this.trocas++;
    this.pend.livre += valor;
    const extras = [];
    for (const c of cartas) {
      if (c.terr && this.territorios[c.terr].dono === id) { this.territorios[c.terr].s += 2; extras.push(T[c.terr].nome); }
    }
    j.cartas = j.cartas.filter((_, i) => !idx.includes(i));
    this.descarte.push(...cartas);
    let txt = `${j.nome} trocou cartas por ${valor} soldados`;
    if (extras.length) txt += ` e +2 em ${extras.join(', ')}`;
    this.registrar(txt + '.');
    return null;
  }

  construir(id, tid, tipo) {
    if (this.etapa === 'preparo' && this.fase === 'jogo') return this.prepConstruir(id, tid, tipo);
    const e = this.validarVez(id, 'posicionar'); if (e) return e;
    if (!NOME_CONSTR[tipo]) return 'Construção desconhecida';
    const t = this.territorios[tid];
    if (!t || t.dono !== id) return 'Construa num território seu';
    if (t.c) return 'Este território já tem uma construção';
    const j = this.atual;
    if (j.dinheiro < PRECO[tipo]) return 'Dinheiro insuficiente';
    j.dinheiro -= PRECO[tipo];
    this.st(id).gasto += PRECO[tipo];
    t.c = tipo;
    this.registrar(`${j.nome} construiu ${NOME_CONSTR[tipo]} em ${T[tid].nome}.`);
    return null;
  }

  comprarTanque(id, tid, qtd) {
    if (this.etapa === 'preparo' && this.fase === 'jogo') return this.prepTanque(id, tid, qtd);
    const e = this.validarVez(id, 'posicionar'); if (e) return e;
    const t = this.territorios[tid];
    if (!t || t.dono !== id || t.c !== 'fabrica') return 'Tanques só saem de uma Fábrica sua';
    qtd = inteiro(qtd, 1, MAX_TANQUES_RODADA);
    if (qtd === null) return 'Quantidade inválida';
    if (t.tanqRod + qtd > MAX_TANQUES_RODADA) return `Esta Fábrica faz no máximo ${MAX_TANQUES_RODADA} tanques por rodada`;
    const j = this.atual, custo = PRECO.tanque * qtd;
    if (j.dinheiro < custo) return 'Dinheiro insuficiente';
    j.dinheiro -= custo;
    this.st(id).gasto += custo;
    t.t += qtd;
    t.tanqRod += qtd;
    this.registrar(`${j.nome} comprou ${qtd} tanque${qtd > 1 ? 's' : ''} em ${T[tid].nome}.`);
    return null;
  }

  fimPosicionar(id) {
    if (this.etapa === 'preparo' && this.fase === 'jogo') return this.prepPronto(id);
    const e = this.validarVez(id, 'posicionar'); if (e) return e;
    if (this.atual.cartas.length >= 5) return 'Com 5 cartas, a troca é obrigatória';
    const falta = this.pendTotal();
    if (falta > 0) return `Ainda faltam ${falta} soldados para posicionar`;
    this.etapa = this.rodada === 1 ? 'remanejar' : 'atacar'; // 1ª rodada: sem ataques, mas pode remanejar
    return null;
  }

  atacar(id, de, para, s, t) {
    const e = this.validarVez(id, 'atacar'); if (e) return e;
    const o = this.territorios[de], d = this.territorios[para];
    if (!o || o.dono !== id) return 'Ataque a partir de um território seu';
    if (!d || d.dono === id) return 'Escolha um território inimigo ou neutro';
    if (!MAPA.VIZ[de].includes(para)) return 'Os territórios não fazem fronteira';
    s = inteiro(s, 0, o.s); t = inteiro(t, 0, o.t);
    if (s === null || t === null || s + t === 0) return 'Escolha quantas unidades atacam';
    if (o.s - s + o.t - t < 1) return 'Pelo menos 1 unidade fica no território de origem';

    const j = this.atual;
    const vitima = d.dono ? this.jog(d.dono) : null;
    const pA = s + 2 * t, pD = pontos(d);
    const da = DADO[this.sortear(6)], dd = DADO[this.sortear(6)];
    const fA = da * pA, fD = dd * pD;
    const ataqueVence = fA > fD;
    const b = {
      seq: ++this.seqBatalha, de, para, atacante: id, defensor: d.dono,
      pA, pD, da, dd, fA, fD, vence: ataqueVence ? 'ataque' : 'defesa',
    };
    o.s -= s; o.t -= t;
    if (ataqueVence) {
      const sobra = aplicarDano(s, t, Math.ceil(pD / 2), true);
      b.perdaA = { s: s - sobra.s, t: t - sobra.t }; b.perdaD = { s: d.s, t: d.t };
      // quem conquistou ainda pode se mover uma vez no remanejamento (ex.: voltar para casa)
      Object.assign(d, { dono: id, s: sobra.s, t: sobra.t, c: null, fixS: 0, fixT: 0, tanqRod: 0 });
      this.conquistou = true;
      this.registrar(`${j.nome} conquistou ${T[para].nome} (${fA} × ${fD}).`);
      if (vitima && this.meus(vitima.id).length === 0) this.eliminar(vitima, j);
    } else {
      const sobra = aplicarDano(d.s, d.t, Math.ceil(pA / 2), true);
      b.perdaA = { s, t }; b.perdaD = { s: d.s - sobra.s, t: d.t - sobra.t };
      d.s = sobra.s; d.t = sobra.t;
      this.registrar(`${j.nome} atacou ${T[para].nome} e perdeu (${fA} × ${fD}).`);
    }
    this.batalha = b;
    // estatísticas e rastro
    const sa = this.st(id);
    sa.ataques++;
    sa.baixas += b.perdaA.s + 2 * b.perdaA.t;
    if (ataqueVence) { sa.vitorias++; sa.conquistas++; }
    if (b.defensor) {
      const sd = this.st(b.defensor);
      sd.baixas += b.perdaD.s + 2 * b.perdaD.t;
      if (ataqueVence) sd.perdidos++;
    }
    const tam = pA + pD, mb = this.destaques.maiorBatalha;
    if (!mb || tam > mb.pontos) this.destaques.maiorBatalha = { pontos: tam, atacante: id, defensor: b.defensor, para, venceu: ataqueVence, rodada: this.rodada };
    this.marcar({ tipo: 'ataque', j: id, de, para, ok: ataqueVence });
    return null;
  }

  fimAtaque(id) {
    const e = this.validarVez(id, 'atacar'); if (e) return e;
    this.etapa = 'remanejar';
    return null;
  }

  mover(id, de, para, s, t) {
    const e = this.validarVez(id, 'remanejar'); if (e) return e;
    const o = this.territorios[de], d = this.territorios[para];
    if (!o || !d || o.dono !== id || d.dono !== id) return 'Mova entre territórios seus';
    if (!MAPA.VIZ[de].includes(para)) return 'Os territórios não fazem fronteira';
    s = inteiro(s, 0, o.s - o.fixS); t = inteiro(t, 0, o.t - o.fixT);
    if (s === null || t === null) return 'Essas unidades já se moveram neste turno';
    if (s + t === 0) return 'Escolha quantas unidades movem';
    if (o.s - s + o.t - t < 1) return 'Pelo menos 1 unidade fica no território';
    o.s -= s; o.t -= t;
    d.s += s; d.t += t; d.fixS += s; d.fixT += t;
    return null;
  }

  fimTurno(id) {
    const e = this.validarVez(id); if (e) return e;
    if (this.etapa === 'posicionar') return 'Termine de posicionar primeiro';
    this.passarVez();
    return null;
  }

  passarVez() {
    const j = this.atual;
    if (this.conquistou) {
      if (!this.baralho.length) { this.baralho = this.embaralhar(this.descarte); this.descarte = []; }
      if (this.baralho.length) j.cartas.push(this.baralho.pop());
    }
    if (this.fase !== 'jogo') return;
    const n = this.jogadores.length;
    do {
      this.vez = (this.vez + 1) % n;
      if (this.vez === (this.inicioRodada || 0)) {
        // todos já jogaram: nova rodada, começando pela preparação de todos ao mesmo tempo
        this.rodada++;
        this.comecarPreparo();
        return;
      }
    } while (this.atual.eliminado);
    this.comecarTurno();
  }

  eliminar(vitima, autor) {
    vitima.eliminado = true;
    autor.cartas.push(...vitima.cartas);
    vitima.cartas = [];
    this.st(autor.id).eliminou++;
    this.registrar(`${vitima.nome} foi eliminado por ${autor.nome}!`);
    for (const j of this.jogadores) {
      if (j.objetivo && j.objetivo.alvo === vitima.id) {
        if (j.id === autor.id) j.objetivo.cumprido = true; else j.objetivo.trocado = true;
      }
    }
  }

  // número pedido pelos objetivos de territórios (pode depender de quantos jogadores há)
  meta(o) {
    const n = Math.min(8, Math.max(3, this.jogadores.length));
    if (!AJUSTE_OBJ.escala || !META_POR_JOGADORES[o.tipo]) return o.n;
    return META_POR_JOGADORES[o.tipo][n] - (o.tipo === 'terr2' ? AJUSTE_OBJ.terr2Menos : 0);
  }
  // alvo eliminado por outra pessoa: o objetivo vira controlar 24 territórios (decisão de 19/12/2026)
  metaTrocado() { return 24; }

  objetivoCumprido(j) {
    if (!j.objetivo) return false;
    const o = OBJETIVOS.find(x => x.id === j.objetivo.id);
    const meus = this.meus(j.id);
    switch (o.tipo) {
      case 'elim':
        if (j.objetivo.cumprido) return meus.length >= AJUSTE_OBJ.elimTerr;
        return j.objetivo.trocado ? meus.length >= this.metaTrocado() : false;
      case 'cont': {
        if (!o.conts.every(c => this.controla(j.id, c))) return false;
        const outros = MAPA.CONTINENTES.filter(c => !o.conts.includes(c.id) && this.controla(j.id, c.id));
        return outros.length >= (o.extra || 0);
      }
      case 'terr': return meus.length >= this.meta(o);
      case 'terr2': return meus.filter(k => pontos(this.territorios[k]) >= 2).length >= this.meta(o);
    }
    return false;
  }

  verificarVitoria() {
    if (this.fase !== 'jogo') return;
    const vivos = this.jogadores.filter(j => !j.eliminado);
    if (vivos.length === 1) return this.terminar(vivos[0], 'foi o último a sobrar');
    const j = this.atual;
    if (j && !j.eliminado && this.objetivoCumprido(j)) this.terminar(j, 'cumpriu o objetivo');
  }

  terminar(j, motivo) {
    this.fase = 'fim';
    this.prazo = null;
    this.fimEm = Date.now();
    this.vencedor = { id: j.id, motivo };
    this.registrar(`${j.nome} venceu: ${motivo}!`);
  }

  // Joga por quem está desconectado: escolhe objetivo, ou posiciona e passa a vez.
  autoJogar(id) {
    if (this.fase === 'objetivos') {
      const j = this.jog(id);
      if (j && !j.objetivo) this.escolherObjetivo(id, 0);
      return;
    }
    if (this.fase === 'jogo' && this.etapa === 'preparo') return this.prepAutomatico(id);
    if (this.fase !== 'jogo' || this.atual.id !== id) return;
    const j = this.atual;
    if (this.etapa === 'posicionar') {
      while (j.cartas.length >= 5) {
        const idx = trios(j.cartas.length).find(tr => trocaValida(tr.map(i => j.cartas[i])));
        if (!idx || this.trocar(id, idx)) break;
      }
      for (const [c, n] of Object.entries(this.pend.cont)) {
        const alvo = TERR_DO_CONT[c][this.sortear(TERR_DO_CONT[c].length)];
        this.territorios[alvo].s += n;
      }
      const meus = this.meus(id);
      for (let i = 0; i < this.pend.livre; i++) this.territorios[meus[this.sortear(meus.length)]].s++;
      this.pend = { livre: 0, cont: {} };
    }
    this.registrar(`${j.nome} está desconectado: a vez passou automaticamente.`);
    this.passarVez();
  }

  // ---------- conversa e negociação ----------
  mensagem(de, vis, texto, sis = false) {
    this.chat.push({ seq: ++this.seqMsg, de, vis, texto, sis });
    if (this.chat.length > 200) this.chat.shift();
  }

  conversar(id, para, texto) {
    const eu = this.jog(id);
    if (!eu) return 'Jogador desconhecido';
    texto = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!texto) return 'Escreva uma mensagem';
    if (para) {
      const outro = this.jog(para);
      if (!outro || outro.id === id) return 'Escolha para quem vai a mensagem';
      this.mensagem(id, [id, para], texto);
    } else {
      this.mensagem(id, null, texto);
    }
    return null;
  }

  validarNegocio(id, para) {
    if (this.fase !== 'jogo') return 'Só dá para negociar durante a partida';
    const eu = this.jog(id), outro = this.jog(para);
    if (!eu || eu.eliminado) return 'Você não está mais na partida';
    if (!outro || outro.eliminado || outro.id === id) return 'Escolha outro jogador que ainda está na partida';
    return null;
  }

  enviarDinheiro(id, para, valor, nota) {
    const e = this.validarNegocio(id, para); if (e) return e;
    const eu = this.jog(id), outro = this.jog(para);
    valor = inteiro(valor, 1, 1e9);
    if (valor === null) return 'Valor inválido';
    if (eu.dinheiro < valor) return 'Você não tem esse dinheiro';
    eu.dinheiro -= valor; outro.dinheiro += valor;
    this.st(id).enviado += valor; this.st(para).recebido += valor;
    this.anotarAcordo(valor, id, para);
    this.marcar({ tipo: 'envio', j: id, para: outro.id, valor, vis: [id, para] });
    this.registrar(`${eu.nome} enviou ${reais(valor)} para ${outro.nome}.`);
    nota = String(nota || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    this.mensagem(id, [id, para], `Enviou ${reais(valor)}${nota ? ' — acordo: ' + nota : ''}`, true);
    return null;
  }

  // confere se "dono" ainda tem o dinheiro e os territórios de um lado da troca
  conferirLado(dono, lado, recebeTerrs) {
    const j = this.jog(dono);
    if (j.dinheiro < lado.din) return `${j.nome} não tem ${reais(lado.din)}`;
    for (const t of lado.terrs) if (!this.territorios[t] || this.territorios[t].dono !== dono) return `${T[t] ? T[t].nome : t} não é mais de ${j.nome}`;
    if (this.meus(dono).length - lado.terrs.length + recebeTerrs < 1) return `${j.nome} não pode ficar sem territórios`;
    return null;
  }

  lerLado(l) {
    l = l || {};
    const din = l.din ? inteiro(l.din, 0, 1e9) : 0;
    if (din === null) return null;
    const terrs = Array.isArray(l.terrs) ? [...new Set(l.terrs.map(String))].slice(0, 15) : [];
    if (terrs.some(t => !this.territorios[t])) return null;
    return { din, terrs };
  }

  descreverLado(l) {
    const p = [];
    if (l.din) p.push(reais(l.din));
    if (l.terrs.length) p.push(l.terrs.map(t => T[t].nome).join(', '));
    return p.join(' + ') || 'nada';
  }

  propor(id, m) {
    const e = this.validarNegocio(id, m.para); if (e) return e;
    const dou = this.lerLado(m.dou), peco = this.lerLado(m.peco);
    if (!dou || !peco) return 'Proposta inválida';
    if (!dou.din && !dou.terrs.length && !peco.din && !peco.terrs.length) return 'A proposta está vazia';
    if (this.etapa === 'preparo' && (dou.terrs.length || peco.terrs.length)) return 'Na 1ª rodada só dá para negociar dinheiro; territórios a partir da rodada 2';
    const erro = this.conferirLado(id, dou, peco.terrs.length) || this.conferirLado(m.para, peco, dou.terrs.length);
    if (erro) return erro;
    if (this.propostas.filter(p => p.de === id).length >= 5) return 'Você já tem 5 propostas abertas';
    const nota = String(m.nota || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const p = { id: ++this.seqProp, de: id, para: m.para, dou, peco, nota };
    this.propostas.push(p);
    this.mensagem(id, [id, m.para], `Propôs: dá ${this.descreverLado(dou)} e pede ${this.descreverLado(peco)}${nota ? ' — ' + nota : ''}`, true);
    return null;
  }

  responder(id, pid, aceita) {
    const p = this.propostas.find(x => x.id === Number(pid));
    if (!p || p.para !== id) return 'Proposta não encontrada';
    const a = this.jog(p.de), b = this.jog(p.para);
    if (!aceita) {
      this.propostas = this.propostas.filter(x => x !== p);
      this.mensagem(id, [p.de, p.para], 'Recusou a proposta', true);
      return null;
    }
    const e = this.validarNegocio(id, p.de); if (e) return e;
    if (this.etapa === 'preparo' && (p.dou.terrs.length || p.peco.terrs.length)) return 'Na 1ª rodada só dá para negociar dinheiro; territórios a partir da rodada 2';
    const erro = this.conferirLado(p.de, p.dou, p.peco.terrs.length) || this.conferirLado(p.para, p.peco, p.dou.terrs.length);
    if (erro) return 'O acordo não vale mais: ' + erro;
    this.propostas = this.propostas.filter(x => x !== p);
    a.dinheiro += p.peco.din - p.dou.din;
    b.dinheiro += p.dou.din - p.peco.din;
    const passar = (terrs, novo) => terrs.forEach(t => {
      const o = this.territorios[t];
      o.dono = novo; o.fixS = o.s; o.fixT = o.t; // as tropas mudam de lado e ficam paradas neste turno
    });
    passar(p.dou.terrs, b.id);
    passar(p.peco.terrs, a.id);
    this.st(a.id).acordos++; this.st(b.id).acordos++;
    this.st(a.id).enviado += p.dou.din; this.st(b.id).recebido += p.dou.din;
    this.st(b.id).enviado += p.peco.din; this.st(a.id).recebido += p.peco.din;
    this.anotarAcordo(p.dou.din + p.peco.din + 5000 * (p.dou.terrs.length + p.peco.terrs.length), a.id, b.id);
    for (const t of p.dou.terrs) this.marcar({ tipo: 'troca', j: b.id, para: t });
    for (const t of p.peco.terrs) this.marcar({ tipo: 'troca', j: a.id, para: t });
    this.registrar(`Acordo: ${a.nome} deu ${this.descreverLado(p.dou)} para ${b.nome} em troca de ${this.descreverLado(p.peco)}.`);
    this.mensagem(id, [p.de, p.para], 'Aceitou a proposta', true);
    return null;
  }

  anotarAcordo(valor, a, b) {
    const m = this.destaques.maiorAcordo;
    if (!m || valor > m.valor) this.destaques.maiorAcordo = { valor, a, b, rodada: this.rodada };
  }

  cancelarProposta(id, pid) {
    const p = this.propostas.find(x => x.id === Number(pid));
    if (!p || p.de !== id) return 'Proposta não encontrada';
    this.propostas = this.propostas.filter(x => x !== p);
    this.mensagem(id, [p.de, p.para], 'Cancelou a proposta', true);
    return null;
  }

  acao(id, m) {
    const f = {
      iniciar: () => this.iniciar(id),
      objetivo: () => this.escolherObjetivo(id, m.i),
      posicionar: () => this.posicionar(id, m.terr, m.qtd),
      trocar: () => this.trocar(id, m.cartas),
      construir: () => this.construir(id, m.terr, m.tipo),
      tanque: () => this.comprarTanque(id, m.terr, m.qtd),
      fimPosicionar: () => this.fimPosicionar(id),
      atacar: () => this.atacar(id, m.de, m.para, m.s, m.tq),
      fimAtaque: () => this.fimAtaque(id),
      mover: () => this.mover(id, m.de, m.para, m.s, m.tq),
      fimTurno: () => this.fimTurno(id),
      msg: () => this.conversar(id, m.para, m.texto),
      enviar: () => this.enviarDinheiro(id, m.para, m.valor, m.nota),
      propor: () => this.propor(id, m),
      responder: () => this.responder(id, m.id, !!m.aceita),
      cancelarProposta: () => this.cancelarProposta(id, m.id),
      config: () => this.configurar(id, m.tempo),
    }[m && m.a];
    if (!f) return 'Ação desconhecida';
    const erro = f();
    if (!erro) { this.versao++; this.verificarVitoria(); }
    return erro;
  }

  // ---------- o que cada jogador pode ver ----------
  textoObjetivo(j, oid, alvoId) {
    const o = OBJETIVOS.find(x => x.id === oid);
    if (o.tipo !== 'elim') return o.n ? o.texto.replace(String(o.n), String(this.meta(o))) : o.texto;
    if (j.objetivo && j.objetivo.trocado) return `Controlar ${this.metaTrocado()} territórios (seu alvo foi eliminado por outro jogador)`;
    const alvo = this.jog(alvoId);
    const extra = AJUSTE_OBJ.elimTerr ? ` e controlar ${AJUSTE_OBJ.elimTerr} territórios` : '';
    return `${o.texto}: ${alvo ? alvo.nome : '?'}${extra}`;
  }

  visao(id) {
    const eu = this.jog(id);
    const fim = this.fase === 'fim';
    const emJogo = this.fase === 'jogo' || fim;
    // 1ª rodada simultânea: cada um vê só o próprio rascunho; quem não está pronto "tem a vez"
    const prep = this.fase === 'jogo' && this.etapa === 'preparo';
    const meuPrep = prep && eu && eu.prep;
    let vez = emJogo && this.atual ? this.atual.id : null, etapa = this.etapa || null, pend = this.pend;
    if (prep) {
      if (meuPrep && !meuPrep.pronto) { vez = id; etapa = 'posicionar'; pend = meuPrep.pend; }
      else { vez = null; etapa = 'preparo'; pend = { livre: 0, cont: {} }; }
    }
    return {
      fase: this.fase,
      hostId: this.hostId,
      rodada: this.rodada || 0,
      vez,
      etapa,
      pend,
      simultaneo: prep ? { aguardando: this.jogadores.filter(j => j.prep && !j.prep.pronto).map(j => j.id) } : null,
      proximaTroca: valorTroca(this.trocas || 0),
      territorios: prep ? this.vistaTerritorios(id) : this.territorios,
      batalha: this.batalha,
      log: this.log.slice(-30),
      chat: this.chat.filter(c => !c.vis || c.vis.includes(id)).slice(-80),
      propostas: this.propostas.filter(p => p.de === id || p.para === id),
      tempoTurno: this.tempoTurno,
      restante: this.prazo && (this.fase === 'jogo' || this.fase === 'objetivos') ? Math.max(0, this.prazo - Date.now()) : null,
      rastro: this.rastro.filter(r => !r.vis || r.vis.includes(id)).map(({ vis, ...r }) => r),
      stats: fim ? this.stats : null,
      destaques: fim ? this.destaques : null,
      duracao: fim && this.inicioPartida ? Math.round((this.fimEm - this.inicioPartida) / 60000) : null,
      vencedor: this.vencedor,
      jogadores: this.jogadores.map(j => ({
        id: j.id, nome: j.nome, cor: j.cor, nCartas: j.cartas.length, robo: !!j.robo,
        // na preparação, os outros não veem quanto você gastou
        dinheiro: prep && j.id !== id && j.prep ? j.prep.dinheiroInicio : j.dinheiro,
        eliminado: j.eliminado, conectado: j.conectado, escolheu: !!j.objetivo,
        nTerr: emJogo || this.fase === 'objetivos' ? this.meus(j.id).length : 0,
        objetivo: (fim || j.id === id) && j.objetivo ? this.textoObjetivo(j, j.objetivo.id, j.objetivo.alvo) : null,
      })),
      eu: eu ? {
        id: eu.id,
        cartas: eu.cartas,
        opcoes: this.fase === 'objetivos' && !eu.objetivo
          ? eu.opcoes.map(oid => {
            const o = OBJETIVOS.find(x => x.id === oid);
            return this.textoObjetivo(eu, oid, o.tipo === 'elim' ? this.alvoDe(eu, o.lado).id : null);
          })
          : null,
      } : null,
    };
  }
}

function trios(n) {
  const r = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) r.push([a, b, c]);
  return r;
}

module.exports = { Partida, DADO, PRECO, ECON, AJUSTE_OBJ, OBJETIVOS, SIMBOLOS, NOME_CONSTR, MAX_TANQUES_RODADA, valorTroca, chanceAtaque, trocaValida, aplicarDano, trios, pontos, T, TERR_DO_CONT };
