const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const HotkeyManager = require('../app/hotkeys/HotkeyManager');

const fakeGlobalShortcut = ({ taken = [] } = {}) => {
    const registered = new Map();
    return {
        registered,
        taken: new Set(taken),
        isRegistered: (accelerator) => registered.has(accelerator),
        register(accelerator, handler) {
            if (this.taken.has(accelerator)) {
                return false;
            }
            registered.set(accelerator, handler);
            return true;
        },
        unregisterAll: () => registered.clear(),
    };
};

const fakePortal = (results) => {
    const portal = {
        registers: 0,
        unregisters: 0,
        closed: false,
        register: async () => {
            portal.registers += 1;
            return results.shift();
        },
        unregister: () => { portal.unregisters += 1; },
        close: () => { portal.closed = true; },
    };
    return portal;
};

describe('hotkey manager', () => {
    let logs;
    let shortcuts;
    const logger = { add: (level, message) => logs.push([level, message]) };

    beforeEach(() => {
        logs = [];
        shortcuts = [
            { id: 'approve_last', accelerator: 'F3', handler: () => {} },
            { id: 'approve_all', accelerator: 'Control+Shift+F3', handler: () => {} },
        ];
    });

    it('logs which backend it uses and why', () => {
        new HotkeyManager({ globalShortcut: fakeGlobalShortcut(), backend: 'portal', reason: 'because', logger });
        assert.deepEqual(logs, [['info', 'hotkeys: using the xdg GlobalShortcuts portal (because)']]);
    });

    describe('electron backend', () => {
        it('grabs every configured key and skips empty ones', async () => {
            const gs = fakeGlobalShortcut();
            const hk = new HotkeyManager({ globalShortcut: gs, backend: 'electron', reason: '', logger });
            shortcuts.push({ id: 'none', accelerator: false, handler: () => {} });
            assert.equal(await hk.register(shortcuts), true);
            assert.deepEqual([...gs.registered.keys()], ['F3', 'Control+Shift+F3']);
        });

        it('reports a key held by another application once, and grabs it when it is free', async () => {
            const gs = fakeGlobalShortcut({ taken: ['F3'] });
            const hk = new HotkeyManager({ globalShortcut: gs, backend: 'electron', reason: '', logger });
            await hk.register(shortcuts);
            await hk.register(shortcuts);
            assert.equal(logs.filter(([level]) => level === 'warn').length, 1);

            gs.taken.clear();
            await hk.register(shortcuts);
            assert.ok(gs.registered.has('F3'));
        });

        it('lets go of every key on unregister', async () => {
            const gs = fakeGlobalShortcut();
            const hk = new HotkeyManager({ globalShortcut: gs, backend: 'electron', reason: '', logger });
            await hk.register(shortcuts);
            hk.unregister();
            assert.equal(gs.registered.size, 0);
        });
    });

    describe('portal backend', () => {
        it('hands the shortcuts to the portal and leaves electron alone', async () => {
            const gs = fakeGlobalShortcut();
            const portal = fakePortal([{ ok: true }]);
            const hk = new HotkeyManager({ globalShortcut: gs, backend: 'portal', reason: '', logger, createPortal: () => portal });
            assert.equal(await hk.register(shortcuts), true);
            assert.equal(portal.registers, 1);
            assert.equal(gs.registered.size, 0);

            gs.unregisterAll = () => assert.fail('electron was touched on the portal backend');
            hk.unregister();
            assert.equal(portal.unregisters, 1);
        });

        it('falls back to electron for good when the portal is not available', async () => {
            const gs = fakeGlobalShortcut();
            const portal = fakePortal([{ ok: false, unavailable: true }]);
            let created = 0;
            const hk = new HotkeyManager({ globalShortcut: gs, backend: 'portal', reason: '', logger, createPortal: () => { created += 1; return portal; } });

            assert.equal(await hk.register(shortcuts), true);
            assert.equal(hk.backend, 'electron');
            assert.equal(portal.closed, true);
            assert.ok(gs.registered.has('F3'));
            assert.ok(logs.some(([level, message]) => level === 'warn' && /falling back/.test(message)));

            hk.unregister();
            await hk.register(shortcuts);
            assert.equal(created, 1);
        });

        it('does not fall back when the user declined the dialog', async () => {
            const gs = fakeGlobalShortcut();
            const portal = fakePortal([{ ok: false, declined: true }]);
            const hk = new HotkeyManager({ globalShortcut: gs, backend: 'portal', reason: '', logger, createPortal: () => portal });
            assert.equal(await hk.register(shortcuts), false);
            assert.equal(hk.backend, 'portal');
            assert.equal(gs.registered.size, 0);
        });

        it('closes the portal on quit', async () => {
            const portal = fakePortal([{ ok: true }]);
            const hk = new HotkeyManager({ globalShortcut: fakeGlobalShortcut(), backend: 'portal', reason: '', logger, createPortal: () => portal });
            await hk.register(shortcuts);
            hk.close();
            assert.equal(portal.closed, true);
        });
    });
});
