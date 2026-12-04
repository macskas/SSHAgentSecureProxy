const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const { createCoalescer } = require('../app/ui/coalescer');

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

describe('menu rebuild coalescing', () => {
    it('runs once after a quiet period', () => {
        const run = mock.fn();
        const c = createCoalescer({ quietMs: 400, maxMs: 2000, run });
        c.poke();
        c.poke();
        mock.timers.tick(399);
        assert.equal(run.mock.callCount(), 0);
        mock.timers.tick(1);
        assert.equal(run.mock.callCount(), 1);
    });

    it('waits while changes keep coming, but not longer than the maximum', () => {
        const run = mock.fn();
        const c = createCoalescer({ quietMs: 400, maxMs: 2000, run });
        for (let t = 0; t < 1900; t += 100) {
            c.poke();
            mock.timers.tick(100);
        }
        assert.equal(run.mock.callCount(), 0);
        c.poke();
        mock.timers.tick(100);
        assert.equal(run.mock.callCount(), 1);
    });

    it('starts a new window after running', () => {
        const run = mock.fn();
        const c = createCoalescer({ quietMs: 400, maxMs: 2000, run });
        c.poke();
        mock.timers.tick(400);
        c.poke();
        mock.timers.tick(400);
        assert.equal(run.mock.callCount(), 2);
    });

    it('can run right away and drop what was waiting', () => {
        const run = mock.fn();
        const c = createCoalescer({ quietMs: 400, maxMs: 2000, run });
        c.poke();
        c.flush();
        assert.equal(run.mock.callCount(), 1);
        mock.timers.tick(1000);
        assert.equal(run.mock.callCount(), 1);
    });
});
