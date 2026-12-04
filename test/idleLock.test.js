const { describe, it, before, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const wire = require('./helpers/wire');

let idleSeconds = 0;
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
    id: electronPath,
    filename: electronPath,
    loaded: true,
    exports: { powerMonitor: { getSystemIdleTime: () => idleSeconds } },
};

mock.timers.enable({ apis: ['setInterval'] });
const UserSettings = require('../app/settings/usersettings');
const SSHModes = require('../app/ui/SSHModesLockAndBypass');

const check = () => mock.timers.tick(1000);

before(() => {
    wire.silenceConsole();
});

beforeEach(() => {
    SSHModes.setManualMode(false);
    UserSettings.set('lock.idle_seconds', 60);
    idleSeconds = 0;
    check();
});

describe('idle lock', () => {
    it('blocks once the machine has been idle for the limit and unblocks on activity', () => {
        idleSeconds = 59;
        check();
        assert.equal(SSHModes.isBlocked(), false);

        idleSeconds = 60;
        check();
        assert.equal(SSHModes.isBlocked(), true);
        assert.equal(SSHModes.isBypass(), false);

        idleSeconds = 0;
        check();
        assert.equal(SSHModes.isBlocked(), false);
    });

    it('overrides bypass mode while idle', () => {
        SSHModes.setManualMode('bypass');
        idleSeconds = 120;
        check();
        assert.equal(SSHModes.isBypass(), false);
        assert.equal(SSHModes.isBlocked(), true);
    });

    for (const disabled of [0, '0']) {
        it(`unblocks when the limit is set to ${JSON.stringify(disabled)} while locked`, () => {
            idleSeconds = 120;
            check();
            assert.equal(SSHModes.isBlocked(), true);

            UserSettings.set('lock.idle_seconds', disabled);
            check();
            assert.equal(SSHModes.isBlocked(), false);
        });
    }

    it('never blocks while the limit is 0', () => {
        UserSettings.set('lock.idle_seconds', 0);
        idleSeconds = 86400;
        check();
        assert.equal(SSHModes.isBlocked(), false);
    });

    it('accepts the limit as a numeric string', () => {
        UserSettings.set('lock.idle_seconds', '30');
        idleSeconds = 30;
        check();
        assert.equal(SSHModes.isBlocked(), true);
    });
});
