const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const wire = require('./helpers/wire');
const IncomingSSHAgentConnection = require('../app/ssh-agent/IncomingSSHAgentConnection');
const pending = require('../app/ssh-agent/pendingRequests');
const SSHModes = require('../app/ui/SSHModesLockAndBypass');
const UserSettings = require('../app/settings/usersettings');
const globalEvents = require('../app/globalEvents');

const haveOpenSSH = ['ssh-agent', 'ssh-add', 'ssh-keygen']
    .every((tool) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0);

const run = (cmd, args, { sock, input } = {}) => {
    const child = spawn(cmd, args, {
        env: { ...process.env, SSH_AUTH_SOCK: sock, SSH_ASKPASS: '', DISPLAY: '' },
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdin.end(input);
    const done = new Promise((resolve) => {
        child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
    });
    return { child, done };
};

const waitFor = async (predicate, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (!predicate()) {
        if (Date.now() > deadline) {
            throw new Error('condition not met in time');
        }
        await new Promise((r) => setTimeout(r, 20));
    }
};

const nextRequest = () => once(globalEvents, 'pendingRequests.new', { signal: AbortSignal.timeout(5000) });

const startProxy = async (socketPath, remotePath) => {
    const server = net.createServer((client) => new IncomingSSHAgentConnection(client, remotePath));
    server.listen(socketPath);
    await once(server, 'listening');
    return server;
};

const rawExchange = async (socketPath, bytes) => {
    const sock = net.createConnection(socketPath);
    await once(sock, 'connect');
    const chunks = [];
    sock.on('data', (d) => chunks.push(d));
    sock.write(bytes);
    await once(sock, 'close');
    return Buffer.concat(chunks);
};

describe('proxy in front of a real ssh-agent', { skip: !haveOpenSSH && 'OpenSSH tools not installed', timeout: 60000 }, () => {
    let dir;
    let agent;
    let agentSock;
    let proxySock;
    let proxy;
    let keyPub;
    let counter = 0;

    const sign = (content) => {
        const file = path.join(dir, `data-${++counter}`);
        fs.writeFileSync(file, content || `payload ${counter} ${Date.now()}`);
        const job = run('ssh-keygen', ['-Y', 'sign', '-f', keyPub, '-n', 'test', file], { sock: proxySock });
        return { ...job, file, sig: `${file}.sig` };
    };

    before(async () => {
        wire.silenceConsole();
        const socketSafeTmp = process.platform === 'darwin' ? '/tmp' : os.tmpdir();
        dir = fs.mkdtempSync(path.join(socketSafeTmp, 'sshproxy-test-'));
        agentSock = path.join(dir, 'agent.sock');
        proxySock = path.join(dir, 'proxy.sock');

        agent = spawn('ssh-agent', ['-D', '-a', agentSock], { stdio: 'ignore' });
        await waitFor(() => fs.existsSync(agentSock));

        const key = path.join(dir, 'id_ed25519');
        keyPub = `${key}.pub`;
        assert.equal((await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'secret-comment', '-f', key]).done).code, 0);
        assert.equal((await run('ssh-add', ['-q', key], { sock: agentSock }).done).code, 0);
        fs.unlinkSync(key);

        proxy = await startProxy(proxySock, agentSock);
    });

    after(async () => {
        proxy?.close();
        if (agent && agent.exitCode === null) {
            const exited = once(agent, 'exit');
            agent.kill();
            await exited;
        }
        if (dir) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    afterEach(() => {
        SSHModes.setManualMode(false);
        UserSettings.set('agent.mask_key_comment', 1);
        UserSettings.set('controls.autoapprove_seconds', 0);
        pending.denyAll();
    });

    it('lists the keys with masked comments', async () => {
        const res = await run('ssh-add', ['-l'], { sock: proxySock }).done;
        assert.equal(res.code, 0, res.stderr);
        assert.match(res.stdout, /^256 SHA256:\S+ key-0 \(ED25519\)$/m);
        assert.doesNotMatch(res.stdout, /secret-comment/);
    });

    it('lists the real comments when masking is off', async () => {
        UserSettings.set('agent.mask_key_comment', 0);
        const res = await run('ssh-add', ['-l'], { sock: proxySock }).done;
        assert.equal(res.code, 0, res.stderr);
        assert.match(res.stdout, /secret-comment/);
    });

    it('returns the same public key as the agent itself', async () => {
        const direct = await run('ssh-add', ['-L'], { sock: agentSock }).done;
        const proxied = await run('ssh-add', ['-L'], { sock: proxySock }).done;
        const keyOf = (out) => out.trim().split(' ').slice(0, 2).join(' ');
        assert.equal(keyOf(proxied.stdout), keyOf(direct.stdout));
    });

    it('holds a sign request until it is approved, then returns a valid signature', async () => {
        const announced = nextRequest();
        const job = sign();
        const [clientId, info] = await announced;

        await new Promise((r) => setTimeout(r, 300));
        assert.equal(job.child.exitCode, null, 'signing finished before approval');
        assert.equal(pending.getRequestCount(), 1);
        assert.match(info.fingerprint, /^[0-9a-f]{32}$/);

        pending.accept(clientId);
        const res = await job.done;
        assert.equal(res.code, 0, res.stderr);

        const check = await run('ssh-keygen', ['-Y', 'check-novalidate', '-n', 'test', '-s', job.sig], {
            input: fs.readFileSync(job.file),
        }).done;
        assert.equal(check.code, 0, check.stderr);
    });

    it('fails the signature when the request is denied', async () => {
        const announced = nextRequest();
        const job = sign();
        const [clientId] = await announced;

        pending.deny(clientId);
        const res = await job.done;
        assert.notEqual(res.code, 0);
        assert.equal(fs.existsSync(job.sig), false);
    });

    it('signs without asking in bypass mode', async () => {
        SSHModes.setManualMode('bypass');
        let asked = false;
        const onNew = () => { asked = true; };
        globalEvents.on('pendingRequests.new', onNew);

        const res = await sign().done;
        globalEvents.off('pendingRequests.new', onNew);

        assert.equal(res.code, 0, res.stderr);
        assert.equal(asked, false);
    });

    it('refuses every operation in blocked mode', async () => {
        SSHModes.setManualMode('blocked');
        const list = await run('ssh-add', ['-l'], { sock: proxySock }).done;
        assert.notEqual(list.code, 0);

        const signed = await sign().done;
        assert.notEqual(signed.code, 0);
        assert.equal(pending.getRequestCount(), 0);
    });

    it('drops a pending request when the client goes away', async () => {
        const announced = nextRequest();
        const job = sign();
        await announced;
        assert.equal(pending.getRequestCount(), 1);

        job.child.kill('SIGKILL');
        await job.done;
        await waitFor(() => pending.getRequestCount() === 0);
    });

    it('serves several clients in parallel while one waits for approval', async () => {
        const announced = nextRequest();
        const job = sign();
        const [clientId] = await announced;

        const lists = await Promise.all([1, 2, 3].map(() => run('ssh-add', ['-l'], { sock: proxySock }).done));
        lists.forEach((res) => assert.equal(res.code, 0, res.stderr));

        pending.accept(clientId);
        assert.equal((await job.done).code, 0);
    });

    it('passes key management through to the agent', async () => {
        const extra = path.join(dir, 'id_extra');
        assert.equal((await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'extra', '-f', extra]).done).code, 0);

        assert.equal((await run('ssh-add', ['-q', extra], { sock: proxySock }).done).code, 0);
        const listed = await run('ssh-add', ['-l'], { sock: agentSock }).done;
        assert.match(listed.stdout, / extra \(ED25519\)/);

        assert.equal((await run('ssh-add', ['-q', '-d', `${extra}.pub`], { sock: proxySock }).done).code, 0);
        const after = await run('ssh-add', ['-l'], { sock: agentSock }).done;
        assert.doesNotMatch(after.stdout, / extra /);
    });

    it('answers a malformed message with a failure and closes the connection', async () => {
        const reply = await rawExchange(proxySock, wire.uint32(0));
        assert.deepEqual(reply, Buffer.from([0, 0, 0, 1, 5]));
    });

    it('answers a message above 256 KiB with a failure without waiting for its body', async () => {
        const reply = await rawExchange(proxySock, wire.uint32(16 * 1024 * 1024));
        assert.deepEqual(reply, Buffer.from([0, 0, 0, 1, 5]));
    });

    it('answers with a failure when the real agent is not reachable', async () => {
        const deadSock = path.join(dir, 'dead-proxy.sock');
        const server = await startProxy(deadSock, path.join(dir, 'no-such-agent.sock'));
        try {
            const reply = await rawExchange(deadSock, wire.frame(11));
            assert.deepEqual(reply, Buffer.from([0, 0, 0, 1, 5]));
        } finally {
            server.close();
        }
    });
});
