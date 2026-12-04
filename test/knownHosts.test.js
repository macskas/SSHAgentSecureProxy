const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createKnownHosts, parseSshConfig } = require('../app/ssh-agent/knownHosts');

const haveSshKeygen = spawnSync('sh', ['-c', 'command -v ssh-keygen']).status === 0;

describe('host names from known_hosts and the ssh config', { skip: !haveSshKeygen && 'ssh-keygen not installed' }, () => {
    let home;
    let sshDir;
    const keys = {};

    const blobOf = (name) => Buffer.from(keys[name].split(' ')[1], 'base64');
    const knownHostsFile = () => path.join(sshDir, 'known_hosts');
    const hashKnownHosts = () => {
        spawnSync('ssh-keygen', ['-q', '-H', '-f', knownHostsFile()]);
        fs.rmSync(`${knownHostsFile()}.old`, { force: true });
    };
    const touchLater = (file) => {
        const later = new Date(Date.now() + 5000);
        fs.utimesSync(file, later, later);
    };

    before(() => {
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'sshproxy-kh-'));
        sshDir = path.join(home, '.ssh');
        fs.mkdirSync(path.join(sshDir, 'conf.d'), { recursive: true });
        for (const name of ['jump', 'db', 'web', 'plain', 'unknown', 'matched', 'later']) {
            const file = path.join(home, name);
            spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]);
            keys[name] = fs.readFileSync(`${file}.pub`, 'utf8').trim().split(' ').slice(0, 2).join(' ');
        }
        fs.writeFileSync(path.join(sshDir, 'config'), [
            'Host jump01 jump01.example',
            '    HostName 10.0.0.1',
            'Host db01',
            '    HostName=10.0.0.2',
            '    Port 2222',
            'Host *.wild',
            '    User nobody',
            'Match host matched',
            '    HostName 10.9.9.9',
            'Include conf.d/*',
            '',
        ].join('\n'));
        fs.writeFileSync(path.join(sshDir, 'conf.d', 'web'), 'Host web01\n  HostName 10.0.0.3\n');
        fs.writeFileSync(knownHostsFile(), [
            `10.0.0.1 ${keys.jump}`,
            `[10.0.0.2]:2222 ${keys.db}`,
            `web01 ${keys.web}`,
            `10.1.1.1 ${keys.unknown}`,
            `10.9.9.9 ${keys.matched}`,
            '',
        ].join('\n'));
        hashKnownHosts();
        fs.appendFileSync(knownHostsFile(), `# a comment\n@cert-authority *.example ${keys.web}\nplain.example,[plain.example]:2022 ${keys.plain}\n`);
    });

    after(() => fs.rmSync(home, { recursive: true, force: true }));

    it('reads Host, HostName and Port, also from included files, and skips Match blocks', () => {
        const { blocks, files } = parseSshConfig({ home });
        assert.deepEqual(blocks, [
            { aliases: ['jump01', 'jump01.example'], hostname: '10.0.0.1', port: '' },
            { aliases: ['db01'], hostname: '10.0.0.2', port: '2222' },
            { aliases: ['web01'], hostname: '10.0.0.3', port: '' },
        ]);
        assert.equal(files.length, 2);
    });

    it('names a hashed host by the alias and address from the config', () => {
        const kh = createKnownHosts({ home });
        assert.deepEqual(kh.lookup(blobOf('jump')), ['jump01', 'jump01.example', '10.0.0.1']);
        assert.deepEqual(kh.lookup(blobOf('web')), ['web01', '10.0.0.3']);
    });

    it('matches a host on a non-standard port', () => {
        assert.deepEqual(createKnownHosts({ home }).lookup(blobOf('db')), ['db01', '10.0.0.2']);
    });

    it('takes plain names as they are', () => {
        assert.deepEqual(createKnownHosts({ home }).lookup(blobOf('plain')), ['plain.example', 'plain.example:2022']);
    });

    it('has no name for a hashed host the config does not mention', () => {
        const kh = createKnownHosts({ home });
        assert.deepEqual(kh.lookup(blobOf('unknown')), []);
        assert.deepEqual(kh.lookup(blobOf('matched')), []);
    });

    it('picks up new hosts once known_hosts or the config changes', () => {
        const kh = createKnownHosts({ home });
        assert.deepEqual(kh.lookup(blobOf('later')), []);

        fs.appendFileSync(path.join(sshDir, 'conf.d', 'web'), 'Host later01\n  HostName 10.0.0.4\n');
        const hashed = spawnSync('sh', ['-c', `printf '10.0.0.4 %s\\n' "${keys.later}" > "$1" && ssh-keygen -q -H -f "$1" && cat "$1"`, 'sh', path.join(home, 'later_kh')], { encoding: 'utf8' }).stdout;
        fs.appendFileSync(knownHostsFile(), hashed);
        touchLater(knownHostsFile());
        touchLater(path.join(sshDir, 'conf.d', 'web'));

        assert.deepEqual(kh.lookup(blobOf('later')), ['later01', '10.0.0.4']);
    });

    it('copes with a missing home', () => {
        assert.deepEqual(createKnownHosts({ home: path.join(home, 'nope') }).lookup(blobOf('jump')), []);
    });
});
