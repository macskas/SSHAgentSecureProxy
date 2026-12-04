const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { chooseHotkeyBackend, compareVersions, electronHasPortalFix, PORTAL_SHORTCUTS_FIXED_IN } = require('../app/hotkeys/hotkeyBackend');
const { acceleratorToXdgTrigger } = require('../app/hotkeys/xdgTrigger');

const wayland = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' };
const x11 = { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' };

const choose = (overrides) => chooseHotkeyBackend({
    platform: 'linux',
    env: wayland,
    electronVersion: '45.6.1',
    ...overrides,
}).backend;

describe('hotkey backend choice', () => {
    it('uses the portal on Wayland with an affected electron', () => {
        assert.equal(choose({}), 'portal');
        assert.equal(choose({ env: { WAYLAND_DISPLAY: 'wayland-0' } }), 'portal');
        assert.equal(choose({ env: { XDG_SESSION_TYPE: 'wayland' } }), 'portal');
        assert.equal(choose({ ozonePlatform: 'wayland' }), 'portal');
        assert.equal(choose({ ozonePlatformHint: 'auto' }), 'portal');
    });

    it('keeps electron on an X11 session', () => {
        assert.equal(choose({ env: x11 }), 'electron');
        assert.equal(choose({ env: {} }), 'electron');
    });

    it('keeps electron when electron itself is forced onto X11', () => {
        assert.equal(choose({ ozonePlatform: 'x11' }), 'electron');
        assert.equal(choose({ ozonePlatformHint: 'x11' }), 'electron');
    });

    it('keeps electron outside linux, whatever the setting says', () => {
        assert.equal(choose({ platform: 'darwin' }), 'electron');
        assert.equal(choose({ platform: 'darwin', setting: 'portal' }), 'electron');
    });

    it('keeps electron once electron ships the fix', () => {
        assert.equal(choose({ fixedIn: '46.2.0', electronVersion: '46.1.9' }), 'portal');
        assert.equal(choose({ fixedIn: '46.2.0', electronVersion: '46.2.0' }), 'electron');
        assert.equal(choose({ fixedIn: '46.2.0', electronVersion: '47.0.0-beta.1' }), 'electron');
    });

    it('treats every electron as affected while no fixed release is known', () => {
        assert.equal(PORTAL_SHORTCUTS_FIXED_IN, null);
        assert.equal(electronHasPortalFix('99.0.0'), false);
        assert.equal(choose({ electronVersion: '99.0.0' }), 'portal');
    });

    it('follows controls.hotkey_backend when it is not auto', () => {
        assert.equal(choose({ setting: 'electron' }), 'electron');
        assert.equal(choose({ setting: 'portal', env: x11 }), 'portal');
        assert.equal(choose({ setting: 'auto', env: x11 }), 'electron');
    });

    it('says why it chose a backend', () => {
        const { reason } = chooseHotkeyBackend({ platform: 'linux', env: x11, electronVersion: '45.6.1' });
        assert.match(reason, /not a Wayland session/);
    });

    it('compares electron versions numerically', () => {
        assert.equal(compareVersions('45.10.0', '45.9.9'), 1);
        assert.equal(compareVersions('45.6.1', '45.6.1'), 0);
        assert.equal(compareVersions('44.9.9', '45.0.0'), -1);
    });
});

describe('accelerator to xdg trigger', () => {
    const cases = [
        ['F3', 'F3'],
        ['Control+Shift+F3', 'CTRL+SHIFT+F3'],
        ['Shift+Control+F3', 'CTRL+SHIFT+F3'],
        ['CommandOrControl+Alt+1', 'CTRL+ALT+1'],
        ['Alt+F3', 'ALT+F3'],
        ['Super+A', 'LOGO+a'],
        ['Ctrl+PageDown', 'CTRL+Next'],
        ['Ctrl+Plus', 'CTRL+plus'],
        ['Ctrl++', 'CTRL+plus'],
        ['Alt+,', 'ALT+comma'],
        ['F24', 'F24'],
        ['num5', 'KP_5'],
        ['Escape', 'Escape'],
    ];
    for (const [accelerator, trigger] of cases) {
        it(`${accelerator} becomes ${trigger}`, () => {
            assert.equal(acceleratorToXdgTrigger(accelerator), trigger);
        });
    }

    for (const accelerator of ['', false, 'F25', 'Hyper+A', 'Ctrl+NoSuchKey']) {
        it(`${JSON.stringify(accelerator)} has no trigger`, () => {
            assert.equal(acceleratorToXdgTrigger(accelerator), '');
        });
    }
});
