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
const UserSettings = require('../app/settings/usersettings');
const globalEvents = require('../app/globalEvents');
const { createKnownHosts } = require('../app/ssh-agent/knownHosts');

const SSHD = '/usr/sbin/sshd';
const haveTools = process.platform === 'linux' && fs.existsSync(SSHD)
    && ['ssh', 'ssh-agent', 'ssh-add', 'ssh-keygen'].every((tool) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0);

const freePort = async () => {
    const server = net.createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    server.close();
    await once(server, 'close');
    return port;
};

const waitFor = async (predicate, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (!(await predicate())) {
        if (Date.now() > deadline) {
            throw new Error('condition not met in time');
        }
        await new Promise((r) => setTimeout(r, 20));
    }
};

const portOpen = (port) => new Promise((resolve) => {
    const sock = net.createConnection(port, '127.0.0.1');
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('error', () => resolve(false));
});

const run = (cmd, args, env = {}) => new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stderr }));
});

const fingerprintOf = (pub) => spawnSync('ssh-keygen', ['-lf', pub], { encoding: 'utf8' }).stdout.split(' ')[1];

describe('which server a real ssh signs for', { skip: !haveTools && 'needs linux with sshd and the OpenSSH client tools', timeout: 60000 }, () => {
    const user = os.userInfo().username;
    const daemons = [];
    let home;
    let agent;
    let agentSock;
    let proxySock;
    let proxy;
    let sshConfig;
    let seen;

    const onRequest = (clientId, info) => {
        seen.push(info);
        setImmediate(() => pending.accept(clientId));
    };

    const ssh = (...args) => run('ssh', ['-F', sshConfig, ...args], { SSH_AUTH_SOCK: proxySock });

    const startSshd = async (name) => {
        const hostKey = path.join(home, `host_${name}`);
        spawnSync('ssh-keygen', ['-q', '-t', name === 'jump' ? 'ed25519' : 'ecdsa', '-N', '', '-f', hostKey]);
        const port = await freePort();
        const conf = path.join(home, `sshd_${name}.conf`);
        fs.writeFileSync(conf, [
            `Port ${port}`,
            'ListenAddress 127.0.0.1',
            `HostKey ${hostKey}`,
            `PidFile ${path.join(home, `sshd_${name}.pid`)}`,
            `AuthorizedKeysFile ${path.join(home, 'authorized_keys')}`,
            'UsePAM no',
            'StrictModes no',
            'PasswordAuthentication no',
            'KbdInteractiveAuthentication no',
            'AllowAgentForwarding yes',
            'LogLevel ERROR',
            '',
        ].join('\n'));
        const daemon = spawn(SSHD, ['-D', '-e', '-f', conf], { stdio: 'ignore' });
        daemons.push(daemon);
        await waitFor(() => portOpen(port));
        return { port, fingerprint: fingerprintOf(`${hostKey}.pub`) };
    };

    let jump;
    let target;
    let unavailable = false;

    before(async () => {
        wire.silenceConsole();
        UserSettings.set('controls.autoapprove_seconds', 0);
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'sshproxy-host-'));
        fs.mkdirSync(path.join(home, '.ssh'));
        agentSock = path.join(home, 'agent.sock');
        proxySock = path.join(home, 'proxy.sock');

        const userKey = path.join(home, 'id_user');
        spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', userKey]);
        fs.copyFileSync(`${userKey}.pub`, path.join(home, 'authorized_keys'));

        try {
            jump = await startSshd('jump');
            target = await startSshd('target');
        } catch (e) {
            unavailable = `sshd does not start here (${e.message})`;
            return;
        }

        sshConfig = path.join(home, '.ssh', 'config');
        fs.writeFileSync(sshConfig, [
            'Host jump01',
            '    HostName 127.0.0.1',
            `    Port ${jump.port}`,
            'Host target01',
            '    HostName 127.0.0.1',
            `    Port ${target.port}`,
            'Host *',
            `    User ${user}`,
            `    UserKnownHostsFile ${path.join(home, '.ssh', 'known_hosts')}`,
            '    GlobalKnownHostsFile /dev/null',
            '    StrictHostKeyChecking accept-new',
            '    HashKnownHosts yes',
            '    BatchMode yes',
            '    IdentityFile none',
            '',
        ].join('\n'));

        agent = spawn('ssh-agent', ['-D', '-a', agentSock], { stdio: 'ignore' });
        await waitFor(() => fs.existsSync(agentSock));
        assert.equal((await run('ssh-add', ['-q', userKey], { SSH_AUTH_SOCK: agentSock })).code, 0);

        IncomingSSHAgentConnection.useKnownHosts(createKnownHosts({ home }));
        proxy = net.createServer((client) => new IncomingSSHAgentConnection(client, agentSock));
        proxy.listen(proxySock);
        await once(proxy, 'listening');

        globalEvents.on('pendingRequests.new', onRequest);
    });

    after(async () => {
        globalEvents.off('pendingRequests.new', onRequest);
        proxy?.close();
        for (const child of [agent, ...daemons]) {
            if (child && child.exitCode === null) {
                const exited = once(child, 'exit');
                child.kill();
                await exited;
            }
        }
        if (home) {
            fs.rmSync(home, { recursive: true, force: true });
        }
    });

    afterEach(() => {
        seen = [];
    });

    it('names the server of a direct connection', async (t) => {
        if (unavailable) return t.skip(unavailable);
        seen = [];
        const res = await ssh('target01', 'true');
        assert.equal(res.code, 0, res.stderr);
        assert.equal(seen.length, 1);
        const [info] = seen;
        assert.equal(info.username, user);
        assert.ok(info.host_key, 'expected a host-bound request');
        assert.equal(info.host.fingerprint, target.fingerprint);
        assert.deepEqual(info.host.names, ['target01', '127.0.0.1']);
        assert.deepEqual(info.host.via, []);
        assert.equal(info.host_label, 'target01 / 127.0.0.1');
        assert.equal(info.host_log, `target01 / 127.0.0.1 (${target.fingerprint})`);
        assert.equal(info.ssh_version, 'OpenSSH client >= 8.9, server >= 8.9');
    });

    it('finds the server through the session bind when ssh signs unbound', async (t) => {
        if (unavailable) return t.skip(unavailable);
        seen = [];
        const res = await ssh('-o', 'PubkeyAuthentication=unbound', 'target01', 'true');
        assert.equal(res.code, 0, res.stderr);
        const [info] = seen;
        assert.equal(info.host_key, false);
        assert.equal(info.host.fingerprint, target.fingerprint);
        assert.equal(info.ssh_version, 'OpenSSH client >= 8.9, server ?');
    });

    it('shows the jump host in front of the server for a forwarded agent', async (t) => {
        if (unavailable) return t.skip(unavailable);
        seen = [];
        const res = await ssh('-A', 'jump01', `ssh -F ${sshConfig} target01 true`);
        assert.equal(res.code, 0, res.stderr);
        assert.equal(seen.length, 2);
        assert.equal(seen[0].host.fingerprint, jump.fingerprint);
        assert.deepEqual(seen[0].host.via, []);
        const hop = seen[1].host;
        assert.equal(hop.fingerprint, target.fingerprint);
        assert.deepEqual(hop.via.map((h) => h.fingerprint), [jump.fingerprint]);
        assert.equal(seen[1].host_label, 'target01 / 127.0.0.1 via jump01 / 127.0.0.1');
    });

    it('ignores a session bind the agent refused', async (t) => {
        if (unavailable) return t.skip(unavailable);
        const sessionId = Buffer.alloc(32, 4);
        const fakeHostKey = wire.ed25519Blob(8);
        const bindMsg = wire.frame(27, Buffer.concat([
            wire.sshString('session-bind@openssh.com'),
            wire.sshString(fakeHostKey),
            wire.sshString(sessionId),
            wire.sshString(Buffer.alloc(83, 1)),
            Buffer.from([0]),
        ]));
        const data = Buffer.concat([
            wire.sshString(sessionId),
            Buffer.from([50]),
            wire.sshString(user),
            wire.sshString('ssh-connection'),
            wire.sshString('publickey'),
            Buffer.from([1]),
            wire.sshString('ssh-ed25519'),
            wire.sshString(wire.ed25519Blob()),
        ]);

        const sock = net.createConnection(proxySock);
        await once(sock, 'connect');
        const replies = [];
        sock.on('data', (d) => replies.push(d));
        sock.write(bindMsg);
        await waitFor(() => replies.length > 0);
        assert.notEqual(Buffer.concat(replies)[4], 6, 'the agent accepted a forged bind');

        seen = [];
        sock.write(wire.signRequest(wire.ed25519Blob(), data));
        await waitFor(() => seen.length === 1);
        assert.equal(seen[0].username, user);
        assert.equal(seen[0].host, false);
        sock.destroy();
    });
});
