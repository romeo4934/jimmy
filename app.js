import { setupRooms } from './rooms.js?v=standard-invite';
import { cpuInput, shotPreview, maxRallyPower, newMatch, step } from './tennis.js?v=release-lob';
import { drawPlayerPreview, makeRenderer } from './render.js?v=phone-start';
import { roster, setupStore } from './store.js?v=arcadefleet-rooms';
import { setupPreferences } from './preferences.js?v=arcadefleet-rooms';
import { gameLogs, pointMetrics } from './game-logs.js?v=direct-play-settings';
import { forgetTip, readTipReturn, rememberTip, returnedTipStatus } from './arcade-tips.js?v=arcadefleet-rooms';

import { connectionLog, courtSound, playLog } from './feedback.js?v=rooms-diagnostics';

const byId = id => document.getElementById(id);
const entryScreen = byId('play-entry');
const playApp = byId('play-app');
const court = byId('court');
const game = byId('game');
const courtSurface = byId('court-surface');
const courtMode = byId('court-mode');
const fullscreenButton = byId('court-fullscreen');
const touchScreen = matchMedia('(any-pointer: coarse)');
const menuDialog = byId('menu-dialog');
const storeDialog = byId('store');
const resultsDialog = byId('match-results');
const tipButton = byId('results-tip');
const inviteButton = byId('open-invite');
const entryInvite = byId('entry-invite');
const inviteReturnKey = 'baseline-standard-invite';
const practiceButton = byId('practice');
const menuSignIn = byId('menu-signin');
const portraitTouch = matchMedia('(orientation: portrait) and (any-pointer: coarse)');
const tipAmounts = ['0.50', '1', '2', '5'];
const defaultTip = '1';
const tipSetting = byId('my-tip');
const stick = byId('move-stick');
const render = makeRenderer(court);
const audio = courtSound();
const log = playLog();
const recordConnection = connectionLog();
const preferences = setupPreferences({
  validPlayer: id => roster.some(player => player.id === id),
  validTip: value => value === 'off' || tipAmounts.includes(value),
  record: recordConnection
});
const soundEnabled = byId('sound-enabled');
preferences.onChange('sound', enabled => { soundEnabled.checked = enabled ?? true; });
soundEnabled.addEventListener('change', () => preferences.set('sound', soundEnabled.checked));
let seenEvent = 0;
let lateralCorrections = 0;
const refreshLog = () => { byId('export-log').disabled = !log.count; };
const movementKeys = { KeyW: 'ArrowUp', KeyA: 'ArrowLeft', KeyS: 'ArrowDown', KeyD: 'ArrowRight' };
const keys = new Set();
const bindings = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyZ', 'KeyX']);
const neutral = () => ({ x: 0, y: 0, shot: null, held: null });
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
let mode = 'lobby';
let match = newMatch();
let view = 0;
let peer;
let matchRoom;
let peerTimer;
let opponentName = 'Friend';
let ownPlayer = roster[0];
let opponentPlayer = roster[1];
let channel;
let remote = neutral();
let localShot = null;
let drag = null;
let shotAim = null;
let signedIn = false;
let inviteOpening = false;
let fullscreenAttempted = false;
let wasCourtFullscreen = false;
let fullscreenExitRequested = false;
let viewportFrame;
const stickDeadZone = 11;
let remoteShot = null;
let sentInput;
let tick = 0;
let nextFrame = 0;
let inputMethod = 'unknown';
let measuredMatch;
let matchNumber = 0;
let result;
for (const amount of tipAmounts) tipSetting.add(new Option(`$${amount}`, amount));
preferences.onChange('tip', value => {
  tipSetting.value = value ?? defaultTip;
});
tipSetting.onchange = () => preferences.set('tip', tipSetting.value);
const sharedLog = gameLogs(() => finishMeasuredMatch('closed'));
const shareGameplay = byId('share-gameplay');
const entryPlay = byId('entry-play');
byId('share-gameplay-settings').hidden = !sharedLog.available;
shareGameplay.checked = sharedLog.enabled;
shareGameplay.addEventListener('change', () => {
  sharedLog.setEnabled(shareGameplay.checked);
  if (!sharedLog.enabled) measuredMatch = undefined;
});

function showCourt() {
  entryScreen.hidden = true;
  playApp.hidden = false;
  fitCourtViewport();
  byId('menu-home').hidden = false;
  practiceButton.hidden = false;
}

const courtViewport = window.visualViewport;

function fitCourtViewport() {
  if (!courtViewport || playApp.hidden) return;
  // Safari's toolbars can change the visible area without resizing the layout viewport.
  const { offsetTop, offsetLeft, width, height } = courtViewport;
  if (!width || !height) return;
  playApp.style.setProperty('--play-top', offsetTop + 'px');
  playApp.style.setProperty('--play-left', offsetLeft + 'px');
  playApp.style.setProperty('--play-width', width + 'px');
  playApp.style.setProperty('--play-height', height + 'px');
}

function scheduleCourtFit() {
  if (!courtViewport || playApp.hidden || viewportFrame !== undefined) return;
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = undefined;
    fitCourtViewport();
  });
}

window.addEventListener('resize', scheduleCourtFit);
courtViewport?.addEventListener('resize', scheduleCourtFit);
courtViewport?.addEventListener('scroll', scheduleCourtFit);

const fullscreenRoot = document.documentElement;
const currentFullscreen = () => document.fullscreenElement ?? document.webkitFullscreenElement;
const fullscreenSupported = () => Boolean(
  (fullscreenRoot.requestFullscreen && document.fullscreenEnabled !== false) ||
  (fullscreenRoot.webkitRequestFullscreen && document.webkitFullscreenEnabled !== false)
);

function updateFullscreenButton() {
  const active = currentFullscreen() === fullscreenRoot;
  if (wasCourtFullscreen && !active) {
    if (!fullscreenExitRequested && !playApp.hidden) fullscreenAttempted = false;
    fullscreenExitRequested = false;
  }
  wasCourtFullscreen = active;
  const label = active ? 'Exit fullscreen' : 'Fullscreen';
  fullscreenButton.hidden = !fullscreenSupported();
  fullscreenButton.setAttribute('aria-label', label);
  fullscreenButton.setAttribute('aria-pressed', String(active));
  fullscreenButton.title = label;
  scheduleCourtFit();
}

function stopCourtFullscreen() {
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
  if (currentFullscreen() === fullscreenRoot && exit) {
    fullscreenExitRequested = true;
    try { void Promise.resolve(exit.call(document)).catch(() => { fullscreenExitRequested = false; }); }
    catch { fullscreenExitRequested = false; }
  }
}

function requestCourtFullscreen() {
  if (!fullscreenSupported() || currentFullscreen() || navigator.userActivation?.isActive === false) return;
  fullscreenAttempted = true;
  try {
    const request = fullscreenRoot.requestFullscreen && document.fullscreenEnabled !== false
      ? fullscreenRoot.requestFullscreen({ navigationUI: 'hide' })
      : fullscreenRoot.webkitRequestFullscreen();
    void Promise.resolve(request).then(() => {
      if (playApp.hidden && !inviteOpening) stopCourtFullscreen();
    }).catch(() => {});
  } catch { /* The court already fills the available viewport. */ }
}

fullscreenButton.onclick = () => {
  if (currentFullscreen() === fullscreenRoot) stopCourtFullscreen();
  else requestCourtFullscreen();
};
document.addEventListener('fullscreenchange', updateFullscreenButton);
document.addEventListener('webkitfullscreenchange', updateFullscreenButton);
updateFullscreenButton();

function returnToStart() {
  closePanels();
  rooms.leave();
  lobby('', 'home');
  playApp.hidden = true;
  entryScreen.hidden = false;
  stopCourtFullscreen();
  fullscreenAttempted = false;
  byId('menu-home').hidden = true;
  practiceButton.hidden = true;
  entryPlay.focus({ preventScroll: true });
}

function startMeasuredMatch() {
  if (!sharedLog.enabled || measuredMatch || mode !== 'playing' ||
      match.winner !== null || match.lastEvent?.drillComplete) return;
  const now = performance.now();
  measuredMatch = { number: ++matchNumber, mode: match.drill ? 'return-drill' : peer ? 'online' : 'cpu',
    start: now, lastPoint: now, points: 0 };
  sharedLog.record('match_start', { match: measuredMatch.number, mode: measuredMatch.mode, input: inputMethod });
}

function finishMeasuredMatch(reason) {
  if (!measuredMatch) return;
  const { number, mode: matchMode, points, start } = measuredMatch;
  sharedLog.record('match_end', { match: number, mode: matchMode, reason, points,
    durationMs: Math.round(performance.now() - start),
    won: match.winner === null ? null : match.winner === view });
  measuredMatch = undefined;
}

function useControls(method) {
  inputMethod = method;
  startMeasuredMatch();
}

const shotKeys = { KeyZ: 'drive', KeyX: 'lob' };
const aiming = () => keys.has('KeyZ') || keys.has('KeyX');

function press(key) {
  if (!keys.has(key) && shotKeys[key]) {
    if (soundEnabled.checked) audio.unlock();
    localShot = shotKeys[key];
    if (drag) {
      drag.aimOnly = true;
      drag.y = 0;
    }
  }
  keys.add(key);
}
window.addEventListener('keydown', event => {
  const key = movementKeys[event.code] || event.code;
  if (event.altKey || event.ctrlKey || event.metaKey ||
    event.target.closest?.('dialog, input, textarea, [contenteditable]') ||
    !bindings.has(key) || mode !== 'playing' || result || inviteOpening || game.inert) return;
  event.preventDefault();
  useControls('keyboard');
  press(key);
  if (!fullscreenAttempted) requestCourtFullscreen();
});
function release(key) {
  keys.delete(key);
  if (shotKeys[key] && !aiming()) resumeMovement();
}
window.addEventListener('keyup', event => release(movementKeys[event.code] || event.code));
function focusCourt() {
  if (!touchScreen.matches) court.focus({ preventScroll: true });
}

court.addEventListener('pointerdown', focusCourt);
// Safari can interpret simultaneous touches on separate controls as viewport gestures.
function preventCourtGesture(event) {
  if (event.cancelable) event.preventDefault();
}

for (const type of ['gesturestart', 'gesturechange', 'selectstart', 'contextmenu']) {
  courtSurface.addEventListener(type, preventCourtGesture, { passive: false });
}
for (const type of ['touchstart', 'touchmove']) {
  courtSurface.addEventListener(type, event => {
    if (event.touches.length > 1) preventCourtGesture(event);
  }, { passive: false });
}

// Invite links can join without a tap. Touch pointerup supplies the browser's user activation.
game.addEventListener('pointerup', event => {
  if (fullscreenAttempted || mode !== 'playing' || result || game.inert) return;
  if (event.target === court || event.target.closest('.touch')) requestCourtFullscreen();
});

function paintStick(x, y) {
  const scale = Math.min(1, 29 / (Math.hypot(x,y) || 1));
  stick.style.setProperty('--stick-x', x * scale + 'px');
  stick.style.setProperty('--stick-y', y * scale + 'px');
}

function resetDrag() {
  drag = null;
  stick.classList.remove('is-held');
  paintStick(0,0);
}

function clearControls() {
  keys.clear();
  localShot = null;
  shotAim = null;
  resetDrag();
}

function closePanels() {
  for (const panel of document.querySelectorAll('dialog[open]')) panel.close();
}

function openPanel(dialog) {
  if (dialog.open || game.inert || entryScreen.inert) return;
  clearControls();
  closePanels();
  dialog.showModal();
}

function openMenu() {
  menuSignIn.hidden = signedIn || rooms.hasRoom || typeof window.Arcadefleet?.signIn !== 'function';
  openPanel(menuDialog);
}

byId('entry-menu').onclick = openMenu;
byId('open-menu').onclick = openMenu;
byId('menu-home').onclick = returnToStart;
menuSignIn.onclick = () => {
  if (rooms.hasRoom) return;
  if (!playApp.hidden) saveStoreReturn(undefined, false);
  window.Arcadefleet.signIn();
};
inviteButton.onclick = () => {
  requestCourtFullscreen();
  if (rooms.hasRoom) rooms.start();
  else void openStandardInvite();
};
byId('view-results').onclick = () => openPanel(resultsDialog);

function openCrew(from, feedback) {
  const arcade = window.Arcadefleet;
  feedback.textContent = '';
  if (typeof arcade?.openCrew !== 'function') {
    feedback.textContent = 'Crews are unavailable. Reload the game and try again.';
    return;
  }
  clearControls();
  from?.close();
  try { arcade.openCrew(); }
  catch (error) {
    recordConnection('ArcadeFleet Crew card could not open.', error);
    feedback.textContent = 'Couldn’t open Crews. Try again.';
    if (from) openPanel(from);
    return;
  }
  // The SDK mounts its card on the body, outside the game's native dialogs.
  const sheet = byId('af-crew');
  if (!sheet) return;
  const underlay = playApp.hidden ? entryScreen : game;
  underlay.inert = true;
  sheet.querySelector('button')?.focus({ preventScroll: true });
  const observer = new MutationObserver(() => {
    if (sheet.isConnected) return;
    observer.disconnect();
    underlay.inert = false;
    if (result) openPanel(resultsDialog);
    else if (from === menuDialog) openMenu();
    else if (!entryScreen.hidden) byId('entry-crew').focus({ preventScroll: true });
  });
  observer.observe(document.body, { childList: true });
}

byId('entry-crew').onclick = () => openCrew(null, byId('entry-crew-status'));
byId('menu-crew').onclick = () => openCrew(menuDialog, byId('menu-crew-status'));
byId('results-crew').onclick = () => openCrew(resultsDialog, byId('results-crew-status'));

function clearInviteReturn() {
  try {
    sessionStorage.removeItem(inviteReturnKey);
    sessionStorage.removeItem('baseline-invite-after-signin');
  } catch { /* The invite can still be shared in this tab. */ }
}

async function openStandardInvite() {
  const underlay = playApp.hidden ? entryScreen : game;
  if (inviteOpening || underlay.inert) return;
  const feedback = byId(playApp.hidden ? 'entry-invite-status' : 'status');
  const focus = playApp.hidden ? entryInvite : inviteButton;
  const arcade = window.Arcadefleet;
  feedback.textContent = '';
  if (typeof arcade?.openInvite !== 'function') {
    feedback.textContent = 'Invites are unavailable. Reload the game and try again.';
    return;
  }
  clearControls();
  closePanels();
  inviteOpening = true;
  underlay.inert = true;
  try {
    // The SDK handles sign-in. Remember where to reopen its invite after the redirect.
    try {
      sessionStorage.setItem(inviteReturnKey, JSON.stringify({
        previousRoom: arcade.currentRoom?.() ?? null,
        match: !playApp.hidden && mode === 'playing' && !peer && !result ? match : null
      }));
    } catch { /* Sign-in can still return to the start screen. */ }
    const opening = arcade.openInvite({ maxPlayers: 2, title: 'Tennis at Baseline Club' });
    byId('af-invite')?.querySelector('button')?.focus({ preventScroll: true });
    const joined = await opening;
    if (joined?.room) {
      showCourt();
      lobby();
      rooms.join(joined.room);
    }
  } catch (error) {
    recordConnection('ArcadeFleet invite could not open.', error);
    feedback.textContent = 'Couldn’t open the invite. Try again.';
  } finally {
    clearInviteReturn();
    inviteOpening = false;
    underlay.inert = false;
    if (playApp.hidden) {
      stopCourtFullscreen();
      fullscreenAttempted = false;
    }
    if (!rooms.hasRoom && !focus.closest('[hidden]')) focus.focus({ preventScroll: true });
  }
}

stick.addEventListener('pointerdown', event => {
  if (mode !== 'playing' || result || drag || event.button !== 0) return;
  event.preventDefault();
  useControls(event.pointerType === 'touch' ? 'touch' : 'pointer');
  stick.setPointerCapture(event.pointerId);
  if (soundEnabled.checked) audio.unlock();
  drag = {
    id: event.pointerId, startX: event.clientX, startY: event.clientY,
    lastX: event.clientX, lastY: event.clientY, axis: null, corrected: false,
    aimOnly: aiming(), x: 0, y: 0
  };
  stick.classList.add('is-held');
});

stick.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id) return;
  drag.lastX = event.clientX;
  drag.lastY = event.clientY;
  const x = event.clientX - drag.startX;
  let y = event.clientY - drag.startY;
  if (drag.aimOnly) {
    drag.x = clamp(x / 35, -1, 1);
    drag.y = clamp(y / 35, -1, 1);
    paintStick(x,y);
    return;
  }
  if (!drag.axis && Math.hypot(x,y) >= stickDeadZone) {
    drag.axis = Math.abs(x) > Math.abs(y) * 1.4 ? 'lateral' : 'free';
  }
  if (drag.axis === 'lateral') {
    if (Math.abs(y) >= 15) {
      drag.startY += Math.sign(y) * 15;
      y = event.clientY - drag.startY;
      drag.axis = 'free';
    } else {
      if (!drag.corrected && Math.abs(y) >= 4) {
        drag.corrected = true;
        lateralCorrections++;
      }
      y = 0;
    }
  }
  const distance = Math.hypot(x,y);
  drag.x = distance < stickDeadZone ? 0 : x / distance;
  drag.y = distance < stickDeadZone ? 0 : y / distance;
  paintStick(x,y);
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  stick.addEventListener(type, event => {
    if (event.pointerId === drag?.id) resetDrag();
  });
}
window.addEventListener('blur', clearControls);
document.querySelectorAll('[data-key]').forEach(button => {
  button.addEventListener('pointerdown', event => {
    if (mode !== 'playing' || result) return;
    event.preventDefault();
    useControls(event.pointerType === 'touch' ? 'touch' : 'pointer');
    button.setPointerCapture(event.pointerId);
    if (portraitTouch.matches && !drag && !shotAim) {
      shotAim = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: 0, y: 0 };
    }
    press(button.dataset.key);
  });
  button.addEventListener('pointermove', event => {
    if (event.pointerId !== shotAim?.id) return;
    shotAim.x = clamp((event.clientX - shotAim.startX) / 35, -1, 1);
    shotAim.y = clamp((event.clientY - shotAim.startY) / 35, -1, 1);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => {
      if (event.pointerId === shotAim?.id) shotAim = null;
      release(button.dataset.key);
    });
  }
});

function closePeer() {
  clearTimeout(peerTimer);
  const previous = peer;
  peer = undefined;
  matchRoom = undefined;
  channel = undefined;
  previous?.close();
}

function clearResult() {
  result = undefined;
  byId('tip-status').textContent = '';
  byId('match-report-status').textContent = '';
  byId('results-crew-status').textContent = '';
  tipButton.hidden = true;
  tipButton.onclick = null;
  resultsDialog.close();
  byId('view-results').hidden = true;
}

function lobby(message, endReason = 'lobby') {
  finishMeasuredMatch(endReason);
  closePeer();
  clearResult();
  clearControls();
  mode = 'lobby';
  game.classList.remove('in-match');
  courtMode.textContent = 'Ready';
  opponentName = 'Friend';
  opponentPlayer = roster[1];
  view = 0;
  match = newMatch();
  remoteShot = null;
  sentInput = undefined;
  remote = neutral();
  rooms.stop();
  inviteButton.hidden = false;
  inviteButton.textContent = 'Invite friend';
  practiceButton.textContent = 'Play vs CPU';
  byId('score').hidden = true;
  byId('drill-progress').hidden = true;
  byId('status').textContent = message || '';
}

function enter(message, focus = true, drill = false) {
  finishMeasuredMatch('restarted');
  clearResult();
  clearControls();
  mode = 'playing';
  game.classList.add('in-match');
  match = newMatch(drill);
  seenEvent = lateralCorrections = 0;
  byId('score').hidden = drill;
  byId('drill-progress').hidden = !drill;
  tick = 0;
  remoteShot = null;
  sentInput = undefined;
  byId('status').textContent = message;
  inviteButton.hidden = Boolean(peer);
  practiceButton.textContent = !peer && !drill ? 'Restart vs CPU' : 'Play vs CPU';
  const opponent = peer ? opponentName : 'CPU';
  byId('p1-name').textContent = view === 0 ? 'You' : opponent;
  byId('p2-name').textContent = view === 1 ? 'You' : opponent;
  courtMode.textContent = drill ? 'Return drill' : peer ? 'Online · vs ' + opponent : 'VS CPU';
  if (focus) {
    startMeasuredMatch();
    focusCourt();
  }
}

function showSession(message) {
  finishMeasuredMatch('switched_to_online');
  if (result) closePeer();
  clearResult();
  clearControls();
  mode = 'lobby';
  game.classList.remove('in-match');
  match = newMatch();
  courtMode.textContent = 'Connecting…';
  byId('score').hidden = true;
  byId('drill-progress').hidden = true;
  byId('status').textContent = message;
}

function showTipNotice(matchResult, text) {
  if (result !== matchResult) return;
  byId('tip-status').textContent = text;
  if (!resultsDialog.open) byId('status').textContent = text;
}

const tipSent = tip => `You tipped ${tip.name} $${tip.amount} 🤝`;
const tipFailed = status => status === 'declined' || status === 'failed';

async function notifyTip(room, tip) {
  try {
    await window.Arcadefleet.room(room.id).send({ type: 'tipped', amount: tip.amount, round: room.round });
  } catch (error) {
    recordConnection('Couldn’t send the in-game tip notice.', error);
  }
}

function showMatchTip(matchResult, room, tip) {
  let attempt = 1;
  tipButton.textContent = `Tip ${tip.name} $${tip.amount}`;
  tipButton.disabled = false;
  tipButton.hidden = false;
  tipButton.onclick = async () => {
    if (result !== matchResult || tipButton.disabled) return;
    const ref = `tennis-tip-${room.round}-${attempt}`;
    const checkout = { room, tip, account: room.localUsername, ref };
    rememberTip(checkout);
    tipButton.disabled = true;
    showTipNotice(matchResult, 'Confirm in ArcadeFleet, then approve in Espresso Cash.');
    let status;
    try {
      status = await window.Arcadefleet.tip({ to: tip.name, amount: tip.amount, note: 'Good match!', ref });
    } catch (error) {
      recordConnection('ArcadeFleet couldn’t confirm the tip.', error);
    }
    if (status === 'paid') {
      forgetTip(checkout);
      if (result === matchResult) tipButton.hidden = true;
      showTipNotice(matchResult, tipSent(tip));
      await notifyTip(room, tip);
    } else {
      if (tipFailed(status)) {
        forgetTip(checkout);
        attempt++;
        showTipNotice(matchResult, status === 'declined' ? 'Tip declined.' : 'Tip couldn’t be sent.');
      } else {
        showTipNotice(matchResult, 'Tip unconfirmed. Tap again to resume the same tip.');
      }
      if (result === matchResult) tipButton.disabled = false;
    }
  };
}

async function resumeTip(checkout) {
  let status;
  try { status = await returnedTipStatus(checkout); }
  catch (error) { recordConnection('Couldn’t check the returning tip.', error); }
  if (status === 'paid' || tipFailed(status)) forgetTip(checkout);
  if (mode === 'playing' && !peer && !result) {
    byId('status').textContent = status === 'paid' ? tipSent(checkout.tip) :
      tipFailed(status) ? 'Tip wasn’t sent.' : 'Check Espresso Cash to confirm your tip.';
  }
  if (status === 'paid') await notifyTip(checkout.room, checkout.tip);
}

function showResult(entry) {
  const drill = entry.type === 'drill';
  if (result || (drill ? entry.drillComplete !== true : ![0, 1].includes(match.winner))) return;
  const opponent = peer ? opponentName : 'CPU';
  const room = matchRoom;
  const guest = Boolean(room && !room.localUsername.startsWith('@'));
  const won = !drill && match.winner === view;
  const amount = preferences.get('tip') ?? defaultTip;
  const eligible = room && !guest && room.opponent.startsWith('@') && room.opponent !== room.localUsername;
  const tip = eligible && !won && tipAmounts.includes(amount) ? { name: room.opponent, amount } : null;
  const matchResult = result = { drill, online: Boolean(room), room, won };
  const score = drill ? `${match.drill.hits} / ${entry.attempt} returns` :
    `You ${match.games[view]}–${match.games[1 - view]} ${opponent}`;
  clearControls();
  game.classList.remove('in-match');
  byId('status').textContent = '';
  byId('results-title').textContent = drill ? 'Drill complete' : won ? 'You win!' : `${opponent} wins`;
  byId('final-score').textContent = score;
  byId('results-next').textContent = drill ? 'Try again' : room ? 'Rematch' : 'Play again';
  byId('results-next').disabled = false;
  byId('results-exit').hidden = !room;
  byId('results-get-app').hidden = !guest;
  byId('view-results').hidden = false;
  if (room) void reportMatchResult(matchResult, won ? room.localUsername : room.opponent);
  if (tip) showMatchTip(matchResult, room, tip);
  if (!document.querySelector('dialog[open]')) openPanel(resultsDialog);
}

async function reportMatchResult(matchResult, winner) {
  try {
    const status = await rooms.reportResult(matchResult.room, winner);
    if (result === matchResult && status === 'disagree') {
      byId('match-report-status').textContent = 'The two match reports disagree.';
    }
  } catch (error) {
    recordConnection('ArcadeFleet match result report failed.', error);
    if (result === matchResult) byId('match-report-status').textContent = 'Couldn’t report this match result.';
  }
}

async function gather(connection, description) {
  await connection.setLocalDescription(description);
  if (connection.iceGatheringState !== 'complete') {
    await new Promise(resolve => {
      const done = () => {
        clearTimeout(timeout);
        connection.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => {
        if (connection.iceGatheringState === 'complete') done();
      };
      const timeout = setTimeout(done, 8500);
      connection.addEventListener('icegatheringstatechange', check);
      check();
    });
  }
  const { type, sdp } = connection.localDescription;
  const candidates = [...sdp.matchAll(/^a=candidate:[^\r\n]*? typ (host|srflx|prflx|relay)\b/gm)];
  const types = [...new Set(candidates.map(candidate => candidate[1]))];
  recordConnection(`WebRTC ${type} gathered ${candidates.length} ICE candidates${types.length ? ` (${types.join(', ')})` : ''}.`);
  return { type, sdp };
}

function receive(data) {
  try {
    const message = JSON.parse(data);
    if (view === 0 && message.input) {
      const { x, y, shot, held, fixedMove, walk, target } = message.input;
      if (Number.isFinite(x) && Math.abs(x) <= 1 && Number.isFinite(y) && Math.abs(y) <= 1) {
        remote = {
          x, y, held: held === 'lob' || held === 'drive' ? held : null,
          fixedMove: fixedMove === true, walk: walk === true,
          target: Number.isFinite(target?.x) && Number.isFinite(target?.y) ? target : null
        };
        if (shot === 'lob' || shot === 'drive') remoteShot = shot;
      }
    }
    if (view === 1 && message.match?.players?.length === 2 &&
      message.match.points?.length === 2 && message.match.games?.length === 2) match = message.match;
    if (view === 1) consumeEvent();
  } catch { /* Ignore malformed data from the other browser. */ }
}

function attach(connection, dataChannel, room) {
  if (peer !== connection) { dataChannel.close(); return; }
  channel = dataChannel;
  const opened = () => {
    if (peer !== connection || matchRoom === room) return;
    clearTimeout(peerTimer);
    recordConnection('WebRTC data channel opened. Match started.');
    matchRoom = room;
    rooms.matchStarted(room.round);
    enter('');
  };
  dataChannel.onopen = opened;
  dataChannel.onmessage = event => { if (peer === connection) receive(event.data); };
  dataChannel.onclose = () => {
    if (peer !== connection) return;
    recordConnection('WebRTC data channel closed.');
    if (result?.online) { closePeer(); return; }
    finishMeasuredMatch('disconnected');
    closePeer();
    showSession('Waiting for your friend to reconnect…');
    courtMode.textContent = 'Reconnecting…';
    inviteButton.hidden = false;
    inviteButton.textContent = 'Retry connection';
    rooms.connectionLost();
  };
  if (dataChannel.readyState === 'open') opened();
}

const directConnectionFailed = 'The browsers couldn’t connect. Try a new invite or another network.';

function waitForPeer(connection) {
  if (peer !== connection || channel?.readyState === 'open') return;
  peerTimer = setTimeout(() => {
    if (peer !== connection) return;
    recordConnection('WebRTC timed out after exchanging the offer and answer.');
    rooms.connectionFailed(directConnectionFailed);
  }, 30_000);
}

function createPeer(index) {
  closePeer();
  mode = 'connecting';
  const iceServers = window.Arcadefleet.iceServers();
  view = index;
  const connection = new RTCPeerConnection({ iceServers });
  peer = connection;
  connection.oniceconnectionstatechange = () => {
    if (peer === connection) recordConnection(`ICE: ${connection.iceConnectionState}.`);
  };
  connection.onconnectionstatechange = () => {
    if (peer !== connection) return;
    recordConnection(`WebRTC: ${connection.connectionState}.`);
    if (connection.connectionState === 'failed') {
      if (result?.online) { closePeer(); return; }
      rooms.connectionFailed(directConnectionFailed);
    }
  };
  return connection;
}

function playPractice(drill = false) {
  closePanels();
  showCourt();
  requestCourtFullscreen();
  rooms.leave();
  lobby('', 'restarted');
  if (drill && soundEnabled.checked) audio.unlock();
  enter(drill ? 'Read the bounce, hold Drive, then release near contact.' : '', true, drill);
}

practiceButton.onclick = () => playPractice();
byId('drill').onclick = () => playPractice(true);
async function afterMatch(rematch) {
  const finished = result;
  if (!finished || game.inert) return;
  requestCourtFullscreen();
  if (!finished.drill && !finished.sponsorShown && typeof window.brij?.ad === 'function') {
    finished.sponsorShown = true;
    // The sponsor card lives outside the court and must be able to receive input.
    resultsDialog.close();
    game.inert = true;
    try { await window.brij.ad(); }
    catch (error) { recordConnection('ArcadeFleet sponsor break unavailable.', error); }
    finally { game.inert = false; }
  }
  if (result !== finished) return;
  if (!rematch) {
    playPractice(finished.drill);
    return;
  }
  openPanel(resultsDialog);
  const next = byId('results-next');
  next.disabled = true;
  next.textContent = 'Waiting for friend…';
  try { await rooms.rematch(finished.room.round); }
  catch (error) {
    if (result !== finished) return;
    next.disabled = false;
    next.textContent = 'Rematch';
    showTipNotice(finished, 'Couldn’t request a rematch. Try again or return to the court.');
    recordConnection('ArcadeFleet rematch request failed.', error);
  }
}
byId('results-next').onclick = () => afterMatch(result?.online);
byId('results-exit').onclick = () => afterMatch(false);
byId('export-log').onclick = async () => {
  const report = log.report();
  try {
    await navigator.clipboard.writeText(report);
    byId('log-status').textContent = 'Log copied. Paste it into your feedback.';
  } catch {
    const output = byId('playtest-report');
    output.hidden = false;
    output.value = report;
    output.select();
    byId('log-status').textContent = 'Select and copy the log below.';
  }
};
refreshLog();

function send(message) {
  if (channel?.readyState !== 'open' || channel.bufferedAmount >= 16000) return false;
  channel.send(JSON.stringify(message));
  return true;
}

function localInput() {
  const pointer = drag ?? shotAim;
  return {
    x: pointer?.x ?? Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft')),
    y: pointer?.y ?? Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp')),
    fixedMove: !!drag,
    shot: localShot,
    held: keys.has('KeyZ') ? 'drive' : keys.has('KeyX') ? 'lob' : null
  };
}

function resumeMovement() {
  if (!drag?.aimOnly) return;
  Object.assign(drag, {
    startX: drag.lastX, startY: drag.lastY, x: 0, y: 0,
    axis: null, corrected: false, aimOnly: false
  });
  paintStick(0,0);
}

function consumeEvent() {
  const entry = match.lastEvent;
  if (!entry || entry.id <= seenEvent) return;
  seenEvent = entry.id;
  if (soundEnabled.checked) audio.play(entry);
  if (entry.type === 'serve_miss' && entry.player === view && measuredMatch) {
    sharedLog.record('serve_miss', { match: measuredMatch.number, mode: measuredMatch.mode,
      input: inputMethod, reason: 'held_past_toss' });
  }
  if (entry.type !== 'point' && entry.type !== 'drill') return;
  if (measuredMatch) {
    const now = performance.now();
    const drill = entry.type === 'drill';
    const shot = drill ? entry.shot : match.lastShots?.[view];
    const miss = drill ? entry.miss : match.lastMisses?.[view];
    sharedLog.record(drill ? 'drill_attempt' : 'point', {
      match: measuredMatch.number, mode: measuredMatch.mode, input: inputMethod,
      won: drill ? entry.success === true : entry.winner === view,
      durationMs: Math.round(now - measuredMatch.lastPoint),
      ...pointMetrics(entry, shot, miss, lateralCorrections)
    });
    measuredMatch.points++;
    measuredMatch.lastPoint = now;
    if (match.winner !== null || entry.drillComplete) finishMeasuredMatch('completed');
  }
  if (byId('log-enabled').checked) {
    const { id, type, ...result } = entry;
    const details = type === 'point'
      ? { ...result, won: entry.winner === view, shot: match.lastShots?.[view] ?? null,
          miss: match.lastMisses?.[view] ?? null }
      : result;
    const saved = log.add({ mode: type === 'drill' ? 'return-drill' : peer ? 'online' : 'cpu',
      ...details, lateralCorrections });
    refreshLog();
    byId('log-status').textContent = saved ? log.count + ' entries saved on this device.' :
      'Log available in this tab only. Copy it before closing.';
  }
  lateralCorrections = 0;
  showResult(entry);
}

function simulate() {
  const input = localInput();
  localShot = null;
  tick++;
  if (view === 1) {
    const changed = !sentInput || input.x !== sentInput.x || input.y !== sentInput.y ||
      input.held !== sentInput.held || input.fixedMove !== sentInput.fixedMove;
    if ((input.shot || changed || tick % 2 === 0) && send({ input })) sentInput = input;
  } else {
    const opponent = peer ? { ...remote, shot: remoteShot } :
      match.drill ? neutral() : { ...cpuInput(match), cpu: true };
    remoteShot = null;
    const inProgress = match.winner === null;
    step(match, [input, opponent]);
    if (peer && (tick % 2 === 0 || (inProgress && match.winner !== null))) send({ match });
    consumeEvent();
  }
}

function pointLabel(points, against) {
  if (points >= 3 && against >= 3) return points === against ? '40' : points > against ? 'AD' : '40';
  return [0, 15, 30, 40][points];
}
function frame(now) {
  requestAnimationFrame(frame);
  if (playApp.hidden) return;
  if (!nextFrame || now - nextFrame > 100) nextFrame = now;
  const playing = mode === 'playing';
  const paused = !peer && (result || menuDialog.open || storeDialog.open || inviteOpening || game.inert);
  while (nextFrame <= now) {
    if (playing && !paused) simulate();
    nextFrame += 1000 / 60;
  }
  const active = playing && !result;
  const p = match.players[view];
  const serving = match.server === view && (match.toss || p.swing && match.lastShots?.[view]?.serve);
  const maxPower = serving ? 1 : maxRallyPower;
  render(match, view, active, active ? shotPreview(match, view, localInput()) : null, maxPower, ownPlayer, opponentPlayer);
  if (match.drill && byId('drill-progress').textContent !== match.call) {
    byId('drill-progress').textContent = match.call;
  }
  const power = Math.round((p.power || 0) * 100);
  const meter = byId('power-meter');
  if (meter.max !== maxPower * 100) meter.max = maxPower * 100;
  if (meter.value !== power) meter.value = power;
  byId('p1').textContent = pointLabel(...match.points);
  byId('p2').textContent = pointLabel(match.points[1], match.points[0]);
  byId('games').textContent = 'GAMES ' + match.games.join('–');
}
const rooms = setupRooms({
  record: recordConnection,
  onPlayer(player) {
    const account = player?.username && !player.guest ? 'arcade:' + player.username.toLowerCase() : undefined;
    signedIn = Boolean(account);
    menuSignIn.hidden = signedIn || rooms.hasRoom || typeof window.Arcadefleet?.signIn !== 'function';
    preferences.connect(window.Arcadefleet, account);
  },
  onTip(opponent, data) {
    if (!result?.won || result.room?.round !== data.round || result.room.opponent !== opponent ||
        !tipAmounts.includes(data.amount) || result.tipReceived) return;
    result.tipReceived = true;
    showTipNotice(result, `${opponent} tipped you $${data.amount} 🎉`);
  },
  selectedPlayer: () => ownPlayer.id,
  async createOffer(room) {
    showSession('Your friend joined.');
    const connection = createPeer(0);
    attach(connection, connection.createDataChannel('tennis'), room);
    const offer = await gather(connection, await connection.createOffer());
    if (peer !== connection) throw new Error('Match cancelled.');
    return offer;
  },
  onWaiting() {
    closePeer();
    showSession('Waiting for your friend to connect…');
    inviteButton.hidden = true;
    courtMode.textContent = 'Waiting for friend';
  },
  async takeOffer(offer, opponent, room, sendAnswer) {
    showSession('');
    opponentName = opponent.name;
    opponentPlayer = roster.find(player => player.id === opponent.player) ?? roster[1];
    const connection = createPeer(1);
    connection.ondatachannel = event => attach(connection, event.channel, room);
    await connection.setRemoteDescription(offer);
    const answer = await gather(connection, await connection.createAnswer());
    if (peer !== connection) throw new Error('Match cancelled.');
    await sendAnswer(answer);
    waitForPeer(connection);
  },
  async applyAnswer(answer, opponent) {
    const connection = peer;
    if (!connection || view !== 0) throw new Error('Match cancelled.');
    opponentName = opponent.name;
    opponentPlayer = roster.find(player => player.id === opponent.player) ?? roster[1];
    await connection.setRemoteDescription(answer);
    waitForPeer(connection);
  },
  onFailure(message, canRetry) {
    closePeer();
    showSession(message);
    inviteButton.hidden = !canRetry;
    inviteButton.textContent = 'Retry connection';
    courtMode.textContent = 'Connection interrupted';
  }
});

const storeReturnKey = 'baseline-store-return-v1';

function clearStoreReturn() {
  try { sessionStorage.removeItem(storeReturnKey); }
  catch { /* Checkout still works with a new court when storage is disabled. */ }
}

function saveStoreReturn(item, openStore = true) {
  try { sessionStorage.setItem(storeReturnKey, JSON.stringify({ item, openStore, match: result ? null : match })); }
  catch { /* The ArcadeFleet receipt is still recoverable with the same account. */ }
}

let storeReturn;
try { storeReturn = JSON.parse(sessionStorage.getItem(storeReturnKey)); }
catch { /* Start on a fresh court if the stored match could not be read. */ }
clearStoreReturn();

function openGame(savedMatch, waitingRoom) {
  showCourt();
  const checkout = readTipReturn();
  const returningFromTip = checkout && (!rooms.hasRoom || rooms.id === checkout.room.id);
  if (returningFromTip) rooms.leave();
  lobby();
  if (rooms.hasRoom) {
    rooms.start();
  } else if (waitingRoom) {
    rooms.join(waitingRoom);
  } else {
    enter('', false, Boolean(savedMatch?.drill));
    if (savedMatch) {
      match = savedMatch;
      seenEvent = match.lastEvent?.id ?? 0;
    }
    if (returningFromTip) void resumeTip(checkout);
  }
}

entryPlay.onclick = () => {
  openGame();
  requestCourtFullscreen();
  if (!rooms.hasRoom) focusCourt();
};
entryInvite.onclick = () => {
  if (rooms.hasRoom) openGame();
  else void openStandardInvite();
  requestCourtFullscreen();
};

let inviteReturn;
const lastRoom = window.Arcadefleet?.currentRoom?.() ?? null;
try {
  inviteReturn = JSON.parse(sessionStorage.getItem(inviteReturnKey));
  if (!inviteReturn && sessionStorage.getItem('baseline-invite-after-signin')) {
    inviteReturn = { previousRoom: lastRoom, match: storeReturn?.match };
  }
} catch { /* Start on the entry screen if the previous invite could not be read. */ }
clearInviteReturn();
const waitingRoom = inviteReturn && lastRoom !== inviteReturn.previousRoom ? lastRoom : null;

const savedMatch = storeReturn?.match ?? inviteReturn?.match;
if (rooms.hasRoom || waitingRoom || storeReturn || readTipReturn() || savedMatch) openGame(savedMatch, waitingRoom);
if (inviteReturn && !rooms.hasRoom && !waitingRoom) void openStandardInvite();
setupStore({
  preferences,
  openPanel,
  drawPreview: drawPlayerPreview,
  canCheckout: () => mode === 'playing' && !peer && !rooms.hasRoom && !inviteOpening,
  openOnReturn: Boolean(storeReturn && storeReturn.openStore !== false && !playApp.hidden && !rooms.hasRoom),
  returnItem: storeReturn?.item,
  saveReturn: saveStoreReturn,
  clearReturn: clearStoreReturn,
  setPlayer(player) { ownPlayer = player; }
});
void rooms.refreshPlayer().catch(error => recordConnection('ArcadeFleet sign-in check failed.', error));
requestAnimationFrame(frame);
