// Loadout data: characters, rifles, weapons and XP progression. Shared by UI and combat.
export const CHARACTERS = [
  {
    id: 'scout',
    name: 'SCOUT',
    hp: 80,
    speed: 10.2,
    throwPower: 1.25,
    color: 0x45d7ff,
    model: 'soldier.glb',
    blurb: 'Fast and elusive. Lower health, rapid repositioning.'
  },
  {
    id: 'marine',
    name: 'MARINE',
    hp: 100,
    speed: 7.8,
    throwPower: 1.0,
    color: 0x6f9dff,
    model: 'marine.glb',
    blurb: 'Balanced all-rounder. No weaknesses, no excuses.'
  },
  {
    id: 'heavy',
    name: 'HEAVY',
    hp: 140,
    speed: 5.6,
    throwPower: 0.78,
    color: 0xffa657,
    model: 'operators/heavy.glb',
    blurb: 'Armoured bulwark. Soaks damage at a walking pace.'
  }
];

// Every distinct character model the game ships. Loaded once at startup.
export function modelAssets() {
  return [...new Set(CHARACTERS.map((c) => c.model).filter(Boolean))];
}

// Damage / rounds-per-minute / magazine / spread (radians) / level gate.
// Weapon props are mounted along +X after any asset-specific rotation.
export const WEAPONS = [
  {
    id: 'carbine', name: 'CARBINE', level: 1, damage: 26, rpm: 420, magazine: 30,
    spread: 0.018, range: 100, projectileSpeed: 115, pellets: 1, reload: 1.35, auto: true,
    modelAsset: 'AssaultRifle_1', gripX: 0.16, gripY: 0.28, visualLength: 0.98,
    color: 0x6fa8ff, blurb: 'Reliable rifle. A clean first pick for every range.'
  },
  {
    id: 'smg', name: 'SMG', level: 1, damage: 15, rpm: 880, magazine: 30,
    spread: 0.038, range: 65, projectileSpeed: 95, pellets: 1, reload: 1.4, auto: true,
    modelAsset: 'SubmachineGun_1', gripX: 0.36, gripY: 0.44, visualLength: 0.82,
    color: 0x5ee08a, blurb: 'Close-quarters spray. High rate of fire.'
  },
  {
    id: 'rifle', name: 'RIFLE', level: 2, damage: 36, rpm: 540, magazine: 24,
    spread: 0.014, range: 150, projectileSpeed: 130, pellets: 1, reload: 1.7, auto: true,
    modelAsset: 'AssaultRifle2_1', gripX: 0.39, gripY: 0.40, visualLength: 1.12,
    color: 0x6fa8ff, blurb: 'Versatile assault rifle. Controlled bursts.'
  },
  {
    id: 'shotgun', name: 'SHOTGUN', level: 2, damage: 12, rpm: 90, magazine: 6,
    spread: 0.105, range: 42, projectileSpeed: 82, pellets: 8, reload: 2.0, auto: false,
    modelAsset: 'Shotgun_1', gripX: 0.31, gripY: 0.46, visualLength: 1.02,
    color: 0xff845d, blurb: 'Eight pellets per shell. Devastating up close.'
  },
  {
    id: 'sniper', name: 'SNIPER', level: 3, damage: 115, rpm: 48, magazine: 5,
    spread: 0.002, range: 260, projectileSpeed: 190, pellets: 1, reload: 2.25, auto: false,
    modelAsset: 'SniperRifle_1', gripX: 0.32, gripY: 0.46, visualLength: 1.32,
    color: 0xc792ff, blurb: 'One shot, one takedown. Longest range.'
  },
  {
    id: 'launcher', name: 'LAUNCHER', level: 3, damage: 92, rpm: 52, magazine: 1,
    spread: 0.006, range: 130, projectileSpeed: 74, pellets: 1, reload: 2.6, auto: false,
    splash: 5.5, visualLength: 1.18,
    modelAsset: 'rpg7_launcher.glb', modelYaw: 0, gripX: 0.5, gripY: 0.30, muzzleY: 0.482,
    color: 0xff6f91, blurb: 'RPG-7: fires its front conical warhead as the projectile, then reloads.'
  }
];

export const LEVELS = [
  { level: 1, minXp: 0 },
  { level: 2, minXp: 100 },
  { level: 3, minXp: 300 }
];

export const MASTERY_XP = 700;
export const XP_PER_KILL = 100;
export const KILL_REWARD = 1.2;

export function levelForXp(xp) {
  let level = 1;
  for (const l of LEVELS) if (xp >= l.minXp) level = l.level;
  return level;
}

export function levelProgress(xp, level) {
  const current = LEVELS[Math.max(0, level - 1)].minXp;
  const next = level < LEVELS.length ? LEVELS[level].minXp : MASTERY_XP;
  return {
    current,
    next,
    value: Math.max(0, Math.min(1, (xp - current) / (next - current))),
    mastery: level >= LEVELS.length
  };
}

export function characterById(id) {
  return CHARACTERS.find((c) => c.id === id) || CHARACTERS[1];
}

export function weaponById(id) {
  return WEAPONS.find((w) => w.id === id) || WEAPONS[0];
}

export function unlockedWeaponIds(level) {
  return WEAPONS.filter((w) => w.level <= level).map((w) => w.id);
}

export function cssColor(hex) {
  return '#' + hex.toString(16).padStart(6, '0');
}
