// ============================================================
//  Prueba de la lógica de puntajes y de la base de datos SQLite.
//  Uso: npm run probar-puntajes
// ============================================================
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DB_FILE = path.join(os.tmpdir(), 'red-segura-puntajes-' + process.pid + '.db');
process.env.DB_FILE = DB_FILE;
process.env.DB_DISABLED = '';

function removeDb() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB_FILE + suffix, { force: true }); } catch (_) { /* ignorar */ }
  }
}

removeDb();

const Scores = require('../server/scores.js');
const DB = require('../server/db.js');

let checks = 0;
function check(name, fn) {
  fn();
  checks++;
  console.log('  ✔ ' + name);
}

console.log('');
console.log('Prueba de puntajes de Red Segura');
console.log('--------------------------------');

const playersA = [
  { id: 'a', name: 'Ana', color: '#ff1744', variant: 0, role: 'defender', alive: true, tasksDone: 5, quizCorrect: 2, correctVotes: 1 },
  { id: 'b', name: 'Beto', color: '#2979ff', variant: 1, role: 'malware', alive: false, tasksDone: 0, quizCorrect: 1, infections: 2, correctVotes: 0 },
  { id: 'c', name: 'Carlos', color: '#00f5a0', variant: 2, role: 'defender', alive: true, tasksDone: 2, quizCorrect: 0, correctVotes: 0 },
];
const resultA = Scores.scoreMatch({ winner: 'defenders', players: playersA });
const byName = (list, name) => list.find((p) => p.name === name);

check('el defensor suma participación, misiones, victoria, supervivencia, quiz y voto', () => {
  assert.strictEqual(byName(resultA, 'Ana').points, 10 + 60 + 120 + 30 + 10 + 15);
});
check('el malware que pierde solo suma participación, quiz e infecciones', () => {
  assert.strictEqual(byName(resultA, 'Beto').points, 10 + 5 + 50);
});
check('la tabla queda ordenada de mayor a menor', () => {
  assert.deepStrictEqual(resultA.map((p) => p.name), ['Ana', 'Carlos', 'Beto']);
});
check('el desglose explica cada punto', () => {
  assert.ok(byName(resultA, 'Ana').breakdown.some((b) => b.label === 'Victoria' && b.points === 120));
});

check('la base de datos se abre y guarda la partida', () => {
  const saved = DB.saveMatch({
    roomCode: 'TEST', winner: 'defenders', reason: 'prueba',
    durationSeconds: 240, scores: resultA,
  });
  assert.strictEqual(saved.saved, true);
  assert.ok(saved.matchId >= 1);
});

const playersB = [
  { id: 'a', name: 'Ana', role: 'defender', alive: false, tasksDone: 1 },
  { id: 'b', name: 'Beto', role: 'malware', alive: true, infections: 3, quizCorrect: 1 },
];
const resultB = Scores.scoreMatch({ winner: 'malware', players: playersB });
check('el malware que gana recibe su bono de victoria', () => {
  assert.strictEqual(byName(resultB, 'Beto').points, 10 + 150 + 30 + 5 + 75);
});
check('guardar una segunda partida acumula los puntos', () => {
  assert.strictEqual(DB.saveMatch({
    roomCode: 'TEST2', winner: 'malware', reason: 'prueba 2',
    durationSeconds: 180, scores: resultB,
  }).saved, true);
});

const board = DB.leaderboard(10);
check('el ranking ordena por puntos acumulados', () => {
  assert.strictEqual(board[0].name, 'Beto');
  assert.strictEqual(board[0].points, 65 + 270);
  assert.strictEqual(board[1].name, 'Ana');
  assert.strictEqual(board[1].points, 245 + 22);
});
check('el ranking cuenta partidas y victorias', () => {
  const ana = board.find((p) => p.name === 'Ana');
  assert.strictEqual(ana.games, 2);
  assert.strictEqual(ana.wins, 1);
  assert.strictEqual(ana.best, 245);
});
check('el historial de un jugador devuelve sus partidas', () => {
  const stats = DB.playerStats('ANA');
  assert.ok(stats);
  assert.strictEqual(stats.games, 2);
  assert.strictEqual(stats.history.length, 2);
  assert.strictEqual(stats.history[0].win, false);
  assert.strictEqual(stats.history[1].win, true);
});
check('las partidas recientes se pueden consultar', () => {
  assert.strictEqual(DB.recentMatches(10).length, 2);
});
check('la información de salud reporta la base activa', () => {
  const info = DB.info();
  assert.strictEqual(info.enabled, true);
  assert.strictEqual(info.players, 3);
  assert.strictEqual(info.matches, 2);
});

DB.close();
removeDb();

console.log('--------------------------------');
console.log('Resultado: OK (' + checks + ' comprobaciones)');
console.log('');
