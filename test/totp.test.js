const test = require('node:test');
const assert = require('node:assert/strict');
const { totp, parseSecretInput, formatCode, hostMatchesDomain, isEndingSoon } = require('../src/totp.js');

// RFC 6238 Appendix B secrets, base32-encoded.
const SECRETS = {
  SHA1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  SHA256: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA',
  SHA512:
    'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA',
};

const VECTORS = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];

test('RFC 6238 test vectors', async () => {
  for (const [seconds, ...expected] of VECTORS) {
    for (const [index, algorithm] of ['SHA1', 'SHA256', 'SHA512'].entries()) {
      const { code } = await totp({ secret: SECRETS[algorithm], algorithm, digits: 8 }, seconds * 1000);
      assert.equal(code, expected[index], `${algorithm} at ${seconds}`);
    }
  }
});

test('remaining seconds within the period', async () => {
  const { remaining, period } = await totp({ secret: SECRETS.SHA1 }, 59 * 1000);
  assert.equal(period, 30);
  assert.equal(remaining, 1);
});

test('parses raw secrets with spaces and lowercase', () => {
  assert.deepEqual(parseSecretInput(' jbsw y3dp ehpk 3pxp '), { secret: 'JBSWY3DPEHPK3PXP' });
});

test('parses otpauth URIs', () => {
  const parsed = parseSecretInput(
    'otpauth://totp/Example:user%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example&digits=6&period=30',
  );
  assert.equal(parsed.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(parsed.issuer, 'Example');
  assert.equal(parsed.label, 'Example:user@example.com');
  assert.equal(parsed.algorithm, 'SHA1');
});

test('rejects invalid secrets and HOTP URIs', () => {
  assert.throws(() => parseSecretInput('not base32 !'), /사용할 수 없는 문자/);
  assert.throws(() => parseSecretInput('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1'), /TOTP/);
});

test('uses default digits and period when the otpauth URI omits them', () => {
  for (const query of ['', '&digits=&period=']) {
    const parsed = parseSecretInput(`otpauth://totp/x?secret=JBSWY3DPEHPK3PXP${query}`);
    assert.equal(parsed.digits, 6);
    assert.equal(parsed.period, 30);
  }
});

test('accepts 6 to 8 digits and any positive integer period', () => {
  for (const digits of [6, 7, 8]) {
    assert.equal(parseSecretInput(`otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=${digits}`).digits, digits);
  }
  for (const period of [1, 60]) {
    assert.equal(parseSecretInput(`otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=${period}`).period, period);
  }
});

test('rejects unsupported digits and periods', () => {
  for (const digits of ['-3', '0', '5', '9', '20', '6.5', 'abc']) {
    assert.throws(() => parseSecretInput(`otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=${digits}`), {
      message: `지원하지 않는 자릿수입니다: ${digits}`,
    });
  }
  for (const period of ['-30', '0', '1.5', 'abc']) {
    assert.throws(() => parseSecretInput(`otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=${period}`), {
      message: `지원하지 않는 주기입니다: ${period}`,
    });
  }
});

test('flags the last five seconds as ending soon', () => {
  assert.equal(isEndingSoon(6), false);
  assert.equal(isEndingSoon(5), true);
});

test('splits codes in half for readability', () => {
  assert.equal(formatCode('123456'), '123 456');
  assert.equal(formatCode('12345678'), '1234 5678');
});

test('matches the domain and its subdomains only', () => {
  assert.ok(hostMatchesDomain('example.com', 'example.com'));
  assert.ok(hostMatchesDomain('admin.example.com', 'example.com'));
  assert.ok(!hostMatchesDomain('evilexample.com', 'example.com'));
  assert.ok(!hostMatchesDomain('example.com.evil.io', 'example.com'));
});
