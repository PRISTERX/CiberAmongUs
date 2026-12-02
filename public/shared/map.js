// ============================================================
//  MAPA DEL JUEGO (compartido entre servidor y navegador)
//  Todas las medidas están en píxeles del "mundo".
// ============================================================
(function (root) {
  const WORLD = { w: 2400, h: 1550 };
  const LEVEL = { number: 2, name: 'Sector Cuántico' };

  // Salas: rectángulos donde se puede caminar
  const ROOMS = [
    { id: 'servidor',  name: 'Núcleo de Servidores', x: 160,  y: 120,  w: 430, h: 300, floor: '#1929a8' },
    { id: 'correo',    name: 'Centro de Mensajes',  x: 920,  y: 120,  w: 420, h: 280, floor: '#7622bd' },
    { id: 'wifi',      name: 'Torre Wi-Fi',         x: 1780, y: 120,  w: 440, h: 300, floor: '#087f9d' },
    { id: 'control',   name: 'Sala de Control',     x: 550,  y: 620,  w: 220, h: 300, floor: '#5032c8' },
    { id: 'recepcion', name: 'Nexo Central',        x: 920,  y: 620,  w: 420, h: 300, floor: '#3f2be0' },
    { id: 'archivo',   name: 'Archivo Seguro',      x: 1460, y: 620,  w: 220, h: 300, floor: '#9d1f89' },
    { id: 'datos',     name: 'Base de Datos Omega', x: 160,  y: 1060, w: 430, h: 320, floor: '#9e176e' },
    { id: 'lab',       name: 'Laboratorio X',       x: 920,  y: 1120, w: 420, h: 300, floor: '#087c74' },
    { id: 'nube',      name: 'Nube y Backups',      x: 1780, y: 1060, w: 440, h: 320, floor: '#2356d8' },
  ];

  // Pasillos que conectan las salas
  const CORRIDORS = [
    { x: 590,  y: 220, w: 330, h: 100 }, // Servidores - Correo
    { x: 1340, y: 220, w: 440, h: 100 }, // Correo - Wi-Fi
    { x: 1080, y: 400, w: 100, h: 220 }, // Correo - Nexo
    { x: 1080, y: 920, w: 100, h: 200 }, // Nexo - Laboratorio
    { x: 315,  y: 420, w: 100, h: 640 }, // Servidores - Datos
    { x: 1980, y: 420, w: 100, h: 640 }, // Wi-Fi - Nube
    { x: 770,  y: 720, w: 150, h: 100 }, // Control - Nexo
    { x: 1340, y: 720, w: 120, h: 100 }, // Nexo - Archivo
    { x: 1680, y: 720, w: 300, h: 100 }, // Archivo - Este
    { x: 415,  y: 720, w: 135, h: 100 }, // Oeste - Control
    { x: 590,  y: 1210, w: 330, h: 100 }, // Datos - Laboratorio
    { x: 1340, y: 1210, w: 440, h: 100 }, // Laboratorio - Nube
    { x: 700,  y: 820, w: 100, h: 240 }, // Conector lateral inferior
    { x: 1680, y: 820, w: 100, h: 240 }, // Conector lateral inferior
  ];

  const WALKABLE = ROOMS.concat(CORRIDORS);

  // Estaciones de tareas (una por tipo de tarea)
  const STATIONS = {
    password:  { x: 260,  y: 220,  room: 'servidor' },
    antivirus: { x: 500,  y: 350,  room: 'servidor' },
    phishing:  { x: 1120, y: 220,  room: 'correo' },
    wifi:      { x: 1980, y: 220,  room: 'wifi' },
    firewall:  { x: 2110, y: 350,  room: 'wifi' },
    privacy:   { x: 420,  y: 1160, room: 'datos' },
    updates:   { x: 1020, y: 1210, room: 'lab' },
    twofa:     { x: 1280, y: 1370, room: 'lab' },
    backup:    { x: 1980, y: 1160, room: 'nube' },
  };

  // Puntos especiales
  const SPECIAL = {
    emergency: { x: 1130, y: 770 },  // Botón "Alerta de seguridad"
    ddos:      { x: 700,  y: 220 },  // Reparar ataque DDoS
    keyA:      { x: 280,  y: 1320 }, // Llave A contra ransomware
    keyB:      { x: 2100, y: 1320 }, // Llave B contra ransomware
  };

  // "Puertos abiertos": atajos secretos que solo usa el malware (como las ventilaciones)
  const PORTS = [
    { x: 280,  y: 1060 },
    { x: 650,  y: 770 },
    { x: 1580, y: 770 },
    { x: 2120, y: 220 },
    { x: 1120, y: 1300 },
  ];

  const SPAWN = { x: 1130, y: 820 };
  const PLAYER_R = 18;
  const SPEED = 230; // píxeles por segundo
  const DEFAULT_FLOOR = 'sector';

  const RACKS_FLOOR = {
    id: 'racks',
    level: { number: 3, name: 'Centro de Racks' },
    world: { w: 1600, h: 1100 },
    rooms: [
      { id: 'rack-access', name: 'Acceso de Servicio', x: 150, y: 350, w: 320, h: 300, floor: '#123d62' },
      { id: 'rack-aisle', name: 'Pasillo de Racks', x: 610, y: 170, w: 380, h: 760, floor: '#102d55' },
      { id: 'rack-core', name: 'Núcleo de Información', x: 1130, y: 350, w: 320, h: 300, floor: '#183768' },
    ],
    corridors: [
      { x: 470, y: 440, w: 140, h: 100 },
      { x: 990, y: 440, w: 140, h: 100 },
    ],
    racks: [
      { x: 650, y: 240, w: 70, h: 150, label: 'RACK 01' }, { x: 760, y: 240, w: 70, h: 150, label: 'RACK 02' },
      { x: 870, y: 240, w: 70, h: 150, label: 'RACK 03' }, { x: 650, y: 680, w: 70, h: 150, label: 'RACK 04' },
      { x: 760, y: 680, w: 70, h: 150, label: 'RACK 05' }, { x: 870, y: 680, w: 70, h: 150, label: 'RACK 06' },
    ],
    portal: {
      x: 310, y: 500,
      destination: { floor: DEFAULT_FLOOR, x: 650, y: 680 },
    },
    spawn: { x: 310, y: 500 },
    stations: {},
    special: {},
    ports: [],
  };

  const MAIN_FLOOR = {
    id: DEFAULT_FLOOR, level: LEVEL, world: WORLD, rooms: ROOMS,
    corridors: CORRIDORS, walkable: WALKABLE, stations: STATIONS,
    special: SPECIAL, ports: PORTS, spawn: SPAWN,
    portal: {
      x: 650, y: 680,
      destination: { floor: RACKS_FLOOR.id, x: RACKS_FLOOR.portal.x, y: RACKS_FLOOR.portal.y },
    },
  };
  const FLOORS = { [DEFAULT_FLOOR]: MAIN_FLOOR, [RACKS_FLOOR.id]: RACKS_FLOOR };

  function inRect(px, py, r) {
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  }
  function pointOk(px, py, walkable) {
    for (const r of walkable) if (inRect(px, py, r)) return true;
    return false;
  }
  // Un jugador puede estar en (x,y) si sus 4 "esquinas" están dentro de zonas caminables
  function isWalkableOn(floorId, x, y, rad) {
    const floor = FLOORS[floorId];
    if (!floor) return false;
    const r = rad == null ? PLAYER_R : rad;
    const walkable = floor.walkable || floor.rooms.concat(floor.corridors);
    const fitsFloor = pointOk(x - r, y - r, walkable)
      && pointOk(x + r, y - r, walkable)
      && pointOk(x - r, y + r, walkable)
      && pointOk(x + r, y + r, walkable);
    if (!fitsFloor) return false;
    return !(floor.racks || []).some((rack) =>
      x + r > rack.x && x - r < rack.x + rack.w
      && y + r > rack.y && y - r < rack.y + rack.h);
  }
  function isWalkable(x, y, rad) { return isWalkableOn(DEFAULT_FLOOR, x, y, rad); }
  function getFloor(floorId) { return FLOORS[floorId] || MAIN_FLOOR; }
  function roomAt(x, y, floorId = DEFAULT_FLOOR) {
    for (const r of getFloor(floorId).rooms) if (inRect(x, y, r)) return r;
    return null;
  }
  function roomName(id, floorId = DEFAULT_FLOOR) {
    const r = getFloor(floorId).rooms.find((q) => q.id === id);
    return r ? r.name : '';
  }

  const api = {
    WORLD, LEVEL, ROOMS, CORRIDORS, WALKABLE, STATIONS, SPECIAL, PORTS, SPAWN,
    DEFAULT_FLOOR, FLOORS, RACKS_FLOOR, PORTAL_RANGE: 70, PLAYER_R, SPEED,
    getFloor, isWalkable, isWalkableOn, roomAt, roomName,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MAP = api;
})(this);
