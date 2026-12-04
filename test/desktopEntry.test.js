const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ensureDesktopEntry, desktopEntryContent } = require('../app/ui/desktopEntry');

const haveValidator = spawnSync('sh', ['-c', 'command -v desktop-file-validate']).status === 0;
const iconFile = path.join(__dirname, '..', 'app', 'resources', 'agent-icon-default.png');

describe('desktop entry for the AppImage', () => {
    let home;
    let entryFile;
    let iconTarget;
    const env = {};

    beforeEach(() => {
        home = fs.mkdtempSync(path.join(os.tmpdir(), 'sshproxy-desktop-'));
        entryFile = path.join(home, '.local', 'share', 'applications', 'ssh-agent-secure-ui.desktop');
        iconTarget = path.join(home, '.local', 'share', 'icons', 'hicolor', '512x512', 'apps', 'ssh-agent-secure-ui.png');
    });

    afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

    const ensure = (appImage, extra = {}) => ensureDesktopEntry({ appImage, iconFile, env, home, ...extra });

    it('creates the entry named after the desktop-entry hint electron sends, and installs the icon', () => {
        const result = ensure('/home/me/Applications/SSHAgentSecureUI-1.0.8.AppImage');
        assert.deepEqual(result, { status: 'created', file: entryFile });
        const text = fs.readFileSync(entryFile, 'utf8');
        assert.match(text, /^Exec="\/home\/me\/Applications\/SSHAgentSecureUI-1\.0\.8\.AppImage"$/m);
        assert.equal(text.match(/^Icon=(.*)$/m)[1], iconTarget);
        assert.match(text, /^StartupWMClass=ssh-agent-secure-ui$/m);
        assert.deepEqual(fs.readFileSync(iconTarget), fs.readFileSync(iconFile));
        assert.equal(fs.statSync(entryFile).mode & 0o111, 0);
    });

    it('moves an entry written with a themed icon name to the absolute icon path', () => {
        fs.mkdirSync(path.dirname(entryFile), { recursive: true });
        fs.writeFileSync(entryFile, desktopEntryContent('/home/me/Applications/SSHAgentSecureUI.AppImage'));
        assert.match(fs.readFileSync(entryFile, 'utf8'), /^Icon=ssh-agent-secure-ui$/m);
        assert.equal(ensure('/home/me/Applications/SSHAgentSecureUI.AppImage').status, 'updated');
        assert.equal(fs.readFileSync(entryFile, 'utf8').match(/^Icon=(.*)$/m)[1], iconTarget);
    });

    it('leaves an up to date entry untouched', () => {
        ensure('/home/me/Applications/SSHAgentSecureUI.AppImage');
        const before = fs.statSync(entryFile).mtimeMs;
        assert.equal(ensure('/home/me/Applications/SSHAgentSecureUI.AppImage').status, 'unchanged');
        assert.equal(fs.statSync(entryFile).mtimeMs, before);
    });

    it('follows the AppImage to its new file name after an update', () => {
        ensure('/home/me/Applications/SSHAgentSecureUI-1.0.8.AppImage');
        assert.equal(ensure('/home/me/Applications/SSHAgentSecureUI-1.0.9.AppImage').status, 'updated');
        assert.match(fs.readFileSync(entryFile, 'utf8'), /^Exec="\/home\/me\/Applications\/SSHAgentSecureUI-1\.0\.9\.AppImage"$/m);
    });

    it('does not touch an entry it did not write', () => {
        fs.mkdirSync(path.dirname(entryFile), { recursive: true });
        fs.writeFileSync(entryFile, '[Desktop Entry]\nType=Application\nName=mine\nExec=/usr/bin/mine\n');
        assert.equal(ensure('/home/me/Applications/SSHAgentSecureUI.AppImage').status, 'foreign');
        assert.match(fs.readFileSync(entryFile, 'utf8'), /Name=mine/);
    });

    it('honours XDG_DATA_HOME', () => {
        const dataHome = path.join(home, 'data');
        const result = ensure('/home/me/Applications/SSHAgentSecureUI.AppImage', { env: { XDG_DATA_HOME: dataHome } });
        assert.equal(result.file, path.join(dataHome, 'applications', 'ssh-agent-secure-ui.desktop'));
    });

    it('skips without an absolute AppImage path', () => {
        assert.equal(ensure('').status, 'skipped');
        assert.equal(ensure('relative/App.AppImage').status, 'skipped');
        assert.equal(fs.existsSync(entryFile), false);
    });

    it('quotes paths with spaces and shell characters in Exec', () => {
        ensure('/home/me/My Apps/$weird "name".AppImage');
        assert.match(fs.readFileSync(entryFile, 'utf8'), /^Exec="\/home\/me\/My Apps\/\\\$weird \\"name\\"\.AppImage"$/m);
    });

    for (const appImage of ['/home/me/Applications/SSHAgentSecureUI.AppImage', '/home/me/My Apps/$weird "name".AppImage']) {
        it(`passes desktop-file-validate for ${appImage}`, { skip: !haveValidator && 'desktop-file-validate not installed' }, () => {
            const file = path.join(home, 'check.desktop');
            fs.writeFileSync(file, desktopEntryContent(appImage, '/home/me/.local/share/icons/hicolor/512x512/apps/ssh-agent-secure-ui.png'));
            const res = spawnSync('desktop-file-validate', [file], { encoding: 'utf8' });
            assert.equal(res.status, 0, res.stdout + res.stderr);
            assert.equal(res.stdout.trim(), '');
        });
    }
});
