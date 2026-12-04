const { describe, it, before, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const wire = require('./helpers/wire');
const pending = require('../app/ssh-agent/pendingRequests');
const SSHModes = require('../app/ui/SSHModesLockAndBypass');
const UserSettings = require('../app/settings/usersettings');
const globalEvents = require('../app/globalEvents');

let nextId = 0;
const fakeClient = () => {
    const id = `client-${++nextId}`;
    return { getClientId: () => id, continue: mock.fn(), continueDeny: mock.fn() };
};
const uniqueHash = () => `hash-${++nextId}`;

const recordEvents = (...names) => {
    const seen = Object.fromEntries(names.map((n) => [n, []]));
    const handlers = names.map((name) => {
        const handler = (...args) => seen[name].push(args);
        globalEvents.on(name, handler);
        return [name, handler];
    });
    seen.stop = () => handlers.forEach(([name, handler]) => globalEvents.off(name, handler));
    return seen;
};

before(() => {
    wire.silenceConsole();
});

beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] });
    UserSettings.set('controls.autoapprove_seconds', 0);
    SSHModes.setManualMode(false);
});

afterEach(() => {
    pending.denyAll();
    mock.timers.reset();
});

describe('a new sign request', () => {
    it('waits for a decision and announces itself', () => {
        const events = recordEvents('pendingRequests.new', 'pendingRequests.changed');
        const client = fakeClient();
        const info = { hash: uniqueHash(), username: 'u' };

        pending.add(client, info);
        events.stop();

        assert.equal(pending.getRequestCount(), 1);
        assert.equal(client.continue.mock.callCount(), 0);
        assert.deepEqual(events['pendingRequests.new'], [[client.getClientId(), info, pending.getPendingRequests()[0].request_id]]);
        assert.deepEqual(events['pendingRequests.changed'], [[1]]);
        assert.equal(pending.getPendingRequests()[0].client_id, client.getClientId());
    });

    it('is forwarded once accepted', () => {
        const events = recordEvents('pendingRequests.empty');
        const client = fakeClient();
        pending.add(client, { hash: uniqueHash() });

        assert.equal(pending.accept(client.getClientId()), true);
        events.stop();

        assert.equal(client.continue.mock.callCount(), 1);
        assert.equal(client.continueDeny.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 0);
        assert.equal(events['pendingRequests.empty'].length, 1);
    });

    it('is refused once denied', () => {
        const client = fakeClient();
        pending.add(client, { hash: uniqueHash() });

        pending.deny(client.getClientId());

        assert.equal(client.continueDeny.mock.callCount(), 1);
        assert.equal(client.continue.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 0);
    });

    it('is dropped without an answer when its client disconnects', () => {
        const client = fakeClient();
        pending.add(client, { hash: uniqueHash() });

        assert.equal(pending.cancel(client.getClientId()), true);

        assert.equal(pending.getRequestCount(), 0);
        assert.equal(client.continue.mock.callCount(), 0);
        assert.equal(client.continueDeny.mock.callCount(), 0);
        assert.equal(pending.accept(client.getClientId()), false);
    });
});

describe('remembered decisions', () => {
    it('approves the same data again for 15 seconds after an approval', () => {
        const hash = uniqueHash();
        const first = fakeClient();
        pending.add(first, { hash });
        pending.accept(first.getClientId());

        mock.timers.tick(14999);
        const again = fakeClient();
        pending.add(again, { hash });
        assert.equal(again.continue.mock.callCount(), 1);
    });

    it('asks again once the 15 seconds have passed', () => {
        const hash = uniqueHash();
        const first = fakeClient();
        pending.add(first, { hash });
        pending.accept(first.getClientId());

        mock.timers.tick(15000);
        const later = fakeClient();
        pending.add(later, { hash });
        assert.equal(later.continue.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('refuses the same data again for 5 seconds after a denial', () => {
        const hash = uniqueHash();
        const first = fakeClient();
        pending.add(first, { hash });
        pending.deny(first.getClientId());

        mock.timers.tick(4999);
        const again = fakeClient();
        pending.add(again, { hash });
        assert.equal(again.continueDeny.mock.callCount(), 1);
        assert.equal(pending.getRequestCount(), 0);

        mock.timers.tick(5000);
        const later = fakeClient();
        pending.add(later, { hash });
        assert.equal(later.continueDeny.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('does not carry an approval over to different data', () => {
        const first = fakeClient();
        pending.add(first, { hash: uniqueHash() });
        pending.accept(first.getClientId());

        const other = fakeClient();
        pending.add(other, { hash: uniqueHash() });
        assert.equal(other.continue.mock.callCount(), 0);
    });
});

describe('auto-approve after a manual approval', () => {
    it('approves everything for the configured number of seconds', () => {
        UserSettings.set('controls.autoapprove_seconds', 30);
        const events = recordEvents('pendingRequests.autoapprove.enabled', 'pendingRequests.autoapprove.disabled');

        const first = fakeClient();
        pending.add(first, { hash: uniqueHash() });
        pending.acceptManual(first.getClientId());

        mock.timers.tick(29999);
        const during = fakeClient();
        pending.add(during, { hash: uniqueHash() });
        assert.equal(during.continue.mock.callCount(), 1);

        mock.timers.tick(1);
        const after = fakeClient();
        pending.add(after, { hash: uniqueHash() });
        events.stop();

        assert.equal(after.continue.mock.callCount(), 0);
        assert.equal(events['pendingRequests.autoapprove.enabled'].length, 1);
        assert.equal(events['pendingRequests.autoapprove.disabled'].length, 1);
    });

    it('stays off when the setting is zero', () => {
        const first = fakeClient();
        pending.add(first, { hash: uniqueHash() });
        pending.acceptManual(first.getClientId());

        const next = fakeClient();
        pending.add(next, { hash: uniqueHash() });
        assert.equal(next.continue.mock.callCount(), 0);
    });

    it('is not started by an automatic approval', () => {
        UserSettings.set('controls.autoapprove_seconds', 30);
        const first = fakeClient();
        pending.add(first, { hash: uniqueHash() });
        pending.accept(first.getClientId());

        const next = fakeClient();
        pending.add(next, { hash: uniqueHash() });
        assert.equal(next.continue.mock.callCount(), 0);
    });
});

describe('modes', () => {
    it('bypass approves without asking', () => {
        SSHModes.setManualMode('bypass');
        const events = recordEvents('pendingRequests.new');
        const client = fakeClient();

        pending.add(client, { hash: uniqueHash() });
        events.stop();

        assert.equal(client.continue.mock.callCount(), 1);
        assert.equal(events['pendingRequests.new'].length, 0);
    });

    it('temporary bypass ends after its seconds', () => {
        SSHModes.setTempBypass(60);
        assert.equal(SSHModes.isBypass(), true);
        mock.timers.tick(60000);
        assert.equal(SSHModes.isBypass(), false);

        const client = fakeClient();
        pending.add(client, { hash: uniqueHash() });
        assert.equal(client.continue.mock.callCount(), 0);
    });

    it('blocked mode is reported as blocked and not as bypass', () => {
        SSHModes.setManualMode('blocked');
        assert.equal(SSHModes.isBlocked(), true);
        assert.equal(SSHModes.isBypass(), false);
    });
});

describe('bulk actions', () => {
    it('acceptLast approves the newest request only', () => {
        const older = fakeClient();
        const newer = fakeClient();
        pending.add(older, { hash: uniqueHash() });
        pending.add(newer, { hash: uniqueHash() });

        pending.acceptLast();

        assert.equal(newer.continue.mock.callCount(), 1);
        assert.equal(older.continue.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('acceptLast falls back to a remaining request after the newest is gone', () => {
        const older = fakeClient();
        const newer = fakeClient();
        pending.add(older, { hash: uniqueHash() });
        pending.add(newer, { hash: uniqueHash() });
        pending.cancel(newer.getClientId());

        pending.acceptLast();

        assert.equal(older.continue.mock.callCount(), 1);
    });

    it('acceptLast does nothing without requests', () => {
        assert.equal(pending.acceptLast(), false);
    });

    it('acceptAll and denyAll answer every request', () => {
        const a = fakeClient();
        const b = fakeClient();
        pending.add(a, { hash: uniqueHash() });
        pending.add(b, { hash: uniqueHash() });
        pending.acceptAll();
        assert.equal(a.continue.mock.callCount() + b.continue.mock.callCount(), 2);

        const c = fakeClient();
        const d = fakeClient();
        pending.add(c, { hash: uniqueHash() });
        pending.add(d, { hash: uniqueHash() });
        pending.denyAll();
        assert.equal(c.continueDeny.mock.callCount() + d.continueDeny.mock.callCount(), 2);
        assert.equal(pending.getRequestCount(), 0);
    });
});

describe('approval log lines', () => {
    const logger = require('../app/logger');
    const linesOf = (fn) => {
        const add = mock.method(logger, 'add', () => {});
        try {
            fn();
            return add.mock.calls.map((c) => c.arguments[1]);
        } finally {
            add.mock.restore();
        }
    };
    const sshInfo = (extra) => ({ hash: uniqueHash(), username: 'root', pkalg: 'rsa-sha2-512', ...extra });

    it('names the host once, with its fingerprint, and the ssh version estimate', () => {
        const client = fakeClient();
        pending.add(client, sshInfo({ host_log: 'db01 (SHA256:abc)', ssh_version: 'OpenSSH client >= 8.9, server >= 8.9' }));
        const [line] = linesOf(() => pending.acceptManual(client.getClientId()));
        assert.equal(line, 'Sign request manually approved. type: ssh (rsa-sha2-512), username: root, host: db01 (SHA256:abc), OpenSSH client >= 8.9, server >= 8.9');
    });

    it('logs a fingerprint only once when the host has no name', () => {
        const client = fakeClient();
        pending.add(client, sshInfo({ host_log: 'SHA256:guVl' }));
        const [line] = linesOf(() => pending.denyManual(client.getClientId()));
        assert.equal(line, 'Sign request manually denied. type: ssh (rsa-sha2-512), username: root, host: SHA256:guVl');
        assert.equal(line.split('SHA256:').length, 2);
    });

    it('logs a bypass approval with its reason', () => {
        SSHModes.setManualMode('bypass');
        const lines = linesOf(() => pending.add(fakeClient(), sshInfo({ host_log: 'db01 (SHA256:abc)' })));
        assert.deepEqual(lines, ['Sign request automatically approved (bypass mode). type: ssh (rsa-sha2-512), username: root, host: db01 (SHA256:abc)']);
    });

    it('tells a temporary bypass apart', () => {
        SSHModes.setTempBypass(60);
        const lines = linesOf(() => pending.add(fakeClient(), { hash: uniqueHash() }));
        assert.deepEqual(lines, ['Sign request automatically approved (temporary bypass). type: non-ssh']);
        SSHModes.setManualMode(false);
    });

    it('logs approvals made during the auto-approve window', () => {
        UserSettings.set('controls.autoapprove_seconds', 30);
        const first = fakeClient();
        pending.add(first, sshInfo({}));
        linesOf(() => pending.acceptManual(first.getClientId()));
        const lines = linesOf(() => pending.add(fakeClient(), sshInfo({ username: 'deploy' })));
        assert.deepEqual(lines, ['Sign request automatically approved (auto-approve after a manual approval). type: ssh (rsa-sha2-512), username: deploy']);
        mock.timers.tick(30000);
    });

    it('logs a repeat of data that was just approved', () => {
        const hash = uniqueHash();
        const first = fakeClient();
        pending.add(first, sshInfo({ hash }));
        pending.accept(first.getClientId());
        const lines = linesOf(() => pending.add(fakeClient(), sshInfo({ hash })));
        assert.deepEqual(lines, ['Sign request automatically approved (same data approved in the last 15s). type: ssh (rsa-sha2-512), username: root']);
    });

    it('logs a repeat of data that was just denied', () => {
        const hash = uniqueHash();
        const first = fakeClient();
        pending.add(first, sshInfo({ hash }));
        pending.deny(first.getClientId());
        const lines = linesOf(() => pending.add(fakeClient(), sshInfo({ hash })));
        assert.deepEqual(lines, ['Sign request automatically denied (same data denied in the last 5s). type: ssh (rsa-sha2-512), username: root']);
    });

    it('logs nothing for a request that waits for a decision', () => {
        assert.deepEqual(linesOf(() => pending.add(fakeClient(), sshInfo({}))), []);
    });

    it('leaves host and version out when they are unknown', () => {
        const client = fakeClient();
        pending.add(client, sshInfo({}));
        const [line] = linesOf(() => pending.acceptManual(client.getClientId()));
        assert.equal(line, 'Sign request manually approved. type: ssh (rsa-sha2-512), username: root');
    });
});

describe('request ids', () => {
    it('give every sign request its own increasing id, also on the same connection', () => {
        const client = fakeClient();
        const seen = recordEvents('pendingRequests.new');
        pending.add(client, { hash: uniqueHash(), username: 'u' });
        const first = pending.getPendingRequests()[0].request_id;
        pending.add(client, { hash: uniqueHash(), username: 'u' });
        const second = pending.getPendingRequests()[0].request_id;
        seen.stop();
        assert.ok(second > first);
        assert.deepEqual(seen['pendingRequests.new'].map((e) => e[2]), [first, second]);
        assert.equal(pending.isPending(client.getClientId(), first), false);
        assert.equal(pending.isPending(client.getClientId(), second), true);
        assert.equal(pending.isPending(client.getClientId()), true);
    });

    it('make a manual decision about a replaced request do nothing', () => {
        const client = fakeClient();
        pending.add(client, { hash: uniqueHash(), username: 'u' });
        const old = pending.getPendingRequests()[0].request_id;
        pending.add(client, { hash: uniqueHash(), username: 'u' });
        assert.equal(pending.acceptManual(client.getClientId(), old), false);
        assert.equal(pending.denyManual(client.getClientId(), old), false);
        assert.equal(client.continue.mock.callCount(), 0);
        assert.equal(client.continueDeny.mock.callCount(), 0);
        assert.equal(pending.getRequestCount(), 1);
    });

    it('do not arm auto-approve for a request that is gone', () => {
        UserSettings.set('controls.autoapprove_seconds', 30);
        const events = recordEvents('pendingRequests.autoapprove.enabled');
        assert.equal(pending.acceptManual('no-such-client'), false);
        events.stop();
        assert.equal(events['pendingRequests.autoapprove.enabled'].length, 0);
    });
});
