const { describe, it, before, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const wire = require('./helpers/wire');
const lSSHBuffer = require('../app/ssh-agent/lSSHBuffer');
const UserSettings = require('../app/settings/usersettings');

const md5 = (data) => crypto.createHash('md5').update(data).digest('hex');

const collect = (buf) => {
    const seen = { ready: [], error: [], timeout: 0 };
    buf.on('ready', () => {
        seen.ready.push({ type: buf.getMessageType(), message: Buffer.from(buf.getMessage()), extra: buf.getExtraInfo() });
        buf.reset();
    });
    buf.on('error', (err) => seen.error.push(err));
    buf.on('timeout', () => { seen.timeout++; });
    return seen;
};

before(() => {
    wire.silenceConsole();
});

describe('framing', () => {
    it('assembles a message delivered one byte at a time', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const msg = wire.frame(11);
        for (const byte of msg) {
            buf.receive(Buffer.from([byte]));
        }
        assert.equal(seen.ready.length, 1);
        assert.equal(seen.ready[0].type, 11);
        assert.deepEqual(seen.ready[0].message, msg);
    });

    it('splits several messages that arrive in one chunk', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(Buffer.concat([wire.frame(11), wire.frame(22, wire.sshString('pw')), wire.frame(11)]));
        assert.deepEqual(seen.ready.map((r) => r.type), [11, 22, 11]);
    });

    it('holds the next message until the current one is reset', () => {
        const buf = new lSSHBuffer('t');
        const types = [];
        buf.on('ready', () => types.push(buf.getMessageType()));
        buf.receive(Buffer.concat([wire.frame(11), wire.frame(19)]));
        assert.deepEqual(types, [11]);
        buf.reset();
        assert.deepEqual(types, [11, 19]);
    });

    it('accepts a message that ends in the middle of the next one', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const second = wire.frame(19);
        buf.receive(Buffer.concat([wire.frame(11), second.subarray(0, 2)]));
        assert.equal(seen.ready.length, 1);
        buf.receive(second.subarray(2));
        assert.deepEqual(seen.ready.map((r) => r.type), [11, 19]);
    });

    it('reads data from a Buffer that is a view into a larger pool', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const pool = Buffer.concat([Buffer.from('garbage'), wire.frame(11), Buffer.from('tail')]);
        buf.receive(pool.subarray(7, 7 + 5));
        assert.equal(seen.ready.length, 1);
        assert.equal(seen.ready[0].type, 11);
    });
});

describe('malformed input', () => {
    it('rejects a declared size of zero', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.uint32(0));
        assert.equal(seen.ready.length, 0);
        assert.match(seen.error[0].message, /invalid agent message size 0/);
    });

    it('rejects a declared size above 256 KiB before buffering it', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.uint32(256 * 1024 + 1));
        assert.match(seen.error[0].message, /invalid agent message size 262145/);
    });

    it('accepts a message of exactly 256 KiB', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.frame(27, Buffer.alloc(256 * 1024 - 1)));
        assert.equal(seen.error.length, 0);
        assert.equal(seen.ready.length, 1);
    });

    it('drops the rest of the stream after an invalid size', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(Buffer.concat([wire.uint32(0), wire.frame(11)]));
        assert.equal(seen.error.length, 1);
        assert.equal(seen.ready.length, 0);
    });

    it('reports a truncated identities answer as an error instead of throwing', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.frame(12, wire.uint32(3)));
        assert.equal(seen.ready.length, 0);
        assert.equal(seen.error.length, 1);
        assert.ok(seen.error[0] instanceof RangeError);
    });

    it('reports a truncated sign request as an error instead of throwing', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.frame(13, wire.uint32(1000)));
        assert.equal(seen.ready.length, 0);
        assert.equal(seen.error.length, 1);
    });

    it('does not throw when nobody listens for errors', () => {
        const buf = new lSSHBuffer('t');
        assert.doesNotThrow(() => buf.receive(wire.uint32(0)));
    });
});

describe('incomplete message timeout', () => {
    beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
    afterEach(() => mock.timers.reset());

    it('fires 15 seconds after a partial message stops growing', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.frame(11).subarray(0, 3));
        mock.timers.tick(14999);
        assert.equal(seen.timeout, 0);
        mock.timers.tick(1);
        assert.equal(seen.timeout, 1);
    });

    it('does not fire once the message completes', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const msg = wire.frame(11);
        buf.receive(msg.subarray(0, 3));
        mock.timers.tick(5000);
        buf.receive(msg.subarray(3));
        mock.timers.tick(20000);
        assert.equal(seen.timeout, 0);
        assert.equal(seen.ready.length, 1);
    });

    it('does not fire while a complete message waits for its decision', () => {
        const buf = new lSSHBuffer('t');
        let timeouts = 0;
        buf.on('timeout', () => timeouts++);
        buf.receive(wire.frame(11));
        mock.timers.tick(60000);
        assert.equal(timeouts, 0);
    });
});

describe('sign request', () => {
    it('extracts user, service, algorithm and fingerprints from an ssh userauth request', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const key = wire.ed25519Blob(3);
        const data = wire.userauthSignData({ username: 'deploy', pkalg: 'ssh-ed25519' });
        buf.receive(wire.signRequest(key, data));

        const info = seen.ready[0].extra;
        assert.equal(seen.ready[0].type, 13);
        assert.equal(info.username, 'deploy');
        assert.equal(info.service, 'ssh-connection');
        assert.equal(info.pkalg, 'ssh-ed25519');
        assert.equal(info.fingerprint, md5(key));
        assert.equal(info.hash, md5(data));
        assert.equal(Buffer.from(info.session_id).length, 32);
    });

    it('extracts the user from a host-bound userauth request (OpenSSH 8.9+)', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const data = wire.userauthSignData({
            username: 'root',
            pkalg: 'rsa-sha2-512',
            method: 'publickey-hostbound-v00@openssh.com',
            hostKey: wire.ecdsaBlob('nistp256'),
        });
        buf.receive(wire.signRequest(wire.rsaBlob(256), data));

        const info = seen.ready[0].extra;
        assert.equal(info.username, 'root');
        assert.equal(info.service, 'ssh-connection');
        assert.equal(info.pkalg, 'rsa-sha2-512');
    });

    it('leaves the user unknown for an unknown userauth method', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const data = wire.userauthSignData({ username: 'root', method: 'hostbased' });
        buf.receive(wire.signRequest(wire.ed25519Blob(), data));
        assert.equal(seen.ready[0].extra.username, false);
    });

    it('leaves the user unknown for data that is not an ssh userauth request', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const data = Buffer.from('SSHSIG\0\0\0\x04file');
        buf.receive(wire.signRequest(wire.ed25519Blob(), data));

        const info = seen.ready[0].extra;
        assert.equal(info.username, false);
        assert.equal(info.pkalg, false);
        assert.equal(info.hash, md5(data));
    });

    it('passes the request through unchanged', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const msg = wire.signRequest(wire.ed25519Blob(), wire.userauthSignData({ username: 'u' }));
        buf.receive(msg);
        assert.deepEqual(seen.ready[0].message, msg);
    });
});

describe('identities answer', () => {
    const keys = [
        { blob: wire.ed25519Blob(), comment: 'alice@laptop', expect: { type: 'ED25519', bits: 256 } },
        { blob: wire.rsaBlob(512), comment: '/home/alice/.ssh/id_rsa', expect: { type: 'RSA', bits: 4096 } },
        { blob: wire.ecdsaBlob('nistp384'), comment: '', expect: { type: 'ECDSA', bits: 384 } },
        { blob: wire.ed25519CertBlob(), comment: 'cert', expect: { type: 'ED25519-CERT', bits: 256 } },
    ];

    afterEach(() => UserSettings.set('agent.mask_key_comment', 1));

    it('reports type, size, comment and fingerprint for every key', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.identitiesAnswer(keys));

        const found = seen.ready[0].extra;
        assert.equal(found.length, keys.length);
        keys.forEach((key, i) => {
            assert.equal(found[i].type, key.expect.type);
            assert.equal(found[i].bits, key.expect.bits);
            assert.equal(found[i].comment, key.comment);
            assert.equal(found[i].fingerprint, md5(key.blob));
        });
    });

    it('replaces comments with key-N and keeps the key blobs when masking is on', () => {
        UserSettings.set('agent.mask_key_comment', 1);
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.identitiesAnswer(keys));

        const parsed = wire.parseIdentitiesAnswer(seen.ready[0].message);
        assert.equal(parsed.type, 12);
        assert.equal(parsed.count, keys.length);
        assert.equal(parsed.length + 4, parsed.consumed);
        assert.equal(seen.ready[0].message.length, parsed.consumed);
        parsed.keys.forEach((key, i) => {
            assert.equal(key.comment, `key-${i}`);
            assert.deepEqual(key.blob, keys[i].blob);
        });
    });

    it('masks an answer whose comments are all empty', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const many = Array.from({ length: 12 }, (_, i) => ({ blob: wire.ed25519Blob(i), comment: '' }));
        buf.receive(wire.identitiesAnswer(many));

        const parsed = wire.parseIdentitiesAnswer(seen.ready[0].message);
        assert.equal(parsed.count, 12);
        assert.equal(parsed.keys[11].comment, 'key-11');
    });

    it('forwards the original answer when masking is off', () => {
        UserSettings.set('agent.mask_key_comment', 0);
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        const msg = wire.identitiesAnswer(keys);
        buf.receive(msg);
        assert.deepEqual(seen.ready[0].message, msg);
    });

    it('handles an empty key list', () => {
        const buf = new lSSHBuffer('t');
        const seen = collect(buf);
        buf.receive(wire.identitiesAnswer([]));
        assert.deepEqual(seen.ready[0].extra, []);
        assert.equal(wire.parseIdentitiesAnswer(seen.ready[0].message).count, 0);
    });
});
