const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { haveDbusDaemon, startBus, startFakePortal, waitFor } = require('./helpers/fakePortal');
const PortalShortcuts = require('../app/hotkeys/PortalShortcuts');

const settle = () => new Promise((r) => setTimeout(r, 100));

describe('xdg GlobalShortcuts portal client', { skip: !haveDbusDaemon && 'dbus-daemon not installed', timeout: 60000 }, () => {
    let bus;
    let portal;
    let client;
    let hits;
    let logs;

    const defaults = () => [
        { id: 'approve_last', accelerator: 'F3', description: 'Approve last sign request', handler: () => hits.push('last') },
        { id: 'approve_all', accelerator: 'Control+Shift+F3', description: 'Approve all pending sign request', handler: () => hits.push('all') },
    ];

    const newClient = () => new PortalShortcuts({
        createBus: bus.connect,
        logger: { add: (level, message) => logs.push([level, message]) },
    });

    before(async () => {
        bus = await startBus();
    });

    after(async () => {
        await bus?.stop();
    });

    beforeEach(async () => {
        hits = [];
        logs = [];
        portal = await startFakePortal(bus);
        client = newClient();
    });

    afterEach(async () => {
        await client.close();
        await portal.stop();
    });

    it('binds F3 and Ctrl+Shift+F3 as two shortcuts with their own ids and triggers', async () => {
        const result = await client.register(defaults());
        assert.deepEqual(result, { ok: true, bound: ['approve_last', 'approve_all'], missing: [] });

        const [, , shortcuts] = portal.calls.find(([m]) => m === 'BindShortcuts');
        assert.deepEqual(shortcuts, [
            ['approve_last', { description: 'Approve last sign request', preferred_trigger: 'F3' }],
            ['approve_all', { description: 'Approve all pending sign request', preferred_trigger: 'CTRL+SHIFT+F3' }],
        ]);
    });

    it('runs the handler of the shortcut that was activated', async () => {
        await client.register(defaults());
        const [session] = portal.openSessions();

        portal.activate(session.path, 'approve_all');
        await waitFor(() => hits.length === 1);
        portal.activate(session.path, 'approve_last');
        await waitFor(() => hits.length === 2);
        assert.deepEqual(hits, ['all', 'last']);
    });

    it('ignores activations of another session and of unknown ids', async () => {
        await client.register(defaults());
        const [session] = portal.openSessions();

        portal.activate('/org/freedesktop/portal/desktop/session/1_99/other', 'approve_last');
        portal.activate(session.path, 'no_such_shortcut');
        await settle();
        assert.deepEqual(hits, []);
    });

    it('closes the session on unregister and stops reacting to it', async () => {
        await client.register(defaults());
        const [session] = portal.openSessions();

        client.unregister();
        await waitFor(() => session.closed);
        portal.activate(session.path, 'approve_last');
        await settle();
        assert.deepEqual(hits, []);
    });

    it('keeps one session while the same shortcuts are registered again', async () => {
        await client.register(defaults());
        await client.register(defaults());
        await Promise.all([client.register(defaults()), client.register(defaults())]);
        assert.equal(portal.count('CreateSession'), 1);
        assert.equal(portal.count('BindShortcuts'), 1);
    });

    it('opens a new session for every pending round, like the electron path', async () => {
        await client.register(defaults());
        client.unregister();
        await client.register(defaults());
        assert.equal(portal.count('CreateSession'), 2);
        await waitFor(() => portal.openSessions().length === 1);
    });

    it('rebinds when a hotkey setting changes', async () => {
        await client.register(defaults());
        const changed = defaults();
        changed[0].accelerator = 'Control+Alt+1';
        await client.register(changed);

        assert.equal(portal.count('BindShortcuts'), 2);
        const [, , shortcuts] = portal.calls.filter(([m]) => m === 'BindShortcuts')[1];
        assert.equal(shortcuts[0][1].preferred_trigger, 'CTRL+ALT+1');
        await waitFor(() => portal.openSessions().length === 1);
    });

    it('leaves out a shortcut whose setting is empty and omits an unknown trigger', async () => {
        const list = defaults();
        list[1].accelerator = 'Control+Shift+NoSuchKey';
        await client.register(list);
        const [, , shortcuts] = portal.calls.find(([m]) => m === 'BindShortcuts');
        assert.deepEqual(shortcuts[1], ['approve_all', { description: 'Approve all pending sign request' }]);
    });

    it('skips the bind on a version 1 portal that already lists every shortcut', async () => {
        await portal.stop();
        portal = await startFakePortal(bus, { version: 1 });
        portal.stored = [['approve_last', {}], ['approve_all', {}]];

        const result = await client.register(defaults());
        assert.equal(result.ok, true);
        assert.equal(portal.count('BindShortcuts'), 0);

        const [session] = portal.openSessions();
        portal.activate(session.path, 'approve_last');
        await waitFor(() => hits.length === 1);
    });

    it('binds on a version 2 portal even when every shortcut is listed', async () => {
        portal.stored = [['approve_last', {}], ['approve_all', {}]];
        await client.register(defaults());
        assert.equal(portal.count('BindShortcuts'), 1);
    });

    it('does not ask again after the dialog was cancelled, until the shortcuts change', async () => {
        portal.bindResponse = 1;
        assert.deepEqual(await client.register(defaults()), { ok: false, declined: true });
        await waitFor(() => portal.openSessions().length === 0);

        assert.deepEqual(await client.register(defaults()), { ok: false, declined: true });
        assert.equal(portal.count('BindShortcuts'), 1);
        assert.equal(logs.filter(([level]) => level === 'warn').length, 1);

        portal.bindResponse = 0;
        const changed = defaults();
        changed[0].accelerator = 'Control+Alt+1';
        assert.equal((await client.register(changed)).ok, true);
    });

    it('retries on the next request after a portal failure', async () => {
        portal.bindResponse = 2;
        const failed = await client.register(defaults());
        assert.equal(failed.ok, false);
        assert.match(logs.at(-1)[1], /BindShortcuts answered 2/);

        portal.bindResponse = 0;
        assert.equal((await client.register(defaults())).ok, true);
    });

    it('reports a shortcut the user left without a key', async () => {
        portal.bindAssigns = ['approve_last'];
        const result = await client.register(defaults());
        assert.deepEqual(result, { ok: true, bound: ['approve_last'], missing: ['approve_all'] });
        assert.ok(logs.some(([level, message]) => level === 'warn' && /approve_all/.test(message)));
    });

    for (const member of ['CreateSession', 'ListShortcuts', 'BindShortcuts']) {
        it(`closes the session when the requests are handled during ${member}`, async () => {
            portal.hold.add(member);
            const pending = client.register(defaults());
            await waitFor(() => portal.held.length === 1);

            client.unregister();
            portal.held.shift()();
            assert.deepEqual(await pending, { ok: false, cancelled: true });
            await waitFor(() => portal.openSessions().length === 0);
            if (member !== 'BindShortcuts') {
                assert.equal(portal.count('BindShortcuts'), 0, 'a dialog was opened for a closed session');
            }

            portal.activate([...portal.sessions.keys()][0], 'approve_last');
            await settle();
            assert.deepEqual(hits, []);
        });
    }

    it('finishes closing the session before it closes the bus', async () => {
        await client.register(defaults());
        const [session] = portal.openSessions();
        client.unregister();
        await client.close();
        assert.equal(session.closed, true);
    });

    it('reports the portal as unavailable when there is no session bus', async () => {
        const noBus = new PortalShortcuts({
            createBus: () => { throw new Error('unknown bus address'); },
            logger: { add: (level, message) => logs.push([level, message]) },
        });
        assert.deepEqual(await noBus.register(defaults()), { ok: false, unavailable: true });
        assert.match(logs.at(-1)[1], /unknown bus address/);
    });

    it('reports the portal as unavailable when nobody provides it', async () => {
        await portal.stop();
        portal = { stop: async () => {} };
        assert.deepEqual(await client.register(defaults()), { ok: false, unavailable: true });
    });
});
