# 🛡️ Red Segura

Juego multijugador 2D en el navegador, tipo *Among Us*, para aprender ciberseguridad.
Los **Defensores** hacen tareas de seguridad (contraseñas, phishing, virus, actualizaciones…) y uno o dos jugadores son el **Malware**, que infecta a los demás y sabotea la red.

Consulta la [documentación técnica](./DOCUMENTACION_TECNICA.md) para conocer la arquitectura, los eventos Socket.IO, las reglas del servidor y cómo extender el proyecto.

---

## ▶️ Cómo encenderlo

1. Instala **Node.js** (versión LTS) desde https://nodejs.org
2. Haz doble clic en **`INICIAR.bat`**
   (la primera vez instala lo necesario y luego abre el juego en el navegador).

O desde una terminal en esta carpeta:

```bash
npm install      # solo la primera vez
npm start        # partida normal (3+ jugadores, o 1 persona contra 4 bots)
npm run prueba   # modo prueba con herramientas de desarrollador
```

Luego abre **http://localhost:3000**

### Cuenta de Google y puntajes por cuenta
El juego funciona sin cuenta (modo invitado), pero si un jugador entra con
**Google**, sus partidas quedan asociadas a esa cuenta en SQLite y puede ver su
acumulado en el inicio. El registro es automático la primera vez que inicia
sesión.

Para activarlo necesitas un **Client ID de Google**:

1. Entra a https://console.cloud.google.com/apis/credentials
2. Crea un proyecto y luego **Crear credenciales → ID de cliente de OAuth**.
3. Elige **Aplicación web**.
4. En **Orígenes de JavaScript autorizados** agrega:
   - `http://localhost:3000`
   - Si publicas el juego, agrega también tu dominio **HTTPS**.
5. Copia el Client ID y crea un archivo `.env` en esta carpeta:

```bash
# .env
GOOGLE_CLIENT_ID=1234567890-abc123.apps.googleusercontent.com
SESSION_SECRET=una-clave-larga-y-aleatoria
```

También puedes copiar `.env.example` y completar los valores. Reinicia el
servidor después de guardar el archivo.

> Google solo permite el botón de inicio de sesión en `localhost` o en dominios
> **HTTPS**. Para jugar desde celulares por la red Wi‑Fi con login de Google
> necesitas publicar el juego con HTTPS (por ejemplo en Render).

### Google Authenticator (código de 6 dígitos, sin Client ID)
También puedes crear una cuenta local usando la app **Google Authenticator**
(o Authy). No necesita Client ID de Google ni conexión a Google Cloud:

1. En el inicio abre **🔐 Entrar con Google Authenticator**.
2. Pulsa **¿Primera vez? Crear cuenta con Authenticator**.
3. Escribe un usuario, por ejemplo `ana_2026`.
4. Escanea el **código QR** con Google Authenticator.
5. Escribe el código de 6 dígitos que aparece en la app y pulsa
   **Confirmar y entrar**.

Después puedes volver a entrar con tu **usuario + el código actual** de la app.
El puntaje de cada partida se guarda en SQLite asociado a esa cuenta, igual que
con Google.

> El secreto TOTP se guarda cifrado en la base de datos. No hay contraseña ni
> recuperación: si pierdes el teléfono o borras la cuenta de Authenticator,
> perderás el acceso a esa cuenta.

### Modo desarrollador (entrar directo al juego)
Con `npm run prueba` aparece en el inicio una caja verde **🧪 modo desarrollador**.
Primero hay que iniciar sesión:

- **Usuario:** `user`
- **Contraseña:** `1234`

Después elige **🛡️ Defensor** u **🦠 Malware** y entras a la partida sin crear
sala ni pulsar "Iniciar partida". Puedes marcar *empezar con DDoS*, *empezar en
Racks* o *misiones completadas*. Dentro del juego, el panel **🧪 DEV** (arriba a
la derecha) permite lanzar/parar ataques, cambiar de piso y completar tareas al
instante.

El login se valida en el servidor; sin sesión iniciada, las herramientas no
funcionan aunque se intente enviar la orden desde la consola del navegador. Tras
5 intentos fallidos se bloquea un minuto.

Al iniciar sesión de desarrollador, el menú cambia automáticamente al estilo
**Pixel Art**. Ese estilo es exclusivo de la sesión DEV: los jugadores normales
usan siempre el menú **Rojo** y ya no hay selector de estilos. Al cerrar la
sesión, el menú vuelve a Rojo.

Puedes cambiar las credenciales al arrancar:

```bash
DEV_USER=profesor DEV_PASS=otraClave npm run prueba
```

Este modo solo existe con `npm run prueba`; con `npm start` no aparece.

### Jugar con tus compañeros (misma red Wi‑Fi del colegio)
Al encender el servidor, la consola muestra una línea como:

```
En la misma red:     http://192.168.1.25:3000
```

Tus compañeros abren **esa dirección** en su navegador (PC, tablet o celular).
Si Windows pregunta por el firewall, dale **Permitir acceso**.

### Para probar solo en tu PC
Puedes abrir varias pestañas del navegador (o una normal y otra en modo incógnito), cada una es un jugador. También puedes **jugar solo**: si eres la única persona en la sala, el botón de arranque dice **🤖 Jugar solo con 4 bots** y la partida se completa automáticamente con 4 Bytebots controlados por el servidor.

Los bots se mueven, completan misiones, reportan cuerpos, reparan sabotajes, responden el quiz y votan. Juegan con las mismas reglas que una persona, pero **no se guardan en la base de datos ni en el ranking**: solo cuenta tu puntaje.

---

## 🤖 Los Bytebots
Los personajes son robots propios: cabeza-pantalla con ojos de píxel que parpadean, núcleo brillante en el pecho y propulsor en vez de piernas. Hay 6 accesorios (antena, doble antena, hélice, radar, cresta y audífonos): **en la sala de espera, toca tu robot para cambiarlo**. El malware ve a los suyos con ojos rojos.

## 🎮 Cómo se juega

| Rol | Objetivo |
|---|---|
| 🛡️ Defensor | Completar todas las tareas **o** expulsar al malware en una votación |
| 🦠 Malware | Infectar hasta que queden tantos malware como defensores **o** que el ransomware no se detenga a tiempo |

**Controles:** WASD / flechas para moverse · **E** usar · **R** reportar · **Q** infectar · **V** puerto. En celular aparece un joystick y botones.

- **Reuniones:** al reportar a un infectado o pulsar el botón **ALERTA** de Recepción. Primero sale una **pregunta de ciberseguridad**: quien acierta tiene **voto doble** ⭐. Luego chatean y votan.
- **Fantasmas:** los infectados siguen haciendo tareas, pero no votan ni hablan con los vivos.
- **Sabotajes del malware:**
  - 🌊 **DDoS:** los defensores casi no ven. Se arregla en la Sala de Servidores bloqueando tráfico falso.
  - 🔒 **Ransomware:** 45 s para que **dos personas** usen a la vez las llaves A (Base de Datos) y B (Nube).
- **Puertos abiertos 🕳️:** atajos que solo usa el malware (como las ventilaciones).

### Tareas (conceptos del curso)
| Tarea | Concepto | Sala |
|---|---|---|
| 🔑 Contraseña fuerte | Contraseñas seguras | Servidores |
| 🦠 Escanear archivos | Virus / malware, dobles extensiones | Servidores |
| 🎣 ¿Real o phishing? | Phishing / ingeniería social | Correo |
| 📶 Wi‑Fi seguro | Redes públicas y falsas | Torre Wi‑Fi |
| 🧱 Firewall | Cortafuegos, fuerza bruta, spyware | Torre Wi‑Fi |
| 🕵️ ¿Qué se puede compartir? | Privacidad / datos personales | Base de Datos |
| 🔄 Actualizaciones | Exploits y parches | Laboratorio |
| 🔐 Verificación en dos pasos | 2FA | Laboratorio |
| 💾 Copia de seguridad | Backups contra ransomware | Nube y Backups |

---

## 🏆 Puntajes y ranking (base de datos SQL)

Al terminar cada partida, el servidor calcula los puntos de cada robot y los guarda
en una base de datos **SQLite** local: `datos/red-segura.db`. No hay que instalar ni
configurar un servidor aparte. En la pantalla de inicio aparece el panel
**🏆 Mejores puntajes** con el acumulado de todos los jugadores, y al final de la
partida se muestra cuánto ganó cada uno.

Si el jugador entró con **Google**, el puntaje se guarda con el identificador de
su cuenta y aparece en su panel personal (`partidas`, `victorias` y `puntos`). Los
invitados siguen sumando al ranking por el nombre de su robot.

### Cómo se suman los puntos

| Acción | Puntos |
|---|---:|
| Terminar la partida | +10 |
| Cada misión completada (defensores) | +12 |
| Ganar como defensor | +120 |
| Ganar como malware | +150 |
| Seguir vivo y ganar | +30 |
| Cada respuesta correcta del quiz | +5 |
| Votar a un malware que sale expulsado | +15 |
| Cada infección del malware | +25 |

El ranking ordena por **puntos acumulados**; en caso de empate, por victorias.
Solo se guardan las partidas reales de **3 a 6 personas**; las del **modo
desarrollador** y las de prueba con 1–2 personas sin bots no se guardan. En una
partida en solitario contra bots, la base guarda únicamente a la persona: los
bots aparecen en la pantalla final, pero no suman al ranking.

### Consultar los datos

- En el juego: panel del inicio, o al final de cada partida.
- Por HTTP:
  - `GET /api/leaderboard?limit=10` → mejores jugadores.
  - `GET /api/players/Andrey` → historial de un jugador.
  - `GET /api/matches?limit=10` → últimas partidas.
  - `GET /api/health` → estado de la base de datos.
  - `GET /api/auth/config` → si el login con Google está configurado.
  - `GET /api/auth/me` → cuenta y puntajes acumulados de la sesión actual.
  - `POST /api/auth/google` → verifica el token de Google y crea la sesión.
  - `POST /api/auth/totp/register` → genera el QR de Google Authenticator.
  - `POST /api/auth/totp/confirm` → confirma el primer código y abre la sesión.
  - `POST /api/auth/totp/login` → entra con usuario + código de 6 dígitos.
  - `POST /api/auth/logout` → cierra la sesión en el servidor.
- Con cualquier cliente SQL (DB Browser for SQLite, DBeaver, `sqlite3`):

```bash
sqlite3 datos/red-segura.db "SELECT name, total_points, wins, games FROM players ORDER BY total_points DESC;"
```

### Empezar de cero o mover la base

- Borra `datos/red-segura.db` (y sus archivos `-wal`/`-shm`) con el servidor apagado.
- Usa otra ruta con la variable de entorno `DB_FILE=/ruta/puntajes.db npm start`.
- Desactiva el guardado con `DB_DISABLED=1 npm start`.

Comprueba la lógica y la base con:

```bash
npm run probar-puntajes
```

---

## 📁 Estructura

```
juegociber/
├── server.js            ← servidor (salas, roles, reglas, votos)
├── server/
│   ├── quiz.js          ← preguntas de las reuniones (con respuestas)
│   ├── scores.js        ← reglas de puntaje (función pura y testeable)
│   ├── auth.js          ← verificación de Google y sesión con cookie
│   └── db.js            ← conexión SQLite, tablas y consultas del ranking
├── datos/
│   └── red-segura.db    ← base de datos de puntajes (se crea sola)
├── .env.example         ← plantilla de configuración (Google, puerto, DEV)
├── scripts/
│   ├── verificar-mapa.js
│   └── probar-puntajes.js
├── public/
│   ├── index.html       ← pantallas del juego
│   ├── css/style.css    ← estilos
│   ├── shared/map.js    ← mapa (lo usan servidor y navegador)
│   └── js/
│       ├── content.js   ← textos educativos: correos, archivos, redes Wi‑Fi…
│       ├── tasks.js     ← minijuegos de cada tarea
│       ├── robots.js    ← los Bytebots (personajes dibujados con código)
│       ├── fx.js        ← partículas, confeti, temblor y fondo animado
│       └── main.js      ← movimiento, dibujo, red, reuniones
└── INICIAR.bat          ← encender con doble clic (Windows)
```

### Cambios fáciles
- **Agregar preguntas:** `server/quiz.js`
- **Agregar correos, archivos, redes, etc.:** `public/js/content.js`
- **Cambiar tiempos** (enfriamiento, duración de votos…): arriba de `server.js`
- **Mover salas o estaciones:** `public/shared/map.js`

### 🔒 Ciberseguridad dentro del propio juego (para explicar en clase)
- El **servidor es el árbitro**: valida distancias, velocidad y paredes, así nadie puede hacer trampa modificando el navegador.
- Los roles son secretos: cada jugador solo recibe **su** rol.
- Las respuestas del quiz **solo están en el servidor**.
- Los jugadores vivos no reciben la posición de los fantasmas.
- El chat filtra groserías y escapa el texto (evita inyección de HTML/XSS).
- El login con Google se verifica en el servidor contra las claves públicas de Google; la sesión va en una cookie **HttpOnly** firmada y el logout la invalida en el servidor.
- El login con **Google Authenticator** valida códigos TOTP en el servidor y guarda el secreto cifrado en SQLite.
- Las herramientas **DEV** exigen una sesión de desarrollador validada en el servidor.

---

## 🌐 Publicarlo en internet (opcional)
Sube la carpeta a GitHub y créalo como **Web Service** en https://render.com (plan gratis):
- Build command: `npm install`
- Start command: `npm start`

Render te da un enlace público para jugar desde cualquier casa.

Para que el login con Google funcione en Render, agrega en **Environment**:

- `GOOGLE_CLIENT_ID` = tu Client ID
- `SESSION_SECRET` = una clave larga y aleatoria
- `COOKIE_SECURE=1`

Y en Google Cloud autoriza el dominio HTTPS de Render como origen de JavaScript.
