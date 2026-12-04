const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { displayField, MAX_FIELD } = require('../app/ui/displayField');

describe('fields from the network shown to the user', () => {
    it('leave ordinary values as they are', () => {
        assert.equal(displayField('root'), 'root');
        assert.equal(displayField('deploy.bot-2@corp+x'), 'deploy.bot-2@corp+x');
        assert.equal(displayField('rsa-sha2-512'), 'rsa-sha2-512');
        assert.equal(displayField('ssh-connection'), 'ssh-connection');
    });

    it('quote anything that could pass for another field', () => {
        assert.equal(displayField('deploy, host: prod.example'), '"deploy, host: prod.example"');
        assert.equal(displayField('a"b'), '"a\\"b"');
    });

    it('remove control and direction characters', () => {
        assert.equal(displayField('root\nhost: prod'), '"roothost: prod"');
        assert.equal(displayField('ro‮ot'), 'root');
        assert.equal(displayField('a\u0000b\u001b[31m'), '"ab[31m"');
    });

    it('cut very long values', () => {
        const shown = displayField('x'.repeat(500));
        assert.equal(shown, 'x'.repeat(MAX_FIELD) + '…');
    });

    it('show missing values as empty', () => {
        assert.equal(displayField(false), '');
        assert.equal(displayField(undefined), '');
        assert.equal(displayField(''), '');
    });
});
