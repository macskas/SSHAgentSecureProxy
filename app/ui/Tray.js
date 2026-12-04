const { Tray, nativeImage, app, Menu} = require('electron');
const path = require('path');
const UserSettings = require("../settings/usersettings");
const globalEvents = require('../globalEvents');
const { trayPendingItems } = require('./trayPendingItems');
const { createCoalescer } = require('./coalescer');


const myTray = new (function () {
    const self = this;
    let tray = null;
    let mainWindow = null;
    let showWindow = null;
    let sshlock_mode = "default";
    let autoapprove_active = false;
    let pending_count = 0;
    let tray_mode = false;
    let tray_icon_key = false;
    let menu_pending_key = null;
    let pending_requests = [];
    const menuRebuild = createCoalescer({ quietMs: 400, maxMs: 2000, run: () => self.updateTrayMenu() });

    const tray_size = process.platform === 'darwin' ? [ 24, 24 ] : [ 128, 128 ];

    const image = nativeImage.createFromPath(path.join(__dirname, "../resources/agent-icon-default.png")).resize({ width: tray_size[0], height: tray_size[1] });
    const image_new = nativeImage.createFromPath(path.join(__dirname, "../resources/agent-icon-redmarker.png")).resize({ width: tray_size[0], height: tray_size[1] });
    const image_textgreen = nativeImage.createFromPath(path.join(__dirname, "../resources/agent-icon-textgreen.png")).resize({ width: tray_size[0], height: tray_size[1] });
    const image_textred = nativeImage.createFromPath(path.join(__dirname, "../resources/agent-icon-textred.png")).resize({ width: tray_size[0], height: tray_size[1] });

    const MAX_COUNTED_ICON = 9;

    const images = {
        "default": image,
        "pending": image_new,
        "bypass": image_textgreen,
        "blocked": image_textred
    };

    const loadIcon = function (name) {
        try {
            const loaded = nativeImage.createFromPath(path.join(__dirname, `../resources/${name}`));
            if (loaded.isEmpty()) {
                return false;
            }
            return loaded.resize({ width: tray_size[0], height: tray_size[1] });
        } catch (e) {
            return false;
        }
    }

    const images_pending = (function () {
        let loaded = {};
        for (let i=1; i<=MAX_COUNTED_ICON; i++) {
            loaded[i.toString()] = loadIcon(`agent-icon-pending-${i}.png`);
        }
        loaded["more"] = loadIcon("agent-icon-pending-more.png");
        return loaded;
    })();

    this.getIconKey = function (mode, state) {
        if (mode !== "pending") {
            return mode;
        }
        const lState = typeof state === "object" ? state : { pending: pending_count, count_on_icon: UserSettings.get("tray.pending_count_on_icon", 1) };
        if (lState.count_on_icon !== 1) {
            return "pending";
        }
        return `pending:${lState.pending > MAX_COUNTED_ICON ? "more" : lState.pending}`;
    }

    const imageForKey = function (icon_key) {
        if (icon_key.indexOf("pending:") !== 0) {
            return images[icon_key];
        }
        return images_pending[icon_key.substring("pending:".length)] || images["pending"];
    }

    this.getTrayMode = function (state) {
        const lState = typeof state === "object" ? state : { pending: pending_count, lock_mode: sshlock_mode, autoapprove: autoapprove_active };
        if (lState.pending > 0) {
            return "pending";
        }
        if (lState.lock_mode === "blocked") {
            return "blocked";
        }
        if (lState.lock_mode === "bypass" || lState.autoapprove) {
            return "bypass";
        }
        return "default";
    }

    const applyTrayState = function () {
        const wanted_mode = self.getTrayMode();
        const wanted_icon_key = self.getIconKey(wanted_mode);
        if (wanted_icon_key !== tray_icon_key) {
            tray.setImage(imageForKey(wanted_icon_key));
            tray_icon_key = wanted_icon_key;
            tray_mode = wanted_mode;
        }
        tray.setToolTip(pending_count > 0 ? `pending sign-requests: ${pending_count}` : "SSH agent ui");
        const pending_key = pending_requests.map((r) => `${r.client_id}:${r.request_id}`).join(",");
        if (menu_pending_key === null) {
            menu_pending_key = pending_key;
            menuRebuild.flush();
        } else if (menu_pending_key !== pending_key) {
            menu_pending_key = pending_key;
            menuRebuild.poke();
        }
    }

    this.setPendingRequests = function (requests) {
        pending_requests = Array.isArray(requests) ? requests : [];
        if (tray) {
            applyTrayState();
        }
        return this;
    }

    this.setPendingCount = function (count) {
        pending_count = typeof count === "number" && count > 0 ? count : 0;
        if (tray) {
            applyTrayState();
        }
        return this;
    }

    globalEvents.on("usersettings.modified.dashboard.accept_seconds", function () {
        self.updateTrayMenu();
    });

    globalEvents.on("usersettings.modified.tray.pending_count_on_icon", function () {
        if (tray) {
            applyTrayState();
        }
    });

    this.updateTrayMenu = function () {
        const accept_seconds = UserSettings.get("dashboard.accept_seconds", "");
        let accept_seconds_list = [];
        if (accept_seconds && accept_seconds.length > 1 && typeof accept_seconds === "string") {
            const acsplit = accept_seconds.split(/\s+/);
            for (let i=0; i<acsplit.length; i++) {
                const tmpInt = parseInt(acsplit[i]);
                accept_seconds_list.push(tmpInt);
            }
            accept_seconds_list.sort(function (a, b) { return a-b });
        }

        let menuItems = [];
        menuItems.push({
            label: 'show',
            click: () => {
                if (showWindow) {
                    showWindow();
                }
            }
        });
        menuItems.push({
            type: "separator"
        });
        menuItems.push(...trayPendingItems(pending_requests, function (action, ids) {
            globalEvents.emit("tray.pendingRequests", action, ids);
        }));
        menuItems.push({
            label: 'mode: default',
            click: () => {
                globalEvents.emit("tray.SSHModes", "setManualMode", false);
                //SSHModes.setManualMode(false);
            }
        });
        menuItems.push({
            label: 'mode: block',
            click: () => {
                globalEvents.emit("tray.SSHModes", "setManualMode", "blocked");
            }
        });
        menuItems.push({
            label: 'mode: bypass',
            click: () => {
                globalEvents.emit("tray.SSHModes", "setManualMode", "bypass");
            }
        });
        menuItems.push({
            type: "separator"
        });

        for (let i = 0; i < accept_seconds_list.length; i++) {
            menuItems.push({
                label: `tmp: bypass (${accept_seconds_list[i]}s)`,
                click: () => {
                    globalEvents.emit("tray.SSHModes", "bypass-temp", accept_seconds_list[i]);
                }
            });
        }
        menuItems.push({
            label: 'tmp: bypass (custom…)',
            click: () => {
                globalEvents.emit("tray.bypassPrompt");
            }
        });
        menuItems.push({
            type: "separator"
        });

        menuItems.push({
            label: 'quit',
            click: () => {
                app.quit();
            }
        });

        menuItems.push({
            enabled: false,
            label: 'version: '+app.getVersion()
        });

        const trayMenu = Menu.buildFromTemplate(menuItems);
        tray.setContextMenu(trayMenu);
    }

    const _init = function () {
        tray = new Tray(image);

        tray_mode = "default";
        tray_icon_key = "default";
        applyTrayState();

        globalEvents.on("sshlock.mode.update", function (mode, extra) {
            sshlock_mode = mode;
            applyTrayState();
        });

        globalEvents.on("pendingRequests.autoapprove.enabled", function () {
            autoapprove_active = true;
            applyTrayState();
        });

        globalEvents.on("pendingRequests.autoapprove.disabled", function () {
            autoapprove_active = false;
            applyTrayState();
        });
    }


    this.setShowWindow = function (fn) {
        showWindow = fn;
        return this;
    }

    this.setMainWindow = function (mw) {
        mainWindow = mw;
        return this;
    }

    app.whenReady().then(() => {
        _init();
    });
})();

module.exports = myTray;
