const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeDomain,
  isValidDomain,
  domainFromUrl,
  suggestedLabel,
  createAccount,
  addAccount,
  removeAccount,
  classifyQrText,
} = require('../src/popup.js');

test('normalizes pasted domains', () => {
  assert.equal(normalizeDomain(' https://Admin.Example.com/login?next=1 '), 'admin.example.com');
  assert.equal(normalizeDomain('http://localhost:3000'), 'localhost');
  assert.equal(normalizeDomain('example.com'), 'example.com');
});

test('accepts dotted domains and localhost', () => {
  assert.equal(isValidDomain('example.com'), true);
  assert.equal(isValidDomain('localhost'), true);
  assert.equal(isValidDomain('example'), false);
  assert.equal(isValidDomain(''), false);
});

test('takes the domain from web page URLs only', () => {
  assert.equal(domainFromUrl('https://www.example.com/login'), 'example.com');
  assert.equal(domainFromUrl('https://admin.example.com:8443/'), 'admin.example.com');
  assert.equal(domainFromUrl('chrome://extensions'), '');
  assert.equal(domainFromUrl(undefined), '');
});

test('suggests the issuer before the full label', () => {
  assert.equal(suggestedLabel({ issuer: 'GitHub', label: 'GitHub:user' }), 'GitHub');
  assert.equal(suggestedLabel({ issuer: '', label: 'user' }), 'user');
  assert.equal(suggestedLabel({ secret: 'JBSWY3DPEHPK3PXP' }), undefined);
});

test('creates accounts with defaults for raw secrets', () => {
  assert.deepEqual(createAccount('id-1', { label: ' GitHub ', domain: 'github.com' }, { secret: 'JBSWY3DPEHPK3PXP' }), {
    id: 'id-1',
    label: 'GitHub',
    domain: 'github.com',
    secret: 'JBSWY3DPEHPK3PXP',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  });
});

test('keeps the parsed algorithm, digits, and period', () => {
  const parsed = { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60 };
  const account = createAccount('id-1', { label: 'GitHub', domain: 'github.com' }, parsed);
  assert.equal(account.algorithm, 'SHA256');
  assert.equal(account.digits, 8);
  assert.equal(account.period, 60);
});

test('adds and removes accounts without changing the original list', () => {
  const original = Object.freeze([{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(addAccount(original, { id: 'c' }), [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  assert.deepEqual(removeAccount(original, 'a'), [{ id: 'b' }]);
  assert.deepEqual(removeAccount(original, 'missing'), original);
});

test('classifies text read from a QR code', () => {
  assert.deepEqual(classifyQrText(null), { kind: 'none' });
  assert.deepEqual(classifyQrText('otpauth-migration://offline?data=abc'), { kind: 'migration' });
  assert.deepEqual(classifyQrText('https://example.com'), { kind: 'not-totp' });
  assert.deepEqual(classifyQrText('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1'), { kind: 'not-totp' });

  const uri = 'otpauth://totp/GitHub:user?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
  assert.deepEqual(classifyQrText(uri), { kind: 'account', prefill: { secret: uri, label: 'GitHub' } });
});
