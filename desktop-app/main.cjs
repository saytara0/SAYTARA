const { app, BrowserWindow, shell } = require("electron");

const DASHBOARD_URL = "https://saytara-production-0f7c16c2.up.railway.app/dashboard";

app.setName("SAYTARA CONTROL");

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 650,
    title: "SAYTARA CONTROL",
    backgroundColor: "#0b0b12",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const target = new URL(url);
    const allowed = new URL(DASHBOARD_URL);
    if (target.origin !== allowed.origin) {
      event.preventDefault();
      if (target.protocol === "https:" || target.protocol === "http:") {
        shell.openExternal(url);
      }
    }
  });

  win.loadURL(DASHBOARD_URL);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
