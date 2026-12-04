const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { trayPendingItems } = require('../app/ui/trayPendingItems');

const recorder = () => {
    const calls = [];
    const decide = (action, ids) => calls.push([action, ids]);
    return { calls, decide };
};

describe('pending requests in the tray menu', () => {
    it('add nothing when nothing is pending', () => {
        assert.deepEqual(trayPendingItems([], () => {}), []);
    });

    it('offer only approve all and deny all, for the requests the menu shows', () => {
        const { calls, decide } = recorder();
        const items = trayPendingItems(['c1', 'c2', 'c3'].map((c, i) => ({ client_id: c, request_id: i })), decide);
        assert.deepEqual(items.map((i) => i.label || i.type), ['pending sign-requests: 3', 'approve all (3)', 'deny all (3)', 'separator']);
        assert.equal(items[0].enabled, false);
        items[1].click();
        items[2].click();
        assert.deepEqual(calls.map(([a, refs]) => [a, refs.map((r) => r.client_id)]), [['approve', ['c1', 'c2', 'c3']], ['deny', ['c1', 'c2', 'c3']]]);
    });

    it('stay three lines for thirty parallel logins', () => {
        const ids = Array.from({ length: 30 }, (_, i) => ({ client_id: `c${i}`, request_id: i }));
        const items = trayPendingItems(ids, () => {});
        assert.equal(items.length, 4);
        assert.equal(items[1].label, 'approve all (30)');
    });

    it('keep the ids they were built with when the queue changes later', () => {
        const { calls, decide } = recorder();
        const ids = [{ client_id: 'c1', request_id: 1 }];
        const items = trayPendingItems(ids, decide);
        ids.push({ client_id: 'c2', request_id: 2 });
        items[1].click();
        assert.deepEqual(calls, [['approve', [{ client_id: 'c1', request_id: 1 }]]]);
    });
});
