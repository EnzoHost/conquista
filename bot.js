'use strict';
// Robô: decide a PRÓXIMA ação de um jogador, uma de cada vez, para o servidor
// mostrar a jogada aos poucos. Usa só as ações normais (p.acao), como um humano.
//   proximaAcao(p, id, modo) -> mensagem de ação, ou null se não há nada a fazer
//   modo 'completo'  = joga o turno inteiro (robô, ou humano que saiu da partida)
//   modo 'terminar'  = acabou o tempo de um humano: só posiciona o que falta e passa a vez
//   respostaProposta(p, id) -> resposta a uma proposta recebida, ou null
const MAPA = require('./public/mapa.js');
const { OBJETIVOS, PRECO, MAX_TANQUES_RODADA, chanceAtaque, trocaValida, trios, pontos, T, TERR_DO_CONT } = require('./regras');

const VIZ = MAPA.VIZ;
const ataquesNoTurno = new Map(); // id -> { turno, n }

function contexto(p, id) {
  const terr = p.territorios;
  const j = p.jog(id);
  const meus = p.meus(id);
  const o = j.objetivo && OBJETIVOS.find(x => x.id === j.objetivo.id);
  const contAlvo = new Set();
  let alvoElim = null;
  if (o && o.tipo === 'cont') {
    o.conts.forEach(c => contAlvo.add(c));
    if (o.extra) {
      // o continente extra mais fácil: onde já tenho a maior fatia
      const outros = MAPA.CONTINENTES.filter(c => !o.conts.includes(c.id))
        .map(c => ({ id: c.id, f: TERR_DO_CONT[c.id].filter(k => terr[k].dono === id).length / TERR_DO_CONT[c.id].length }))
        .sort((a, b) => b.f - a.f);
      if (outros[0]) contAlvo.add(outros[0].id);
    }
  }
  if (o && o.tipo === 'elim' && !j.objetivo.trocado) alvoElim = j.objetivo.alvo;
  const inimigos = k => VIZ[k].filter(v => terr[v].dono !== id);
  const pressao = k => inimigos(k).reduce((s, v) => s + pontos(terr[v]), 0);
  // quanto vale conquistar o território k
  const valor = k => {
    const t = terr[k], c = T[k].cont;
    let v = 1;
    if (contAlvo.has(c)) v += 3;
    if (alvoElim && t.dono === alvoElim) v += 3;
    if (t.dono && p.controla(t.dono, c)) v += 2; // quebra o bônus de alguém
    const faltam = TERR_DO_CONT[c].filter(x => terr[x].dono !== id);
    if (faltam.length === 1 && faltam[0] === k) v += 4; // fecha um continente
    if (!t.dono) v -= 0.5; // neutro não ameaça ninguém
    return v;
  };
  const frente = meus.filter(k => inimigos(k).length);
  const querDois = !!(o && o.tipo === 'terr2');
  return { terr, j, meus, contAlvo, inimigos, pressao, valor, frente, querDois };
}

// Território que mais merece reforço (entre os candidatos)
function melhorReforco(cx, candidatos) {
  let melhor = null, nota = -Infinity;
  for (const k of candidatos) {
    const viz = cx.inimigos(k);
    if (!viz.length) continue;
    const alvo = Math.max(...viz.map(cx.valor));
    const n = alvo * 3 + cx.pressao(k) * 0.4 + (cx.contAlvo.has(T[k].cont) ? 2 : 0);
    if (n > nota) { nota = n; melhor = k; }
  }
  return melhor || candidatos[0];
}

function escolherObjetivo(p, id) {
  const j = p.jog(id);
  let melhor = 0, nota = -1;
  j.opcoes.forEach((oid, i) => {
    const o = OBJETIVOS.find(x => x.id === oid);
    let n = 0.4;
    if (o.tipo === 'cont') {
      const ks = o.conts.flatMap(c => TERR_DO_CONT[c]);
      n = ks.filter(k => p.territorios[k].dono === id).length / ks.length - (o.extra ? 0.12 : 0);
    } else if (o.tipo === 'terr') n = 0.42;
    else if (o.tipo === 'terr2') n = 0.4;
    if (n > nota) { nota = n; melhor = i; }
  });
  return { a: 'objetivo', i: melhor };
}

function acaoPosicionar(p, id, modo) {
  const cx = contexto(p, id);
  const j = cx.j;
  // cartas: troca obrigatória com 5; o robô troca sempre que puder
  if (j.cartas.length >= (modo === 'completo' ? 3 : 5)) {
    const tr = trios(j.cartas.length).find(idx => trocaValida(idx.map(i => j.cartas[i])));
    if (tr) return { a: 'trocar', cartas: tr };
  }
  if (modo === 'completo') {
    const compra = acaoCompra(p, id, cx);
    if (compra) return compra;
  }
  for (const [c, n] of Object.entries(p.pend.cont)) {
    if (n > 0) return { a: 'posicionar', terr: melhorReforco(cx, TERR_DO_CONT[c]), qtd: n };
  }
  if (p.pend.livre > 2 && cx.querDois) {
    // objetivo "N territórios com 2+": completa os que têm só 1 ponto, guardando 2 para a frente
    const fracos = cx.meus.filter(k => pontos(cx.terr[k]) < 2).sort((a, b) => cx.pressao(a) - cx.pressao(b));
    if (fracos.length) return { a: 'posicionar', terr: fracos[0], qtd: 1 };
  }
  if (p.pend.livre > 0) {
    // com o dado multiplicando, juntar tudo num ponto forte rende mais
    const k = melhorReforco(cx, cx.frente.length ? cx.frente : cx.meus);
    const doCont = p.pend.cont[T[k].cont] || 0;
    return { a: 'posicionar', terr: k, qtd: p.pend.livre + doCont };
  }
  return { a: 'fimPosicionar' };
}

function acaoCompra(p, id, cx) {
  const din = cx.j.dinheiro;
  const meusC = cx.meus.map(k => [k, cx.terr[k]]);
  const conta = tipo => meusC.filter(([, t]) => t.c === tipo).length;
  const livres = meusC.filter(([, t]) => !t.c).map(([k]) => k);
  const seguro = () => livres.slice().sort((a, b) => cx.pressao(a) - cx.pressao(b))[0];
  const naFrente = () => { const f = livres.filter(k => cx.frente.includes(k)); return f.length ? melhorReforco(cx, f) : seguro(); };
  if (!livres.length && !conta('fabrica')) return null;
  if (din >= PRECO.banco && conta('banco') < 2 && p.rodada <= 8 && livres.length) return { a: 'construir', terr: seguro(), tipo: 'banco' };
  if (din >= PRECO.fabrica && conta('fabrica') < 1 && livres.length) return { a: 'construir', terr: naFrente(), tipo: 'fabrica' };
  const fab = meusC.filter(([, t]) => t.c === 'fabrica' && t.tanqRod < MAX_TANQUES_RODADA)
    .sort((a, b) => cx.pressao(b[0]) - cx.pressao(a[0]))[0];
  if (fab && din >= PRECO.tanque) {
    const qtd = Math.min(MAX_TANQUES_RODADA - fab[1].tanqRod, Math.floor(din / PRECO.tanque));
    return { a: 'tanque', terr: fab[0], qtd };
  }
  if (din >= PRECO.quartel && conta('quartel') < 4 && livres.length) return { a: 'construir', terr: naFrente(), tipo: 'quartel' };
  return null;
}

function acaoAtacar(p, id) {
  const chave = id + ':' + p.inicioTurno;
  const reg = ataquesNoTurno.get(id);
  const n = reg && reg.turno === chave ? reg.n : 0;
  if (n >= 25) return { a: 'fimAtaque' };
  const cx = contexto(p, id);
  let melhor = null, nota = 0;
  for (const k of cx.frente) {
    const o = cx.terr[k];
    if (o.s + o.t < 2) continue;
    const s = o.s >= 1 ? o.s - 1 : 0, t = o.s >= 1 ? o.t : o.t - 1;
    const pA = s + 2 * t;
    if (!pA) continue;
    for (const v of cx.inimigos(k)) {
      const ch = chanceAtaque(pA, pontos(cx.terr[v]));
      const val = cx.valor(v);
      if (ch < (val >= 4 ? 0.6 : 0.75)) continue;
      const sc = ch * val;
      if (sc > nota) { nota = sc; melhor = { a: 'atacar', de: k, para: v, s, tq: t }; }
    }
  }
  if (!melhor) return { a: 'fimAtaque' };
  ataquesNoTurno.set(id, { turno: chave, n: n + 1 });
  return melhor;
}

function acaoRemanejar(p, id) {
  const cx = contexto(p, id);
  const meu = new Set(cx.meus);
  // distância (em passos pelos meus territórios) até a frente
  const dist = new Map();
  const fila = cx.frente.slice();
  fila.forEach(k => dist.set(k, 0));
  while (fila.length) {
    const k = fila.shift();
    for (const v of VIZ[k]) if (meu.has(v) && !dist.has(v)) { dist.set(v, dist.get(k) + 1); fila.push(v); }
  }
  for (const k of cx.meus) {
    const d = dist.get(k);
    if (!d) continue; // já é frente (ou isolado)
    const o = cx.terr[k];
    let ms = o.s - o.fixS, mt = o.t - o.fixT;
    if (ms + mt >= o.s + o.t) { if (ms > 0) ms--; else mt--; }
    // quem quer "territórios com 2+" deixa 2 pontos para trás
    if (cx.querDois && pontos(o) - ms - 2 * mt < 2 && ms > 0 && o.t === 0) ms = Math.min(ms, o.s - 2);
    if (ms < 0) ms = 0;
    if (ms + mt <= 0) continue;
    const prox = VIZ[k].find(v => meu.has(v) && dist.get(v) === d - 1);
    if (prox) return { a: 'mover', de: k, para: prox, s: ms, tq: mt };
  }
  return { a: 'fimTurno' };
}

function proximaAcao(p, id, modo = 'completo') {
  const j = p.jog(id);
  if (!j || j.eliminado) return null;
  if (p.fase === 'objetivos') return j.objetivo ? null : escolherObjetivo(p, id);
  if (p.fase === 'jogo' && p.etapa === 'preparo') {
    // 1ª rodada simultânea: decide olhando o próprio rascunho (territórios + o que já pôs)
    if (!j.prep || j.prep.pronto) return null;
    const vista = Object.assign(Object.create(p), { territorios: p.vistaTerritorios(id), pend: j.prep.pend });
    return acaoPosicionar(vista, id, modo);
  }
  if (p.fase !== 'jogo' || p.atual.id !== id) return null;
  if (p.etapa === 'posicionar') return acaoPosicionar(p, id, modo);
  if (p.etapa === 'atacar') return modo === 'completo' ? acaoAtacar(p, id) : { a: 'fimAtaque' };
  if (p.etapa === 'remanejar') return modo === 'completo' ? acaoRemanejar(p, id) : { a: 'fimTurno' };
  return null;
}

// Aceita propostas que deixam o robô no lucro e não tiram territórios do seu objetivo.
function respostaProposta(p, id) {
  const prop = p.propostas.find(x => x.para === id);
  if (!prop) return null;
  const cx = contexto(p, id);
  const valor = prop.dou.din - prop.peco.din + 4000 * prop.dou.terrs.length - 7000 * prop.peco.terrs.length;
  const protegido = prop.peco.terrs.some(k => cx.contAlvo.has(T[k].cont));
  return { a: 'responder', id: prop.id, aceita: valor > 0 && !protegido };
}

const NOMES_ROBO = ['Robô Atlas', 'Robô Bóreas', 'Robô Ciclope', 'Robô Dínamo', 'Robô Eco', 'Robô Fênix', 'Robô Gaia', 'Robô Hélio'];

module.exports = { proximaAcao, respostaProposta, NOMES_ROBO };
