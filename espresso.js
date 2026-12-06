import { roster } from './store.js?v=arcadefleet-store';

const byId = id => document.getElementById(id);
const fixedGameTitle = 'Tennis at Baseline Club';
const maxRoomMessageBytes = 16 * 1024;
const inviteLifetime = 3600;
const inviteSignIn = 'Sign in with Espresso Cash to create your invite link.';

function explain(error) {
  if (error?.code === 'site_not_registered' || error?.code === 'site_not_verified') {
    return 'Baseline Club needs an active site in Espresso Connect.';
  }
  if (error?.code === 'cancelled') return 'Espresso sign-in closed before it finished. Try signing in again.';
  if (error?.code === 'blocked') return 'The Espresso sign-in window was blocked. Open Baseline Club directly in Safari or Chrome and allow pop-ups.';
  if (error?.code === 'not_connected') return 'Reconnect to Espresso Cash to continue.';
  if (error?.code === 'rate_limited') return 'Too many requests to Espresso. Try again shortly.';
  if (error?.code === 'room_closed' || error?.code === 'invite_expired' || error?.code === 'room_not_found') {
    return 'This invite is no longer available. Ask your friend for a new link.';
  }
  if (error?.code === 'permission_denied') return 'Open the original Espresso invite and choose how to join.';
  return error?.message || 'Could not complete the Espresso invitation.';
}

function readSignal(data) {
  try {
    const signal = JSON.parse(data);
    if (!signal || typeof signal.attempt !== 'string' || !signal.attempt || signal.attempt.length > 64) return null;
    if (signal.type === 'ready') return signal;
    if (['offer', 'answer'].includes(signal.type) && typeof signal.round === 'string' && signal.round &&
        signal.round.length <= 64 && typeof signal.sdp === 'string' && signal.sdp) return signal;
  } catch { /* Ignore messages outside the match protocol. */ }
  return null;
}

async function sendSignal(room, signal, to) {
  const data = JSON.stringify(signal);
  if (new TextEncoder().encode(data).length > maxRoomMessageBytes) {
    throw new Error('The connection details are too large. Try again on another network.');
  }
  await room.send(data, { to });
}

async function roomPlayer(room, sender, selected) {
  const players = await room.players();
  const player = players.find(entry => entry.euid === sender);
  // The store verifies the local entitlement. In a room the selected kit is cosmetic.
  const appearance = roster.find(entry => entry.id === selected) ?? roster[1];
  if (player?.guest) return { name: 'Guest', appearance };
  const username = typeof player?.name === 'string' ? player.name.trim().slice(0, 64) : '';
  return { name: username || 'Friend', username, euid: player?.euid, appearance };
}

export function setupEspresso({ record, onConnection, showInvitePanel, beforeInviteSheet, createOffer, inviteReady, takeOffer, applyAnswer, cancelPeer, selectedPlayer }) {
  const params = new URLSearchParams(location.search);
  const incoming = params.get('espresso_invite');
  const legacyInvite = new URLSearchParams(location.hash.slice(1)).has('invite') || Boolean(incoming && params.has('room'));
  let isInvitePage = legacyInvite || incoming !== null;
  const inviteAction = byId('espresso-invite-action');
  const join = byId('espresso-join');
  const status = text => { byId('espresso-status').textContent = text; };
  const rooms = new Set();
  let sdk, pendingSignIn, activeRoom, roomTimer, readyTimer, guestInvite;
  let needsConnection = true;
  let creatingInvite = false;
  let generation = 0, connectionCheck = 0;
  if (isInvitePage) {
    record(document.documentElement.dataset.espressoTicket === 'present'
      ? 'Invite opened with an Espresso connection ticket.'
      : 'Invite opened without an Espresso connection ticket.');
  } else {
    record('Game opened.');
  }

  function client() {
    if (!window.EspressoConnect) throw new Error('Espresso Connect could not load. Try again in Safari or Chrome.');
    sdk ??= window.EspressoConnect({ siteName: 'Baseline Club' });
    if (['room', 'invitation', 'inviteSheet', 'isGuest'].some(method => typeof sdk[method] !== 'function')) {
      throw new Error('Reload Baseline Club to get the Espresso invitation update.');
    }
    return sdk;
  }
  function showConnection(connection, refresh = false) {
    needsConnection = !connection;
    if (isInvitePage) join.textContent = connection || guestInvite ? 'Retry joining' : 'Connect and join';
    onConnection(sdk, connection, refresh);
  }
  async function refreshConnection() {
    if (pendingSignIn) return;
    const check = ++connectionCheck;
    let connection;
    try { connection = await client().isConnected(); }
    catch (error) { record('Saved-session check failed.', error); }
    if (check === connectionCheck) {
      if (needsConnection !== !connection) record(connection ? 'Espresso connection found.' : 'No saved Espresso connection.');
      showConnection(connection, true);
    }
  }
  async function completeSignIn(interactive) {
    const espresso = client();
    // A sign-in window must open directly from the tap, before any async reads.
    const openSignIn = interactive && needsConnection;
    record(openSignIn ? 'Opening the Espresso sign-in window.' : 'Checking the Espresso connection.');
    const connection = openSignIn ? await espresso.connect() : await espresso.isConnected();
    record(connection ? 'Espresso connection confirmed.' : 'No saved Espresso connection.');
    showConnection(connection);
    return Boolean(connection);
  }
  function signIn(interactive = true) {
    if (!pendingSignIn) {
      connectionCheck++;
      pendingSignIn = completeSignIn(interactive).finally(() => { pendingSignIn = undefined; });
    }
    return pendingSignIn;
  }
  function showInviteAction(message) {
    inviteAction.textContent = needsConnection ? 'Sign in & create link' : 'Invite';
    inviteAction.hidden = false;
    status(message);
    showInvitePanel();
  }
  function closeOtherRooms(keep) {
    for (const room of rooms) {
      if (room === keep) continue;
      room.close();
      rooms.delete(room);
    }
  }
  function closeRoom() {
    clearTimeout(roomTimer);
    clearInterval(readyTimer);
    closeOtherRooms();
    activeRoom = undefined;
  }
  function startRoomTimer(visible) {
    roomTimer = setTimeout(() => {
      if (visible || activeRoom) failMatch(new Error('Still waiting for the other player. Open the match from Espresso Cash or create a new invite.'));
      else closeRoom();
    }, inviteLifetime * 1000);
  }
  function reset() {
    generation++;
    closeRoom();
    creatingInvite = false;
    inviteAction.hidden = true;
    inviteAction.disabled = false;
    join.hidden = !isInvitePage || legacyInvite;
    join.disabled = false;
    status(isInvitePage && legacyInvite ? 'This invite was created before Espresso Rooms. Ask your friend for a new invite.' : '');
  }
  function failMatch(error) {
    record('Match setup failed.', error);
    reset();
    cancelPeer();
    if (error?.code === 'not_connected') showConnection(null);
    if (isInvitePage) status(explain(error));
    else showInviteAction(explain(error));
  }
  async function openRoom(inviteId, choosing = false) {
    const room = client().room(inviteId);
    rooms.add(room);
    if (!choosing) activeRoom = room;
    const pending = [];
    let receive;
    let negotiation;
    const isCurrent = current => activeRoom === room && negotiation === current;
    function fail(error, current) {
      if (isCurrent(current)) failMatch(error);
    }
    room.onMessage(message => {
      if (!rooms.has(room)) return;
      if (receive) receive(message);
      else pending.push(message);
    });
    let me, host, localUsername;
    try {
      me = await room.me();
      const players = await room.players();
      [host] = players;
      localUsername = players.find(player => player.euid === me && !player.guest)?.name;
      if (!me || !host?.euid || (choosing && me !== host.euid)) {
        throw new Error('Espresso couldn’t find the players in this match.');
      }
    } catch (error) {
      room.close();
      rooms.delete(room);
      throw error;
    }
    if (!rooms.has(room)) return;
    const isHost = me === host.euid;
    const attempt = isHost ? null : crypto.randomUUID();
    record(isHost ? 'Espresso room opened as host.' : 'Espresso room opened as guest.');

    async function offerTo(current) {
      const player = await roomPlayer(room, current.from);
      if (!isCurrent(current)) return;
      status(`${player.name} joined. Connecting…`);
      record('Second player joined. Preparing a fresh WebRTC offer.');
      const offer = await createOffer({ id: inviteId, round: current.round, localUsername });
      if (!isCurrent(current)) return;
      await sendSignal(room, { ...offer, attempt: current.attempt, round: current.round, player: selectedPlayer() }, current.from);
    }
    async function acceptAnswer(signal, current) {
      const player = await roomPlayer(room, current.from, signal.player);
      if (!isCurrent(current)) return;
      record('Guest answer received.');
      await applyAnswer({ type: 'answer', sdp: signal.sdp }, player);
    }
    async function answerOffer(signal, current) {
      const player = await roomPlayer(room, host.euid, signal.player);
      if (!isCurrent(current)) return;
      record('Fresh host offer received.');
      status('Connecting to your friend…');
      await takeOffer({ type: 'offer', sdp: signal.sdp }, player, { id: inviteId, round: current.round, localUsername }, async answer => {
        if (!isCurrent(current)) return;
        await sendSignal(room, { ...answer, attempt, round: current.round, player: selectedPlayer() }, host.euid);
        if (isCurrent(current)) record('Answer sent to the host.');
      });
    }
    receive = ({ from, data }) => {
      if (typeof from !== 'string' || !from || from === me) return;
      const signal = readSignal(data);
      if (!signal) return;
      if (isHost && signal.type === 'ready' && signal.attempt !== negotiation?.attempt) {
        activeRoom = room;
        closeOtherRooms(room);
        const current = negotiation = { from, attempt: signal.attempt, round: crypto.randomUUID() };
        void offerTo(current).catch(error => fail(error, current));
      } else if (isHost && signal.type === 'answer' && negotiation?.from === from && negotiation.round === signal.round &&
                 negotiation.attempt === signal.attempt && !negotiation.answered) {
        const current = negotiation;
        current.answered = true;
        void acceptAnswer(signal, current).catch(error => fail(error, current));
      } else if (!isHost && from === host.euid && signal.type === 'offer' && signal.attempt === attempt && signal.round !== negotiation?.round) {
        const current = negotiation = { round: signal.round };
        void answerOffer(signal, current).catch(error => fail(error, current));
      }
    };
    if (isHost) {
      if (!choosing) inviteReady();
      // The newest retained ready message belongs to the most recent guest tab.
      const ready = pending.findLast(message => message.from !== me && readSignal(message.data)?.type === 'ready');
      if (ready) receive(ready);
    } else {
      status(`${host.name || 'Your friend'} was notified. Keep this tab open while they join.`);
      const sendReady = () => sendSignal(room, { type: 'ready', attempt }, host.euid);
      await sendReady();
      if (activeRoom !== room) return;
      readyTimer = setInterval(() => {
        if (activeRoom === room) void sendReady().catch(error => record('Couldn’t refresh the ready signal.', error));
      }, 120_000);
    }
  }

  async function createInvite() {
    if (isInvitePage || creatingInvite || activeRoom) return;
    const current = ++generation;
    creatingInvite = true;
    closeRoom();
    try {
      const connected = await signIn(false);
      if (current !== generation) return;
      if (!connected) {
        showInviteAction(inviteSignIn);
        return;
      }
      beforeInviteSheet();
      const outcome = await client().inviteSheet({
        room: crypto.randomUUID(), title: fixedGameTitle, url: location.origin + location.pathname,
        maxPlayers: 2, expiresIn: inviteLifetime
      });
      if (current !== generation) return;
      const ids = [...new Set(outcome.invites.map(invite => invite.id))];
      if (!ids.length) return;
      record('Espresso invite sheet closed.');
      const sent = outcome.status !== 'cancelled';
      if (sent) inviteReady();
      startRoomTimer(sent);
      // Both the open link and an invite to recent players can be accepted.
      const watched = await Promise.allSettled(ids.map(id => openRoom(id, true)));
      if (current === generation && watched.every(attempt => attempt.status === 'rejected')) {
        if (sent) throw watched[0].reason;
        closeRoom();
      }
    } catch (error) {
      if (current === generation) failMatch(error);
    } finally {
      if (current === generation) creatingInvite = false;
    }
  }

  inviteAction.onclick = async () => {
    if (!needsConnection) return createInvite();
    const current = generation;
    inviteAction.disabled = true;
    try {
      const connected = await signIn();
      if (current === generation) {
        inviteAction.textContent = connected ? 'Invite' : 'Sign in & create link';
        status(connected ? '' : inviteSignIn);
      }
    } catch (error) {
      if (current === generation) status(error?.code === 'cancelled' ? inviteSignIn : explain(error));
    } finally {
      if (current === generation) inviteAction.disabled = false;
    }
  };
  async function joinMatch(interactive) {
    if (!isInvitePage || legacyInvite || join.disabled) return;
    const current = ++generation;
    join.hidden = true;
    join.disabled = true;
    record(interactive ? 'Join button tapped.' : 'Trying to join automatically.');
    status(interactive && needsConnection && !guestInvite ? 'Approve sign-in in Espresso Cash, then return to this tab.' : 'Joining your Espresso match…');
    try {
      const espresso = client();
      const inviteId = espresso.invitation();
      if (!/^inv_[\w-]+$/.test(inviteId ?? '')) throw new Error('Open the original Espresso invite to join this match.');
      if (!interactive) {
        const guest = await espresso.isGuest(inviteId);
        if (current !== generation) return;
        guestInvite = guest ? inviteId : undefined;
        if (guest) join.textContent = 'Retry joining';
      }
      const connected = guestInvite === inviteId || await signIn(interactive);
      if (current !== generation) return;
      if (!connected) {
        join.hidden = false;
        join.disabled = false;
        status('Connect with the Espresso account that accepted this invite.');
        return;
      }
      record('Checking access to the Espresso room.');
      status('Finding your match…');
      startRoomTimer(true);
      await openRoom(inviteId);
    } catch (error) {
      if (current === generation) failMatch(error);
    }
  }
  join.onclick = () => joinMatch(true);
  if (!isInvitePage || legacyInvite) void refreshConnection();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && window.EspressoConnect) void refreshConnection();
  });
  return {
    get isInvitePage() { return isInvitePage; },
    get isGuest() { return Boolean(guestInvite); },
    get inviting() { return creatingInvite; },
    leaveInvite() {
      if (!isInvitePage) return;
      isInvitePage = false;
      guestInvite = undefined;
      history.replaceState(null, '', location.pathname);
      void refreshConnection();
    },
    createInvite, joinAccepted: () => joinMatch(false), matchStarted: closeRoom, reset, client, signIn
  };
}
