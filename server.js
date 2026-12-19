// Servidor do jogo de conquista: entrega a página e guarda as partidas.
// Toda regra roda aqui (regras.js); o navegador só mostra e envia ações.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const { Partida } = require('./regras');
const robo = require('./bot');

const PORT = process.env.PORT || 3100;
const PUBLICO = path.join(__dirname, 'public');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const AUSENCIA_MS = 30 * 1000;      // desconectado na própria vez: o robô assume depois disso
const SALA_VAZIA_MS = 30 * 60 * 1000;
const PASSO_ROBO_MS = 800;          // intervalo entre as jogadas do robô (para dar para ver)
const COPIA_VALIDADE_MS = 7 * 24 * 3600 * 1000;

// Chave das cópias de segurança. Em produção vem da variável SEGREDO do servidor.
// Sem SEGREDO na internet (Render), usa uma chave aleatória: ninguém consegue ler as cópias,
// mas elas só valem até o servidor reiniciar. No PC, uma chave fixa facilita os testes.
if (!process.env.SEGREDO) console.log('Aviso: sem SEGREDO, as cópias de segurança não sobrevivem a um reinício na internet.');
const CHAVE = process.env.SEGREDO
  ? crypto.createHash('sha256').update(process.env.SEGREDO).digest()
  : process.env.RENDER ? crypto.randomBytes(32) : crypto.createHash('sha256').update('conquista-chave-local').digest();

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname === '/saude') { res.writeHead(200); res.end('ok'); return; }
  const arquivo = path.normalize(path.join(PUBLICO, pathname === '/' ? 'index.html' : pathname));
  if (!arquivo.startsWith(PUBLICO + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(arquivo, (err, dados) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Não encontrado'); return; }
    res.writeHead(200, { 'content-type': TIPOS[path.extname(arquivo)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(dados);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 128 * 1024 });
const salas = new Map(); // código -> sala

const aleatorio = n => crypto.randomBytes(n).toString('hex');
function novoCodigo() {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => letras[crypto.randomInt(letras.length)]).join(''); } while (salas.has(c));
  return c;
}
function limparNome(nome) {
  return String(nome || '').replace(/[<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}
function enviar(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function enviarEstado(sala) {
  for (const [id, ws] of sala.conexoes) enviar(ws, { t: 'estado', s: sala.partida.visao(id) });
  agendarCopia(sala);
}
function novaSala(codigo, partida) {
  const sala = { codigo, partida, conexoes: new Map(), tokens: new Map(), ausentes: new Map(), vaziaDesde: null, timerCopia: null, avisoTempo: null };
  salas.set(codigo, sala);
  return sala;
}

// ---------- cópia de segurança ----------
// O servidor grátis pode reiniciar e perder a memória. Por isso, depois de cada jogada,
// cada navegador recebe uma cópia da partida, cifrada (ninguém lê os objetivos e cartas
// dos outros) e assinada (ninguém altera). Se a sala sumir, o primeiro que voltar a devolve.
function selar(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', CHAVE, iv);
  const corpo = Buffer.concat([c.update(zlib.deflateRawSync(JSON.stringify(obj))), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), corpo]).toString('base64');
}
function abrir(txt) {
  try {
    const b = Buffer.from(String(txt), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', CHAVE, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(zlib.inflateRawSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch { return null; }
}
function copiaDe(sala) {
  return { v: 1, codigo: sala.codigo, salvo: Date.now(), tokens: [...sala.tokens], partida: sala.partida.paraJSON() };
}
function agendarCopia(sala) {
  if (sala.partida.fase === 'lobby' || sala.timerCopia) return;
  sala.timerCopia = setTimeout(() => {
    sala.timerCopia = null;
    const dados = selar(copiaDe(sala));
    for (const ws of sala.conexoes.values()) enviar(ws, { t: 'copia', sala: sala.codigo, versao: sala.partida.versao, dados });
  }, 1500);
}
function restaurar(ws, m) {
  const codigo = String(m.sala || '').toUpperCase().trim();
  const token = typeof m.token === 'string' ? m.token : null;
  if (salas.has(codigo)) return entrar(ws, salas.get(codigo), '', token);
  const c = abrir(m.dados);
  if (!c || c.v !== 1 || c.codigo !== codigo || Date.now() - c.salvo > COPIA_VALIDADE_MS) {
    return enviar(ws, { t: 'erro', msg: 'Sala não encontrada', semSala: true, final: true });
  }
  const tokens = new Map(c.tokens);
  if (!tokens.has(token)) return enviar(ws, { t: 'erro', msg: 'Sala não encontrada', semSala: true, final: true });
  const p = Partida.deJSON(c.partida);
  const agora = Date.now();
  const sala = novaSala(codigo, p);
  sala.tokens = tokens;
  for (const j of p.jogadores) if (!j.robo) { j.conectado = false; sala.ausentes.set(j.id, agora); }
  if (p.fase === 'jogo') { p.inicioTurno = agora; p.prazo = p.tempoTurno ? agora + p.tempoTurno * 1000 : null; }
  if (p.fase === 'objetivos' && p.tempoTurno) p.prazo = agora + Math.max(60, p.tempoTurno) * 1000;
  p.registrar('O servidor reiniciou, mas a partida foi recuperada. Pode continuar!');
  console.log(`Sala ${codigo} recuperada de uma cópia (versão ${p.versao}).`);
  entrar(ws, sala, '', token);
}

function entrar(ws, sala, nome, token) {
  const p = sala.partida;
  let id = token && sala.tokens.get(token);
  if (!id) {
    if (p.fase !== 'lobby') return enviar(ws, { t: 'erro', msg: 'Essa partida já começou' });
    if (!nome) return enviar(ws, { t: 'erro', msg: 'Digite seu nome' });
    if (p.jogadores.some(j => j.nome.toLowerCase() === nome.toLowerCase())) return enviar(ws, { t: 'erro', msg: 'Já tem alguém com esse nome na sala' });
    id = aleatorio(6);
    const erro = p.adicionarJogador(id, nome);
    if (erro) return enviar(ws, { t: 'erro', msg: erro });
    token = aleatorio(12);
    sala.tokens.set(token, id);
  }
  const antiga = sala.conexoes.get(id);
  if (antiga && antiga !== ws) { antiga.sala = null; antiga.close(4000, 'Entrou em outra aba'); }
  sala.conexoes.set(id, ws);
  sala.ausentes.delete(id);
  sala.vaziaDesde = null;
  const j = p.jog(id);
  if (j) j.conectado = true;
  ws.sala = sala; ws.jogId = id;
  enviar(ws, { t: 'eu', id, token, sala: sala.codigo });
  enviarEstado(sala);
  if (p.fase !== 'lobby') enviar(ws, { t: 'copia', sala: sala.codigo, versao: p.versao, dados: selar(copiaDe(sala)) });
}

// Robôs na sala de espera (só quem criou a sala)
function mexerRobos(ws, m) {
  const sala = ws.sala, p = sala.partida;
  if (p.fase !== 'lobby') return 'A partida já começou';
  if (ws.jogId !== p.hostId) return 'Só quem criou a sala adiciona robôs';
  if (m.op === 'add') {
    const nome = robo.NOMES_ROBO.find(n => !p.jogadores.some(j => j.nome === n));
    if (!nome) return 'Sem nomes de robô livres';
    return p.adicionarJogador('robo-' + aleatorio(4), nome, true);
  }
  const j = p.jogadores.find(x => x.id === m.id && x.robo);
  if (!j) return 'Robô não encontrado';
  p.removerJogador(j.id);
  return null;
}

wss.on('connection', (ws) => {
  ws.vivo = true;
  ws.on('pong', () => { ws.vivo = true; });
  ws.on('message', (dados) => {
    let m;
    try { m = JSON.parse(dados); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'criar') {
      const nome = limparNome(m.nome);
      if (!nome) return enviar(ws, { t: 'erro', msg: 'Digite seu nome' });
      return entrar(ws, novaSala(novoCodigo(), new Partida()), nome, null);
    }
    if (m.t === 'entrar') {
      const sala = salas.get(String(m.sala || '').toUpperCase().trim());
      if (!sala) return enviar(ws, { t: 'erro', msg: 'Sala não encontrada', semSala: true });
      return entrar(ws, sala, limparNome(m.nome), typeof m.token === 'string' ? m.token : null);
    }
    if (m.t === 'restaurar') return restaurar(ws, m);
    if (m.t === 'robo' && ws.sala) {
      const erro = mexerRobos(ws, m);
      if (erro) enviar(ws, { t: 'erro', msg: erro }); else enviarEstado(ws.sala);
      return;
    }
    if (m.t === 'acao' && ws.sala) {
      const erro = ws.sala.partida.acao(ws.jogId, m);
      if (erro) enviar(ws, { t: 'erro', msg: erro });
      else enviarEstado(ws.sala);
    }
  });
  ws.on('close', () => {
    const sala = ws.sala;
    if (!sala || sala.conexoes.get(ws.jogId) !== ws) return;
    sala.conexoes.delete(ws.jogId);
    const p = sala.partida;
    if (p.fase === 'lobby') {
      p.removerJogador(ws.jogId);
      for (const [tk, id] of sala.tokens) if (id === ws.jogId) sala.tokens.delete(tk);
    } else {
      const j = p.jog(ws.jogId);
      if (j) j.conectado = false;
      sala.ausentes.set(ws.jogId, Date.now());
    }
    if (!sala.conexoes.size) sala.vaziaDesde = Date.now();
    enviarEstado(sala);
  });
});

// ---------- robôs, relógio e quem saiu ----------
// A cada passo, no máximo uma jogada por sala: robô na vez, humano que saiu (o robô
// assume) ou humano sem tempo (o robô só termina de posicionar e passa a vez).
function passoSala(sala, agora) {
  const p = sala.partida;
  if (p.fase !== 'objetivos' && p.fase !== 'jogo') return false;
  if (!sala.conexoes.size) {
    // ninguém olhando: pausa o relógio
    if (p.prazo) p.prazo += PASSO_ROBO_MS;
    return false;
  }
  const fora = id => sala.ausentes.has(id) && agora - sala.ausentes.get(id) > AUSENCIA_MS;
  const semTempo = p.prazo && agora > p.prazo;

  // respostas dos robôs às propostas
  for (const j of p.jogadores) {
    if (!j.robo || j.eliminado) continue;
    const r = robo.respostaProposta(p, j.id);
    if (r) { p.acao(j.id, r); return true; }
  }

  if (p.fase === 'objetivos') {
    const j = p.jogadores.find(x => !x.objetivo && (x.robo || fora(x.id) || semTempo));
    if (!j) return false;
    if (!j.robo && semTempo) p.registrar(`O tempo acabou: o objetivo de ${j.nome} foi escolhido automaticamente.`);
    p.acao(j.id, robo.proximaAcao(p, j.id));
    return true;
  }

  if (p.etapa === 'preparo') {
    // todos jogam juntos: um passo para o primeiro que precisa de ajuda
    const j = p.jogadores.find(x => x.prep && !x.prep.pronto && (x.robo || fora(x.id) || semTempo));
    if (!j) return false;
    const modo = j.robo || fora(j.id) ? 'completo' : 'terminar';
    if (!j.robo && sala.avisoTempo !== j.id + ':prep') {
      sala.avisoTempo = j.id + ':prep';
      p.registrar(modo === 'terminar'
        ? `O tempo de ${j.nome} acabou: o que faltava foi posicionado.`
        : `${j.nome} saiu da partida: um robô está posicionando por ${j.nome}.`);
    }
    const m = robo.proximaAcao(p, j.id, modo);
    const erro = m ? p.acao(j.id, m) : 'sem jogada';
    if (erro) { console.log(`Robô travou na preparação (${erro}) em ${JSON.stringify(m)}.`); p.prepAutomatico(j.id); }
    return true;
  }

  const j = p.atual;
  let modo = null;
  if (j.robo || fora(j.id)) modo = 'completo';
  else if (semTempo) modo = 'terminar';
  if (!modo) return false;
  if (!j.robo) {
    const chave = j.id + ':' + p.inicioTurno;
    if (sala.avisoTempo !== chave) {
      sala.avisoTempo = chave;
      p.registrar(modo === 'terminar'
        ? `O tempo de ${j.nome} acabou: o que faltava foi posicionado e a vez passou.`
        : `${j.nome} saiu da partida: um robô está jogando por ${j.nome}.`);
    }
  }
  const m = robo.proximaAcao(p, j.id, modo);
  const erro = m ? p.acao(j.id, m) : 'sem jogada';
  if (erro) {
    console.log(`Robô travou (${erro}) em ${JSON.stringify(m)}: passando a vez.`);
    p.autoJogar(j.id);
    p.verificarVitoria();
  }
  return true;
}

// Usado pelos testes (node ferramentas/testar-servidor.js): carrega sem abrir a porta.
module.exports = { salas, novaSala, passoSala, selar, abrir, copiaDe, restaurar, entrar, AUSENCIA_MS };
if (require.main !== module) return;

setInterval(() => {
  const agora = Date.now();
  for (const [codigo, sala] of salas) {
    if (sala.vaziaDesde && agora - sala.vaziaDesde > SALA_VAZIA_MS) { salas.delete(codigo); continue; }
    try {
      if (passoSala(sala, agora)) enviarEstado(sala);
    } catch (e) {
      console.error('Erro no passo da sala', codigo, e);
    }
  }
}, PASSO_ROBO_MS);

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.vivo) { ws.terminate(); continue; }
    ws.vivo = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`Jogo de conquista em http://localhost:${PORT}`));
