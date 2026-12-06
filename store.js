const price = '0.10';
const retryable = new Set(['declined', 'failed']);
export const roster = [
  { id: 'alex', name: 'Carlos', shirt: '#cedd62', trim: '#eff5a2', skin: '#d99568', hair: '#382b2c', shorts: '#263f4f', style: 'short' },
  { id: 'mika', name: 'Yannick', shirt: '#e87965', trim: '#ffb494', skin: '#bc7854', hair: '#482921', shorts: '#394060', style: 'cap' },
  { id: 'player:jade', name: 'Casper', shirt: '#2daea5', trim: '#a3ffe1', skin: '#976046', hair: '#271f22', shorts: '#20334e', style: 'curls', kit: 'compression', paid: true },
  { id: 'player:sol', name: 'Naomi', shirt: '#ffbb42', trim: '#fff2b6', skin: '#b67653', hair: '#312338', shorts: '#463655', style: 'visor', kit: 'dress', paid: true }
];

const paymentRef = ({ base, attempt }) => `${base}-${attempt}`;

async function lookupPurchases(arcade, username) {
  const account = new TextEncoder().encode(username.toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', account));
  const hash = Array.from(digest.subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  const entries = await Promise.all(roster.filter(player => player.paid).map(async player => {
    const purchase = { base: `tennis-${hash}-${player.id.split(':')[1]}`, attempt: 1 };
    // Both tabs and returning players use the same ref until a payment definitively fails.
    while (true) {
      const receipt = await arcade.payment(paymentRef(purchase));
      if (!retryable.has(receipt?.status)) {
        return [player.id, { ...purchase, status: receipt?.status }];
      }
      purchase.attempt++;
    }
  }));
  return new Map(entries);
}

export function setupStore({
  client, signIn, preferences, openPanel, drawPreview, setPlayer, canCheckout,
  openOnReturn, returnItem, saveReturn, clearReturn
}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('store');
  const account = byId('store-account');
  const connect = byId('store-connect');
  const refreshButton = byId('store-refresh');
  const restore = byId('store-restore');
  const status = byId('store-status');
  const arcade = window.Arcadefleet;
  let busy = false;
  let checkFailed = false;
  let username = '';
  let purchases = new Map();
  let legacyOwned = new Set();
  const unlocked = player => !player.paid || legacyOwned.has(player.id) || purchases.get(player.id)?.status === 'paid';
  const pending = purchase => purchase?.status && purchase.status !== 'paid';
  const cards = roster.map(player => {
    const card = document.createElement('article');
    if (player.paid) card.style.setProperty('--kit-accent', player.trim);
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 128;
    canvas.setAttribute('aria-hidden', 'true');
    drawPreview(canvas, player);
    const name = document.createElement('h3');
    name.textContent = player.name;
    const label = document.createElement('p');
    label.textContent = player.paid ? `${price} USDC` : 'Free';
    const button = document.createElement('button');
    button.type = 'button';
    button.onclick = () => activate(player);
    card.append(canvas, name, label, button);
    byId('store-roster').append(card);
    return { player, button };
  });

  function update() {
    const selected = roster.find(player => player.id === preferences.get('player') && unlocked(player)) ?? roster[0];
    const checkoutAllowed = canCheckout();
    setPlayer(selected);
    for (const { player, button } of cards) {
      const owned = unlocked(player);
      const purchase = purchases.get(player.id);
      const action = pending(purchase) ? 'Resume' : 'Buy';
      button.textContent = player === selected ? 'Selected' : owned ? 'Select' : action;
      button.setAttribute('aria-label', player === selected ? `${player.name} selected` :
        owned ? `Select ${player.name}` : pending(purchase) ?
          `Resume purchase of ${player.name}` : `Buy ${player.name} for ${price} USDC`);
      button.disabled = player === selected || (!owned && (busy || !checkoutAllowed || !purchase));
    }
    account.textContent = username ? `Signed in as ${username.startsWith('@') ? username : '@' + username}` : '';
    connect.hidden = !arcade || Boolean(username);
    connect.disabled = busy || !checkoutAllowed;
    refreshButton.hidden = !arcade || !(checkFailed || Array.from(purchases.values()).some(pending));
    refreshButton.disabled = busy;
    restore.disabled = busy;
  }

  async function readArcadePurchases() {
    const player = await arcade?.player();
    username = typeof player?.username === 'string' ? player.username.trim() : '';
    purchases = username ? await lookupPurchases(arcade, username) : new Map();
  }

  async function readLegacyPurchases() {
    const espresso = client();
    if (!await espresso.isConnected()) return new Set();
    const receipts = await espresso.purchases();
    return new Set(receipts.filter(receipt => Number(receipt.amount) >= Number(price) * 1_000_000)
      .map(receipt => receipt.item));
  }

  async function refresh() {
    if (busy) return;
    busy = true;
    update();
    status.textContent = 'Checking your purchases…';
    const [current, legacy] = await Promise.allSettled([readArcadePurchases(), readLegacyPurchases()]);
    legacyOwned = legacy.status === 'fulfilled' ? legacy.value : new Set();
    checkFailed = current.status === 'rejected' || legacy.status === 'rejected';
    if (current.status === 'rejected') purchases = new Map();
    if (!arcade) status.textContent = 'The ArcadeFleet store is unavailable. Try reloading.';
    else if (!canCheckout()) status.textContent = 'Return to the solo court to sign in or buy a player.';
    else if (returnItem && purchases.get(returnItem)?.status === 'paid') {
      preferences.set('player', returnItem);
      status.textContent = `${roster.find(player => player.id === returnItem).name} unlocked and selected.`;
    } else if (checkFailed) {
      status.textContent = 'Couldn’t check all of your purchases. Try again.';
    } else if (Array.from(purchases.values()).some(pending)) {
      status.textContent = 'A purchase is waiting for confirmation.';
    } else {
      status.textContent = returnItem ? 'Payment was not confirmed. You can reopen checkout.' : '';
    }
    returnItem = undefined;
    busy = false;
    update();
  }

  restore.onclick = async () => {
    if (busy) return;
    busy = true;
    update();
    status.textContent = 'Connect to Espresso Cash to restore earlier purchases.';
    try {
      if (!await signIn(true)) return;
      legacyOwned = await readLegacyPurchases();
      status.textContent = legacyOwned.size ? 'Your earlier purchases are restored.' : 'No earlier player purchases found.';
    } catch {
      status.textContent = 'Couldn’t restore your earlier purchases. Try again.';
    } finally {
      busy = false;
      update();
    }
  };

  async function activate(player) {
    if (unlocked(player)) {
      preferences.set('player', player.id);
      dialog.close();
      return;
    }
    const purchase = purchases.get(player.id);
    if (busy || !purchase) return;
    if (!canCheckout()) {
      update();
      status.textContent = 'Return to the solo court to buy a player.';
      return;
    }
    saveReturn(player.id);
    busy = true;
    update();
    status.textContent = 'Confirm in ArcadeFleet, then approve in Espresso Cash.';
    try {
      const outcome = await arcade.pay({ amount: price, memo: `Baseline Club · ${player.name}`, ref: paymentRef(purchase) });
      if (outcome === 'paid') {
        purchase.status = 'paid';
        if (dialog.open) preferences.set('player', player.id);
        status.textContent = `${player.name} unlocked.`;
      } else if (retryable.has(outcome)) {
        purchase.attempt++;
        purchase.status = undefined;
        status.textContent = outcome === 'declined' ? 'Payment declined. You can try again.' : 'Payment failed. You can try again.';
      } else {
        purchase.status = 'pending';
        status.textContent = 'Payment still unconfirmed. Check purchases or resume checkout.';
      }
    } catch {
      purchase.status = 'pending';
      status.textContent = 'Couldn’t confirm the payment. Check purchases or resume checkout.';
    } finally {
      clearReturn();
      busy = false;
      update();
    }
  }

  byId('open-store').onclick = () => {
    openPanel(dialog);
    void refresh();
  };
  connect.onclick = () => {
    if (busy || !canCheckout()) return;
    saveReturn();
    arcade.signIn();
  };
  refreshButton.onclick = refresh;
  preferences.onChange('player', update);
  if (openOnReturn) openPanel(dialog);
  void refresh();
}
