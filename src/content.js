(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const { formatCode, isEndingSoon } = isNode ? require('./totp.js') : globalThis.OtpAutofill;

  // ========== pure layer: reads arguments only, returns values only ==========

  const TEXT_LIKE_TYPES = new Set(['', 'text', 'tel', 'number', 'password']);
  const OTP_HINT =
    /(otp|totp|2fa|mfa|one[-_ ]?time|verification|verify|auth(entication|enticator)?[-_ ]?code|security[-_ ]?code|two[-_ ]?factor|passcode|인증|보안 ?코드|일회용)/i;
  const NOT_OTP_HINT = /(phone|mobile|email|e-mail|search|zip|postal|card|cvc|cvv|coupon|promo|captcha|휴대폰|전화|이메일|검색|쿠폰)/i;
  const DIGIT_ONLY_PATTERN = /\\d|\[0-9\]/; // pattern="\d{6}" or pattern="[0-9]*"
  const MIN_SPLIT_BOXES = 4;
  const MIN_CODE_LENGTH = 6;
  const MAX_CODE_LENGTH = 8;

  const PANEL_MIN_WIDTH = 240;
  const PANEL_MAX_WIDTH = 360;
  const VIEWPORT_MARGIN = 8;
  const PANEL_GAP = 6;
  const TIMER_RADIUS = 7;
  const TIMER_LENGTH = 2 * Math.PI * TIMER_RADIUS;

  // `info` is the plain object built by readInputInfo().
  function isTextLike(info) {
    return TEXT_LIKE_TYPES.has(info.type) && !info.disabled && !info.readOnly;
  }

  function isSplitBox(info) {
    return isTextLike(info) && info.maxLength === 1;
  }

  function isSplitGroup(boxCount) {
    return boxCount >= MIN_SPLIT_BOXES;
  }

  function isDigitOnly(info) {
    return info.inputMode === 'numeric' || info.type === 'number' || DIGIT_ONLY_PATTERN.test(info.pattern);
  }

  function isSingleOtpInput(info) {
    if (info.autocomplete === 'one-time-code') return true;
    if (NOT_OTP_HINT.test(info.hints)) return false;
    if (OTP_HINT.test(info.hints)) return true;
    return isDigitOnly(info) && info.maxLength >= MIN_CODE_LENGTH && info.maxLength <= MAX_CODE_LENGTH;
  }

  // Returns 'split', 'single', or null when the input does not take an OTP.
  function otpInputKind(info, splitBoxCount) {
    if (!isTextLike(info)) return null;
    if (isSplitGroup(splitBoxCount)) return 'split';
    return isSingleOtpInput(info) ? 'single' : null;
  }

  function splitCode(code, boxCount) {
    return Array.from({ length: boxCount }, (_, index) => code[index] ?? '');
  }

  function remainingSeconds(entry, fetchedAt, now) {
    return entry.remaining - Math.floor((now - fetchedAt) / 1000);
  }

  function hasExpired(codes, fetchedAt, now) {
    return codes.some((entry) => remainingSeconds(entry, fetchedAt, now) <= 0);
  }

  function nextSelection(key, selected, count) {
    const step = key === 'ArrowDown' ? 1 : count - 1;
    return (selected + step) % count;
  }

  function timerOffset(remaining, period) {
    return TIMER_LENGTH * (1 - remaining / period);
  }

  function toRows({ codes, selected, fetchedAt }, now) {
    return codes.map((entry, index) => {
      const remaining = Math.max(remainingSeconds(entry, fetchedAt, now), 0);
      return {
        id: String(entry.id),
        label: entry.label,
        code: formatCode(entry.code),
        selected: index === selected,
        remaining,
        ending: isEndingSoon(remaining),
        timerOffset: timerOffset(remaining, entry.period),
      };
    });
  }

  function hasSameIds(ids, rows) {
    return ids.length === rows.length && rows.every((row, index) => row.id === ids[index]);
  }

  // `anchor` is the { left, right, bottom } area the panel hangs from.
  function panelMinWidth(anchor) {
    return Math.min(Math.max(anchor.right - anchor.left, PANEL_MIN_WIDTH), PANEL_MAX_WIDTH);
  }

  function panelPosition(anchor, panelWidth, viewportWidth) {
    const maxLeft = viewportWidth - panelWidth - VIEWPORT_MARGIN;
    return {
      left: Math.max(Math.min(anchor.left, maxLeft), VIEWPORT_MARGIN),
      top: anchor.bottom + PANEL_GAP,
    };
  }

  if (isNode) {
    module.exports = {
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
    };
  }
  if (typeof document === 'undefined') return;

  // ========== view layer: reads and writes the DOM, knows nothing about the open state ==========

  const SPLIT_SEARCH_DEPTH = 3;
  const STYLE = `
    :host { all: initial; }
    .panel {
      position: fixed; z-index: 2147483647; min-width: ${PANEL_MIN_WIDTH}px; max-width: ${PANEL_MAX_WIDTH}px;
      background: #fff; border-radius: 10px; padding: 4px;
      box-shadow: 0 6px 24px rgba(15, 23, 42, .18), 0 0 0 1px rgba(15, 23, 42, .08);
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif; color: #0f172a;
    }
    .header { padding: 6px 10px 4px; font-size: 11px; color: #64748b; letter-spacing: .02em; }
    .item {
      display: flex; align-items: center; gap: 12px; width: 100%; box-sizing: border-box;
      padding: 8px 10px; border: 0; border-radius: 7px; background: none; cursor: pointer; text-align: left;
      font: inherit; color: inherit;
    }
    .item[aria-selected="true"] { background: #eef2ff; }
    .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .code { font: 600 16px/1 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .06em; color: #1e293b; }
    .timer { width: 18px; height: 18px; flex: none; }
    .timer circle { fill: none; stroke-width: 3; }
    .timer .track { stroke: #e2e8f0; }
    .timer .left { stroke: #6366f1; stroke-linecap: round; transform: rotate(-90deg); transform-origin: center; }
    .timer.ending .left { stroke: #ef4444; }
  `;

  function readHints(input) {
    const labels = input.labels ? [...input.labels].map((label) => label.textContent) : [];
    return [
      input.name,
      input.id,
      input.placeholder,
      input.getAttribute('aria-label'),
      input.autocomplete,
      typeof input.className === 'string' ? input.className : '',
      ...labels,
    ]
      .filter(Boolean)
      .join(' ');
  }

  function readInputInfo(input) {
    return {
      type: input.type,
      disabled: input.disabled,
      readOnly: input.readOnly,
      maxLength: input.maxLength,
      autocomplete: input.autocomplete,
      inputMode: input.inputMode,
      pattern: input.pattern,
      hints: readHints(input),
    };
  }

  // Sites that render one box per digit: find the sibling boxes sharing the same container.
  function findSplitBoxes(input) {
    if (input.maxLength !== 1) return [];

    let container = input.parentElement;
    for (let depth = 0; container && depth < SPLIT_SEARCH_DEPTH; depth++, container = container.parentElement) {
      const boxes = [...container.querySelectorAll('input')].filter((el) => isSplitBox(readInputInfo(el)));
      if (isSplitGroup(boxes.length)) return boxes;
    }
    return [];
  }

  // Returns { kind: 'single' | 'split', inputs } or null.
  function findOtpTarget(el) {
    if (!(el instanceof HTMLInputElement)) return null;

    const splitBoxes = findSplitBoxes(el);
    const kind = otpInputKind(readInputInfo(el), splitBoxes.length);
    return kind && { kind, inputs: kind === 'split' ? splitBoxes : [el] };
  }

  // document.activeElement stops at the shadow host, so follow open shadow roots down to the real element.
  function focusedElement() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  // event.target is the shadow host for events from open shadow roots; composedPath()[0] is the real element.
  function eventElement(event) {
    return event.composedPath()[0];
  }

  function isFocused(target) {
    return target.inputs.includes(focusedElement());
  }

  function isAlreadyFilled(target) {
    return target.inputs.some((input) => input.value);
  }

  // Use the native setter so React/Vue controlled inputs pick up the change.
  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fillCode({ kind, inputs }, code) {
    if (kind === 'single') return setInputValue(inputs[0], code);

    splitCode(code, inputs.length).forEach((digit, index) => setInputValue(inputs[index], digit));
    inputs[Math.min(code.length, inputs.length) - 1].focus();
  }

  function createSuggestions(onChoose) {
    const host = document.createElement('otp-autofill-suggestions');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>${STYLE}</style>
      <div class="panel" role="listbox"><div class="header">OTP 자동 입력</div></div>`;
    const panel = shadow.querySelector('.panel');
    // Keep focus in the input while clicking a suggestion.
    panel.addEventListener('mousedown', (event) => event.preventDefault());
    panel.addEventListener('click', (event) => {
      const item = event.target.closest('.item');
      if (item) onChoose(itemsOf(panel).indexOf(item));
    });
    return { host, panel };
  }

  function itemsOf(panel) {
    return [...panel.querySelectorAll('.item')];
  }

  function createItem({ id, label }) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'item';
    item.dataset.id = id;
    item.setAttribute('role', 'option');
    item.innerHTML = `
      <span class="label"></span>
      <span class="code"></span>
      <svg class="timer" viewBox="0 0 18 18">
        <circle class="track" cx="9" cy="9" r="${TIMER_RADIUS}"></circle>
        <circle class="left" cx="9" cy="9" r="${TIMER_RADIUS}" stroke-dasharray="${TIMER_LENGTH}"></circle>
      </svg>`;
    // Labels are user-provided, so set them as text rather than HTML.
    item.querySelector('.label').textContent = label;
    return item;
  }

  function updateItem(item, row) {
    item.setAttribute('aria-selected', row.selected);
    item.querySelector('.code').textContent = row.code;
    const timer = item.querySelector('.timer');
    timer.classList.toggle('ending', row.ending);
    timer.setAttribute('aria-label', `${row.remaining}초 남음`);
    timer.querySelector('.left').setAttribute('stroke-dashoffset', row.timerOffset);
  }

  function renderRows(panel, rows) {
    const currentIds = itemsOf(panel).map((item) => item.dataset.id);
    if (!hasSameIds(currentIds, rows)) {
      panel.replaceChildren(panel.querySelector('.header'), ...rows.map(createItem));
    }
    itemsOf(panel).forEach((item, index) => updateItem(item, rows[index]));
  }

  function placePanel(panel, target) {
    const { left, bottom } = target.inputs[0].getBoundingClientRect();
    const { right } = target.inputs.at(-1).getBoundingClientRect();
    const anchor = { left, right, bottom };

    // The panel width depends on min-width, so apply it before measuring.
    panel.style.minWidth = `${panelMinWidth(anchor)}px`;
    const position = panelPosition(anchor, panel.offsetWidth, window.innerWidth);
    panel.style.left = `${position.left}px`;
    panel.style.top = `${position.top}px`;
  }

  // ========== runtime layer: open state, timer, code requests, events ==========

  const REFRESH_INTERVAL_MS = 1000;

  let suggestions = null; // { host, panel }, created on first open and reused
  let state = null; // { target, codes, selected, fetchedAt }
  let ticker = null;

  async function requestCodes() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'get-codes' });
      return response?.codes ?? [];
    } catch {
      // The extension was reloaded while this page stayed open.
      return [];
    }
  }

  function render() {
    renderRows(suggestions.panel, toRows(state, Date.now()));
    placePanel(suggestions.panel, state.target);
  }

  async function open(target) {
    const codes = await requestCodes();
    // The user may have moved on while the codes were being fetched.
    if (!codes.length || !isFocused(target)) return;

    suggestions ??= createSuggestions(choose);
    state = { target, codes, selected: 0, fetchedAt: Date.now() };
    if (!suggestions.host.isConnected) document.documentElement.append(suggestions.host);
    render();

    clearInterval(ticker);
    ticker = setInterval(tick, REFRESH_INTERVAL_MS);
  }

  function close() {
    clearInterval(ticker);
    ticker = null;
    state = null;
    suggestions?.host.remove();
  }

  async function tick() {
    if (!state) return;
    if (hasExpired(state.codes, state.fetchedAt, Date.now())) {
      const target = state.target;
      const codes = await requestCodes();
      if (!state || state.target !== target) return;
      if (!codes.length) return close();
      state.codes = codes;
      state.fetchedAt = Date.now();
      state.selected = Math.min(state.selected, codes.length - 1);
    }
    render();
  }

  function choose(index) {
    const entry = state?.codes[index];
    if (!entry) return;
    const target = state.target;
    close();
    fillCode(target, entry.code);
  }

  function isPartOfOpenTarget(el) {
    return Boolean(state?.target.inputs.includes(el));
  }

  function handleFocusedElement(el) {
    if (isPartOfOpenTarget(el)) return;

    const target = findOtpTarget(el);
    if (!target || isAlreadyFilled(target)) return close();
    open(target);
  }

  function onFocusIn(event) {
    handleFocusedElement(eventElement(event));
  }

  function onFocusOut() {
    // Wait until focus has moved, so hopping between split boxes keeps the panel open.
    setTimeout(() => {
      if (state && !isPartOfOpenTarget(focusedElement())) close();
    }, 0);
  }

  function onKeyDown(event) {
    if (!isPartOfOpenTarget(eventElement(event))) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      state.selected = nextSelection(event.key, state.selected, state.codes.length);
      render();
    } else if (event.key === 'Enter') {
      choose(state.selected);
    } else if (event.key === 'Escape') {
      close();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function onInput(event) {
    if (isPartOfOpenTarget(eventElement(event)) && event.isTrusted) close();
  }

  function onViewportChange() {
    if (state) placePanel(suggestions.panel, state.target);
  }

  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('input', onInput, true);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);

  // Pages that autofocus the code field before this script runs.
  handleFocusedElement(focusedElement());
})();
