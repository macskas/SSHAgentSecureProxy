const { describe, it, before, after, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const wire = require('./helpers/wire');
const { installShutdownHandlers, SHUTDOWN_SIGNALS } = require('../app/shutdownSignals');

const CHILD = path.join(__dirname, 'fixtures', 'shutdown-child.js');

describe('installShutdownHandlers', () => {
    const setup = (cleanup = () => {}) => {
        const proc = new EventEmitter();
        const calls = [];
        installShutdownHandlers({
            proc,
            cleanup: (reason) => { calls.push(`cleanup:${reason}`); cleanup(reason); },
            quit: (signal) => calls.push(`quit:${signal}`),
        });
        return { proc, calls };
    };

    before(() => wire.silenceConsole());

    for (const signal of SHUTDOWN_SIGNALS) {
        it(`cleans up before quitting on ${signal}`, () => {
            const { proc, calls } = setup();
            proc.emit(signal, signal);
            assert.deepEqual(calls, [`cleanup:${signal}`, `quit:${signal}`]);
        });
    }

    it('handles only the first of repeated signals', () => {
        const { proc, calls } = setup();
        proc.emit('SIGINT', 'SIGINT');
        proc.emit('SIGTERM', 'SIGTERM');
        assert.deepEqual(calls, ['cleanup:SIGINT', 'quit:SIGINT']);
    });

    it('still quits when the cleanup throws', () => {
        const { proc, calls } = setup(() => { throw new Error('boom'); });
        proc.emit('SIGTERM', 'SIGTERM');
        assert.deepEqual(calls, ['cleanup:SIGTERM', 'quit:SIGTERM']);
    });

    it('cleans up on a plain process exit', () => {
        const { proc, calls } = setup();
        proc.emit('exit', 0);
        assert.deepEqual(calls, ['cleanup:exit']);
    });
});

describe('agent socket after the proxy stops', { timeout: 60000 }, () => {
    let dir;
    let remotePath;
    let listenPath;
    let original;
    let originalConnections;
    const children = new Set();

    const startChild = async (mode = 'serve') => {
        const child = spawn(process.execPath, [CHILD, remotePath, listenPath, mode], { stdio: ['ignore', 'pipe', 'pipe'] });
        children.add(child);
        child.on('exit', () => children.delete(child));
        let out = '';
        let err = '';
        child.stderr.on('data', (d) => { err += d; });
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`child not ready: ${err}`)), 10000);
            child.stdout.on('data', (d) => {
                out += d;
                if (out.includes('__READY__')) {
                    clearTimeout(timer);
                    resolve();
                }
            });
            child.on('exit', (code) => reject(new Error(`child exited early with ${code}: ${err}`)));
        });
        return child;
    };

    const reachesOriginalAgent = async () => {
        const before = originalConnections;
        const sock = net.createConnection(remotePath);
        try {
            await once(sock, 'connect');
        } catch {
            return false;
        } finally {
            sock.destroy();
        }
        await new Promise((r) => setTimeout(r, 50));
        return originalConnections > before;
    };

    const overridden = () => fs.existsSync(`${remotePath}.original`);

    before(() => {
        dir = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'sshproxy-shutdown-'));
    });

    after(() => {
        for (const child of children) {
            child.kill('SIGKILL');
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });

    beforeEach(async () => {
        const sub = fs.mkdtempSync(path.join(dir, 'c'));
        remotePath = path.join(sub, 'agent.sock');
        listenPath = path.join(sub, 'listen.sock');
        originalConnections = 0;
        original = net.createServer((c) => { originalConnections++; c.destroy(); });
        original.listen(remotePath);
        await once(original, 'listening');
    });

    afterEach(() => {
        original.close();
    });

    for (const signal of SHUTDOWN_SIGNALS) {
        it(`is restored when the proxy gets ${signal}`, async () => {
            const child = await startChild();
            assert.equal(overridden(), true, 'proxy did not take over the socket');
            assert.equal(await reachesOriginalAgent(), false);

            child.kill(signal);
            const [code] = await once(child, 'exit');

            assert.equal(code, 0);
            assert.equal(overridden(), false);
            assert.equal(await reachesOriginalAgent(), true);
        });
    }

    it('is restored when the proxy process exits on its own', async () => {
        const child = await startChild('exit');
        await once(child, 'exit');
        assert.equal(overridden(), false);
        assert.equal(await reachesOriginalAgent(), true);
    });

    it('is left alone by a second instance that quits', async () => {
        const first = await startChild();
        const second = await startChild('second-instance');

        second.kill('SIGTERM');
        await once(second, 'exit');
        assert.equal(overridden(), true, 'second instance restored the socket of the first one');

        first.kill('SIGTERM');
        await once(first, 'exit');
        assert.equal(overridden(), false);
        assert.equal(await reachesOriginalAgent(), true);
    });

    it('is recovered by the next start after the proxy was killed outright', async () => {
        const killed = await startChild();
        killed.kill('SIGKILL');
        await once(killed, 'exit');
        assert.equal(overridden(), true);
        assert.equal(await reachesOriginalAgent(), false);

        const next = await startChild();
        assert.equal(overridden(), true);
        next.kill('SIGTERM');
        await once(next, 'exit');
        assert.equal(await reachesOriginalAgent(), true);
    });
});
