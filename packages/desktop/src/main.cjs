const { app, BrowserWindow, net, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../../app/dist');
const origin = 'ophion://app/';

protocol.registerSchemesAsPrivileged([{
  scheme: 'ophion',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}]);

const openWindow = () => {
  const window = new BrowserWindow({
    width: 1000,
    height: 720,
    title: 'ophion',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  return window.loadURL(origin);
};

app.whenReady().then(() => {
  protocol.handle('ophion', (request) => {
    const url = new URL(request.url);
    const pathname = decodeURIComponent(url.pathname);
    const requested = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    const file =
      requested.startsWith(root + path.sep) && fs.existsSync(requested) && fs.statSync(requested).isFile()
        ? requested
        : path.join(root, 'index.html');
    if (url.host !== 'app') {
      return new Response(null, { status: 404 });
    }
    return net.fetch(pathToFileURL(file).href);
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
  return openWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
