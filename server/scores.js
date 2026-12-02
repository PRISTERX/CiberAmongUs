// ============================================================
//  RED SEGURA - Reglas de puntaje
//  Módulo puro: recibe el resultado de una partida y devuelve
//  cuántos puntos ganó cada robot y de dónde salieron.
// ============================================================
'use strict';

const RULES = Object.freeze({
  base: 10,          // por terminar la partida
  perTask: 12,       // cada misión completada (solo defensores)
  winDefender: 120,  // el equipo defensor salva la red
  winMalware: 150,   // el malware logra su objetivo
  surviveWinner: 30, // seguir vivo al ganar
  quizCorrect: 5,    // cada respuesta correcta en reunión
  correctVote: 15,   // votar a un malware que termina expulsado
  infection: 25,     // cada infección lograda por el malware
});

/**
 * Calcula la tabla de puntajes de una partida.
 * @param {{ winner: 'defenders'|'malware', players: Array }} match
 * @returns {Array<object>} jugadores ordenados de mayor a menor puntaje
 */
function scoreMatch({ winner, players }) {
  const list = (players || []).map((p) => {
    const malware = p.role === 'malware';
    const win = (winner === 'malware') === malware;
    const tasksDone = malware ? 0 : Math.max(0, Number(p.tasksDone) || 0);
    const quizCorrect = Math.max(0, Number(p.quizCorrect) || 0);
    const infections = Math.max(0, Number(p.infections) || 0);
    const correctVotes = Math.max(0, Number(p.correctVotes) || 0);

    const breakdown = [];
    let points = 0;
    const add = (label, value) => {
      if (value > 0) {
        breakdown.push({ label, points: value });
        points += value;
      }
    };

    add('Participación', RULES.base);
    add('Misiones completadas', tasksDone * RULES.perTask);
    if (win) add('Victoria', malware ? RULES.winMalware : RULES.winDefender);
    if (win && p.alive) add('Sobrevivir', RULES.surviveWinner);
    add('Respuestas correctas', quizCorrect * RULES.quizCorrect);
    add('Votos acertados', correctVotes * RULES.correctVote);
    if (malware) add('Infecciones', infections * RULES.infection);

    return {
      id: p.id || null,
      userId: p.userId || null,
      name: p.name,
      color: p.color || '#7ff6ff',
      variant: p.variant || 0,
      role: p.role,
      alive: !!p.alive,
      win,
      tasksDone,
      quizCorrect,
      infections,
      correctVotes,
      points,
      breakdown,
    };
  });

  return list.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}

module.exports = { RULES, scoreMatch };
