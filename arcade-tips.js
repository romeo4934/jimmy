const tipReturnKey = 'baseline-arcade-tip-v1';
const username = value => typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';

export function readTipReturn() {
  try {
    const checkout = JSON.parse(sessionStorage.getItem(tipReturnKey));
    if (checkout?.ref && checkout.account && /^r[0-9a-f]{16}$/.test(checkout.room?.id) && checkout.tip?.name) return checkout;
    return null;
  }
  catch { return null; }
}

export function rememberTip(checkout) {
  try { sessionStorage.setItem(tipReturnKey, JSON.stringify(checkout)); }
  catch { /* The browser may have disabled storage. */ }
}

export function forgetTip(checkout) {
  try {
    if (readTipReturn()?.ref === checkout.ref) sessionStorage.removeItem(tipReturnKey);
  } catch { /* The browser may have disabled storage. */ }
}

export async function returnedTipStatus(checkout) {
  const arcade = window.Arcadefleet;
  const account = await arcade?.player();
  if (!account || account.guest || username(account.username) !== username(checkout.account)) return;
  return (await arcade.payment(checkout.ref))?.status;
}
