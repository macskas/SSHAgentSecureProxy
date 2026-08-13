const { autoUpdater } = require('electron-updater');
const { app } = require('electron');
const globalEvents = require('../globalEvents');

autoUpdater.autoDownload = false;

const myUpdater = new (function () {
    const self = this;

    const errorMessage = function (err) {
        return err == null ? "unknown" : (err.message || err.toString());
    }

    const updaterUnavailableReason = function () {
        if (!app.isPackaged) {
            return "autoupdate needs a packaged build. This instance runs from a source checkout " +
                "(npm start), so electron-updater skips the check. Use the AppImage/dmg release " +
                "to update, or set autoUpdater.forceDevUpdateConfig with dev-app-update.yml to test it here.";
        }
        if (process.platform === 'linux' && !process.env.APPIMAGE) {
            return "autoupdate on linux only works from the AppImage release. This build is unpacked, " +
                "so electron-updater has no APPIMAGE path to replace.";
        }
        return false;
    }

    this.downloadUpdate = function (token) {
        const unavailable = updaterUnavailableReason();
        if (unavailable) {
            globalEvents.emit("autoupdater.error", unavailable);
            return;
        }
        autoUpdater.downloadUpdate(token).catch((err) => {
            globalEvents.emit("autoupdater.error", errorMessage(err));
        });
    }

    this.checkForUpdates = function () {
        const unavailable = updaterUnavailableReason();
        if (unavailable) {
            globalEvents.emit("autoupdater.error", unavailable);
            return;
        }
        autoUpdater.checkForUpdates().catch((err) => {
            globalEvents.emit("autoupdater.error", errorMessage(err));
        });
    }

    this.upgrade = function () {
        setImmediate(() => autoUpdater.quitAndInstall());
    }

    const _init = function () {
        autoUpdater.on('error', (error) => {
            globalEvents.emit("autoupdater.error", errorMessage(error));
        });

        autoUpdater.on('checking-for-update', () => {
            globalEvents.emit("autoupdater.checking-for-update");
        });

        // updateInfo
        autoUpdater.on('update-available', (availableVersion) => {
            globalEvents.emit("autoupdater.update-available", availableVersion);
        });

        autoUpdater.on('update-cancelled', () => {
            globalEvents.emit("autoupdater.update-cancelled");
        });

        // updateInfo

        autoUpdater.on('update-not-available', (availableVersion) => {
            globalEvents.emit("autoupdater.update-not-available", availableVersion);
        });

        // updateInfo
        autoUpdater.on('update-downloaded', (availableVersion) => {
            globalEvents.emit("autoupdater.update-downloaded", availableVersion);
        });

        autoUpdater.on('download-progress', (info) => {
            globalEvents.emit('autoupdater.download-progress', info);
        });
    }

    _init();
});

module.exports = myUpdater;