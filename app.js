import { setupEspresso } from './espresso.js?v=arcadefleet-tips';
import { cpuInput, shotPreview, maxRallyPower, newMatch, step } from './tennis.js?v=release-lob';
import { drawPlayerPreview, makeRenderer } from './render.js?v=store-roster';
import { roster, setupStore } from './store.js?v=arcadefleet-store';
import { setupPreferences } from './preferences.js?v=match-tips';
import { gameLogs, pointMetrics } from './game-logs.js?v=arcadefleet';
import { arcadeTipRecipient, forgetTip, readTipReturn, rememberTip, returnedTipStatus } from './arcade-tips.js';

import { connectionLog, courtSound, playLog } from './feedback.js?v=rooms-diagnostics';

const byId = id => document.getElementById(id);
const fullscreenRoot = document.documentElement;
const court = byId('court');
const game = byId('game');
const courtMode = byId('court-mode');
const inviteDialog = byId('invite-dialog');
const menuDialog = byId('menu-dialog');
const storeDialog = byId('store');
const resultsDialog = byId('match-results');
const tipButton = byId('results-tip');
const inviteButton = byId('open-invite');
const practiceButton = byId('practice');
const fullscreen = byId('fullscreen');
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
let peerAttempt = 0;
let peerTimer;
let opponentName = 'Friend';
let opponentId;
let opponentUsername;
let ownPlayer = roster[0];
let opponentPlayer = roster[1];
let channel;
let remote = neutral();
let localShot = null;
let drag = null;
const stickDeadZone = 11;
let remoteShot = null;
let sentInput;
let tick = 0;
let nextFrame = 0;
let inputMethod = 'unknown';
let measuredMatch;
let matchNumber = 0;
let result;
let tipInbox;
for (const amount of tipAmounts) tipSetting.add(new Option(`$${amount}`, amount));
preferences.onChange('tip', value => {
  tipSetting.value = value ?? defaultTip;
});
tipSetting.onchange = () => preferences.set('tip', tipSetting.value);
const sharedLog = gameLogs(() => finishMeasuredMatch('closed'));
const playLocked = () => sharedLog.required && !sharedLog.enabled;
const shareGameplay = byId('share-gameplay');
const entryPlay = byId('entry-play');
byId('share-gameplay-settings').hidden = !sharedLog.available;
shareGameplay.checked = sharedLog.enabled;
shareGameplay.addEventListener('change', () => {
  sharedLog.setEnabled(shareGameplay.checked);
  if (sharedLog.enabled) return;
  measuredMatch = undefined;
  for (const dialog of game.querySelectorAll('dialog[open]')) dialog.close();
  if (document.fullscreenElement === fullscreenRoot) void document.exitFullscreen().catch(() => {});
  game.classList.remove('expanded');
  updateFullscreen();
  lobby();
  showEntry();
  window.scrollTo(0, 0);
  entryPlay.focus({ preventScroll: true });
});

function showEntry() {
  document.documentElement.dataset.playLocked = '';
  entryPlay.disabled = !sharedLog.available;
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
    !bindings.has(key) || mode !== 'playing' || result || espressoLobby.inviting) return;
  event.preventDefault();
  useControls('keyboard');
  press(key);
});
function release(key) {
  keys.delete(key);
  if (shotKeys[key] && !aiming()) resumeMovement();
}
window.addEventListener('keyup', event => release(movementKeys[event.code] || event.code));
function updateFullscreen() {
  const expanded = document.fullscreenElement === fullscreenRoot || game.classList.contains('expanded');
  fullscreen.textContent = expanded ? 'Exit fullscreen' : 'Fullscreen';
  fullscreen.setAttribute('aria-pressed', String(expanded));
}
fullscreen.onclick = async () => {
  if (document.fullscreenElement === fullscreenRoot) await document.exitFullscreen();
  else if (game.classList.contains('expanded')) game.classList.remove('expanded');
  else {
    try { await fullscreenRoot.requestFullscreen(); }
    catch { game.classList.add('expanded'); }
  }
  updateFullscreen();
  court.focus({ preventScroll: true });
};
document.addEventListener('fullscreenchange', updateFullscreen);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.target.closest?.('dialog') && game.classList.contains('expanded')) {
    game.classList.remove('expanded');
    updateFullscreen();
  }
});
court.addEventListener('pointerdown', () => court.focus({ preventScroll: true }));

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
  resetDrag();
}

function openPanel(dialog, modal = true) {
  if (dialog.open) return;
  clearControls();
  for (const other of game.querySelectorAll('dialog[open]')) other.close();
  if (modal) dialog.showModal();
  else dialog.show();
}

byId('open-menu').onclick = () => openPanel(menuDialog);
inviteButton.onclick = () => {
  if (result?.online && mode === 'playing') espressoLobby.reset();
  if (espressoLobby.isInvitePage) openPanel(inviteDialog);
  else void espressoLobby.createInvite();
};
byId('view-results').onclick = () => openPanel(resultsDialog, !result?.espressoSheet);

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
    press(button.dataset.key);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, () => release(button.dataset.key));
  }
});

function closePeer() {
  peerAttempt++;
  clearTimeout(peerTimer);
  const previous = peer;
  peer = undefined;
  matchRoom = undefined;
  channel = undefined;
  previous?.close();
}

function clearResult() {
  tipInbox?.close();
  tipInbox = undefined;
  result = undefined;
  byId('tip-status').textContent = '';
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
  opponentId = undefined;
  opponentUsername = undefined;
  opponentPlayer = roster[1];
  view = 0;
  match = newMatch();
  remoteShot = null;
  sentInput = undefined;
  remote = neutral();
  espressoLobby.reset();
  inviteButton.hidden = false;
  byId('reset').hidden = !espressoLobby.isInvitePage;
  practiceButton.textContent = 'Play vs CPU';
  byId('score').hidden = true;
  byId('drill-progress').hidden = true;
  byId('status').textContent = message || '';
}

function enter(message, focus = true, drill = false) {
  if (playLocked()) return;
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
    court.focus({ preventScroll: true });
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
  byId('reset').hidden = false;
}

function showTipNotice(matchResult, text) {
  if (result !== matchResult) return;
  byId('tip-status').textContent = text;
  if (!resultsDialog.open) byId('status').textContent = text;
}

function listenForTip(matchResult) {
  const { id, round } = matchResult.tipRoom;
  const inbox = tipInbox = espressoLobby.client().room(id);
  inbox.onMessage(({ from, data }) => {
    if (tipInbox !== inbox || result !== matchResult || from !== matchResult.opponentId) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message?.type !== 'tipped' || message.round !== round || !tipAmounts.includes(message.amount)) return;
    // A room message is a courtesy notice. Espresso confirms the transfer in the recipient's app.
    inbox.close();
    tipInbox = undefined;
    showTipNotice(matchResult, `${matchResult.opponent} tipped you $${message.amount} 🎉`);
  });
}

async function showEspressoResult(matchResult, room, score, tip) {
  try {
    const outcome = await espressoLobby.client().matchEnd({
      inviteId: room.id,
      score,
      tip
    });
    if (outcome !== 'tipped' || !tip) return;
  } catch (error) {
    recordConnection('Espresso couldn’t complete its match-end sheet.', error);
    showTipNotice(matchResult, 'Espresso couldn’t complete this action. Check the app for its status.');
    return;
  }
  showTipNotice(matchResult, tipSent(tip));
  await notifyTip(room, tip);
}

const tipSent = tip => `You tipped ${tip.name} $${tip.amount} 🤝`;
const tipFailed = status => status === 'declined' || status === 'failed';

async function notifyTip(room, tip) {
  try {
    await espressoLobby.client().room(room.id).send(JSON.stringify({
      type: 'tipped', amount: tip.amount, round: room.round
    }), { to: tip.to });
  } catch (error) {
    recordConnection('Couldn’t send the in-game tip notice.', error);
  }
}

async function showMatchTip(matchResult, room, score, tip) {
  let recipient;
  try { recipient = await arcadeTipRecipient(room.localUsername, opponentUsername); }
  catch (error) { recordConnection('ArcadeFleet tip eligibility unavailable.', error); }
  if (result !== matchResult || !resultsDialog.open) return;
  if (!recipient) {
    matchResult.espressoSheet = true;
    resultsDialog.close();
    openPanel(resultsDialog, false);
    await showEspressoResult(matchResult, room, score, tip);
    return;
  }

  let attempt = 1;
  tipButton.textContent = `Tip ${tip.name} $${tip.amount}`;
  tipButton.disabled = false;
  tipButton.hidden = false;
  tipButton.onclick = async () => {
    if (result !== matchResult || tipButton.disabled) return;
    const ref = `tennis-tip-${room.round}-${attempt}`;
    const checkout = { room, tip, account: recipient.account, ref };
    rememberTip(checkout);
    tipButton.disabled = true;
    showTipNotice(matchResult, 'Confirm in ArcadeFleet, then approve in Espresso Cash.');
    let status;
    try {
      status = await window.Arcadefleet.tip({ to: recipient.to, amount: tip.amount, note: 'Good match!', ref });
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
  const guest = matchRoom && espressoLobby.isGuest;
  const won = !drill && match.winner === view;
  const tipRoom = !drill && !guest && opponentId ? matchRoom : undefined;
  const amount = preferences.get('tip') ?? defaultTip;
  const tip = tipRoom && !won && tipAmounts.includes(amount) ? { to: opponentId, name: opponent, amount } : null;
  const espressoSheet = Boolean(guest);
  const matchResult = result = { drill, online: Boolean(peer), opponent, opponentId, tipRoom, espressoSheet };
  const score = drill ? `${match.drill.hits} / ${entry.attempt} returns` :
    `You ${match.games[view]}–${match.games[1 - view]} ${opponent}`;
  clearControls();
  game.classList.remove('in-match');
  byId('status').textContent = '';
  byId('results-title').textContent = drill ? 'Drill complete' : won ? 'You win!' : `${opponent} wins`;
  byId('final-score').textContent = score;
  byId('results-next').textContent = drill ? 'Try again' : result.online ? 'Back to court' : 'Play again';
  byId('view-results').hidden = false;
  inviteButton.hidden = result.online && espressoLobby.isInvitePage;
  if (won && tipRoom) listenForTip(matchResult);
  if (espressoSheet) {
    // Espresso adds its sheet to the page. A native modal would block it.
    openPanel(resultsDialog, false);
    void showEspressoResult(matchResult, matchRoom, score, null);
  } else if (tip) {
    openPanel(resultsDialog);
    void showMatchTip(matchResult, tipRoom, score, tip);
  } else if (!game.querySelector('dialog[open]')) openPanel(resultsDialog);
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
  dataChannel.onopen = () => {
    if (peer !== connection) return;
    clearTimeout(peerTimer);
    recordConnection('WebRTC data channel opened. Match started.');
    matchRoom = room;
    espressoLobby.matchStarted();
    inviteDialog.close();
    enter('');
  };
  dataChannel.onmessage = event => { if (peer === connection) receive(event.data); };
  dataChannel.onclose = () => {
    if (peer !== connection) return;
    recordConnection('WebRTC data channel closed.');
    if (result?.online) { closePeer(); return; }
    lobby('The other player disconnected. Start a new match to reconnect.', 'disconnected');
  };
}

const directConnectionFailed = 'The browsers couldn’t connect. Try a new invite or another network.';

function waitForPeer(connection) {
  if (peer !== connection || channel?.readyState === 'open') return;
  peerTimer = setTimeout(() => {
    if (peer !== connection) return;
    recordConnection('WebRTC timed out after exchanging the offer and answer.');
    lobby(directConnectionFailed);
  }, 30_000);
}

async function createPeer(index) {
  closePeer();
  const attempt = peerAttempt;
  mode = 'connecting';
  const iceServers = await espressoLobby.client().iceServers();
  if (attempt !== peerAttempt) throw new Error('Match cancelled.');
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
      lobby(directConnectionFailed, 'disconnected');
    }
  };
  return connection;
}

function playPractice(drill = false) {
  menuDialog.close();
  inviteDialog.close();
  espressoLobby.leaveInvite();
  lobby('', 'restarted');
  if (drill && soundEnabled.checked) audio.unlock();
  enter(drill ? 'Read the bounce, hold Drive, then release near contact.' : '', true, drill);
}

practiceButton.onclick = () => playPractice();
byId('drill').onclick = () => playPractice(true);
byId('results-next').onclick = async () => {
  const finished = result;
  if (!finished || game.inert) return;
  if (!finished.drill && typeof window.brij?.ad === 'function') {
    // The sponsor card lives outside the court and must be able to receive input.
    resultsDialog.close();
    game.inert = true;
    try { await window.brij.ad(); }
    catch (error) { recordConnection('ArcadeFleet sponsor break unavailable.', error); }
    finally { game.inert = false; }
  }
  if (result === finished) playPractice(finished.drill);
};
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
byId('reset').onclick = () => playPractice();

function send(message) {
  if (channel?.readyState !== 'open' || channel.bufferedAmount >= 16000) return false;
  channel.send(JSON.stringify(message));
  return true;
}

function localInput() {
  return {
    x: drag?.x ?? Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft')),
    y: drag?.y ?? Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp')),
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
  if (!nextFrame || now - nextFrame > 100) nextFrame = now;
  const playing = mode === 'playing';
  const paused = !peer && (result || menuDialog.open || inviteDialog.open || storeDialog.open || espressoLobby.inviting);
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
  requestAnimationFrame(frame);
}
const espressoLobby = setupEspresso({
  record: recordConnection,
  showInvitePanel: () => openPanel(inviteDialog),
  beforeInviteSheet() {
    clearControls();
    for (const dialog of game.querySelectorAll('dialog[open]')) dialog.close();
  },
  onConnection(sdk, connection, refresh) {
    preferences.connect(sdk, connection?.walletAddress || connection?.connectionId, refresh);
  },
  selectedPlayer: () => ownPlayer.id,
  async createOffer(room) {
    showSession('Your friend joined.');
    const connection = await createPeer(0);
    attach(connection, connection.createDataChannel('tennis'), room);
    const offer = await gather(connection, await connection.createOffer());
    if (peer !== connection) throw new Error('Match cancelled.');
    return offer;
  },
  inviteReady() {
    showSession('');
    courtMode.textContent = 'Waiting for friend';
  },
  async takeOffer(offer, opponent, room, sendAnswer) {
    showSession('');
    opponentName = opponent.name;
    opponentId = opponent.euid;
    opponentUsername = opponent.username;
    opponentPlayer = opponent.appearance;
    const connection = await createPeer(1);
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
    opponentId = opponent.euid;
    opponentUsername = opponent.username;
    opponentPlayer = opponent.appearance;
    await connection.setRemoteDescription(answer);
    waitForPeer(connection);
  },
  cancelPeer() {
    if (!result && (peer || mode !== 'playing')) lobby();
  }
});

const storeReturnKey = 'baseline-store-return-v1';

function clearStoreReturn() {
  try { sessionStorage.removeItem(storeReturnKey); }
  catch { /* Checkout still works with a new court when storage is disabled. */ }
}

function saveStoreReturn(item) {
  try { sessionStorage.setItem(storeReturnKey, JSON.stringify({ item, match: result ? null : match })); }
  catch { /* The ArcadeFleet receipt is still recoverable with the same account. */ }
}

let storeReturn;
try { storeReturn = JSON.parse(sessionStorage.getItem(storeReturnKey)); }
catch { /* Start on a fresh court if the stored match could not be read. */ }
clearStoreReturn();

function openGame(savedMatch) {
  delete document.documentElement.dataset.playLocked;
  const checkout = readTipReturn();
  const inviteId = new URLSearchParams(location.search).get('espresso_invite');
  const returningFromTip = checkout?.room?.id && (!espressoLobby.isInvitePage || inviteId === checkout.room.id);
  if (returningFromTip) espressoLobby.leaveInvite();
  lobby();
  if (espressoLobby.isInvitePage) {
    openPanel(inviteDialog);
    void espressoLobby.joinAccepted();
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
  if (!playLocked()) return;
  sharedLog.setEnabled(true);
  if (!sharedLog.enabled) return;
  shareGameplay.checked = true;
  openGame();
  if (!espressoLobby.isInvitePage) court.focus({ preventScroll: true });
};

if (playLocked()) {
  lobby();
  showEntry();
} else openGame(storeReturn?.match);
setupStore({
  client: espressoLobby.client,
  signIn: espressoLobby.signIn,
  preferences,
  openPanel,
  drawPreview: drawPlayerPreview,
  canCheckout: () => !playLocked() && mode === 'playing' && !peer && !espressoLobby.isInvitePage && !espressoLobby.inviting,
  openOnReturn: Boolean(storeReturn && !playLocked() && !espressoLobby.isInvitePage),
  returnItem: storeReturn?.item,
  saveReturn: saveStoreReturn,
  clearReturn: clearStoreReturn,
  setPlayer(player) { ownPlayer = player; }
});
requestAnimationFrame(frame);
