const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { estimateSshVersion, sshVersionText } = require('../app/ssh-agent/sshVersion');

const text = (input) => sshVersionText(estimateSshVersion(input));

describe('ssh version estimate', () => {
    it('puts a host-bound request at 8.9+ on both ends', () => {
        assert.equal(text({ keyType: 'ssh-ed25519', pkalg: 'ssh-ed25519', hostbound: true }), 'OpenSSH client >= 8.9, server >= 8.9');
    });

    it('puts a bound client at 8.9+ and says nothing it cannot know about the server', () => {
        assert.equal(text({ keyType: 'ssh-ed25519', pkalg: 'ssh-ed25519', bound: true }), 'OpenSSH client >= 8.9, server ?');
    });

    it('caps an unbound client below 8.9 and keeps other clients in play', () => {
        assert.equal(text({ keyType: 'ssh-ed25519', pkalg: 'ssh-ed25519' }), 'OpenSSH client 6.5..<8.9 or not OpenSSH, server ?');
        assert.equal(text({ keyType: 'ecdsa-sha2-nistp256', pkalg: 'ecdsa-sha2-nistp256' }), 'OpenSSH client 5.7..<8.9 or not OpenSSH, server ?');
    });

    it('takes 7.2 from an rsa-sha2 signature, by name or by agent flag', () => {
        assert.equal(text({ keyType: 'ssh-rsa', pkalg: 'rsa-sha2-512', flags: 4 }), 'OpenSSH client 7.2..<8.9 or not OpenSSH, server >= 7.2');
        assert.equal(text({ keyType: 'ssh-rsa', pkalg: 'ssh-rsa', flags: 2 }), 'OpenSSH client 7.2..<8.9 or not OpenSSH, server >= 7.2');
    });

    it('flags a SHA-1 ssh-rsa fallback from a modern client as an old server', () => {
        assert.equal(text({ keyType: 'ssh-rsa', pkalg: 'ssh-rsa', flags: 0, bound: true }),
            'LEGACY OpenSSH client >= 8.9, server < 7.2, SHA-1 ssh-rsa: the server offers no rsa-sha2, the client re-enabled ssh-rsa');
    });

    it('cannot tell which end is old when an unbound client signs with ssh-rsa', () => {
        assert.equal(text({ keyType: 'ssh-rsa', pkalg: 'ssh-rsa' }),
            'LEGACY OpenSSH client < 8.9 or not OpenSSH, server ?, SHA-1 ssh-rsa: client or server older than 7.2');
    });

    it('calls ssh-rsa on a host-bound request forced', () => {
        assert.match(text({ keyType: 'ssh-rsa', pkalg: 'ssh-rsa', hostbound: true }), /^LEGACY .*server >= 8\.9, SHA-1 ssh-rsa forced by the client config$/);
    });

    it('flags DSA', () => {
        assert.equal(text({ keyType: 'ssh-dss', pkalg: 'ssh-dss' }), 'LEGACY OpenSSH client < 8.9 or not OpenSSH, server ?, DSA: off by default since 7.0, gone in 10.0');
        assert.match(text({ keyType: 'ssh-dss', pkalg: 'ssh-dss', bound: true }), /^LEGACY OpenSSH client 8\.9\.\.<10\.0, /);
    });

    it('knows security keys and certificates', () => {
        assert.match(text({ keyType: 'sk-ssh-ed25519@openssh.com', pkalg: 'sk-ssh-ed25519@openssh.com' }), /^OpenSSH client 8\.2\.\.<8\.9/);
        assert.match(text({ keyType: 'ssh-rsa-cert-v01@openssh.com', pkalg: 'rsa-sha2-256-cert-v01@openssh.com' }), /^OpenSSH client 7\.2\.\.<8\.9/);
    });
});
