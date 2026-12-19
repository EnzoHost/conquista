// Teste das regras: robÃ´s jogam partidas completas com aÃ§Ãµes aleatÃ³rias.
// Uso: node teste-regras.js [partidas]
const assert = require('assert');
const MAPA = require('./public/mapa.js');
const R = require('./regras.js');

// ConferÃªncias pontuais
assert.strictEqual(MAPA.TERRITORIOS.length, 56);
assert.strictEqual(R.chanceAtaque(3, 1), 1);
assert.strictEqual(Math.round(R.chanceAtaque(2, 1) * 36), 33);
assert.strictEqual(Math.round(R.chanceAtaque(5, 5) * 36), 13);
assert.deepStrictEqual(R.aplicarDano(4, 2, 2, true), { s: 2, t: 2 });
assert.deepStrictEqual(R.aplicarDano(0, 2, 1, true), { s: 1, t: 1 });
assert.deepStrictEqual(R.aplicarDano(1, 0, 3, true), { s: 1, t: 0 });
assert.strictEqual(R.valorTroca(6), 20);

const N = Number(process.argv[2]) || 200;
const pick = a => a[Math.floor(Math.random() * a.length)];
let vitorias = {}, rodadas = [], acoes = 0;

for (let g = 0; g < N; g++) {
  const p = new R.Partida();
  const n = 3 + (g % 6);
  for (let i = 0; i < n; i++) assert.strictEqual(p.adicionarJogador('j' + i, 'RobÃ´ ' + i), null);
  assert.strictEqual(p.acao('j0', { a: 'iniciar' }), p.hostId === 'j0' ? null : 'SÃ³ quem criou a sala pode comeÃ§ar');
  for (const j of p.jogadores) assert.strictEqual(p.acao(j.id, { a: 'objetivo', i: Math.floor(Math.random() * 3) }), null);
  assert.strictEqual(p.fase, 'jogo');

  let passos = 0;
  while (p.fase === 'jogo' && passos < 20000) {
    passos++; acoes++;
    const id = p.atual.id, eu = p.atual;
    const meus = p.meus(id);
    if (Math.random() < 0.02) { p.autoJogar(id); continue; } // simula desconexÃ£o
    if (p.etapa === 'posicionar') {
      const achaTrio = () => {
        const n = eu.cartas.length;
        for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) {
          if (R.trocaValida([eu.cartas[a], eu.cartas[b], eu.cartas[c]])) return [a, b, c];
        }
        return null;
      };
      let trio;
      while ((eu.cartas.length >= 5 || (eu.cartas.length >= 3 && Math.random() < 0.5)) && (trio = achaTrio())) {
        const e = p.acao(id, { a: 'trocar', cartas: trio });
        assert.strictEqual(e, null, e);
      }
      if (Math.random() < 0.3) p.acao(id, { a: 'construir', terr: pick(meus), tipo: pick(['quartel', 'banco', 'fabrica']) });
      const fabs = meus.filter(k => p.territorios[k].c === 'fabrica');
      if (fabs.length) p.acao(id, { a: 'tanque', terr: pick(fabs), qtd: 1 });
      let guarda = 0;
      while (p.fase === 'jogo' && p.pendTotal() > 0 && guarda++ < 200) {
        const cont = Object.keys(p.pend.cont)[0];
        const alvo = cont ? meus.find(k => MAPA.TERRITORIOS.find(t => t.id === k).cont === cont) : pick(meus);
        const qtd = cont ? p.pend.cont[cont] : Math.max(1, Math.ceil(p.pend.livre / 2));
        const e = p.acao(id, { a: 'posicionar', terr: alvo, qtd });
        assert.strictEqual(e, null, e);
      }
      if (p.fase === 'jogo') {
        const e = p.acao(id, { a: 'fimPosicionar' });
        assert.strictEqual(e, null, e);
      }
    } else if (p.etapa === 'atacar') {
      let tent = 0;
      while (p.fase === 'jogo' && p.etapa === 'atacar' && p.atual.id === id && tent++ < 15) {
        const origens = p.meus(id).filter(k => p.territorios[k].s + p.territorios[k].t >= 2);
        if (!origens.length) break;
        const de = pick(origens), o = p.territorios[de];
        const alvos = MAPA.VIZ[de].filter(v => p.territorios[v].dono !== id);
        if (!alvos.length) continue;
        const para = pick(alvos);
        const t = o.t, s = t > 0 ? o.s : o.s - 1;
        const e = p.acao(id, { a: 'atacar', de, para, s: t > 0 && s === o.s && o.s + o.t - s - t < 1 ? s - 1 : s, tq: t });
        if (e) assert.ok(/fica|unidades/.test(e), e);
      }
      if (p.fase === 'jogo' && p.atual.id === id) assert.strictEqual(p.acao(id, { a: 'fimAtaque' }), null);
    } else if (p.etapa === 'remanejar') {
      const de = pick(p.meus(id)), o = p.territorios[de];
      const para = MAPA.VIZ[de].find(v => p.territorios[v].dono === id);
      if (para && o.s - o.fixS > 1) p.acao(id, { a: 'mover', de, para, s: o.s - o.fixS - 1, tq: 0 });
      if (p.fase === 'jogo') assert.strictEqual(p.acao(id, { a: 'fimTurno' }), null);
    }
    // invariantes
    for (const [k, t] of Object.entries(p.territorios)) {
      assert.ok(t.s >= 0 && t.t >= 0 && t.s + t.t >= 1, 'territÃ³rio vazio: ' + k);
      assert.ok(t.dono === null || p.jog(t.dono), 'dono invÃ¡lido');
    }
    for (const j of p.jogadores) {
      assert.ok(j.dinheiro >= 0, 'dinheiro negativo');
      if (j.eliminado) assert.strictEqual(p.meus(j.id).length, 0);
    }
    const v = p.visao(id);
    JSON.stringify(v);
    for (const j of v.jogadores) if (j.id !== id && p.fase !== 'fim') assert.strictEqual(j.objetivo, null, 'objetivo alheio vazou');
  }
  if (p.fase === 'fim') {
    const vencedor = p.jog(p.vencedor.id);
    const k = p.vencedor.motivo === 'cumpriu o objetivo' ? 'objetivo ' + vencedor.objetivo.id : p.vencedor.motivo;
    vitorias[k] = (vitorias[k] || 0) + 1;
    rodadas.push(p.rodada);
  }
}
rodadas.sort((a, b) => a - b);
console.log(`${N} partidas, ${acoes} turnos-etapa. Terminaram: ${rodadas.length}. Rodadas (mediana): ${rodadas[rodadas.length >> 1]}`);
console.log('Como venceram:', vitorias);
console.log('OK');

