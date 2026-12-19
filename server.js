// Servidor do jogo de conquista: entrega a página e guarda as partidas.
// Toda regra roda aqui (regras.js); o navegador só mostra e envia ações.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Partida } = require('./regras');

const PORT = process.env.PORT || 3100;
const PUBLICO = path.join(__dirname, 'public');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const AUSENCIA_MS = 60 * 1000;      // desconectado na própria vez: passa a vez depois disso
const SALA_VAZIA_MS = 30 * 60 * 1000;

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

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 });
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
      const sala = { codigo: novoCodigo(), partida: new Partida(), conexoes: new Map(), tokens: new Map(), ausentes: new Map(), vaziaDesde: null };
      salas.set(sala.codigo, sala);
      return entrar(ws, sala, nome, null);
    }
    if (m.t === 'entrar') {
      const sala = salas.get(String(m.sala || '').toUpperCase().trim());
      if (!sala) return enviar(ws, { t: 'erro', msg: 'Sala não encontrada', semSala: true });
      return entrar(ws, sala, limparNome(m.nome), typeof m.token === 'string' ? m.token : null);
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

// Passa a vez de quem caiu, e apaga salas abandonadas.
setInterval(() => {
  const agora = Date.now();
  for (const [codigo, sala] of salas) {
    if (sala.vaziaDesde && agora - sala.vaziaDesde > SALA_VAZIA_MS) { salas.delete(codigo); continue; }
    const p = sala.partida;
    let mudou = false;
    for (const [id, desde] of sala.ausentes) {
      if (p.fase === 'objetivos' && agora - desde > AUSENCIA_MS) { p.autoJogar(id); mudou = true; }
      if (p.fase === 'jogo' && p.atual.id === id && agora - Math.max(desde, p.inicioTurno) > AUSENCIA_MS) {
        p.autoJogar(id); mudou = true;
      }
    }
    if (mudou) { p.verificarVitoria(); enviarEstado(sala); }
  }
}, 5000);

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.vivo) { ws.terminate(); continue; }
    ws.vivo = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`Jogo de conquista em http://localhost:${PORT}`));
