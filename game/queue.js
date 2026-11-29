export const MIN_QUEUE_PLAYERS = 5;
export const QUEUE_PROTOCOL = 1;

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

export function canStartMatch(playerCount) {
  return Number.isFinite(playerCount) && playerCount >= MIN_QUEUE_PLAYERS;
}

export function roomHostMap(remoteStates) {
  const host = (remoteStates || []).find((player) =>
    player && player.protocol === QUEUE_PROTOCOL && player.roomHost && player.mapId
  );
  return host ? host.mapId : null;
}
