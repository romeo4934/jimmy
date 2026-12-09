const roomPattern = /^r[0-9a-f]{16}$/;
const uuidPattern = /^[0-9a-f-]{36}$/;
const pollDelay = 1500;
const chunkSize = 2800;
const maxParts = 16;
const reconnectTimeout = 75_000;
const validMatchNumber = number => Number.isSafeInteger(number) && number > 0;

export function setupRooms({
  record, onPlayer, onWaiting, onFailure, onTip,
  selectedPlayer, createOffer, takeOffer, applyAnswer
}) {
  const arcade = window.Arcadefleet;
  const params = new URLSearchParams(location.search);
  let legacy = params.has('espresso_invite') || new URLSearchParams(location.hash.slice(1)).has('invite');
  const currentId = arcade?.currentRoom?.();
  let roomId = roomPattern.test(currentId ?? '') && currentId === params.get('af_room') ? currentId : '';
  let session;

  async function refreshPlayer() {
    const player = await arcade?.player();
    onPlayer(player);
    return player;
  }

  function stop() {
    clearTimeout(session?.timer);
    session = undefined;
  }

  function leave() {
    stop();
    roomId = '';
    const url = new URL(location.href);
    url.searchParams.delete('af_room');
    url.searchParams.delete('espresso_invite');
    if (legacy && new URLSearchParams(url.hash.slice(1)).has('invite')) url.hash = '';
    if (url.href !== location.href) history.replaceState(null, '', url);
    legacy = false;
  }

  function fail(s, message, error) {
    if (!s || s !== session) return;
    if (error) record(message, error);
    stop();
    onFailure(message, true);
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

  function start() {
    if (legacy) {
      onFailure('Ask your friend for a fresh invite to join this version.', false);
      return;
    }
    if (!roomId || !arcade) return;
    stop();
    const room = arcade.room(roomId);
    const s = session = { id: roomId, room, matchNo: 0, descriptions: new Map(), missedPolls: 0, deadline: Date.now() + reconnectTimeout };
    onWaiting();
    void poll(s);
  }

  function join(id) {
    if (!roomPattern.test(id ?? '')) {
      onFailure('Couldn’t open this room. Ask your friend for a fresh invite.', false);
      return;
    }
    legacy = false;
    roomId = id;
    const url = new URL(location.href);
    url.searchParams.set('af_room', id);
    history.replaceState(null, '', url);
    start();
  }

  return {
    get hasRoom() { return Boolean(roomId || legacy); },
    get id() { return roomId; },
    refreshPlayer, join, start, stop, leave,
    matchStarted(round) {
      if (session?.round !== round) return;
      Object.assign(session, { connected: true, localRematch: false, remoteRematch: false, rematchStarted: false });
    },
    connectionLost() {
      if (!session) return;
      session.connected = false;
      session.deadline = Date.now() + reconnectTimeout;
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
