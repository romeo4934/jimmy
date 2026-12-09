const roomPattern = /^r[0-9a-f]{16}$/;
const uuidPattern = /^[0-9a-f-]{36}$/;
const pollDelay = 1500;
const chunkSize = 2800;
const maxParts = 16;
const reconnectTimeout = 75_000;
const validMatchNumber = number => Number.isSafeInteger(number) && number > 0;

function readSession(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function writeSession(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch { /* The room can still be joined from its URL. */ }
}

export function setupRooms({
  record, showInvitePanel, onPlayer, onWaiting, onFailure, onTip,
  saveSignInReturn, selectedPlayer, createOffer, takeOffer, applyAnswer
}) {
  const arcade = window.Arcadefleet;
  const byId = id => document.getElementById(id);
  const action = byId('room-action');
  const status = byId('room-status');
  const sharing = byId('invite-sharing');
  const inviteLink = byId('invite-link');
  const shareStatus = byId('invite-share-status');
  const returnKey = 'baseline-invite-after-signin';
  const dismissedKey = 'baseline-dismissed-room';
  const params = new URLSearchParams(location.search);
  let legacy = params.has('espresso_invite') || new URLSearchParams(location.hash.slice(1)).has('invite');
  const currentId = arcade?.currentRoom?.();
  let roomId = roomPattern.test(currentId ?? '') && (params.has('af_room') || readSession(dismissedKey) !== currentId)
    ? currentId : '';
  let session;
  let opening = false;
  let operation = 0;

  async function refreshPlayer() {
    const player = await arcade?.player();
    onPlayer(player);
    return player;
  }

  function showAction(message, label, handler) {
    status.textContent = message;
    action.hidden = !handler;
    action.textContent = label;
    action.onclick = handler;
    showInvitePanel();
  }

  function showLink(link) {
    inviteLink.value = link;
    sharing.hidden = !link;
    shareStatus.textContent = '';
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteLink.value);
      shareStatus.textContent = 'Copied ✓';
    } catch {
      inviteLink.select();
      shareStatus.textContent = 'Select and copy the invite link.';
    }
  }

  byId('invite-copy').onclick = copyLink;
  const share = byId('invite-share');
  share.hidden = !navigator.share || !matchMedia('(any-pointer: coarse)').matches;
  share.onclick = async () => {
    try { await navigator.share({ title: 'Tennis at Baseline Club', url: inviteLink.value }); }
    catch (error) { if (error?.name !== 'AbortError') await copyLink(); }
  };

  function stop() {
    operation++;
    opening = false;
    clearTimeout(session?.timer);
    session = undefined;
  }

  function leave() {
    stop();
    if (roomId) writeSession(dismissedKey, roomId);
    roomId = '';
    const url = new URL(location.href);
    if (url.searchParams.has('af_room') || url.searchParams.has('espresso_invite') || legacy) {
      url.searchParams.delete('af_room');
      url.searchParams.delete('espresso_invite');
      if (legacy && new URLSearchParams(url.hash.slice(1)).has('invite')) url.hash = '';
      history.replaceState(null, '', url);
    }
    legacy = false;
    showLink('');
  }

  function fail(s, message, error) {
    if (!s || s !== session) return;
    if (error) record(message, error);
    stop();
    onFailure(message);
    showAction(message, 'Retry connection', () => start());
  }

  async function send(s, data) {
    if (s !== session) return;
    await s.room.send(data);
  }

  async function sendDescription(s, description, round, attempt) {
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(description.sdp)));
    const chunks = encoded.match(new RegExp('.{1,' + chunkSize + '}', 'g'));
    if (!chunks || chunks.length > maxParts) throw new Error('The WebRTC connection details are too large.');
    const player = selectedPlayer();
    for (const [part, sdp] of chunks.entries()) {
      await send(s, { type: description.type, round, attempt, part, total: chunks.length, sdp, player, matchNo: s.matchNo });
    }
  }

  function receiveDescription(s, data) {
    if (!Number.isInteger(data.total) || data.total < 1 || data.total > maxParts ||
        !Number.isInteger(data.part) || data.part < 0 || data.part >= data.total ||
        typeof data.sdp !== 'string' || data.sdp.length > chunkSize) return;
    let message = s.descriptions.get(data.round);
    if (!message) {
      message = { parts: new Map(), total: data.total };
      s.descriptions.set(data.round, message);
    }
    if (message.total !== data.total) return;
    message.parts.set(data.part, data.sdp);
    if (message.parts.size !== message.total) return;
    s.descriptions.delete(data.round);
    const encoded = Array.from({ length: message.total }, (_, i) => message.parts.get(i)).join('');
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    return { type: data.type, sdp: new TextDecoder().decode(bytes) };
  }

  async function ready(s) {
    s.attempt = crypto.randomUUID();
    await send(s, { type: 'ready', attempt: s.attempt });
  }

  function matchInfo(s) {
    return { id: s.id, round: s.round, localUsername: s.me, opponent: s.opponent, matchNo: s.matchNo };
  }

  async function processMoves(s, moves) {
    const theirs = moves.filter(move => move.from === s.opponent && move.data);
    const latestReady = s.isHost && theirs.findLast(({ data }) =>
      data.type === 'ready' && uuidPattern.test(data.attempt));
    if (latestReady && latestReady.data.attempt !== s.attempt) {
      // On reload, polling replays our earlier offers. Each fresh court gets a new number.
      for (const { from, data } of moves) {
        if (from === s.me && data?.type === 'offer' && validMatchNumber(data.matchNo)) {
          s.matchNo = Math.max(s.matchNo, data.matchNo);
        }
      }
      s.matchNo++;
      s.attempt = latestReady.data.attempt;
      s.round = crypto.randomUUID();
      s.descriptions.clear();
      s.answered = false;
      s.connected = false;
      s.deadline = Date.now() + reconnectTimeout;
      status.textContent = `${s.opponent} joined. Connecting…`;
      record('ArcadeFleet room: sending a fresh WebRTC offer.');
      const offer = await createOffer(matchInfo(s));
      await sendDescription(s, offer, s.round, s.attempt);
    }
    if (!s.isHost && !s.attempt) await ready(s);

    for (const { data } of theirs) {
      if (s !== session) return;
      if (data.type === 'tipped' && data.round === s.round) onTip(s.opponent, data);
      if (data.type === 'rematch' && data.round === s.round) s.remoteRematch = true;
      if (data.attempt !== s.attempt || !uuidPattern.test(data.round)) continue;
      const isAnswer = s.isHost && !s.answered && data.type === 'answer' && data.round === s.round;
      const isOffer = !s.isHost && data.type === 'offer' && data.round !== s.round;
      if (!isAnswer && !isOffer) continue;
      const description = receiveDescription(s, data);
      if (!description) continue;
      if (isAnswer) {
        s.answered = true;
        await applyAnswer(description, { name: s.opponent, player: data.player });
      } else {
        s.round = data.round;
        s.matchNo = validMatchNumber(data.matchNo) ? data.matchNo : undefined;
        s.connected = false;
        s.deadline = Date.now() + reconnectTimeout;
        status.textContent = `Connecting with ${s.opponent}…`;
        await takeOffer(description, { name: s.opponent, player: data.player }, matchInfo(s),
          answer => sendDescription(s, answer, s.round, s.attempt));
      }
    }
    if (!s.isHost && s.localRematch && s.remoteRematch && !s.rematchStarted) {
      s.rematchStarted = true;
      await ready(s);
    }
  }

  async function poll(s) {
    try {
      const snapshot = await s.room.poll();
      if (s !== session) return;
      if (snapshot?.players?.includes(snapshot.me)) {
        s.missedPolls = 0;
        s.me = snapshot.me;
        s.isHost = snapshot.players[0] === s.me;
        s.opponent = snapshot.players.find(player => player !== s.me);
        if (s.opponent) await processMoves(s, snapshot.moves || []);
      } else if (!s.connected && ++s.missedPolls >= 3) {
        fail(s, 'Couldn’t open this room. Try again or reopen the original invite.');
      }
      if (!s.connected && Date.now() > s.deadline) {
        fail(s, 'Couldn’t connect. Check that your friend has the invite, then retry.');
      }
    } catch (error) {
      fail(s, 'The match connection dropped. Try reconnecting or return to the court.', error);
    } finally {
      if (s === session) s.timer = setTimeout(() => void poll(s), pollDelay);
    }
  }

  function start(link) {
    if (legacy) {
      showAction('Ask your friend for a fresh invite to join this version.', '', null);
      return;
    }
    if (!roomId || !arcade) return;
    stop();
    const room = arcade.room(roomId);
    const s = session = { id: roomId, room, matchNo: 0, descriptions: new Map(), missedPolls: 0, deadline: Date.now() + reconnectTimeout };
    showLink(link || readSession('baseline-invite-link:' + roomId) || '');
    showAction('Waiting for your friend to join…', '', null);
    onWaiting();
    void poll(s);
  }

  async function openInvite() {
    if (session) {
      showInvitePanel();
      return;
    }
    if (roomId || legacy) {
      start();
      return;
    }
    if (opening) return;
    const run = ++operation;
    opening = true;
    showLink('');
    showAction('Checking your ArcadeFleet sign-in…', '', null);
    try {
      if (!arcade?.createRoom) throw new Error('ArcadeFleet Rooms could not load.');
      const player = await refreshPlayer();
      if (run !== operation) return;
      if (!player || player.guest) {
        showAction('Sign in with Espresso Cash to invite a friend.', 'Sign in to ArcadeFleet', () => {
          saveSignInReturn();
          writeSession(returnKey, 'yes');
          arcade.signIn();
        });
        return;
      }
      const { room, link } = await arcade.createRoom({ maxPlayers: 2, title: 'Tennis at Baseline Club' });
      if (run !== operation) return;
      if (!roomPattern.test(room) || typeof link !== 'string' || !link.startsWith('https://')) {
        throw new Error('ArcadeFleet did not return an invite link.');
      }
      roomId = room;
      const url = new URL(location.href);
      url.searchParams.set('af_room', roomId);
      history.replaceState(null, '', url);
      writeSession('baseline-invite-link:' + roomId, link);
      start(link);
    } catch (error) {
      if (run !== operation) return;
      record('Couldn’t create the ArcadeFleet invite.', error);
      showAction('Couldn’t create the invite. Try again.', 'Try again', openInvite);
    } finally {
      if (run === operation) opening = false;
    }
  }

  return {
    get hasRoom() { return Boolean(roomId || legacy); },
    get id() { return roomId; },
    get inviting() { return opening; },
    refreshPlayer, openInvite, start, stop, leave,
    resumeInvite() {
      if (!readSession(returnKey)) return;
      writeSession(returnKey, null);
      void openInvite();
    },
    matchStarted(round) {
      if (session?.round !== round) return;
      Object.assign(session, { connected: true, localRematch: false, remoteRematch: false, rematchStarted: false });
    },
    connectionLost() {
      if (!session) return;
      session.connected = false;
      session.deadline = Date.now() + reconnectTimeout;
      showAction('Connection lost. Waiting for your friend to reconnect…', 'Retry now', () => start());
      if (!session.isHost) void ready(session).catch(error =>
        record('Couldn’t send the ArcadeFleet reconnect signal.', error));
    },
    connectionFailed(message) { fail(session, message); },
    async reportResult(room, winner) {
      if (!validMatchNumber(room.matchNo)) return;
      const { id, matchNo } = room;
      return arcade.room(id).result({ match: matchNo, winner });
    },
    async rematch(round) {
      const s = session;
      if (!s || s.round !== round) throw new Error('This room is no longer active.');
      await send(s, { type: 'rematch', round });
      if (s === session) s.localRematch = true;
    }
  };
}
