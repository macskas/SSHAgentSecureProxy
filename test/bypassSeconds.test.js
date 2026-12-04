const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { parseBypassSeconds, MAX_BYPASS_SECONDS } = require('../app/ui/bypassSeconds');

describe('custom temporary bypass length', () => {
    it('takes whole seconds', () => {
        assert.deepEqual(parseBypassSeconds('900'), { ok: true, seconds: 900 });
        assert.deepEqual(parseBypassSeconds(' 45 '), { ok: true, seconds: 45 });
        assert.deepEqual(parseBypassSeconds(120), { ok: true, seconds: 120 });
    });

    it('allows one second up to a day', () => {
        assert.equal(MAX_BYPASS_SECONDS, 86400);
        assert.equal(parseBypassSeconds('1').ok, true);
        assert.equal(parseBypassSeconds('86400').ok, true);
        assert.equal(parseBypassSeconds('86401').ok, false);
        assert.equal(parseBypassSeconds('0').ok, false);
    });

    it('refuses anything that is not a plain number of seconds', () => {
        for (const bad of ['', '  ', '-5', '1.5', '10m', '1e3', 'abc', '0x10', null, undefined, NaN, Infinity]) {
            const res = parseBypassSeconds(bad);
            assert.equal(res.ok, false, String(bad));
            assert.match(res.error, /seconds/);
        }
    });
});
