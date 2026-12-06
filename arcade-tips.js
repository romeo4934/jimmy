const tipReturnKey = 'baseline-arcade-tip-v1';
const username = value => typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';

export async function arcadeTipRecipient(localName, opponentName) {
  const arcade = window.Arcadefleet;
  const local = username(localName);
  const opponent = username(opponentName);
  if (!local || !opponent || local === opponent || typeof arcade?.tip !== 'function' ||
      typeof arcade.recentPlayers !== 'function') return;
  const account = await arcade.player();
  if (username(account?.username) !== local) return;
  const recent = await arcade.recentPlayers();
  const to = recent.find(player => username(player) === opponent);
  if (to) return { account: local, to };
}

export function readTipReturn() {
  try {
    const checkout = JSON.parse(sessionStorage.getItem(tipReturnKey));
    if (checkout?.ref && checkout.account && checkout.room?.id && checkout.tip?.to) return checkout;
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
  if (username(account?.username) !== checkout.account) return;
  return (await arcade.payment(checkout.ref))?.status;
}
