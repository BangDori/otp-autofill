(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const { totp, parseSecretInput, formatCode, isEndingSoon } = isNode ? require('./totp.js') : globalThis.OtpAutofill;

  // ========== pure layer: reads arguments only, returns values only ==========

  // Accepts what people tend to paste: "https://admin.example.com/login" -> "admin.example.com"
  function normalizeDomain(input) {
    return input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
  }

  function isValidDomain(domain) {
    return domain.includes('.') || domain === 'localhost';
  }

  function domainFromUrl(url) {
    if (!url?.startsWith('http')) return '';
    return new URL(url).hostname.replace(/^www\./, '');
  }

  function suggestedLabel(parsed) {
    return parsed.issuer || parsed.label;
  }

  function createAccount(id, { label, domain }, parsed) {
    return {
      id,
      label: label.trim(),
      domain,
      secret: parsed.secret,
      algorithm: parsed.algorithm || 'SHA1',
      digits: parsed.digits || 6,
      period: parsed.period || 30,
    };
  }

  function addAccount(accounts, account) {
    return [...accounts, account];
  }

  function removeAccount(accounts, id) {
    return accounts.filter((account) => account.id !== id);
  }

  // Returns { kind: 'none' | 'migration' | 'not-totp' } or { kind: 'account', prefill }.
  function classifyQrText(text) {
    if (!text) return { kind: 'none' };
    if (text.startsWith('otpauth-migration://')) return { kind: 'migration' };
    try {
      return { kind: 'account', prefill: { secret: text, label: suggestedLabel(parseSecretInput(text)) } };
    } catch {
      return { kind: 'not-totp' };
    }
  }

  if (isNode) {
    module.exports = {
      normalizeDomain,
      isValidDomain,
      domainFromUrl,
      suggestedLabel,
      createAccount,
      addAccount,
      removeAccount,
      classifyQrText,
    };
  }
  if (typeof document === 'undefined') return;

  // ========== view layer: reads and writes the DOM, knows nothing about accounts state or storage ==========

  const form = document.getElementById('add-form');
  const formError = document.getElementById('form-error');
  const scanStatus = document.getElementById('scan-status');
  const list = document.getElementById('accounts');
  const empty = document.getElementById('empty');

  function createRow(account, { onCopy, onRemove }) {
    const row = document.createElement('li');
    row.dataset.id = account.id;
    row.innerHTML = `
      <span class="name"></span>
      <span class="domain"></span>
      <span class="code">
        <button type="button" class="copy" title="클릭해서 복사"></button>
        <span class="seconds"></span>
        <button type="button" class="remove" title="삭제" aria-label="삭제">✕</button>
      </span>`;
    row.querySelector('.name').textContent = account.label;
    row.querySelector('.domain').textContent = account.domain;

    const copyButton = row.querySelector('.copy');
    copyButton.addEventListener('click', () => onCopy(copyButton));
    row.querySelector('.remove').addEventListener('click', () => onRemove(account));
    return row;
  }

  function renderList(accounts, handlers) {
    list.replaceChildren(...accounts.map((account) => createRow(account, handlers)));
    empty.hidden = accounts.length > 0;
  }

  function updateRowCode(id, { code, remaining }) {
    const row = list.querySelector(`li[data-id="${id}"]`);
    if (!row) return;

    const copyButton = row.querySelector('.copy');
    copyButton.dataset.code = code;
    copyButton.textContent = formatCode(code);

    const seconds = row.querySelector('.seconds');
    seconds.textContent = `${remaining}s`;
    seconds.classList.toggle('ending', isEndingSoon(remaining));
  }

  function showForm({ secret = '', label = '' } = {}) {
    form.reset();
    formError.textContent = '';
    form.hidden = false;
    form.secret.value = secret;
    form.label.value = label;
  }

  function closeForm() {
    form.hidden = true;
  }

  function showStatus(message, { error = false } = {}) {
    scanStatus.textContent = message;
    scanStatus.classList.toggle('error', error);
  }

  // ========== runtime layer: storage, accounts state, tabs, timers, events ==========

  const REFRESH_INTERVAL_MS = 1000;
  const COPIED_FEEDBACK_MS = 800;
  const QR_ERROR_MESSAGES = {
    none: '화면에서 QR을 찾지 못했어요. QR이 화면에 다 보이게 한 뒤 다시 눌러 주세요.',
    migration: 'Google Authenticator 내보내기 QR은 아직 지원하지 않아요.',
    'not-totp': '2FA(TOTP) 설정용 QR이 아니에요.',
  };

  let accounts = [];

  async function loadAccounts() {
    const { accounts: stored = [] } = await chrome.storage.local.get('accounts');
    return stored;
  }

  // The only place that changes `accounts`. Pass save: false for a list that was just read from storage.
  async function setAccounts(next, { save = true } = {}) {
    accounts = next;
    if (save) await chrome.storage.local.set({ accounts });
    renderList(accounts, { onCopy: copyCode, onRemove: confirmRemove });
    refreshCodes();
  }

  async function refreshCodes() {
    await Promise.all(accounts.map(async (account) => updateRowCode(account.id, await totp(account))));
  }

  async function copyCode(button) {
    await navigator.clipboard.writeText(button.dataset.code);
    button.classList.add('copied');
    setTimeout(() => button.classList.remove('copied'), COPIED_FEEDBACK_MS);
  }

  async function confirmRemove(account) {
    if (!confirm(`'${account.label}'을(를) 삭제할까요?\n해당 서비스의 2FA를 다시 설정하지 않으면 이 확장에서 코드를 만들 수 없습니다.`)) return;
    await setAccounts(removeAccount(accounts, account.id));
  }

  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  async function openForm(prefill = {}) {
    showForm(prefill);
    form.domain.value = domainFromUrl((await activeTab())?.url);
    (prefill.secret ? form.label : form.secret).focus();
  }

  function onSecretInput() {
    try {
      const label = suggestedLabel(parseSecretInput(form.secret.value));
      if (label && !form.label.value) form.label.value = label;
    } catch {
      // Validation errors are reported on submit.
    }
  }

  async function onSubmit(event) {
    event.preventDefault();
    formError.textContent = '';

    let parsed;
    try {
      parsed = parseSecretInput(form.secret.value);
    } catch (error) {
      formError.textContent = error.message;
      return;
    }

    const domain = normalizeDomain(form.domain.value);
    if (!isValidDomain(domain)) {
      formError.textContent = '도메인을 확인해 주세요. 예: github.com';
      return;
    }

    const account = createAccount(crypto.randomUUID(), { label: form.label.value, domain }, parsed);
    await setAccounts(addAccount(accounts, account));
    closeForm();
  }

  async function decodeQr(dataUrl) {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return jsQR(data, bitmap.width, bitmap.height)?.data ?? null;
  }

  async function scanQrOnScreen() {
    showStatus('화면에서 QR을 찾는 중이에요…');

    let text;
    try {
      const tab = await activeTab();
      text = await decodeQr(await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }));
    } catch (error) {
      showStatus(`화면을 읽지 못했어요: ${error.message}`, { error: true });
      return;
    }

    const { kind, prefill } = classifyQrText(text);
    if (kind !== 'account') {
      showStatus(QR_ERROR_MESSAGES[kind], { error: true });
      return;
    }

    showStatus('');
    await openForm(prefill);
  }

  form.secret.addEventListener('input', onSecretInput);
  form.addEventListener('submit', onSubmit);
  document.getElementById('scan-qr').addEventListener('click', scanQrOnScreen);
  document.getElementById('toggle-form').addEventListener('click', () => (form.hidden ? openForm() : closeForm()));
  document.getElementById('cancel').addEventListener('click', closeForm);

  loadAccounts().then((stored) => {
    setAccounts(stored, { save: false });
    if (!accounts.length) openForm();
  });
  setInterval(refreshCodes, REFRESH_INTERVAL_MS);
})();
