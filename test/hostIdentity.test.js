const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wire = require('./helpers/wire');
const lSSHBuffer = require('../app/ssh-agent/lSSHBuffer');
const { parseSessionBind, hostKeyFingerprint, hostKeyType, describeHost, hostLabel, hostLogText, hostDetail } = require('../app/ssh-agent/hostIdentity');

const haveSshKeygen = spawnSync('sh', ['-c', 'command -v ssh-keygen']).status === 0;

const sessionBindBody = ({ name = 'session-bind@openssh.com', hostKey, sessionId, forwarding = false }) => Buffer.concat([
    wire.sshString(name),
    wire.sshString(hostKey),
    wire.sshString(sessionId),
    wire.sshString(Buffer.alloc(83, 9)),
    Buffer.from([forwarding ? 1 : 0]),
]);

const keyA = wire.ed25519Blob(1);
const keyB = wire.ecdsaBlob('nistp256');
const keyC = wire.ed25519Blob(2);
const sid = (n) => Buffer.alloc(32, n);
const bind = (hostKey, n, forwarding) => ({ hostKey, sessionId: sid(n), forwarding });

describe('session-bind parsing', () => {
    it('reads the host key, session id and forwarding flag', () => {
        const parsed = parseSessionBind(sessionBindBody({ hostKey: keyA, sessionId: sid(3), forwarding: true }));
        assert.deepEqual(parsed.hostKey, keyA);
        assert.deepEqual(parsed.sessionId, sid(3));
        assert.equal(parsed.forwarding, true);
        assert.equal(parseSessionBind(sessionBindBody({ hostKey: keyA, sessionId: sid(3) })).forwarding, false);
    });

    it('ignores other extensions and truncated messages', () => {
        assert.equal(parseSessionBind(sessionBindBody({ name: 'query', hostKey: keyA, sessionId: sid(1) })), null);
        const full = sessionBindBody({ hostKey: keyA, sessionId: sid(1) });
        assert.equal(parseSessionBind(full.subarray(0, full.length - 1)), null);
        assert.equal(parseSessionBind(full.subarray(0, 10)), null);
        assert.equal(parseSessionBind(Buffer.alloc(0)), null);
    });

    it('is picked up from an agent extension message', () => {
        const buf = new lSSHBuffer('t');
        let extra;
        buf.on('ready', () => { extra = buf.getExtraInfo(); });
        buf.receive(wire.frame(27, sessionBindBody({ hostKey: keyB, sessionId: sid(5), forwarding: true })));
        assert.deepEqual(extra.hostKey, keyB);
        assert.equal(extra.forwarding, true);
    });

    it('takes the host key out of a host-bound sign request', () => {
        const buf = new lSSHBuffer('t');
        let extra;
        buf.on('ready', () => { extra = buf.getExtraInfo(); });
        const data = wire.userauthSignData({ username: 'root', method: 'publickey-hostbound-v00@openssh.com', hostKey: keyB });
        buf.receive(wire.signRequest(wire.ed25519Blob(), data));
        assert.deepEqual(Buffer.from(extra.host_key), keyB);
    });

    it('has no host key in a plain publickey sign request', () => {
        const buf = new lSSHBuffer('t');
        let extra;
        buf.on('ready', () => { extra = buf.getExtraInfo(); });
        buf.receive(wire.signRequest(wire.ed25519Blob(), wire.userauthSignData({ username: 'root' })));
        assert.equal(extra.host_key, false);
    });
});

describe('host key fingerprint', { skip: !haveSshKeygen && 'ssh-keygen not installed' }, () => {
    let dir;
    before(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sshproxy-fp-'));
    });
    after(() => fs.rmSync(dir, { recursive: true, force: true }));

    for (const type of ['ed25519', 'ecdsa', 'rsa']) {
        it(`matches ssh-keygen -l for an ${type} key`, () => {
            const key = path.join(dir, type);
            spawnSync('ssh-keygen', ['-q', '-t', type, '-N', '', '-f', key]);
            const blob = Buffer.from(fs.readFileSync(`${key}.pub`, 'utf8').split(' ')[1], 'base64');
            const expected = spawnSync('ssh-keygen', ['-lf', `${key}.pub`], { encoding: 'utf8' }).stdout.split(' ')[1];
            assert.equal(hostKeyFingerprint(blob), expected);
            assert.equal(hostKeyType(blob), fs.readFileSync(`${key}.pub`, 'utf8').split(' ')[0]);
        });
    }
});

describe('which host a sign request goes to', () => {
    const names = new Map([[keyA.toString('base64'), ['jump01', '10.0.0.1']], [keyB.toString('base64'), ['db01']]]);
    const lookup = (blob) => names.get(Buffer.from(blob).toString('base64')) || [];

    it('finds the host by the session id of an accepted bind', () => {
        const host = describeHost({ sessionId: sid(2) }, [bind(keyA, 1, false), bind(keyB, 2, false)], lookup);
        assert.equal(host.fingerprint, hostKeyFingerprint(keyB));
        assert.deepEqual(host.names, ['db01']);
        assert.deepEqual(host.via, []);
    });

    it('prefers the host key inside a host-bound request', () => {
        const host = describeHost({ sessionId: sid(9), hostKey: keyC }, [bind(keyA, 1, false)], lookup);
        assert.equal(host.fingerprint, hostKeyFingerprint(keyC));
        assert.deepEqual(host.names, []);
    });

    it('lists the forwarding hops in front of the target', () => {
        const host = describeHost({ sessionId: sid(2), hostKey: keyB }, [bind(keyA, 1, true), bind(keyB, 2, false)], lookup);
        assert.deepEqual(host.via.map((h) => h.names), [['jump01', '10.0.0.1']]);
        assert.equal(hostLabel(host), 'db01 via jump01 / 10.0.0.1');
        assert.equal(hostLogText(host), `db01 (${hostKeyFingerprint(keyB)}) via jump01 / 10.0.0.1 (${hostKeyFingerprint(keyA)})`);
        assert.equal(hostDetail(host), `db01 ecdsa-sha2-nistp256 ${hostKeyFingerprint(keyB)}\nvia jump01, 10.0.0.1 ssh-ed25519 ${hostKeyFingerprint(keyA)}`);
    });

    it('still names the jump host when the target is unknown', () => {
        const host = describeHost({ sessionId: sid(7) }, [bind(keyA, 1, true)], lookup);
        assert.equal(hostLabel(host), '');
        assert.equal(hostLogText(host), `unknown host via jump01 / 10.0.0.1 (${hostKeyFingerprint(keyA)})`);
        assert.match(hostDetail(host), /^unknown host\nvia jump01/);
    });

    it('keeps an unnamed host out of the notification and logs its fingerprint once', () => {
        const host = describeHost({ hostKey: keyC }, [], lookup);
        assert.equal(hostLabel(host), '');
        assert.equal(hostLogText(host), hostKeyFingerprint(keyC));
    });

    it('leaves unnamed jump hosts out of the notification', () => {
        const host = describeHost({ hostKey: keyB }, [bind(keyC, 1, true)], lookup);
        assert.equal(hostLabel(host), 'db01');
        assert.equal(hostLogText(host), `db01 (${hostKeyFingerprint(keyB)}) via ${hostKeyFingerprint(keyC)}`);
    });

    it('knows nothing without a bind or a host-bound request', () => {
        assert.equal(describeHost({ sessionId: sid(1) }, [], lookup), false);
        assert.equal(describeHost({ sessionId: false }, [bind(keyA, 1, false)], lookup), false);
        assert.equal(hostLabel(false), '');
        assert.equal(hostLogText(false), '');
        assert.equal(hostDetail(false), '');
    });
});
