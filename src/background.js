importScripts('totp.js');

const { totp, hostMatchesDomain } = globalThis.OtpAutofill;

// Secrets stay in the extension; content scripts only receive the current codes.
async function codesForHost(host) {
  const { accounts = [] } = await chrome.storage.local.get('accounts');
  const matched = accounts.filter((account) => hostMatchesDomain(host, account.domain));

  return Promise.all(
    matched.map(async (account) => ({ id: account.id, label: account.label, ...(await totp(account)) })),
  );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'get-codes') return false;

  // Trust the tab URL reported by Chrome, not anything the page could influence.
  const host = sender.url ? new URL(sender.url).hostname : '';
  codesForHost(host).then(
    (codes) => sendResponse({ codes }),
    (error) => sendResponse({ codes: [], error: error.message }),
  );
  return true;
});
