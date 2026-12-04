const { describe, it, beforeEach, afterEach, before, mock } = require('node:test');
const assert = require('node:assert/strict');

const wire = require('./helpers/wire');
const pending = require('../app/ssh-agent/pendingRequests');
const SSHModes = require('../app/ui/SSHModesLockAndBypass');
const UserSettings = require('../app/settings/usersettings');
const { notificationActions, runNotificationAction } = require('../app/ui/notificationActions');

let nextId = 0;
const request = (client) => {
    const id = `notif-client-${++nextId}`;
    const c = client || { getClientId: () => id, continue: mock.fn(), continueDeny: mock.fn() };
    pending.add(c, { hash: `notif-hash-${nextId}`, username: 'root' });
    const entry = pending.getPendingRequests().find((r) => r.client_id === c.getClientId());
    c.ref = { client_id: c.getClientId(), request_id: entry.request_id };
    return c;
};

before(() => wire.silenceConsole());

beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] });
    UserSettings.set('controls.autoapprove_seconds', 0);
    SSHModes.setManualMode(false);
});

afterEach(() => {
    pending.denyAll();
    mock.timers.reset();
});

describe('notification buttons', () => {
    it('are labelled for one request', () => {
        assert.deepEqual(notificationActions(1).map((a) => a.text), ['Approve', 'Approve all', 'Deny']);
    });

    it('show how many requests a merged notification covers', () => {
        assert.deepEqual(notificationActions(3).map((a) => a.text), ['Approve 3', 'Approve all', 'Deny 3']);
    });

    it('approve only the requests of their own notification', () => {
        const mine = request();
        const other = request();
        runNotificationAction('approve', [mine.ref], pending);
        assert.equal(mine.continue.mock.callCount(), 1);
        assert.equal(other.continue.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('approve everything pending with approve all', () => {
        const mine = request();
        const other = request();
        runNotificationAction('approve_all', [mine.ref], pending);
        assert.equal(mine.continue.mock.callCount(), 1);
        assert.equal(other.continue.mock.callCount(), 1);
        assert.equal(pending.getRequestCount(), 0);
    });

    it('deny only the requests of their own notification', () => {
        const a = request();
        const b = request();
        const other = request();
        runNotificationAction('deny', [a.ref, b.ref], pending);
        assert.equal(a.continueDeny.mock.callCount(), 1);
        assert.equal(b.continueDeny.mock.callCount(), 1);
        assert.equal(other.continueDeny.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('do nothing for requests that were already decided', () => {
        const done = request();
        pending.acceptManual(done.getClientId());
        const summary = require('../app/ssh-agent/SSHStats').getSummary().approved_manually;
        assert.equal(runNotificationAction('approve', [done.ref], pending), 0);
        assert.equal(runNotificationAction('deny', [done.ref], pending), 0);
        assert.equal(done.continue.mock.callCount(), 1);
        assert.equal(done.continueDeny.mock.callCount(), 0);
        assert.equal(require('../app/ssh-agent/SSHStats').getSummary().approved_manually, summary);
    });

    it('leave alone a request that replaced the one they were made for', () => {
        const conn = request();
        const oldRef = conn.ref;
        request(conn);
        assert.equal(runNotificationAction('approve', [oldRef], pending), 0);
        assert.equal(runNotificationAction('deny', [oldRef], pending), 0);
        assert.equal(conn.continue.mock.callCount(), 0);
        assert.equal(conn.continueDeny.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('ignore unknown actions', () => {
        const mine = request();
        assert.equal(runNotificationAction('launch', [mine.ref], pending), 0);
        assert.equal(pending.getRequestCount(), 1);
    });
});
