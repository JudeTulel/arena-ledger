export const DEFAULT_MIN_PLAYERS = 3;
// Quick Play fills a room of five, then the match starts.
export const PUBLIC_QUEUE_SIZE = 5;
// The smallest paid room is 1v1 head-to-head.
export const MIN_ROOM_PLAYERS = 2;
export const MAX_ROOM_PLAYERS = 100;
export const ROOM_CODE_LENGTH = 5;
export const QUEUE_PROTOCOL = 3;

export function normalizeRoomCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return new RegExp(`^[A-Z0-9]{${ROOM_CODE_LENGTH}}$`).test(code) ? code : '';
}

export function countQueuePlayers(remoteStates, localId) {
  const ids = new Set();
  if (localId) ids.add(localId);

  for (const player of remoteStates || []) {
    if (!player || !player.id || player.protocol !== QUEUE_PROTOCOL) continue;
    if (!player.queueing && !player.inMatch) continue;
    ids.add(player.id);
  }

  return ids.size;
}

export function canStartMatch(playerCount, minimum = DEFAULT_MIN_PLAYERS) {
  return Number.isFinite(playerCount) && Number.isInteger(minimum) &&
    minimum >= MIN_ROOM_PLAYERS && minimum <= MAX_ROOM_PLAYERS && playerCount >= minimum;
}

export function roomHostMap(remoteStates) {
  const host = (remoteStates || []).find((player) =>
    player && player.protocol === QUEUE_PROTOCOL && player.roomHost && player.mapId
  );
  return host ? host.mapId : null;
}
