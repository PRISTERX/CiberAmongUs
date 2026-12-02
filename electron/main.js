// ============================================================
//  RED SEGURA - Aplicación de escritorio (Electron)
//  Arranca el mismo servidor del juego en 127.0.0.1, abre una
//  ventana y guarda la base de datos en la carpeta del usuario.
// ============================================================
'use strict';

const path = require('path');
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');

// El servidor detecta este modo para mostrar la dirección de red
// y para no depender de un archivo .env externo.
process.env.RS_DESKTOP = '1';

// El nombre define la carpeta de datos: %APPDATA%/Red Segura (Windows),
// ~/.config/Red Segura (Linux) o ~/Library/Application Support (macOS).
app.setName('Red Segura');
app.setAppUserModelId('com.redsegura.juego');

let mainWindow = null;
let gameServer = null;
let gamePort = 0;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(bootDesktop).catch((err) => {
    dialog.showErrorBox('Red Segura no pudo iniciar', String(err && err.message ? err.message : err));
    app.quit();
  });

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', () => {
    if (gameServer) gameServer.close();
  });
}

function dataFile(name) {
  return path.join(app.getPath('userData'), name);
}

async function bootDesktop() {
  // La base SQLite y las claves de sesión viven en la carpeta del usuario,
  // no dentro del .exe (que puede ser de solo lectura).
  process.env.DB_FILE = dataFile('red-segura.db');

  // Servidor del juego. Preferimos el puerto 3000 para que las direcciones
  // de la red sean estables; si está ocupado, usamos otro automáticamente.
  const Game = require('../server.js');
  gameServer = Game.server;
  for (const candidate of [3000, 3100, 3200, 0]) {
    try {
      gamePort = await Game.start(candidate);
      break;
    } catch (err) {
      if (err.code !== 'EADDRINUSE' || candidate === 0) throw err;
    }
  }

  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#08061f',
    title: 'Red Segura',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  // F11 pantalla completa; el resto de atajos de edición se mantienen.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    }
  });

  // Google necesita su ventana emergente dentro de la app para devolver el
  // token; el resto de enlaces externos se abren en el navegador del sistema.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/([a-z0-9-]+\.)*google(usercontent)?\.com(\/|$)/i.test(url)) {
      return { action: 'allow' };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL('http://127.0.0.1:' + gamePort + '/');

  if (!app.isPackaged) mainWindow.webContents.openDevTools({ mode: 'detach' });
}
