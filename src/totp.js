// Shared by the service worker, popup, content script, and Node tests (MV3 classic scripts have no module system).
(function (root) {
  const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const HASH_BY_ALGORITHM = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };
  const DEFAULT_DIGITS = 6;
  const MIN_DIGITS = 6;
  const MAX_DIGITS = 8;
  const DEFAULT_PERIOD = 30;
  const ENDING_SOON_SECONDS = 5;

  function normalizeSecret(secret) {
    return secret.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  }

  function base32Decode(secret) {
    const normalized = normalizeSecret(secret);
    if (!normalized) throw new Error('시크릿이 비어 있습니다.');

    const bytes = [];
    let buffer = 0;
    let bitCount = 0;
    for (const char of normalized) {
      const value = BASE32_ALPHABET.indexOf(char);
      if (value === -1) throw new Error(`시크릿에 사용할 수 없는 문자가 있습니다: ${char}`);
      buffer = (buffer << 5) | value;
      bitCount += 5;
      if (bitCount >= 8) {
        bitCount -= 8;
        bytes.push((buffer >> bitCount) & 0xff);
      }
    }
    return new Uint8Array(bytes);
  }

  function counterBytes(counter) {
    const bytes = new Uint8Array(8);
    let value = counter;
    for (let i = 7; i >= 0; i--) {
      bytes[i] = value % 256;
      value = Math.floor(value / 256);
    }
    return bytes;
  }

  async function hotp(keyBytes, counter, { algorithm = 'SHA1', digits = DEFAULT_DIGITS } = {}) {
    const hash = HASH_BY_ALGORITHM[algorithm];
    if (!hash) throw new Error(`지원하지 않는 알고리즘입니다: ${algorithm}`);

    const key = await root.crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign']);
    const mac = new Uint8Array(await root.crypto.subtle.sign('HMAC', key, counterBytes(counter)));

    const offset = mac[mac.length - 1] & 0x0f;
    const binary =
      ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
    return String(binary % 10 ** digits).padStart(digits, '0');
  }

  async function totp(account, now = Date.now()) {
    const period = account.period || DEFAULT_PERIOD;
    const seconds = Math.floor(now / 1000);
    const code = await hotp(base32Decode(account.secret), Math.floor(seconds / period), account);
    return { code, remaining: period - (seconds % period), period };
  }

  function parseDigits(value) {
    if (!value) return DEFAULT_DIGITS;
    const digits = Number(value);
    if (!Number.isInteger(digits) || digits < MIN_DIGITS || digits > MAX_DIGITS) {
      throw new Error(`지원하지 않는 자릿수입니다: ${value}`);
    }
    return digits;
  }

  function parsePeriod(value) {
    if (!value) return DEFAULT_PERIOD;
    const period = Number(value);
    if (!Number.isInteger(period) || period < 1) throw new Error(`지원하지 않는 주기입니다: ${value}`);
    return period;
  }

  // Accepts either a raw base32 secret or an otpauth://totp/... URI from a QR code.
  function parseSecretInput(input) {
    const trimmed = input.trim();
    if (!trimmed.toLowerCase().startsWith('otpauth://')) {
      base32Decode(trimmed);
      return { secret: normalizeSecret(trimmed) };
    }

    const url = new URL(trimmed);
    if (url.host.toLowerCase() !== 'totp') throw new Error('TOTP(otpauth://totp) 주소만 지원합니다.');

    const params = url.searchParams;
    const secret = normalizeSecret(params.get('secret') || '');
    base32Decode(secret);

    const pathLabel = decodeURIComponent(url.pathname.replace(/^\//, ''));
    const issuer = params.get('issuer') || pathLabel.split(':')[0] || '';
    const algorithm = (params.get('algorithm') || 'SHA1').toUpperCase();
    if (!HASH_BY_ALGORITHM[algorithm]) throw new Error(`지원하지 않는 알고리즘입니다: ${algorithm}`);

    return {
      secret,
      label: pathLabel || issuer,
      issuer,
      algorithm,
      digits: parseDigits(params.get('digits')),
      period: parsePeriod(params.get('period')),
    };
  }

  // "123456" -> "123 456"
  function formatCode(code) {
    const half = Math.ceil(code.length / 2);
    return `${code.slice(0, half)} ${code.slice(half)}`;
  }

  function isEndingSoon(remaining) {
    return remaining <= ENDING_SOON_SECONDS;
  }

  function hostMatchesDomain(host, domain) {
    const h = host.toLowerCase();
    const d = domain.toLowerCase().replace(/^\*?\./, '');
    return h === d || h.endsWith(`.${d}`);
  }

  const api = { base32Decode, hotp, totp, parseSecretInput, formatCode, hostMatchesDomain, isEndingSoon };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.OtpAutofill = api;
})(globalThis);
