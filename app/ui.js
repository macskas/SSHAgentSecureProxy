'use strict'

const { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, globalShortcut, shell } = require('electron');
const path = require('path');
const os = require('os');
const appPackage = require('../package.json');
const UserSettings = require('./settings/usersettings');
const url = require('url');
const pendingRequests = require('./ssh-agent/pendingRequests');
const myNotification = require('./ui/Notification');
const myTray = require('./ui/Tray');
const SSHLocks = require('./ui/SSHModesLockAndBypass');
const myLogger = require('./logger');
const SSHAgentServer = require('./ssh-agent/SSHAgentServer');
const SSHStats = require('./ssh-agent/SSHStats');
const globalEvents = require('./globalEvents');
const SSHKeylisterCient = require('./ssh-agent/SSHKeylisterClient');
const AutoUpdater = require('./ui/AutoUpdater');
const { installShutdownHandlers } = require('./shutdownSignals');
const { chooseHotkeyBackend } = require('./hotkeys/hotkeyBackend');
const HotkeyManager = require('./hotkeys/HotkeyManager');
const PortalShortcuts = require('./hotkeys/PortalShortcuts');
const { ensureDesktopEntry } = require('./ui/desktopEntry');
const { notificationActions, runNotificationAction } = require('./ui/notificationActions');
const { openBypassPrompt } = require('./ui/BypassPrompt');
const { displayField } = require('./ui/displayField');
const { themeSource } = require('./ui/themeSource');

const appTitle = "SSHAuthorizationAgent";
if (!app) {
    console.log("Electron is not available. You have to start your script with electron if you want to use it.");
    return false;
}
app.commandLine.appendSwitch("disable-http-cache", '-autoplay-policy', 'no-user-gesture-required');

let mainWindow = null;
let hotkeys = null;

const createHotkeys = function () {
    const { backend, reason } = chooseHotkeyBackend({
        platform: process.platform,
        env: process.env,
        ozonePlatform: app.commandLine.getSwitchValue("ozone-platform"),
        ozonePlatformHint: app.commandLine.getSwitchValue("ozone-platform-hint"),
        electronVersion: process.versions.electron,
        setting: UserSettings.get("controls.hotkey_backend", "auto"),
    });
    return new HotkeyManager({
        globalShortcut,
        backend,
        reason,
        logger: myLogger,
        createPortal: () => new PortalShortcuts({
            createBus: () => require('dbus-native').sessionBus(),
            logger: myLogger,
        }),
    });
}

const remote_send = function (...args) {
    if (!mainWindow || !mainWindow.webContents)
        return false;
    mainWindow.webContents.send(...args);
}

const themeState = () => ({ theme: themeSource(UserSettings.get("ui.theme", "system")), dark: nativeTheme.shouldUseDarkColors });
const windowBackground = () => (nativeTheme.shouldUseDarkColors ? "#1b1e24" : "#ffffff");

ipcMain.on("ui.theme.request", function (event) {
    event.reply("ui.theme.response", themeState());
});

ipcMain.on("ui.theme.set", function (event, theme) {
    if (UserSettings.set("ui.theme", theme)[0] === 1) {
        nativeTheme.themeSource = theme;
    }
    event.reply("ui.theme.response", themeState());
});

ipcMain.on("settings.save.request", function (event, save_list) {
    let response = [];
    for (let i=0; i<save_list.length; i++) {
        if (save_list[i].restore_default) {
            response.push( {
                key: save_list[i].key,
                ret: UserSettings.restore_default(save_list[i].key),
            } );
        } else {
            response.push( {
                key: save_list[i].key,
                ret: UserSettings.set(save_list[i].key, save_list[i].new)
            } );
        }
    }
    event.reply("settings.save.response", response);
    event.reply("settings.update", UserSettings.getAll());
});

ipcMain.on("settings.request", function (event, arg) {
    event.reply("settings.response", UserSettings.getAll());
});

ipcMain.on("stats.request", function (event, arg) {
    event.reply("stats.update", SSHStats.getAll());
});

ipcMain.on("logs.request", function (event, arg) {
    event.reply("logs.response", myLogger.getAll());
});

ipcMain.on("pendingRequests.request", function (event, arg) {
    event.reply("pendingRequests.response", pendingRequests.getPendingRequests());
});

ipcMain.on("pendingRequests.accept", function (event, client_id, request_id) {
    pendingRequests.acceptManual(client_id, request_id);
    event.reply("pendingRequests.response", pendingRequests.getPendingRequests());
});

ipcMain.on("pendingRequests.deny", function (event, client_id, request_id) {
    pendingRequests.denyManual(client_id, request_id);
    event.reply("pendingRequests.response", pendingRequests.getPendingRequests());
});

ipcMain.on("pendingRequests.accept.all", function (event) {
    pendingRequests.acceptAllManual();
    event.reply("pendingRequests.response", pendingRequests.getPendingRequests());
});

ipcMain.on("pendingRequests.deny.all", function (event) {
    pendingRequests.denyAllManual();
    event.reply("pendingRequests.response", pendingRequests.getPendingRequests());
});

ipcMain.on("stats.keys.request", function (event, arg) {
    event.reply("stats.keys.response", SSHStats.getKeys());
});

ipcMain.on("ssh-agent.stop", function () {
    SSHAgentServer.stop();
});

ipcMain.on("ssh-agent.start", function () {
    SSHAgentServer.start();
});

ipcMain.on("dashboard.controls.request", function () {
    const accept_seconds_settings = UserSettings.get("dashboard.accept_seconds");

    remote_send("dashboard.controls.response", SSHLocks.getLockMode(), accept_seconds_settings);
});

ipcMain.on("remote-agent.test", function (event, remote_path) {
    let tmp_remote_socket_path = SSHAgentServer.getRemoteSocketPath();
    if (remote_path && remote_path.length) {
        tmp_remote_socket_path = remote_path;
    }
    if (!tmp_remote_socket_path.match(/^\//)) {
        remote_send("remote-agent.test.response", tmp_remote_socket_path, false, "Invalid path");
        return false;
    }

    const rClient = new SSHKeylisterCient(tmp_remote_socket_path, 3);
    rClient.on("success", function (extra_info) {
        remote_send("remote-agent.test.response", tmp_remote_socket_path, true, extra_info);
    }).on("error", function (err) {
        remote_send("remote-agent.test.response", tmp_remote_socket_path, false, err);
    });

    rClient.test();
});

ipcMain.on("dashboard.controls.mode.change", function (event, arg1, arg2) {
    if (arg1 === "bypass-temp") {
        SSHLocks.setTempBypass(arg2);
    } else if (arg1 === "default") {
        SSHLocks.setManualMode(false);
    } else {
        SSHLocks.setManualMode(arg1);
    }
});

ipcMain.on("about.info.request", function (event) {
    const userinfo = os.userInfo();
    event.reply("about.info.response", {
        version: app.getVersion(),
        packaged: app.isPackaged ? "packaged build" : "source checkout",
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        platform: `${os.type()} ${os.release()} ${process.arch}`,
        user: `${userinfo.username} (uid ${userinfo.uid})`,
        agent_socket: SSHAgentServer.getClientSocketPath() || "not listening",
        upstream_socket: SSHAgentServer.getRemoteSocketPath() || "-",
        settings_file: path.join(app.getPath("userData"), "default.json"),
        homepage: appPackage.homepage,
        author: appPackage.author && appPackage.author.name ? appPackage.author.name : "-",
        license: appPackage.license
    });
});

ipcMain.on("about.open-homepage", function (event) {
    shell.openExternal(appPackage.homepage).catch((err) => {
        myLogger.add("warn", `cannot open ${appPackage.homepage}: ${err.message}`);
    });
});

ipcMain.on("about.check-for-updates", function (event) {
    AutoUpdater.checkForUpdates();
});

ipcMain.on("about.download-update", function (event) {
    AutoUpdater.downloadUpdate();
});

ipcMain.on("about.upgrade", function (event) {
    AutoUpdater.upgrade();
});

app.setName(appTitle)
app.disableHardwareAcceleration()
app.whenReady().then(() => {
    const gotTheLock = app.requestSingleInstanceLock()
    if (!gotTheLock) {
        app.quit()
        return false;
    }
    let isAppQuitting = false;
    let resizeTimer = false;

    UserSettings.setUserDataPath("default", app.getPath("userData"));
    nativeTheme.themeSource = themeSource(UserSettings.get("ui.theme", "system"));
    nativeTheme.on("updated", function () {
        if (mainWindow) {
            mainWindow.setBackgroundColor(windowBackground());
        }
        remote_send("ui.theme.response", themeState());
    });
    hotkeys = createHotkeys();
    if (process.platform === "linux" && process.env.APPIMAGE && UserSettings.get("desktop.create_entry", 1)) {
        try {
            const entry = ensureDesktopEntry({
                appImage: process.env.APPIMAGE,
                iconFile: path.join(__dirname, "resources/agent-icon-default.png"),
            });
            if (entry.status === "created" || entry.status === "updated") {
                myLogger.add("info", `desktop entry ${entry.status}: ${entry.file}`);
            } else if (entry.status === "foreign") {
                myLogger.add("info", `desktop entry left alone, it was not written by this app: ${entry.file}`);
            }
        } catch (e) {
            myLogger.add("warn", `cannot write the desktop entry (${e.message})`);
        }
    }
    const image = nativeImage.createFromPath(path.join(__dirname, "resources/agent-icon-default.png"));

    let first_run = UserSettings.get("app.first_run", 0);

    mainWindow = new BrowserWindow({
        width: UserSettings.get("window.width"),
        height: UserSettings.get("window.height"),
        backgroundColor: windowBackground(),
        title: appTitle,
        icon: image,
        show: false,
        frame: true,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            defaultEncoding: 'UTF-8'
        }
    });
    myTray.setMainWindow(mainWindow);

    mainWindow.setIcon(image.resize({ width: 64, height: 64 }));

    if (process.platform === 'darwin') {
        app.dock.setIcon(image);
    }

    mainWindow.loadURL(url.format({
        pathname: path.join(__dirname, 'resources/index.html'),
        protocol: 'file:',
        slashes: true
    }));
    if (process.env.APP_ENV === "dev") {
        mainWindow.webContents.openDevTools()
    } else {
        if (!first_run) {
            mainWindow.hide();
        } else {
            UserSettings.set("app.first_run", 0);
        }
    }

    mainWindow.onbeforeunload = (e) => {
        // Prevent Command-R from unloading the window contents.
        e.returnValue = false
    }

    mainWindow.on("restore", function () {

    });

    mainWindow.on('resize', () => {
        if (resizeTimer) {
            clearTimeout(resizeTimer);
            resizeTimer = false;
        }
        resizeTimer = setTimeout(function () {
            let { width, height } = mainWindow.getBounds();
            UserSettings.set("window.width", width);
            UserSettings.set("window.height", height);
            resizeTimer = false;
        }, 500);
        // The event doesn't pass us the window size, so we call the `getBounds` method which returns an object with
        // the height, width, and x and y coordinates.
        // Now that we have them, save them using the `set` method.

        //usersettings.set('windowBounds', { width, height });
        //UserSettings.save_lazy();
    });

    mainWindow.once('ready-to-show', () => {
        mainWindow.setMenu(null)
        mainWindow.show()
        remote_send("ssh-agent.state.response", SSHAgentServer.isRunning());
        remote_send("about.version", app.getVersion());

        if (process.env.APP_MENU) {
            remote_send("renderMenu", process.env.APP_MENU);
        }

        new SSHKeylisterCient(UserSettings.get("agent.remote_path"), 1)
            .on("error", function (err) {
                myLogger.add("warn", `remote agent is not reachable: ${err.message}`);
            })
            .test()
    })

    mainWindow.on('close', function (evt) {
        if (!isAppQuitting) {
            evt.preventDefault();
            mainWindow.hide();
        }
    });
    mainWindow.on('closed', function () {
        mainWindow = null
        //mainWindow.hide();
    })

    globalEvents.on("usersettings.saved", function() {
        remote_send("settings.saved");
    });

    globalEvents.on("sshagentserver.state-change", function (state) {
        remote_send("ssh-agent.state.response", SSHAgentServer.isRunning());
    });

    app.on("register-shortcuts", function() {
        hotkeys.register([
            {
                id: "approve_last",
                accelerator: UserSettings.get("controls.approve_last", false),
                description: UserSettings.getMeta("controls.approve_last").description,
                handler: () => pendingRequests.acceptLastManual(),
            },
            {
                id: "approve_all",
                accelerator: UserSettings.get("controls.approve_all", false),
                description: UserSettings.getMeta("controls.approve_all").description,
                handler: () => pendingRequests.acceptAllManual(),
            },
        ]);
    });

    app.on("unregister-shortcuts", function() {
        hotkeys.unregister();
    });

    app.on("before-quit", function () {
        isAppQuitting = true;
    });
    const showMainWindow = function () {
        if (!mainWindow) {
            return;
        }
        if (mainWindow.isMinimized()) {
            mainWindow.restore();
        }
        mainWindow.show();
        mainWindow.focus();
    }

    app.on('second-instance', showMainWindow);
    app.on('activate', showMainWindow);
    myTray.setShowWindow(showMainWindow);

    const NOTIFICATION_BATCH_MAX_MS = 2000;
    let notification_batch = [];
    let notification_batch_timer = false;
    let notification_batch_started = 0;

    const flushNotificationBatch = function () {
        notification_batch_timer = false;
        notification_batch_started = 0;
        const batch = notification_batch.filter((b) => pendingRequests.isPending(b.ref.client_id, b.ref.request_id));
        notification_batch = [];
        if (!batch.length) {
            return false;
        }
        const refs = batch.map((b) => b.ref);
        const options = { requests: refs };
        if (UserSettings.get("notification.actions", 1)) {
            options.actions = notificationActions(refs.length);
            options.onAction = function (action) {
                const count = runNotificationAction(action, refs, pendingRequests);
                myLogger.add("debug", `notification button "${action}" decided ${count} sign request(s)`);
            };
        }
        if (batch.length === 1) {
            myNotification.show(batch[0].title, batch[0].message, image, options);
            return true;
        }
        const pending_total = pendingRequests.getRequestCount();
        myNotification.show(`SSHAgent: ${batch.length} sign-requests`,
            `${batch[0].message} +${batch.length-1} more (${pending_total} pending)`, image, options);
        return true;
    }

    const queueNotification = function (ref, title, message) {
        notification_batch.push({ ref: ref, title: title, message: message });
        const coalesce_ms = parseInt(UserSettings.get("notification.coalesce_ms", 0));
        if (isNaN(coalesce_ms) || coalesce_ms <= 0) {
            flushNotificationBatch();
            return true;
        }
        const now = new Date().getTime();
        if (notification_batch_timer) {
            clearTimeout(notification_batch_timer);
            notification_batch_timer = false;
        } else {
            notification_batch_started = now;
        }
        const time_left = NOTIFICATION_BATCH_MAX_MS - (now - notification_batch_started);
        if (time_left <= 0) {
            flushNotificationBatch();
            return true;
        }
        notification_batch_timer = setTimeout(flushNotificationBatch, Math.min(coalesce_ms, time_left));
        return true;
    }

    globalEvents.on("pendingRequests.new", function (connection_id, info, request_id) {
        app.emit("register-shortcuts");
        let NOTIFICATION_TITLE;
        let NOTIFICATION_MESSAGE;
        let keyName = SSHStats.getKeyCommentByFingerprint(info.fingerprint);
        if (keyName === false) {
            keyName = info.fingerprint;
        } else {
            keyName = path.basename(keyName);
        }

        if (info.username) {
            NOTIFICATION_TITLE = `SSHAgent sign-request (${displayField(info.service)})`;
            const host = info.host_label ? `, host: ${info.host_label}` : "";
            NOTIFICATION_MESSAGE = `user: ${displayField(info.username)}${host}, alg: ${displayField(info.pkalg)}, key: ${keyName}`;
        } else {
            NOTIFICATION_TITLE = "SSHAgent sign-request (non-ssh)";
            NOTIFICATION_MESSAGE = `key: ${keyName}`;
        }
        queueNotification({ client_id: connection_id, request_id: request_id }, NOTIFICATION_TITLE, NOTIFICATION_MESSAGE);
    });

    globalEvents.on("pendingRequests.changed", function (count) {
        myTray.setPendingRequests(pendingRequests.getPendingRequests().map((req) => ({ client_id: req.client_id, request_id: req.request_id })));
        myTray.setPendingCount(count);
        app.setBadgeCount(count);
        myNotification.closeResolved((ref) => pendingRequests.isPending(ref.client_id, ref.request_id));
        remote_send("pendingRequests.response", pendingRequests.getPendingRequests());
    });

    globalEvents.on("tray.bypassPrompt", function () {
        openBypassPrompt({
            icon: image,
            onSubmit: function (seconds) {
                myLogger.add("info", `temporary bypass for ${seconds}s, entered in the tray`);
                globalEvents.emit("tray.SSHModes", "bypass-temp", seconds);
            },
        });
    });

    globalEvents.on("tray.pendingRequests", function (action, ids) {
        const count = runNotificationAction(action, ids, pendingRequests);
        myLogger.add("debug", `tray menu "${action}" decided ${count} sign request(s)`);
    });

    globalEvents.on("pendingRequests.empty", function () {
        app.emit("unregister-shortcuts");
        remote_send("pendingRequests.response", []);
    });

    globalEvents.on("stats.keys.updated", function () {
        remote_send("stats.keys.response", SSHStats.getKeys());
    });

    globalEvents.on("sshlock.mode.update", function () {
        const accept_seconds_settings = UserSettings.get("dashboard.accept_seconds");
        remote_send("dashboard.controls.response", SSHLocks.getLockMode(), accept_seconds_settings);

        if (SSHLocks.isBlocked()) {
            pendingRequests.denyAllManual();
        } else if (SSHLocks.isBypass()) {
            pendingRequests.acceptAllManual();
        }

    });

    globalEvents.on("stats.events.updated", function () {
        remote_send("stats.update", SSHStats.getAll());
    });

    globalEvents.on("notification.click", showMainWindow);

    let notification_failure_logged = false;
    globalEvents.on("notification.failed", function (error) {
        if (!notification_failure_logged) {
            notification_failure_logged = true;
            const hint = process.platform === "darwin" ? " (macOS shows notifications only for signed builds)" : "";
            myLogger.add("warn", `cannot show notifications: ${error}${hint}; the window opens for new sign requests instead`);
        }
        showMainWindow();
    });

    globalEvents.on("notification.play.newMessage", function () {
        remote_send("play.newMessage");
    });


    globalEvents.on("autoupdater.update-available", function (availableVersion) {
        remote_send("about.update", "update-available", availableVersion);
    });

    globalEvents.on("autoupdater.checking-for-update", function () {
        remote_send("about.update", "checking-for-update");
    });

    globalEvents.on("autoupdater.download-progress", function (info) {
        remote_send("about.update", "download-progress", info);
    });

    globalEvents.on("autoupdater.update-not-available", function (availableVersion) {
        remote_send("about.update", "update-not-available", availableVersion);
    });

    globalEvents.on("autoupdater.update-downloaded", function (availableVersion) {
        remote_send("about.update", "update-downloaded", availableVersion);
    });

    globalEvents.on("autoupdater.error", function (errorString) {
        remote_send("about.update", "error",errorString);
    });

    //AutoUpdater.checkForUpdates();
})

app.on('window-all-closed', () => {
    console.log("all.closed();");
})

app.on('will-quit', () => {
    SSHAgentServer.shutdown();
    if (hotkeys) {
        hotkeys.close();
    } else {
        globalShortcut.unregisterAll();
    }
});

installShutdownHandlers({
    cleanup: () => SSHAgentServer.shutdown(),
    quit: () => {
        app.quit();
        setTimeout(() => app.exit(0), 3000).unref();
    }
});


module.exports = app;