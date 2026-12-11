// App Electron do ninjapunk: abre o jogo numa janela própria, sem navegador.
// - sobe o servidor embutido (mesmo de `npm run server`) servindo o jogo de dist/ e o multiplayer
//   local na porta 8787 (amigos na mesma rede entram por http://SEU-IP:8787/?mp);
// - o "Jogar online" usa o servidor público (Vercel), definido em online.json ou NP_ONLINE.
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
process.env.NP_DIST = join(root, 'dist');

function onlineServer() {
  if (process.env.NP_ONLINE) return process.env.NP_ONLINE;
  try {
    return JSON.parse(readFileSync(join(here, 'online.json'), 'utf8')).server || null;
  } catch {
    return null;
  }
}

let server = null;
async function startLocal() {
  const { startServer } = await import('../server/node.js');
  for (const port of [8787, 0]) {
    try {
      return await startServer({ port, quiet: true });
    } catch {
      /* porta ocupada: tenta outra */
    }
  }
  throw new Error('não foi possível abrir o servidor local');
}

async function createWindow() {
  server ??= await startLocal();
  const port = server.http.address().port;
  process.env.NP_SERVER_URL = onlineServer() ?? `ws://127.0.0.1:${port}/api/ws`;
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    backgroundColor: '#05030c',
    title: 'NinjaPunk',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      sandbox: false, // o preload lê process.env (servidor online)
    },
  });
  win.removeMenu();
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  // links externos (GitHub etc.) abrem no navegador
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      e.preventDefault();
    }
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
}

ipcMain.on('np:quit', () => app.quit());
ipcMain.on('np:fullscreen', (e, on) => BrowserWindow.fromWebContents(e.sender)?.setFullScreen(!!on));

app.whenReady().then(createWindow);
app.on('window-all-closed', async () => {
  await server?.close().catch(() => {});
  app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
