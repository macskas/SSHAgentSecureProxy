const quiet = () => {};

class HotkeyManager {
    constructor({ globalShortcut, backend, reason, createPortal, logger }) {
        this.globalShortcut = globalShortcut;
        this.backend = backend;
        this.createPortal = createPortal;
        this.logger = logger || { add: quiet };
        this.portal = null;
        this.conflicts = {};
        this.logger.add("info", `hotkeys: using ${this.describeBackend()} (${reason})`);
    }

    describeBackend() {
        return this.backend === "portal" ? "the xdg GlobalShortcuts portal" : "electron globalShortcut";
    }

    register(shortcuts) {
        const usable = shortcuts.filter((s) => s.accelerator);
        if (this.backend === "portal") {
            return this.registerPortal(usable);
        }
        return Promise.resolve(this.registerElectron(usable));
    }

    async registerPortal(shortcuts) {
        if (!this.portal) {
            this.portal = this.createPortal();
        }
        const result = await this.portal.register(shortcuts);
        if (result.unavailable && this.backend === "portal") {
            this.backend = "electron";
            this.logger.add("warn", `hotkeys: falling back to ${this.describeBackend()}, the portal is not available`);
            this.portal.close();
            this.portal = null;
            return this.registerElectron(shortcuts);
        }
        return result.ok;
    }

    registerElectron(shortcuts) {
        let any = false;
        for (const { accelerator, handler } of shortcuts) {
            if (this.globalShortcut.isRegistered(accelerator)) {
                any = true;
                continue;
            }
            if (this.globalShortcut.register(accelerator, handler)) {
                delete this.conflicts[accelerator];
                any = true;
                continue;
            }
            if (!this.conflicts.hasOwnProperty(accelerator)) {
                this.conflicts[accelerator] = true;
                this.logger.add("warn", `cannot grab the ${accelerator} hotkey, another application is holding it`);
            }
        }
        return any;
    }

    unregister() {
        if (this.portal) {
            this.portal.unregister();
        }
        if (this.backend === "electron") {
            this.globalShortcut.unregisterAll();
        }
        this.conflicts = {};
    }

    close() {
        this.unregister();
        if (this.portal) {
            this.portal.close();
            this.portal = null;
        }
    }
}

module.exports = HotkeyManager;
