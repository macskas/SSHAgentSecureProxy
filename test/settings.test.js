const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const wire = require('./helpers/wire');
const UserSettings = require('../app/settings/usersettings');

describe('agent.remote_path validation', () => {
    let dir;

    before(() => {
        wire.silenceConsole();
        dir = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'sshproxy-settings-'));
    });

    after(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('accepts a socket that does not exist yet, with a warning', () => {
        const [code, message] = UserSettings.set('agent.remote_path', path.join(dir, 'not-yet.sock'));
        assert.equal(code, 2);
        assert.match(message, /does not exist yet/);
    });

    it('warns about a path that is not a socket', () => {
        const file = path.join(dir, 'plain-file');
        fs.writeFileSync(file, '');
        assert.deepEqual(UserSettings.set('agent.remote_path', file), [2, 'path is not a socket']);
    });

    it('accepts an existing socket', async () => {
        const sock = path.join(dir, 'agent.sock');
        const server = net.createServer().listen(sock);
        await once(server, 'listening');
        try {
            assert.deepEqual(UserSettings.set('agent.remote_path', sock), [1, 'OK']);
        } finally {
            server.close();
        }
    });

    it('rejects an empty value', () => {
        assert.equal(UserSettings.set('agent.remote_path', '')[0], 0);
    });
});
