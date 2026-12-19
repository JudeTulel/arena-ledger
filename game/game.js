// ARENA LEDGER — self-contained three.js first-person shooter client.
// Optional global: window.ArenaNet (loaded via <script> tags).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadDesertProps } from './props.js?v=10';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { Vfx } from './fx.js?v=3';
import { createRewards } from './rewards.js?v=18';
import { createReferee } from './referee.js?v=1';
import { MAPS, getMap } from './maps.js?v=16';
import { findWalkablePath } from './navigation.js?v=1';
import {
  DEFAULT_MIN_PLAYERS, PUBLIC_QUEUE_SIZE, MAX_ROOM_PLAYERS, MIN_ROOM_PLAYERS, QUEUE_PROTOCOL,
  canStartMatch, countQueuePlayers, normalizeRoomCode, roomHostMap
} from './queue.js';
import {
  CHARACTERS, WEAPONS, MASTERY_XP, XP_PER_KILL, KILL_REWARD,
  levelForXp, levelProgress, characterById, weaponById, cssColor, modelAssets
} from './weapons.js?v=8';
import { applyTokenDelta, canAutoRespawn, TOKEN_LOSS_PER_DEATH, AUTO_RESPAWN_MINIMUM, tokensNeededToRespawn } from './progression.js';

const $ = (id) => document.getElementById(id);
const gnotLabel = (ugnot) => (Number(ugnot) / 1e6).toFixed(6);
const EYE = 1.62;
const CROUCH_EYE = 1.05;
const CROUCH_COLLIDER_HEIGHT = 1.2;
const DASH_DURATION = 0.16;
const DASH_COOLDOWN = 1.2;
const DASH_SPEED = 15;
const SLIDE_DURATION = 0.48;
const MATCH_DURATION_MS = 60_000;
const DEFAULT_ROUND_SECONDS = 120;
// The imported soldier faces +Z; gameplay and the camera use -Z as forward.
const MODEL_FORWARD_YAW = Math.PI;
const AVATAR_HEIGHT = 1.9;
// Source GLB bounds understate the skinned run-pose height relative to Scout.
const IMPORTED_OPERATOR_HEIGHT = AVATAR_HEIGHT * 1.14;
const myId = 'PL-' + Math.random().toString(36).slice(2, 8).toUpperCase();
const referee = createReferee();
const keys = new Set();
const raycaster = new THREE.Raycaster();
const followRay = new THREE.Ray();
const followBox = new THREE.Box3();
const followHit = new THREE.Vector3();
const CAMERA_CLEARANCE = 0.18;
let followDistance = Infinity;
const clock = { last: performance.now() };
const TOKEN_STORAGE_KEY = 'arena-ledger.demo-tokens.v1';
function loadDemoTokens() {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (raw === null) return 5;
    const saved = Number(raw);
    return Number.isFinite(saved) ? Math.round(saved * 10) / 10 : 5;
  } catch (err) { return 5; }
}
function saveDemoTokens() {
  try { localStorage.setItem(TOKEN_STORAGE_KEY, state.tokens.toFixed(1)); } catch (err) { /* local persistence is optional */ }
}

// Called when a match finishes / returns to the lobby. Persists the match's
// demo-token balance, re-reads what localStorage actually holds so the HUD and
// lobby show the stored value, and refills the selected weapon's ammo so the
// next match never starts with a stale magazine from the last one.
function refreshMatchProgress() {
  saveDemoTokens();
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    const saved = raw === null ? NaN : Number(raw);
    if (Number.isFinite(saved)) state.tokens = Math.round(saved * 10) / 10;
  } catch (err) { /* storage can be unavailable */ }
  const hudTokens = $('hud-tokens');
  if (hudTokens) hudTokens.textContent = state.tokens.toFixed(1);
  const w = weaponById(state.weaponId);
  state.ammo = w.magazine;
  state.reserve = startingReserve(state.weaponId);
  state.reloading = 0;
  state.stepDistance = 0;
  state.wadeSfxTimer = 0;
  state.nextMedkitAt = 0;
  renderWeaponCards();
}

/* ------------------------------- renderer -------------------------------- */
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
renderer.autoClear = false; // we render the world, then the viewmodel over it
$('game-root').appendChild(renderer.domElement);
const canvas = renderer.domElement;
canvas.tabIndex = 0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.05, 420);
camera.rotation.order = 'YXZ';
scene.add(camera);
const vfx = new Vfx(scene, new URL('./images/fx/', import.meta.url).href, camera);
const audioListener = new THREE.AudioListener();
camera.add(audioListener);

// Separate scene for the first-person weapon so it never clips into walls.
const viewScene = new THREE.Scene();
const viewCamera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.01, 12);
viewScene.add(new THREE.HemisphereLight(0xffffff, 0x3b4a5a, 1.5));
const viewSun = new THREE.DirectionalLight(0xffffff, 1.7);
viewSun.position.set(2, 3, 4);
viewScene.add(viewSun);
// The lobby is a separate render scene so the arena world stays untouched.
const lobbyScene = new THREE.Scene();
const lobbyCamera = new THREE.PerspectiveCamera(31, window.innerWidth / window.innerHeight, 0.1, 100);
lobbyCamera.position.set(0, 2.55, 10.5);
lobbyCamera.lookAt(0, 1.05, 0);
const lobbyPodium = $('lobby-podium');
const lobbyScreen = $('start-screen');
const lobbyShell = $('lobby-shell');
const lobbyBackground = $('lobby-background');
const lobbyTopbar = document.querySelector('.topbar');
let lobbyAccentLight = null;
const weaponPreview = $('weapon-preview');
const weaponPreviewScene = new THREE.Scene();
const weaponPreviewCamera = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
const weaponPreviewPivot = new THREE.Group();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let weaponPreviewRenderer;
let lastWeaponPreviewFrame = 0;

/* -------------------------------- state ---------------------------------- */
const state = {
  started: false,
  roundEnded: false,
  roundEndsAt: 0,
  mapId: MAPS[0].id,
  charId: 'marine',
  weaponId: 'carbine',
  callsign: '',
  level: 1,
  xp: 0,
  kills: 0,
  deaths: 0,
  board: {},
  hp: 100,
  maxHp: 100,
  ammo: 12,
  reserve: 0,
  combo: 0,
  pickups: [],
  nextPickupAt: 0,
  nextMedkitAt: 0,
  pickupHint: '',
  stepDistance: 0,
  wadeSfxTimer: 0,
  lastImpactSfxAt: 0,
  reloading: 0,
  nextFire: 0,
  shotSeq: 0,
  hitSeq: 0,
  shooting: false,
  yaw: 0,
  pitch: 0,
  pos: new THREE.Vector3(0, EYE, 20),
  thirdPerson: true,
  ads: false,
  adsHeld: false,
  adsLatched: false,
  adsAmount: 0,
  playerAvatar: null,
  playerSpeed: 0,
  eyeHeight: EYE,
  crouching: false,
  slideTimer: 0,
  slideSpeed: 0,
  slideDir: new THREE.Vector3(),
  dashTimer: 0,
  dashCooldown: 0,
  dashDir: new THREE.Vector3(),
  velY: 0,
  grounded: true,
  dead: false,
  autoRespawn: false,
  lastHitBy: null,
  respawnAt: 0,
  world: null,
  matchId: '',
  paidEntry: 0,
  roundSeconds: 120,
  paidRoster: [],
  roomNotice: '',
  roomNoticeUntil: 0,
  roomId: 'arena-demo',
  roomCode: '',
  queueType: '',
  quickRoom: '',
  quickStartedAt: 0,
  minPlayers: DEFAULT_MIN_PLAYERS,
  roomPlayerCount: 1,
  waitingRoom: false,
  roomStarted: false,
  netReady: false,
  queueing: false,
  onlineMatch: false,
  queueLastBroadcast: 0,
  queueGeneration: 0,
  netUnsubState: null,
  netUnsubHit: null,
  remoteStates: [],
  remotes: new Map(),
  bots: [],
  effects: [],
  projectiles: [],
  spawnPool: null,
  grenades: [],
  grenadeCook: null,
  grenadeReadyAt: 0,
  damageFlash: 0,
  hitMarker: 0,
  hitDirectionAngle: 0,
  hitDirectionTimer: 0,
  recoil: 0,
  muzzle: 0,
  lastBroadcast: 0,
  tokens: loadDemoTokens()
};

let viewModel = null;
const activeAvatars = new Set();
const lobbyPreviews = [];
const weaponModelCache = new Map();
let launcherWarheadTemplate = null; // { object, center, scale } cloned from the RPG-7's front rocket
// Character model bundles keyed by asset filename (soldier.glb, marine.glb, ...).
const characterModels = new Map();
let menuDanceClip = null;
let muzzleFlash = null;
let muzzleLight = null;
let toastTimer = 0;
const audioBuffers = new Map();
const activeSounds = new WeakMap();
const cleanedSounds = new WeakSet();
let playerFireSound = null;
let playerFireSoundEntity = null;
let playerFireSoundName = 'rapidFire';
const SOUND_FILES = {
  ouch: 'ouch.mp3',
  singleShot: 'singleShot.mp3',
  rapidFire: 'rapidFire.mp3',
  deathSound: 'deathSound.mp3',
  reload: 'reload.mp3',
  explosion: 'explosion.mp3',
  rpgShoot: 'rpgShoot.mp3',
  sniper: 'sniper.mp3',
  smg: 'smg.mp3',
  footstep1: 'footstep1.mp3',
  footstep2: 'footstep2.mp3',
  footstep3: 'footstep3.mp3',
  footstep4: 'footstep4.mp3',
  jump: 'jump.mp3',
  land: 'land.mp3',
  dryFire: 'dryFire.mp3',
  reloadEnd: 'reloadEnd.mp3',
  dash: 'dash.mp3',
  slide: 'slide.mp3',
  splash: 'splash.mp3',
  hitmarker: 'hitmarker.mp3',
  killConfirm: 'killConfirm.mp3',
  pickup: 'pickup.mp3',
  heal: 'heal.mp3',
  uiClick: 'uiClick.mp3',
  roundStart: 'roundStart.mp3',
  roundEnd: 'roundEnd.mp3',
  impact: 'impact.mp3',
  ambOcean: 'amb_ocean.mp3',
  ambWind: 'amb_wind.mp3'
};

// Fire sound per weapon. Auto weapons loop their clip while the trigger is
// held; everything else fires a one-shot. The SMG clip is a short burst, so
// it loops like rapidFire instead of using the generic automatic sample.
const WEAPON_FIRE_SOUND = { smg: 'smg', sniper: 'sniper', launcher: 'rpgShoot' };
function weaponFireSound(weapon) {
  if (!weapon) return 'singleShot';
  return WEAPON_FIRE_SOUND[weapon.id] || (weapon.auto ? 'rapidFire' : 'singleShot');
}

const START_SPARE_MAGAZINES = 2;

// Every player starts with two spare magazines; reloading draws rounds from
// that reserve, and downing someone banks whatever they had left.
function startingReserve(weaponId) {
  const w = weaponById(weaponId);
  return (w.magazine || 0) * START_SPARE_MAGAZINES;
}

function unlockGameAudio() {
  const context = audioListener.context;
  if (context.state === 'suspended') context.resume().catch(() => {});
}

const MUSIC_FILE = 'war_overture.mp3';
const MUSIC_VOLUME = 0.34;
const MUSIC_PREF_KEY = 'arena-ledger-music';
let musicBuffer = null;
let musicPlayer = null;
let musicEnabled = true;
try { musicEnabled = localStorage.getItem(MUSIC_PREF_KEY) !== 'off'; } catch (err) { /* default on */ }

function musicPlaying() {
  return !!(musicPlayer && musicPlayer.isPlaying);
}

function paintMusicToggle() {
  const button = $('music-toggle');
  if (!button) return;
  button.setAttribute('aria-pressed', String(musicEnabled));
  button.textContent = musicEnabled ? 'MUSIC ON' : 'MUSIC OFF';
}

function inMainMenu() {
  return !state.started && !state.roundEnded;
}

function startMenuMusic() {
  if (!musicEnabled || !musicBuffer || !inMainMenu()) return;
  const context = audioListener.context;
  const begin = () => {
    if (!musicEnabled || !musicBuffer || !inMainMenu()) return;
    if (!musicPlayer) {
      musicPlayer = new THREE.Audio(audioListener);
      musicPlayer.setBuffer(musicBuffer);
      musicPlayer.setLoop(true);
      musicPlayer.setVolume(MUSIC_VOLUME);
    }
    if (musicPlaying()) return;
    try { musicPlayer.play(); } catch (err) { console.warn('Arena Ledger: menu music could not start.', err); }
  };
  if (context.state === 'suspended') context.resume().then(begin).catch(() => {});
  else begin();
}

function stopMatchMusic() {
  if (musicPlayer && musicPlayer.isPlaying) {
    try { musicPlayer.stop(); } catch (err) { /* already stopped */ }
  }
}

function setMusicEnabled(enabled) {
  musicEnabled = !!enabled;
  try { localStorage.setItem(MUSIC_PREF_KEY, musicEnabled ? 'on' : 'off'); } catch (err) { /* ignore */ }
  paintMusicToggle();
  if (!musicEnabled) stopMatchMusic();
  else if (inMainMenu()) startMenuMusic();
}

async function loadGameAudio() {
  const loader = new THREE.AudioLoader();
  await Promise.all(Object.entries(SOUND_FILES).map(async ([name, file]) => {
    try {
      const url = new URL(`./audio/${file}`, import.meta.url).href;
      audioBuffers.set(name, await loader.loadAsync(url));
    } catch (err) {
      console.warn(`Arena Ledger: ${file} could not load; related sound is disabled.`, err);
    }
  }));
  try {
    musicBuffer = await loader.loadAsync(new URL(`./audio/${MUSIC_FILE}`, import.meta.url).href);
  } catch (err) {
    console.warn(`Arena Ledger: ${MUSIC_FILE} could not load; in-game music is disabled.`, err);
  }
}

function playSound(name, entity, volume = 0.7, loop = false) {
  const buffer = audioBuffers.get(name);
  const parent = entity?.group;
  if (!buffer || !parent) return;
  unlockGameAudio();

  let entitySounds = activeSounds.get(entity);
  if (!entitySounds) {
    entitySounds = new Map();
    activeSounds.set(entity, entitySounds);
  }
  let sameSound = entitySounds.get(name);
  if (!sameSound) {
    sameSound = new Set();
    entitySounds.set(name, sameSound);
  }
  if ((name === 'rapidFire' || name === 'smg') && Array.from(sameSound).some((sound) => sound.isPlaying)) return;

  const sound = new THREE.PositionalAudio(audioListener);
  sound.setBuffer(buffer);
  sound.setLoop(loop);
  sound.setRefDistance(5);
  sound.setMaxDistance(48);
  sound.setRolloffFactor(1);
  sound.setVolume(volume);
  sound.position.set(0, 1.15, 0);
  parent.add(sound);
  sameSound.add(sound);

  try {
    sound.play();
    const source = sound.source;
    if (source) {
      const onEnded = source.onended;
      source.onended = function (event) {
        if (onEnded) onEnded.call(this, event);
        cleanupSound(sound, entity, name);
      };
    }
    return sound;
  } catch (err) {
    cleanupSound(sound, entity, name);
    return null;
  }
}

function cleanupSound(sound, entity, name) {
  if (!sound || cleanedSounds.has(sound)) return;
  cleanedSounds.add(sound);
  if (sound.parent) sound.parent.remove(sound);
  sound.disconnect();
  activeSounds.get(entity)?.get(name)?.delete(sound);
  if (playerFireSound === sound) {
    playerFireSound = null;
    playerFireSoundEntity = null;
  }
}

// One-shot positional sound that has no entity of its own: explosions, impacts.
function playSoundAt(name, point, volume = 0.9) {
  const buffer = audioBuffers.get(name);
  if (!buffer || !point) return null;
  unlockGameAudio();
  const host = new THREE.Object3D();
  host.position.copy(point);
  scene.add(host);
  const entity = { id: 'sfx-' + name, group: host };
  const sound = playSound(name, entity, volume);
  if (!sound) { scene.remove(host); return null; }
  setTimeout(() => {
    scene.remove(host);
    cleanupSound(sound, entity, name);
  }, Math.min(8000, (buffer.duration || 2) * 1000 + 400));
  return sound;
}

// Non-positional UI/feedback sound (hit markers, pickups, round stingers).
// Short-lived, so we make one, play it, and disconnect it when it ends.
function playUiSound(name, volume = 0.6) {
  const buffer = audioBuffers.get(name);
  if (!buffer) return null;
  unlockGameAudio();
  try {
    const sound = new THREE.Audio(audioListener);
    sound.setBuffer(buffer);
    sound.setVolume(volume);
    audioListener.add(sound);
    sound.onEnded(() => {
      if (sound.parent) sound.parent.remove(sound);
      try { sound.disconnect(); } catch (err) { /* already disconnected */ }
    });
    sound.play();
    return sound;
  } catch (err) {
    return null;
  }
}

function randomFootstep() {
  return 'footstep' + (1 + Math.floor(Math.random() * 4));
}

let ambiencePlayer = null;
let ambienceName = '';
function stopAmbience() {
  if (ambiencePlayer && ambiencePlayer.isPlaying) {
    try { ambiencePlayer.stop(); } catch (err) { /* already stopped */ }
  }
  if (ambiencePlayer && ambiencePlayer.parent) ambiencePlayer.parent.remove(ambiencePlayer);
  ambiencePlayer = null;
  ambienceName = '';
}

// Looping background bed per map: surf on the atoll, soft wind on the open
// desert/forest arenas, quiet on the indoor Foundry.
function startAmbience(mapId) {
  const name = mapId === 'atoll' ? 'ambOcean' : (mapId === 'foundry' ? '' : 'ambWind');
  if (ambiencePlayer && ambienceName === name) return;
  stopAmbience();
  if (!name) return;
  const buffer = audioBuffers.get(name);
  if (!buffer) return;
  const context = audioListener.context;
  const begin = () => {
    if (!audioBuffers.has(name)) return;
    if (ambiencePlayer && ambienceName === name) return;
    ambiencePlayer = new THREE.Audio(audioListener);
    ambiencePlayer.setBuffer(buffer);
    ambiencePlayer.setLoop(true);
    ambiencePlayer.setVolume(name === 'ambOcean' ? 0.26 : 0.16);
    audioListener.add(ambiencePlayer);
    ambienceName = name;
    try { ambiencePlayer.play(); } catch (err) { /* resumed on first gesture */ }
  };
  if (context.state === 'suspended') context.resume().then(begin).catch(() => {});
  else begin();
}

function startPlayerFireSound(weapon) {
  const name = weaponFireSound(weapon);
  if (playerFireSound?.isPlaying) return;
  if (playerFireSound) stopPlayerFireSound();
  const entity = state.playerAvatar;
  if (!entity) return;
  const sound = playSound(name, entity, 0.62, true);
  if (sound) {
    playerFireSound = sound;
    playerFireSoundEntity = entity;
    playerFireSoundName = name;
  }
}

function stopPlayerFireSound() {
  const sound = playerFireSound;
  const entity = playerFireSoundEntity;
  if (!sound) return;
  playerFireSound = null;
  playerFireSoundEntity = null;
  if (sound.isPlaying) sound.stop();
  cleanupSound(sound, entity, playerFireSoundName);
}

function releasePlayerTrigger() {
  state.shooting = false;
  stopPlayerFireSound();
}

function stopEntitySounds(entity) {
  const entitySounds = activeSounds.get(entity);
  if (!entitySounds) return;
  for (const [name, sounds] of entitySounds) {
    for (const sound of Array.from(sounds)) {
      if (sound.isPlaying) sound.stop();
      cleanupSound(sound, entity, name);
    }
    sounds.clear();
  }
  activeSounds.delete(entity);
}

// requestPointerLock may return a promise (and reject without user activation).
function requestLock() {
  try {
    const result = canvas.requestPointerLock?.();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (err) { /* resume overlay handles a missing lock */ }
}

/* --------------------------- selection screens ---------------------------- */
function renderQuickPicks(id, items, selectedId, pick) {
  const group = $(id);
  for (const { id: value, name, detail, locked = false } of items) {
    let button = Array.from(group.children).find((child) => child.value === value);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.value = value;
      button.append(document.createElement('strong'), document.createElement('small'));
      button.addEventListener('click', () => pick(value));
      group.appendChild(button);
    }
    button.firstElementChild.textContent = name;
    button.lastElementChild.textContent = detail;
    button.disabled = locked;
    button.setAttribute('aria-pressed', String(selectedId === value));
  }
}

function renderMapCarousel() {
  const map = getMap(state.mapId);
  const preview = $('map-preview');
  preview.src = map.preview;
  lobbyBackground.style.setProperty('--arena-image', `url("${preview.src}")`);
  $('map-name').textContent = map.name;
  $('map-tag').textContent = map.tag;
  const badge = $('map-badge');
  if (badge) {
    badge.textContent = map.badge || '';
    badge.classList.toggle('hidden', !map.badge);
  }
  $('map-summary').textContent = map.blurb;
  if (lobbyAccentLight) lobbyAccentLight.color.set(map.accent);
}

function selectArena(id) {
  state.mapId = id;
  renderMapCarousel();
}

function cycleArena(direction) {
  const index = MAPS.indexOf(getMap(state.mapId));
  selectArena(MAPS[(index + direction + MAPS.length) % MAPS.length].id);
}

function renderOperatorCarousel() {
  const char = characterById(state.charId);
  $('selected-operator').textContent = char.name;
  $('selected-operator-role').textContent = `${char.hp} HP · ${char.speed.toFixed(1)} SPEED`;
  $('operator-selection').title = char.blurb;
  updateLobbyPreviewLayout();
}

function cycleOperator(direction) {
  const index = CHARACTERS.indexOf(characterById(state.charId));
  state.charId = CHARACTERS[(index + direction + CHARACTERS.length) % CHARACTERS.length].id;
  renderOperatorCarousel();
}

function renderWeaponCards() {
  $('unlock-hint').textContent = 'ALL WEAPONS UNLOCKED';
  renderQuickPicks('weapon-picks', WEAPONS.map((weapon) => ({
    id: weapon.id,
    name: weapon.name,
    detail: weapon.auto ? 'AUTO' : 'SEMI',
    locked: false
  })), state.weaponId, selectWeapon);
  const weapon = weaponById(state.weaponId);
  $('selected-weapon').textContent = weapon.name;
  $('weapon-details-title').textContent = weapon.name;
  $('weapon-damage').textContent = weapon.pellets > 1 ? `${weapon.damage} × ${weapon.pellets}` : String(weapon.damage);
  $('weapon-accuracy').textContent = `±${THREE.MathUtils.radToDeg(weapon.spread).toFixed(1)}°`;
  $('weapon-summary').textContent = `${weapon.blurb} ${weapon.magazine} rounds per magazine · ${weapon.rpm} rounds per minute.`;
  updateWeaponPreview();
}

/* -------------------------------- avatars --------------------------------- */
function createProceduralWeapon(id) {
  const w = weaponById(id);
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x252d31, roughness: 0.48, metalness: 0.55 });
  const accentMat = new THREE.MeshStandardMaterial({ color: w.color, emissive: w.color, emissiveIntensity: 0.22, roughness: 0.42 });
  group.add(new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.15, 0.48), bodyMat));
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(id === 'launcher' ? 0.095 : 0.035, id === 'launcher' ? 0.095 : 0.04, id === 'launcher' ? 0.88 : 0.57, 10), bodyMat);
  tube.rotation.x = Math.PI / 2;
  tube.position.z = -0.43;
  group.add(tube);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.13), bodyMat);
  grip.position.set(0, -0.16, 0.12);
  grip.rotation.x = -0.2;
  group.add(grip);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.29), accentMat);
  rail.position.set(0, 0.09, -0.05);
  group.add(rail);
  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.name = 'weapon-muzzle';
  muzzlePoint.position.set(0, 0, -0.75);
  group.add(muzzlePoint);
  group.userData.muzzlePoint = muzzlePoint;
  return group;
}

// Rocket launcher: hand-built low-poly tube with a detachable conical warhead.
// Forward is -Z; the warhead group (userData.warhead) is the front conical half
// and is hidden when the launcher fires — the projectile launched is that half.
function createLauncherAssembly() {
  const assembly = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x262d33, roughness: 0.55, metalness: 0.45 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x3d474e, roughness: 0.5, metalness: 0.4 });
  const olive = new THREE.MeshStandardMaterial({ color: 0x6f7c53, roughness: 0.72, metalness: 0.12 });
  const hazard = new THREE.MeshStandardMaterial({ color: 0xe2603c, roughness: 0.55, metalness: 0.1 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.8, metalness: 0.02 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x56432f, roughness: 0.85, metalness: 0.02 });
  const ty = 0.10; // tube axis height
  const add = (parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  // rear exhaust bell, main tube, bands and front socket collar
  add(assembly, new THREE.CylinderGeometry(0.108, 0.088, 0.18, 8), metal, 0, ty, 0.16, Math.PI / 2);
  add(assembly, new THREE.CylinderGeometry(0.086, 0.086, 0.60, 8), metal, 0, ty, -0.21, Math.PI / 2);
  add(assembly, new THREE.CylinderGeometry(0.091, 0.091, 0.035, 8), hazard, 0, ty, 0.05, Math.PI / 2);
  add(assembly, new THREE.CylinderGeometry(0.092, 0.092, 0.035, 8), steel, 0, ty, -0.10, Math.PI / 2);
  add(assembly, new THREE.CylinderGeometry(0.092, 0.092, 0.035, 8), steel, 0, ty, -0.36, Math.PI / 2);
  add(assembly, new THREE.CylinderGeometry(0.096, 0.096, 0.12, 8), olive, 0, ty, -0.50, Math.PI / 2);
  // grips and shoulder rest
  add(assembly, new THREE.BoxGeometry(0.085, 0.19, 0.11), wood, 0, -0.03, -0.05, -0.18);
  add(assembly, new THREE.BoxGeometry(0.065, 0.16, 0.085), wood, 0, 0.0, -0.36, 0.15);
  add(assembly, new THREE.BoxGeometry(0.10, 0.045, 0.26), wood, 0, ty + 0.13, 0.06);
  // side canister (olive) with a cream band
  add(assembly, new THREE.CylinderGeometry(0.058, 0.058, 0.28, 8), olive, -0.155, 0.035, -0.10, Math.PI / 2);
  add(assembly, new THREE.CylinderGeometry(0.061, 0.061, 0.025, 8), cream, -0.155, 0.035, 0.02, Math.PI / 2);
  // top rail, rear aperture and front post
  add(assembly, new THREE.BoxGeometry(0.055, 0.03, 0.28), steel, 0, 0.201, -0.24);
  add(assembly, new THREE.BoxGeometry(0.012, 0.07, 0.02), metal, -0.032, 0.251, -0.30);
  add(assembly, new THREE.BoxGeometry(0.012, 0.07, 0.02), metal, 0.032, 0.251, -0.30);
  add(assembly, new THREE.BoxGeometry(0.076, 0.012, 0.02), metal, 0, 0.290, -0.30);
  add(assembly, new THREE.BoxGeometry(0.012, 0.045, 0.014), steel, 0, 0.228, -0.47);

  // Detachable front conical half: base, band, fins and hazard nose cone.
  const warhead = new THREE.Group();
  warhead.name = 'launcher-warhead';
  add(warhead, new THREE.CylinderGeometry(0.082, 0.082, 0.10, 8), olive, 0, ty, -0.60, Math.PI / 2);
  add(warhead, new THREE.CylinderGeometry(0.078, 0.078, 0.03, 8), cream, 0, ty, -0.665, Math.PI / 2);
  add(warhead, new THREE.ConeGeometry(0.082, 0.26, 8), hazard, 0, ty, -0.795, -Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    add(warhead, new THREE.BoxGeometry(0.075, 0.012, 0.10), cream,
      Math.cos(a) * 0.10, ty + Math.sin(a) * 0.10, -0.585, 0, 0, a);
  }
  assembly.add(warhead);

  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.name = 'weapon-muzzle';
  muzzlePoint.position.set(0, ty, -0.93);
  assembly.add(muzzlePoint);
  assembly.userData.muzzlePoint = muzzlePoint;
  assembly.userData.warhead = warhead;
  return assembly;
}

function createWeaponAssembly(id) {
  const weapon = weaponById(id);
  const source = weapon.modelAsset && weaponModelCache.get(weapon.modelAsset);
  if (!source) return id === 'launcher' ? createLauncherAssembly() : createProceduralWeapon(id);
  const assembly = new THREE.Group();
  const mount = new THREE.Group();
  mount.rotation.y = Math.PI / 2; // Convert the prepared +X barrel direction to character forward (-Z).
  const model = source.clone(true);
  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.name = 'weapon-muzzle';
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.userData.sharedGeometry = true;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (Array.isArray(obj.material)) obj.material = obj.material.map((mat) => mat.clone());
    else if (obj.material) obj.material = obj.material.clone();
  });
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  if (size.x > 0) {
    const scale = (weapon.visualLength || 0.95) / size.x;
    const gripX = bounds.min.x + size.x * (weapon.gripX ?? 0.3);
    const gripY = bounds.min.y + size.y * (weapon.gripY ?? 0.35);
    const gripZ = (bounds.min.z + bounds.max.z) * 0.5;
    model.scale.setScalar(scale);
    model.position.set(-gripX * scale, -gripY * scale, -gripZ * scale);
    muzzlePoint.position.set(
      (bounds.max.x - gripX) * scale,
      (bounds.min.y + size.y * (weapon.muzzleY ?? 0.5) - gripY) * scale,
      0
    );
  }
  mount.add(model);
  mount.add(muzzlePoint);
  assembly.add(mount);
  assembly.userData.muzzlePoint = muzzlePoint;
  if (id === 'launcher') {
    // The RPG-7 GLB carries its front conical rocket as its own node
    // (RPG7_Warhead, geometry x > 0.525 along the barrel, tip at +X).
    const modelWarhead = model.getObjectByName('RPG7_Warhead');
    const sourceWarhead = source.getObjectByName('RPG7_Warhead');
    if (modelWarhead) assembly.userData.warhead = modelWarhead;
    if (sourceWarhead && !launcherWarheadTemplate) {
      const tplObject = sourceWarhead.clone(true);
      tplObject.updateMatrixWorld(true);
      const tplBounds = new THREE.Box3().setFromObject(tplObject);
      launcherWarheadTemplate = {
        object: tplObject,
        center: tplBounds.getCenter(new THREE.Vector3()),
        scale: size.x > 0 ? (weapon.visualLength || 1.45) / size.x : 1
      };
    }
  }
  return assembly;
}

function buildWeaponPreview() {
  try {
    weaponPreviewRenderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  } catch (error) {
    console.warn('Arena Ledger: weapon preview unavailable.', error);
    return;
  }
  weaponPreviewRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  weaponPreviewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  weaponPreview.appendChild(weaponPreviewRenderer.domElement);
  weaponPreviewPivot.rotation.y = 1.15;
  weaponPreviewCamera.position.set(0, 0.65, 3.4);
  weaponPreviewCamera.lookAt(0, 0, 0);
  const key = new THREE.DirectionalLight(0xfff0dc, 3);
  key.position.set(2, 3, 4);
  const rim = new THREE.DirectionalLight(0xe7f3ff, 2.6);
  rim.position.set(-3, 1, -2);
  const floorGrid = new THREE.GridHelper(12, 24, 0x879eb3, 0xb1bfcd);
  floorGrid.position.set(0, -0.52, -2);
  floorGrid.material.transparent = true;
  floorGrid.material.opacity = 0.58;
  floorGrid.material.depthWrite = false;
  floorGrid.material.toneMapped = false;
  weaponPreviewScene.add(weaponPreviewPivot, floorGrid, key, rim, new THREE.HemisphereLight(0xfff9f1, 0xc8b398, 2.1));
  new ResizeObserver(([{ contentRect: { width, height } }]) => {
    if (!width || !height) return;
    weaponPreviewCamera.aspect = width / height;
    weaponPreviewCamera.fov = weaponPreviewCamera.aspect < 1.6 ? 32 : 26;
    weaponPreviewCamera.updateProjectionMatrix();
    weaponPreviewRenderer.setSize(width, height, false);
  }).observe(weaponPreview);
}

function updateWeaponPreview() {
  if (!weaponPreviewRenderer) return;
  const weapon = weaponById(state.weaponId);
  const source = weaponModelCache.get(weapon.modelAsset);
  const previous = weaponPreviewPivot.children[0];
  if (previous?.userData.weaponId === weapon.id && previous.userData.previewSource === source) return;
  if (previous) {
    weaponPreviewPivot.remove(previous);
    disposeObject(previous);
  }
  const model = createWeaponAssembly(weapon.id);
  const fill = new THREE.Color(0x6c747b);
  model.traverse((part) => {
    if (!part.isMesh) return;
    for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
      material.color?.lerp(fill, 0.3);
    }
  });
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 1.9 / Math.max(size.x, size.y, size.z);
  model.scale.setScalar(scale);
  model.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
  model.userData.weaponId = weapon.id;
  model.userData.previewSource = source;
  weaponPreviewPivot.add(model);
}

function getSkinnedWorldBounds(root) {
  const bounds = new THREE.Box3().makeEmpty();
  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    const positions = obj.isSkinnedMesh && obj.geometry?.getAttribute('position');
    if (!positions || typeof obj.applyBoneTransform !== 'function') return;
    obj.skeleton?.update();
    const vertex = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i);
      obj.applyBoneTransform(i, vertex);
      bounds.expandByPoint(vertex.applyMatrix4(obj.matrixWorld));
    }
  });
  return bounds;
}

function alignAvatarFeet(entity) {
  if (!entity?.soldierModel) return;
  entity.group.updateWorldMatrix(true, true);
  const bounds = getSkinnedWorldBounds(entity.group);
  if (bounds.isEmpty()) return;

  // Leg clips can lift or sink the posed mesh even when the gameplay root is
  // grounded. Keep the lowest skinned point level with that root each frame.
  const parentScaleY = entity.group.scale.y || 1;
  const correction = (entity.group.position.y - bounds.min.y) / parentScaleY;
  if (Math.abs(correction) < 0.001) return;
  entity.soldierModel.position.y += correction;
  entity.group.updateWorldMatrix(true, true);
}

function alignHeldWeapon(entity) {
  const mount = entity.weaponMount;
  const hand = mount?.parent;
  if (!hand) return;
  entity.group.updateWorldMatrix(true, true);
  const handWorld = hand.getWorldQuaternion(new THREE.Quaternion());
  const actorWorld = entity.group.getWorldQuaternion(new THREE.Quaternion());
  // Cancel animated wrist/arm rotation while keeping the grip attached to the hand.
  mount.quaternion.copy(handWorld.invert().multiply(actorWorld));
}

function getSkinnedBoneMap(root) {
  const bones = new Map();
  root.traverse((obj) => {
    if (!obj.isSkinnedMesh || !obj.skeleton) return;
    for (const bone of obj.skeleton.bones) {
      const sourceName = bone.name.replace(/_\d+$/, '');
      if (!bones.has(sourceName)) bones.set(sourceName, bone.name);
    }
  });
  return bones;
}

function retargetClipToBones(sourceClip, bones) {
  const clip = sourceClip.clone();
  clip.tracks = [];
  for (const sourceTrack of sourceClip.tracks) {
    // Preserve each imported rig's local joint offsets; retarget rotations only.
    if (!/\.quaternion$/i.test(sourceTrack.name)) continue;
    const propertyIndex = sourceTrack.name.lastIndexOf('.');
    if (propertyIndex < 0) continue;
    const target = sourceTrack.name.slice(0, propertyIndex);
    const targetBone = bones.get(target.replace(/_\d+$/, ''));
    if (!targetBone) continue;
    const track = sourceTrack.clone();
    track.name = `${targetBone}${sourceTrack.name.slice(propertyIndex)}`;
    clip.tracks.push(track);
  }
  return clip;
}

function attachAvatarWeapon(entity) {
  if (!entity.weaponMount) return;
  while (entity.weaponMount.children.length) {
    const child = entity.weaponMount.children[0];
    entity.weaponMount.remove(child);
    disposeObject(child);
  }
  const assembly = createWeaponAssembly(entity.weaponId);
  entity.weaponMount.add(assembly);
  entity.weaponMuzzle = assembly.userData.muzzlePoint || null;
  entity.weaponWarhead = assembly.userData.warhead || null;
  alignHeldWeapon(entity);
}

async function loadWeaponModels() {
  const basePath = new URL('./models/quaternius/', import.meta.url).href;
  const jobs = WEAPONS.filter((weapon) => weapon.modelAsset).map(async (weapon) => {
    if (weaponModelCache.has(weapon.modelAsset)) return;
    try {
      if (weapon.modelAsset.endsWith('.glb')) {
        const { scene: model } = await new GLTFLoader().loadAsync(new URL(weapon.modelAsset, basePath).href);
        const source = new THREE.Group();
        model.rotation.y = weapon.modelYaw ?? 0;
        source.add(model);
        weaponModelCache.set(weapon.modelAsset, source);
        return;
      }
      const materials = await new MTLLoader().setPath(basePath).loadAsync(`${weapon.modelAsset}.mtl`);
      materials.preload();
      const object = await new OBJLoader().setMaterials(materials).setPath(basePath).loadAsync(`${weapon.modelAsset}.obj`);
      object.traverse((obj) => {
        if (!obj.isMesh) return;
        const meshMaterials = Array.isArray(obj.material) ? obj.material : [obj.material];
        meshMaterials.forEach((material) => {
          if (material.color) material.color.multiplyScalar(12);
        });
      });
      weaponModelCache.set(weapon.modelAsset, object);
    } catch (err) {
      console.warn(`Arena Ledger: ${weapon.modelAsset} could not load; using the fallback model.`, err);
    }
  });
  await Promise.all(jobs);
  activeAvatars.forEach(attachAvatarWeapon);
  updateWeaponPreview();
  if (state.started) buildViewModel();
}

function attachSoldierModel(entity) {
  const bundle = characterModels.get(entity.modelAsset) || characterModels.get(DEFAULT_MODEL_ASSET);
  if (!bundle || !bundle.scene || entity.soldierModelSource === bundle.scene) return;
  if (entity.anim?.mixer) entity.anim.mixer.stopAllAction();
  if (entity.soldierFacingRoot) {
    entity.group.remove(entity.soldierFacingRoot);
    disposeObject(entity.soldierFacingRoot);
  }
  entity.soldierModel = null;
  entity.soldierModelSource = null;
  entity.soldierFacingRoot = null;
  entity.weaponMount = null;
  entity.weaponMuzzle = null;
  entity.anim = null;
  const model = cloneSkeleton(bundle.scene);
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.userData.sharedGeometry = true;
    obj.material = obj.material.clone();
    obj.userData.entity = entity;
  });
  const sourceBounds = bundle.sourceBounds;
  const height = sourceBounds ? sourceBounds.max.y - sourceBounds.min.y : 0;
  model.userData.normHeight = height;
  if (entity.modelAsset === 'marine.glb' && height > 0) {
    // Marine's file carries a model-space root scale; use pre-clone source bounds
    // because SkeletonUtils produces misleading bind-space bounds for this rig.
    const scale = IMPORTED_OPERATOR_HEIGHT / height;
    model.scale.setScalar(scale);
    model.position.set(-sourceBounds.getCenter(new THREE.Vector3()).x * scale,
      -sourceBounds.min.y * scale,
      -sourceBounds.getCenter(new THREE.Vector3()).z * scale);
  } else if (entity.modelAsset !== DEFAULT_MODEL_ASSET && height > 0) {
    const scale = IMPORTED_OPERATOR_HEIGHT / height;
    model.scale.setScalar(scale);
    model.position.set(-sourceBounds.getCenter(new THREE.Vector3()).x * scale,
      -sourceBounds.min.y * scale,
      -sourceBounds.getCenter(new THREE.Vector3()).z * scale);
  } else {
    const box = new THREE.Box3().setFromObject(model);
    const modelHeight = box.max.y - box.min.y;
    if (modelHeight > 0) model.scale.setScalar(AVATAR_HEIGHT / modelHeight);
    const scaled = new THREE.Box3().setFromObject(model);
    model.position.y -= scaled.min.y;
  }

  const facingRoot = new THREE.Group();
  facingRoot.name = 'soldier-facing-root';
  facingRoot.rotation.y = MODEL_FORWARD_YAW;
  facingRoot.add(model);
  entity.group.add(facingRoot);
  entity.soldierVisualRoot = facingRoot;
  entity.soldierFacingRoot = facingRoot;
  entity.soldierModel = model;
  entity.soldierModelSource = bundle.scene;

  let hand = null;
  model.traverse((obj) => {
    if (hand || !obj.isSkinnedMesh || !obj.skeleton) return;
    hand = obj.skeleton.bones.find((bone) => /(?:mixamorig)?RightHand$/i.test(bone.name.replace(/_\d+$/, '')));
  });
  hand ||= model.getObjectByName('mixamorig:RightHand')
    || model.getObjectByName('mixamorigRightHand')
    || model.getObjectByName('RightHand');
  if (hand) {
    entity.weaponMount = new THREE.Group();
    entity.weaponMount.name = 'held-weapon-mount';
    hand.add(entity.weaponMount);
    model.updateWorldMatrix(true, true);
    const modelScale = model.getWorldScale(new THREE.Vector3());
    const handScale = hand.getWorldScale(new THREE.Vector3());
    const armatureScale = handScale.x / Math.max(modelScale.x, 0.0001);
    if (armatureScale > 0.0001) entity.weaponMount.scale.setScalar(1 / armatureScale);
    attachAvatarWeapon(entity);
  }
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  const clips = entity.modelAsset === DEFAULT_MODEL_ASSET ? bundle.clips : (bundle.combatClips || bundle.clips || {});
  for (const [name, clip] of Object.entries(clips)) actions[name] = mixer.clipAction(clip);
  for (const [name, clip] of Object.entries(bundle.clips || {})) {
    if (!actions[name]) actions[name] = mixer.clipAction(clip);
  }
  entity.anim = { mixer, actions, current: null, desired: null, action: null };
  mixer.addEventListener('finished', ({ action: finished }) => {
    if (entity.anim.current !== finished || !entity.anim.action) return;
    if (entity.anim.actions.death === finished) {
      // Hold the last frame of the death clip on the corpse; pose/knockback are
      // cleared when the entity respawns (clearDeathPose).
      entity.anim.current = null;
      entity.anim.desired = null;
      entity.anim.action = null;
      return;
    }
    finished.fadeOut(0.12);
    entity.anim.current = null;
    entity.anim.desired = null;
    entity.anim.action = null;
  });
  entity.procMeshes.forEach((mesh) => { mesh.visible = false; });
  playClip(entity, 'idle', true, 0);
  mixer.update(1 / 60);

  // Bind-pose bounds miss this rig's animated proportions. Normalize its posed
  // skinned mesh from measured bounds, then align it with the gameplay root.
  if (entity.modelAsset === DEFAULT_MODEL_ASSET) {
    let posedBounds = getSkinnedWorldBounds(entity.group);
    const targetHeight = AVATAR_HEIGHT * (Math.abs(entity.group.scale.y) || 1);
    for (let pass = 0; pass < 3; pass++) {
      const posedHeight = posedBounds.max.y - posedBounds.min.y;
      if (!Number.isFinite(posedHeight) || posedHeight <= 0.001) break;
      const ratio = targetHeight / posedHeight;
      if (Math.abs(ratio - 1) < 0.001) break;
      model.scale.multiplyScalar(Math.sqrt(ratio));
      entity.group.updateWorldMatrix(true, true);
      posedBounds = getSkinnedWorldBounds(entity.group);
    }
    entity.group.updateWorldMatrix(true, true);
    posedBounds = getSkinnedWorldBounds(entity.group);
    if (!posedBounds.isEmpty()) {
      const parentScaleY = entity.group.scale.y || 1;
      model.position.y += (entity.group.position.y - posedBounds.min.y) / parentScaleY;
    }
  }
  model.userData.normHeight = AVATAR_HEIGHT;
  alignHeldWeapon(entity);
}

const DEFAULT_MODEL_ASSET = 'soldier.glb';

function createAvatar(name, color, kind, id, hp, weaponId = state.weaponId, charId = state.charId) {
  const group = new THREE.Group();
  const entity = {
    kind, id, name, hp, maxHp: hp, dead: false, respawnAt: 0, group, weaponId, weaponMount: null,
    weaponMuzzle: null, procWeaponMuzzle: null, tint: color, charId,
    modelAsset: characterById(charId).model || DEFAULT_MODEL_ASSET,
    nextTracer: 0, nextShot: 0
  };
  group.userData.entity = entity;

  const armour = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.2, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x151d27, roughness: 0.85 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.78, 0.36), armour);
  torso.position.y = 1.16;
  group.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 10, 8), armour);
  head.position.y = 1.76;
  group.add(head);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.1, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x05090d, emissive: color, emissiveIntensity: 0.7 })
  );
  visor.position.set(0, 1.78, -0.2);
  group.add(visor);

  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.78, 0.26), dark);
    leg.position.set(side * 0.17, 0.39, 0);
    group.add(leg);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.62, 0.2), armour);
    arm.position.set(side * 0.42, 1.18, -0.06);
    group.add(arm);
  }

  const gun = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.11, 0.62), dark);
  gun.position.set(0.32, 1.2, -0.4);
  group.add(gun);
  entity.procWeaponMuzzle = new THREE.Object3D();
  entity.procWeaponMuzzle.position.set(0.32, 1.2, -0.75);
  group.add(entity.procWeaponMuzzle);

  entity.procMeshes = [];
  group.traverse((obj) => {
    if (obj.isMesh) { obj.userData.entity = entity; entity.procMeshes.push(obj); }
  });

  if (characterModels.size) attachSoldierModel(entity);
  activeAvatars.add(entity);
  return entity;
}

function playClip(ent, name, loop = false, blend = 0.18) {
  const anim = ent && ent.anim;
  if (!anim || !anim.actions[name]) return;
  const next = anim.actions[name];
  if (anim.desired === name && loop) return;
  if (next === anim.current && !loop) return;
  next.reset();
  next.enabled = true;
  next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
  next.clampWhenFinished = !loop;
  next.timeScale = 1;
  next.fadeIn(blend).play();
  if (anim.current && anim.current !== next) anim.current.fadeOut(blend);
  anim.current = next;
  anim.desired = name;
  anim.action = loop ? null : name;
}

// How long a death clip takes to play at its current playback rate.
function deathClipMs(ent) {
  const action = ent && ent.anim && ent.anim.actions && ent.anim.actions.death;
  if (!action) return 1600;
  const rate = Math.max(0.4, Math.min(3, action.timeScale || 1));
  return (action.getClip().duration / rate) * 1000;
}

// Clears the held corpse pose and blast knockback when an entity comes back.
function clearDeathPose(ent) {
  const anim = ent && ent.anim;
  if (anim && anim.actions && anim.actions.death) {
    anim.actions.death.stop();
    anim.actions.death.paused = false;
  }
  if (ent) {
    ent.knock = null;
    if (ent.group) ent.group.rotation.x = 0;
  }
}

// Throws an entity away from a blast centre: horizontal shove + upward lift,
// then gravity/bounce until it settles. Works on corpses (thrown clear) and
// living bots (staggered back for a moment).
function flingEntity(ent, point, power = 0.6) {
  if (!ent || !ent.group) return;
  const pos = ent.group.position;
  let dx = pos.x - point.x;
  let dz = pos.z - point.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-3) { dx = 0; dz = 1; } else { dx /= len; dz /= len; }
  const strength = 6.5 + 4.5 * power;
  ent.knock = {
    vx: dx * strength, vz: dz * strength,
    vy: 3.2 + 2.6 * power, air: true, t: 0,
  };
}

// Integrates knockback for a bot, dead or alive. Called from updateBots.
function updateBotKnock(bot, dt) {
  const k = bot.knock;
  if (!k) return;
  const pos = bot.group.position;
  k.t += dt;
  pos.x += k.vx * dt;
  pos.z += k.vz * dt;
  const damp = Math.exp(-(k.air ? 1.1 : 5.2) * dt);
  k.vx *= damp;
  k.vz *= damp;
  const groundY = state.world ? state.world.floorAt(pos.x, pos.z, pos.y + 0.3) : 0;
  if (k.air) {
    k.vy -= 20 * dt;
    pos.y += k.vy * dt;
    if (pos.y <= groundY) {
      pos.y = groundY;
      if (k.vy < -3.0) {
        k.vy = -k.vy * 0.28;
        k.vx *= 0.5;
        k.vz *= 0.5;
      } else {
        k.vy = 0;
        k.air = false;
      }
    }
  } else {
    pos.y = groundY;
  }
  // The body leans back while airborne, then settles into the death pose.
  if (bot.dead) {
    bot.group.rotation.x = THREE.MathUtils.damp(bot.group.rotation.x, k.air ? 0.55 : 0, 6, dt);
  }
  const b = state.world && state.world.bounds;
  if (b) {
    pos.x = Math.max(b.minX + 0.7, Math.min(b.maxX - 0.7, pos.x));
    pos.z = Math.max(b.minZ + 0.7, Math.min(b.maxZ - 0.7, pos.z));
  }
  if (!k.air && Math.hypot(k.vx, k.vz) < 0.3 && k.t > 0.5) bot.knock = null;
}

function playHitReaction(ent, speed = 0) {
  const anim = ent && ent.anim;
  const name = speed > 0.1 && anim?.actions.hitwalk ? 'hitwalk' : 'hit';
  if (anim?.actions[name] === anim.current) {
    anim.current = null;
    anim.desired = null;
    anim.action = null;
  }
  playClip(ent, name, false, 0.08);
}

function updateLocomotion(ent, speed) {
  if (ent) ent.currentSpeed = speed;
  const anim = ent && ent.anim;
  if (!anim || anim.action) return;
  const moving = speed > 0.1;
  // This GLB has no standalone walk, sprint, or slide clip. Use its in-place
  // run cycle for movement and scale its playback rate to gameplay speed.
  const name = moving ? (anim.actions.run ? 'run' : (anim.actions.walk ? 'walk' : 'idle')) : 'idle';
  playClip(ent, name, true, 0.16);
  const action = anim.actions[name];
  if (action && moving) {
    // 7.8 units/s is the balanced operative's ordinary run speed. Scale the
    // available cycle from actual world speed so dash is visibly quicker.
    action.timeScale = THREE.MathUtils.clamp(speed / 7.8, 0.55, 2.25);
  }
}

async function loadSoldierModel() {
  const assets = modelAssets();
  await Promise.all(assets.map(async (asset) => {
    try {
      const gltf = await new GLTFLoader().loadAsync(`./models/${asset}?v=6`);
      const clips = {};
      for (const clip of gltf.animations) {
        const inPlace = clip.clone();
        // The GLB's Hips.position tracks contain baked forward travel; gameplay owns root motion.
        inPlace.tracks = inPlace.tracks.filter(track => !/Hips\.position$/i.test(track.name));
        clips[clip.name.toLowerCase()] = inPlace;
      }
      gltf.scene.updateWorldMatrix(true, true);
      const sourceBounds = new THREE.Box3().setFromObject(gltf.scene);
      characterModels.set(asset, { scene: gltf.scene, clips, sourceBounds, animations: gltf.animations });
      console.info(`Arena Ledger: ${asset} loaded with ${Object.keys(clips).length} clips`);
    } catch (err) {
      console.warn(`Arena Ledger: ${asset} unavailable.`, err);
    }
  }));
  if (!characterModels.size) {
    console.warn('Arena Ledger: character models unavailable, using procedural bodies.');
  }
  const scoutBundle = characterModels.get(DEFAULT_MODEL_ASSET);
  const heavyBundle = characterModels.get('operators/heavy.glb');
  if (scoutBundle && heavyBundle) {
    // The heavy ships its own motion set. Retargeting the scout's clips onto it
    // only exists as a fallback for a heavy model that carries no clips of its own.
    const essential = ['idle', 'run', 'shoot', 'reload', 'death'];
    const needsRetarget = !heavyBundle.clips || essential.some((name) => !heavyBundle.clips[name]);
    if (needsRetarget) {
      const bones = getSkinnedBoneMap(heavyBundle.scene);
      heavyBundle.combatClips = Object.fromEntries(Object.entries(scoutBundle.clips).map(([name, clip]) => [
        name, retargetClipToBones(clip, bones)
      ]));
    }
    const embeddedDance = heavyBundle.animations?.reduce((longest, clip) =>
      !longest || clip.duration > longest.duration ? clip : longest, null);
    if (embeddedDance) {
      menuDanceClip = embeddedDance.clone();
      menuDanceClip.name = 'macarena';
      menuDanceClip.tracks = menuDanceClip.tracks.filter((track) =>
        !/Hips\.(?:position|translation)$/i.test(track.name) && !/\.scale$/i.test(track.name));
    }
  }
  activeAvatars.forEach(attachSoldierModel);
  if (!state.started) createLobbyPreviews();
}

function colorFromId(id) {
  let hash = 0;
  for (let i = 0; i < String(id).length; i++) hash = (Math.imul(hash, 31) + String(id).charCodeAt(i)) >>> 0;
  const palette = [0x45d7ff, 0xff845d, 0x5ee08a, 0xc792ff, 0xffc857, 0x6fa8ff];
  return palette[hash % palette.length];
}

function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry && !o.userData.sharedGeometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => m.dispose());
    }
  });
}

function buildLobbyStage() {
  lobbyScene.add(new THREE.HemisphereLight(0xfff6e6, 0xc9ac8a, 2));
  const key = new THREE.DirectionalLight(0xfff0d9, 2.9);
  key.position.set(-3.5, 5, 6);
  const fill = new THREE.DirectionalLight(0xeaf2ff, 1.15);
  fill.position.set(4, 2, 5);
  const rim = new THREE.DirectionalLight(0xffddac, 2.5);
  rim.position.set(4, 4, -4);
  lobbyScene.add(key, fill, rim);
  lobbyAccentLight = new THREE.PointLight(0xffd6ab, 5, 11, 2);
  lobbyAccentLight.position.set(0, 1.8, 1.3);
  lobbyScene.add(lobbyAccentLight);

  [-1.68, 0, 1.68].forEach((x, index) => {
    const podium = new THREE.Mesh(
      new THREE.CylinderGeometry(index === 1 ? 0.78 : 0.68, index === 1 ? 0.84 : 0.74, 0.18, 48),
      new THREE.MeshStandardMaterial({ color: 0x5f4737, roughness: 0.53, metalness: 0.22 })
    );
    podium.position.set(x, 0, 0.05);
    lobbyScene.add(podium);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(index === 1 ? 0.72 : 0.62, 0.018, 7, 64),
      new THREE.MeshBasicMaterial({ color: 0xe3b273, transparent: true, opacity: index === 1 ? 0.9 : 0.6 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, 0.098, 0.05);
    lobbyScene.add(ring);
  });
}
function clearLobbyPreviews() {
  lobbyPreviews.forEach((entity) => {
    stopEntitySounds(entity);
    activeAvatars.delete(entity);
    lobbyScene.remove(entity.group);
    disposeObject(entity.group);
  });
  lobbyPreviews.length = 0;
}
function createLobbyPreviews() {
  clearLobbyPreviews();
  CHARACTERS.forEach((character) => {
    const entity = createAvatar(character.name, character.color, 'lobby', 'lobby-' + character.id, character.hp, 'carbine', character.id);
    entity.group.position.set(0, 0.1, 0.05);
    entity.group.rotation.y = Math.PI;
    if (entity.charId === 'heavy') startLobbyDance(entity);
    lobbyScene.add(entity.group);
    lobbyPreviews.push(entity);
  });
  updateLobbyPreviewLayout();
}
function startLobbyDance(entity) {
  if (!menuDanceClip || !entity?.anim?.mixer || !entity.soldierModel) return;
  const clip = menuDanceClip.clone();
  clip.tracks = clip.tracks.filter((track) => {
    const target = track.name.slice(0, track.name.lastIndexOf('.'));
    return !!entity.soldierModel.getObjectByName(target);
  });
  if (!clip.tracks.length) return;
  entity.anim.actions.macarena = entity.anim.mixer.clipAction(clip);
  playClip(entity, 'macarena', true, 0.12);
}
function updateLobbyPreviewLayout() {
  if (!lobbyPreviews.length) return;
  const selectedIndex = Math.max(0, CHARACTERS.findIndex((character) => character.id === state.charId));
  const selected = lobbyPreviews.find((entity) => entity.id === 'lobby-' + state.charId);
  if (selected) {
    selected.group.position.x = THREE.MathUtils.lerp(selected.group.position.x, 0, 0.18);
    selected.group.position.z = -0.16;
    selected.group.scale.setScalar(1.06);
  }
  lobbyPreviews.forEach((entity, index) => {
    if (index === selectedIndex) return;
    const isNext = (index - selectedIndex + CHARACTERS.length) % CHARACTERS.length === 1;
    const x = isNext ? 1.72 : -1.72;
    entity.group.position.x = THREE.MathUtils.lerp(entity.group.position.x, x, 0.18);
    entity.group.position.z = 0.17;
    entity.group.scale.setScalar(0.91);
  });
}

function frameLobbyPodium() {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const { left, top, width, height } = lobbyPodium.getBoundingClientRect();
  if (!width || !height) {
    lobbyCamera.aspect = viewportWidth / viewportHeight;
    lobbyCamera.zoom = 1;
    lobbyCamera.clearViewOffset();
    return;
  }

  const frameHeight = Math.min(width / 0.91, height / 0.57);
  const centerY = top + height / 2;
  const centerX = left + width / 2;
  lobbyBackground.style.setProperty('--operator-x', `${centerX}px`);
  lobbyBackground.style.setProperty('--operator-y', `${centerY}px`);
  lobbyBackground.style.setProperty('--operator-width', `${frameHeight * 0.92}px`);
  lobbyBackground.style.setProperty('--operator-height', `${frameHeight * 0.52}px`);
  lobbyCamera.zoom = frameHeight / viewportHeight;
  lobbyCamera.setViewOffset(
    viewportWidth, viewportHeight,
    viewportWidth / 2 - centerX, viewportHeight / 2 - centerY,
    viewportWidth, viewportHeight
  );
}

/* ------------------------------- world setup ------------------------------ */
// Spawn positions are derived from the map geometry: a grid over the bounds
// with anything blocked (or within a stride of a wall/crate) removed. Picking
// randomly from the survivors, far from everyone already standing, is what
// stops a room full of players materialising on the same two squares.
function spawnCandidates() {
  if (state.spawnPool) return state.spawnPool;
  const world = state.world;
  const pts = [];
  if (world) {
    const b = world.bounds;
    const step = 5;
    for (let x = b.minX + 4; x <= b.maxX - 4; x += step) {
      for (let z = b.minZ + 4; z <= b.maxZ - 4; z += step) {
        const y = world.floorAt(x, z, -Infinity);
        if (world.waterLevel != null && world.waterLevel - y > 0.08) continue; // keep spawns on dry land
        if (world.blocked(x, z, y + 0.05, 1.0, 1.8)) continue;
        // Keep a stride of clearance so nobody spawns wedged against a wall.
        if (world.blocked(x + 1.2, z, y + 0.05, 1.0, 1.8) || world.blocked(x - 1.2, z, y + 0.05, 1.0, 1.8) ||
            world.blocked(x, z + 1.2, y + 0.05, 1.0, 1.8) || world.blocked(x, z - 1.2, y + 0.05, 1.0, 1.8)) continue;
        pts.push(new THREE.Vector3(x, y, z));
      }
    }
    for (const s of [...world.playerSpawns, ...world.botSpawns]) {
      const y = world.floorAt(s.x, s.z, -Infinity);
      pts.push(new THREE.Vector3(s.x, y, s.z));
    }
  }
  state.spawnPool = pts;
  return pts;
}

function pickSpawnSpot(occupied = [], minSpacing = 7) {
  const pool = spawnCandidates();
  if (!pool.length) return (state.world?.playerSpawns?.[0] || new THREE.Vector3(0, 0, 0)).clone();
  const gap = (p) => {
    let best = Infinity;
    for (const o of occupied) best = Math.min(best, Math.hypot(o.x - p.x, o.z - p.z));
    return best;
  };
  const clear = occupied.length ? pool.filter(p => gap(p) >= minSpacing) : pool;
  if (clear.length) return clear[Math.floor(Math.random() * clear.length)].clone();
  // The room is crowded: take the roomiest spot left.
  return pool.reduce((best, p) => (gap(p) > gap(best) ? p : best), pool[0]).clone();
}

function resetPlayer() {
  clearDeathPose(state.playerAvatar);
  const char = characterById(state.charId);
  state.maxHp = char.hp;
  state.hp = char.hp;
  state.dead = false;
  state.autoRespawn = false;
  state.respawnAt = 0;
  state.lastHitBy = null;
  referee.sendRespawn();
  state.hitDirectionTimer = 0;
  state.velY = 0;
  state.grounded = true;
  state.eyeHeight = EYE;
  state.crouching = false;
  state.slideTimer = 0;
  state.slideSpeed = 0;
  state.dashTimer = 0;
  state.dashCooldown = 0;
  const occupied = [];
  for (const bot of state.bots) if (!bot.dead) occupied.push(bot.group.position);
  for (const remote of state.remotes.values()) if (!remote.dead) occupied.push(remote.group.position);
  const sp = pickSpawnSpot(occupied);
  state.pos.set(sp.x, state.world.floorAt(sp.x, sp.z, -Infinity) + state.eyeHeight, sp.z);
  state.yaw = Math.atan2(sp.x, sp.z); // face the middle of the arena
  state.pitch = 0;
  state.ammo = weaponById(state.weaponId).magazine;
  state.reloading = 0;
  state.nextFire = performance.now() + 200;
  setLauncherWarhead(true);
  updateFollowCamera(0, true);
}

function clampViewPitch(pitch) {
  return state.thirdPerson
    ? THREE.MathUtils.clamp(pitch, -Math.PI / 3, Math.PI * 50 / 180)
    : THREE.MathUtils.clamp(pitch, -1.45, 1.45);
}

function updateFollowCamera(dt, snap = false) {
  camera.rotation.set(state.pitch, state.yaw, 0);
  const ads = state.adsAmount || 0;
  const weapon = weaponById(state.weaponId);
  const baseFov = 76;
  const adsFov = weapon.id === 'sniper' ? 20 : 50;
  const fov = baseFov + (adsFov - baseFov) * ads;
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  if (state.thirdPerson && state.world) {
    const { bounds, colliders, groundHeight } = state.world;
    const offset = followRay.direction;
    // Rotate the boom in pitch and yaw while keeping the shoulder offset lateral.
    // Aiming tightens the shoulder offset and pulls the camera toward the head.
    offset.set(1.15 * (1 - ads), 0, 4.5 * (1 - ads)).applyEuler(camera.rotation);
    offset.y += 0.65 * (1 - ads);
    let permittedDistance = offset.length();
    offset.normalize();
    followRay.origin.copy(state.pos);
    followBox.min.set(bounds.minX + CAMERA_CLEARANCE, groundHeight + CAMERA_CLEARANCE, bounds.minZ + CAMERA_CLEARANCE);
    followBox.max.set(bounds.maxX - CAMERA_CLEARANCE, Infinity, bounds.maxZ - CAMERA_CLEARANCE);
    if (followRay.intersectBox(followBox, followHit)) {
      permittedDistance = Math.min(permittedDistance, followHit.distanceTo(state.pos));
    }

    for (const collider of colliders) {
      followBox.copy(collider).expandByScalar(CAMERA_CLEARANCE);
      const startsInClearance = followBox.containsPoint(state.pos);
      if (startsInClearance) followBox.copy(collider);
      if (!followRay.intersectBox(followBox, followHit)) continue;
      const hitDistance = followBox.containsPoint(state.pos) ? 0 : followHit.distanceTo(state.pos);
      const safeDistance = startsInClearance ? Math.max(0, hitDistance - CAMERA_CLEARANCE) : hitDistance;
      permittedDistance = Math.min(permittedDistance, safeDistance);
    }

    // Retract immediately. Ease only the outward motion so smoothing cannot cross cover.
    followDistance = snap || permittedDistance < followDistance
      ? permittedDistance
      : THREE.MathUtils.damp(followDistance, permittedDistance, 9, dt);
    camera.position.copy(state.pos).addScaledVector(offset, followDistance);
  } else {
    camera.position.copy(state.pos);
  }
  // While aiming, the head would sit between the camera and the crosshair.
  if (state.playerAvatar) state.playerAvatar.group.visible = state.thirdPerson && followDistance > 1.35 && ads < 0.25;
}

function setBotDestination(bot, target) {
  const groundY = state.world.groundHeight ?? 0;
  bot.waypoint.copy(target);
  bot.path = findWalkablePath(state.world, bot.group.position, target, {
    feet: groundY,
    radius: 0.32,
    height: 1.8
  });
  bot.pathIndex = 0;
  bot.stuckFor = 0;
}

function chooseBotWaypoint(bot) {
  const groundY = state.world.groundHeight ?? 0;
  const spawns = state.world.botSpawns.length
    ? state.world.botSpawns
    : [new THREE.Vector3(8, groundY, 8)];
  const options = spawns.filter(spot => spot.distanceToSquared(bot.group.position) > 4);
  const pool = options.length ? options : spawns;
  setBotDestination(bot, pool[Math.floor(Math.random() * pool.length)]);
}

function spawnBots(count) {
  const spots = state.world.botSpawns.length ? state.world.botSpawns : [new THREE.Vector3(8, 0, 8)];
  const names = ['ROOK', 'VIPER', 'GHOST', 'ECHO', 'ONYX'];
  // Spread the bots over the arena, each picked away from the player and the
  // bots already placed, instead of walking them out of the same doorway.
  const taken = [];
  if (state.started) taken.push(new THREE.Vector3(state.pos.x, 0, state.pos.z));
  for (const remote of state.remotes.values()) taken.push(remote.group.position);
  for (let i = 0; i < count; i++) {
    const spot = pickSpawnSpot(taken, 8);
    taken.push(spot);
    const botWeapons = WEAPONS.filter((weapon) => weapon.modelAsset).map((weapon) => weapon.id);
    const botChar = CHARACTERS[i % CHARACTERS.length];
    const bot = createAvatar(names[i % names.length], botChar.color, 'bot', `bot-${i}`, botChar.hp,
      botWeapons[i % botWeapons.length] || 'carbine', botChar.id);
    bot.group.position.copy(spot);
    bot.spawn = spot.clone();
    bot.group.position.y = bot.spawn.y = state.world.groundHeight ?? 0;
    bot.waypoint = new THREE.Vector3();
    bot.speed = 2.5 + i * 0.28;
    bot.path = [];
    bot.pathIndex = 0;
    bot.stuckFor = 0;
    setBotDestination(bot, spots[(i + 2) % spots.length]);
    bot.nextShot = performance.now() + 1800 + i * 450;
    const botGun = weaponById(bot.weaponId);
    bot.ammo = botGun.magazine;
    bot.reserve = botGun.magazine * START_SPARE_MAGAZINES;
    scene.add(bot.group);
    state.bots.push(bot);
  }
}

function setupWorld(mapId) {
  cancelGrenadeCook();
  clearProjectiles();
  clearGrenades();
  clearPickups();
  vfx.clear();
  if (state.world) state.world.dispose();
  if (state.playerAvatar) {
    stopEntitySounds(state.playerAvatar);
    activeAvatars.delete(state.playerAvatar);
    scene.remove(state.playerAvatar.group);
    disposeObject(state.playerAvatar.group);
    state.playerAvatar = null;
  }
  state.bots.forEach((bot) => { stopEntitySounds(bot); activeAvatars.delete(bot); scene.remove(bot.group); disposeObject(bot.group); });
  state.bots.length = 0;
  state.remotes.forEach((r) => { stopEntitySounds(r); activeAvatars.delete(r); scene.remove(r.group); disposeObject(r.group); });
  state.remotes.clear();
  state.world = getMap(mapId).build(scene, { vfx });
  state.spawnPool = null;
  resetPlayer();
  const character = characterById(state.charId);
  state.playerAvatar = createAvatar(state.callsign, character.color, 'local', myId, character.hp, state.weaponId);
  state.playerAvatar.group.visible = state.thirdPerson;
  scene.add(state.playerAvatar.group);
  spawnBots(state.onlineMatch ? 0 : 4);
  $('hud-map').textContent = getMap(mapId).name;
}

/* --------------------------- weapons and shooting ------------------------- */
function buildViewModel() {
  if (viewModel) { viewScene.remove(viewModel); disposeObject(viewModel); }
  const w = weaponById(state.weaponId);
  viewModel = new THREE.Group();
  const assembly = createWeaponAssembly(state.weaponId);
  viewModel.add(assembly);
  viewModel.userData.warhead = assembly.userData.warhead || null;
  // Measure the model at the origin so ADS can line the top rail / bore axis
  // up with the view centre in view-space.
  viewModel.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(assembly);
  const muzzle = assembly.userData.muzzlePoint;
  const bore = muzzle ? muzzle.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, bounds.max.y - 0.04, 0);
  muzzleFlash = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.13, 0),
    new THREE.MeshBasicMaterial({ color: 0xffe4a0, transparent: true, opacity: 0.95, depthWrite: false })
  );
  muzzleFlash.position.set(0, 0.015, -(w.visualLength || 0.95) * 0.7);
  muzzleFlash.visible = false;
  viewModel.add(muzzleFlash);
  muzzleLight = new THREE.PointLight(0xffd27a, 0, 2.5);
  muzzleLight.position.copy(muzzleFlash.position);
  viewModel.add(muzzleLight);
  viewModel.position.set(0.29, -0.25, -0.56);
  viewModel.visible = false;
  viewScene.add(viewModel);
  // ADS sight picture: no extra sight geometry — the gun itself is centred on
  // the view axis with its top rail just under the reticle dot, so the barrel
  // runs straight down the middle of the screen toward the dot.
  viewModel.userData.hipPose = { x: 0.29, y: -0.25, z: -0.56 };
  viewModel.userData.bounds = { min: bounds.min.toArray(), max: bounds.max.toArray(), bore: bore.toArray() };
  if (w.id === 'launcher') {
    // Shoulder-carried side view: the launcher sits to the right and below the
    // sight line, angled in so the tube's flank shows and its muzzle converges
    // on the reticle — much more natural than staring straight down the rear.
    // Tucked into the lower-right like the old launcher: rear near the camera,
    // tube mostly pointing forward with only a slight inward cant, so the
    // visible launcher stays in the corner and the warhead tip sits right of
    // and below the reticle instead of crossing the middle of the screen.
    viewModel.userData.adsPose = {
      x: 0.72, y: -0.25, z: -0.86, rx: 0.045, ry: 0.05
    };
  } else {
    viewModel.userData.adsPose = { x: -bore.x, y: -bounds.max.y - 0.014, z: -0.46 - bounds.max.z, rx: 0, ry: 0 };
  }
}

/* ------------------------------- minimap ---------------------------------- */
const MINIMAP_SIZE = 168;
const MINIMAP_RANGE = 22;
const minimapCanvas = $('minimap-canvas');
const minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
let minimapLayer = null;
let minimapLayerMap = '';
let minimapView = null;

function setupMinimapCanvas() {
  if (!minimapCanvas || !minimapCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  minimapCanvas.width = Math.round(MINIMAP_SIZE * dpr);
  minimapCanvas.height = Math.round(MINIMAP_SIZE * dpr);
  minimapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  minimapLayer = null;
}

function buildMinimapLayer() {
  const world = state.world;
  if (!world || !world.bounds) return;
  const b = world.bounds;
  const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) || 1;
  const scale = (MINIMAP_SIZE - 22) / span;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  minimapView = { scale, cx, cz };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const layer = document.createElement('canvas');
  layer.width = Math.round(MINIMAP_SIZE * dpr);
  layer.height = Math.round(MINIMAP_SIZE * dpr);
  const g = layer.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const mx = (wx) => (wx - cx) * scale + MINIMAP_SIZE / 2;
  const my = (wz) => (wz - cz) * scale + MINIMAP_SIZE / 2;
  const fx = mx(b.minX), fy = my(b.minZ);
  const fw = (b.maxX - b.minX) * scale, fh = (b.maxZ - b.minZ) * scale;
  g.fillStyle = 'rgba(13, 19, 26, .94)';
  g.strokeStyle = 'rgba(120, 217, 232, .42)';
  g.lineWidth = 1.25;
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(fx, fy, fw, fh, 6);
  else g.rect(fx, fy, fw, fh);
  g.fill();
  g.stroke();
  g.save();
  g.beginPath();
  g.rect(fx, fy, fw, fh);
  g.clip();
  g.strokeStyle = 'rgba(120, 217, 232, .07)';
  g.lineWidth = 1;
  for (let gx = Math.ceil(b.minX / 10) * 10; gx < b.maxX; gx += 10) {
    g.beginPath(); g.moveTo(mx(gx), fy); g.lineTo(mx(gx), fy + fh); g.stroke();
  }
  for (let gz = Math.ceil(b.minZ / 10) * 10; gz < b.maxZ; gz += 10) {
    g.beginPath(); g.moveTo(fx, my(gz)); g.lineTo(fx + fw, my(gz)); g.stroke();
  }
  for (const box of world.colliders || []) {
    if (box.max.x <= b.minX || box.min.x >= b.maxX || box.max.z <= b.minZ || box.min.z >= b.maxZ) continue;
    const height = box.max.y - box.min.y;
    if (height < 0.25) continue;
    g.fillStyle = height > 2.2 ? 'rgba(142, 170, 190, .6)' : 'rgba(112, 138, 156, .42)';
    if (box.oriented) {
      const o = box.oriented;
      const bw = Math.max(1.4, o.hx * 2 * scale);
      const bh = Math.max(1.4, o.hz * 2 * scale);
      g.save();
      g.translate(mx(o.cx), my(o.cz));
      g.rotate(-(o.angle || 0));
      g.fillRect(-bw / 2, -bh / 2, bw, bh);
      g.restore();
    } else if (box.ellipse) {
      const e = box.ellipse;
      g.save();
      g.translate(mx(e.cx), my(e.cz));
      g.rotate(-(e.angle || Math.atan2(e.sin, e.cos)));
      g.beginPath();
      g.ellipse(0, 0, Math.max(1.2, e.rx * scale), Math.max(1.2, e.rz * scale), 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    } else if (box.circle) {
      const r = Math.max(0.7, box.circle.r * scale);
      g.beginPath();
      g.arc(mx(box.circle.cx), my(box.circle.cz), r, 0, Math.PI * 2);
      g.fill();
    } else {
      const bw = Math.max(1.4, (box.max.x - box.min.x) * scale);
      const bh = Math.max(1.4, (box.max.z - box.min.z) * scale);
      g.fillRect(mx(box.min.x), my(box.min.z), bw, bh);
    }
  }
  g.restore();
  // compass N (world -Z is up on the canvas)
  g.fillStyle = 'rgba(190, 214, 224, .75)';
  g.font = '700 8px sans-serif';
  g.textAlign = 'center';
  g.fillText('N', MINIMAP_SIZE / 2, 11);
  minimapLayer = layer;
  minimapLayerMap = state.mapId;
}

function drawMinimap() {
  if (!minimapCtx || !state.started) return;
  if (!minimapLayer || minimapLayerMap !== state.mapId) buildMinimapLayer();
  if (!minimapLayer || !minimapView) return;
  const ctx = minimapCtx;
  const { scale, cx, cz } = minimapView;
  const mx = (wx) => (wx - cx) * scale + MINIMAP_SIZE / 2;
  const my = (wz) => (wz - cz) * scale + MINIMAP_SIZE / 2;
  ctx.clearRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);
  ctx.drawImage(minimapLayer, 0, 0, MINIMAP_SIZE, MINIMAP_SIZE);
  for (const pickup of state.pickups) {
    if (pickup.kind === 'medkit') {
      ctx.fillStyle = 'rgba(94, 255, 150, .95)';
      ctx.beginPath();
      ctx.arc(mx(pickup.pos.x), my(pickup.pos.z), 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(20, 40, 26, .95)';
      ctx.fillRect(mx(pickup.pos.x) - 1.5, my(pickup.pos.z) - 0.45, 3, 0.9);
      ctx.fillRect(mx(pickup.pos.x) - 0.45, my(pickup.pos.z) - 1.5, 0.9, 3);
    } else {
      ctx.fillStyle = 'rgba(255, 209, 102, .92)';
      ctx.beginPath();
      ctx.arc(mx(pickup.pos.x), my(pickup.pos.z), 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const marks = [];
  for (const bot of state.bots) if (!bot.dead) marks.push(bot.group.position);
  for (const remote of state.remotes.values()) if (!remote.dead && remote.group) marks.push(remote.group.position);
  ctx.fillStyle = '#ff5a6a';
  ctx.shadowColor = 'rgba(255, 90, 106, .9)';
  ctx.shadowBlur = 6;
  for (const pos of marks) {
    if (Math.hypot(pos.x - state.pos.x, pos.z - state.pos.z) > MINIMAP_RANGE) continue;
    ctx.beginPath();
    ctx.arc(mx(pos.x), my(pos.z), 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  // player chevron, rotated so forward points ahead (-Z is up)
  const angle = Math.atan2(-Math.sin(state.yaw), Math.cos(state.yaw));
  ctx.save();
  ctx.translate(mx(state.pos.x), my(state.pos.z));
  ctx.rotate(angle);
  ctx.fillStyle = '#d8ff44';
  ctx.shadowColor = 'rgba(216, 255, 68, .95)';
  ctx.shadowBlur = 8;
  ctx.beginPath();
  ctx.moveTo(0, -6.4);
  ctx.lineTo(4.8, 4.8);
  ctx.lineTo(0, 2.4);
  ctx.lineTo(-4.8, 4.8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.shadowBlur = 0;
}

function selectWeapon(id) {
  const w = weaponById(id);
  if (state.dead) return; // every weapon is available from the start
  // Mid-match weapons come from pickups on the ground now, not a loadout key.
  if (state.started) return;
  stopPlayerFireSound();
  state.weaponId = id;
  state.ammo = w.magazine;
  state.reserve = startingReserve(id);
  state.reloading = 0;
  state.nextFire = performance.now() + 180;
  if (state.playerAvatar) {
    state.playerAvatar.weaponId = id;
    attachAvatarWeapon(state.playerAvatar);
  }
  renderWeaponCards();
  if (state.started) {
    buildViewModel();
    addFeed('EQUIPPED ' + w.name);
  }
}

function startReload() {
  const w = weaponById(state.weaponId);
  if (!state.started || state.dead || state.reloading > 0 || state.ammo >= w.magazine || state.reserve <= 0) return;
  stopPlayerFireSound();
  state.reloading = w.reload;
  playSound('reload', state.playerAvatar, 0.72);
  if (state.playerAvatar) playClip(state.playerAvatar, state.playerSpeed > 0.1 ? 'reloadwalk' : 'reload');
}

function avatarTargets() {
  const targets = [];
  for (const bot of state.bots) if (!bot.dead && bot.group.visible) targets.push(bot.group);
  for (const remote of state.remotes.values()) if (remote.inMatch && !remote.dead && remote.group.visible) targets.push(remote.group);
  return targets;
}

function findEntity(obj) {
  let node = obj;
  while (node) {
    if (node.userData && node.userData.entity) return node.userData.entity;
    node = node.parent;
  }
  return null;
}

function spawnImpact(point, color) {
  vfx.impact(point, color);
}

function spawnExplosion(point, color) {
  vfx.explosion(point, color);
  playSoundAt('explosion', point, 0.95);
}

function avatarMuzzleWorld(entity) {
  const point = entity?.weaponMuzzle || entity?.procWeaponMuzzle;
  if (point) {
    point.updateWorldMatrix(true, false);
    return point.getWorldPosition(new THREE.Vector3());
  }
  return entity ? entity.group.position.clone().setY(1.25) : camera.position.clone();
}

// Flying rocket: same conical warhead shape as the launcher's detachable front
// half, with a glowing hazard nose and tail fins, pointing along its velocity.
function buildRocketProjectile() {
  const tpl = launcherWarheadTemplate;
  if (tpl) {
    // Same geometry as the launcher's detachable front half, centred on its own
    // bounds, turned so the warhead's +X nose points to -Z, and scaled to match.
    const holder = new THREE.Group();
    const scaled = new THREE.Group();
    scaled.scale.setScalar(tpl.scale);
    const turned = new THREE.Group();
    turned.rotation.y = Math.PI / 2; // +X -> -Z
    const piece = tpl.object.clone(true);
    piece.position.sub(tpl.center);
    piece.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.userData.sharedGeometry = true; // geometry stays owned by the cached GLB
      obj.castShadow = false;
      obj.receiveShadow = false;
      if (obj.material) {
        obj.material = obj.material.clone();
        if (obj.material.emissive) {
          obj.material.emissive.setHex(0x5a2410);
          obj.material.emissiveIntensity = 0.55;
        }
      }
    });
    turned.add(piece);
    scaled.add(turned);
    holder.add(scaled);
    // Nudge the visual centre up slightly so the rocket sits on the flight line.
    return holder;
  }
  const group = new THREE.Group();
  const olive = new THREE.MeshStandardMaterial({ color: 0x8b9a67, roughness: 0.7, metalness: 0.15, emissive: 0x1c2412, emissiveIntensity: 0.7 });
  const hazard = new THREE.MeshStandardMaterial({ color: 0xff7046, roughness: 0.5, metalness: 0.1, emissive: 0xc23a12, emissiveIntensity: 0.9 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xf0e2c4, roughness: 0.8, metalness: 0.05, emissive: 0x3a3020, emissiveIntensity: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x262d33, roughness: 0.5, metalness: 0.5 });
  const add = (geo, mat, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.z = z;
    m.rotation.x = rx;
    group.add(m);
    return m;
  };
  add(new THREE.CylinderGeometry(0.068, 0.068, 0.10, 8), olive, 0.02, Math.PI / 2);
  add(new THREE.CylinderGeometry(0.074, 0.074, 0.03, 8), cream, 0.075, Math.PI / 2);
  add(new THREE.ConeGeometry(0.07, 0.26, 8), hazard, -0.13, -Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.012, 0.09), dark);
    fin.position.set(Math.cos(a) * 0.085, Math.sin(a) * 0.085, 0.045);
    fin.rotation.z = a;
    group.add(fin);
  }
  return group;
}

// Shows/hides the launcher's front conical half on the first-person viewmodel
// and the local avatar. Hidden on fire (it leaves as the projectile), restored
// when a reload completes.
function setLauncherWarhead(visible) {
  if (weaponById(state.weaponId).id !== 'launcher') return;
  if (viewModel && viewModel.userData.warhead) viewModel.userData.warhead.visible = visible;
  const av = state.playerAvatar;
  if (av && av.weaponWarhead) av.weaponWarhead.visible = visible;
}

// For bots/remotes armed with the launcher: pop the warhead off when they fire
// and seat a fresh one after their reload delay.
function popEntityWarhead(entity, weapon) {
  if (!entity || !entity.weaponWarhead || weapon.id !== 'launcher') return;
  const warhead = entity.weaponWarhead;
  warhead.visible = false;
  setTimeout(() => { if (warhead.parent) warhead.visible = true; }, (weapon.reload || 2.6) * 1000 + 250);
}

function muzzleWorld() {
  if (state.thirdPerson) return avatarMuzzleWorld(state.playerAvatar);
  camera.updateMatrixWorld();
  const w = weaponById(state.weaponId);
  return camera.localToWorld(new THREE.Vector3(0.29, -0.24, -0.56 - (w.visualLength || 0.95) * 0.62));
}

function spawnProjectile(from, direction, weapon, options = {}) {
  if (!from || !direction || direction.lengthSq() < 1e-8) return null;
  const velocityDirection = direction.clone().normalize();
  const speed = options.speed || weapon.projectileSpeed || 110;
  const maxDistance = Math.max(0.1, options.range ?? weapon.range ?? 100);
  const radius = options.visualOnly ? 0.03 : (weapon.id === 'launcher' ? 0.06 : 0.045);
  const position = from.clone();
  let mesh;
  if (weapon.id === 'launcher') {
    mesh = buildRocketProjectile();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), velocityDirection);
  } else {
    mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 8, 6),
      new THREE.MeshBasicMaterial({ color: weapon.color, transparent: true, opacity: 0.96, depthWrite: false, toneMapped: false })
    );
  }
  mesh.position.copy(position);
  scene.add(mesh);

  const trailGeometry = new THREE.BufferGeometry().setFromPoints([
    position.clone().addScaledVector(velocityDirection, -0.7), position
  ]);
  const trail = new THREE.Line(trailGeometry, new THREE.LineBasicMaterial({
    color: weapon.color, transparent: true, opacity: 0.62, depthWrite: false, toneMapped: false
  }));
  scene.add(trail);

  const projectile = {
    mesh, trail, position, direction: velocityDirection, speed, remaining: maxDistance,
    ttl: maxDistance / speed + 0.2, radius, weapon, owner: options.owner || 'player',
    shooter: options.shooter || null, sourcePosition: position.clone(), targetPlayer: !!options.targetPlayer,
    visualOnly: !!options.visualOnly, damage: options.damage ?? weapon.damage
  };
  state.projectiles.push(projectile);
  return projectile;
}

function updateProjectileTrail(projectile) {
  projectile.mesh.position.copy(projectile.position);
  const positions = projectile.trail.geometry.attributes.position;
  const tail = projectile.position.clone().addScaledVector(projectile.direction, -0.7);
  positions.setXYZ(0, tail.x, tail.y, tail.z);
  positions.setXYZ(1, projectile.position.x, projectile.position.y, projectile.position.z);
  positions.needsUpdate = true;
  projectile.trail.geometry.computeBoundingSphere();
}

function disposeProjectile(projectile) {
  scene.remove(projectile.mesh, projectile.trail);
  projectile.mesh.traverse((obj) => {
    if (!obj.isMesh) return;
    if (!obj.userData.sharedGeometry) obj.geometry.dispose();
    if (!obj.userData.sharedMaterial) {
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) mat?.dispose?.();
    }
  });
  projectile.trail.geometry.dispose();
  projectile.trail.material.dispose();
}

function clearProjectiles() {
  for (const projectile of state.projectiles) disposeProjectile(projectile);
  state.projectiles.length = 0;
}

function projectilePlayerHit(start, end, projectileRadius) {
  if (state.dead || !state.started) return null;
  const feetY = state.pos.y - state.eyeHeight;
  const bodyHeight = state.crouching ? CROUCH_COLLIDER_HEIGHT : 1.8;
  const bodyRadius = 0.36;
  const coreHeight = Math.max(0, bodyHeight - bodyRadius * 2);
  const segment = new THREE.Line3(start, end);
  const centre = new THREE.Vector3(state.pos.x, feetY + bodyRadius, state.pos.z);
  const closest = new THREE.Vector3();
  const samples = Math.max(4, Math.ceil(coreHeight / 0.16));
  for (let i = 0; i <= samples; i++) {
    centre.y = feetY + bodyRadius + coreHeight * (i / samples);
    segment.closestPointToPoint(centre, true, closest);
    if (closest.distanceToSquared(centre) <= (bodyRadius + projectileRadius) ** 2) return closest.clone();
  }
  return null;
}

function updateProjectiles(dt) {
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const projectile = state.projectiles[i];
    projectile.ttl -= dt;
    const travel = Math.min(projectile.speed * dt, projectile.remaining);
    const end = projectile.position.clone().addScaledVector(projectile.direction, travel);
    let collision = null;

    if (!projectile.visualOnly && travel > 0) {
      const targets = state.world?.shootables ? state.world.shootables.slice() : [];
      if (projectile.owner === 'player') targets.push(...avatarTargets());
      if (targets.length) {
        raycaster.set(projectile.position, projectile.direction);
        raycaster.near = 0;
        raycaster.far = travel + projectile.radius;
        const hit = raycaster.intersectObjects(targets, true)[0];
        if (hit && hit.distance <= travel + projectile.radius) {
          collision = { kind: 'world-or-avatar', point: hit.point.clone(), object: hit.object, distance: hit.distance };
        }
      }

      if (projectile.targetPlayer) {
        const point = projectilePlayerHit(projectile.position, end, projectile.radius);
        if (point) {
          const distance = projectile.position.distanceTo(point);
          if (!collision || distance < collision.distance) collision = { kind: 'player', point, distance };
        }
      }
    }

    if (collision) {
      projectile.position.copy(collision.point);
      updateProjectileTrail(projectile);
      if (collision.kind === 'player') {
        applyPlayerDamage(projectile.damage, projectile.shooter, collision.point, projectile.sourcePosition);
      } else {
        const entity = findEntity(collision.object);
        if (entity && !entity.dead) {
          applyHit(entity, projectile.damage, projectile.weapon, collision.point);
          if (projectile.weapon.splash) explode(collision.point, projectile.weapon, entity);
        } else {
          spawnImpact(collision.point, projectile.weapon.color);
          if (!projectile.weapon.splash) {
            const nowMs = performance.now();
            if (nowMs - state.lastImpactSfxAt > 45) {
              state.lastImpactSfxAt = nowMs;
              playSoundAt('impact', collision.point, 0.38);
            }
          }
          if (projectile.weapon.splash) explode(collision.point, projectile.weapon);
        }
      }
      disposeProjectile(projectile);
      state.projectiles.splice(i, 1);
      continue;
    }

    projectile.position.copy(end);
    projectile.remaining -= travel;
    updateProjectileTrail(projectile);
    if (projectile.remaining <= 0 || projectile.ttl <= 0) {
      if (!projectile.visualOnly && projectile.owner === 'player' && projectile.weapon.splash) {
        explode(projectile.position, projectile.weapon);
      }
      disposeProjectile(projectile);
      state.projectiles.splice(i, 1);
    }
  }
}

function showHitDirection(sourcePosition) {
  if (sourcePosition) {
    const direction = sourcePosition.clone().sub(new THREE.Vector3(state.pos.x, state.pos.y, state.pos.z));
    direction.y = 0;
    if (direction.lengthSq() > 1e-6) {
      direction.normalize();
      const forward = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
      const right = new THREE.Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
      state.hitDirectionAngle = THREE.MathUtils.radToDeg(Math.atan2(direction.dot(right), direction.dot(forward)));
    }
  }
  state.hitDirectionTimer = 0.85;
}

function applyPlayerDamage(damage, shooter, point, sourcePosition = null) {
  if (state.dead || !state.started) return;
  state.hp = Math.max(0, state.hp - damage);
  state.hitSeq++;
  playSound('ouch', state.playerAvatar, 0.82);
  if (state.hp > 0) playHitReaction(state.playerAvatar, state.playerSpeed);
  state.damageFlash = Math.min(1, state.damageFlash + 0.45);
  state.lastHitBy = shooter?.id || null;
  showHitDirection(sourcePosition || shooter?.group?.position || null);
  const sourceName = shooter?.name || shooter?.id || 'RIVAL';
  addFeed(`${sourceName} ▸ YOU`, 'danger');
  if (point) spawnImpact(point, 0xff5866);
  if (state.hp <= 0) killPlayer();
}

function explode(point, weapon, excludedEntity = null) {
  spawnExplosion(point, weapon.color);
  const radius = weapon.splash || 0;
  if (!radius) return;
  let killed = 0;
  for (const ent of [...state.bots, ...state.remotes.values()]) {
    if (ent === excludedEntity || ent.dead || !ent.group.visible) continue;
    const centre = ent.group.position.clone().setY(1.1);
    const d = centre.distanceTo(point);
    if (d < radius) {
      const power = 1 - d / radius;
      applyHit(ent, weapon.damage * power, weapon, centre);
      if (ent.kind !== 'remote') flingEntity(ent, point, ent.dead ? Math.max(0.6, power) : power * 0.6);
      if (ent.dead) {
        killed += 1;
        vfx.skull(ent.group.position);
      }
    }
  }
  if (killed > 1) vfx.skull(point, 1.25);
}

function applyHit(ent, damage, weapon, point) {
  state.hitMarker = 1;
  playUiSound('hitmarker', 0.46);
  spawnImpact(point || ent.group.position.clone().setY(1.2), weapon.color);
  if (ent.kind === 'remote' && state.netReady) {
    const net = window.ArenaNet;
    if (net && typeof net.sendHit === 'function') {
      try { net.sendHit(ent.id, Math.round(damage), weapon.id); } catch (err) { /* network is optional */ }
    }
    referee.sendHit(ent.id, Math.round(damage), weapon.id);
    return; // the remote owner decides death and broadcasts it to the room
  }
  playSound('ouch', ent, 0.8);
  ent.hp -= damage;
  if (ent.hp > 0) playHitReaction(ent, ent.currentSpeed || 0);
  if (ent.hp <= 0 && !ent.dead) registerKill(ent, weapon);
}

/* --------------------------------- grenades -------------------------------- */
// A thrown, fused grenade: an arc with gravity, a short bounce, then a wide
// blast using the same effects pipeline as the launcher's rounds.
const GRENADE = {
  fuse: 2.3,          // seconds from release to detonation
  speed: 11.5,        // forward launch speed (m/s)
  lift: 4.8,          // upward component of the launch
  gravity: 16,        // m/s^2
  radius: 7.5,        // blast radius (m)
  damage: 220,        // at the centre; falls to 35% at the rim
  minFalloff: 0.35,
  cooldown: 3000,     // ms between throws
  size: 0.13,
  holdFrame: 51,      // clip frame the wind-up freezes on while G is held
  holdTime: 51 / 30,  // 1.7 s of clip time (Blender frame N lands at t = N/30 in the GLB)
  // The right hand peaks forward at ~1.94 s of the 3.23 s toss clip (velocity
  // peaks ~1.82 s). Release the grenade at frame 56 while the arm is still
  // driving through the throw, then let the follow-through finish playing.
  releaseFrame: 56,
  releaseTime: 56 / 30,
  releaseRate: 1.6,   // playback rate after release keeps the follow-through snappy
};

function clearGrenades() {
  hideGrenadeAim();
  for (const g of state.grenades) {
    scene.remove(g.mesh);
    g.mesh.geometry.dispose();
    g.mesh.material.dispose();
  }
  state.grenades.length = 0;
}

function cancelGrenadeCook() {
  const cook = state.grenadeCook;
  state.grenadeCook = null;
  if (cook && cook.action) cook.action.paused = false;
}

// Hold G to wind up the throw: the toss clip plays to frame 51 and freezes
// there for as long as the key is down. Releasing lets the clip play on and the
// grenade leaves the hand at frame 56 (mid throw, before the follow-through
// finishes) so it flies while the animation completes (updateGrenadeCook).
function startGrenadeCook(now = performance.now()) {
  if (!state.started || !state.world || state.dead || state.roundEnded) return false;
  if (state.grenadeCook) return true;
  if (now < state.grenadeReadyAt) return false;
  const avatar = state.playerAvatar;
  if (!avatar) return false;
  playClip(avatar, 'toss');
  const action = avatar.anim.current;
  if (!action) return false;
  action.paused = false;
  action.timeScale = 1;
  state.grenadeCook = {
    action, phase: 'windup', holdTime: GRENADE.holdTime, releaseTime: GRENADE.releaseTime, dur: action.getClip().duration
  };
  return true;
}

function releaseGrenadeCook() {
  const cook = state.grenadeCook;
  if (!cook) return false;
  if (cook.phase === 'held' || cook.phase === 'windup') {
    cook.action.paused = false;
    cook.action.timeScale = GRENADE.releaseRate;
    cook.phase = 'release';
  }
  return true;
}

function updateGrenadeCook() {
  const cook = state.grenadeCook;
  if (!cook) return;
  const anim = state.playerAvatar?.anim;
  const action = cook.action;
  if (!anim || anim.current !== action) {
    // The mixer clears `current` when the clip finishes, but a hit reaction
    // also replaces it mid-clip. Only a clip that reached the release point
    // (or its very end, as a safety net) throws.
    const releaseAt = cook.releaseTime ?? cook.dur - 0.05;
    if (cook.phase === 'release' && action.time >= Math.min(releaseAt, cook.dur - 0.03)) finishGrenadeThrow();
    else cancelGrenadeCook();
    return;
  }
  if (cook.phase === 'windup') {
    if (action.time >= cook.holdTime) {
      action.time = cook.holdTime;
      action.paused = true;
      cook.phase = 'held';
    }
  } else if (cook.phase === 'release') {
    // Throw at the release frame, not at the clip's end: the arm is still
    // swinging through its completion while the grenade is already in flight.
    if (action.time >= (cook.releaseTime ?? cook.dur - 0.02)) finishGrenadeThrow();
  }
}

function finishGrenadeThrow() {
  const cook = state.grenadeCook;
  state.grenadeCook = null;
  // Leave the toss action running: the follow-through finishes on its own and
  // locomotion resumes when the mixer fires 'finished'.
  if (cook && cook.action) cook.action.paused = false;
  state.grenadeReadyAt = performance.now() + GRENADE.cooldown;
  spawnGrenade();
}

// Throw power depends on the operator: the scout lobs furthest, the heavy is
// short and heavy-handed.
function grenadePower() {
  const character = characterById(state.charId);
  return Number(character.throwPower) || 1;
}

function grenadeLaunch() {
  camera.updateMatrixWorld();
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  // Release from just in front of the chest so the arc clears the player's own body.
  const origin = state.pos.clone().addScaledVector(dir, 0.55);
  origin.y -= 0.25;
  const power = grenadePower();
  const velocity = dir.clone().multiplyScalar(GRENADE.speed * power)
    .add(new THREE.Vector3(0, GRENADE.lift * power, 0));
  return { origin, velocity, power };
}

/* Aiming arc: dotted parabola that mirrors the grenade's flight while G is
   held, ending in a ring on the landing spot. */
const grenadeAim = { line: null, dots: null, ring: null, points: 56 };

function ensureGrenadeAim() {
  if (grenadeAim.line) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(grenadeAim.points * 3), 3));
  grenadeAim.line = new THREE.Line(geometry, new THREE.LineDashedMaterial({
    color: 0xd8ff44, dashSize: 0.42, gapSize: 0.26, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false
  }));
  grenadeAim.line.frustumCulled = false;
  grenadeAim.line.visible = false;
  scene.add(grenadeAim.line);
  // The dotted markers share the line's geometry so both follow the same path.
  grenadeAim.dots = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xd8ff44, size: 0.16, sizeAttenuation: true, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false
  }));
  grenadeAim.dots.frustumCulled = false;
  grenadeAim.dots.visible = false;
  scene.add(grenadeAim.dots);
  grenadeAim.ring = new THREE.Mesh(
    new THREE.RingGeometry(0.46, 0.68, 32),
    new THREE.MeshBasicMaterial({ color: 0xd8ff44, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
  );
  grenadeAim.ring.rotation.x = -Math.PI / 2;
  grenadeAim.ring.visible = false;
  scene.add(grenadeAim.ring);
}

function hideGrenadeAim() {
  if (grenadeAim.line) grenadeAim.line.visible = false;
  if (grenadeAim.dots) grenadeAim.dots.visible = false;
  if (grenadeAim.ring) grenadeAim.ring.visible = false;
}

function updateGrenadeAim(now = performance.now()) {
  if (!state.grenadeCook || state.dead || !state.started || !state.world) { hideGrenadeAim(); return; }
  ensureGrenadeAim();
  const { origin, velocity, power } = grenadeLaunch();
  const color = 0xd8ff44;
  const pos = origin.clone();
  const vel = velocity.clone();
  const dt = 0.045;
  const positions = grenadeAim.line.geometry.attributes.position.array;
  let count = 0;
  let landed = null;
  for (let i = 0; i < grenadeAim.points; i++) {
    positions[count * 3] = pos.x;
    positions[count * 3 + 1] = pos.y;
    positions[count * 3 + 2] = pos.z;
    count++;
    vel.y -= GRENADE.gravity * dt;
    pos.addScaledVector(vel, dt);
    const restY = state.world.floorAt(pos.x, pos.z, pos.y) + GRENADE.size;
    if (pos.y <= restY && vel.y < 0 && count < grenadeAim.points) {
      positions[count * 3] = pos.x;
      positions[count * 3 + 1] = restY;
      positions[count * 3 + 2] = pos.z;
      count++;
      landed = pos.clone();
      landed.y = restY;
      break;
    }
  }
  grenadeAim.line.geometry.setDrawRange(0, count);
  grenadeAim.line.geometry.attributes.position.needsUpdate = true;
  grenadeAim.line.computeLineDistances();
  grenadeAim.line.material.color.setHex(color);
  grenadeAim.line.visible = true;
  if (grenadeAim.dots) {
    grenadeAim.dots.material.color.setHex(color);
    grenadeAim.dots.visible = true;
  }
  if (landed) {
    grenadeAim.ring.position.set(landed.x, landed.y + 0.05, landed.z);
    grenadeAim.ring.material.color.setHex(color);
    grenadeAim.ring.scale.setScalar(1 + Math.sin(now / 150) * 0.12 + (power - 1) * 0.5);
    grenadeAim.ring.visible = true;
  } else {
    grenadeAim.ring.visible = false;
  }
}

function spawnGrenade() {
  hideGrenadeAim();
  const { origin, velocity } = grenadeLaunch();

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(GRENADE.size, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0x33413a, roughness: 0.55, metalness: 0.55 })
  );
  mesh.position.copy(origin);
  const fuseRing = new THREE.Mesh(
    new THREE.TorusGeometry(GRENADE.size * 0.95, 0.022, 6, 14),
    new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false })
  );
  fuseRing.rotation.x = Math.PI / 2;
  mesh.add(fuseRing);
  scene.add(mesh);

  state.grenades.push({
    mesh,
    pos: origin.clone(),
    vel: velocity.clone(),
    spin: new THREE.Vector3(9 + Math.random() * 4, 4 + Math.random() * 3, 0),
    fuse: GRENADE.fuse,
    owner: myId,
  });

  addFeed('GRENADE OUT', 'gold');
}

function updateGrenades(dt) {
  for (let i = state.grenades.length - 1; i >= 0; i--) {
    const g = state.grenades[i];
    g.fuse -= dt;
    g.vel.y -= GRENADE.gravity * dt;
    const next = g.pos.clone().addScaledVector(g.vel, dt);

    // Ground contact: the map reports the floor at the grenade's own height,
    // so this also lets it land on crates and stair treads.
    const floor = state.world ? state.world.floorAt(next.x, next.z, g.pos.y) : 0;
    const restY = floor + GRENADE.size;
    if (next.y <= restY && g.vel.y < 0) {
      next.y = restY;
      g.vel.y = -g.vel.y * 0.32;
      g.vel.x *= 0.55;
      g.vel.z *= 0.55;
      if (Math.abs(g.vel.y) < 0.8) g.vel.set(0, 0, 0);
    }
    g.pos.copy(next);
    g.mesh.position.copy(g.pos);
    g.mesh.rotation.x += g.spin.x * dt;
    g.mesh.rotation.z += g.spin.z * dt;

    // The fuse band turns red-hot as it burns down.
    const heat = 1 - Math.max(0, Math.min(1, g.fuse / GRENADE.fuse));
    const ring = g.mesh.children[0];
    if (ring && ring.material) {
      ring.material.color.setRGB(1, 0.7 - 0.45 * heat, 0.25 - 0.2 * heat);
      ring.scale.setScalar(0.8 + 0.35 * heat + (heat > 0.8 ? 0.12 * Math.sin(heat * 90) : 0));
    }

    if (g.fuse <= 0) detonateGrenade(g, i);
  }
}

function detonateGrenade(g, index) {
  const point = g.pos.clone();
  scene.remove(g.mesh);
  g.mesh.geometry.dispose();
  g.mesh.material.dispose();
  state.grenades.splice(index, 1);

  const weapon = { id: 'grenade', name: 'GRENADE', color: 0xffa657, damage: GRENADE.damage, splash: GRENADE.radius, minFalloff: GRENADE.minFalloff };
  vfx.explosion(point, weapon.color);
  playSoundAt('explosion', point, 1.0);

  let killed = 0;
  for (const ent of [...state.bots, ...state.remotes.values()]) {
    if (ent.dead || !ent.group.visible) continue;
    // Measure against the chest and the feet so a blast at head height still
    // catches someone standing at the edge.
    const chest = ent.group.position.clone().setY(ent.group.position.y + 1.1);
    const feet = ent.group.position.clone();
    const d = Math.min(chest.distanceTo(point), feet.distanceTo(point));
    if (d >= weapon.splash) continue;
    const falloff = 1 - d / weapon.splash;
    const damage = weapon.damage * (weapon.minFalloff + (1 - weapon.minFalloff) * falloff);
    applyHit(ent, damage, weapon, chest);
    if (ent.kind !== 'remote') flingEntity(ent, point, ent.dead ? Math.max(0.65, falloff) : falloff * 0.65);
    if (ent.dead) {
      killed += 1;
      vfx.skull(ent.group.position);
    }
  }
  if (killed > 1) vfx.skull(point, 1.25);
  addFeed(killed ? `GRENADE ▸ ${killed} DOWN` : 'GRENADE DETONATED', killed ? 'gold' : '');
}

/* ------------------------------ ground weapons ----------------------------- */
// Loadout key switching is gone: instead specific weapons appear at random
// points as the match goes on and you pick one up by walking over it, provided
// your level (built from kill combos) meets the weapon's requirement.
const PICKUP = {
  interval: 15000, maxOnGround: 3, radius: 1.7, height: 0.95, firstDelay: 4000,
  medkitInterval: 12000, maxMedkits: 2, medRadius: 1.6, medHeal: 35, medHeight: 0.78,
};

function clearPickups() {
  for (const p of state.pickups) scene.remove(p.group);
  state.pickups.length = 0;
  state.pickupHint = '';
  state.nextPickupAt = 0;
  state.nextMedkitAt = 0;
}

function spawnWeaponPickup(now) {
  if (!state.world || state.pickups.length >= PICKUP.maxOnGround) return null;
  const takenIds = new Set(state.pickups.map(p => p.weaponId));
  const pool = WEAPONS.filter(w => !takenIds.has(w.id));
  if (!pool.length) return null;
  const weapon = pool[Math.floor(Math.random() * pool.length)];
  const occupied = state.pickups.map(p => p.pos);
  if (state.started) occupied.push(new THREE.Vector3(state.pos.x, 0, state.pos.z));
  for (const bot of state.bots) if (!bot.dead) occupied.push(bot.group.position);
  for (const remote of state.remotes.values()) if (!remote.dead) occupied.push(remote.group.position);
  const spot = pickSpawnSpot(occupied, 6);
  const floor = state.world.floorAt(spot.x, spot.z, -Infinity);

  const group = new THREE.Group();
  const model = createWeaponAssembly(weapon.id);
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 1.5 / Math.max(size.x, size.y, size.z, 0.001);
  model.scale.setScalar(scale);
  model.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
  group.add(model);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.6, 0.035, 8, 30),
    new THREE.MeshBasicMaterial({ color: weapon.color, toneMapped: false, transparent: true, opacity: 0.9 })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.72;
  group.add(ring);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 2.4, 6),
    new THREE.MeshBasicMaterial({ color: weapon.color, toneMapped: false, transparent: true, opacity: 0.3, depthWrite: false })
  );
  beam.position.y = 0.25;
  group.add(beam);
  group.position.set(spot.x, floor + PICKUP.height, spot.z);
  scene.add(group);

  const pickup = {
    kind: 'weapon',
    weaponId: weapon.id,
    group,
    pos: new THREE.Vector3(spot.x, floor, spot.z),
    baseY: floor + PICKUP.height,
    phase: Math.random() * Math.PI * 2,
    spawnedAt: now,
  };
  state.pickups.push(pickup);
  return pickup;
}

// First-aid drop: a white/green case with red crosses, a green ground ring and
// a soft vertical beam so it reads from across the arena. Walking over it when
// hurt restores PICKUP.medHeal health.
function spawnMedkit(now, at = null) {
  if (!state.world) return null;
  const medkits = state.pickups.filter((p) => p.kind === 'medkit');
  if (!at && medkits.length >= PICKUP.maxMedkits) return null;
  if (at && medkits.length >= PICKUP.maxMedkits + 2) return null; // cap kill drops too
  let spot;
  let floor;
  if (at) {
    floor = state.world.floorAt(at.x, at.z, -Infinity);
    if (state.world.blocked(at.x, at.z, floor, 0.4, 1.8)) return null;
    if (state.world.waterLevel != null && state.world.waterLevel - floor > 0.12) return null; // not in the surf
    spot = new THREE.Vector3(at.x, floor, at.z);
  } else {
    const occupied = state.pickups.map((p) => p.pos);
    if (state.started) occupied.push(new THREE.Vector3(state.pos.x, 0, state.pos.z));
    for (const bot of state.bots) if (!bot.dead) occupied.push(bot.group.position);
    for (const remote of state.remotes.values()) if (!remote.dead) occupied.push(remote.group.position);
    spot = pickSpawnSpot(occupied, 5);
    floor = state.world.floorAt(spot.x, spot.z, -Infinity);
  }
  const group = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f6f2, roughness: 0.45, metalness: 0.08 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd93a4c, roughness: 0.5, metalness: 0.05, emissive: 0x5a0c14, emissiveIntensity: 0.5 });
  const green = new THREE.MeshStandardMaterial({ color: 0x3fbf6e, roughness: 0.6, metalness: 0.05 });
  const caseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.42, 0.48), white);
  group.add(caseMesh);
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.07, 0.5), green);
  lid.position.y = 0.225; group.add(lid);
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.05, 0.07), green);
  handle.position.y = 0.285; group.add(handle);
  for (const z of [0.243, -0.243]) {
    const barH = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.02), red);
    barH.position.set(0, 0, z); group.add(barH);
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.3, 0.02), red);
    barV.position.set(0, 0, z); group.add(barV);
  }
  const topA = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.09), red);
  topA.position.set(0, 0.265, 0); group.add(topA);
  const topB = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 0.3), red);
  topB.position.set(0, 0.265, 0); group.add(topB);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.6, 0.035, 8, 30),
    new THREE.MeshBasicMaterial({ color: 0x4be08a, toneMapped: false, transparent: true, opacity: 0.9 })
  );
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.72; group.add(ring);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6),
    new THREE.MeshBasicMaterial({ color: 0x4be08a, toneMapped: false, transparent: true, opacity: 0.22, depthWrite: false })
  );
  beam.position.y = 0.25; group.add(beam);
  const baseY = floor + PICKUP.medHeight;
  group.position.set(spot.x, baseY, spot.z);
  group.rotation.y = 0.3;
  scene.add(group);
  const pickup = {
    kind: 'medkit', group,
    pos: new THREE.Vector3(spot.x, floor, spot.z),
    baseY, phase: Math.random() * Math.PI * 2, spawnedAt: now,
  };
  state.pickups.push(pickup);
  return pickup;
}

function equipPickedWeapon(w) {
  stopPlayerFireSound();
  state.weaponId = w.id;
  state.ammo = w.magazine;
  // The pickup comes loaded plus one spare magazine.
  state.reserve = (state.reserve || 0) + w.magazine;
  state.reloading = 0;
  state.nextFire = performance.now() + 250;
  if (state.playerAvatar) {
    state.playerAvatar.weaponId = w.id;
    attachAvatarWeapon(state.playerAvatar);
  }
  renderWeaponCards();
  playUiSound('pickup', 0.55);
  if (state.started) {
    buildViewModel();
    addFeed(`PICKED UP ${w.name}`, 'gold');
  }
}

function updatePickups(dt, now) {
  if (!state.started || state.roundEnded) return;
  if (!state.nextPickupAt) state.nextPickupAt = now + PICKUP.firstDelay;
  if (now >= state.nextPickupAt) {
    spawnWeaponPickup(now);
    state.nextPickupAt = now + PICKUP.interval;
  }
  if (!state.nextMedkitAt) state.nextMedkitAt = now + 5000;
  if (now >= state.nextMedkitAt) {
    spawnMedkit(now);
    state.nextMedkitAt = now + PICKUP.medkitInterval;
  }
  let hint = '';
  for (let i = state.pickups.length - 1; i >= 0; i--) {
    const p = state.pickups[i];
    p.group.rotation.y += dt * 1.3;
    p.group.position.y = p.baseY + Math.sin(now / 420 + p.phase) * 0.09;
    if (state.dead) continue;
    const d = Math.hypot(state.pos.x - p.pos.x, state.pos.z - p.pos.z);
    if (p.kind === 'medkit') {
      if (d > PICKUP.medRadius) continue;
      if (state.hp >= state.maxHp) {
        if (!hint) hint = 'FIRST AID · HEALTH FULL';
        continue;
      }
      const healed = Math.min(PICKUP.medHeal, state.maxHp - state.hp);
      state.hp = Math.min(state.maxHp, state.hp + PICKUP.medHeal);
      addFeed(`FIRST AID +${Math.round(healed)} HP`, 'gold');
      playUiSound('heal', 0.62);
      scene.remove(p.group);
      state.pickups.splice(i, 1);
      continue;
    }
    const w = weaponById(p.weaponId);
    if (d > PICKUP.radius) continue;
    equipPickedWeapon(w);
    scene.remove(p.group);
    state.pickups.splice(i, 1);
  }
  state.pickupHint = hint;
}

function attemptFire(now) {
  if (!state.started || !state.world || state.dead || state.reloading > 0 || now < state.nextFire) return;
  const w = weaponById(state.weaponId);
  if (state.ammo <= 0) {
    if (state.reserve > 0) startReload();
    else playSound('dryFire', state.playerAvatar, 0.5);
    return;
  }

  state.ammo--;
  state.nextFire = now + 60000 / w.rpm;
  state.shotSeq++;
  state.recoil = 1;
  state.muzzle = 1;
  if (w.auto) startPlayerFireSound(w);
  else playSound(weaponFireSound(w), state.playerAvatar, 0.78);
  if (state.playerAvatar) playClip(state.playerAvatar, state.playerSpeed > 0.1 ? 'shootwalk' : 'shoot');

  const origin = camera.position.clone();
  const q = camera.quaternion.clone();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const targets = avatarTargets().concat(state.world.shootables);
  const from = muzzleWorld();

  for (let pellet = 0; pellet < (w.pellets || 1); pellet++) {
    const spread = w.spread * (1 - 0.8 * (state.adsAmount || 0));
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
      .addScaledVector(right, (Math.random() - 0.5) * 2 * spread)
      .addScaledVector(up, (Math.random() - 0.5) * 2 * spread)
      .normalize();
    raycaster.set(origin, dir);
    raycaster.far = w.range;
    const aimHit = raycaster.intersectObjects(targets, true)[0];
    const aimPoint = aimHit ? aimHit.point.clone() : origin.clone().addScaledVector(dir, w.range);
    const projectileDirection = aimPoint.sub(from).normalize();
    spawnProjectile(from, projectileDirection, w, { owner: 'player', shooter: state.playerAvatar });
  }
  if (w.id === 'launcher') setLauncherWarhead(false); // the conical half leaves as the projectile
  if (state.ammo === 0 && state.reserve > 0) startReload();
}

/* --------------------------- kills, XP and rewards ------------------------ */
function addFeed(text, cls = '') {
  const feed = $('kill-feed');
  const el = document.createElement('div');
  el.className = 'feed-item' + (cls ? ' ' + cls : '');
  el.textContent = text;
  feed.prepend(el);
  while (feed.children.length > 5) feed.lastChild.remove();
  setTimeout(() => el.remove(), 5200);
}

function showRewardToast(text) {
  const el = $('reward-toast');
  if (text) {
    const amount = el.querySelector('.reward-plus');
    if (amount) amount.textContent = text;
  }
  el.classList.remove('show');
  void el.offsetWidth; // restart the CSS animation
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1550);
}

function boardEntry(id, name, charId) {
  if (!id) return null;
  let entry = state.board[id];
  if (!entry) entry = state.board[id] = { id, name: name || 'PLAYER', charId: charId || 'marine', kills: 0, deaths: 0 };
  if (name) entry.name = name;
  if (charId) entry.charId = charId;
  return entry;
}

function resetBoard() {
  state.board = {};
  state.deaths = 0;
  boardEntry(myId, state.callsign, state.charId);
}

function boardFromRemotes() {
  for (const p of state.remoteStates) {
    if (!p || !p.id) continue;
    const entry = boardEntry(p.id, String(p.name || p.callsign || 'RIVAL'), p.charId);
    if (entry) {
      if (Number.isFinite(Number(p.kills))) entry.kills = Number(p.kills);
      if (Number.isFinite(Number(p.deaths))) entry.deaths = Number(p.deaths);
    }
  }
}

function renderMatchTable() {
  const body = document.querySelector('#match-end-table tbody');
  if (!body) return;
  const rows = Object.values(state.board).filter(Boolean)
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || String(a.name).localeCompare(String(b.name)));
  body.replaceChildren();
  rows.forEach((row, index) => {
    const tr = body.insertRow();
    if (row.id === myId) tr.className = 'you';
    tr.insertCell().textContent = String(index + 1);
    tr.insertCell().textContent = row.name;
    tr.insertCell().textContent = characterById(row.charId).name;
    tr.insertCell().textContent = String(row.kills);
    tr.insertCell().textContent = String(row.deaths);
    const kd = row.deaths === 0 ? row.kills.toFixed(2) : (row.kills / row.deaths).toFixed(2);
    tr.insertCell().textContent = Number(kd).toFixed(2);
  });
}

function registerKill(ent, weapon) {
  ent.dead = true;
  playSound('deathSound', ent, 0.9);
  playClip(ent, 'death');
  // Show the fall at 1.35x, keep the body until the clip has fully played and
  // only then hide it; respawn shortly after the corpse is gone.
  const deathAction = ent.anim && ent.anim.actions && ent.anim.actions.death;
  if (deathAction) deathAction.timeScale = 1.35;
  const deathMs = deathClipMs(ent);
  ent.hideAt = performance.now() + deathMs + 140;
  ent.respawnAt = performance.now() + Math.max(2600, deathMs + 950);

  state.kills++;
  boardEntry(myId, state.callsign, state.charId).kills = state.kills;
  if (ent && ent.id) boardEntry(ent.id, ent.name, ent.charId).deaths++;
  state.xp += XP_PER_KILL;
  // Level up only by kill streak: reaching level N needs a combo of at least
  // N kills (2 in a row for level 2, 3 for level 3); dying resets the streak.
  state.combo += 1;
  if (state.level < 3 && state.combo >= state.level + 1) {
    state.level = Math.min(3, state.combo);
    addFeed(`LEVEL ${state.level} UNLOCKED`, 'gold');
    renderWeaponCards();
  }
  // Downing someone banks the rounds they had left: the magazine in the gun
  // plus their spare magazines.
  const loot = Math.max(0, Math.round((ent.ammo || 0) + (ent.reserve || 0)));
  if (loot > 0) {
    state.reserve = (state.reserve || 0) + loot;
    addFeed(`+${loot} ROUNDS FROM ${ent.name}`, '');
  }
  addFeed(`YOU ▸ ${ent.name}  [${weapon.name}]`, 'gold');
  state.tokens = applyTokenDelta(state.tokens, KILL_REWARD);
  saveDemoTokens();
  showRewardToast('+' + KILL_REWARD.toFixed(1));
  playUiSound('killConfirm', 0.55);
  // First-aid drops: a downed enemy sometimes leaves a medkit where it fell.
  if (state.world && ent.group && Math.random() < 0.32) {
    spawnMedkit(performance.now(), { x: ent.group.position.x, z: ent.group.position.z });
  }
}

function updateRespawnActions() {
  const canManualRespawn = state.autoRespawn || state.tokens >= AUTO_RESPAWN_MINIMUM;
  const topUpAmount = tokensNeededToRespawn(state.tokens);
  const needsTopUp = !state.autoRespawn && topUpAmount > 0;
  $('respawn-btn').disabled = !canManualRespawn;
  $('respawn-btn').textContent = canManualRespawn ? 'RESPAWN NOW' : `NEED ${AUTO_RESPAWN_MINIMUM.toFixed(1)} TOKENS`;
  $('topup-btn').classList.toggle('hidden', !needsTopUp);
  $('topup-amount').textContent = topUpAmount.toFixed(1);
  $('respawn-hint').textContent = needsTopUp
    ? `ADD ${topUpAmount.toFixed(1)} LOCAL DEMO TOKENS TO RESPAWN`
    : state.autoRespawn ? 'AUTO-RESPAWN IS ACTIVE' : 'BALANCE READY · MANUAL RESPAWN AVAILABLE';
}

function topUpForRespawn() {
  if (!state.dead || state.autoRespawn) return;
  const amount = tokensNeededToRespawn(state.tokens);
  if (amount <= 0) return;
  state.tokens = applyTokenDelta(state.tokens, amount);
  saveDemoTokens();
  $('hud-tokens').textContent = state.tokens.toFixed(1);
  addFeed(`DEMO TOKENS TOPPED UP TO ${AUTO_RESPAWN_MINIMUM.toFixed(1)}`, 'gold');
  showRewardToast('+' + amount.toFixed(1));
  updateRespawnActions();
}

function killPlayer() {
  if (state.dead) return;
  cancelGrenadeCook();
  state.combo = 0;
  if (rewardRound) rewardRound.deaths++;
  state.deaths++;
  boardEntry(myId, state.callsign, state.charId).deaths = state.deaths;
  if (state.lastHitBy && state.lastHitBy !== myId) boardEntry(state.lastHitBy).kills++;
  if (!state.lastHitBy || state.lastHitBy === myId) referee.sendDeath();
  const balanceAtDeath = state.tokens;
  state.tokens = applyTokenDelta(state.tokens, -TOKEN_LOSS_PER_DEATH);
  saveDemoTokens();
  state.dead = true;
  state.adsHeld = false;
  state.adsLatched = false;
  state.ads = false;
  state.hp = 0;
  releasePlayerTrigger();
  playSound('deathSound', state.playerAvatar, 0.9);
  if (state.playerAvatar && state.playerAvatar.anim) {
    playClip(state.playerAvatar, 'death');
    const deathAction = state.playerAvatar.anim.actions.death;
    if (deathAction) deathAction.timeScale = 1.35;
  }
  if (document.pointerLockElement) document.exitPointerLock();
  state.autoRespawn = canAutoRespawn(balanceAtDeath);
  state.respawnAt = state.autoRespawn ? performance.now() + Math.max(2000, deathClipMs(state.playerAvatar) + 450) : 0;
  $('respawn-title').textContent = 'DOWNED';
  $('respawn-sub').innerHTML = state.autoRespawn
    ? 'RESPAWNING IN <b id="respawn-count">2</b>…'
    : `NO AUTO-RESPAWN · TOP UP TO ${AUTO_RESPAWN_MINIMUM.toFixed(1)}`;
  $('respawn-overlay').classList.remove('hidden');
  updateRespawnActions();
  addFeed('YOU WERE DOWNED · −1.2 TOKENS', 'danger');
  showRewardToast('−1.2');
}

function completeRespawn() {
  if (!state.started || !state.dead) return;
  if (!state.autoRespawn && state.tokens < AUTO_RESPAWN_MINIMUM) return;
  resetPlayer();
  $('respawn-overlay').classList.add('hidden');
  $('resume-overlay').classList.toggle('hidden', document.pointerLockElement === canvas);
}

function endMatch(now = performance.now()) {
  if (!state.started || state.roundEnded) return;
  stopMatchMusic();
  stopAmbience();
  playUiSound('roundEnd', 0.55);
  cancelGrenadeCook();
  clearPickups();
  state.started = false;
  state.roundEnded = true;
  state.adsHeld = false;
  state.adsLatched = false;
  state.ads = false;
  releasePlayerTrigger();
  state.dashTimer = 0;
  state.slideTimer = 0;
  keys.clear();
  if (document.pointerLockElement) document.exitPointerLock();

  $('hud-time').textContent = '00:00';
  $('match-clock').classList.remove('urgent');
  $('respawn-overlay').classList.add('hidden');
  $('resume-overlay').classList.add('hidden');
  $('match-end-kills').textContent = String(state.kills);
  refreshMatchProgress();

  if (rewardRound) {
    // Paid rounds settle straight after the round, not through the lobby dialog.
    // Freeze the referee table first; its snapshot replaces local counters as
    // soon as it lands (the settlement view re-reads reports while it polls).
    referee.finish().then((info) => { applyRefereeTable(info); }).catch(() => {});
    rewards.record(rewardRound.id, rewardRound.account, state.kills, rewardRound.deaths);
    rewards.rememberCallsign(rewardRound.account, state.callsign);
    broadcastState(now, true);
    $('match-end-overlay').classList.add('hidden');
    rewards.openSettlement(rewardRound.id, { seconds: 90, onDone: () => returnToLobby() })
      .catch((error) => console.error('settlement', error));
    return;
  }

  boardFromRemotes();
  renderMatchTable();
  $('match-end-overlay').classList.remove('hidden');
  $('match-end-rewards-btn').classList.toggle('hidden', !rewardRound);
  if (state.netReady) {
    broadcastState(now, true);
    clearNetworkListeners();
    if (window.ArenaNet && typeof window.ArenaNet.leave === 'function') window.ArenaNet.leave();
  }
  state.netReady = false;
  state.queueing = false;
  state.remoteStates = [];
}

function returnToLobby() {
  stopMatchMusic();
  stopAmbience();
  refreshMatchProgress();
  rewardRound = null;
  referee.stop();
  vfx.clear();
  if (window.ArenaNet && typeof window.ArenaNet.leave === 'function') window.ArenaNet.leave();
  cancelGrenadeCook();
  clearPickups();
  for (const avatar of activeAvatars) stopEntitySounds(avatar);
  clearProjectiles();
  clearGrenades();
  clearNetworkListeners();
  state.netReady = false;
  state.onlineMatch = false;
  state.queueing = false;
  state.roomCode = '';
  state.queueType = '';
  state.roomId = 'arena-demo';
  state.quickRoom = '';
  state.quickStartedAt = 0;
  state.minPlayers = DEFAULT_MIN_PLAYERS;
  state.roomPlayerCount = 1;
  state.waitingRoom = false;
  state.roomStarted = false;
  releasePlayerTrigger();
  keys.clear();
  state.autoRespawn = false;
  state.started = false;
  state.roundEnded = false;
  state.roundEndsAt = 0;
  state.dead = false;
  state.hitDirectionTimer = 0;
  state.remoteStates = [];
  if (document.pointerLockElement) document.exitPointerLock();
  $('respawn-overlay').classList.add('hidden');
  $('resume-overlay').classList.add('hidden');
  $('match-end-overlay').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('start-screen').classList.remove('hidden');
  $('lobby-shell').classList.remove('hidden');
  $('waiting-room-screen').classList.add('hidden');
  $('room-session-panel').classList.add('hidden');
  createLobbyPreviews();
  updateQueueUI(1);
  startMenuMusic();
}

/* ----------------------------- player movement ---------------------------- */
function hasLineOfSight(from, to) {
  const dir = to.clone().sub(from);
  const dist = dir.length();
  if (dist <= 0.6) return true;
  dir.normalize();
  raycaster.set(from, dir);
  raycaster.far = dist - 0.5;
  const blocked = raycaster.intersectObjects(state.world.shootables, false).length > 0;
  return !blocked;
}

function startDash() {
  if (!state.started || state.dead || state.dashCooldown > 0) return;
  const forward = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
  const right = new THREE.Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
  const forwardInput = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const strafeInput = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const direction = forward.multiplyScalar(forwardInput).add(right.multiplyScalar(strafeInput));
  if (direction.lengthSq() === 0) direction.copy(forward.set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw)));
  state.dashDir.copy(direction.normalize());
  state.dashTimer = DASH_DURATION;
  state.dashCooldown = DASH_COOLDOWN;
  playSound('dash', state.playerAvatar, 0.55);
}

function updatePlayer(dt, now) {
  if (state.dead) {
    if (state.autoRespawn) {
      const count = $('respawn-count');
      if (count) count.textContent = String(Math.max(1, Math.ceil((state.respawnAt - now) / 1000)));
      if (now >= state.respawnAt) completeRespawn();
    }
    return;
  }

  const char = characterById(state.charId);
  const previousX = state.pos.x, previousZ = state.pos.z;
  const wasCrouching = state.crouching;
  state.crouching = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const feetBeforeStance = state.pos.y - state.eyeHeight;
  const targetEyeHeight = state.crouching ? CROUCH_EYE : EYE;
  state.eyeHeight += (targetEyeHeight - state.eyeHeight) * Math.min(1, dt * 14);
  const standFloor = state.world.floorAt(state.pos.x, state.pos.z, feetBeforeStance + 0.2);
  state.pos.y = Math.max(standFloor, feetBeforeStance) + state.eyeHeight;
  const forwardInput = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const strafeInput = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const depthNow = state.world.waterLevel != null ? Math.max(0, state.world.waterLevel - (state.pos.y - state.eyeHeight)) : 0;
  const wading = depthNow > 0.05;
  const speed = char.speed * (1 - 0.4 * (state.adsAmount || 0)) * (wading ? 0.82 : 1);

  const forward = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
  const right = new THREE.Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
  const move = forward.multiplyScalar(forwardInput).add(right.multiplyScalar(strafeInput));
  if (state.crouching && !wasCrouching && state.grounded && move.lengthSq() > 0) {
    state.slideDir.copy(move).normalize();
    state.slideSpeed = Math.max(state.slideSpeed, speed * 1.3);
    state.slideTimer = SLIDE_DURATION;
    playSound('slide', state.playerAvatar, 0.42);
  }
  if (!state.crouching) { state.slideTimer = 0; state.slideSpeed = 0; }
  state.dashCooldown = Math.max(0, state.dashCooldown - dt);

  const horizontalMove = new THREE.Vector3();
  if (state.dashTimer > 0) {
    const dashStep = Math.min(dt, state.dashTimer);
    state.dashTimer = Math.max(0, state.dashTimer - dashStep);
    horizontalMove.copy(state.dashDir).multiplyScalar(DASH_SPEED * dashStep);
  } else if (state.crouching && state.slideTimer > 0) {
    const slideStep = Math.min(dt, state.slideTimer);
    state.slideTimer = Math.max(0, state.slideTimer - slideStep);
    state.slideSpeed = Math.max(speed * 0.62, state.slideSpeed - 9 * slideStep);
    horizontalMove.copy(state.slideDir).multiplyScalar(state.slideSpeed * slideStep);
  } else if (move.lengthSq() > 0) {
    horizontalMove.copy(move).normalize().multiplyScalar(speed * (state.crouching ? 0.62 : 1) * dt);
  }

  if (horizontalMove.lengthSq() > 0) {
    const feet = state.pos.y - state.eyeHeight;
    const radius = state.crouching ? 0.28 : 0.32; // slim player cylinder: fits 0.64 m gaps between cover
    const height = state.crouching ? CROUCH_COLLIDER_HEIGHT : 1.8;
    const nextX = state.pos.x + horizontalMove.x;
    const nextZ = state.pos.z + horizontalMove.z;
    if (!state.world.blocked(nextX, nextZ, feet, radius, height)) {
      state.pos.x = nextX;
      state.pos.z = nextZ;
    } else {
      if (!state.world.blocked(nextX, state.pos.z, feet, radius, height)) state.pos.x = nextX;
      if (!state.world.blocked(state.pos.x, nextZ, feet, radius, height)) state.pos.z = nextZ;
    }
    // Walk up steps, stairs and gentle terrain while grounded.
    if (state.grounded) {
      const stepFloor = state.world.floorAt(state.pos.x, state.pos.z, feet + 0.05);
      if (stepFloor > feet) state.pos.y += Math.min(stepFloor - feet, 0.6);
    }
  }

  if (keys.has('Space') && state.grounded) {
    state.velY = 5.2;
    state.grounded = false;
    state.stepDistance = 0.55;
    playSound('jump', state.playerAvatar, 0.4);
  }
  const wasAirborne = !state.grounded;
  const fallSpeed = state.velY;
  state.velY -= 15 * dt;
  let feet = state.pos.y - state.eyeHeight + state.velY * dt;
  const landing = state.world.floorAt(state.pos.x, state.pos.z, Math.max(feet, state.pos.y - state.eyeHeight) + 0.05);
  if (feet <= landing) {
    feet = landing;
    state.velY = 0;
    state.grounded = true;
    const impactSpeed = -fallSpeed;
    if (wasAirborne && impactSpeed > 2.4) {
      playSound('land', state.playerAvatar, Math.min(0.78, 0.3 + impactSpeed * 0.075));
    }
  } else {
    state.grounded = false;
  }
  state.pos.y = feet + state.eyeHeight;

  state.playerSpeed = Math.hypot(state.pos.x - previousX, state.pos.z - previousZ) / Math.max(dt, 0.001);

  // Footsteps on sand/surface, sloshing splashes in the shallows.
  const depthAfter = state.world.waterLevel != null ? Math.max(0, state.world.waterLevel - (state.pos.y - state.eyeHeight)) : 0;
  const inWater = depthAfter > 0.05;
  if (inWater && state.grounded && state.playerSpeed > 0.5) {
    state.wadeSfxTimer -= dt;
    if (state.wadeSfxTimer <= 0) {
      playSound('splash', state.playerAvatar, 0.34);
      state.wadeSfxTimer = 0.38 + Math.random() * 0.12;
    }
  } else if (!inWater) {
    state.wadeSfxTimer = 0;
  }
  if (state.grounded && state.playerSpeed > 0.55) {
    state.stepDistance += state.playerSpeed * dt;
    const stride = state.crouching ? 1.05 : (inWater ? 1.15 : 0.82);
    if (state.stepDistance >= stride) {
      state.stepDistance = 0;
      if (!inWater) playSound(randomFootstep(), state.playerAvatar, state.crouching ? 0.2 : 0.4);
    }
  } else if (!state.grounded) {
    state.stepDistance = Math.max(state.stepDistance, 0.5);
  }
  if (state.playerAvatar) {
    const avatar = state.playerAvatar;
    avatar.group.position.set(state.pos.x, state.pos.y - state.eyeHeight, state.pos.z);
    avatar.group.rotation.y = state.yaw;
    avatar.group.scale.y = state.crouching ? 0.78 : 1;
    updateLocomotion(avatar, state.playerSpeed);
  }
  updateFollowCamera(dt);

  if (state.reloading > 0) {
    state.reloading -= dt;
    if (state.reloading <= 0) {
      state.reloading = 0;
      const w = weaponById(state.weaponId);
      const rounds = Math.min(w.magazine, state.reserve);
      state.ammo = rounds;
      state.reserve -= rounds;
      if (w.id === 'launcher' && rounds > 0) setLauncherWarhead(true); // fresh rocket seated
      if (state.playerAvatar) playSound('reloadEnd', state.playerAvatar, 0.55);
      addFeed('MAGAZINE READY');
    }
  }

  if (state.shooting && now >= state.nextFire && weaponById(state.weaponId).auto) attemptFire(now);
  if (state.damageFlash > 0) state.damageFlash = Math.max(0, state.damageFlash - dt * 2.4);
  if (state.hitMarker > 0) state.hitMarker = Math.max(0, state.hitMarker - dt * 5);
}

/* -------------------------------- bots / remotes -------------------------- */
function updateBots(dt, now) {
  for (const bot of state.bots) {
    if (bot.dead) {
      if (bot.knock) updateBotKnock(bot, dt);
      if (bot.hideAt && now >= bot.hideAt) { bot.group.visible = false; bot.hideAt = 0; }
      if (now >= bot.respawnAt) {
        bot.dead = false;
        bot.hp = bot.maxHp;
        bot.group.visible = true;
        clearDeathPose(bot);
        const occupied = state.bots.filter(other => other !== bot && !other.dead).map(other => other.group.position);
        for (const remote of state.remotes.values()) if (!remote.dead) occupied.push(remote.group.position);
        if (state.started) occupied.push(new THREE.Vector3(state.pos.x, 0, state.pos.z));
        bot.group.position.copy(pickSpawnSpot(occupied, 8));
        bot.spawn.copy(bot.group.position);
        chooseBotWaypoint(bot);
        playClip(bot, 'idle', true, 0.1);
      }
      continue;
    }

    if (bot.knock) {
      updateBotKnock(bot, dt);
      if (bot.knock && (bot.knock.t < 0.45 || bot.knock.air)) continue;
      bot.knock = null;
    }

    const pos = bot.group.position;
    const groundY = state.world.floorAt(pos.x, pos.z, pos.y);
    pos.y = groundY;
    const prevX = pos.x, prevZ = pos.z;
    let distW = Math.hypot(bot.waypoint.x - pos.x, bot.waypoint.z - pos.z);
    if (distW < 1.2) chooseBotWaypoint(bot);
    let routePoint = bot.path?.[bot.pathIndex];
    if (routePoint && Math.hypot(routePoint.x - pos.x, routePoint.z - pos.z) < 0.55) {
      bot.pathIndex++;
      routePoint = bot.path?.[bot.pathIndex];
    }
    if (!routePoint) routePoint = bot.waypoint;
    const dxw = routePoint.x - pos.x;
    const dzw = routePoint.z - pos.z;
    const routeDistance = Math.hypot(dxw, dzw);
    let moved = false;
    if (routeDistance > 0.02) {
      const step = Math.min(bot.speed * dt, routeDistance);
      const nx = pos.x + (dxw / routeDistance) * step;
      const nz = pos.z + (dzw / routeDistance) * step;
      if (!state.world.blocked(nx, nz, groundY, 0.32, 1.8)) {
        pos.x = nx;
        pos.z = nz;
        moved = true;
      } else {
        const oldX = pos.x, oldZ = pos.z;
        if (!state.world.blocked(nx, pos.z, groundY, 0.32, 1.8)) pos.x = nx;
        if (!state.world.blocked(pos.x, nz, groundY, 0.32, 1.8)) pos.z = nz;
        moved = Math.hypot(pos.x - oldX, pos.z - oldZ) > 0.001;
      }
      bot.group.rotation.y = Math.atan2(-dxw, -dzw);
    }
    bot.stuckFor = moved ? 0 : (bot.stuckFor || 0) + dt;
    if (bot.stuckFor > 0.75) chooseBotWaypoint(bot);
    distW = Math.hypot(bot.waypoint.x - pos.x, bot.waypoint.z - pos.z);
    const horizontalSpeed = Math.hypot(pos.x - prevX, pos.z - prevZ) / Math.max(dt, 0.001);
    updateLocomotion(bot, horizontalSpeed);

    const targetHeight = state.crouching ? CROUCH_COLLIDER_HEIGHT * 0.58 : 0.95;
    const targetPosition = new THREE.Vector3(
      state.pos.x, state.pos.y - state.eyeHeight + targetHeight, state.pos.z
    );
    const toPlayer = targetPosition.clone().sub(pos.clone().setY(1.2));
    const canEngage = !state.dead && distW > 0 && toPlayer.length() < 27 &&
      hasLineOfSight(pos.clone().setY(1.25), targetPosition);
    if (canEngage) {
      bot.group.rotation.y = Math.atan2(-toPlayer.x, -toPlayer.z);
      if (now >= bot.nextShot) {
        bot.nextShot = now + 2600 + Math.random() * 2200;
        const weapon = weaponById(bot.weaponId);
        if (bot.ammo === undefined) {
          bot.ammo = weapon.magazine;
          bot.reserve = weapon.magazine * START_SPARE_MAGAZINES;
        }
        if (bot.ammo <= 0 && bot.reserve > 0) {
          bot.reserve -= 1;
          bot.ammo = weapon.magazine;
        }
        if (bot.ammo > 0) {
          bot.ammo -= 1;
          playClip(bot, horizontalSpeed > 0.1 && bot.anim?.actions.shootwalk ? 'shootwalk' : 'shoot');
          playSound(weaponFireSound(weapon), bot, weapon.auto ? 0.48 : 0.65);
          popEntityWarhead(bot, weapon);
          const from = avatarMuzzleWorld(bot);
          const baseDirection = targetPosition.clone().sub(from).normalize();
          const damage = Math.max(3, Math.round(weapon.damage * 0.25));
          for (let pellet = 0; pellet < (weapon.pellets || 1); pellet++) {
            const direction = baseDirection.clone().add(new THREE.Vector3(
              (Math.random() - 0.5) * 2 * weapon.spread,
              (Math.random() - 0.5) * 2 * weapon.spread,
              (Math.random() - 0.5) * weapon.spread
            )).normalize();
            spawnProjectile(from, direction, weapon, {
              owner: 'bot', shooter: bot, targetPlayer: true, damage
            });
          }
        }
      }
    }
  }
}

function syncRemotes(dt, now) {
  const seen = new Set();
  for (const s of state.remoteStates) {
    if (!s || !s.id || s.id === myId) continue;
    seen.add(s.id);
    if (s.rewardAddress) rewards.rememberCallsign(s.rewardAddress, s.callsign || s.name);
    if (!s.inMatch || s.queueing) {
      const waiting = state.remotes.get(s.id);
      if (waiting) { waiting.inMatch = false; waiting.group.visible = false; }
      continue;
    }
    let remote = state.remotes.get(s.id);
    if (!remote) {
      const remoteCharacter = characterById(s.charId || 'scout');
      remote = createAvatar(String(s.name || 'RIVAL'), remoteCharacter.color, 'remote', s.id,
        Number(s.maxHp) || remoteCharacter.hp, s.weapon || 'carbine', remoteCharacter.id);
      remote.lastRemoteShotSeq = Number(s.shotSeq) || 0;
      remote.lastRemoteHitSeq = Number(s.hitSeq) || 0;
      remote.wasReloading = !!s.reloading;
      scene.add(remote.group);
      state.remotes.set(s.id, remote);
    } else {
      const remoteCharacter = characterById(s.charId || 'scout');
      if (remote.charId !== remoteCharacter.id) {
        remote.charId = remoteCharacter.id;
        remote.modelAsset = remoteCharacter.model || DEFAULT_MODEL_ASSET;
        remote.tint = remoteCharacter.color;
        remote.maxHp = Number(s.maxHp) || remoteCharacter.hp;
        remote.hp = Math.min(remote.hp, remote.maxHp);
        attachSoldierModel(remote);
      }
      const shotSeq = Number(s.shotSeq) || 0;
      if (shotSeq > (remote.lastRemoteShotSeq ?? shotSeq)) {
        const weapon = weaponById(s.weapon || remote.weaponId);
        playSound(weaponFireSound(weapon), remote, weapon.auto ? 0.5 : 0.68);
      }
      remote.lastRemoteShotSeq = shotSeq;
      const hitSeq = Number(s.hitSeq) || 0;
      if (hitSeq > (remote.lastRemoteHitSeq ?? hitSeq)) {
        playSound('ouch', remote, 0.82);
        if (!s.dead) playHitReaction(remote, remote.currentSpeed || 0);
      }
      remote.lastRemoteHitSeq = hitSeq;
      const reloading = !!s.reloading;
      if (reloading && !remote.wasReloading) playSound('reload', remote, 0.58);
      remote.wasReloading = reloading;
      remote.ammo = Number(s.ammo) || 0;
      remote.reserve = Number(s.reserve) || 0;
      remote.combo = Number(s.combo) || 0;
    }
    remote.inMatch = true;
    if (!remote.dead) remote.group.visible = true;
    if (s.weapon && s.weapon !== remote.weaponId) { remote.weaponId = s.weapon; attachAvatarWeapon(remote); }
    if (s.dead && !remote.dead) {
      if (s.killerId === myId) registerKill(remote, weaponById(state.weaponId));
      else {
        remote.dead = true;
        playSound('deathSound', remote, 0.9);
        playClip(remote, 'death');
        const deathAction = remote.anim && remote.anim.actions && remote.anim.actions.death;
        if (deathAction) deathAction.timeScale = 1.35;
        remote.hideAt = now + deathClipMs(remote) + 140;
      }
    } else if (!s.dead && remote.dead) {
      remote.dead = false;
      remote.hp = remote.maxHp;
      remote.group.visible = true;
      remote.hideAt = 0;
      clearDeathPose(remote);
      playClip(remote, 'idle', true, 0.08);
    }
    if (remote.dead && remote.hideAt && now >= remote.hideAt) { remote.group.visible = false; remote.hideAt = 0; }
    const prevRemoteX = remote.group.position.x, prevRemoteZ = remote.group.position.z;
    if (!remote.dead && Array.isArray(s.pos) && s.pos.length >= 3) {
      const groundY = state.world.groundHeight ?? 0;
      const crouching = !!s.crouching;
      remote.group.scale.y = crouching ? 0.78 : 1;
      remote.group.position.lerp(
        new THREE.Vector3(s.pos[0], Math.max(groundY, s.pos[1] - (crouching ? CROUCH_EYE : EYE)), s.pos[2]),
        Math.min(1, dt * 12)
      );
    }
    const remoteSpeed = Math.hypot(remote.group.position.x - prevRemoteX, remote.group.position.z - prevRemoteZ) / Math.max(dt, 0.001);
    if (!remote.dead) updateLocomotion(remote, remoteSpeed);
    if (Array.isArray(s.rot) && s.rot.length >= 1) {
      let delta = s.rot[0] - remote.group.rotation.y;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      remote.group.rotation.y += delta * Math.min(1, dt * 12);
    }
    if (s.shooting && now > remote.nextTracer) {
      remote.nextTracer = now + 190;
      playClip(remote, remoteSpeed > 0.1 && remote.anim?.actions.shootwalk ? 'shootwalk' : 'shoot');
      const weapon = weaponById(remote.weaponId);
      if (weapon.id === 'launcher' && !remote.warheadPopped) {
        remote.warheadPopped = true;
        popEntityWarhead(remote, weapon);
        setTimeout(() => { remote.warheadPopped = false; }, (weapon.reload || 2.6) * 1000 + 250);
      }
      const from = avatarMuzzleWorld(remote);
      const aimPitch = Array.isArray(s.rot) ? Number(s.rot[1]) || 0 : 0;
      const aimYaw = remote.group.rotation.y;
      const direction = new THREE.Vector3(
        -Math.sin(aimYaw) * Math.cos(aimPitch),
        Math.sin(aimPitch),
        -Math.cos(aimYaw) * Math.cos(aimPitch)
      );
      spawnProjectile(from, direction, weapon, {
        owner: 'remote', shooter: remote, visualOnly: true,
        range: Math.min(weapon.range, camera.position.distanceTo(from))
      });
    }
  }
  for (const [id, remote] of state.remotes) {
    if (!seen.has(id)) {
      activeAvatars.delete(remote);
      scene.remove(remote.group);
      disposeObject(remote.group);
      state.remotes.delete(id);
    }
  }
}

function updateEffects(dt) {
  state.hitDirectionTimer = Math.max(0, state.hitDirectionTimer - dt);
  vfx.update(dt);
  for (let i = state.effects.length - 1; i >= 0; i--) {
    const effect = state.effects[i];
    effect.ttl -= dt;
    const t = Math.max(0, effect.ttl / effect.max);
    if (effect.kind === 'line') {
      effect.obj.material.opacity = t * 0.92;
    } else {
      effect.obj.material.opacity = t * (effect.kind === 'boom' ? 0.6 : 1);
      effect.obj.scale.setScalar(1 + (1 - t) * (effect.kind === 'boom' ? 5.5 : 2.4));
    }
    if (effect.ttl <= 0) {
      scene.remove(effect.obj);
      effect.obj.geometry.dispose();
      effect.obj.material.dispose();
      state.effects.splice(i, 1);
    }
  }
}

/* ------------------------------ HUD updates ------------------------------- */
function updateHUD(now = performance.now()) {
  if (!state.started && !state.roundEnded) return;
  const w = weaponById(state.weaponId);
  const char = characterById(state.charId);
  const secondsLeft = Math.ceil(Math.max(0, state.roundEndsAt - now) / 1000);
  const shownSeconds = state.roundEnded ? 0 : secondsLeft;
  $('hud-time').textContent = `${String(Math.floor(shownSeconds / 60)).padStart(2, '0')}:${String(shownSeconds % 60).padStart(2, '0')}`;
  $('match-clock').classList.toggle('urgent', shownSeconds > 0 && shownSeconds <= 10);

  $('hud-level').textContent = `LVL ${state.level}` + (state.level === 3 ? ' · MAX' : '');
  const nextLevel = Math.min(3, state.level + 1);
  $('hud-xp-text').textContent = state.level >= 3
    ? `MAX LEVEL · COMBO ${state.combo}`
    : `COMBO ${state.combo} / ${nextLevel}`;
  $('xp-fill').style.width = ((state.level >= 3 ? 1 : Math.min(1, state.combo / nextLevel)) * 100).toFixed(1) + '%';
  $('hud-kills').textContent = String(state.kills);
  $('hud-tokens').textContent = state.tokens.toFixed(1);

  $('hud-hp').textContent = String(Math.ceil(state.hp));
  $('hud-maxhp').textContent = '/ ' + state.maxHp;
  const hpPct = Math.max(0, (state.hp / state.maxHp) * 100);
  $('hp-fill').style.width = hpPct.toFixed(1) + '%';
  $('hp-fill').classList.toggle('low', hpPct < 30);
  $('low-health').classList.toggle('on', hpPct < 30 && !state.dead);

  $('hud-char').textContent = `${char.name} · ${char.speed.toFixed(1)} SPD`;
  $('hud-weapon').textContent = w.name;
  $('hud-weapon').style.color = cssColor(w.color);
  const silhouette = $('hud-weapon-silhouette');
  if (silhouette && silhouette.dataset.weapon !== w.id) {
    silhouette.dataset.weapon = w.id;
    silhouette.style.color = cssColor(w.color);
    silhouette.querySelectorAll('svg').forEach((svg) => svg.classList.toggle('on', svg.dataset.for === w.id));
  }
  $('hud-ammo').textContent = String(state.ammo);
  $('hud-reserve').textContent = String(state.reserve);
  $('reload-hint').textContent = state.reloading > 0 ? 'RELOADING…'
    : (state.pickupHint ? state.pickupHint
      : (state.ammo === 0 ? (state.reserve > 0 ? 'PRESS R TO RELOAD' : 'OUT OF AMMO') : '\u00a0'));
  $('damage-vignette').style.opacity = (state.damageFlash * 0.85).toFixed(2);
  $('hitmarker').classList.toggle('on', state.hitMarker > 0);
  const hitDirection = $('hit-direction');
  hitDirection.style.setProperty('--hit-angle', `${state.hitDirectionAngle}deg`);
  hitDirection.classList.toggle('on', state.hitDirectionTimer > 0 && !state.dead);

  const netStatus = $('net-status');
  netStatus.textContent = state.roundEnded
    ? `ROUND COMPLETE · ${state.onlineMatch ? 'ONLINE' : 'PRACTICE'}`
    : state.onlineMatch
    ? `NETWORK · ${state.remotes.size + 1} PLAYER(S) · ${state.roomId}`
    : 'PRACTICE · LOCAL BOTS';
  netStatus.classList.toggle('offline', !state.netReady);
}

function handleIncomingHit(hit) {
  try {
    const info = (hit && typeof hit === 'object') ? hit : {};
    const target = info.targetId ?? info.target ?? info.id;
    if (!state.started || !state.onlineMatch || state.queueing || state.dead) return;
    if (target && target !== myId) return;
    const damage = Number(info.damage) || 8;
    const sourceId = info.fromId || info.sourceId || null;
    const attacker = sourceId
      ? state.remotes.get(sourceId) || state.bots.find((bot) => bot.id === sourceId)
      : null;
    const suppliedPosition = info.fromPos || info.sourcePos || info.attackerPos;
    const sourceState = state.remoteStates.find((player) => player?.id === sourceId);
    const sourcePosition = Array.isArray(suppliedPosition)
      ? new THREE.Vector3(Number(suppliedPosition[0]) || 0, Number(suppliedPosition[1]) || 0, Number(suppliedPosition[2]) || 0)
      : suppliedPosition && Number.isFinite(suppliedPosition.x) && Number.isFinite(suppliedPosition.z)
        ? new THREE.Vector3(suppliedPosition.x, Number(suppliedPosition.y) || 0, suppliedPosition.z)
        : attacker?.group.position || (Array.isArray(sourceState?.pos)
          ? new THREE.Vector3(Number(sourceState.pos[0]) || 0, Number(sourceState.pos[1]) || 0, Number(sourceState.pos[2]) || 0)
          : null);
    state.lastHitBy = sourceId;
    state.hp = Math.max(0, state.hp - damage);
    if (sourceId) referee.sendHurt(sourceId, damage, info.weapon || '');
    state.hitSeq++;
    playSound('ouch', state.playerAvatar, 0.82);
    if (state.hp > 0) playHitReaction(state.playerAvatar, state.playerSpeed);
    state.damageFlash = 1;
    showHitDirection(sourcePosition);
    const source = attacker?.name || sourceId || info.source || info.weapon || 'RIVAL';
    addFeed(`${source} ▸ YOU`, 'danger');
    if (state.hp <= 0) killPlayer();
  } catch (err) { /* malformed network hit: ignore */ }
}

/* -------------------------------- networking ------------------------------ */
function broadcastState(now, force = false) {
  if (!state.netReady || (!state.queueing && !state.started && !state.roundEnded) || (!force && now - state.lastBroadcast < 100)) return;
  const net = window.ArenaNet;
  if (!net || typeof net.broadcast !== 'function') return;
  state.lastBroadcast = now;
  const status = typeof net.status === 'function' ? net.status() : {};
  const pos = state.started ? [state.pos.x, state.pos.y, state.pos.z] : [0, EYE, 0];
  try {
    net.broadcast({
      protocol: QUEUE_PROTOCOL, id: myId, name: state.callsign,
      pos: pos.map((value) => +value.toFixed(2)),
      rot: [+state.yaw.toFixed(3), +state.pitch.toFixed(3)],
      weapon: state.weaponId, charId: state.charId, maxHp: state.maxHp, hp: state.hp,
      dead: state.dead, killerId: state.lastHitBy, queueing: state.queueing, inMatch: state.onlineMatch && state.started,
      roomHost: !!status.isHost, roomMinPlayers: state.minPlayers, roomStarted: state.roomStarted,
      mapId: state.mapId, shooting: state.shooting,
      shotSeq: state.shotSeq, hitSeq: state.hitSeq,
      rewardID: rewardRound?.id,
      rewardAddress: rewardRound?.account,
      callsign: state.callsign,
      rewardKills: rewardRound && state.roundEnded ? state.kills : undefined,
      rewardDeaths: rewardRound && state.roundEnded ? rewardRound.deaths : undefined,
      reloading: state.reloading > 0, crouching: state.crouching,
      ammo: state.ammo, reserve: state.reserve, combo: state.combo,
      quickRoom: state.quickRoom || undefined,
      quickStartedAt: state.quickStartedAt || undefined,
      kills: state.kills, deaths: state.deaths, charId: state.charId
    });
  } catch (err) { /* networking is optional */ }
}

// The overflow room a Quick Play host points newcomers at once its own room
// is taken by a match in progress.
function nextQuickRoomId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(4);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return 'arena-ledger-ffa-' + Array.from(bytes, (value) => alphabet[value % alphabet.length]).join('');
}

function randomRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(5);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join('');
}

function updateQueueUI(count) {
  const visibleCount = Math.max(1, Number(count) || 1);
  const minimum = state.minPlayers;
  const publicQueue = state.queueing && state.queueType === 'public';
  state.roomPlayerCount = visibleCount;
  $('queue-count').textContent = String(visibleCount);
  $('queue-min-count').textContent = String(minimum);
  $('queue-fill').style.width = `${Math.min(100, (visibleCount / minimum) * 100)}%`;
  $('lobby-queue').classList.toggle('queue-active', state.queueing);

  const net = window.ArenaNet;
  const isHost = !!(net && typeof net.status === 'function' && net.status().isHost);
  $('room-actions').classList.toggle('hidden', state.queueing);
  $('room-session-panel').classList.toggle('hidden', !state.queueing || publicQueue);
  $('room-code-display').textContent = state.roomCode || '-----';
  $('room-session-label').textContent = isHost ? 'YOUR ROOM · HOST' : 'ROOM JOINED';
  const remaining = Math.max(0, minimum - visibleCount);
  $('room-session-detail').textContent = visibleCount >= minimum
    ? (isHost ? 'Ready to launch.' : 'Waiting for the host to launch.')
    : `Waiting for ${remaining} more to open the waiting room.`;
  $('host-room-btn').disabled = state.queueing || state.started || state.roundEnded;
  $('join-room-btn').disabled = state.queueing || state.started || state.roundEnded;
  $('room-min-players').disabled = state.queueing || state.started || state.roundEnded;
  $('room-monetise').disabled = $('room-min-players').disabled;
  $('room-code-input').disabled = state.queueing || state.started || state.roundEnded;
  $('find-match-btn').disabled = (state.queueing && !publicQueue) || state.started || state.roundEnded;
  $('find-match-btn').innerHTML = publicQueue
    ? '<span class="join-glyph">×</span> CANCEL SEARCH'
    : 'QUICK PLAY';

  if (state.queueing) {
    if (publicQueue) {
      $('queue-status').textContent = `QUICK PLAY · ${visibleCount} / ${minimum}`;
      $('queue-detail').textContent = `Room open — the match starts automatically when ${minimum} players are in.`;
    } else {
      $('queue-status').textContent = `ROOM OPEN · ${visibleCount} / ${minimum}`;
      $('queue-detail').textContent = '';
    }
  } else {
    $('queue-status').textContent = 'READY TO PLAY';
    $('queue-detail').textContent = 'Public matchmaking available';
  }
}

function updateWaitingRoomUI(count = state.roomPlayerCount) {
  const net = window.ArenaNet;
  const isHost = !!(net && typeof net.status === 'function' && net.status().isHost);
  const paid = state.queueType === 'paid';
  const currentCount = Math.max(1, Number(count) || 1);
  const ready = paid ? currentCount >= 1 : canStartMatch(currentCount, state.minPlayers);
  state.roomPlayerCount = currentCount;
  $('waiting-room-code').textContent = state.roomCode || '-----';
  $('waiting-room-count').textContent = String(currentCount);
  $('waiting-room-min').textContent = paid ? 'ANY' : String(state.minPlayers);

  const onChain = state.paidRoster.map((a) => String(a).toLowerCase());
  const seated = (account) => {
    if (!account) return false;
    const key = String(account).toLowerCase();
    if (onChain.length) return onChain.includes(key);
    return !!(rewardRound && rewardRound.roster.map((a) => String(a).toLowerCase()).includes(key));
  };

  const body = $('waiting-room-table').querySelector('tbody');
  body.replaceChildren();
  const players = [{ name: state.callsign, charId: state.charId, you: true, paid: seated(rewardRound?.account) }];
  for (const player of state.remoteStates) {
    if (!player || !player.id) continue;
    players.push({
      name: String(player.name || 'RIVAL'),
      charId: player.charId || 'marine',
      you: false,
      paid: seated(player.rewardAddress),
    });
  }
  for (const player of players) {
    const row = body.insertRow();
    if (player.you) row.className = 'you';
    row.insertCell().textContent = player.name;
    row.insertCell().textContent = characterById(player.charId).name;
    const entry = row.insertCell();
    if (paid) {
      entry.textContent = player.paid ? 'PAID' : 'PENDING';
      entry.className = player.paid ? 'entry-paid' : 'entry-pending';
    } else {
      entry.textContent = 'FREE';
    }
  }

  const payButton = $('waiting-room-pay-btn');
  const needsPayment = paid && !seated(rewardRound?.account);
  payButton.classList.toggle('hidden', !needsPayment);
  if (needsPayment) {
    const entry = paid && paidEntryAmount() ? `${gnotLabel(paidEntryAmount())} GNOT` : 'ENTRY';
    const linked = !!(window.ArenaWallet && window.ArenaWallet.isConnected && window.ArenaWallet.isConnected());
    payButton.textContent = linked ? `PAY ${entry}` : `CONNECT ADENA · PAY ${entry}`;
  }

  $('waiting-room-intro').textContent = paid
    ? 'Paid room — entrants pay their seat here, the host starts when ready.'
    : 'Share the code — the host starts when ready.';
  const pinned = Date.now() < (state.roomNoticeUntil || 0);
  if (!pinned) $('waiting-room-status').textContent = paid
    ? (needsPayment ? 'Approve the entry payment to take your seat.'
      : (isHost ? 'Seat paid. Start when you are ready.' : 'Seat paid. Waiting for the host to start.'))
    : (ready ? (isHost ? 'Minimum reached. Start when you are ready.' : 'Minimum reached. Waiting for the host to start.')
      : `Waiting for ${state.minPlayers - currentCount} more player(s).`);
  $('waiting-room-start-btn').disabled = !isHost || !ready;
  $('waiting-room-start-btn').textContent = isHost
    ? (ready ? (paid ? `START ROUND · SIGN ON ${networkShort()}` : 'CONTINUE TO GAME') : 'WAIT FOR PLAYERS')
    : 'WAITING FOR HOST';
}

function notice(text, ms = 6000) {
  state.roomNotice = text;
  state.roomNoticeUntil = Date.now() + ms;
  $('waiting-room-status').textContent = text;
}

function paidEntryAmount() {
  return rewardRound?.entry || state.paidEntry || 0;
}

async function payWaitingRoomEntry() {
  const code = state.roomCode ? state.roomCode.toLowerCase() : '';
  if (!code) return;
  const button = $('waiting-room-pay-btn');
  const wallet = window.ArenaWallet;
  button.disabled = true;
  if (wallet && typeof wallet.isConnected === 'function' && !wallet.isConnected()) {
    notice('Approve the Adena connection, then the payment…', 30000);
    try {
      const linked = await wallet.connect();
      if (linked && linked.ok === false) throw new Error(linked.error || 'Adena did not connect.');
    } catch (error) {
      notice(error.message || String(error), 10000);
      button.disabled = false;
      return;
    }
  }
  notice('Approve the entry payment in Adena…', 30000);
  try {
    const info = await rewards.joinMatch(code, paidEntryAmount());
    if (!info) {
      notice('The entry payment was not confirmed.', 8000);
      return;
    }
    const account = window.ArenaWallet.getAddress();
    rewardRound = { id: code, account, roster: info.roster, entry: info.entry, deaths: 0 };
    state.paidEntry = info.entry;
    state.paidRoster = info.roster;
    if (info.round) state.roundSeconds = Number(info.round);
    notice('Seat paid. Waiting for the host to start.', 6000);
  } catch (error) {
    const message = String(error.message || error);
    notice(/registration closed/i.test(message)
      ? 'This room\'s join window has closed — the host needs to open a new one.'
      : message, 12000);
  } finally {
    button.disabled = false;
    updateWaitingRoomUI();
  }
}

function enterWaitingRoom() {
  if (state.queueType === 'public') return;
  if (!state.waitingRoom) {
    state.waitingRoom = true;
    $('lobby-shell').classList.add('hidden');
    $('waiting-room-screen').classList.remove('hidden');
    startRosterPolling();
  }
  updateWaitingRoomUI(state.roomPlayerCount);
}

function startRosterPolling() {
  stopRosterPolling();
  if (state.queueType !== 'paid' || !state.roomCode) return;
  const tick = async () => {
    if (!state.waitingRoom || state.queueType !== 'paid' || !state.roomCode) return stopRosterPolling();
    try {
      const info = await rewards.matchInfo(state.roomCode);
      const roster = Array.isArray(info?.roster) ? info.roster : [];
      if (roster.join(',') !== state.paidRoster.join(',')) {
        state.paidRoster = roster;
        updateWaitingRoomUI();
      }
      if (info && info.starts) {
        // Host started the round: the queue handler takes over.
        stopRosterPolling();
      }
    } catch (error) { /* keep the last known roster */ }
  };
  state.rosterTimer = setInterval(tick, 2000);
  tick();
}

function stopRosterPolling() {
  if (state.rosterTimer) clearInterval(state.rosterTimer);
  state.rosterTimer = null;
}

function refreshQueue() {
  if (!state.queueing || !state.netReady) return;
  const net = window.ArenaNet;
  const netStatus = net && typeof net.status === 'function' ? net.status() : {};
  const localIsHost = !!netStatus.isHost;
  const hostState = state.remoteStates.find((player) => player && player.roomHost);
  if (!localIsHost && hostState) {
    const hostMinimum = Number(hostState.roomMinPlayers);
    if (Number.isInteger(hostMinimum) && hostMinimum >= MIN_ROOM_PLAYERS && hostMinimum <= MAX_ROOM_PLAYERS) {
      state.minPlayers = hostMinimum;
    }
    if (hostState.roomStarted) {
      state.roomStarted = true;
      beginMatch(true);
      return;
    }
  }
  const sharedMap = roomHostMap(state.remoteStates);
  if (!localIsHost && sharedMap && sharedMap !== state.mapId) {
    selectArena(sharedMap);
  }
  const count = state.queueType === 'public'
    ? countQueuePlayers(state.remoteStates.filter((player) => player && player.queueing && !player.inMatch), myId)
    : countQueuePlayers(state.remoteStates, myId);
  updateQueueUI(count);
  if (state.queueType === 'public') {
    let filling = count;
    if (filling < PUBLIC_QUEUE_SIZE) {
      const graceHost = state.remoteStates.find((player) => player && player.roomHost && player.inMatch && !player.queueing
        && Number(player.quickStartedAt) && Date.now() - Number(player.quickStartedAt) < 8000);
      if (graceHost) filling += 1;
    }
    if (canStartMatch(filling, PUBLIC_QUEUE_SIZE)) {
      if (localIsHost && !state.quickRoom) state.quickRoom = nextQuickRoomId();
      beginMatch(true);
    }
    return;
  }
  // Paid rooms stage as soon as the peer link is up; the host decides when to start.
  if (state.queueType === 'paid' || count >= state.minPlayers) enterWaitingRoom();
  if (state.waitingRoom) updateWaitingRoomUI(count);
}

function clearNetworkListeners() {
  if (state.netUnsubState) state.netUnsubState();
  if (state.netUnsubHit) state.netUnsubHit();
  if (state.netUnsubRoomStatus) state.netUnsubRoomStatus();
  state.netUnsubState = null;
  state.netUnsubHit = null;
  state.netUnsubRoomStatus = null;
}

function cancelQueue(message = 'ROOM LEFT', detail = 'Host a room or enter a five-character code to join one.') {
  rewardRound = null;
  referee.stop();
  state.queueGeneration++;
  state.queueing = false;
  state.onlineMatch = false;
  state.netReady = false;
  state.remoteStates = [];
  state.roomCode = '';
  state.queueType = '';
  state.roomId = 'arena-demo';
  state.quickRoom = '';
  state.quickStartedAt = 0;
  state.minPlayers = Number($('room-min-players').value) || DEFAULT_MIN_PLAYERS;
  state.roomPlayerCount = 1;
  state.waitingRoom = false;
  state.roomStarted = false;
  clearNetworkListeners();
  if (window.ArenaNet && typeof window.ArenaNet.leave === 'function') window.ArenaNet.leave();
  $('waiting-room-screen').classList.add('hidden');
  $('lobby-shell').classList.remove('hidden');
  $('room-session-panel').classList.add('hidden');
  updateQueueUI(1);
  $('queue-status').textContent = message;
  $('queue-detail').textContent = detail;
}

async function connectToRoom(code, mode, minimum = DEFAULT_MIN_PLAYERS, rewardID = '', quickId = '', hop = 0) {
  if (state.started || state.roundEnded) return false;
  if (state.queueing) cancelQueue('SWITCHING ROOMS');
  const net = window.ArenaNet;
  if (!net || typeof net.join !== 'function') {
    $('queue-status').textContent = 'NETWORK UNAVAILABLE';
    $('queue-detail').textContent = 'PeerJS could not load. Reload the game or use Practice vs Bots.';
    return false;
  }
  clearNetworkListeners();
  state.queueGeneration++;
  const generation = state.queueGeneration;
  if (!readCallsign()) return false;
  const publicQueue = mode === 'auto';
  state.roomCode = publicQueue ? '' : code;
  state.queueType = publicQueue ? 'public' : (rewardID ? 'paid' : 'private');
  state.roomId = rewardID ? `arena-rewards-${rewardID}` : publicQueue ? (quickId || 'arena-ledger-ffa') : `arena-${code.toLowerCase()}`;
  state.quickRoom = '';
  state.quickStartedAt = 0;
  state.minPlayers = publicQueue ? PUBLIC_QUEUE_SIZE : mode === 'host' ? minimum : DEFAULT_MIN_PLAYERS;
  state.queueing = true;
  state.onlineMatch = true;
  state.netReady = false;
  state.roomStarted = false;
  state.waitingRoom = false;
  state.roomPlayerCount = 1;
  state.remoteStates = [];
  state.lastBroadcast = 0;
  state.queueLastBroadcast = 0;
  $('lobby-shell').classList.remove('hidden');
  $('waiting-room-screen').classList.add('hidden');
  $('queue-status').textContent = publicQueue ? 'CONNECTING TO PUBLIC MATCHMAKING…' : mode === 'host' ? 'CREATING ROOM…' : 'JOINING ROOM…';
  $('queue-detail').textContent = publicQueue ? 'Opening the quick-play room…' : `Connecting to room ${code}.`;
  updateQueueUI(1);
  state.netUnsubState = typeof net.onState === 'function'
    ? net.onState((players) => {
      state.remoteStates = Array.isArray(players) ? players : [];
      if (publicQueue) {
        // A host that is already mid-match keeps the shared room id held; its
        // state points newcomers at the overflow room that is open for a new game.
        const busyHost = state.remoteStates.find((player) => player && player.roomHost && player.inMatch && !player.queueing);
        if (busyHost) {
          const justStarted = Number(busyHost.quickStartedAt) && Date.now() - Number(busyHost.quickStartedAt) < 8000;
          if (!justStarted && busyHost.quickRoom && busyHost.quickRoom !== state.roomId && hop < 4) {
            connectToRoom('', 'auto', PUBLIC_QUEUE_SIZE, '', busyHost.quickRoom, hop + 1).catch(() => {});
            return;
          }
        }
      }
      boardFromRemotes();
      if (rewardRound) {
        for (const player of state.remoteStates) {
          if (referee.table()) continue; // the referee table overrides peer-reported counters
          if (player?.rewardID === rewardRound.id && rewardRound.roster.includes(player.rewardAddress)) {
            rewards.record(rewardRound.id, player.rewardAddress, player.rewardKills, player.rewardDeaths);
          }
        }
      }
      refreshQueue();
      if (state.waitingRoom) updateWaitingRoomUI();
    }) : null;
  state.netUnsubHit = typeof net.onHit === 'function' ? net.onHit(handleIncomingHit) : null;
  state.netUnsubRoomStatus = typeof net.onRoomStatus === 'function'
    ? net.onRoomStatus((event) => {
      if (event?.type === 'full' && state.queueing) {
        cancelQueue('ROOM FULL', 'This room has reached its 100-player connection limit. Ask the host for another room code.');
      }
    }) : null;
  let timeoutId;
  const timeout = new Promise((resolve) => { timeoutId = setTimeout(() => resolve(false), 15000); });
  let joined = false;
  try {
    joined = await Promise.race([net.join(state.roomId, {
      protocol: QUEUE_PROTOCOL, id: myId, name: state.callsign,
      queueing: true, inMatch: false, mapId: state.mapId, weapon: state.weaponId,
      charId: state.charId, maxHp: characterById(state.charId).hp,
      roomMinPlayers: state.minPlayers, roomStarted: false
    }, { mode }), timeout]);
  } catch (err) { joined = false; }
  finally { clearTimeout(timeoutId); }
  if (generation !== state.queueGeneration || !state.queueing) return false;
  if (!joined) {
    const reason = (typeof net.status === 'function' ? net.status().lastError : '') || '';
    if (!window.Peer) {
      cancelQueue('ROOM CONNECTION FAILED', 'The peer-to-peer library did not load (network or content blocker). Reload the page and try again.');
    } else if (reason === 'id-taken' || reason === 'unavailable-id') {
      cancelQueue('ROOM CODE IN USE', 'That code is still held by another session. Create a fresh room or wait a minute and retry.');
    } else if (reason === 'peer-unavailable' || reason === 'invalid-id') {
      cancelQueue('HOST NOT FOUND', 'No host answered that code — the host tab may be closed or offline. Ask the host to keep the room open, then join again.');
    } else if (reason === 'network' || reason === 'server-error' || reason === 'socket-error' || reason === 'socket-closed') {
      cancelQueue('SIGNALLING UNAVAILABLE', 'PeerJS could not be reached. Check the connection and try again shortly.');
    } else {
      cancelQueue('ROOM CONNECTION FAILED', `No answer from the room host${reason ? ` (${reason})` : ' (timed out)'}. Ask the host to keep the room tab open, check neither network blocks WebRTC, then try again.`);
    }
    return false;
  }
  const status = typeof net.status === 'function' ? net.status() : {};
  if (mode === 'host' && !status.isHost) {
    cancelQueue('ROOM CODE ALREADY IN USE', 'Choose Host Game again to generate a fresh code.');
    return false;
  }
  if (mode === 'join' && status.isHost) {
    cancelQueue('HOST NOT FOUND', 'The code does not currently have a host. Ask the host to open the room first.');
    return false;
  }
  state.netReady = true;
  broadcastState(performance.now(), true);
  refreshQueue();
  return true;
}

/* ------------------------- paid private room ----------------------------- */
const paidRoom = { code: '', entry: 0, minimum: 3 };

function paidRoomEl(id) { return $(id); }

function paidRoomStatus(message, tone = '') {
  const el = paidRoomEl('paid-room-status');
  el.textContent = message || '';
  el.className = 'paid-room-status' + (tone ? ' ' + tone : '');
}

function paidRoomWalletLabel() {
  const wallet = window.ArenaWallet;
  const connected = !!(wallet && typeof wallet.isConnected === 'function' && wallet.isConnected());
  const button = paidRoomEl('paid-room-wallet-btn');
  button.textContent = connected
    ? (typeof wallet.getShortAddress === 'function' ? `ADENA · ${wallet.getShortAddress()}` : 'WALLET CONNECTED')
    : 'CONNECT WALLET';
  button.disabled = !connected && walletActionBusy;
  // Creating a room needs a wallet and a parsable price.
  const price = Number(paidRoomEl('paid-room-price').value.replace(',', '.'));
  paidRoomEl('paid-room-create-btn').disabled = !connected || !Number.isFinite(price) || price <= 0;
}

function paidRoomCode() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join('');
}

function showPaidRoomPanel(show) {
  paidRoomEl('paid-room-panel').classList.toggle('hidden', !show);
  $('host-room-btn').classList.toggle('hidden', show);
  if (!show) {
    paidRoomEl('paid-room-stage').classList.add('hidden');
    paidRoom.code = '';
    paidRoomStatus('');
  } else {
    paidRoomWalletLabel();
  }
}

async function createPaidRoomDraft() {
  if (state.queueing || state.started || state.roundEnded) return;
  let entry;
  try {
    entry = rewards.parseEntry(paidRoomEl('paid-room-price').value);
  } catch (error) {
    paidRoomStatus(error.message, 'error');
    return;
  }
  const minimum = Number($('room-min-players').value);
  if (!Number.isInteger(minimum) || minimum < MIN_ROOM_PLAYERS || minimum > 10) {
    paidRoomStatus('Choose a whole number of players from 3 to 10.', 'error');
    return;
  }
  paidRoom.code = paidRoomCode();
  paidRoom.entry = entry;
  paidRoom.minimum = minimum;
  paidRoomEl('paid-room-code').textContent = paidRoom.code;
  paidRoomEl('paid-room-stage').classList.remove('hidden');
  paidRoomStatus('');
}

async function confirmPaidRoom() {
  if (!paidRoom.code) return;
  if (!readCallsign()) { paidRoomStatus('Enter a callsign first.', 'error'); return; }
  const button = paidRoomEl('paid-room-confirm');
  button.disabled = true;
  paidRoomStatus('Approve the room payment in Adena…');
  try {
    const ok = await rewards.openPaidRoom({
      id: paidRoom.code,
      map: state.mapId,
      minimum: paidRoom.minimum,
      entry: paidRoom.entry,
    });
    if (!ok) {
      paidRoomStatus('The room payment was not confirmed.', 'error');
      return;
    }
    const account = window.ArenaWallet.getAddress();
    const info = await rewards.matchInfo(paidRoom.code).catch(() => null);
    rewardRound = { id: paidRoom.code, account, roster: info?.roster || [account], entry: paidRoom.entry, deaths: 0 };
    state.paidEntry = paidRoom.entry;
    // A realm without per-room rounds ignores the requested length; follow the chain.
    state.roundSeconds = Number(info?.round) || DEFAULT_ROUND_SECONDS;
    const joined = await connectToRoom(paidRoom.code, 'host', paidRoom.minimum, paidRoom.code);
    if (!joined) {
      paidRoomStatus(`Room opened on ${networkShort()} but the peer connection failed. Retry from QUICK PLAY → ${networkShort()} PAID MATCH.`, 'error');
      return;
    }
    showPaidRoomPanel(false);
    $('room-monetise').checked = false;
  } catch (error) {
    paidRoomStatus(error.message || String(error), 'error');
  } finally {
    button.disabled = false;
    paidRoomWalletLabel();
  }
}

async function createRoom() {
  if (state.queueing || state.started || state.roundEnded) return;
  if (!readCallsign()) return;
  const minimum = Number($('room-min-players').value);
  const monetise = $('room-monetise').checked;
  const maximum = monetise ? 10 : MAX_ROOM_PLAYERS;
  if (!Number.isInteger(minimum) || minimum < MIN_ROOM_PLAYERS || minimum > maximum) {
    $('queue-status').textContent = 'INVALID PLAYER MINIMUM';
    $('queue-detail').textContent = `Choose a whole number from ${MIN_ROOM_PLAYERS} to ${maximum}.`;
    return;
  }
  if (monetise) {
    showPaidRoomPanel(true);
    return;
  }
  let code = randomRoomCode();
  if (await connectToRoom(code, 'host', minimum)) return;
  // A previous session can still hold arena_<code> for a minute; retry once so
  // hosting does not fail on a freshly generated code for someone else's ghost.
  if (!state.queueing && !state.roundEnded) {
    code = randomRoomCode();
    await connectToRoom(code, 'host', minimum);
  }
}

function readCallsign() {
  const input = $('callsign');
  const value = String(input.value || '').trim().slice(0, 16);
  if (!value) {
    $('queue-status').textContent = 'CALLSIGN REQUIRED';
    $('queue-detail').textContent = 'Enter a callsign first.';
    input.focus();
    return '';
  }
  state.callsign = value;
  return value;
}

async function joinRoom() {
  if (state.queueing || state.started || state.roundEnded) return;
  if (!readCallsign()) return;
  const entered = $('room-code-input').value.trim();
  if (/^[a-z0-9]{12}$/i.test(entered)) {
    const id = entered.toLowerCase();
    let info = null;
    try {
      info = await rewards.matchInfo(id);
    } catch (error) {
      $('queue-status').textContent = 'MATCH NOT FOUND';
      $('queue-detail').textContent = `No ${networkShort()} match with that code.`;
      return;
    }
    const infoRound = Number(info.round) || DEFAULT_ROUND_SECONDS;
    if (info.closed || (info.starts && Number(info.starts) + infoRound < Math.floor(Date.now() / 1000))) {
      $('queue-status').textContent = 'MATCH ALREADY OVER';
      $('queue-detail').textContent = `That round has finished — open QUICK PLAY → ${networkShort()} PAID MATCH to settle or claim.`;
      return;
    }
    if (info.starts) {
      $('queue-status').textContent = 'ROUND IN PROGRESS';
      $('queue-detail').textContent = `Rejoin via QUICK PLAY → ${networkShort()} PAID MATCH → ENTER ARENA if you hold a seat.`;
      return;
    }
    state.paidEntry = info.entry;
    if (info.round) state.roundSeconds = Number(info.round);
    // A refresh loses the peer role, so re-derive it from the chain: the host
    // wallet resumes as host, a paid seat resumes as a seated guest.
    const wallet = String(window.ArenaWallet?.getAddress?.() || '').toLowerCase();
    const host = String(info.host || '').toLowerCase();
    const isHostReturning = !!wallet && wallet === host;
    const seated = wallet && info.roster.some((a) => String(a).toLowerCase() === wallet);
    const mode = isHostReturning ? 'host' : 'join';
    const minimum = isHostReturning ? (info.minimum || DEFAULT_MIN_PLAYERS) : DEFAULT_MIN_PLAYERS;
    await connectToRoom(id, mode, minimum, id);
    if (seated || isHostReturning) {
      rewardRound = { id, account: wallet, roster: info.roster, entry: info.entry, deaths: 0 };
      state.paidRoster = info.roster;
    }
    return;
  }
  const code = normalizeRoomCode(entered);
  if (!code) {
    $('queue-status').textContent = 'INVALID ROOM CODE';
    $('queue-detail').textContent = `5 characters for free, 12 for a paid ${networkShort()} match.`;
    $('room-code-input').focus();
    return;
  }
  $('room-code-input').value = code;
  await connectToRoom(code, 'join');
}

async function joinGame() {
  if (state.queueing) {
    if (state.queueType === 'public') {
      cancelQueue('QUEUE CANCELLED', 'Join the public queue again, host a room, or enter a room code.');
    }
    return;
  }
  if (state.started || state.roundEnded) return;
  const dialog = $('multiplayer-entry');
  if (!dialog.open) dialog.showModal();
}

async function copyRoomInvite() {
  if (!state.roomCode) return;
  const invite = new URL(location.href);
  invite.searchParams.set('room', state.roomCode);
  const text = invite.toString();
  try {
    await navigator.clipboard.writeText(text);
    $('room-session-detail').textContent = 'Invite copied. Share it with players.';
    $('waiting-room-status').textContent = 'Invite link copied to clipboard.';
  } catch (error) {
    window.prompt('Copy this Arena room invite link:', text);
  }
}

async function startHostedMatch() {
  if (!state.queueing || !state.waitingRoom || state.started || state.roundEnded) return;
  const net = window.ArenaNet;
  const isHost = !!(net && typeof net.status === 'function' && net.status().isHost);
  if (!isHost) {
    $('waiting-room-status').textContent = 'Only the room host can start the match.';
    return;
  }
  const count = countQueuePlayers(state.remoteStates, myId);
  if (state.queueType !== 'paid' && !canStartMatch(count, state.minPlayers)) {
    updateWaitingRoomUI(count);
    return;
  }
  if (state.queueType === 'paid') {
    // Paid rounds need the on-chain clock started before the arena opens.
    const walletAddress = String(window.ArenaWallet?.getAddress?.() || '').toLowerCase();
    const hostAddress = String(state.paidRoster[0] || '').toLowerCase();
    if (hostAddress && walletAddress && walletAddress !== hostAddress) {
      const short = (value) => `${value.slice(0, 6)}…${value.slice(-4)}`;
      notice(`Only the host wallet ${short(hostAddress)} can start this round — Adena is on ${short(walletAddress)}. Switch accounts and press again.`, 15000);
      return;
    }
    notice('Sign the round start in Adena — entrants are then locked in.', 30000);
    const id = rewardRound?.id || state.roomCode;
    const started = await rewards.startRound(id).catch((error) => {
      notice(error.message || String(error), 10000);
      return false;
    });
    if (!started) {
      notice('The round start was not signed, so the match has not begun.', 10000);
      return;
    }
    notice('Round started. Loading the arena…', 8000);
  }
  state.roomStarted = true;
  broadcastState(performance.now(), true);
  beginMatch(true);
}

function beginMatch(online) {
  if (state.started || state.roundEnded) return;
  state.queueing = false;
  state.waitingRoom = false;
  if (online) state.roomStarted = true;
  if (state.queueType === 'public') state.quickStartedAt = Date.now();
  state.onlineMatch = !!online;
  state.callsign = ($('callsign').value || state.callsign).trim().slice(0, 16) || state.callsign;
  state.matchId = 'arena-' + Date.now().toString(36);
  clearLobbyPreviews();
  setupWorld(state.mapId);
  state.ammo = weaponById(state.weaponId).magazine;
  state.reserve = startingReserve(state.weaponId);
  state.reloading = 0;
  state.stepDistance = 0;
  state.wadeSfxTimer = 0;
  state.lastImpactSfxAt = 0;
  state.combo = 0;
  state.started = true;
  state.roundEnded = false;
  if (online && rewardRound?.id) {
    const netStatus = window.ArenaNet && typeof window.ArenaNet.status === 'function' ? window.ArenaNet.status() : {};
    referee.join(rewardRound.id, {
      playerId: myId,
      wallet: rewardRound.account || window.ArenaWallet?.getAddress?.() || '',
      name: state.callsign,
      network: window.ArenaWallet?.getNetworkKey?.() || '',
      host: !!netStatus.isHost
    }).catch(() => { /* referee is optional; peer reports remain the fallback */ });
  }
  resetBoard();
  for (const bot of state.bots) boardEntry(bot.id, bot.name, bot.charId);
  state.roundEndsAt = performance.now() + (state.roundSeconds || DEFAULT_ROUND_SECONDS) * 1000;
  $('start-screen').classList.add('hidden');
  $('waiting-room-screen').classList.add('hidden');
  $('lobby-shell').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('match-end-overlay').classList.add('hidden');
  stopRosterPolling();
  $('hud-room').textContent = state.roomId;
  buildViewModel();
  addFeed((online ? 'QUEUE READY · ' : 'PRACTICE STARTED · ') + getMap(state.mapId).name);
  const locked = document.pointerLockElement === canvas;
  $('resume-overlay').classList.toggle('hidden', locked);
  if (!locked) $('resume-btn').focus({ preventScroll: true });
  if (!online) requestLock();
  updateHUD();
  stopMatchMusic();
  playUiSound('roundStart', 0.58);
  startAmbience(state.mapId);
}

function startPractice() {
  if (state.queueing) cancelQueue('PRACTICE MODE');
  state.roomId = 'local-practice';
  state.roomCode = '';
  state.queueType = '';
  state.netReady = false;
  state.remoteStates = [];
  beginMatch(false);
}

let rewardRound = null;
const rewards = createRewards({
  connectWallet: connectAdena,
  selectedMap: () => state.mapId,
  selectedMinimum: () => Number($('room-min-players').value),
  play: async (match) => {
    if (state.started || state.roundEnded || state.queueing) throw new Error('Leave the current match or queue first.');
    if (!readCallsign()) throw new Error('Enter a callsign first.');
    if (!MAPS.some((map) => map.id === match.map)) throw new Error('Unknown arena map.');
    rewardRound = match;
    rewardRound.deaths = 0;
    selectArena(match.map);
    if (!(await connectToRoom(match.id, 'auto', match.minimum, match.id))) {
      rewardRound = null;
      throw new Error('Could not connect to the paid match through PeerJS.');
    }
    const wait = Math.max(0, match.starts * 1000 - Date.now());
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (rewardRound !== match || !state.netReady) return;
    const remaining = (match.starts + (match.round || DEFAULT_ROUND_SECONDS)) * 1000 - Date.now();
    if (remaining <= 0) {
      cancelQueue();
      rewardRound = null;
      rewards.open(match.id);
      return;
    }
    state.kills = 0;
    beginMatch(true);
    state.matchId = match.id;
    state.roundEndsAt = performance.now() + remaining;
  }
});

/** Copies the referee's authoritative table into local reports (per wallet seat). */
function applyRefereeTable(info) {
  if (!info || !rewardRound?.id || !info.table) return;
  if (info.matchId && String(info.matchId).toLowerCase() !== String(rewardRound.id).toLowerCase()) return;
  const seats = Array.isArray(info.players) ? info.players : [];
  const rows = String(info.table).split(',');
  if (!seats.length || rows.length !== seats.length) return;
  seats.forEach((seat, index) => {
    if (!seat || !seat.wallet) return;
    const [kills, deaths] = rows[index].split(':').map(Number);
    if (!Number.isInteger(kills) || !Number.isInteger(deaths)) return;
    rewards.record(rewardRound.id, seat.wallet, kills, deaths);
  });
}

referee.onState(applyRefereeTable);

$('multiplayer-reward-btn').addEventListener('click', () => {
  $('multiplayer-entry').close();
  rewards.open();
  $('rewards-public').focus();
});
$('match-end-rewards-btn').addEventListener('click', () => rewards.open(rewardRound?.id));

let walletActionBusy = false;
let walletClaimBusy = false;
let walletNoteTimer = 0;
function walletNote(message, tone = '') {
  const note = $('wallet-note');
  if (!note) return;
  clearTimeout(walletNoteTimer);
  note.textContent = message || '';
  note.className = 'wallet-note' + (tone ? ' ' + tone : '') + (message ? ' show' : '');
  if (message) walletNoteTimer = setTimeout(() => note.classList.remove('show'), 6500);
}

function formatWalletBalance(ugnot) {
  const value = Number(ugnot) / 1e6;
  if (!Number.isFinite(value)) return '—';
  const digits = value !== 0 && Math.abs(value) < 0.01 ? 6 : Math.abs(value) < 1000 ? 4 : 2;
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: digits });
}

async function refreshWalletBalance() {
  const wallet = window.ArenaWallet;
  const pill = $('wallet-balance');
  if (!pill) return;
  if (!wallet || typeof wallet.readBalance !== 'function' || typeof wallet.isConnected !== 'function' || !wallet.isConnected()) {
    pill.classList.add('hidden');
    return;
  }
  try {
    const ugnot = await wallet.readBalance();
    $('wallet-balance-amount').textContent = formatWalletBalance(ugnot);
    pill.title = `Wallet balance · ${wallet.getNetworkConfig().name}`;
    pill.classList.remove('hidden');
  } catch (error) {
    pill.classList.add('hidden');
  }
}

function rewardsRealmPath() {
  const wallet = window.ArenaWallet;
  const cfg = wallet && typeof wallet.getRewardsConfig === 'function' ? wallet.getRewardsConfig() : null;
  return cfg && cfg.realmPath ? cfg.realmPath : '';
}

function formatRewardsAmount(ugnot) {
  const value = Number(ugnot) / 1e6;
  if (!Number.isFinite(value)) return '0.0000';
  return value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

async function refreshWalletRewards() {
  const wallet = window.ArenaWallet;
  const pill = $('wallet-rewards');
  if (!pill) return;
  const account = wallet && typeof wallet.getAddress === 'function' ? wallet.getAddress() : '';
  const realm = rewardsRealmPath();
  if (!wallet || !wallet.isConnected || !wallet.isConnected() || !account || !realm || typeof wallet.readRewardView !== 'function') {
    pill.classList.add('hidden');
    return;
  }
  try {
    const raw = await wallet.readRewardView(realm, 'claim/' + account);
    const amount = Number(raw);
    $('wallet-rewards-amount').textContent = formatRewardsAmount(Number.isFinite(amount) ? amount : 0);
    const button = $('wallet-claim-btn');
    button.disabled = walletClaimBusy || !(amount > 0);
    button.textContent = walletClaimBusy ? 'CLAIMING…' : 'CLAIM';
    pill.title = `Rewards claimable from the arena · ${wallet.getNetworkConfig().name}`;
    pill.classList.remove('hidden');
  } catch (error) {
    pill.classList.add('hidden');
  }
}

/** Pulls the caller's accrued rewards straight out of the realm (one Adena call). */
async function claimWalletRewards() {
  const wallet = window.ArenaWallet;
  if (!wallet || walletClaimBusy) return;
  const account = wallet.getAddress && wallet.getAddress();
  const realm = rewardsRealmPath();
  if (!account || !realm) {
    walletNote('Connect Adena on a network with a rewards realm first.', 'error');
    return;
  }
  walletClaimBusy = true;
  $('wallet-claim-btn').disabled = true;
  $('wallet-claim-btn').textContent = 'CLAIMING…';
  try {
    const result = await wallet.callRealm('ClaimRewards', [], '', realm);
    if (!result.ok) {
      walletNote(result.error, 'error');
      return;
    }
    walletNote('Claim submitted. Waiting for the payout…', 'success');
    let cleared = false;
    for (let attempt = 0; attempt < 16; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        const raw = await wallet.readRewardView(realm, 'claim/' + account);
        if ((Number(raw) || 0) === 0) { cleared = true; break; }
      } catch (error) { /* keep polling */ }
    }
    walletNote(cleared ? 'Rewards claimed to your wallet.' : 'Claim submitted. Rewards will clear once the chain confirms.', cleared ? 'success' : '');
  } catch (error) {
    walletNote(error.message || String(error), 'error');
  } finally {
    walletClaimBusy = false;
    await refreshWalletRewards();
    await refreshWalletBalance();
  }
}

function refreshWalletUI() {
  const wallet = window.ArenaWallet;
  const connected = !!(wallet && typeof wallet.isConnected === 'function' && wallet.isConnected());
  const button = $('wallet-connect-btn');
  if (button) {
    button.textContent = connected && typeof wallet.getShortAddress === 'function'
      ? `ADENA · ${wallet.getShortAddress()}`
      : 'CONNECT ADENA';
    button.disabled = walletActionBusy;
  }
  const paidPanel = $('paid-room-panel');
  if (paidPanel && !paidPanel.classList.contains('hidden')) paidRoomWalletLabel();
  refreshWalletBalance();
  refreshWalletRewards();
}

function networkShort() {
  return window.ArenaWallet?.getNetworkConfig?.().realmTag || 'ONYX';
}

function paintNetworkSwitch() {
  const wallet = window.ArenaWallet;
  if (!wallet || typeof wallet.getNetworkKey !== 'function') return;
  const current = wallet.getNetworkKey();
  document.querySelectorAll('[data-network-option]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.getAttribute('data-network-option') === current));
  });
}

function switchNetwork(key) {
  const wallet = window.ArenaWallet;
  if (!wallet || typeof wallet.setNetwork !== 'function') return;
  if (wallet.getNetworkKey() === key) return;
  if (state.started || state.roundEnded || state.queueing) {
    if (state.queueing) {
      $('queue-status').textContent = 'LEAVE THE ROOM FIRST';
      $('queue-detail').textContent = 'Switch networks from the lobby before queueing or hosting.';
    }
    return;
  }
  try {
    wallet.setNetwork(key);
    paintNetworkSwitch();
    refreshWalletUI();
    if (paidRoom.code) {
      paidRoom.code = '';
      paidRoomEl('paid-room-stage').classList.add('hidden');
      paidRoomStatus('');
    }
    $('queue-status').textContent = '';
    $('queue-detail').textContent = '';
    walletNote(`Network: ${wallet.getNetworkConfig().name}.`);
  } catch (error) {
    walletNote(error.message || String(error), 'error');
  }
}

document.querySelectorAll('[data-network-option]').forEach((button) => {
  button.addEventListener('click', () => switchNetwork(button.getAttribute('data-network-option')));
});

if (window.ArenaWallet && typeof window.ArenaWallet.onNetworkChange === 'function') {
  window.ArenaWallet.onNetworkChange(() => {
    paintNetworkSwitch();
    refreshWalletUI();
  });
}

async function initializeWallet() {
  const wallet = window.ArenaWallet;
  if (!wallet) {
    refreshWalletUI();
    return;
  }
  const restored = await wallet.restore();
  refreshWalletUI();
  if (!restored.ok && restored.reason === 'wrong-network') walletNote(restored.error, 'error');
}

async function connectAdena() {
  const wallet = window.ArenaWallet;
  if (!wallet) {
    walletNote('Wallet integration unavailable. Reload the game and try again.', 'error');
    return false;
  }
  if (walletActionBusy) return false;
  walletActionBusy = true;
  const button = $('wallet-connect-btn');
  if (button) { button.textContent = 'CONNECTING…'; button.disabled = true; }
  try {
    const result = await wallet.connect();
    if (!result.ok) {
      walletNote(result.error, 'error');
      return false;
    }
    walletNote(`Wallet connected · ${result.shortAddress} · ${wallet.getNetworkConfig().name}`, 'success');
    return true;
  } catch (error) {
    walletNote(error.message || String(error), 'error');
    return false;
  } finally {
    walletActionBusy = false;
    refreshWalletUI();
  }
}

/* ---------------------------------- start --------------------------------- */
/* ---------------------------------- inputs -------------------------------- */
document.addEventListener('pointerdown', unlockGameAudio, { passive: true });
document.addEventListener('keydown', unlockGameAudio);
function refreshAds() {
  state.ads = !!state.adsHeld || !!state.adsLatched;
}

document.addEventListener('keydown', (e) => {
  if (!state.started || state.dead || document.pointerLockElement !== canvas) return;
  keys.add(e.code);
  if (e.code === 'KeyF' && !e.repeat) { state.adsLatched = !state.adsLatched; refreshAds(); }
  if (e.code === 'KeyG' && !e.repeat) startGrenadeCook();
  if (e.code === 'KeyR') startReload();
  if (e.code === 'KeyE' && !e.repeat) startDash();
});
document.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'KeyG') releaseGrenadeCook();
});

document.addEventListener('mousemove', (e) => {
  if (!state.started || state.dead || document.pointerLockElement !== canvas) return;
  const sens = 0.0021 * (camera.fov / 76);
  state.yaw -= e.movementX * sens;
  state.pitch = clampViewPitch(state.pitch - e.movementY * sens);
});

document.addEventListener('mousedown', (e) => {
  if (!state.started || document.pointerLockElement !== canvas) return;
  if (e.button === 2) { if (!state.dead) { state.adsHeld = true; refreshAds(); } return; }
  if (e.button !== 0) return;
  state.shooting = true;
  if (!state.dead) updateFollowCamera(0);
  attemptFire(performance.now());
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 2) { state.adsHeld = false; refreshAds(); return; }
  if (e.button === 0) releasePlayerTrigger();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('pointerlockchange', () => {
  if (!state.started) return;
  const locked = document.pointerLockElement === canvas;
  $('resume-overlay').classList.toggle('hidden', locked);
  if (!locked) {
    clearPlayerInput();
    if (!state.dead) $('resume-btn').focus({ preventScroll: true });
  }
});
function clearPlayerInput() {
  keys.clear();
  releasePlayerTrigger();
}
window.addEventListener('blur', clearPlayerInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearPlayerInput();
});

$('resume-btn').addEventListener('click', requestLock);
canvas.addEventListener('click', () => {
  if (state.started && document.pointerLockElement !== canvas) requestLock();
});

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  viewCamera.aspect = w / h;
  viewCamera.updateProjectionMatrix();
  frameLobbyPodium();
});

$('host-room-btn').addEventListener('click', () => { createRoom().catch((err) => console.error(err)); });
$('join-room-btn').addEventListener('click', () => { joinRoom().catch((err) => console.error(err)); });
$('create-room-mode').addEventListener('click', () => $('room-min-players').focus());
$('join-room-mode').addEventListener('click', () => $('room-code-input').focus());
$('room-actions').addEventListener('focusin', (event) => {
  const joining = event.target.closest('.room-code-field, #join-room-mode');
  $('join-room-mode').setAttribute('aria-pressed', String(Boolean(joining)));
  $('create-room-mode').setAttribute('aria-pressed', String(!joining));
});
$('find-match-btn').addEventListener('click', () => { joinGame().catch((err) => console.error(err)); });
$('room-code-input').addEventListener('input', () => {
  $('room-code-input').value = $('room-code-input').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
});
$('room-monetise').addEventListener('change', () => {
  const monetise = $('room-monetise').checked;
  $('room-min-players').max = monetise ? '10' : String(MAX_ROOM_PLAYERS);
  showPaidRoomPanel(monetise);
});
$('paid-room-wallet-btn').addEventListener('click', async () => {
  await connectAdena();
  paidRoomWalletLabel();
});
$('paid-room-price').addEventListener('input', paidRoomWalletLabel);
$('paid-room-create-btn').addEventListener('click', () => { createPaidRoomDraft().catch((error) => paidRoomStatus(error.message, 'error')); });
$('paid-room-confirm').addEventListener('click', () => { confirmPaidRoom().catch((error) => paidRoomStatus(error.message, 'error')); });
$('paid-room-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(paidRoom.code); paidRoomStatus('Room code copied.'); }
  catch (error) { paidRoomStatus('Select the code and copy it manually.', 'error'); }
});
$('room-code-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') joinRoom().catch((err) => console.error(err));
});
$('multiplayer-demo-btn').addEventListener('click', () => {
  $('multiplayer-entry').close();
  connectToRoom('', 'auto', DEFAULT_MIN_PLAYERS).catch((error) => console.error(error));
});
$('copy-room-link-btn').addEventListener('click', () => { copyRoomInvite().catch(() => {}); });
$('waiting-room-copy-btn').addEventListener('click', () => { copyRoomInvite().catch(() => {}); });
$('leave-room-btn').addEventListener('click', () => cancelQueue());
$('waiting-room-leave-btn').addEventListener('click', () => cancelQueue());
$('waiting-room-start-btn').addEventListener('click', () => { startHostedMatch().catch((error) => console.error('start', error)); });
$('waiting-room-pay-btn').addEventListener('click', () => { payWaitingRoomEntry().catch((error) => console.error('pay', error)); });
$('practice-btn').addEventListener('click', startPractice);
$('weapon-details-btn').addEventListener('click', () => $('weapon-details-dialog').showModal());
$('wallet-connect-btn').addEventListener('click', () => { connectAdena(); });
$('wallet-claim-btn').addEventListener('click', () => { claimWalletRewards(); });
window.addEventListener('arena:rewards-changed', () => { refreshWalletRewards(); refreshWalletBalance(); });
$('respawn-btn').addEventListener('click', completeRespawn);
$('topup-btn').addEventListener('click', topUpForRespawn);
$('return-btn').addEventListener('click', returnToLobby);
$('match-end-return-btn').addEventListener('click', returnToLobby);

/* -------------------------------- main loop ------------------------------- */
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - clock.last) / 1000, 0.05);
  clock.last = now;

  if (state.started && now >= state.roundEndsAt) endMatch(now);

  if (state.queueing) {
    updateQueueUI(countQueuePlayers(state.remoteStates, myId));
    refreshQueue();
    if (state.netReady && now - state.queueLastBroadcast >= 250) {
      state.queueLastBroadcast = now;
      broadcastState(now);
    }
  }

  if (state.started && state.world) {
    updatePlayer(dt, now);
    updateBots(dt, now);
    syncRemotes(dt, now);
    updateProjectiles(dt);
    updateGrenadeCook();
    updateGrenadeAim(now);
    updateGrenades(dt);
    updatePickups(dt, now);
    updateEffects(dt);
    if (state.playerAvatar?.anim) {
      state.playerAvatar.anim.mixer.update(dt);
      alignAvatarFeet(state.playerAvatar);
      alignHeldWeapon(state.playerAvatar);
    }
    for (const ent of [...state.bots, ...state.remotes.values()]) {
      if (ent.anim) {
        ent.anim.mixer.update(dt);
        alignAvatarFeet(ent);
        alignHeldWeapon(ent);
      }
    }
    state.world.update(dt, now / 1000);
    broadcastState(now);
  }
  if (!state.started && lobbyPreviews.length) {
    updateLobbyPreviewLayout();
    for (const entity of lobbyPreviews) {
      if (entity.anim) {
        entity.anim.mixer.update(dt);
        alignAvatarFeet(entity);
        alignHeldWeapon(entity);
      }
    }
  }

  state.adsAmount = THREE.MathUtils.damp(state.adsAmount || 0, state.ads && state.started && !state.dead ? 1 : 0, 12, dt);
  state.recoil = Math.max(0, state.recoil - dt * 7);
  state.muzzle = Math.max(0, state.muzzle - dt * 10);
  const scoped = state.adsAmount > 0.55 && weaponById(state.weaponId).id === 'sniper' && state.started && !state.dead;
  const aiming = state.adsAmount > 0.55 && state.started && !state.dead && !scoped;
  if (viewModel) viewModel.visible = state.adsAmount > 0.25 && !scoped;
  const scope = document.getElementById('scope-overlay');
  if (scope) scope.classList.toggle('hidden', !scoped);
  document.body.classList.toggle('scoped', scoped);
  document.body.classList.toggle('ads', aiming);
  if (viewModel) {
    const hip = viewModel.userData.hipPose || { x: 0.29, y: -0.25, z: -0.56 };
    const sight = viewModel.userData.adsPose || hip;
    const ease = state.adsAmount * state.adsAmount * (3 - 2 * state.adsAmount);
    viewModel.position.x = hip.x + (sight.x - hip.x) * ease;
    viewModel.position.y = hip.y + (sight.y - hip.y) * ease - state.recoil * 0.03 * (1 - 0.5 * ease);
    viewModel.position.z = hip.z + (sight.z - hip.z) * ease + state.recoil * 0.13 * (1 - 0.4 * ease);
    viewModel.rotation.x = (sight.rx || 0) * ease - state.recoil * 0.22 * (1 - 0.6 * ease);
    viewModel.rotation.y = (sight.ry || 0) * ease;
  }
  if (muzzleFlash) {
    muzzleFlash.visible = state.muzzle > 0.12;
    muzzleFlash.scale.setScalar(0.7 + state.muzzle * 0.9);
  }
  if (muzzleLight) muzzleLight.intensity = state.muzzle * 3.2;

  updateHUD(now);
  drawMinimap();
  const lobbyVisible = !state.started && !lobbyScreen.classList.contains('hidden') && !lobbyShell.classList.contains('hidden');
  lobbyBackground.hidden = !lobbyVisible;
  renderer.clear();
  if (state.started) {
    renderer.render(scene, camera);
    renderer.clearDepth();
    renderer.render(viewScene, viewCamera);
  } else if (lobbyVisible) {
    renderer.render(lobbyScene, lobbyCamera);
    if (weaponPreviewRenderer && now - lastWeaponPreviewFrame >= 32) {
      if (!reducedMotion.matches && lastWeaponPreviewFrame) {
        weaponPreviewPivot.rotation.y += Math.min((now - lastWeaponPreviewFrame) / 1000, 0.05) * 0.7;
      }
      lastWeaponPreviewFrame = now;
      weaponPreviewRenderer.render(weaponPreviewScene, weaponPreviewCamera);
    }
  }
}

state.roomId = 'arena-demo';
const inviteRaw = (new URLSearchParams(location.search).get('room') || '').trim();
const inviteCode = normalizeRoomCode(inviteRaw) || (/^[a-z0-9]{12}$/i.test(inviteRaw) ? inviteRaw.toLowerCase() : '');
if (inviteCode) {
  $('room-code-input').value = inviteCode;
}
$('callsign').value = state.callsign;
buildLobbyStage();
const lobbyLayout = new ResizeObserver(frameLobbyPodium);
lobbyLayout.observe(lobbyPodium);
lobbyLayout.observe(document.querySelector('.arena-menu'));
lobbyLayout.observe(lobbyTopbar);
lobbyScreen.addEventListener('scroll', frameLobbyPodium, { passive: true });
frameLobbyPodium();
const mapCarousel = $('map-carousel');
$('map-previous').addEventListener('click', () => cycleArena(-1));
$('map-next').addEventListener('click', () => cycleArena(1));
mapCarousel.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  cycleArena(event.key === 'ArrowLeft' ? -1 : 1);
});
let arenaSwipeStart = null;
$('map-slide').addEventListener('touchstart', (event) => {
  arenaSwipeStart = event.touches.length === 1 ? event.touches[0] : null;
}, { passive: true });
$('map-slide').addEventListener('touchend', (event) => {
  if (!arenaSwipeStart) return;
  const { clientX, clientY } = event.changedTouches[0];
  const dx = clientX - arenaSwipeStart.clientX;
  const dy = clientY - arenaSwipeStart.clientY;
  arenaSwipeStart = null;
  if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) cycleArena(dx < 0 ? 1 : -1);
}, { passive: true });
renderMapCarousel();
const operatorCarousel = $('operator-carousel');
$('operator-previous').addEventListener('click', () => cycleOperator(-1));
$('operator-next').addEventListener('click', () => cycleOperator(1));
operatorCarousel.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  cycleOperator(event.key === 'ArrowLeft' ? -1 : 1);
});
renderOperatorCarousel();
buildWeaponPreview();
renderWeaponCards();
setupMinimapCanvas();
createLobbyPreviews();
loadGameAudio();
loadSoldierModel();
loadWeaponModels();
loadDesertProps();
vfx.load();
updateQueueUI(1);
if (inviteCode) {
  $('queue-detail').textContent = 'Invite code loaded. Enter a callsign and press JOIN ROOM.';
  $('callsign').focus();
}
paintNetworkSwitch();
paintMusicToggle();
$('music-toggle').addEventListener('click', () => setMusicEnabled(!musicEnabled));
document.addEventListener('click', (event) => {
  const button = event.target && event.target.closest ? event.target.closest('button') : null;
  if (button && !button.disabled) playUiSound('uiClick', 0.22);
}, true);
for (const eventName of ['pointerdown', 'keydown']) {
  document.addEventListener(eventName, () => { if (inMainMenu()) startMenuMusic(); }, { passive: true });
}
document.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyM' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
  setMusicEnabled(!musicEnabled);
});
initializeWallet().catch((error) => { console.error(error); walletNote(error.message || String(error), 'error'); });
setInterval(() => { if (!document.hidden) { refreshWalletBalance(); refreshWalletRewards(); } }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshWalletBalance(); refreshWalletRewards(); } });

// Small inspection surface for demos and automated smoke tests.
window.ArenaGame = { state, setupWorld, selectWeapon, registerKill, spawnMedkit, PICKUP, createAvatar, attemptFire, killPlayer, completeRespawn, endMatch, returnToLobby, joinGame, createRoom, joinRoom, startHostedMatch, beginMatch, countQueuePlayers, canStartMatch, normalizeRoomCode, attachAvatarWeapon, loadSoldierModel, loadWeaponModels, playClip, vfx, rewards, referee, audioState: () => ({ buffers: Array.from(audioBuffers.keys()), ambience: ambienceName, ambiencePlaying: !!(ambiencePlayer && ambiencePlayer.isPlaying), context: audioListener.context.state, uiAssets: SOUND_FILES }), musicState: () => ({ enabled: musicEnabled, playing: musicPlaying(), ready: !!musicBuffer, context: audioListener.context.state }), viewState: () => viewModel ? { visible: viewModel.visible, pos: viewModel.position.toArray().map((v) => +v.toFixed(3)), adsPose: viewModel.userData.adsPose, hipPose: viewModel.userData.hipPose, bounds: viewModel.userData.bounds, fov: +camera.fov.toFixed(1), cam: camera.position.toArray().map((v) => +v.toFixed(2)), adsAmount: +(state.adsAmount || 0).toFixed(3) } : null };
requestAnimationFrame(frame);
