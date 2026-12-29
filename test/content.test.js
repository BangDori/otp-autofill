const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isSplitBox,
  isSplitGroup,
  otpInputKind,
  splitCode,
  remainingSeconds,
  hasExpired,
  nextSelection,
  timerOffset,
  toRows,
  hasSameIds,
  panelMinWidth,
  panelPosition,
} = require('../src/content.js');

function inputInfo(overrides = {}) {
  return {
    type: 'text',
    disabled: false,
    readOnly: false,
    maxLength: -1,
    autocomplete: '',
    inputMode: '',
    pattern: '',
    hints: '',
    ...overrides,
  };
}

const kindOf = (overrides, splitBoxCount = 0) => otpInputKind(inputInfo(overrides), splitBoxCount);

test('ignores inputs that cannot take a typed code', () => {
  const otp = { autocomplete: 'one-time-code' };
  assert.equal(kindOf({ ...otp, type: 'checkbox' }), null);
  assert.equal(kindOf({ ...otp, disabled: true }), null);
  assert.equal(kindOf({ ...otp, readOnly: true }), null);
  assert.equal(kindOf({ ...otp, disabled: true }, 6), null);
});

test('detects split boxes before any other rule', () => {
  assert.equal(kindOf({ maxLength: 1, hints: 'phone' }, 4), 'split');
  assert.equal(kindOf({ maxLength: 1, autocomplete: 'one-time-code' }, 6), 'split');
  assert.equal(kindOf({ maxLength: 1 }, 3), null);
});

test('one-time-code wins over excluded words', () => {
  assert.equal(kindOf({ autocomplete: 'one-time-code', hints: 'phone one-time-code' }), 'single');
});

test('excluded words win over OTP words and the numeric rule', () => {
  assert.equal(kindOf({ hints: 'phone verification' }), null);
  assert.equal(kindOf({ hints: '휴대폰 인증' }), null);
  assert.equal(kindOf({ hints: 'zip', inputMode: 'numeric', maxLength: 6 }), null);
});

test('detects OTP words in hints', () => {
  for (const hints of ['otp', 'totp_code', '2fa', 'one-time password', 'authenticator code', '인증 코드', '보안코드']) {
    assert.equal(kindOf({ hints }), 'single', hints);
  }
  assert.equal(kindOf({ hints: 'username' }), null);
});

test('falls back to digit-only inputs of 6 to 8 characters', () => {
  for (const digitOnly of [
    { inputMode: 'numeric' },
    { type: 'number' },
    { pattern: '\\d{6}' },
    { pattern: '[0-9]*' },
  ]) {
    assert.equal(kindOf({ ...digitOnly, maxLength: 6 }), 'single');
    assert.equal(kindOf({ ...digitOnly, maxLength: 8 }), 'single');
    assert.equal(kindOf({ ...digitOnly, maxLength: 5 }), null);
    assert.equal(kindOf({ ...digitOnly, maxLength: 9 }), null);
    assert.equal(kindOf(digitOnly), null);
  }
  assert.equal(kindOf({ maxLength: 6 }), null);
});

test('groups four or more usable one-character boxes', () => {
  assert.equal(isSplitBox(inputInfo({ maxLength: 1 })), true);
  assert.equal(isSplitBox(inputInfo({ maxLength: 2 })), false);
  assert.equal(isSplitBox(inputInfo({ maxLength: 1, type: 'hidden' })), false);
  assert.equal(isSplitGroup(3), false);
  assert.equal(isSplitGroup(4), true);
});

test('splits a code into one value per box', () => {
  assert.deepEqual(splitCode('123456', 6), ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(splitCode('123456', 8), ['1', '2', '3', '4', '5', '6', '', '']);
  assert.deepEqual(splitCode('123456', 4), ['1', '2', '3', '4']);
});

test('counts remaining seconds from when the codes were fetched', () => {
  const entry = { remaining: 10 };
  assert.equal(remainingSeconds(entry, 1000, 1000), 10);
  assert.equal(remainingSeconds(entry, 1000, 1999), 10);
  assert.equal(remainingSeconds(entry, 1000, 2000), 9);
  assert.equal(remainingSeconds(entry, 1000, 13000), -2);
});

test('expires when any code runs out', () => {
  const codes = [{ remaining: 30 }, { remaining: 5 }];
  assert.equal(hasExpired(codes, 0, 4999), false);
  assert.equal(hasExpired(codes, 0, 5000), true);
});

test('cycles the selection with the arrow keys', () => {
  assert.equal(nextSelection('ArrowDown', 0, 3), 1);
  assert.equal(nextSelection('ArrowDown', 2, 3), 0);
  assert.equal(nextSelection('ArrowUp', 0, 3), 2);
  assert.equal(nextSelection('ArrowUp', 2, 3), 1);
  assert.equal(nextSelection('ArrowDown', 0, 1), 0);
  assert.equal(nextSelection('ArrowUp', 0, 1), 0);
});

test('empties the timer ring as time runs out', () => {
  const full = 2 * Math.PI * 7;
  assert.equal(timerOffset(30, 30), 0);
  assert.equal(timerOffset(15, 30), full / 2);
  assert.equal(timerOffset(0, 30), full);
});

test('builds display rows from the open state', () => {
  const state = {
    codes: [
      { id: 'a', label: 'GitHub', code: '123456', remaining: 20, period: 30 },
      { id: 'b', label: 'Example', code: '12345678', remaining: 8, period: 30 },
    ],
    selected: 1,
    fetchedAt: 0,
  };
  const [first, second] = toRows(state, 3000);
  assert.deepEqual(first, {
    id: 'a',
    label: 'GitHub',
    code: '123 456',
    selected: false,
    remaining: 17,
    ending: false,
    timerOffset: timerOffset(17, 30),
  });
  assert.equal(second.selected, true);
  assert.equal(second.remaining, 5);
  assert.equal(second.ending, true);
  assert.equal(toRows(state, 60000)[0].remaining, 0);
});

test('compares row ids including their order', () => {
  const rows = [{ id: 'a' }, { id: 'b' }];
  assert.equal(hasSameIds(['a', 'b'], rows), true);
  assert.equal(hasSameIds(['b', 'a'], rows), false);
  assert.equal(hasSameIds(['a'], rows), false);
  assert.equal(hasSameIds([], rows), false);
});

test('keeps the panel width between 240 and 360', () => {
  assert.equal(panelMinWidth({ left: 10, right: 110 }), 240);
  assert.equal(panelMinWidth({ left: 10, right: 310 }), 300);
  assert.equal(panelMinWidth({ left: 10, right: 510 }), 360);
});

test('places the panel below the input and inside the viewport', () => {
  const anchor = { left: 100, right: 400, bottom: 50 };
  assert.deepEqual(panelPosition(anchor, 300, 1000), { left: 100, top: 56 });
  assert.deepEqual(panelPosition(anchor, 300, 390), { left: 82, top: 56 });
  assert.deepEqual(panelPosition(anchor, 300, 200), { left: 8, top: 56 });
  assert.deepEqual(panelPosition({ ...anchor, left: -20 }, 300, 1000), { left: 8, top: 56 });
});
