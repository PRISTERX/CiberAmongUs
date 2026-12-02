# Red Segura — documentación técnica

## 1. Resumen

Red Segura es un videojuego multijugador 2D de navegador con temática de
ciberseguridad. Los jugadores se conectan a una sala; los Defensores completan
misiones y el Malware intenta infectarlos o sabotear la red. Las partidas
incluyen reuniones, preguntas educativas, votaciones y condiciones de victoria.

La aplicación tiene dos partes:

1. **Servidor Node.js:** entrega los archivos web y conserva el estado autoritativo
   de las salas y partidas.
2. **Cliente web:** muestra las pantallas, captura los controles, ejecuta los
   minijuegos y dibuja el mundo en canvas. Se comunica con el servidor mediante
   Socket.IO.

No hay cuentas obligatorias: se puede jugar como invitado. De forma opcional, el
jugador puede iniciar sesión con **Google**; el servidor verifica el token, crea
o reutiliza la cuenta y asocia las partidas a ese identificador. El estado de las
partidas vive en la memoria del proceso y se pierde al reiniciar el servidor,
pero los resultados de cada partida se guardan en una base de datos SQLite para
mantener el ranking de puntajes. También existe una pequeña API REST de solo
lectura para consultar ese ranking y una API de sesión para el login.

## 2. Tecnologías y dependencias

| Componente | Tecnología |
|---|---|
| Runtime | Node.js 18 o posterior |
| Servidor HTTP | Express 4 |
| Comunicación en tiempo real | Socket.IO 4 |
| Interfaz | HTML, CSS y JavaScript del navegador |
| Gráficos | Canvas 2D |
| Estado de las salas | Memoria del proceso |
| Puntajes persistentes | SQLite mediante `better-sqlite3` |
| Login con Google | Google Identity Services + `jose` (verificación JWT) |
| Sesión | Cookie HttpOnly firmada (HS256) |
| Configuración local | `dotenv` (`.env`) |
| API de consulta | Express: ranking de solo lectura y sesión de Google |

Las versiones instaladas quedan registradas en [package-lock.json](./package-lock.json).
Las dependencias directas y los comandos están definidos en [package.json](./package.json).

## 3. Estructura del repositorio

```text
.
├── server.js                  # Servidor HTTP, salas y reglas autoritativas
├── server/
│   ├── quiz.js                # Preguntas y respuestas de las reuniones
│   ├── scores.js              # Reglas de puntaje por partida
│   ├── auth.js                # Google, cookies de sesión y logout
│   └── db.js                  # SQLite: esquema, guardado y consultas
├── datos/
│   └── red-segura.db          # Base de datos de puntajes (se crea sola)
├── .env.example               # Plantilla de variables de entorno
├── scripts/
│   ├── verificar-mapa.js      # Auditoría de la geometría del mapa
│   └── probar-puntajes.js     # Pruebas de puntajes y SQLite
├── public/
│   ├── index.html             # Estructura y pantallas de la aplicación
│   ├── css/
│   │   └── style.css          # Tema, componentes, animaciones y diseño adaptable
│   ├── shared/
│   │   └── map.js             # Geometría y datos compartidos del mapa
│   └── js/
│       ├── main.js            # Estado del cliente, Socket.IO, controles y render
│       ├── tasks.js           # Minijuegos de misiones y sabotajes
│       ├── content.js         # Textos y conjuntos de datos educativos
│       ├── robots.js          # Dibujo de personajes y accesorios
│       └── fx.js              # Fondo, partículas, confeti y efectos
├── INICIAR.bat                # Lanzador para Windows
├── package.json
└── package-lock.json
```

### Carga del cliente

`public/index.html` carga los recursos en este orden:

1. Cliente de Socket.IO servido por el propio servidor (`/socket.io/socket.io.js`).
2. `shared/map.js`, que crea el objeto global `MAP` en el navegador.
3. `content.js`, que declara `TASK_INFO` y `SABOTAGE_INFO`.
4. `robots.js`, `fx.js` y `tasks.js`, que declaran `Robots`, `FX` y `Tasks`.
5. `main.js`, que coordina los módulos anteriores.

El orden es significativo: los módulos posteriores usan los globales cargados
previamente. El mapa también exporta CommonJS para que el servidor pueda
importarlo con `require`.

## 4. Arranque y configuración

### Desarrollo y ejecución local

```bash
npm install
npm start
```

La configuración opcional se lee de un archivo `.env` en la raíz (no se sube a
Git). Copia `.env.example` y completa:

```bash
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
SESSION_SECRET=una-clave-larga-y-aleatoria
```

`GOOGLE_CLIENT_ID` activa el login con Google. Sin esa variable el juego sigue
funcionando en modo invitado y `/api/auth/config` responde `enabled: false`.
`SESSION_SECRET` firma las cookies de sesión; si se omite, el servidor genera una
clave y la guarda en `datos/.session-secret`.

El login con **Google Authenticator** no necesita Client ID ni conexión a Google
Cloud: basta con la app en el teléfono. El servidor genera un secreto Base32,
lo muestra como QR (`otpauth://`) y lo guarda cifrado con AES-256-GCM en
`users.totp_secret`. La clave de cifrado se toma de `TOTP_KEY` o, si se omite, se
genera en `datos/.totp-key`. Los códigos se validan con una ventana de ±30 s
(RFC 6238). El flujo es: `totp/register` → escanear QR → `totp/confirm` con el
primer código; después se entra con `totp/login` (usuario + código actual).

El servidor usa el puerto `3000` por defecto y muestra la dirección local y las
direcciones IPv4 de red que detecta. El puerto se puede cambiar con la variable
de entorno `PORT`:

```bash
PORT=3100 npm start
```

Para permitir partidas de prueba con menos jugadores:

```bash
npm run prueba
```

El modo de prueba fija el mínimo de jugadores en uno; el modo normal requiere
tres personas o una sola persona que juegue contra 4 bots. Además habilita el
modo desarrollador. Al conectarse, el servidor envía
`config` con `dev: true` y el cliente muestra la caja «🧪 modo desarrollador».
Para entrar hay que autenticarse con `devLogin` (`{ user, pass }`); por defecto
el usuario es `user` y la contraseña `1234`, configurables con `DEV_USER` y
`DEV_PASS`. El servidor guarda la autorización en la conexión y exige esa sesión
tanto en `devEnter` como en `devAction`. Tras cinco intentos fallidos se bloquea
un minuto. `devLogout` cierra la sesión y `devAuth` informa el resultado. Mientras
la sesión DEV está activa, el cliente fija el menú en **Pixel Art**; fuera de DEV
el menú es siempre **Rojo**. No hay selector de estilos y Pixel Art no está
disponible para jugadores normales.

`devEnter` permite entrar directamente a `playing` (sin sala de espera ni
`startGame`). Las opciones admitidas son `role` (`defender`/`malware`), `floor`
(`racks`), `sabotage` (`ddos`/`ransomware`) y `allTasks`. `devAction` permite
lanzar o parar ataques, teletransportarse entre pisos y completar misiones
durante la partida. Las salas creadas así tienen `devMode: true`, por lo que
`checkWin` no termina la partida automáticamente. Para jugar en la misma red,
otros dispositivos abren en un navegador la dirección de red que muestra la
consola. `INICIAR.bat` es un lanzador para Windows; comprueba que Node.js esté
disponible, instala dependencias si faltan y arranca el servidor.

### Parámetros principales del servidor

Los valores se encuentran al inicio de [server.js](./server.js).

| Parámetro | Valor actual | Función |
|---|---:|---|
| `PORT` | `3000` | Puerto HTTP/Socket.IO predeterminado |
| `GOOGLE_CLIENT_ID` | vacío | Client ID de Google; vacío desactiva el login |
| `SESSION_SECRET` | generado | Clave HMAC de las cookies de sesión |
| `TOTP_KEY` | generado | Clave AES-256-GCM para cifrar secretos de Authenticator |
| `DEV_USER` / `DEV_PASS` | `user` / `1234` | Credenciales del modo desarrollador |
| `MAX_PLAYERS` | `6` | Máximo de jugadores por sala |
| `MIN_PLAYERS` | `3` o `1` | Mínimo normal o de prueba |
| `BOT_COUNT` | `4` | Bots que rellenan una partida en solitario |
| `TASKS_PER_PLAYER` | `5` | Misiones asignadas a cada jugador |
| `USE_RANGE` | `95` | Distancia base para usar estaciones |
| `INFECT_RANGE` | `95` | Distancia máxima para infectar |
| `REPORT_RANGE` | `130` | Distancia máxima para reportar |
| `PORT_RANGE` | `70` | Distancia para entrar a un puerto |
| `FIRST_COOLDOWN` | `15 s` | Enfriamiento inicial de infección |
| `INFECT_COOLDOWN` | `25 s` | Enfriamiento entre infecciones |
| `SABOTAGE_COOLDOWN` | `35 s` | Enfriamiento entre sabotajes |
| `RANSOM_TIME` | `45 s` | Tiempo para resolver ransomware |
| `QUIZ_TIME` | `20 s` | Duración de la fase de preguntas |
| `VOTE_TIME` | `60 s` | Duración de la fase de votación |
| `RESULT_TIME` | `6.5 s` | Pausa de resultados antes de reanudar |

El cliente referencia `MAP.SPEED` para el movimiento local. El servidor aplica
su propia validación antes de aceptar las coordenadas.

## 5. Arquitectura del servidor

`server.js` crea una aplicación Express, publica el contenido estático de
`public/`, crea un servidor HTTP y conecta Socket.IO al mismo servidor. Las
acciones y notificaciones del juego se transportan como eventos Socket.IO. Las
rutas `/api/*` atienden el ranking y la sesión de Google.

### Modelo en memoria

- `rooms` es un `Map` indexado por el código de sala.
- Cada sala contiene sus jugadores, fase, cuerpos, sabotaje y estado de reunión.
- Cada jugador conserva identidad de conexión, nombre, color, accesorio,
  posición, rol, estado de vida, tareas y enfriamientos.
- Socket.IO usa el código de sala como canal de difusión para eventos visibles
  para todo el grupo.

Los códigos tienen cuatro letras. Se excluyen caracteres ambiguos (`I` y `O`).
Los colores se asignan entre una paleta neón y se intenta no repetirlos dentro
de la sala. El accesorio del robot se puede cambiar en la sala de espera.

### Ciclo de vida de la partida

```text
Inicio → Sala de espera → Partida
                           ↕
                      Reunión:
                    pregunta → voto
                           ↓
                       Resultado
                      ↙         ↘
                  Partida      Fin
```

La primera persona que crea la sala es el anfitrión. Solo el anfitrión puede
iniciar la partida o volver a abrir una sala finalizada. Si sale, se transfiere
el anfitrión al siguiente jugador conectado.

Al comenzar:

1. Si hay una sola persona y no es una entrada de desarrollador, se agregan 4
   bots virtuales antes de repartir los roles.
2. Se mezclan los jugadores y se asignan roles.
3. Se asigna un Malware cuando hay entre dos y seis jugadores (antes se asignaban
   dos a partir de ocho, pero el límite actual es seis). Con una persona y 4 bots
   hay cinco jugadores, por lo que siempre hay un Malware.
4. Se asignan cinco misiones aleatorias de las estaciones definidas en el mapa.
5. Se inicializan posiciones, cuerpos, enfriamientos, sabotajes y temporizadores.
6. Se envía a cada jugador un evento privado `gameStart` con su propio rol. Los
   identificadores de los compañeros Malware solo se envían a los Malware.

La fase de partida actualiza el estado aproximadamente 15 veces por segundo.
El servidor filtra la lista de jugadores por destinatario: los jugadores vivos
no reciben las posiciones de los fantasmas; los fantasmas sí reciben la lista
completa.

### Condiciones de victoria

- **Defensores:** expulsan a todos los Malware, o completan todas las misiones
  del equipo.
- **Malware:** los Malware vivos igualan o superan a los Defensores vivos.
- En las partidas de prueba sin bots con menos de tres personas se utiliza la
  condición especial de victoria del servidor para esa partida.
- Un ransomware no detenido dentro de su temporizador termina la partida a
  favor del Malware.

### Bots de relleno

Para que una sola persona pueda jugar (y guardar su puntaje), `startGame` añade
4 jugadores virtuales con identificadores `bot-N`. No tienen socket: el servidor
los actualiza en el mismo bucle de 15 fps que el resto de la partida.

- Calculan rutas con BFS sobre una rejilla caminable del mapa y avanzan con
  `BOT_SPEED`.
- Los defensores van a sus misiones, reparan DDoS y toman las llaves A/B del
  ransomware.
- Los malware persiguen y infectan defensores cercanos y lanzan DDoS.
- Cualquier bot puede reportar un cuerpo cercano y convocar la reunión.
- En el quiz responden con probabilidad del 55 %; en la votación los malware
  atacan a un defensor y el resto suele saltar el voto.
- Sus tiempos de reacción tienen retardo aleatorio para que no parezcan
  instantáneos.

Al volver a la sala de espera o al empezar otra partida, los bots se eliminan.
`saveMatchScores` los incluye en la pantalla final, pero **no** los envía a
SQLite: el ranking solo conserva a las personas.

Las misiones de los Malware son falsas y no contribuyen al progreso colectivo.
Los infectados pasan a ser fantasmas: pueden seguir completando misiones, pero
no votan ni hablan con los jugadores vivos.

### Reuniones y sabotajes

Una reunión comienza al reportar un cuerpo o usar la alerta de emergencia.
Primero se responde una pregunta seleccionada de `server/quiz.js`; después se
abre la votación. Una respuesta correcta da peso doble al voto. Los empates y
la opción de saltar la votación no expulsan jugadores.

El Malware puede iniciar:

- **DDoS:** limita la visibilidad de los Defensores y se resuelve en la estación
  correspondiente.
- **Ransomware:** inicia un temporizador de 45 segundos. Se requieren dos
  jugadores vivos distintos sosteniendo simultáneamente las llaves A y B.

## 6. Protocolo Socket.IO

Los eventos que cambian el juego se validan en `server.js`; el navegador no es
la autoridad para roles, posiciones o resultados. En eventos de creación y
unión se usa un callback de confirmación.

### Cliente → servidor

| Evento | Uso |
|---|---|
| `createRoom` | Crear sala y registrar el primer jugador; confirma con código e ID |
| `joinRoom` | Entrar con código; confirma éxito o error |
| `leaveRoom` | Salir de la sala |
| `setVariant` | Cambiar accesorio del robot |
| `startGame` | Solicitar inicio como anfitrión |
| `backToLobby` | Reabrir sala finalizada como anfitrión |
| `move` | Enviar una posición deseada |
| `completeTask` | Informar que se completó una tarea cercana |
| `infect` | Solicitar infección de un objetivo |
| `report` / `emergency` | Reportar un cuerpo o convocar reunión |
| `sabotage` | Iniciar DDoS o ransomware |
| `fixDdos` / `holdKey` | Reparar DDoS o sostener/soltar una llave |
| `usePort` | Usar un puerto secreto como Malware |
| `quizAnswer` / `vote` | Responder la pregunta o registrar el voto |
| `chat` | Enviar mensaje en sala de espera o reunión |
| `devLogin` / `devLogout` | Autenticar o cerrar la sesión de desarrollador (solo modo prueba) |
| `devEnter` / `devAction` | Entrar directo a una partida de prueba o usar herramientas (requieren sesión) |

### Servidor → cliente

| Evento | Uso |
|---|---|
| `lobby`, `playerLeft` | Sincronizar la sala de espera y sus jugadores |
| `gameStart`, `state`, `resume` | Iniciar partida, actualizar mundo o volver de reunión |
| `teleport`, `fx` | Reconciliar posición y mostrar efectos visuales |
| `youWereInfected`, `gameOver` | Notificar infección propia o fin de partida (`gameOver` incluye `scores` con el puntaje de la partida) |
| `meetingStart`, `quizResult`, `votingStart`, `voted`, `meetingEnd` | Coordinar las fases de reunión |
| `sabotageStart`, `sabotageEnd`, `keysUpdate` | Sincronizar sabotajes y llaves |
| `chat`, `toast` | Mostrar mensajes o avisos |
| `config`, `devAuth` | Informar si el modo prueba está disponible y si la sesión de desarrollador fue aceptada |

El servidor puede rechazar silenciosamente acciones inválidas. Los errores
esperados al crear o unirse a una sala se devuelven en el callback; otras
notificaciones de rechazo se presentan como `toast` cuando corresponde.

## 7. Mapa y movimiento

[public/shared/map.js](./public/shared/map.js) es la fuente compartida de la
geometría. Define el nivel **2 — Sector Cuántico**, un mundo de `2400 × 1550`,
y el nivel **3 — Centro de Racks**, un mundo de `1600 × 1100`. Cada piso tiene
salas, pasillos y su propia validación de movimiento. El elevador del nivel 2
está en la Sala de Control; en el nivel 3, está en el Acceso de Servicio.
Acercarse y pulsar **E** (o el botón **Cambiar piso**) transporta al jugador al
portal de destino.

Las nueve estaciones, los puntos de sabotaje y los puertos siguen perteneciendo
al nivel 2. El nivel de racks es una zona explorable y decorativa: sus rutas
animadas representan tráfico de demostración y no muestran datos ni información
privada de jugadores. El servidor mantiene el piso actual de cada jugador y
solo distribuye posiciones y cuerpos a jugadores que están en el mismo piso.

`MAP.isWalkableOn(floorId, x, y, radius)` comprueba que las cuatro esquinas del
área del jugador estén en superficies transitables del piso indicado.
`MAP.isWalkable(x, y, radius)` conserva compatibilidad para el nivel 2. La
constante `MAP.SPEED` es `230` unidades del mundo por segundo.

El cliente predice el movimiento y lo envía cada ~50 ms mientras cambia de
posición. El servidor calcula un presupuesto de movimiento según el tiempo
transcurrido, verifica distancia y transitabilidad y, si el movimiento no es
válido, responde con `teleport` a la última posición aceptada. Los fantasmas
no usan las paredes del mapa, pero permanecen dentro de sus límites generales.

`main.js` dibuja el mundo, las salas, paquetes animados, estaciones, personajes,
cuerpos y minimapa. `style.css` proporciona el marco visual del HUD y las
pantallas.

## 8. Módulos del cliente

### `public/js/main.js`

Coordina el estado local, cuya fase puede ser `home`, `lobby`, `playing`,
`meeting`, `result` o `ended`. También:

- administra la conexión Socket.IO y los formularios del menú;
- usa menú **Rojo** para jugadores normales y **Pixel Art** para la sesión de
  desarrollador; no hay selector de estilos para elegir;
- mantiene la copia local de jugadores, tareas y estado de sabotaje;
- procesa teclas, joystick táctil y botones de acción;
- dibuja el mundo, HUD, minimapa y escenas de transición;
- anima jugadores remotos entre las posiciones recibidas;
- solicita al servidor completar las acciones de juego.

### `public/js/tasks.js`

Implementa los minijuegos y administra su ciclo de vida. Cada juego recibe un
callback de finalización. Los temporizadores y listeners asociados a una tarea
se registran para poder limpiarlos al cerrar el modal.

IDs de minijuego: `password`, `phishing`, `antivirus`, `updates`, `wifi`,
`firewall`, `twofa`, `backup`, `privacy`; para sabotajes, `ddos` y `key`.

### `public/js/content.js` y `server/quiz.js`

`content.js` contiene instrucciones, consejos y datos de minijuegos (por
ejemplo, remitentes de correo, archivos, escenarios Wi-Fi y reglas de firewall).
`quiz.js` contiene preguntas, opciones, respuesta correcta y explicación. La
respuesta correcta se mantiene en el servidor y no se incluye en el evento
inicial de la pregunta.

### `public/js/robots.js`

Dibuja los Bytebots en canvas, incluidos color, animaciones, expresiones,
accesorios, fantasmas y cuerpos. El servidor asigna el índice de accesorio; el
cliente solo se ocupa de representarlo.

### `public/js/fx.js`

Proporciona partículas, textos flotantes, temblor, confeti y fondo animado. La
intensidad de algunas animaciones se reduce si el sistema solicita
`prefers-reduced-motion`.

## 9. Validación y límites de seguridad

El servidor verifica el estado de sala, fase, rol, vida, distancias, cooldowns y
objetivos antes de aceptar las acciones sensibles. También valida el movimiento
contra velocidad y paredes. Los datos del chat se normalizan, limitan a 120
caracteres, filtran con una lista de palabras y tienen un intervalo mínimo
entre mensajes. Los fantasmas solo reciben mensajes de otros fantasmas.

Estas protecciones son parte de un juego educativo, no una plataforma con
autenticación de usuarios. Actualmente:

- el login es opcional; con Google el servidor verifica el ID token con las claves
  públicas de Google, valida emisor y audiencia, y guarda la sesión en una cookie
  HttpOnly firmada. Con Google Authenticator el servidor valida un código TOTP
  (RFC 6238) y guarda el secreto cifrado. El logout incrementa una versión de
  sesión para invalidar los tokens anteriores;
- los invitados se asocian al nombre del robot; las cuentas de Google se asocian a
  un identificador estable (`user:<id>`), por lo que el puntaje no depende de que
  el jugador escriba siempre el mismo nombre;
- el modo desarrollador exige `npm run prueba` y una sesión con usuario y
  contraseña (`user` / `1234` por defecto, configurables con `DEV_USER` y
  `DEV_PASS`); esa contraseña es débil y debe cambiarse si el servidor se expone;
- un reinicio del proceso desconecta jugadores y elimina las salas en curso
  (los puntajes ya guardados permanecen en SQLite);
- el servidor anuncia direcciones de red locales y no configura TLS;
- el filtrado de chat es sencillo y no sustituye moderación;
- el puerto debe exponerse de forma controlada si se juega fuera de la red local.

Se recomienda usar el juego en redes confiables y no publicar el servidor
directamente en Internet sin añadir controles de despliegue, transporte y
abuso adecuados.

## 10. Puntajes y base de datos SQLite

### 10.1 Reglas de puntaje

`server/scores.js` expone `scoreMatch({ winner, players })`, una función pura que
recibe el resultado final y devuelve la lista ordenada de jugadores con sus puntos
y el desglose de cada bonificación. Las reglas viven en `RULES`:

| Concepto | Puntos |
|---|---:|
| Participación | 10 |
| Misión completada (solo defensores) | 12 |
| Victoria defensor | 120 |
| Victoria malware | 150 |
| Seguir vivo al ganar | 30 |
| Respuesta correcta del quiz | 5 |
| Voto acertado que expulsa a un malware | 15 |
| Infección del malware | 25 |

Las misiones del malware son falsas y no puntúan. El desglose se envía al cliente
en `gameOver.scores.players[].breakdown` para mostrarlo en la pantalla final.

### 10.2 Esquema y guardado

`server/db.js` abre `datos/red-segura.db` con `better-sqlite3`, activa el modo WAL
y crea cuatro tablas:

- **`users`**: cuenta (`google_sub` único, `method` `google`/`totp`, `username`
  opcional único, correo, nombre, foto, secreto TOTP cifrado, confirmación,
  versión de sesión y fechas). `session_version` permite invalidar cookies al
  cerrar sesión y `totp_secret` se guarda cifrado con AES-256-GCM.
- **`players`**: acumulado por jugador o cuenta (`name_key`, nombre visible,
  `user_id` opcional, partidas, victorias, puntos totales, mejor partida, misiones
  y fechas).
- **`matches`**: una fila por partida (sala, ganador, motivo, número de jugadores,
  duración y fecha).
- **`match_players`**: detalle por jugador y partida (`user_id` opcional, rol, vida,
  misiones, quiz, infecciones, votos acertados, puntos y si ganó).

Las bases creadas con versiones anteriores se migran al arrancar: se agregan las
columnas `user_id`, `session_version`, `method`, `username`, `totp_secret` y
`totp_confirmed` si faltan.

`endGame()` llama a `saveMatchScores()`, que calcula los puntos y guarda todo en
una transacción. `room.scoreSaved` evita guardar dos veces la misma partida; las
salas con `devMode` y las partidas de prueba con menos de 3 jugadores (`room.small`)
se omiten para no contaminar el ranking. Si la base falla, el juego sigue
funcionando: el error se registra y `gameOver.scores.saved` es `false`.

### 10.3 Identidad

Hay dos tipos de identidad:

- **Invitado:** el ranking usa el nombre del robot normalizado a minúsculas
  (`name_key`). Dos invitados con el mismo nombre comparten acumulado.
- **Cuenta de Google o Google Authenticator:** al iniciar sesión, el servidor
  guarda `users` y usa la clave estable `user:<id>` en `players` y
  `match_players`. El nombre visible del robot puede cambiar entre partidas sin
  perder el acumulado. El panel del inicio muestra las estadísticas de la cuenta
  autenticada.

El login no es obligatorio y no hay contraseñas propias: la identidad la confirma
Google (token verificado) o la app Google Authenticator (código TOTP), y el
servidor la convierte en una cookie de sesión.

### 10.4 API REST de consulta

| Ruta | Respuesta |
|---|---|
| `GET /api/leaderboard?limit=10` | Mejores jugadores por puntos acumulados |
| `GET /api/players/:name` | Acumulado e historial reciente de un invitado |
| `GET /api/matches?limit=10` | Últimas partidas guardadas |
| `GET /api/health` | Estado, ruta y conteos de la base |
| `GET /api/auth/config` | Si Google está configurado y el Client ID público |
| `POST /api/auth/google` | Verifica el ID token, crea la cuenta y la cookie de sesión |
| `POST /api/auth/totp/register` | Crea una cuenta pendiente y devuelve QR, URI y secreto |
| `POST /api/auth/totp/confirm` | Verifica el primer código y abre la sesión |
| `POST /api/auth/totp/login` | Entra con usuario + código de 6 dígitos |
| `GET /api/auth/me` | Cuenta actual, acumulado e historial reciente |
| `POST /api/auth/logout` | Invalida la sesión en el servidor y borra la cookie |

El panel **🏆 Mejores puntajes** del inicio consume `/api/leaderboard` y se
actualiza al volver al menú o al terminar una partida. El panel de cuenta consume
`/api/auth/me`.

### 10.5 Configuración y pruebas

- `DB_FILE=/ruta/otra.db` cambia la ubicación de la base.
- `DB_DISABLED=1` desactiva el guardado (la API responde `enabled: false`).
- `GOOGLE_CLIENT_ID` activa el login; `GOOGLE_JWKS_URL` permite apuntar a un JWKS
  de prueba. `SESSION_SECRET`, `TOTP_KEY` y `COOKIE_SECURE=1` ajustan la cookie y
  el cifrado de los secretos de Authenticator.
- `npm run probar-puntajes` valida reglas, acumulados, ranking e historial usando
  una base temporal, sin tocar los datos reales.

## 11. Cómo extender el proyecto

| Cambio | Archivo recomendado |
|---|---|
| Mover salas, estaciones o puertos | `public/shared/map.js` |
| Cambiar límites, tiempos o reglas autoritativas | `server.js` |
| Ajustar los puntos que otorga cada acción | `server/scores.js` |
| Cambiar el esquema o las consultas del ranking | `server/db.js` |
| Añadir preguntas de reunión | `server/quiz.js` |
| Añadir o modificar contenido educativo | `public/js/content.js` |
| Crear un minijuego | `public/js/tasks.js` y su entrada de contenido |
| Modificar controles, HUD o presentación del mundo | `public/js/main.js` |
| Modificar personajes y accesorios | `public/js/robots.js` |
| Modificar efectos y fondo | `public/js/fx.js` |
| Cambiar estilos visuales | `public/css/style.css` |
| Cambiar pantallas o elementos de interfaz | `public/index.html` |

Al añadir una estación nueva, mantener sincronizados su ID en `MAP.STATIONS`,
`TASK_INFO` y `Tasks.GAMES`. El servidor selecciona tareas desde las claves del
mapa, y el cliente necesita los metadatos y la implementación del minijuego para
representarlas y completarlas.

## 12. Pruebas

Comandos disponibles:

```bash
npm run verificar-mapa     # geometría y accesibilidad del mapa
npm run probar-puntajes    # reglas de puntaje y base SQLite temporal
```

Además, para verificar una modificación de juego:

1. Ejecutar `npm install` si faltan dependencias.
2. Ejecutar `npm run prueba` para una sesión de desarrollo pequeña o `npm start`
   para comprobar el mínimo normal.
3. Abrir la dirección local en dos o más pestañas/dispositivos según el caso.
4. Probar crear/unirse a sala, transferencia de anfitrión, inicio, controles,
   misiones, muerte/reporte, pregunta, votación y condiciones de victoria.
5. Para cambios del mapa, verificar que las estaciones sean alcanzables y que
   cliente y servidor usen el mismo archivo compartido.

