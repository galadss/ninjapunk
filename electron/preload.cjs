// Ponte mínima para a página: servidor online e ações da janela (Sair, tela cheia).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__NP_SERVER', process.env.NP_SERVER_URL || null);
contextBridge.exposeInMainWorld('__NP_LOBBY', process.env.NP_LOBBY_URL || null);
contextBridge.exposeInMainWorld('__NP_ELECTRON', {
  quit: () => ipcRenderer.send('np:quit'),
  fullscreen: (on) => ipcRenderer.send('np:fullscreen', on),
});
