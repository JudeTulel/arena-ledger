export const TOKEN_LOSS_PER_DEATH = 1.2;
export const AUTO_RESPAWN_MINIMUM = 2;

export function applyTokenDelta(balance, delta) {
  if (!Number.isFinite(balance) || !Number.isFinite(delta)) return 0;
  return Math.round((balance + delta) * 10) / 10;
}

export function canAutoRespawn(balanceAtDeath) {
  return Number.isFinite(balanceAtDeath) && balanceAtDeath >= AUTO_RESPAWN_MINIMUM;
}

export function tokensNeededToRespawn(balance) {
  if (!Number.isFinite(balance)) return AUTO_RESPAWN_MINIMUM;
  return Math.max(0, Math.round((AUTO_RESPAWN_MINIMUM - balance) * 10) / 10);
}
