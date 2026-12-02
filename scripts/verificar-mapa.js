#!/usr/bin/env node
// ============================================================
//  Verificación estática + de navegabilidad del mapa del juego
//  Uso: npm run verificar-mapa
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const MAP = require('../public/shared/map.js');

const ROOT = path.join(__dirname, '..');
const errors = [];
const warnings = [];
const notes = [];

const E = (m) => errors.push(m);
const W = (m) => warnings.push(m);
const N = (m) => notes.push(m);
const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const label = (r) => r.id ? r.id : `(${r.x},${r.y} ${r.w}x${r.h})`;

// Rangos reales de uso (mínimo entre cliente y servidor)
const RANGE = { task: 88, special: 88, port: 65, portal: 70 };

// ---------- 1. Estructura de los pisos ----------
const floorIds = Object.keys(MAP.FLOORS);
for (const id of floorIds) {
  const f = MAP.FLOORS[id];
  if (f.id !== id) E(`El piso "${id}" tiene id interno "${f.id}" (deben coincidir).`);
  if (!f.world || !Number.isFinite(f.world.w) || !Number.isFinite(f.world.h) || f.world.w <= 0 || f.world.h <= 0) E(`Piso "${id}": mundo inválido.`);
  for (const key of ['rooms', 'corridors']) {
    if (!Array.isArray(f[key])) E(`Piso "${id}": falta el arreglo "${key}".`);
  }
  if (!f.spawn) E(`Piso "${id}": falta spawn.`);
  if (!f.portal) W(`Piso "${id}": no tiene elevador/portal.`);

  const seenIds = new Set();
  for (const r of f.rooms) {
    if (seenIds.has(r.id)) E(`Piso "${id}": id de sala repetido "${r.id}".`);
    seenIds.add(r.id);
  }
  const rects = (f.rooms || []).concat(f.corridors || []);
  for (const r of rects) {
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0) {
      E(`Piso "${id}": rectángulo inválido ${label(r)}.`);
      continue;
    }
    if (r.x < 0 || r.y < 0 || r.x + r.w > f.world.w || r.y + r.h > f.world.h) {
      E(`Piso "${id}": ${label(r)} se sale del mundo (${f.world.w}x${f.world.h}).`);
    }
  }
}

// ---------- 2. Grid de navegabilidad (con radio del jugador) ----------
function buildFlood(floorId, step = 8) {
  const f = MAP.getFloor(floorId);
  const cols = Math.ceil(f.world.w / step);
  const rows = Math.ceil(f.world.h / step);
  const walk = new Uint8Array(cols * rows);
  const seen = new Uint8Array(cols * rows);
  const cell = (idx) => ({ x: (idx % cols) * step + step / 2, y: Math.floor(idx / cols) * step + step / 2 });

  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < cols; ix++) {
      const idx = iy * cols + ix;
      const p = cell(idx);
      walk[idx] = MAP.isWalkableOn(floorId, p.x, p.y) ? 1 : 0;
    }
  }
  // Celda caminable más cercana al spawn
  let start = -1, bestDist = Infinity;
  const cx = Math.round(f.spawn.x / step - 0.5), cy = Math.round(f.spawn.y / step - 0.5);
  const max = Math.ceil(140 / step);
  for (let iy = cy - max; iy <= cy + max; iy++) {
    for (let ix = cx - max; ix <= cx + max; ix++) {
      if (ix < 0 || iy < 0 || ix >= cols || iy >= rows) continue;
      const idx = iy * cols + ix;
      if (!walk[idx]) continue;
      const p = cell(idx);
      const d = Math.hypot(p.x - f.spawn.x, p.y - f.spawn.y);
      if (d < bestDist) { bestDist = d; start = idx; }
    }
  }
  if (start >= 0) {
    const q = [start];
    seen[start] = 1;
    for (let qi = 0; qi < q.length; qi++) {
      const idx = q[qi], ix = idx % cols, iy = Math.floor(idx / cols);
      const neigh = [ix > 0 ? idx - 1 : -1, ix < cols - 1 ? idx + 1 : -1, iy > 0 ? idx - cols : -1, iy < rows - 1 ? idx + cols : -1];
      for (const n of neigh) if (n >= 0 && walk[n] && !seen[n]) { seen[n] = 1; q.push(n); }
    }
  }
  return { floorId, step, cols, rows, walk, seen, cell, start, spawnDist: bestDist };
}
const floods = Object.fromEntries(floorIds.map((id) => [id, buildFlood(id)]));

function reachableNear(floorId, p, range) {
  const fl = floods[floorId];
  if (!fl) return false;
  const { step, cols, rows, walk, seen, cell } = fl;
  const ix0 = Math.max(0, Math.floor((p.x - range) / step));
  const ix1 = Math.min(cols - 1, Math.ceil((p.x + range) / step));
  const iy0 = Math.max(0, Math.floor((p.y - range) / step));
  const iy1 = Math.min(rows - 1, Math.ceil((p.y + range) / step));
  for (let iy = iy0; iy <= iy1; iy++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      const idx = iy * cols + ix;
      if (!walk[idx] || !seen[idx]) continue;
      const c = cell(idx);
      if (Math.hypot(c.x - p.x, c.y - p.y) <= range) return true;
    }
  }
  return false;
}

// ---------- 3. Spawn, salas y zonas alcanzables ----------
for (const id of floorIds) {
  const f = MAP.FLOORS[id];
  const fl = floods[id];
  if (!MAP.isWalkableOn(id, f.spawn.x, f.spawn.y)) E(`Piso "${id}": el spawn (${f.spawn.x},${f.spawn.y}) NO es caminable con radio ${MAP.PLAYER_R}.`);
  if (fl.start < 0) E(`Piso "${id}": no hay ninguna celda caminable cerca del spawn.`);
  else if (fl.spawnDist > 12) W(`Piso "${id}": el spawn está a ${Math.round(fl.spawnDist)}px de la zona caminable más cercana.`);

  for (const room of f.rooms) {
    let found = false;
    for (let idx = 0; idx < fl.walk.length; idx++) {
      if (!fl.walk[idx] || !fl.seen[idx]) continue;
      const c = fl.cell(idx);
      if (MAP.roomAt(c.x, c.y, id)?.id === room.id) { found = true; break; }
    }
    if (!found) E(`Piso "${id}": la sala "${room.id}" no tiene ningún punto alcanzable desde el spawn.`);
  }

  // Componentes caminables aislados (ruido < 8 celdas se ignora).
  // Se usa un arreglo propio para NO alterar "seen" (alcance desde el spawn).
  const comp = new Uint8Array(fl.walk.length);
  for (let idx = 0; idx < fl.walk.length; idx++) {
    if (!fl.walk[idx] || fl.seen[idx] || comp[idx]) continue;
    const q = [idx]; comp[idx] = 1;
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi], ix = cur % fl.cols, iy = Math.floor(cur / fl.cols);
      const neigh = [ix > 0 ? cur - 1 : -1, ix < fl.cols - 1 ? cur + 1 : -1, iy > 0 ? cur - fl.cols : -1, iy < fl.rows - 1 ? cur + fl.cols : -1];
      for (const n of neigh) if (n >= 0 && fl.walk[n] && !fl.seen[n] && !comp[n]) { comp[n] = 1; q.push(n); }
    }
    if (q.length >= 8) {
      const minX = Math.min(...q.map((i) => fl.cell(i).x));
      const maxX = Math.max(...q.map((i) => fl.cell(i).x));
      const minY = Math.min(...q.map((i) => fl.cell(i).y));
      const maxY = Math.max(...q.map((i) => fl.cell(i).y));
      W(`Piso "${id}": zona aislada de ${q.length} celdas (~${fl.step}px) en x[${minX},${maxX}] y[${minY},${maxY}].`);
    }
  }
}

// ---------- 4. Estaciones, especiales, puertos y elevadores ----------
const main = MAP.FLOORS[MAP.DEFAULT_FLOOR];
for (const [taskId, st] of Object.entries(MAP.STATIONS)) {
  const room = main.rooms.find((r) => r.id === st.room);
  if (!room) { E(`Estación "${taskId}": la sala "${st.room}" no existe.`); continue; }
  if (!inside(room, st.x, st.y)) E(`Estación "${taskId}": (${st.x},${st.y}) está fuera de la sala "${st.room}".`);
  if (!MAP.isWalkableOn(MAP.DEFAULT_FLOOR, st.x, st.y)) W(`Estación "${taskId}": el marcador no es caminable, pero se puede usar cerca.`);
  if (!reachableNear(MAP.DEFAULT_FLOOR, st, RANGE.task)) E(`Estación "${taskId}": no hay punto alcanzable a ${RANGE.task}px.`);
}
for (const [key, p] of Object.entries(MAP.SPECIAL)) {
  if (!inside({ x: 0, y: 0, ...main.world }, p.x, p.y)) E(`Punto especial "${key}" fuera del mundo.`);
  if (!MAP.isWalkableOn(MAP.DEFAULT_FLOOR, p.x, p.y)) W(`Punto especial "${key}": el marcador está sobre pared/borde (se puede usar cerca).`);
  if (!reachableNear(MAP.DEFAULT_FLOOR, p, RANGE.special)) E(`Punto especial "${key}": no hay punto alcanzable a ${RANGE.special}px.`);
}
for (const [i, p] of MAP.PORTS.entries()) {
  if (!MAP.isWalkableOn(MAP.DEFAULT_FLOOR, p.x, p.y)) W(`Puerto ${i + 1} (${p.x},${p.y}): el marcador no es caminable exactamente (el malware teletransporta a esa coordenada).`);
  if (!reachableNear(MAP.DEFAULT_FLOOR, p, RANGE.port)) E(`Puerto ${i + 1}: no hay punto alcanzable a ${RANGE.port}px.`);
}

const aPortal = MAP.FLOORS[MAP.DEFAULT_FLOOR].portal;
const bPortal = MAP.FLOORS[MAP.RACKS_FLOOR.id].portal;
function checkPortal(name, portal, ownFloorId, targetFloorId, targetPoint) {
  if (!portal) { E(`${name}: falta portal.`); return; }
  if (!MAP.FLOORS[portal.destination.floor]) E(`${name}: destino a piso inexistente "${portal.destination.floor}".`);
  if (portal.destination.floor !== targetFloorId || portal.destination.x !== targetPoint.x || portal.destination.y !== targetPoint.y) {
    E(`${name}: el destino no corresponde al portal del piso "${targetFloorId}".`);
  }
  if (!MAP.isWalkableOn(portal.destination.floor, portal.destination.x, portal.destination.y)) E(`${name}: el destino no es caminable.`);
  if (!MAP.isWalkableOn(ownFloorId, portal.x, portal.y)) {
    W(`${name}: la entrada del elevador no es caminable exactamente.`);
  }
  if (!reachableNear(ownFloorId, portal, RANGE.portal)) E(`${name}: la entrada no es alcanzable desde el spawn de su piso.`);
  if (!reachableNear(portal.destination.floor, portal.destination, RANGE.portal)) E(`${name}: el destino no es alcanzable desde el spawn del otro piso.`);
}
checkPortal('Elevador piso 2', aPortal, MAP.DEFAULT_FLOOR, MAP.RACKS_FLOOR.id, bPortal);
checkPortal('Elevador racks', bPortal, MAP.RACKS_FLOOR.id, MAP.DEFAULT_FLOOR, aPortal);

// ---------- 5. Obstáculos del piso de racks ----------
const rf = MAP.RACKS_FLOOR;
for (const [i, rack] of (rf.racks || []).entries()) {
  if (![rack.x, rack.y, rack.w, rack.h].every(Number.isFinite) || rack.w <= 0 || rack.h <= 0) E(`Rack ${i + 1}: rectángulo inválido.`);
  const aisle = rf.rooms.find((r) => r.id === 'rack-aisle');
  if (aisle && !inside(aisle, rack.x, rack.y)) E(`Rack ${i + 1} (${rack.label || ''}) fuera del pasillo de racks.`);
  if (inside(rack, rf.spawn.x, rf.spawn.y) || inside(rack, rf.portal.x, rf.portal.y)) E(`Rack ${i + 1} bloquea el spawn/portal de racks.`);
}

// ---------- 6. Ada de pasillos (detectar callejones sin salida) ----------
const R = MAP.PLAYER_R;
function traversable(a, b) {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ix < 0 || iy < 0) return false;
  if (ix === 0) return iy >= 2 * R;
  if (iy === 0) return ix >= 2 * R;
  return ix >= 2 * R && iy >= 2 * R;
}
for (const id of floorIds) {
  const f = MAP.FLOORS[id];
  const rects = f.rooms.concat(f.corridors);
  for (const room of f.rooms) {
    const degree = rects.filter((r) => r !== room && traversable(room, r)).length;
    if (degree === 0) E(`Piso "${id}": la sala "${room.id}" está aislada (ningún pasillo la conecta).`);
  }
  for (const c of f.corridors) {
    const degree = rects.filter((r) => r !== c && traversable(c, r)).length;
    if (degree < 2) W(`Piso "${id}": el pasillo (${c.x},${c.y} ${c.w}x${c.h}) es un callejón sin salida (solo ${degree} conexión).`);
  }
}

// ---------- 7. Consistencia con el contenido de tareas ----------
const content = fs.readFileSync(path.join(ROOT, 'public/js/content.js'), 'utf8');
const block = content.match(/const TASK_INFO\s*=\s*\{([\s\S]*?)\n\};/);
if (!block) W('No se pudo leer TASK_INFO de public/js/content.js.');
else {
  const infoKeys = [...block[1].matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:/gm)].map((m) => m[1]);
  const stationKeys = Object.keys(MAP.STATIONS);
  for (const k of stationKeys) if (!infoKeys.includes(k)) E(`La tarea "${k}" tiene estación pero no tiene contenido en TASK_INFO.`);
  for (const k of infoKeys) if (!stationKeys.includes(k)) W(`La tarea "${k}" tiene contenido pero no tiene estación en el mapa.`);
}

// ---------- Resumen ----------
const nRooms = floorIds.reduce((n, id) => n + MAP.FLOORS[id].rooms.length, 0);
const nCorr = floorIds.reduce((n, id) => n + MAP.FLOORS[id].corridors.length, 0);
const nWalk = floorIds.reduce((n, id) => n + floods[id].walk.reduce((a, b) => a + b, 0), 0) * 8;
console.log('============================================');
console.log(' VERIFICACIÓN DEL MAPA  (public/shared/map.js)');
console.log('============================================');
console.log(`Pisos:       ${floorIds.join(', ')} (${floorIds.length})`);
console.log(`Salas:       ${nRooms}   Pasillos: ${nCorr}`);
console.log(`Estaciones:  ${Object.keys(MAP.STATIONS).length}   Puertos: ${MAP.PORTS.length}   Racks: ${(MAP.RACKS_FLOOR.racks || []).length}`);
console.log(`Mundo:       ${MAP.WORLD.w}x${MAP.WORLD.h}  |  Radio jugador: ${MAP.PLAYER_R}  |  Velocidad: ${MAP.SPEED}`);
console.log(`Área caminable aprox.: ${nWalk.toLocaleString('es')} px² (grid 8px)`);
if (notes.length) { console.log('\nNotas:'); notes.forEach((m) => console.log('  · ' + m)); }
if (warnings.length) {
  console.log(`\nAdvertencias (${warnings.length}):`);
  warnings.forEach((m) => console.log('  ! ' + m));
}
if (errors.length) {
  console.log(`\nERRORES (${errors.length}):`);
  errors.forEach((m) => console.log('  x ' + m));
} else console.log('\nSin errores bloqueantes.');
console.log('\nResultado: ' + (errors.length ? 'FALLA' : warnings.length ? 'OK con advertencias' : 'OK'));
process.exit(errors.length ? 1 : 0);
