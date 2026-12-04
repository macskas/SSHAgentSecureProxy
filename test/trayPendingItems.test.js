const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { trayPendingItems, pendingLabel, MAX_LISTED } = require('../app/ui/trayPendingItems');

const req = (n) => ({ client_id: `c${n}`, label: `user${n}@host${n} (key)` });

const recorder = () => {
    const calls = [];
    const decide = (action, ids) => calls.push([action, ids]);
    return { calls, decide };
};

describe('pending requests in the tray menu', () => {
    it('add nothing when nothing is pending', () => {
        assert.deepEqual(trayPendingItems([], () => {}), []);
    });

    it('offer approve all and deny all for the requests on screen', () => {
        const { calls, decide } = recorder();
        const items = trayPendingItems([req(1), req(2)], decide);
        assert.equal(items[0].label, 'pending sign-requests: 2');
        assert.equal(items[0].enabled, false);
        assert.equal(items[1].label, 'approve all (2)');
        assert.equal(items[2].label, 'deny all (2)');
        items[1].click();
        items[2].click();
        assert.deepEqual(calls, [['approve', ['c1', 'c2']], ['deny', ['c1', 'c2']]]);
        assert.equal(items[items.length - 1].type, 'separator');
    });

    it('list each request, newest first, with its own approve and deny', () => {
        const { calls, decide } = recorder();
        const items = trayPendingItems([req(1), req(2)], decide);
        const listed = items.filter((i) => i.submenu);
        assert.deepEqual(listed.map((i) => i.label), ['user2@host2 (key)', 'user1@host1 (key)']);
        assert.deepEqual(listed[0].submenu.map((i) => i.label), ['approve', 'deny']);
        listed[0].submenu[0].click();
        listed[1].submenu[1].click();
        assert.deepEqual(calls, [['approve', ['c2']], ['deny', ['c1']]]);
    });

    it('list only the newest few and count the rest', () => {
        const many = Array.from({ length: MAX_LISTED + 3 }, (_, i) => req(i + 1));
        const items = trayPendingItems(many, () => {});
        const listed = items.filter((i) => i.submenu);
        assert.equal(listed.length, MAX_LISTED);
        assert.equal(listed[0].label, `user${MAX_LISTED + 3}@host${MAX_LISTED + 3} (key)`);
        assert.ok(items.some((i) => i.label === '+3 more' && i.enabled === false));
        assert.equal(items[1].label, `approve all (${MAX_LISTED + 3})`);
    });
});

describe('tray label of a request', () => {
    it('names the user, the server from known_hosts and the key', () => {
        assert.equal(pendingLabel({ username: 'root', host_label: 'db01 / 10.0.0.5' }, 'laptop'), 'root@db01 / 10.0.0.5 (laptop)');
    });

    it('leaves out a server known only by its fingerprint', () => {
        assert.equal(pendingLabel({ username: 'root', host_label: '' }, 'laptop'), 'root (laptop)');
    });

    it('marks signatures that are not ssh logins', () => {
        assert.equal(pendingLabel({ username: false }, 'laptop'), 'non-ssh (laptop)');
        assert.equal(pendingLabel({ username: 'root' }, ''), 'root');
    });

    it('keeps underscores from turning into menu mnemonics on Linux', () => {
        assert.equal(pendingLabel({ username: 'deploy_bot', host_label: 'db_01' }, 'ci_key', 'linux'), 'deploy__bot@db__01 (ci__key)');
        assert.equal(pendingLabel({ username: 'deploy_bot' }, '', 'darwin'), 'deploy_bot');
    });
});
