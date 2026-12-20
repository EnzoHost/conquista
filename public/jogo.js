'use strict';
// Navegador: mostra o estado que o servidor manda e envia as ações do jogador.
const $ = s => document.querySelector(s);
const { CONTINENTES, TERRITORIOS, LIGACOES, VIZ, LARGURA, ALTURA } = MAPA;
const TT = Object.fromEntries(TERRITORIOS.map(t => [t.id, t]));
const DADO = [2, 3, 3, 4, 4, 5];
const PRECO = { quartel: 5000, banco: 8000, fabrica: 10000, tanque: 3000 };
const NOME_CONSTR = { quartel: 'Quartel', banco: 'Banco', fabrica: 'Fábrica de Tanques' };
const ICONE_CONSTR = {
  quartel: { s: '⚑', cor: '#C0563F' }, banco: { s: '$', cor: '#3FA35B' }, fabrica: { s: '⚙', cor: '#7C8A99' },
};
const SIMB = ['⚓', '★', '⚙', '✦'];
const ETAPA = { posicionar: 'posicionando e construindo', atacar: 'atacando', remanejar: 'remanejando' };
const reais = n => 'R$ ' + n.toLocaleString('pt-BR');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let ws = null;
let eu = JSON.parse(sessionStorage.getItem('conquista') || 'null'); // { nome, sala, token, id }
if (!eu) {
  // aba nova (ou navegador reaberto) com o link da sala: volta a ser o mesmo jogador
  const s = new URLSearchParams(location.search).get('sala');
  if (s) eu = JSON.parse(localStorage.getItem('conquista-eu-' + s.toUpperCase()) || 'null');
}
let S = null;
let sel = { origem: null, alvo: null };
let qtd = { s: 0, t: 0 };
let cartasSel = new Set();
let batalhaVista = null;
let ultimaChave = '';
let mapaPronto = false;
let vb = { x: 0, y: 0, w: LARGURA, h: ALTURA };

const salvar = () => {
  sessionStorage.setItem('conquista', JSON.stringify(eu));
  if (eu && eu.sala && eu.token) localStorage.setItem('conquista-eu-' + eu.sala, JSON.stringify(eu));
};
// Cópia de segurança da partida (cifrada pelo servidor). Guarda só as 3 salas mais recentes.
function guardarCopia(m) {
  localStorage.setItem('conquista-copia-' + m.sala, JSON.stringify({ versao: m.versao, dados: m.dados, t: Date.now() }));
  const copias = Object.keys(localStorage).filter(k => k.startsWith('conquista-copia-'))
    .map(k => [k, (JSON.parse(localStorage.getItem(k) || '{}').t) || 0]).sort((a, b) => b[1] - a[1]);
  for (const [k] of copias.slice(3)) { localStorage.removeItem(k); localStorage.removeItem('conquista-eu-' + k.slice(16)); }
}
const copiaDa = sala => JSON.parse(localStorage.getItem('conquista-copia-' + sala) || 'null');
function esquecerSala(sala) { localStorage.removeItem('conquista-copia-' + sala); localStorage.removeItem('conquista-eu-' + sala); }
const jogador = id => S.jogadores.find(j => j.id === id);
const meuTurno = () => S && S.fase === 'jogo' && eu && S.vez === eu.id;
const pendTotal = () => S.pend.livre + Object.values(S.pend.cont).reduce((a, b) => a + b, 0);

// ---------- conexão ----------
function conectar() {
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => {
    if (eu && eu.sala && eu.token) ws.send(JSON.stringify({ t: 'entrar', sala: eu.sala, token: eu.token, nome: eu.nome }));
  };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.t === 'eu') {
      eu = { ...eu, id: m.id, token: m.token, sala: m.sala };
      salvar();
      history.replaceState(null, '', '?sala=' + m.sala);
    } else if (m.t === 'estado') {
      if (batalhaVista === null) batalhaVista = m.s.batalha ? m.s.batalha.seq : 0;
      m.s.chegou = performance.now();
      const antes = S;
      S = m.s;
      sonsDoEstado(antes, S);
      render();
      efeitosDoEstado(antes, S);
    } else if (m.t === 'copia') {
      guardarCopia(m);
    } else if (m.t === 'erro') {
      if (m.semSala) {
        // a sala sumiu (o servidor reiniciou): tenta devolver a partida a partir da cópia
        const c = eu && eu.token && eu.sala && copiaDa(eu.sala);
        if (c && !m.final) { ws.send(JSON.stringify({ t: 'restaurar', sala: eu.sala, token: eu.token, dados: c.dados })); return; }
        if (eu && eu.sala) esquecerSala(eu.sala);
        eu = null; salvar(); mostrar('inicio');
      }
      mostrarErro(m.msg);
    }
  };
  ws.onclose = ev => {
    if (ev.code === 4000) { aviso('O jogo foi aberto em outra aba.'); return; }
    setTimeout(conectar, 1500);
  };
}
function enviar(o) {
  if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return; }
  // ainda conectando (o servidor grátis pode estar acordando): manda assim que abrir
  aviso('Conectando ao servidor… aguarde.', true);
  const tentar = () => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(o));
    else if (Date.now() - inicio < 70000) setTimeout(tentar, 300);
    else aviso('Sem conexão com o servidor. Recarregue a página.');
  };
  const inicio = Date.now();
  setTimeout(tentar, 300);
}
const acao = (a, extra = {}) => enviar({ ...extra, t: 'acao', a });

let avisoTimer;
function aviso(msg, bom) {
  const a = $('#aviso');
  a.textContent = msg;
  a.style.background = bom ? '#2E8B4A' : '#B23A3A';
  a.classList.remove('escondida');
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => a.classList.add('escondida'), 3200);
}
function mostrarErro(msg) {
  if (!$('#tela-inicio').classList.contains('escondida')) $('#erro-inicio').textContent = msg;
  else aviso(msg);
}
function mostrar(nome) {
  for (const t of ['inicio', 'sala', 'jogo']) $('#tela-' + t).classList.toggle('escondida', t !== nome);
}

// ---------- telas de início e sala ----------
$('#nome').value = localStorage.getItem('conquista-nome') || '';
const salaNaUrl = new URLSearchParams(location.search).get('sala');
if (salaNaUrl) $('#codigo').value = salaNaUrl.toUpperCase();

function pegarNome() {
  const nome = $('#nome').value.trim();
  if (!nome) { mostrarErro('Digite seu nome'); return null; }
  localStorage.setItem('conquista-nome', nome);
  return nome;
}
$('#btn-criar').onclick = () => {
  const nome = pegarNome(); if (!nome) return;
  eu = { nome }; enviar({ t: 'criar', nome });
};
$('#btn-entrar').onclick = () => {
  const nome = pegarNome(); if (!nome) return;
  const sala = $('#codigo').value.trim().toUpperCase();
  if (sala.length !== 4) return mostrarErro('Digite o código de 4 letras da sala');
  eu = { nome }; enviar({ t: 'entrar', sala, nome });
};
$('#codigo').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-entrar').click(); });
$('#btn-comecar').onclick = () => acao('iniciar');
$('#btn-robo').onclick = () => enviar({ t: 'robo', op: 'add' });
$('#sala-jogadores').addEventListener('click', e => {
  const b = e.target.closest('[data-tirar]');
  if (b) enviar({ t: 'robo', op: 'tirar', id: b.dataset.tirar });
});
$('#sala-tempo').onchange = e => acao('config', { tempo: Number(e.target.value) });
$('#btn-sair').onclick = sairDaSala;
$('#btn-copiar').onclick = () => {
  const url = location.origin + '/?sala=' + eu.sala;
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => aviso('Convite copiado!', true), () => aviso(url, true));
  else aviso(url, true);
};
function sairDaSala() {
  if (eu && eu.sala) esquecerSala(eu.sala);
  eu = null; salvar(); S = null; mapaPronto = false;
  history.replaceState(null, '', location.pathname);
  mostrar('inicio');
  if (ws) ws.close();
}

function renderSala() {
  $('#sala-codigo').textContent = eu.sala;
  $('#sala-n').textContent = `(${S.jogadores.length}/8)`;
  const souHost = S.hostId === eu.id;
  $('#sala-jogadores').innerHTML = S.jogadores.map(j =>
    `<li><span class="bola" style="background:${j.cor}"></span>${j.robo ? '🤖 ' : ''}${esc(j.nome)}${j.id === eu.id ? ' (você)' : ''}${j.id === S.hostId ? ' · criou a sala' : ''}` +
    (j.robo && souHost ? `<button class="discreto tirar" data-tirar="${j.id}" aria-label="Tirar robô">✕</button>` : '') + '</li>').join('');
  $('#btn-robo').classList.toggle('escondida', !souHost);
  $('#btn-robo').disabled = S.jogadores.length >= 8;
  const sel = $('#sala-tempo');
  sel.value = String(S.tempoTurno);
  sel.disabled = !souHost;
  $('#btn-comecar').classList.toggle('escondida', !souHost);
  $('#btn-comecar').disabled = S.jogadores.length < 3;
  $('#sala-aviso').textContent = S.jogadores.length < 3
    ? 'São precisos pelo menos 3 jogadores. Mande o convite para os amigos ou adicione robôs.'
    : souHost ? 'Tudo pronto. Comece quando todos tiverem entrado.' : 'Aguardando quem criou a sala começar.';
}

// ---------- mapa ----------
// Rosa dos ventos desenhada em volta de (x, y)
function rosaDosVentos(x, y, r) {
  const pontas = (raio, larg, ang0, cor1, cor2) => {
    let s = '';
    for (let i = 0; i < 4; i++) {
      const a = ang0 + i * Math.PI / 2, p = (ang, d) => `${(x + Math.sin(ang) * d).toFixed(1)},${(y - Math.cos(ang) * d).toFixed(1)}`;
      s += `<path d="M${x},${y}L${p(a - Math.PI / 4, larg)}L${p(a, raio)}Z" fill="${cor1}"/>`;
      s += `<path d="M${x},${y}L${p(a + Math.PI / 4, larg)}L${p(a, raio)}Z" fill="${cor2}"/>`;
    }
    return s;
  };
  return `<g class="rosa">` +
    `<circle cx="${x}" cy="${y}" r="${r * 0.78}" fill="none" stroke="#C9A85A" stroke-opacity=".55" stroke-width="1.2"/>` +
    `<circle cx="${x}" cy="${y}" r="${r * 0.7}" fill="none" stroke="#C9A85A" stroke-opacity=".35" stroke-width=".8" stroke-dasharray="2 3"/>` +
    pontas(r * 0.62, r * 0.12, Math.PI / 4, '#8C7440', '#5E4E2C') +
    pontas(r, r * 0.16, 0, '#E9D9A6', '#B89A55') +
    `<circle cx="${x}" cy="${y}" r="${r * 0.08}" fill="#0F1C28" stroke="#E9D9A6"/>` +
    `<text x="${x}" y="${y - r - 6}" class="rosa-n">N</text></g>`;
}

function montarMapa() {
  const svg = $('#mapa');
  const E = MAPA.ENFEITES, P = E.pontos;
  const corCont = Object.fromEntries(CONTINENTES.map(c => [c.id, c.cor]));
  const terra = TERRITORIOS.map(t => t.forma).join('');
  let h = `<defs>
    <radialGradient id="g-mar" cx="50%" cy="45%" r="65%">
      <stop offset="0" stop-color="#25496A"/><stop offset=".6" stop-color="#1B3A55"/><stop offset="1" stop-color="#11273A"/>
    </radialGradient>
    <pattern id="p-textura" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <line x1="0" y1="0" x2="0" y2="7" stroke="#FFFFFF" stroke-opacity=".07" stroke-width="1.4"/>
    </pattern>
    <radialGradient id="g-brilho" cx="35%" cy="30%" r="70%">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity=".55"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
  </defs>`;
  // fundo fora do globo, o globo (mar) e as linhas de latitude/longitude
  h += `<rect x="-3000" y="-3000" width="${LARGURA + 6000}" height="${ALTURA + 6000}" fill="#0A1520"/>`;
  h += `<path d="${E.globo}" fill="url(#g-mar)" stroke="#3A6280" stroke-width="2"/>`;
  h += `<path d="${E.grade}" class="grade"/><path d="${E.equador}" class="equador"/>`;
  // nomes dos oceanos
  const oceano = (k, nome) => `<text class="oceano" x="${P[k][0]}" y="${P[k][1]}">${nome}</text>`;
  h += oceano('oc-pacifico', 'Oceano Pacífico') + oceano('oc-pacifico2', 'Oceano Pacífico') + oceano('oc-atlantico', 'Oceano Atlântico') +
    oceano('oc-atlantico-s', 'Oceano Atlântico') + oceano('oc-indico', 'Oceano Índico') + oceano('oc-artico', 'Oceano Ártico') + oceano('oc-austral', 'Oceano Austral');
  h += rosaDosVentos(P.rosa[0], P.rosa[1], 46);
  // sombra das terras, água rasa em volta da costa, terras, textura
  h += `<path d="${terra}" class="sombra" transform="translate(2.5 3.5)"/>`;
  h += `<path d="${terra}" class="costa"/>`;
  h += '<g id="formas">';
  for (const t of TERRITORIOS) h += `<path id="f-${t.id}" data-t="${t.id}" class="terr" d="${t.forma}" fill="${corCont[t.cont]}" stroke="${corCont[t.cont]}"/>`;
  h += `</g><path d="${terra}" class="textura"/><path class="divisas" d="${MAPA.LINHAS}"/><g id="donos"></g>`;
  // nome e bônus de cada continente, no mar ao lado dele
  for (const c of CONTINENTES) {
    const [x, y] = P['ct-' + c.id];
    h += `<g class="nome-cont" id="ct-${c.id}"><text class="ct-nome" x="${x}" y="${y}" fill="${c.cor}">${esc(c.nome.toUpperCase())}</text>` +
      `<text class="ct-bonus" x="${x}" y="${y + 16}">+${c.bonus} exércitos</text><text class="ct-dono" x="${x}" y="${y + 31}"></text></g>`;
  }
  // rotas por mar (as fronteiras por terra são as próprias divisas do mapa)
  h += '<g class="rotas">';
  for (const [a, b, tipo] of LIGACOES) {
    const A = TT[a], B = TT[b];
    if (tipo === 'borda') {
      h += `<line x1="${A.x}" y1="${A.y}" x2="0" y2="${A.y}"/><line x1="${B.x}" y1="${B.y}" x2="${LARGURA}" y2="${B.y}"/>`;
    } else if (tipo === 'mar') {
      // linha levemente curva, como rota de navio
      const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, dx = B.x - A.x, dy = B.y - A.y, k = 0.12;
      h += `<path d="M${A.x},${A.y}Q${(mx - dy * k).toFixed(1)},${(my + dx * k).toFixed(1)} ${B.x},${B.y}"/>`;
    }
  }
  h += '</g>';
  for (const t of TERRITORIOS) h += `<text class="rotulo" x="${t.x}" y="${t.y + 26}">${esc(t.curto)}</text>`;
  h += '<g id="rastro"></g><g id="nos"></g><g id="efeitos"></g>';
  svg.innerHTML = h;
  vb = vistaInicial();
  aplicarVB();
  mapaPronto = true;
}

// Tela estreita (celular): o mapa abre na altura toda, centrado nos seus territórios.
function vistaInicial() {
  const r = $('#mapa').getBoundingClientRect();
  const prop = r.width / r.height;
  if (!r.width || prop >= LARGURA / ALTURA) return { x: 0, y: 0, w: LARGURA, h: ALTURA };
  const h = ALTURA, w = h * prop;
  const meus = S && eu ? TERRITORIOS.filter(t => S.territorios[t.id] && S.territorios[t.id].dono === eu.id) : [];
  const cx = meus.length ? meus.reduce((a, t) => a + t.x, 0) / meus.length : LARGURA / 2;
  return { x: Math.max(0, Math.min(LARGURA - w, cx - w / 2)), y: 0, w, h };
}

function alvosValidos() {
  const r = new Set();
  if (!meuTurno() || !sel.origem) return r;
  const o = S.territorios[sel.origem];
  if (o.dono !== eu.id) return r;
  if (S.etapa === 'atacar' && o.s + o.t >= 2) VIZ[sel.origem].forEach(v => { if (S.territorios[v].dono !== eu.id) r.add(v); });
  if (S.etapa === 'remanejar') VIZ[sel.origem].forEach(v => { if (S.territorios[v].dono === eu.id) r.add(v); });
  return r;
}

function renderTerritorios() {
  const alvos = alvosValidos();
  const vezDeOutro = S.fase === 'jogo' && !S.simultaneo && S.vez && S.vez !== eu.id;
  let h = '', contornos = '';
  for (const t of TERRITORIOS) {
    const e = S.territorios[t.id];
    const dono = e.dono ? jogador(e.dono) : null;
    const cor = dono ? dono.cor : '#8A8F98';
    const f = $('#f-' + t.id);
    f.classList.toggle('meu', !!(eu && e.dono === eu.id));
    // contorno por cima de tudo: branco = selecionado, amarelo = alvo possível
    if (sel.origem === t.id || sel.alvo === t.id) contornos += `<path d="${t.forma}" class="sel"/>`;
    else if (alvos.has(t.id)) contornos += `<path d="${t.forma}" class="alvo"/>`;
    // marcador: sombra, disco na cor do dono, anel claro, brilho e o número de soldados
    h += `<g data-t="${t.id}" class="marcador"><circle cx="${t.x}" cy="${t.y}" r="20" fill="transparent"/>`;
    // peças de quem está jogando agora (vez de outra pessoa): anel pulsando na cor dele
    if (vezDeOutro && e.dono === S.vez) h += `<circle class="davez" cx="${t.x}" cy="${t.y}" r="18" stroke="${cor}"/>`;
    h += `<circle cx="${t.x + 1.2}" cy="${t.y + 2}" r="14.5" fill="#000" fill-opacity=".45"/>`;
    h += `<circle cx="${t.x}" cy="${t.y}" r="14" fill="${cor}" stroke="#0F1C28" stroke-width="2"/>`;
    h += `<circle cx="${t.x}" cy="${t.y}" r="11.2" fill="none" stroke="#FFFFFF" stroke-opacity=".45" stroke-width="1"/>`;
    h += `<ellipse cx="${t.x - 3}" cy="${t.y - 5.5}" rx="7" ry="4" fill="url(#g-brilho)"/>`;
    h += `<text class="num" x="${t.x}" y="${t.y + 4.5}">${e.s}</text>`;
    if (e.t) {
      h += `<rect x="${t.x + 8}" y="${t.y - 26}" width="30" height="16" rx="8" fill="#0F1C28" stroke="${cor}" stroke-width="1.5"/>`;
      h += `<path d="M${t.x + 12},${t.y - 15.5}h10v-3.5h-2.2l-1-2h-3.6l-1 2h-2.2z M${t.x + 18},${t.y - 19.5}h5" fill="${cor}" stroke="${cor}" stroke-width=".8"/>`;
      h += `<text class="tq" x="${t.x + 31}" y="${t.y - 14}">${e.t}</text>`;
    }
    if (e.c) {
      const ic = ICONE_CONSTR[e.c];
      h += `<circle cx="${t.x - 17}" cy="${t.y - 17}" r="8.5" fill="${ic.cor}" stroke="#0F1C28" stroke-width="1.5"/>`;
      h += `<text class="cs" x="${t.x - 17}" y="${t.y - 13.6}">${ic.s}</text>`;
    }
    h += '</g>';
  }
  $('#donos').innerHTML = contornos;
  $('#nos').innerHTML = h;
  // continente dominado: mostra o dono embaixo do nome do continente
  for (const c of CONTINENTES) {
    const ids = TERRITORIOS.filter(t => t.cont === c.id).map(t => S.territorios[t.id].dono);
    const dono = ids.every(x => x && x === ids[0]) ? jogador(ids[0]) : null;
    const el = document.querySelector(`#ct-${c.id} .ct-dono`);
    el.textContent = dono ? `★ ${dono.nome}` : '';
    el.setAttribute('fill', dono ? dono.cor : 'none');
  }
}

// arrastar, pinça e roda do mouse
function aplicarVB() { $('#mapa').setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); }
function escalaTela() {
  const r = $('#mapa').getBoundingClientRect();
  return Math.max(vb.w / r.width, vb.h / r.height);
}
function pontoSVG(cx, cy) {
  const svg = $('#mapa'), p = svg.createSVGPoint();
  p.x = cx; p.y = cy;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
function zoom(f, cx, cy) {
  const p = pontoSVG(cx, cy);
  const nw = Math.min(LARGURA * 1.3, Math.max(LARGURA * 0.2, vb.w * f));
  const k = nw / vb.w;
  vb.x = p.x - (p.x - vb.x) * k; vb.y = p.y - (p.y - vb.y) * k;
  vb.w = nw; vb.h *= k;
  aplicarVB();
}
(function prepararGestos() {
  const svg = $('#mapa');
  const ptrs = new Map();
  let toque = null;
  svg.addEventListener('pointerdown', e => {
    svg.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    toque = ptrs.size === 1 ? { moveu: 0 } : null;
  });
  svg.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    const antes = ptrs.get(e.pointerId), agora = { x: e.clientX, y: e.clientY };
    if (ptrs.size === 1) {
      const s = escalaTela();
      vb.x -= (agora.x - antes.x) * s; vb.y -= (agora.y - antes.y) * s;
      aplicarVB();
      if (toque) toque.moveu += Math.abs(agora.x - antes.x) + Math.abs(agora.y - antes.y);
    } else if (ptrs.size === 2) {
      const outro = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
      const d0 = Math.hypot(antes.x - outro.x, antes.y - outro.y), d1 = Math.hypot(agora.x - outro.x, agora.y - outro.y);
      if (d0 > 0 && d1 > 0) zoom(d0 / d1, (agora.x + outro.x) / 2, (agora.y + outro.y) / 2);
    }
    ptrs.set(e.pointerId, agora);
  });
  const soltar = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (e.type === 'pointerup' && toque && toque.moveu < 8 && ptrs.size === 0) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const g = el && el.closest('[data-t]');
      clicarTerritorio(g ? g.dataset.t : null);
    }
    if (!ptrs.size) toque = null;
  };
  svg.addEventListener('pointerup', soltar);
  svg.addEventListener('pointercancel', soltar);
  svg.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
  $('#zoom').addEventListener('click', e => {
    const z = e.target.dataset.z; if (!z) return;
    const r = svg.getBoundingClientRect();
    if (z === 'reset') { vb = vistaInicial(); aplicarVB(); }
    else zoom(z === 'in' ? 1 / 1.3 : 1.3, r.left + r.width / 2, r.top + r.height / 2);
  });
})();

// Ficha do território ao passar o mouse (computador)
(function prepararFicha() {
  const svg = $('#mapa'), ficha = $('#ficha');
  let atual = null;
  const esconder = () => { ficha.classList.add('escondida'); atual = null; };
  svg.addEventListener('pointerleave', esconder);
  svg.addEventListener('pointerdown', esconder);
  svg.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons || !S || !S.territorios) return esconder();
    const g = e.target.closest && e.target.closest('[data-t]');
    if (!g) return esconder();
    const id = g.dataset.t, t = TT[id], o = S.territorios[id];
    if (atual !== id) {
      atual = id;
      const dono = o.dono ? jogador(o.dono) : null;
      const cont = CONTINENTES.find(c => c.id === t.cont);
      const vizinhos = VIZ[id].map(v => S.territorios[v]);
      const inimigos = vizinhos.filter(v => v.dono !== o.dono).length;
      ficha.style.setProperty('--cor', dono ? dono.cor : '#8A8F98');
      ficha.innerHTML = `<div class="t">${esc(t.nome)}</div><div class="c">${esc(cont.nome)} · bônus +${cont.bonus}</div>` +
        `<div class="l"><span>Dono</span><b style="color:${dono ? dono.cor : 'var(--fraco)'}">${dono ? esc(dono.nome) : 'Neutro'}</b></div>` +
        `<div class="l"><span>Soldados</span><b>${o.s}</b></div>` +
        (o.t ? `<div class="l"><span>Tanques</span><b>${o.t}</b></div>` : '') +
        `<div class="l"><span>Força</span><b>${o.s + 2 * o.t} pontos</b></div>` +
        `<div class="l"><span>Construção</span><b>${o.c ? NOME_CONSTR[o.c] : '—'}</b></div>` +
        `<div class="l"><span>Vizinhos</span><b>${VIZ[id].length} (${inimigos} de outros)</b></div>`;
    }
    const area = $('#area-mapa').getBoundingClientRect();
    let x = e.clientX - area.left + 16, y = e.clientY - area.top + 16;
    if (x + 250 > area.width) x -= 270;
    if (y + 190 > area.height) y -= 200;
    ficha.style.left = x + 'px'; ficha.style.top = y + 'px';
    ficha.classList.remove('escondida');
  });
})();

// ---------- seleção ----------
function limites() {
  const o = S.territorios[sel.origem];
  if (!o) return { s: 0, t: 0 };
  return S.etapa === 'remanejar' ? { s: o.s - o.fixS, t: o.t - o.fixT } : { s: o.s, t: o.t };
}
function qtdPadrao() {
  const o = S.territorios[sel.origem], m = limites();
  let s = m.s, t = m.t;
  if (o.s - s + o.t - t < 1) { if (s > 0) s--; else t--; }
  qtd = { s: Math.max(0, s), t: Math.max(0, t) };
}
function clicarTerritorio(tid) {
  if (!S || S.fase !== 'jogo') return;
  if (!tid) { sel = { origem: null, alvo: null }; return render(); }
  if (meuTurno() && sel.origem && tid !== sel.origem && alvosValidos().has(tid)) {
    sel.alvo = tid; qtdPadrao();
  } else {
    sel = { origem: sel.origem === tid && !sel.alvo ? null : tid, alvo: null };
  }
  render();
}
function conferirSelecao() {
  const chave = `${S.vez}|${S.etapa}|${S.fase}`;
  if (chave !== ultimaChave) { sel = { origem: null, alvo: null }; cartasSel.clear(); ultimaChave = chave; }
  if (sel.alvo && !alvosValidos().has(sel.alvo)) sel.alvo = null;
  if (sel.alvo) { const m = limites(); qtd.s = Math.min(qtd.s, m.s); qtd.t = Math.min(qtd.t, m.t); }
  const me = S.eu;
  for (const i of [...cartasSel]) if (!me || i >= me.cartas.length) cartasSel.delete(i);
}

// ---------- render ----------
function render() {
  if (!S || !eu) return;
  if (S.fase === 'lobby') { mostrar('sala'); renderSala(); return; }
  mostrar('jogo');
  if (!mapaPronto) requestAnimationFrame(() => { if (!mapaPronto) { montarMapa(); render(); } });
  if (!mapaPronto) return;
  conferirSelecao();
  renderNegocio();
  renderBarra();
  renderTerritorios();
  renderPainel();
  renderModal();
  renderBatalha();
  renderRodape();
  renderRastro();
  renderFaixa();
  if (!localStorage.getItem('conquista-tutorial') && $('#tutorial').classList.contains('escondida') && !render.tutorialVisto) {
    render.tutorialVisto = true;
    mostrarTutorial(0);
  }
}

// Botão no canto de baixo à esquerda: nos ataques leva para o remanejamento; no remanejamento encerra o turno.
function renderRodape() {
  const b = $('#btn-encerrar');
  const etapa = meuTurno() && S.fase === 'jogo' ? S.etapa : null;
  b.classList.toggle('escondida', etapa !== 'atacar' && etapa !== 'remanejar');
  if (etapa === 'atacar') { b.textContent = 'Encerrar turno para mexer as peças'; b.dataset.x = 'fimAtaque'; }
  else if (etapa === 'remanejar') { b.textContent = 'Encerrar turno'; b.dataset.x = 'fimTurno'; }
}
$('#btn-encerrar').addEventListener('click', e => { const x = e.currentTarget.dataset.x; if (x) acao(x); });

// Quadrados com o número que cada dado tirou na última batalha
function desenharDados(b, nova) {
  const el = $('#dados');
  const atk = jogador(b.atacante), def = b.defensor ? jogador(b.defensor) : null;
  const lado = (rot, nome, cor, n, venceu) =>
    `<div class="lado"><div class="dado${venceu ? ' venceu' : ''}" style="--cor:${cor}">${n}</div>` +
    `<span>${rot}<span class="quem"> · ${esc(nome)}</span></span></div>`;
  el.innerHTML = lado('Ataque', atk.nome, atk.cor, b.da, b.vence === 'ataque') + '<span class="x">×</span>' +
    lado('Defesa', def ? def.nome : 'Neutro', def ? def.cor : '#8A8F98', b.dd, b.vence !== 'ataque');
  el.classList.remove('escondida');
  if (nova) { el.classList.remove('rolando'); void el.offsetWidth; el.classList.add('rolando'); }
}

function renderBarra() {
  let h = `<span class="vez">Rodada ${S.rodada}</span><span class="relogio escondida"></span>`;
  for (const j of S.jogadores) {
    const ativo = S.simultaneo ? S.simultaneo.aguardando.includes(j.id) : j.id === S.vez;
    h += `<span class="chip${ativo ? ' atual' : ''}${j.eliminado ? ' fora' : ''}" title="${esc(j.nome)}${j.robo ? ' (robô)' : ''}${j.conectado ? '' : ' (saiu: um robô joga por ele)'}">` +
      `<span class="bola" style="background:${j.cor}"></span>${j.robo ? '🤖 ' : ''}${esc(j.nome)} · ${j.nTerr}${j.conectado ? '' : ' ⚠'}</span>`;
  }
  if (S.fase === 'jogo' || S.fase === 'fim' || S.fase === 'objetivos') {
    const n = (negAberto() && neg.aba === 'conversa' ? 0 : naoLidas()) + recebidas().length;
    h += `<button class="negociar" title="Negociar">💬<span class="txt"> Negociar</span>${n ? ` <span class="badge">${n}</span>` : ''}</button>`;
  }
  $('#barra').innerHTML = h;
  atualizarRelogio();
}

// ---------- relógio do turno ----------
let ultimoSegundo = null;
function atualizarRelogio() {
  const el = document.querySelector('#barra .relogio');
  if (!el || !S) return;
  if (S.restante === null || S.restante === undefined || (S.fase !== 'jogo' && S.fase !== 'objetivos')) { el.classList.add('escondida'); return; }
  const ms = Math.max(0, S.restante - (performance.now() - S.chegou));
  const seg = Math.ceil(ms / 1000);
  el.textContent = `⏱ ${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`;
  el.classList.remove('escondida');
  const minha = S.fase === 'objetivos' ? !jogador(eu.id).escolheu : meuTurno();
  el.classList.toggle('urgente', seg <= 15 && minha);
  el.title = S.fase === 'objetivos' ? 'Tempo para escolher o objetivo' : S.simultaneo ? 'Tempo da 1ª rodada (todos jogam juntos)' : `Tempo da vez de ${jogador(S.vez).nome}`;
  if (minha && seg <= 10 && seg > 0 && seg !== ultimoSegundo) Som.tocar('tique');
  ultimoSegundo = seg;
}
setInterval(atualizarRelogio, 250);

const bloco = (titulo, corpo) => `<div class="bloco">${titulo ? `<h4>${titulo}</h4>` : ''}${corpo}</div>`;
const passo = (rot, k, v, max) =>
  `<div class="passo"><span class="rot">${rot} (máx. ${max})</span><button data-x="menos" data-k="${k}">−</button>` +
  `<span class="n">${v}</span><button data-x="mais" data-k="${k}">+</button><button data-x="tudo" data-k="${k}">Máx</button></div>`;
function chance(pA, pD) {
  let v = 0;
  for (const a of DADO) for (const d of DADO) if (a * pA > d * pD) v++;
  return Math.round(v / 36 * 100);
}

function painelVez() {
  const me = jogador(eu.id);
  const o = sel.origem ? S.territorios[sel.origem] : null;
  const minha = o && o.dono === eu.id;
  let h = '';
  if (S.etapa === 'posicionar') {
    const total = pendTotal();
    const conts = Object.entries(S.pend.cont).map(([c, n]) => `${n} só ${nomeContCom(c)}`);
    h += `<div class="titulo-etapa">${S.simultaneo ? `Rodada ${S.rodada}: todos posicionam ao mesmo tempo` : 'Sua vez: posicionar e construir'}</div>`;
    if (S.simultaneo) h += (S.rodada === 1 ? '<p class="sub">Na 1ª rodada ninguém ataca. ' : '<p class="sub">') + 'Os outros não veem suas peças até todos clicarem em Pronto; depois cada um ataca na sua vez.</p>';
    h += `<p>Soldados para posicionar: <b>${total}</b>${conts.length ? ` <span class="sub">(${conts.join(', ')})</span>` : ''}</p>`;
    h += `<p class="sub">Dinheiro: <b style="color:var(--texto)">${reais(me.dinheiro)}</b></p>`;
    if (S.eu.cartas.length >= 5) h += `<p class="erro">Você tem ${S.eu.cartas.length} cartas: troque antes de posicionar.</p>`;
    if (minha) {
      const t = TT[sel.origem];
      const max = S.pend.livre + (S.pend.cont[t.cont] || 0);
      h += `<h3>${esc(t.nome)}</h3><div class="sub">${o.s} soldados · ${o.t} tanques${o.c ? ' · ' + NOME_CONSTR[o.c] : ''}</div>`;
      if (max > 0) h += `<div class="botoes"><button data-x="pos" data-q="1">+1</button><button data-x="pos" data-q="5"${max < 5 ? ' disabled' : ''}>+5</button><button data-x="pos" data-q="${max}">Todos (${max})</button></div>`;
      if (!o.c) {
        h += '<div class="botoes">' + ['quartel', 'banco', 'fabrica'].map(tp =>
          `<button data-x="constr" data-tipo="${tp}"${me.dinheiro < PRECO[tp] ? ' disabled' : ''}>${NOME_CONSTR[tp]}<br><small>${reais(PRECO[tp])}</small></button>`).join('') + '</div>';
      } else if (o.c === 'fabrica') {
        const resta = 2 - o.tanqRod;
        h += resta > 0
          ? `<div class="botoes">${[1, 2].filter(q => q <= resta).map(q => `<button data-x="tanque" data-q="${q}"${me.dinheiro < q * PRECO.tanque ? ' disabled' : ''}>Comprar ${q} tanque${q > 1 ? 's' : ''}<br><small>${reais(q * PRECO.tanque)}</small></button>`).join('')}</div>`
          : '<p class="sub">Esta Fábrica já fez 2 tanques nesta rodada.</p>';
      }
    } else {
      h += '<p class="sub">Toque num território seu para posicionar soldados ou construir.</p>';
    }
    h += `<div class="botoes"><button class="primario" data-x="fimPos"${total > 0 || S.eu.cartas.length >= 5 ? ' disabled' : ''}>${S.simultaneo ? 'Pronto!' : 'Ir para os ataques'}</button></div>`;
  } else if (S.etapa === 'atacar' || S.etapa === 'remanejar') {
    const atacando = S.etapa === 'atacar';
    h += `<div class="titulo-etapa">Sua vez: ${atacando ? 'atacar' : 'remanejar tropas'}</div>`;
    if (!minha) {
      h += `<p class="sub">${atacando ? 'Toque num território seu com 2 ou mais unidades.' : 'Toque no território de onde as tropas vão sair.'}</p>`;
    } else if (!sel.alvo) {
      h += `<p><b>${esc(TT[sel.origem].nome)}</b>: ${o.s} soldados, ${o.t} tanques.</p>`;
      h += `<p class="sub">${atacando ? 'Agora toque num vizinho inimigo (contorno amarelo).' : 'Agora toque num vizinho seu (contorno amarelo).'}</p>`;
    } else {
      const d = S.territorios[sel.alvo], m = limites();
      h += `<p><b>${esc(TT[sel.origem].nome)}</b> → <b>${esc(TT[sel.alvo].nome)}</b></p>`;
      if (atacando) {
        const dono = d.dono ? jogador(d.dono).nome : 'Neutro';
        h += `<p class="sub">Defesa (${esc(dono)}): ${d.s} soldados, ${d.t} tanques = ${d.s + 2 * d.t} pontos</p>`;
      }
      h += passo('Soldados', 's', qtd.s, m.s) + passo('Tanques', 't', qtd.t, m.t);
      const fica = o.s - qtd.s + o.t - qtd.t;
      if (fica < 1) h += '<p class="erro">Pelo menos 1 unidade precisa ficar.</p>';
      const vazio = qtd.s + qtd.t === 0;
      if (atacando) {
        const pA = qtd.s + 2 * qtd.t, pD = d.s + 2 * d.t;
        h += `<p>Seus pontos: <b>${pA}</b> contra <b>${pD}</b> · chance de vencer <span class="chance">${vazio ? 0 : chance(pA, pD)}%</span></p>`;
        h += `<div class="botoes"><button class="perigo" data-x="atacar"${fica < 1 || vazio ? ' disabled' : ''}>Atacar!</button></div>`;
      } else {
        h += `<div class="botoes"><button class="primario" data-x="mover"${fica < 1 || vazio ? ' disabled' : ''}>Mover</button></div>`;
        h += '<p class="sub">Cada tropa se move uma vez por turno: as que já se moveram ficam paradas.</p>';
      }
    }
    h += '<div class="botoes">' + (atacando
      ? '<button class="primario" data-x="fimAtaque">Terminar ataques e mover tropas</button><button data-x="fimTurno">Encerrar sem mover</button>'
      : '<button class="primario" data-x="fimTurno">Encerrar turno</button>') + '</div>';
  }
  return bloco('', h);
}

function nomeContCom(c) {
  const nome = CONTINENTES.find(x => x.id === c).nome;
  return (/^(Ásia|Europa|África|Oceania|América)/.test(nome) ? 'na ' : 'no ') + nome;
}

function renderPainel() {
  const me = jogador(eu.id);
  let h = '';
  if (S.fase === 'objetivos') {
    h += bloco('', `<div class="titulo-etapa">Escolha dos objetivos</div><p class="sub">Aguardando: ${S.jogadores.filter(j => !j.escolheu).map(j => esc(j.nome)).join(', ') || 'ninguém'}</p>`);
  } else if (S.fase === 'jogo') {
    if (meuTurno()) h += painelVez();
    else if (S.simultaneo) {
      const falta = S.simultaneo.aguardando.map(id => `<span style="color:${jogador(id).cor}">${esc(jogador(id).nome)}</span>`).join(', ');
      h += bloco('', `<div class="titulo-etapa">Pronto! Esperando os outros</div><p>Faltam: ${falta}</p>` +
        '<p class="sub">Quando todos terminarem, as peças de todo mundo aparecem juntas e cada um ataca na sua vez.</p>');
    } else {
      const v = jogador(S.vez);
      h += bloco('', `<div class="titulo-etapa">Vez de <span style="color:${v.cor}">${esc(v.nome)}</span></div>` +
        `<p class="sub">${ETAPA[S.etapa] || ''}${v.conectado ? '' : ' · desconectado: a vez passa sozinha em até 1 minuto'}</p>`);
    }
  }
  if (sel.origem && !(meuTurno() && S.territorios[sel.origem].dono === eu.id)) {
    const e = S.territorios[sel.origem], t = TT[sel.origem], d = e.dono ? jogador(e.dono) : null;
    h += bloco('Território', `<b>${esc(t.nome)}</b> · ${esc(CONTINENTES.find(c => c.id === t.cont).nome)}<br>` +
      `<span class="sub">Dono: ${d ? esc(d.nome) : 'Neutro'} · ${e.s} soldados · ${e.t} tanques${e.c ? ' · ' + NOME_CONSTR[e.c] : ''}</span>`);
  }
  if (me) {
    let corpo = `<div>${reais(me.dinheiro)} · ${me.nTerr} territórios</div><div class="obj">Objetivo: ${esc(me.objetivo || 'ainda não escolhido')}</div>`;
    if (S.eu.cartas.length) {
      const podeTrocar = meuTurno() && S.etapa === 'posicionar';
      corpo += `<h3>Cartas (${S.eu.cartas.length})</h3><div class="cartas">` + S.eu.cartas.map((c, i) =>
        `<div class="carta${cartasSel.has(i) ? ' sel' : ''}" data-x="carta" data-i="${i}"><span class="s">${SIMB[c.simb]}</span>${c.terr ? esc(TT[c.terr].curto) : 'Coringa'}</div>`).join('') + '</div>';
      corpo += podeTrocar
        ? `<div class="botoes"><button data-x="trocar"${cartasSel.size !== 3 ? ' disabled' : ''}>Trocar 3 cartas (+${S.proximaTroca} soldados)</button></div><p class="sub">3 símbolos iguais ou 3 diferentes. ✦ vale qualquer um.</p>`
        : `<p class="sub">A próxima troca vale ${S.proximaTroca} soldados.</p>`;
    }
    h += bloco('Você', corpo);
  }
  h += bloco('Jogadores', S.jogadores.map(j =>
    `<div class="jog"><span class="bola" style="background:${j.cor}"></span><span class="nome">${esc(j.nome)}${j.id === eu.id ? ' (você)' : ''}</span>` +
    `<span class="info">${j.eliminado ? 'eliminado' : `${j.nTerr} terr. · ${reais(j.dinheiro)} · ${j.nCartas} cartas`}${j.conectado ? '' : ' · caiu'}</span></div>`).join(''));
  h += bloco('Continentes', CONTINENTES.map(c => {
    const ids = TERRITORIOS.filter(t => t.cont === c.id).map(t => S.territorios[t.id].dono);
    const dono = ids.every(x => x && x === ids[0]) ? jogador(ids[0]) : null;
    return `<div class="jog"><span class="bola" style="background:${c.cor}"></span><span class="nome">${c.nome} (+${c.bonus})</span><span class="info">${dono ? esc(dono.nome) : ''}</span></div>`;
  }).join(''));
  h += bloco('Histórico', `<div class="log">${S.log.slice().reverse().map(l => `<div>${esc(l)}</div>`).join('')}</div>`);
  $('#painel').innerHTML = h;
}

$('#painel').addEventListener('click', e => {
  const b = e.target.closest('[data-x]');
  if (!b || b.disabled) return;
  const x = b.dataset.x;
  if (x === 'pos') acao('posicionar', { terr: sel.origem, qtd: Number(b.dataset.q) });
  else if (x === 'constr') acao('construir', { terr: sel.origem, tipo: b.dataset.tipo });
  else if (x === 'tanque') acao('tanque', { terr: sel.origem, qtd: Number(b.dataset.q) });
  else if (x === 'fimPos') acao('fimPosicionar');
  else if (x === 'fimAtaque') acao('fimAtaque');
  else if (x === 'fimTurno') acao('fimTurno');
  else if (x === 'atacar') acao('atacar', { de: sel.origem, para: sel.alvo, s: qtd.s, tq: qtd.t });
  else if (x === 'mover') { acao('mover', { de: sel.origem, para: sel.alvo, s: qtd.s, tq: qtd.t }); sel.alvo = null; }
  else if (x === 'trocar') { acao('trocar', { cartas: [...cartasSel] }); cartasSel.clear(); }
  else if (x === 'carta') {
    const i = Number(b.dataset.i);
    if (cartasSel.has(i)) cartasSel.delete(i); else if (cartasSel.size < 3) cartasSel.add(i);
    renderPainel();
  } else if (x === 'mais' || x === 'menos' || x === 'tudo') {
    const k = b.dataset.k, m = limites()[k];
    qtd[k] = x === 'tudo' ? m : Math.max(0, Math.min(m, qtd[k] + (x === 'mais' ? 1 : -1)));
    renderPainel();
  }
});

function renderModal() {
  const modal = $('#modal'), caixa = $('#modal-caixa');
  if (S.fase === 'objetivos' && S.eu && S.eu.opcoes) {
    caixa.innerHTML = '<h3>Escolha o seu objetivo secreto</h3><p class="sub">Só você vai saber qual é. Quem cumprir o objetivo primeiro vence.</p>' +
      S.eu.opcoes.map((o, i) => `<button class="opcao" data-obj="${i}">${esc(o)}</button>`).join('');
    modal.classList.remove('escondida');
  } else if (S.fase === 'fim') {
    const v = jogador(S.vencedor.id);
    caixa.innerHTML = `<h3 style="font-size:22px"><span style="color:${v.cor}">${esc(v.nome)}</span> venceu!</h3><p class="sub">${esc(S.vencedor.motivo)}.</p><h3>Objetivos</h3>` +
      S.jogadores.map(j => `<div class="jog"><span class="bola" style="background:${j.cor}"></span><span class="nome"><b>${esc(j.nome)}</b>: ${esc(j.objetivo || '—')}</span></div>`).join('') +
      telaEstatisticas() +
      '<div class="botoes"><button data-fechar="1">Ver o mapa</button><button class="primario" data-novo="1">Nova partida</button></div>';
    if (!modal.dataset.fechado) modal.classList.remove('escondida');
  } else {
    modal.classList.add('escondida');
  }
}
// Números da partida, mostrados no fim
function telaEstatisticas() {
  if (!S.stats) return '';
  const mil = n => n >= 1000 ? 'R$ ' + Math.round(n / 1000) + ' mil' : n ? reais(n) : '—';
  const linhas = S.jogadores.map(j => {
    const s = S.stats[j.id] || {};
    return `<tr><td><span class="bola" style="background:${j.cor}"></span>${esc(j.nome)}</td><td>${j.nTerr}</td><td>${s.conquistas || 0}</td>` +
      `<td>${s.vitorias || 0}/${s.ataques || 0}</td><td>${s.perdidos || 0}</td><td>${s.baixas || 0}</td><td>${mil(s.gasto || 0)}</td><td>${s.acordos || 0}</td></tr>`;
  }).join('');
  const d = S.destaques || {}, nome = id => id ? esc(jogador(id).nome) : 'Neutro';
  const destaques = [];
  if (d.maiorBatalha) {
    const b = d.maiorBatalha;
    destaques.push(`<b>Maior batalha:</b> ${nome(b.atacante)} × ${nome(b.defensor)} em ${esc(TT[b.para].nome)}, ${b.pontos} pontos de tropa (rodada ${b.rodada}, ${b.venceu ? 'o ataque venceu' : 'a defesa segurou'})`);
  }
  if (d.maiorAcordo) destaques.push(`<b>Maior acordo:</b> ${nome(d.maiorAcordo.a)} e ${nome(d.maiorAcordo.b)}, valendo ${mil(d.maiorAcordo.valor)} (rodada ${d.maiorAcordo.rodada})`);
  destaques.push(`<b>Duração:</b> ${S.rodada} rodadas${S.duracao ? `, ${S.duracao} minutos` : ''}`);
  return `<h3>Números da partida</h3><div class="tabela-rolagem"><table class="stats"><thead><tr><th>Jogador</th><th title="Territórios no fim">Terr.</th><th>Conquistas</th>` +
    `<th title="Ataques vencidos / feitos">Ataques</th><th title="Territórios perdidos">Perdeu</th><th title="Pontos de tropa perdidos">Baixas</th><th title="Gasto em construções e tanques">Gasto</th><th>Acordos</th></tr></thead>` +
    `<tbody>${linhas}</tbody></table></div><ul class="destaques">${destaques.map(x => `<li>${x}</li>`).join('')}</ul>`;
}

$('#modal').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.obj !== undefined) acao('objetivo', { i: Number(b.dataset.obj) });
  if (b.dataset.fechar) { $('#modal').dataset.fechado = '1'; $('#modal').classList.add('escondida'); }
  if (b.dataset.novo) { delete $('#modal').dataset.fechado; sairDaSala(); }
});

let toastTimer;
function renderBatalha() {
  const b = S.batalha;
  if (!b) { $('#dados').classList.add('escondida'); return; }
  desenharDados(b, b.seq > batalhaVista);
  if (b.seq <= batalhaVista) return;
  batalhaVista = b.seq;
  const atk = jogador(b.atacante), def = b.defensor ? jogador(b.defensor) : null;
  const perdas = p => [p.s ? `${p.s} sold.` : '', p.t ? `${p.t} tanq.` : ''].filter(Boolean).join(' e ') || 'nada';
  const t = $('#toast');
  t.innerHTML = `<div>${esc(atk.nome)} ataca ${esc(TT[b.para].nome)} (${def ? esc(def.nome) : 'Neutro'})</div>` +
    `<div class="grande">${b.pA} × ${b.da} = ${b.fA} &nbsp;contra&nbsp; ${b.pD} × ${b.dd} = ${b.fD}</div>` +
    `<div class="grande ${b.vence === 'ataque' ? 'ganhou' : 'perdeu'}">${b.vence === 'ataque' ? 'Território conquistado!' : 'A defesa segurou!'}</div>` +
    `<div class="sub" style="margin:0">Ataque perdeu ${perdas(b.perdaA)} · defesa perdeu ${perdas(b.perdaD)}</div>`;
  t.classList.remove('escondida');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('escondida'), 4000);
}

// ---------- negociar: conversa, dinheiro, trocas ----------
const neg = { aba: 'conversa', lido: 0, avisado: null, dou: new Set(), peco: new Set(), chaveChat: '', chaveTroca: '', esperando: 0 };
const outros = () => S.jogadores.filter(j => j.id !== eu.id && !j.eliminado);
const negAberto = () => !$('#negocio').classList.contains('escondida');
const recebidas = () => (S.propostas || []).filter(p => p.para === eu.id);
const naoLidas = () => (S.chat || []).filter(c => c.seq > neg.lido && c.de !== eu.id).length;
function descLado(l) {
  const p = [];
  if (l.din) p.push(reais(l.din));
  if (l.terrs.length) p.push(l.terrs.map(t => TT[t].nome).join(', '));
  return p.join(' + ') || 'nada';
}
function encherSelect(sel, lista, comTodos) {
  const v = sel.value;
  sel.innerHTML = (comTodos ? '<option value="">Todos</option>' : '') + lista.map(j => `<option value="${j.id}">${esc(j.nome)}</option>`).join('');
  if ([...sel.options].some(o => o.value === v)) sel.value = v;
}
function abaNegocio(a) {
  neg.aba = a;
  document.querySelectorAll('.neg-abas button').forEach(b => b.classList.toggle('ativa', b.dataset.aba === a));
  document.querySelectorAll('.neg-aba').forEach(s => s.classList.toggle('escondida', s.id !== 'aba-' + a));
  renderNegocio();
}
function listaTerr(dono, conjunto, lado) {
  const meus = TERRITORIOS.filter(t => S.territorios[t.id].dono === dono);
  for (const id of [...conjunto]) if (!meus.some(t => t.id === id)) conjunto.delete(id);
  if (!meus.length) return '<span class="sub" style="margin:0">Nenhum território</span>';
  return meus.map(t => {
    const o = S.territorios[t.id];
    return `<label><input type="checkbox" data-lado="${lado}" value="${t.id}"${conjunto.has(t.id) ? ' checked' : ''}>${esc(t.nome)}` +
      `<span class="n">${o.s}${o.t ? ' +' + o.t + 'tq' : ''}${o.c ? ' · ' + ICONE_CONSTR[o.c].s : ''}</span></label>`;
  }).join('');
}

function renderNegocio() {
  if (!S || !eu || !S.chat || S.fase === 'lobby') return;
  const aberto = negAberto();
  const ultimo = S.chat.length ? S.chat[S.chat.length - 1].seq : 0;
  const chaveLido = 'lido-' + eu.sala;
  if (neg.avisado === null) { neg.avisado = ultimo; neg.lido = Number(sessionStorage.getItem(chaveLido)) || 0; }
  if (aberto && neg.aba === 'conversa' && ultimo > neg.lido) { neg.lido = ultimo; sessionStorage.setItem(chaveLido, ultimo); }
  // avisa de mensagens novas quando a conversa não está aberta (dinheiro e propostas sempre)
  const novas = S.chat.filter(c => c.seq > neg.avisado && c.de !== eu.id && (c.sis || !(aberto && neg.aba === 'conversa')));
  if (novas.length) { const c = novas[novas.length - 1]; aviso(`${jogador(c.de).nome}: ${c.texto}`, true); }
  neg.avisado = Math.max(neg.avisado, ultimo);
  $('#b-conversa').textContent = naoLidas() || '';
  $('#b-propostas').textContent = recebidas().length || '';

  const lista = outros();
  encherSelect($('#chat-para'), lista, true);
  encherSelect($('#din-para'), lista);
  encherSelect($('#tr-para'), lista);
  const me = jogador(eu.id);
  $('#din-saldo').textContent = `Você tem ${reais(me.dinheiro)}.`;
  const emJogo = S.fase === 'jogo';
  $('#din-enviar').disabled = !emJogo || !lista.length;
  $('#tr-propor').disabled = !emJogo || !lista.length;

  // conversa: só redesenha quando chega mensagem nova (para não perder a rolagem)
  const chave = ultimo + '|' + S.chat.length;
  if (chave !== neg.chaveChat) {
    neg.chaveChat = chave;
    const el = $('#chat-lista'), noFim = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    el.innerHTML = S.chat.length ? S.chat.map(c => {
      const j = jogador(c.de), nome = `<span class="quem" style="color:${j.cor}">${esc(j.nome)}</span>`;
      if (c.sis) {
        const outro = c.vis && jogador(c.vis.find(x => x !== c.de));
        return `<div class="msg sis">${nome} ${esc(c.texto)}${outro ? ` <span class="so">(com ${esc(outro.nome)})</span>` : ''}</div>`;
      }
      const para = c.vis && jogador(c.vis.find(x => x !== c.de));
      return `<div class="msg${c.de === eu.id ? ' minha' : ''}${c.vis ? ' priv' : ''}">${nome}${para ? ` <span class="so">só para ${esc(para.nome)}</span>` : ''}<div>${esc(c.texto)}</div></div>`;
    }).join('') : '<div class="chat-vazio">Ninguém falou nada ainda. Combine acordos por aqui.</div>';
    if (noFim || c_eu_mandou()) el.scrollTop = el.scrollHeight;
  }

  // troca: listas de territórios dos dois lados
  const para = $('#tr-para').value;
  const chaveT = para + '|' + TERRITORIOS.map(t => S.territorios[t.id].dono + S.territorios[t.id].s + S.territorios[t.id].t + (S.territorios[t.id].c || '')).join('');
  if (chaveT !== neg.chaveTroca) {
    neg.chaveTroca = chaveT;
    $('#tr-dou').innerHTML = listaTerr(eu.id, neg.dou, 'dou');
    $('#tr-peco').innerHTML = para ? listaTerr(para, neg.peco, 'peco') : '';
  }
  // proposta enviada com sucesso: limpa o formulário e mostra a lista
  if (neg.esperando && (S.propostas || []).some(p => p.de === eu.id && p.id >= neg.esperando)) {
    neg.esperando = 0; neg.dou.clear(); neg.peco.clear(); neg.chaveTroca = '';
    $('#tr-dou-din').value = 0; $('#tr-peco-din').value = 0; $('#tr-nota').value = '';
    abaNegocio('propostas');
    return;
  }

  // propostas
  const props = S.propostas || [];
  $('#prop-lista').innerHTML = props.length ? props.map(p => {
    const de = jogador(p.de), pa = jogador(p.para), minha = p.de === eu.id;
    return `<div class="prop"><b style="color:${de.cor}">${esc(de.nome)}</b> → <b style="color:${pa.cor}">${esc(pa.nome)}</b>` +
      `<div class="lado">${esc(de.nome)} dá: <b>${esc(descLado(p.dou))}</b></div>` +
      `<div class="lado">${esc(de.nome)} pede: <b>${esc(descLado(p.peco))}</b></div>` +
      (p.nota ? `<div class="nota">"${esc(p.nota)}"</div>` : '') +
      `<div class="botoes">${minha
        ? `<button data-prop="${p.id}" data-r="cancelar">Cancelar</button>`
        : `<button class="primario" data-prop="${p.id}" data-r="aceitar">Aceitar</button><button data-prop="${p.id}" data-r="recusar">Recusar</button>`}</div></div>`;
  }).join('') : '<p class="sub">Nenhuma proposta aberta. Faça uma na aba "Propor troca".</p>';
}
let ultimoEnvioChat = 0;
const c_eu_mandou = () => Date.now() - ultimoEnvioChat < 3000;

(function prepararNegocio() {
  $('#barra').addEventListener('click', e => { if (e.target.closest('.negociar')) { negAberto() ? $('#negocio').classList.add('escondida') : $('#negocio').classList.remove('escondida'); renderNegocio(); renderBarra(); } });
  $('#neg-fechar').onclick = () => { $('#negocio').classList.add('escondida'); renderBarra(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && negAberto()) { $('#negocio').classList.add('escondida'); renderBarra(); } });
  document.querySelector('.neg-abas').addEventListener('click', e => { const b = e.target.closest('[data-aba]'); if (b) { abaNegocio(b.dataset.aba); renderBarra(); } });
  const mandarMsg = () => {
    const t = $('#chat-texto').value.trim();
    if (!t) return;
    acao('msg', { para: $('#chat-para').value || null, texto: t });
    $('#chat-texto').value = ''; ultimoEnvioChat = Date.now();
  };
  $('#chat-enviar').onclick = mandarMsg;
  $('#chat-texto').addEventListener('keydown', e => { if (e.key === 'Enter') mandarMsg(); });
  $('#aba-dinheiro').addEventListener('click', e => {
    const b = e.target.closest('[data-mais]');
    if (b) $('#din-valor').value = (Number($('#din-valor').value) || 0) + Number(b.dataset.mais);
  });
  $('#din-enviar').onclick = () => {
    acao('enviar', { para: $('#din-para').value, valor: Number($('#din-valor').value), nota: $('#din-nota').value });
    $('#din-nota').value = '';
  };
  $('#tr-para').onchange = () => { neg.peco.clear(); renderNegocio(); };
  $('#aba-troca').addEventListener('change', e => {
    const c = e.target.closest('[data-lado]');
    if (c) (c.dataset.lado === 'dou' ? neg.dou : neg.peco)[c.checked ? 'add' : 'delete'](c.value);
  });
  $('#tr-propor').onclick = () => {
    // os ids das propostas só crescem; a próxima que for minha é a que acabei de mandar
    neg.esperando = Math.max(0, ...(S.propostas || []).map(p => p.id)) + 1;
    acao('propor', {
      para: $('#tr-para').value,
      dou: { din: Number($('#tr-dou-din').value) || 0, terrs: [...neg.dou] },
      peco: { din: Number($('#tr-peco-din').value) || 0, terrs: [...neg.peco] },
      nota: $('#tr-nota').value,
    });
  };
  $('#prop-lista').addEventListener('click', e => {
    const b = e.target.closest('[data-prop]');
    if (!b) return;
    const id = Number(b.dataset.prop);
    if (b.dataset.r === 'cancelar') acao('cancelarProposta', { id });
    else acao('responder', { id, aceita: b.dataset.r === 'aceitar' });
  });
})();

// ---------- sons (sintetizados, sem arquivos) ----------
const Som = {
  ctx: null,
  ligado: localStorage.getItem('conquista-som') !== '0',
  iniciar() {
    if (this.ctx) return;
    const C = window.AudioContext || window.webkitAudioContext;
    if (C) this.ctx = new C();
  },
  nota(freq, ini, dur, tipo = 'sine', vol = 0.18) {
    const c = this.ctx, t = c.currentTime + ini;
    const o = c.createOscillator(), g = c.createGain();
    o.type = tipo; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + dur + 0.02);
  },
  ruido(ini, dur, vol = 0.25) {
    const c = this.ctx, t = c.currentTime + ini;
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = buf; f.type = 'bandpass'; f.frequency.value = 1800 + Math.random() * 1500; g.gain.value = vol;
    s.connect(f).connect(g).connect(c.destination);
    s.start(t);
  },
  tocar(tipo) {
    if (!this.ligado || !this.ctx) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const n = (...a) => this.nota(...a);
    switch (tipo) {
      case 'dado': for (let i = 0; i < 6; i++) this.ruido(i * 0.055 + Math.random() * 0.02, 0.05); break;
      case 'vitoria': n(523, 0, 0.18, 'triangle'); n(659, 0.1, 0.18, 'triangle'); n(784, 0.2, 0.35, 'triangle'); break;
      case 'derrota': n(392, 0, 0.2, 'sawtooth', 0.08); n(311, 0.15, 0.35, 'sawtooth', 0.08); break;
      case 'moeda': n(988, 0, 0.09, 'square', 0.07); n(1319, 0.08, 0.3, 'square', 0.07); break;
      case 'vez': n(660, 0, 0.25); n(880, 0.14, 0.45); break;
      case 'msg': n(880, 0, 0.12, 'sine', 0.1); break;
      case 'tique': n(1500, 0, 0.04, 'square', 0.04); break;
      case 'fim': [523, 659, 784, 1047].forEach((f, i) => n(f, i * 0.12, 0.4, 'triangle')); break;
    }
  },
};
// o navegador só libera o som depois de um toque ou clique
document.addEventListener('pointerdown', () => Som.iniciar(), { once: false, passive: true });
function atualizarBotaoSom() { $('#btn-som').textContent = Som.ligado ? '🔊' : '🔇'; }
$('#btn-som').onclick = () => {
  Som.ligado = !Som.ligado;
  localStorage.setItem('conquista-som', Som.ligado ? '1' : '0');
  atualizarBotaoSom();
  Som.iniciar(); Som.tocar('msg');
};
atualizarBotaoSom();

// Toca os sons do que mudou entre dois estados
function sonsDoEstado(antes, agora) {
  if (!antes || !eu || antes.fase === 'lobby') return;
  const b = agora.batalha;
  if (b && (!antes.batalha || b.seq > antes.batalha.seq)) {
    Som.tocar('dado');
    const ganhei = (b.atacante === eu.id && b.vence === 'ataque') || (b.defensor === eu.id && b.vence !== 'ataque');
    const perdi = (b.atacante === eu.id || b.defensor === eu.id) && !ganhei;
    if (ganhei) setTimeout(() => Som.tocar('vitoria'), 380);
    if (perdi) setTimeout(() => Som.tocar('derrota'), 380);
  }
  if (agora.fase === 'jogo' && agora.vez === eu.id && antes.vez !== eu.id) Som.tocar('vez');
  if (agora.fase === 'fim' && antes.fase !== 'fim') Som.tocar(agora.vencedor.id === eu.id ? 'fim' : 'derrota');
  const ultimo = antes.chat && antes.chat.length ? antes.chat[antes.chat.length - 1].seq : 0;
  const novas = (agora.chat || []).filter(c => c.seq > ultimo && c.de !== eu.id);
  if (novas.some(c => c.sis && /^Enviou/.test(c.texto))) Som.tocar('moeda');
  else if (novas.length) Som.tocar('msg');
}

// Seta curva de um território a outro (ataque). ok=false: tracejada com ✕ na ponta.
function setaSVG(de, para, cor, ok, extra = '') {
  const A = TT[de], B = TT[para];
  const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, dx = B.x - A.x, dy = B.y - A.y;
  const cx = mx - dy * 0.18, cy = my + dx * 0.18;
  // a ponta para antes do marcador do alvo
  const ux = (B.x - cx), uy = (B.y - cy), ul = Math.hypot(ux, uy) || 1;
  const ex = B.x - ux / ul * 17, ey = B.y - uy / ul * 17;
  const ang = Math.atan2(uy, ux), s = 9;
  const p1 = `${(ex - Math.cos(ang - 0.45) * s).toFixed(1)},${(ey - Math.sin(ang - 0.45) * s).toFixed(1)}`;
  const p2 = `${(ex - Math.cos(ang + 0.45) * s).toFixed(1)},${(ey - Math.sin(ang + 0.45) * s).toFixed(1)}`;
  return `<g class="seta${ok ? '' : ' falhou'}${extra ? ' ' + extra : ''}"><path d="M${A.x},${A.y}Q${cx.toFixed(1)},${cy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}" stroke="${cor}"/>` +
    `<polygon points="${ex.toFixed(1)},${ey.toFixed(1)} ${p1} ${p2}" fill="${cor}"/>` +
    (ok ? '' : `<text x="${ex.toFixed(1)}" y="${(ey - 10).toFixed(1)}" class="xis">✕</text>`) + '</g>';
}

// ---------- o que mudou no mapa, ao vivo ----------
// Compara o estado novo com o anterior e mostra por alguns segundos: números que sobem
// (+3, −2, +1 tanque, +Banco), um anel na cor do novo dono quando um território muda de mão
// e a seta do ataque que acabou de acontecer. Quando as peças são reveladas, fica mais tempo.
const CURTO_CONSTR = { quartel: 'Quartel', banco: 'Banco', fabrica: 'Fábrica' };
function efeitosDoEstado(antes, agora) {
  const g = document.getElementById('efeitos');
  if (!g || !antes || !eu || !antes.territorios || !agora.territorios || agora.fase === 'lobby') return;
  if (antes.fase !== 'jogo' && agora.fase !== 'jogo') return;
  const revelou = !!antes.simultaneo && !agora.simultaneo;
  const dur = revelou ? 7000 : 3200;
  const corDe = id => { const j = id && agora.jogadores.find(x => x.id === id); return j ? j.cor : '#8A8F98'; };
  let h = '';
  const resumo = {}; // na revelação: o que cada um colocou
  const b = agora.batalha;
  if (b && b.de && (!antes.batalha || b.seq > antes.batalha.seq)) h += setaSVG(b.de, b.para, corDe(b.atacante), b.vence === 'ataque', 'viva');
  for (const t of TERRITORIOS) {
    const a = antes.territorios[t.id], n = agora.territorios[t.id];
    if (!a || !n) continue;
    const linhas = [];
    if (n.dono !== a.dono) {
      h += `<circle class="onda" cx="${t.x}" cy="${t.y}" r="16" stroke="${corDe(n.dono)}" style="animation-duration:${dur}ms"/>`;
      linhas.push(['nova', n.dono === eu.id ? 'Conquistado!' : 'Conquistado']);
    } else {
      const ds = n.s - a.s, dt = n.t - a.t;
      const pts = ds + 2 * dt;
      const txt = [ds ? (ds > 0 ? '+' : '−') + Math.abs(ds) : '', dt ? (dt > 0 ? '+' : '−') + Math.abs(dt) + ' tq' : ''].filter(Boolean).join(' ');
      if (txt) linhas.push([pts >= 0 ? 'mais' : 'menos', txt]);
      if (revelou && n.dono && n.dono !== eu.id && (ds > 0 || dt > 0)) {
        const r = resumo[n.dono] || (resumo[n.dono] = { s: 0, t: 0, c: [] });
        r.s += Math.max(0, ds); r.t += Math.max(0, dt);
      }
    }
    if (n.c && n.c !== a.c && n.dono === a.dono) {
      linhas.push(['nova', '+' + CURTO_CONSTR[n.c]]);
      if (revelou && n.dono !== eu.id) (resumo[n.dono] || (resumo[n.dono] = { s: 0, t: 0, c: [] })).c.push(CURTO_CONSTR[n.c]);
    }
    linhas.forEach(([cls, txt], i) => {
      h += `<text class="sobe ${cls}" x="${t.x}" y="${t.y - 22 - i * 15}" style="animation-duration:${dur}ms">${esc(txt)}</text>`;
    });
  }
  if (h) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    el.innerHTML = h;
    g.appendChild(el);
    setTimeout(() => el.remove(), dur + 100);
  }
  if (revelou) {
    const linhas = Object.entries(resumo).map(([id, r]) => {
      const j = agora.jogadores.find(x => x.id === id);
      const partes = [r.s ? `+${r.s} soldados` : '', r.t ? `+${r.t} tanques` : '', ...r.c].filter(Boolean).join(', ');
      return `<div><span class="bola" style="background:${j.cor}"></span>${esc(j.nome)}: ${esc(partes)}</div>`;
    });
    const t = $('#toast');
    t.innerHTML = `<div class="grande">Peças reveladas!</div>${linhas.join('')}<div class="sub" style="margin:4px 0 0">Os números verdes no mapa mostram onde cada um colocou.</div>`;
    t.classList.remove('escondida');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('escondida'), 6500);
  }
}

// Faixa no canto do mapa: quem está jogando agora e o que está fazendo
function renderFaixa() {
  const el = $('#faixa');
  if (!el) return;
  let h = '';
  if (S.fase === 'jogo' && S.simultaneo) {
    const n = S.simultaneo.aguardando.length;
    h = `<b>Preparação</b> · todos posicionam juntos${n ? ` · falta${n > 1 ? 'm' : ''} ${n}` : ''}`;
  } else if (S.fase === 'jogo' && S.vez) {
    const v = jogador(S.vez), eu_ = S.vez === eu.id;
    h = `<span class="bola" style="background:${v.cor}"></span><b>${eu_ ? 'Sua vez' : 'Vez de ' + esc(v.nome)}</b> · ${S.etapa === 'remanejar' ? 'movendo tropas' : 'atacando'}`;
  }
  el.innerHTML = h;
  el.classList.toggle('escondida', !h);
}

// ---------- últimas jogadas no mapa ----------
// Mostra as setas dos ataques (e trocas) feitos desde que a sua última vez terminou.
const rastro = { ver: false, chave: () => 'conquista-marco-' + (eu && eu.sala), vezAnterior: null };
function marcoRastro() {
  const v = sessionStorage.getItem(rastro.chave());
  if (v !== null) return Number(v) || 0;
  // aba nova no meio da partida: considera só a rodada atual como novidade
  const velhos = (S.rastro || []).filter(r => r.rodada < S.rodada);
  const m = velhos.length ? velhos[velhos.length - 1].seq : 0;
  sessionStorage.setItem(rastro.chave(), m);
  return m;
}
function eventosNovos() { return (S.rastro || []).filter(r => r.seq > marcoRastro() && r.j !== eu.id); }
function renderRastro() {
  const g = document.getElementById('rastro');
  if (!g || !S || !S.rastro) return;
  // minha vez acabou: tudo até aqui já foi visto
  if (rastro.vezAnterior === eu.id && S.vez !== eu.id) {
    const max = S.rastro.length ? S.rastro[S.rastro.length - 1].seq : 0;
    sessionStorage.setItem(rastro.chave(), max);
    rastro.ver = false;
  }
  // começou a minha vez: mostra sozinho o que os outros fizeram
  if (S.fase === 'jogo' && S.vez === eu.id && rastro.vezAnterior !== eu.id && rastro.vezAnterior !== null && eventosNovos().length) rastro.ver = true;
  rastro.vezAnterior = S.vez;
  const evs = eventosNovos();
  $('#b-rastro').textContent = evs.length && !rastro.ver ? evs.filter(e => e.tipo === 'ataque').length || '' : '';
  $('#btn-rastro').classList.toggle('ativo', rastro.ver);
  if (!rastro.ver) { g.innerHTML = ''; return; }
  let h = '';
  for (const ev of evs) {
    const quem = jogador(ev.j), cor = quem ? quem.cor : '#fff';
    const B = TT[ev.para];
    if (ev.tipo === 'ataque') {
      h += setaSVG(ev.de, ev.para, cor, ev.ok);
    } else if (ev.tipo === 'troca') {
      h += `<g class="seta"><circle cx="${B.x}" cy="${B.y}" r="21" fill="none" stroke="${cor}" stroke-width="3" stroke-dasharray="4 3"/>` +
        `<text x="${B.x}" y="${B.y - 24}" class="xis" style="fill:${cor}">⇄</text></g>`;
    }
  }
  g.innerHTML = h;
}
$('#btn-rastro').onclick = () => {
  if (!eventosNovos().length && !rastro.ver) { aviso('Nada aconteceu desde a sua última vez.', true); return; }
  rastro.ver = !rastro.ver;
  renderRastro();
};

// ---------- tutorial ----------
const PASSOS_TUTORIAL = [
  ['Bem-vindo ao Conquista', `<p>Cada jogador tem um <b>objetivo secreto</b> (você escolhe 1 entre 3). Vence quem cumprir o seu primeiro.</p>
    <p>Os objetivos são: dominar continentes, ter muitos territórios, ter territórios bem defendidos ou eliminar um jogador.</p>`],
  ['Como é uma rodada', `<ol><li><b>Posicionar (todos juntos):</b> no começo de cada rodada, todos ao mesmo tempo colocam os soldados que receberam, trocam cartas e gastam dinheiro em construções e tanques. Ninguém vê as peças dos outros até todos clicarem em <b>Pronto</b>.</li>
    <li><b>Atacar (na sua vez):</b> depois, um de cada vez, ataque territórios vizinhos quantas vezes quiser. (Na 1ª rodada ninguém ataca.)</li>
    <li><b>Mover:</b> no fim da sua vez, cada tropa pode andar 1 vez para um vizinho seu.</li></ol>
    <p>O relógio <b>⏱</b> no alto mostra quanto tempo falta. Se acabar, o jogo termina de posicionar por você ou passa a sua vez.</p>`],
  ['Combate: o dado multiplica', `<p><b>Força = dado × pontos de tropa.</b> Soldado vale 1 ponto, tanque vale 2. O dado tem as faces 2, 3, 3, 4, 4, 5.</p>
    <p>Quem tiver mais força vence (empate é da defesa). Quem perde perde todas as tropas da batalha; quem vence perde metade dos pontos do perdedor.</p>
    <p class="sub">Exemplo: 6 contra 3 vence quase sempre. Atacar com o dobro de tropas é o caminho seguro.</p>`],
  ['Dinheiro e construções', `<p>Toda rodada você recebe <b>R$ 500 por território</b>. Uma construção por território:</p>
    <ul><li><b>⚑ Quartel</b> (R$ 5 mil): +1 soldado por rodada ali.</li><li><b>$ Banco</b> (R$ 8 mil): +R$ 1.000 por rodada.</li>
    <li><b>⚙ Fábrica</b> (R$ 10 mil): compra tanques (R$ 3 mil, até 2 por rodada).</li></ul>
    <p class="sub">Se o território for conquistado, a construção é destruída.</p>`],
  ['Cartas e continentes', `<p>Conquistou pelo menos 1 território no turno? Ganha uma <b>carta</b>. Três cartas iguais ou diferentes viram soldados extras, cada troca vale mais que a anterior.</p>
    <p>Quem domina um continente inteiro recebe o <b>bônus</b> dele todo turno (o número ao lado do nome do continente no mapa).</p>`],
  ['Negociar, robôs e atalhos', `<p><b>💬 Negociar:</b> converse, mande dinheiro e proponha trocas de territórios com os outros.</p>
    <p><b>🤖 Robôs</b> completam a mesa e assumem a vez de quem sair da partida.</p>
    <p><b>👁</b> mostra o que os outros fizeram desde a sua última vez · <b>🔊</b> liga e desliga o som · <b>?</b> abre esta ajuda.</p>`],
];
let passoTut = 0;
function mostrarTutorial(i = 0) {
  passoTut = Math.max(0, Math.min(PASSOS_TUTORIAL.length - 1, i));
  const [titulo, corpo] = PASSOS_TUTORIAL[passoTut];
  $('#tut-passo').innerHTML = `<h3>${titulo}</h3>${corpo}`;
  $('#tut-pontos').innerHTML = PASSOS_TUTORIAL.map((_, k) => `<span class="${k === passoTut ? 'on' : ''}"></span>`).join('');
  $('#tut-voltar').disabled = passoTut === 0;
  $('#tut-prox').textContent = passoTut === PASSOS_TUTORIAL.length - 1 ? 'Jogar!' : 'Próximo';
  $('#tutorial').classList.remove('escondida');
}
function fecharTutorial() { $('#tutorial').classList.add('escondida'); localStorage.setItem('conquista-tutorial', '1'); }
$('#tut-prox').onclick = () => passoTut === PASSOS_TUTORIAL.length - 1 ? fecharTutorial() : mostrarTutorial(passoTut + 1);
$('#tut-voltar').onclick = () => mostrarTutorial(passoTut - 1);
$('#tut-pular').onclick = fecharTutorial;
$('#btn-ajuda').onclick = () => mostrarTutorial(0);
$('#tutorial').addEventListener('click', e => { if (e.target.id === 'tutorial') fecharTutorial(); });

// ---------- início ----------
if (eu && eu.nome) $('#nome').value = eu.nome;
conectar();
