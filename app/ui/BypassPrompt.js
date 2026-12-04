const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const path = require('path');
const { parseBypassSeconds } = require('./bypassSeconds');

let promptWindow = null;
let submitHandler = null;

ipcMain.handle("bypass-prompt.submit", function (event, value) {
    if (!promptWindow || event.sender !== promptWindow.webContents) {
        return { ok: false, error: "the prompt is closed" };
    }
    const result = parseBypassSeconds(value);
    if (result.ok) {
        const handler = submitHandler;
        submitHandler = null;
        promptWindow.close();
        if (handler) {
            handler(result.seconds);
        }
    }
    return result;
});

ipcMain.on("bypass-prompt.cancel", function (event) {
    if (promptWindow && event.sender === promptWindow.webContents) {
        promptWindow.close();
    }
});

const openBypassPrompt = function ({ icon, onSubmit }) {
    submitHandler = onSubmit;
    if (promptWindow) {
        if (process.platform === "darwin") {
            app.focus({ steal: true });
        }
        promptWindow.show();
        promptWindow.focus();
        return promptWindow;
    }
    promptWindow = new BrowserWindow({
        width: 380,
        height: 200,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        show: false,
        title: "Temporary bypass",
        icon: icon,
        backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1e24" : "#ffffff",
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
        },
    });
    promptWindow.setMenu(null);
    // ready-to-show never fires for this app's windows on Wayland
    promptWindow.webContents.once("did-finish-load", function () {
        if (promptWindow) {
            if (process.platform === "darwin") {
                app.focus({ steal: true });
            }
            promptWindow.show();
            promptWindow.focus();
        }
    });
    promptWindow.on("closed", function () {
        promptWindow = null;
        submitHandler = null;
    });
    promptWindow.loadFile(path.join(__dirname, "../resources/bypass-prompt.html"));
    return promptWindow;
}

module.exports = { openBypassPrompt };
