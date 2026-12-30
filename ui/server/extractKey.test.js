const test = require('node:test');
const assert = require('node:assert/strict');
const { getTopLevelObjectKeys, buildAutoExtractKey } = require('./extractKey');

test('finds top-level keys even when payloads contain template placeholders', () => {
  const payload = `{
    "referenceNumber": "B0109{{sequence}}",
    "journalSequence": {{sequence}},
    "nested": { "journalSequence": 123 },
    "note": "escaped \\"quote\\" and } brace"
  }`;

  assert.deepEqual(getTopLevelObjectKeys(payload), [
    'referenceNumber',
    'journalSequence',
    'nested',
    'note',
  ]);
});

test('auto-builds extraction rules for journalSequence and referenceNumber only', () => {
  const payload = `{
    "referenceNumber": "B0109{{sequence}}",
    "journalSequence": {{sequence}},
    "transactionCode": 4600
  }`;

  assert.deepEqual(JSON.parse(buildAutoExtractKey(payload)), {
    journalSequence: 'req.journalSequence',
    referenceNumber: 'req.referenceNumber',
  });
});

test('matches recognized field names case-insensitively and preserves the request path spelling', () => {
  const payload = '{"journalsequence": 99, "REFERENCENUMBER": "B1"}';

  assert.deepEqual(JSON.parse(buildAutoExtractKey(payload)), {
    journalSequence: 'req.journalsequence',
    referenceNumber: 'req.REFERENCENUMBER',
  });

  assert.deepEqual(JSON.parse(buildAutoExtractKey('{"ReferenceNumber": "B2"}')), {
    referenceNumber: 'req.ReferenceNumber',
  });
});

test('returns null when no top-level transaction identifier exists', () => {
  assert.equal(buildAutoExtractKey(''), null);
  assert.equal(buildAutoExtractKey('{"amount": 100}'), null);
  assert.equal(buildAutoExtractKey('{"nested": {"journalSequence": 1}}'), null);
  assert.equal(buildAutoExtractKey('not json'), null);
});
