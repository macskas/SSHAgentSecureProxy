const crypto = require("crypto");
const { acceleratorToXdgTrigger } = require("./xdgTrigger");

const PORTAL_NAME = "org.freedesktop.portal.Desktop";
const PORTAL_PATH = "/org/freedesktop/portal/desktop";
const SHORTCUTS_IFACE = "org.freedesktop.portal.GlobalShortcuts";
const REQUEST_IFACE = "org.freedesktop.portal.Request";
const SESSION_IFACE = "org.freedesktop.portal.Session";
const PROPERTIES_IFACE = "org.freedesktop.DBus.Properties";

const RESPONSE_SUCCESS = 0;
const RESPONSE_CANCELLED = 1;

const quiet = () => {};

class PortalShortcuts {
    constructor({ createBus, logger }) {
        this.createBus = createBus;
        this.logger = logger || { add: quiet };
        this.bus = null;
        this.version = null;
        this.active = null;
        this.declined = new Set();
        this.closing = new Set();
        this.tokenSeq = 0;
        this.tokenPrefix = crypto.randomBytes(4).toString("hex");
    }

    log(level, message) {
        this.logger.add(level, `portal shortcuts: ${message}`);
    }

    connect() {
        if (this.bus) {
            return this.bus;
        }
        const bus = this.createBus();
        const dropped = () => {
            if (this.bus === bus) {
                this.bus = null;
                this.version = null;
                this.active = null;
            }
        };
        bus.connection.on("error", (err) => {
            this.log("warn", `session bus error (${err.message})`);
            dropped();
        });
        bus.connection.on("end", dropped);
        bus.connection.on("close", dropped);
        bus.connection.on("handlerError", (err) => this.log("error", `shortcut handler failed (${err.message})`));
        bus.signals.on(bus.mangle(PORTAL_PATH, SHORTCUTS_IFACE, "Activated"), (body) => this.onActivated(bus, body));
        this.bus = bus;
        this.activatedMatch = bus.addMatch(`type='signal',sender='${PORTAL_NAME}',interface='${SHORTCUTS_IFACE}',member='Activated',path='${PORTAL_PATH}'`);
        return bus;
    }

    onActivated(bus, body) {
        const [sessionHandle, shortcutId] = body || [];
        const active = this.active;
        if (bus !== this.bus || !active || active.sessionPath !== sessionHandle) {
            return;
        }
        const shortcut = active.shortcuts.find((s) => s.id === shortcutId);
        if (shortcut) {
            shortcut.handler();
        }
    }

    async getVersion() {
        if (this.version !== null) {
            return this.version;
        }
        try {
            const bus = this.connect();
            await this.activatedMatch;
            const version = await bus.invoke({
                destination: PORTAL_NAME,
                path: PORTAL_PATH,
                interface: PROPERTIES_IFACE,
                member: "Get",
                signature: "ss",
                body: [SHORTCUTS_IFACE, "version"],
            }, { timeout: 10000 });
            this.version = Number(version) || 0;
        } catch (e) {
            this.log("info", `the GlobalShortcuts portal is not available (${e.message})`);
            this.version = 0;
        }
        return this.version;
    }

    nextToken() {
        this.tokenSeq += 1;
        return `sshproxy_${this.tokenPrefix}_${this.tokenSeq}`;
    }

    async request(member, signature, args, options = {}) {
        const bus = this.connect();
        const token = this.nextToken();
        const sender = bus.name.replace(/^:/, "").replace(/\./g, "_");
        const requestPath = `${PORTAL_PATH}/request/${sender}/${token}`;
        const rule = `type='signal',interface='${REQUEST_IFACE}',member='Response',path='${requestPath}'`;
        const key = bus.mangle(requestPath, REQUEST_IFACE, "Response");

        let onResponse;
        const response = new Promise((resolve) => {
            onResponse = (body) => resolve({ code: body[0], results: body[1] || {} });
        });
        bus.signals.on(key, onResponse);
        try {
            await bus.addMatch(rule);
            await bus.invoke({
                destination: PORTAL_NAME,
                path: PORTAL_PATH,
                interface: SHORTCUTS_IFACE,
                member,
                signature: `${signature}a{sv}`,
                body: [...args, { ...options, handle_token: token }],
            }, { timeout: 10000 });
            return await response;
        } finally {
            bus.signals.off(key, onResponse);
            bus.removeMatch(rule).then(quiet, quiet);
        }
    }

    closeSession(sessionPath) {
        const bus = this.bus;
        if (!bus || !sessionPath) {
            return Promise.resolve();
        }
        const closing = bus.invoke({
            destination: PORTAL_NAME,
            path: sessionPath,
            interface: SESSION_IFACE,
            member: "Close",
        }, { timeout: 10000 }).then(quiet, (e) => this.log("debug", `closing ${sessionPath} failed (${e.message})`));
        this.closing.add(closing);
        closing.finally(() => this.closing.delete(closing));
        return closing;
    }

    static keyOf(shortcuts) {
        return JSON.stringify(shortcuts.map((s) => [s.id, s.trigger]));
    }

    register(shortcuts) {
        const list = shortcuts.map((s) => ({ ...s, trigger: acceleratorToXdgTrigger(s.accelerator) }));
        const key = PortalShortcuts.keyOf(list);
        if (this.active && this.active.key === key) {
            return this.active.promise;
        }
        if (this.declined.has(key)) {
            return Promise.resolve({ ok: false, declined: true });
        }
        this.unregister();
        const active = { key, shortcuts: list, sessionPath: null };
        this.active = active;
        active.promise = this.open(active).then((result) => {
            if (!result.ok && this.active === active) {
                this.active = null;
            }
            return result;
        }, (e) => {
            if (this.active === active) {
                this.active = null;
            }
            this.log("error", `binding the shortcuts failed (${e.message})`);
            return { ok: false, error: e };
        });
        return active.promise;
    }

    async open(active) {
        const version = await this.getVersion();
        if (!version) {
            return { ok: false, unavailable: true };
        }
        const stale = () => this.active !== active;

        const created = await this.request("CreateSession", "", [], { session_handle_token: this.nextToken() });
        if (created.code !== RESPONSE_SUCCESS || !created.results.session_handle) {
            throw new Error(`CreateSession answered ${created.code}`);
        }
        active.sessionPath = String(created.results.session_handle);
        if (stale()) {
            this.closeSession(active.sessionPath);
            return { ok: false, cancelled: true };
        }

        const ids = active.shortcuts.map((s) => s.id);
        const listed = await this.request("ListShortcuts", "o", [active.sessionPath]);
        if (stale()) {
            return { ok: false, cancelled: true };
        }
        const listedIds = listed.code === RESPONSE_SUCCESS ? (listed.results.shortcuts || []).map(([id]) => id) : [];
        if (version < 2 && ids.every((id) => listedIds.includes(id))) {
            return { ok: true, bound: ids, missing: [] };
        }

        const shortcuts = active.shortcuts.map((s) => {
            const props = { description: s.description || s.id };
            if (s.trigger) {
                props.preferred_trigger = s.trigger;
            }
            return [s.id, props];
        });
        const bound = await this.request("BindShortcuts", "oa(sa{sv})s", [active.sessionPath, shortcuts, ""]);
        if (stale()) {
            return { ok: false, cancelled: true };
        }
        if (bound.code === RESPONSE_CANCELLED) {
            this.declined.add(active.key);
            this.closeSession(active.sessionPath);
            this.log("warn", "the shortcut dialog was cancelled, the hotkeys stay off until they are changed or the app restarts");
            return { ok: false, declined: true };
        }
        if (bound.code !== RESPONSE_SUCCESS) {
            this.closeSession(active.sessionPath);
            throw new Error(`BindShortcuts answered ${bound.code}`);
        }
        const boundIds = (bound.results.shortcuts || []).map(([id]) => id);
        const missing = ids.filter((id) => !boundIds.includes(id));
        if (missing.length) {
            this.log("warn", `no key is assigned to ${missing.join(", ")}`);
        }
        return { ok: true, bound: ids.filter((id) => boundIds.includes(id)), missing };
    }

    unregister() {
        const active = this.active;
        this.active = null;
        return active ? this.closeSession(active.sessionPath) : Promise.resolve();
    }

    async close() {
        this.unregister();
        await Promise.all(this.closing);
        const bus = this.bus;
        this.bus = null;
        if (bus) {
            await bus.close().catch(quiet);
        }
    }
}

module.exports = PortalShortcuts;
