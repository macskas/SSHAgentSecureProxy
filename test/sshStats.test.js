const { describe, it, before, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const wire = require('./helpers/wire');
const SSHStats = require('../app/ssh-agent/SSHStats');
const pending = require('../app/ssh-agent/pendingRequests');
const SSHModes = require('../app/ui/SSHModesLockAndBypass');
const UserSettings = require('../app/settings/usersettings');

const named = { fingerprint: 'SHA256:aaa', names: ['db01', '10.0.0.5', 'db01.example'], via: [] };
const unnamed = { fingerprint: 'SHA256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', names: [], via: [] };
const request = (host, extra = {}) => ({ hash: `h-${Math.random()}`, username: 'root', host, ...extra });

let nextId = 0;
const fakeClient = () => {
    const id = `stats-client-${++nextId}`;
    return { getClientId: () => id, continue: mock.fn(), continueDeny: mock.fn() };
};

before(() => wire.silenceConsole());

beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] });
    UserSettings.set('controls.autoapprove_seconds', 0);
    SSHModes.setManualMode(false);
    SSHStats.reset();
});

afterEach(() => {
    pending.denyAll();
    mock.timers.reset();
});

describe('sign requests by server', () => {
    it('groups by host key and names the server when known_hosts knows it', () => {
        SSHStats.add_decision('approved_manually', request(named));
        SSHStats.add_decision('approved_automatically', request(named));
        SSHStats.add_decision('denied', request(named));
        SSHStats.add_decision('approved_manually', request(unnamed));

        const hosts = SSHStats.getHosts();
        assert.equal(hosts.length, 2);
        assert.deepEqual(
            hosts.map(({ label, named: n, hashed, fingerprint, approved, denied }) => ({ label, n, hashed, fingerprint, approved, denied })),
            [
                { label: 'db01 / 10.0.0.5', n: true, hashed: false, fingerprint: 'SHA256:aaa', approved: 2, denied: 1 },
                { label: unnamed.fingerprint, n: false, hashed: true, fingerprint: unnamed.fingerprint, approved: 1, denied: 0 },
            ],
        );
        assert.match(hosts[0].last_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    });

    it('takes the name once known_hosts learns it later', () => {
        SSHStats.add_decision('approved_manually', request({ ...named, names: [] }));
        SSHStats.add_decision('approved_manually', request(named));
        const [host] = SSHStats.getHosts();
        assert.equal(host.label, 'db01 / 10.0.0.5');
        assert.equal(host.approved, 2);
    });

    it('puts ssh logins without a host key in one unknown row', () => {
        SSHStats.add_decision('approved_manually', request(false));
        SSHStats.add_decision('denied', request(false));
        const [host] = SSHStats.getHosts();
        assert.equal(host.unknown, true);
        assert.equal(host.label, 'unknown server');
        assert.equal(host.approved + host.denied, 2);
    });

    it('leaves non-ssh signatures and refused messages out', () => {
        SSHStats.add_decision('approved_manually', { hash: 'x', username: false, host: false });
        SSHStats.add_decision('refused');
        assert.deepEqual(SSHStats.getHosts(), []);
        assert.equal(SSHStats.getSummary().approved_manually, 1);
    });

    it('lists the busiest server first', () => {
        SSHStats.add_decision('approved_manually', request(unnamed));
        SSHStats.add_decision('approved_manually', request(named));
        SSHStats.add_decision('approved_manually', request(named));
        assert.deepEqual(SSHStats.getHosts().map((h) => h.fingerprint), ['SHA256:aaa', unnamed.fingerprint]);
        assert.equal(SSHStats.getAll().hosts.length, 2);
    });

    it('is fed by every decision of the pending queue', () => {
        const manual = fakeClient();
        pending.add(manual, request(named));
        pending.acceptManual(manual.getClientId());

        const denied = fakeClient();
        pending.add(denied, request(named));
        pending.denyManual(denied.getClientId());

        SSHModes.setManualMode('bypass');
        pending.add(fakeClient(), request(unnamed));
        SSHModes.setManualMode(false);

        const byFp = Object.fromEntries(SSHStats.getHosts().map((h) => [h.fingerprint, h]));
        assert.equal(byFp['SHA256:aaa'].approved, 1);
        assert.equal(byFp['SHA256:aaa'].denied, 1);
        assert.equal(byFp[unnamed.fingerprint].approved, 1);
    });
});
