const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { formatLogMessage } = require('../app/ui/logFormat');

const fp = 'SHA256:H0jaG/0CRGmwvVBxDN27ffpTbYmJKxGiuEdi1PqTVk4';

describe('log message formatting', () => {
    it('escapes html before adding any markup', () => {
        assert.equal(formatLogMessage('<img src=x onerror=alert(1)> & "q"'), '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;');
    });

    it('sets host key fingerprints apart', () => {
        assert.equal(formatLogMessage(`host: db01 (${fp})`), `<span class="log-key">host:</span> db01 (<span class="log-fp">${fp}</span>)`);
    });

    it('colours the decision', () => {
        assert.match(formatLogMessage('Sign request manually approved. type: ssh'), /<span class="log-ok">manually approved<\/span>/);
        assert.match(formatLogMessage('Sign request automatically approved (bypass mode). type: ssh'), /<span class="log-ok">automatically approved<\/span>/);
        assert.match(formatLogMessage('Sign request manually denied. type: ssh'), /<span class="log-bad">manually denied<\/span>/);
        assert.match(formatLogMessage('operation blocked: SSH2_AGENTC_SIGN_REQUEST'), /<span class="log-bad">operation blocked<\/span>/);
    });

    it('dims the ssh version and flags legacy algorithms', () => {
        const html = formatLogMessage('username: root, LEGACY OpenSSH client >= 5.7, server ?, SHA-1 ssh-rsa: client or server older than 7.2');
        assert.match(html, /<span class="log-ver"><span class="log-legacy">LEGACY<\/span> OpenSSH client &gt;= 5\.7, server \?, SHA-1 ssh-rsa: client or server older than 7\.2<\/span>$/);
        assert.match(formatLogMessage('host: x, OpenSSH client >= 8.9, server >= 8.9'), /<span class="log-ver">OpenSSH client &gt;= 8\.9, server &gt;= 8\.9<\/span>$/);
    });

    it('leaves plain messages alone', () => {
        assert.equal(formatLogMessage('hotkeys: using electron globalShortcut (not a Wayland session)'), 'hotkeys: using electron globalShortcut (not a Wayland session)');
        assert.equal(formatLogMessage(undefined), '');
    });
});
