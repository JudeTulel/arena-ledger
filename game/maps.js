// Three hand-procedured battlegrounds. Each map owns its palette, geometry,
// lighting, fog, colliders and spawn points.
import * as THREE from 'three';
import { WorldBuilder, makeRandom, terrainNoise } from './world.js?v=5';
import { addProp } from './props.js?v=10';

function wallAlongX(b, z, from, to, gapA, gapB, h, color, thickness = 0.7) {
  const segments = gapA === null ? [[from, to]] : [[from, gapA], [gapB, to]];
  for (const [a, c] of segments) {
    if (c - a <= 0.1) continue;
    b.box((a + c) / 2, h / 2, z, c - a, h, thickness, color, { collide: true });
  }
}

function wallAlongZ(b, x, from, to, gapA, gapB, h, color, thickness = 0.7) {
  const segments = gapA === null ? [[from, to]] : [[from, gapA], [gapB, to]];
  for (const [a, c] of segments) {
    if (c - a <= 0.1) continue;
    b.box(x, h / 2, (a + c) / 2, thickness, h, c - a, color, { collide: true });
  }
}

function crateStack(b, x, z, count, size = 1.5, color = 0x526273) {
  for (let i = 0; i < count; i++) {
    const y = size / 2 + i * size;
    b.box(x, y, z, size, size, size, color, { collide: true, roughness: 0.6, metalness: 0.35 });
    b.box(x, y + size / 2 - 0.045, z, size * 0.92, 0.08, size * 0.92, 0xf0a23b,
      { collide: false, emissive: 0xa85a10, emissiveIntensity: 0.55, shootable: false });
  }
}

/* -------------------------------------------------------------------------- */
/* 1. THE FOUNDRY — indoor close-quarters arena with a mezzanine and glazing  */
/* -------------------------------------------------------------------------- */
function buildFoundry(scene, ctx = {}) {
  const b = new WorldBuilder(scene, {
    sky: 0x0a111a,
    fogColor: 0x0c1520,
    fogDensity: 0.011,
    hemiSky: 0x9fc4dd,
    hemiGround: 0x2c3644,
    hemiIntensity: 1.35,
    sunColor: 0xffd6a5,
    sunIntensity: 0.95,
    ambientColor: 0xa9c6dd,
    ambientIntensity: 0.8,
    bounds: { minX: -29, maxX: 29, minZ: -29, maxZ: 29 },
    playerSpawns: [new THREE.Vector3(0, 0, 21), new THREE.Vector3(4, 0, 23)],
    botSpawns: [
      new THREE.Vector3(-23, 0, -22), new THREE.Vector3(21, 0, -21),
      new THREE.Vector3(-21, 0, 20), new THREE.Vector3(22, 0, 9),
      new THREE.Vector3(0, 0, -23)
    ]
  });

  const concrete = 0x394654;
  const wall = 0x4b5a6b;
  const metal = 0x5e6f80;

  // Warm dusk visible through the glazing.
  b.sky({ zenith: 0x14263d, horizon: 0xd98a4a, ground: 0x20160f, sunDir: [0.55, 0.16, 0.82], sunTint: 0xffd2a0 });

  b.box(0, -0.2, 0, 62, 0.4, 62, 0x2a3543, { collide: false });
  b.box(0, 7.2, 0, 62, 0.4, 62, 0x1b2531, { collide: false, shootable: false });
  // Ceiling trusses.
  for (let x = -27; x <= 27; x += 6) {
    b.box(x, 6.55, 0, 0.3, 0.5, 58, 0x2a3742, { collide: false, shootable: false, roughness: 0.6, metalness: 0.4 });
  }
  for (let z = -24; z <= 24; z += 8) {
    b.box(0, 6.2, z, 58, 0.12, 0.3, 0x222d38, { collide: false, shootable: false, roughness: 0.6, metalness: 0.4 });
  }

  // Outer shell: window walls with large glazing instead of blank concrete.
  b.windowWall('x', -31, -31, 31, 1.1, 4.7, 7, { color: concrete, panes: 10, glassGlow: 0.5 });
  b.windowWall('x', 31, -31, 31, 1.1, 4.7, 7, { color: concrete, panes: 10, glassGlow: 0.5 });
  b.windowWall('z', -31, -31, 31, 1.1, 4.7, 7, { color: concrete, panes: 10, glassGlow: 0.5 });
  b.windowWall('z', 31, -31, 31, 1.1, 4.7, 7, { color: concrete, panes: 10, glassGlow: 0.5 });

  // Interior rooms and corridors with door gaps.
  wallAlongZ(b, -10, -30, 14, -7, -2, 6, wall);
  wallAlongX(b, 2, -30, 16, -16, -11, 6, wall);
  wallAlongZ(b, 12, 2, 30, 12, 17, 6, wall);
  wallAlongX(b, -13, -10, 30, 4, 9, 6, wall);
  wallAlongZ(b, 0, -30, -13, -23, -18, 6, metal);
  wallAlongX(b, 21, 12, 31, 20, 25, 6, metal);

  // Structural pillars.
  for (const [x, z] of [[-27, -27], [27, -27], [-27, 27], [27, 27], [-10, 2], [12, -13]]) {
    b.box(x, 3, z, 1.5, 6, 1.5, metal, { collide: true });
  }

  // Mezzanine along the north wall, reached by two stair flights.
  b.catwalk(-18, 2.85, -28.0, 18, 3.4, { rails: ['s'], color: 0x41525f });
  b.catwalk(14, 2.85, -28.0, 6, 3.4, { rails: ['s'], color: 0x41525f, noPosts: true });
  b.stairs(-24.5, 0, -22.6, { steps: 10, rise: 0.285, run: 0.44, width: 2.2, axis: 'z', dir: -1, color: 0x53606d });
  b.stairs(4.2, 0, -22.6, { steps: 10, rise: 0.285, run: 0.44, width: 2.2, axis: 'z', dir: -1, color: 0x53606d });
  // Crates on the mezzanine, visible from below.
  b.box(-20, 3.5, -28.4, 1.6, 1.3, 1.6, 0x526273, { collide: true, roughness: 0.6, metalness: 0.35 });
  b.box(16, 3.5, -28.4, 1.6, 1.3, 1.6, 0x526273, { collide: true, roughness: 0.6, metalness: 0.35 });

  // Shipping containers used as hard cover.
  b.container(-22, 0, 16, 0.28, 0x2f6d8f);
  b.container(21, 0, -4, -0.18, 0x8a4a2c);
  b.container(20.5, 2.6, -4.4, -0.18, 0x2f6d8f, { h: 2.4 });
  b.container(24, 0, 25, Math.PI / 2, 0x3c7a55, { w: 5.4 });

  // Barrels, pipes and vents.
  for (const [x, z, c] of [[-14, 8, 0xb5562b], [-13.2, 9.2, 0x2f6d8f], [8, -21, 0xb5562b], [26, 6, 0x8f9aa5], [-26, 6, 0xb5562b]]) {
    b.barrel(x, 0, z, c);
  }
  b.pipe(-28, 5.4, -6, 28, 5.4, -6, 0.22, 0x6d7d8c);
  b.pipe(-28, 5.4, -6.6, 28, 5.4, -6.6, 0.12, 0x8d9aa6);
  b.pipe(9, 0.2, -14, 9, 5.4, -14, 0.18, 0x6d7d8c);

  // Crates, stacks and low cover.
  [
    [-20, -9, 2], [-24, -5, 1], [-17, -16, 1], [-4, -20, 2], [5, -25, 1],
    [20, -8, 2], [24, -14, 1], [17, 8, 1], [20, 18, 2], [4, 12, 1],
    [-4, 26, 2], [-19, 8, 1], [-25, 14, 2], [7, -5, 1], [25, 25, 1]
  ].forEach(([x, z, n]) => crateStack(b, x, z, n));

  // Overhead light strips and glowing wall panels.
  for (const x of [-20, -6, 8, 22]) {
    for (const z of [-20, 0, 20]) {
      b.box(x, 6.85, z, 5, 0.09, 0.36, 0xbfe9ff,
        { emissive: 0x69bcd8, emissiveIntensity: 1.4, shootable: false });
    }
  }
  // Emissive sconces under the mezzanine edge.
  for (const x of [-24, -18, -12, 2, 8, 14, 17]) {
    b.box(x, 2.7, -26.2, 0.5, 0.12, 0.2, 0xffb066, { emissive: 0xff8a3a, emissiveIntensity: 1.6, shootable: false });
  }
  b.box(-30.5, 3.5, 0, 0.12, 1.2, 8, 0xff8c42, { emissive: 0xff6a1e, emissiveIntensity: 1.2, shootable: false });
  b.box(30.5, 3.5, 0, 0.12, 1.2, 8, 0x45d7ff, { emissive: 0x1f9dc9, emissiveIntensity: 1.2, shootable: false });

  b.pointLight(-22, 5.5, -18, 0xffa055, 75, 26);
  b.pointLight(20, 5.5, 16, 0x59c8ff, 75, 26);
  b.pointLight(0, 5.5, 0, 0xffd7a0, 55, 22);
  b.pointLight(-18, 5.5, 20, 0x59c8ff, 60, 22);
  b.pointLight(-16, 4.2, -24, 0xffa055, 45, 18);

  // Glowing embers drifting up from the barrel cluster and a floor vent.
  b.emit(ctx.vfx, 'ember', new THREE.Vector3(-13.5, 1.05, 8.6), 0.22, {
    additive: true, color: 0xff9a4a, size: 0.16, size1: 0.04, life: 1.8,
    vel: new THREE.Vector3(0.1, 0.85, 0.05), gravity: -0.15, drag: 0.4, opacity: 0.9, fadeIn: 0.15, jitter: 0.5,
  });
  b.emit(ctx.vfx, 'ember', new THREE.Vector3(8, 0.9, -21), 0.45, {
    additive: true, color: 0xffb066, size: 0.12, size1: 0.03, life: 2.4,
    vel: new THREE.Vector3(0, 0.6, 0), drag: 0.3, opacity: 0.75, fadeIn: 0.2, jitter: 0.35,
  });

  return b;
}

/* -------------------------------------------------------------------------- */
/* 2. VERDANT RUINS — rolling jungle terrain with trees and broken stonework  */
/* -------------------------------------------------------------------------- */
function buildJungle(scene, ctx = {}) {
  const b = new WorldBuilder(scene, {
    sky: 0x234733,
    fogColor: 0x3d6b52,
    fogDensity: 0.022,
    hemiSky: 0xa6e0a2,
    hemiGround: 0x1d331f,
    hemiIntensity: 0.95,
    ambientIntensity: 0.4,
    sunColor: 0xffe6a8,
    sunIntensity: 0.85,
    sunPos: [18, 38, -12],
    bounds: { minX: -37, maxX: 37, minZ: -37, maxZ: 37 },
    playerSpawns: [new THREE.Vector3(0, 0, 21), new THREE.Vector3(4, 0, 24)],
    botSpawns: [
      new THREE.Vector3(-22, 0, -19), new THREE.Vector3(22, 0, -17),
      new THREE.Vector3(-20, 0, 21), new THREE.Vector3(20, 0, 19),
      new THREE.Vector3(0, 0, -25)
    ]
  });

  b.sky({ zenith: 0x2b5a6b, horizon: 0xc8e0b8, ground: 0x18271a, sunDir: [0.42, 0.38, -0.3], sunTint: 0xfff0c0 });

  // Rolling terrain: flat in the ruin courtyard, hills further out.
  const hills = (x, z) => {
    const r = Math.hypot(x, z);
    const edge = Math.min(1, Math.max(0, (r - 15) / 14));
    const rim = Math.min(1, Math.max(0, (38 - r) / 6));  // keep the arena edge flat
    return terrainNoise(x, z, 3.7) * 1.5 * edge * rim;
  };
  b.setTerrain(hills);
  b.terrain(120, 120, 96, hills, 0x24402a, 0x4a7a45, { y: 0, shootable: false });

  const rand = makeRandom(90210);
  const spawns = [...b.playerSpawns, ...b.botSpawns];
  const clearOfSpawns = (x, z, d) => spawns.every((p) => Math.hypot(p.x - x, p.z - z) > d);

  // Dirt clearings and dark undergrowth patches follow the terrain.
  for (let i = 0; i < 34; i++) {
    const x = (rand() * 2 - 1) * 36;
    const z = (rand() * 2 - 1) * 36;
    b.cylinder(x, hills(x, z) + 0.015, z, 1.4 + rand() * 3.4, 1.6 + rand() * 3.6, 0.03,
      rand() > 0.5 ? 0x53452c : 0x24402a, { segments: 9, collide: false, shootable: false });
  }

  // Tall, thinned conifer forest from the Boletus forest kit. Trees are scaled so
  // the lowest boughs sit well above head height (characters walk under them);
  // trunk-only colliders let players slip beneath while the crown catches bullets.
  const treeKinds = [
    ['pine_tree', 0.4, 0.52, [0x2e5c3c, 0x356b44, 0x28503a, 0x3b7247]],
    ['cedar_tree_03', 0.62, 0.78, [0x35643f, 0x3f7047, 0x2e5838, 0x477a4c]],
    ['larch_tree', 0.5, 0.64, [0x74994a, 0x82a854, 0x688c41, 0x8bb05c]],
  ];
  const treeSpots = [];
  let planted = 0;
  for (let tries = 0; tries < 620 && planted < 32; tries++) {
    const x = (rand() * 2 - 1) * 36;
    const z = (rand() * 2 - 1) * 36;
    if (!clearOfSpawns(x, z, 11.0)) continue;                // rear camera boom + canopy radius stay clear of spawns
    if (Math.abs(x) < 16.2 && Math.abs(z) < 16.2) continue; // keep the ruin courtyard and its walls open
    if (z > 17 && Math.abs(x) < 11) continue;               // open the southern spawn lane
    if (treeSpots.some(([px, pz]) => Math.hypot(px - x, pz - z) < 8.2)) continue;
    const [kind, s0, s1, cols] = treeKinds[Math.floor(rand() * treeKinds.length)];
    addProp(b, kind, x, z, {
      scale: s0 + rand() * (s1 - s0), rotY: rand() * Math.PI * 2,
      recolor: cols[Math.floor(rand() * cols.length)], recolorKinds: ['atlas'],
      collider: 'trunk', fallback: [2.2, 6, 2.2],
    });
    treeSpots.push([x, z]);
    planted++;
  }

  // Ruined stone courtyard with a raised shrine terrace and stairs.
  const stone = 0x70765f;
  const moss = 0x48613e;
  wallAlongX(b, -12, -15, 15, -3, 3, 4.2, stone, 1.2);
  wallAlongX(b, 12, -15, 15, -4, 2, 3.6, stone, 1.2);
  wallAlongZ(b, -15, -12, 12, -2, 4, 4.6, stone, 1.2);
  wallAlongZ(b, 15, -12, 12, -5, 1, 3.2, stone, 1.2);

  // Raised terrace at the north side of the courtyard.
  b.box(0, 0.45, -9.5, 11, 0.9, 4.4, stone, { collide: true, platform: true, roughness: 0.9 });
  b.stairs(0, 0, -6.4, { steps: 4, rise: 0.225, run: 0.4, width: 3.2, axis: 'z', dir: -1, color: stone });
  b.box(0, 1.15, -11.3, 6.4, 0.5, 0.6, stone, { collide: true });
  b.box(-1.8, 2.1, -11.3, 0.5, 1.4, 0.6, stone, { collide: true });
  b.box(1.8, 2.1, -11.3, 0.5, 1.4, 0.6, stone, { collide: true });

  for (const [x, z, h] of [[-8, -8, 5], [8, -8, 3.5], [-8, 8, 4], [8, 8, 5.5]]) {
    b.box(x, h / 2, z, 1.4, h, 1.4, stone, { collide: true });
    b.box(x, h - 0.2, z, 1.6, 0.4, 1.6, moss, { collide: false });
  }
  // Broken archway at the centre.
  b.box(-2.6, 1.8, 0, 1.1, 3.6, 1.1, stone, { collide: true });
  b.box(2.6, 1.8, 0, 1.1, 3.6, 1.1, stone, { collide: true });
  b.box(0, 3.7, 0, 7, 0.8, 1.3, stone, { collide: true });
  b.box(0, 4.1, 0, 5.4, 0.16, 1.4, moss, { collide: false });

  // Fallen blocks and scattered boulders sit on the ground.
  for (let i = 0; i < 26; i++) {
    const x = (rand() * 2 - 1) * 34;
    const z = (rand() * 2 - 1) * 34;
    if (!clearOfSpawns(x, z, 3)) continue;
    const base = hills(x, z);
    if (rand() > 0.55) {
      b.rock(x, base + 0.45, z, 0.7 + rand() * 0.9, stone,
        { collide: true, rotY: rand() * 3, sy: 0.65 });
    } else {
      b.box(x, base + 0.4, z, 2 + rand() * 1.5, 0.8, 1.5, moss,
        { collide: true, rotY: rand() * 1.2 });
    }
  }

  // A supply cache: container and drums half swallowed by the growth.
  b.container(-21, hills(-21, 14), 14, 0.5, 0x3f5a44, { h: 2.4 });
  b.barrel(-18.4, hills(-18.4, 12.4), 12.4, 0x5a6b52);
  b.barrel(-19.2, hills(-19.2, 11.2), 11.2, 0x4a5a44);

  // Forest floor: ferns, plantains, dandelions and porcini from the same kit.
  const scatter = (name, count, s0, s1) => {
    let placed = 0;
    for (let tries = 0; tries < count * 8 && placed < count; tries++) {
      const x = (rand() * 2 - 1) * 35;
      const z = (rand() * 2 - 1) * 35;
      if (!clearOfSpawns(x, z, 2.2)) continue;
      if (Math.abs(x) < 5 && Math.abs(z) < 5) continue;
      addProp(b, name, x, z, {
        scale: s0 + rand() * (s1 - s0), rotY: rand() * Math.PI * 2,
        collide: false, shootable: false, fallback: [0.5, 0.5, 0.5],
      });
      placed++;
    }
  };
  scatter('fern', 80, 1.0, 1.7);
  scatter('plantain', 40, 1.0, 1.6);
  scatter('dandelion_02', 32, 1.2, 1.9);
  scatter('boletus_edulis', 26, 1.3, 2.0);

  // Mossy stumps: solid little obstacles kept out of the courtyard and spawns.
  for (let placed = 0, tries = 0; placed < 8 && tries < 180; tries++) {
    const x = (rand() * 2 - 1) * 35;
    const z = (rand() * 2 - 1) * 35;
    if (!clearOfSpawns(x, z, 5)) continue;
    if (Math.abs(x) < 16.2 && Math.abs(z) < 16.2) continue;
    if (treeSpots.some(([px, pz]) => Math.hypot(px - x, pz - z) < 2.6)) continue;
    addProp(b, 'stump', x, z, { scale: 0.55 + rand() * 0.3, rotY: rand() * Math.PI * 2, fallback: [1.2, 1.2, 1.2] });
    placed++;
  }

  b.pointLight(0, 6, 0, 0xc8ff9a, 1.25, 28);
  b.pointLight(-18, 5, 18, 0x9fe0a0, 0.8, 22);
  b.pointLight(18, 5, -18, 0x9fe0a0, 0.7, 22);

  // Ground mist rolling through the trees.
  for (const [mx, mz] of [[-14, 10], [16, -8], [-6, -18], [20, 16], [-24, -6]]) {
    b.emit(ctx.vfx, 'smokeSoft', new THREE.Vector3(mx, hills(mx, mz) + 0.9, mz), 1.6, {
      color: 0xb9d6c0, size: 5.5, size1: 8.5, life: 7, opacity: 0.16,
      vel: new THREE.Vector3(0.25, 0.02, 0.1), drag: 0.05, fadeIn: 0.35, fadePow: 1.2, jitter: 3, drift: 0.6,
    });
  }

  return b;
}

/* -------------------------------------------------------------------------- */
/* 3. SUNKEN ATOLL — desert island with dunes, water, palms and bleached rock */
/* -------------------------------------------------------------------------- */
function buildAtoll(scene, ctx = {}) {
  const b = new WorldBuilder(scene, {
    sky: 0x8acbe8,
    groundHeight: 0.02,
    fogColor: 0xbcdde4,
    fogDensity: 0.0058,
    hemiSky: 0xe8f7ff,
    hemiGround: 0xa88755,
    hemiIntensity: 1.0,
    sunColor: 0xfff1c9,
    sunIntensity: 1.25,
    sunPos: [30, 44, 20],
    // Bounds sit far out in deep water; the real limit is the wading depth
    // (knee-high surf) enforced by WorldBuilder.blocked, not an early wall.
    bounds: { minX: -46, maxX: 46, minZ: -46, maxZ: 46 },
    waterLevel: -0.55,
    maxWadeDepth: 0.45,
    playerSpawns: [new THREE.Vector3(0, 0, 19), new THREE.Vector3(5, 0, 21)],
    botSpawns: [
      new THREE.Vector3(-17, 0, -12), new THREE.Vector3(15, 0, -15),
      new THREE.Vector3(-19, 0, 13), new THREE.Vector3(19, 0, 15),
      new THREE.Vector3(0, 0, -21)
    ]
  });

  b.sky({ zenith: 0x2f78b8, horizon: 0xf6dfae, ground: 0x7a6137, sunDir: [0.5, 0.3, 0.4], sunTint: 0xfff3cf });

  const rand = makeRandom(424242);
  const spawns = [...b.playerSpawns, ...b.botSpawns];
  const clearOfSpawns = (x, z, d) => spawns.every((p) => Math.hypot(p.x - x, p.z - z) > d);

  // Ocean with a gently animated surface.
  const water = b.ground(280, 280, 0x1f86ab, -0.55,
    { segsX: 48, segsZ: 48, transparent: true, opacity: 0.88, roughness: 0.25, metalness: 0.12 });
  const basePositions = Float32Array.from(water.geometry.attributes.position.array);
  b.animate((dt, time) => {
    const attr = water.geometry.attributes.position;
    for (let i = 0; i < attr.count; i++) {
      const x = basePositions[i * 3];
      const y = basePositions[i * 3 + 1];
      attr.array[i * 3 + 2] = Math.sin(x * 0.09 + time * 1.1) * 0.18 + Math.cos(y * 0.12 + time * 0.8) * 0.14;
    }
    attr.needsUpdate = true;
  });

  // Dunes in the middle, then a continuous beach sloping under the sea:
  // waterline at r ~33, knee-deep surf up to r ~35.4, deeper water (blocked)
  // beyond that. The terrain mesh runs well past the swim line so the map
  // edge is never visible above the surface.
  const ground = (x, z) => {
    const r = Math.hypot(x, z);
    const edge = Math.min(1, Math.max(0, (r - 12) / 12));
    const rim = Math.min(1, Math.max(0, (31 - r) / 7));
    let y = 0.02 + terrainNoise(x * 0.9, z * 0.9, 11.3) * 0.7 * edge * rim;
    if (r > 30) y -= (r - 30) * 0.19;
    return y;
  };
  b.setTerrain(ground);
  b.terrain(108, 108, 108, ground, 0xc9a86c, 0xf0d69a, { shootable: false });

  // Shoreline foam ring at the waterline, pulsing gently.
  const foamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  const foam = new THREE.Mesh(new THREE.RingGeometry(32.6, 33.5, 72), foamMat);
  foam.rotation.x = -Math.PI / 2;
  foam.position.y = -0.5;
  b.group.add(foam);
  b.animate((dt, time) => {
    const k = 0.5 + 0.5 * Math.sin(time * 0.9);
    foam.scale.setScalar(0.982 + k * 0.036);
    foamMat.opacity = 0.14 + k * 0.22;
  });

  // Palms: leaning segmented trunks with broad fronds.
  function palm(x, z, scale = 1) {
    const base = ground(x, z);
    const lean = (rand() - 0.5) * 0.55;
    const leanZ = (rand() - 0.5) * 0.55;
    const segments = 5;
    const segH = 1.5 * scale;
    for (let i = 0; i < segments; i++) {
      const t = i / segments;
      b.cylinder(x + lean * t * t * 3, base + segH * (i + 0.5), z + leanZ * t * t * 3,
        0.22 * scale - t * 0.06, 0.26 * scale - t * 0.06, segH + 0.05, 0x8b643b,
        { collide: i < 2, segments: 6, rotZ: lean * 0.3 });
    }
    const cx = x + lean * 3;
    const cz = z + leanZ * 3;
    const top = base + segments * segH;
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const frond = b.box(cx + Math.cos(a) * 1.3 * scale, top + 0.15, cz + Math.sin(a) * 1.3 * scale,
        2.8 * scale, 0.12, 0.75 * scale, k % 2 ? 0x3f9b54 : 0x4fb262,
        { collide: false, rotY: -a, rotZ: -0.22, shootable: true });
      frond.material.side = THREE.DoubleSide;
    }
    b.sphere(cx, top + 0.1, cz, 0.35 * scale, 0x6d4e2c, { collide: false, segments: 8, shootable: false });
  }
  const palmSpots = [
    [-24, -6], [-21, 10], [-12, 22], [7, 25], [22, 19], [26, 2],
    [22, -18], [8, -26], [-9, -25], [-25, -19], [-4, 12], [14, 5]
  ];
  palmSpots.forEach(([x, z]) => palm(x, z, 0.85 + rand() * 0.4));

  // Weathered ruins, boulders and shipwreck crates.
  const limestone = 0xb8ab8e;
  b.box(-6, 2, -6, 1.4, 4, 1.4, limestone, { collide: true });
  b.box(6, 2, -6, 1.4, 4, 1.4, limestone, { collide: true });
  b.box(0, 4.25, -6, 9, 0.7, 1.5, limestone, { collide: true });
  b.box(-13, 1.6, 5, 7, 3.2, 1.1, limestone, { collide: true });
  b.box(13, 1.2, 8, 6, 2.4, 1.1, limestone, { collide: true });
  b.box(0, 0.75, 12, 5, 1.5, 1.4, limestone, { collide: true, platform: true });

  // Beached container and drums.
  b.container(19, 0, -2, 0.42, 0x8a4a2c, { h: 2.5 });
  b.container(18.4, 2.5, -2.3, 0.42, 0x2f6d8f, { h: 2.3 });
  b.barrel(-16, 0, -6, 0xb5562b);
  b.barrel(-15.2, 0, -4.8, 0x8f9aa5);

  for (let i = 0; i < 30; i++) {
    const a = rand() * Math.PI * 2;
    const d = 8 + rand() * 22;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (!clearOfSpawns(x, z, 3)) continue;
    if (Math.hypot(x, z) > 29) continue; // keep boulders on dry sand
    b.rock(x, ground(x, z) + 0.35, z, 0.6 + rand() * 1.1, rand() > 0.5 ? 0x938d7e : 0xa8a08c,
      { collide: true, rotY: rand() * 6, sy: 0.7 });
  }
  crateStack(b, -10, -14, 2, 1.4, 0x9a7950);
  crateStack(b, 11, 14, 1, 1.4, 0x9a7950);
  crateStack(b, 3, -17, 2, 1.4, 0x9a7950);

  // Weathered posts on the beach.
  for (const [x, z] of [[-28, 3], [28, -6], [-15, -26]]) {
    b.cylinder(x, 1.1, z, 0.16, 0.2, 2.2, 0x7b5c3d, { collide: true, segments: 6 });
  }

  // Light surf haze along the shoreline.
  for (const [sx, sz] of [[-30, 8], [30, -10], [6, -31], [-18, 26]]) {
    b.emit(ctx.vfx, 'smokeSoft', new THREE.Vector3(sx, 0.2, sz), 2.2, {
      color: 0xffffff, size: 4, size1: 7, life: 5, opacity: 0.14,
      vel: new THREE.Vector3(0.2, 0.1, 0.05), drag: 0.05, fadeIn: 0.3, fadePow: 1.2, jitter: 2.5, drift: 0.5,
    });
  }

  return b;
}


/* -------------------------------------------------------------------------- */
/* 4. DUST BASTION — sun-bleached sand fort: towers, ruined walls, bus wrecks   */
/* -------------------------------------------------------------------------- */
function buildBastion(scene, ctx = {}) {
  const b = new WorldBuilder(scene, {
    sky: 0x223a5e,
    groundHeight: 0.02,
    fogColor: 0xe6aa6d,
    fogDensity: 0.0072,
    hemiSky: 0xffe3bb,
    hemiGround: 0x855636,
    hemiIntensity: 1.12,
    sunColor: 0xffd09a,
    sunIntensity: 1.5,
    sunPos: [26, 28, 18],
    ambientColor: 0xffd7ac,
    ambientIntensity: 0.26,
    bounds: { minX: -31, maxX: 31, minZ: -31, maxZ: 31 },
    playerSpawns: [new THREE.Vector3(0, 0, 25), new THREE.Vector3(-5, 0, 27)],
    botSpawns: [
      new THREE.Vector3(-16, 0, -23), new THREE.Vector3(24, 0, -30),
      new THREE.Vector3(-26, 0, 14), new THREE.Vector3(26, 0, 13),
      new THREE.Vector3(0, 0, -26)
    ]
  });

  b.sky({ zenith: 0x1e3459, horizon: 0xf4b175, ground: 0x6d4728, sunDir: [0.55, 0.2, 0.32], sunTint: 0xffd9a6 });

  const rand = makeRandom(30317);
  const dunes = (x, z) => {
    const r = Math.hypot(x, z);
    const edge = Math.min(1, Math.max(0, (r - 24) / 11));
    return terrainNoise(x * 0.72 + 4.3, z * 0.72 - 1.8, 9.1) * 1.5 * edge;
  };
  b.setTerrain(dunes);
  b.terrain(104, 104, 104, dunes, 0xc89a5d, 0xf0d190, { y: 0.01, shootable: false });

  // Horizon dune slabs and mesas beyond the play space.
  const horizon = [
    ['env_terrain_desert_01b', -66, -26, 1.45, 0.5],
    ['env_terrain_desert_01c', 64, -38, 1.7, 2.1],
    ['env_terrain_desert_01b', 8, -74, 1.5, 1.1],
    ['env_terrain_desert_01c', -42, 66, 1.5, 3.4],
    ['env_terrain_rock_desert_01b', 58, 40, 1.35, 0.8],
    ['env_terrain_rock_desert_01c', -62, -58, 1.4, 2.6],
  ];
  for (const [m, x, z, s, ry] of horizon) {
    addProp(b, m, x, z, { scale: s, rotY: ry, y: -0.5, collide: false, shootable: false });
  }

  // Corner towers of the fort.
  addProp(b, 'bld_tower_main_02a', 11.7, 11.7, { scale: 0.55, rotY: 0.08 });
  addProp(b, 'bld_tower_main_01a', -11.7, 11.7, { scale: 0.6, rotY: Math.PI });
  addProp(b, 'bld_tower_main_01b', -11.7, -11.7, { scale: 0.6, rotY: Math.PI });
  addProp(b, 'bld_tower_main_01a', 11.7, -11.7, { scale: 0.58, rotY: 2.3 });

  // Crenellated walls with a gate on every side.
  const walls = [
    ['bld_wall_straight_01c', -8.7, -12, Math.PI, 0.47],
    ['bld_wall_straight_01d', 8.7, -12, 0, 0.5],
    ['bld_wall_straight_01e', -8.8, 12, 0, 0.5],
    ['bld_wall_straight_01a', 8.8, 12, Math.PI, 0.5],
    ['bld_wall_straight_01b', 12, -8.6, -Math.PI / 2, 0.5],
    ['bld_wall_straight_01d', 12, 8.8, Math.PI / 2, 0.46],
    ['bld_wall_straight_01a', -12, -8.4, Math.PI / 2, 0.55],
    ['bld_wall_straight_01b', -12, 8.4, -Math.PI / 2, 0.55],
  ];
  for (const [m, x, z, ry, s] of walls) addProp(b, m, x, z, { scale: s, rotY: ry, dy: -0.06 });

  // Courtyard: market deck, flag, washing line and cover.
  addProp(b, 'wooden_floor_01c', 0, 1.6, { scale: 0.62, rotY: 0.06, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'wooden_floor_01a', -6.4, -5.4, { scale: 0.55, rotY: 0.5, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'wooden_floor_01b', 6.3, 4.6, { scale: 0.85, rotY: -0.4, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'wooden_floor_01e', 6.6, 3.4, { scale: 0.5, rotY: 1.2, dy: 0.03, collide: false, shootable: false });
  addProp(b, 'prop_flag_01a', 0, 2.2, { scale: 1.3, rotY: 0.2, collide: false, shootable: false });
  addProp(b, 'prop_washing_comp', -8.7, -7.3, { scale: 1.05, rotY: 0.65 });

  crateStack(b, 0.2, -1.6, 2, 1.5, 0xa87f4f);
  crateStack(b, -3.3, -3.4, 1, 1.4, 0x9c7446);
  crateStack(b, 3.4, -4.6, 1, 1.4, 0xa87f4f);
  b.box(0, 0.5, 5.9, 3.2, 1.0, 0.9, 0xb58a56, { collide: true, rotY: 0.15 });

  // Camp in the south-east corner.
  addProp(b, 'prop_fireplace_01a', 8.4, 8.3, { scale: 1.6, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'prop_cauldron_01a', 7.2, 8.9, { scale: 1.3 });

  const barrels = [
    [-4.7, 4.6, 0.4, 1.0], [4.9, -2.6, 1.1, 1.05], [-2.6, -7.6, 0.2, 0.95],
    [2.8, 6.9, 2.0, 0.9], [-9.4, 2.6, 0.9, 1.0], [9.3, -5.4, 0.3, 1.0],
    [5.2, 8.0, 0.5, 1.0], [5.7, 9.0, 2.2, 0.9],
  ];
  for (const [x, z, ry, s] of barrels) addProp(b, 'prop_barrel_01a', x, z, { scale: s, rotY: ry });

  // Outside: wrecked buses, dry-docked raft, rock outcrops.
  addProp(b, 'bus_01a', 17.8, 5.0, { scale: 1.05, rotY: 1.15, rotZ: 0.07, dy: -0.18, recolor: 0xb98548 });
  addProp(b, 'bus_01b', -18.2, -5.4, { scale: 0.92, rotY: -0.38, rotZ: -0.05, dy: -0.12, recolor: 0xa8573a });
  addProp(b, 'wehicule_raft_01a', -18.6, 14.2, { scale: 1.35, rotY: 0.6 });

  const rocks = [
    ['env_terrain_rock_desert_01b', 23.0, -21.5, 0.62, 2.3],
    ['env_terrain_rock_desert_01c', 23.4, 22.0, 0.72, 0.4],
    ['env_terrain_rock_desert_01c', -23.6, -22.4, 0.75, 2.9],
    ['env_terrain_rock_desert_01b', -24.0, 23.0, 0.55, 1.2],
    ['env_terrain_rock_desert_01d', 16.2, 21.6, 1.4, 0.8],
    ['env_terrain_rock_desert_01d', -21.0, -13.2, 1.2, 2.0],
    ['env_rocks_sand_01c', -18.6, -18.2, 0.85, 0.4],
    ['env_rocks_sand_01c', 20.4, -12.0, 0.75, 1.7],
    ['env_rocks_sand_01c', 18.6, 14.6, 0.6, 2.6],
    ['env_rocks_sand_01a', 16.6, -1.6, 1.15, 0.9],
    ['env_rocks_sand_01a', -16.2, 8.2, 1.05, 2.2],
    ['env_rocks_sand_01a', 9.8, 21.8, 0.9, 0.4],
    ['env_rocks_p_flat_01b', 13.2, 20.0, 0.75, 0.5],
    ['env_rocks_p_flat_01b', -17.4, 2.4, 0.7, 1.6],
  ];
  for (const [m, x, z, s, ry] of rocks) addProp(b, m, x, z, { scale: s, rotY: ry });

  // Dead trees, cacti and tufts of dry grass.
  addProp(b, 'env_plants_tree_01a', -21.4, 4.2, { scale: 0.85, rotY: 0.7 });
  addProp(b, 'env_plants_tree_01b', 21.2, -10.4, { scale: 0.62, rotY: 2.1 });
  addProp(b, 'env_plants_tree_01b', -9.5, -24.6, { scale: 0.5, rotY: 0.3 });

  const cacti = [
    ['env_plants_cactus_01c', 17.9, 17.2, 1.5, 0.4], ['env_plants_cactus_01b', 19.0, -1.8, 1.5, 2.0],
    ['env_plants_cactus_01c', -15.4, -12.8, 1.25, 1.1], ['env_plants_cactus_01b', -24.6, 1.2, 1.6, 0.2],
    ['env_plants_cactus_01a', 6.2, 22.9, 1.4, 0.8], ['env_plants_cactus_dry_01c', -15.2, 18.0, 1.3, 1.9],
    ['env_plants_cactus_01a', 24.2, 6.4, 1.5, 0.3], ['env_plants_cactus_dry_01c', 12.4, -22.6, 1.2, 2.3],
  ];
  for (const [m, x, z, s, ry] of cacti) addProp(b, m, x, z, { scale: s, rotY: ry, collide: false, shootable: false });

  for (let i = 0; i < 30; i++) {
    const a = rand() * Math.PI * 2;
    const d = 14 + rand() * 15.5;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (Math.abs(x) < 13 && Math.abs(z) < 13) continue;
    addProp(b, rand() > 0.35 ? 'env_plants_grass_dry_01c' : 'env_plants_grass_01a', x, z, {
      scale: 1.1 + rand() * 0.9, rotY: rand() * 6.28, collide: false, shootable: false,
    });
  }

  for (const [x, z, ry, s] of [[-15.6, -8.2, 0.6, 1.0], [15.2, 18.8, 2.1, 0.9], [8.2, -8.6, 1.2, 0.95]]) {
    addProp(b, 'prop_barrel_01a', x, z, { scale: s, rotY: ry, rotZ: 1.45, dy: 0.55, collide: false, shootable: false });
  }
  addProp(b, 'wooden_floor_01e', 10.8, -7.6, { scale: 0.55, rotY: 0.9, rotX: 0.08, dy: 0.12, collide: false, shootable: false });
  addProp(b, 'animal_bird_01a', -8.7, -12, { scale: 2.6, y: 5.2, rotY: 0.4, collide: false, shootable: false });

  // High clouds.

  return b;
}

/* -------------------------------------------------------------------------- */
/* 5. BUS GRAVEYARD — stranded desert convoy ringed by mesas, cacti and wrecks  */
/* -------------------------------------------------------------------------- */
function buildGraveyard(scene, ctx = {}) {
  const b = new WorldBuilder(scene, {
    sky: 0x243a55,
    groundHeight: 0.02,
    fogColor: 0xe9b277,
    fogDensity: 0.0064,
    hemiSky: 0xffe5c0,
    hemiGround: 0x815536,
    hemiIntensity: 1.1,
    sunColor: 0xffce95,
    sunIntensity: 1.6,
    sunPos: [30, 26, -16],
    ambientColor: 0xffd8ad,
    ambientIntensity: 0.26,
    bounds: { minX: -31, maxX: 31, minZ: -31, maxZ: 31 },
    playerSpawns: [new THREE.Vector3(-5, 0, 26), new THREE.Vector3(5, 0, 27)],
    botSpawns: [
      new THREE.Vector3(-25, 0, -21), new THREE.Vector3(24, 0, -25),
      new THREE.Vector3(-30, 0, 8), new THREE.Vector3(30, 0, 10),
      new THREE.Vector3(0, 0, -28)
    ]
  });

  b.sky({ zenith: 0x1d3357, horizon: 0xf6b57c, ground: 0x6c4729, sunDir: [0.5, 0.18, -0.3], sunTint: 0xffd8a6 });

  const rand = makeRandom(515151);
  const dunes = (x, z) => {
    const r = Math.hypot(x, z);
    const edge = Math.min(1, Math.max(0, (r - 20) / 14));
    return terrainNoise(x * 0.65 - 6.2, z * 0.65 + 3.1, 6.3) * 1.9 * edge;
  };
  b.setTerrain(dunes);
  b.terrain(112, 112, 112, dunes, 0xc89859, 0xf1d292, { y: 0.01, shootable: false });

  const horizon = [
    ['env_terrain_desert_01b', -70, 8, 1.5, 0.9],
    ['env_terrain_desert_01c', 58, -46, 1.8, 1.9],
    ['env_terrain_desert_01b', 6, -80, 1.6, 0.3],
    ['env_terrain_rock_desert_01b', -34, 70, 1.4, 2.6],
    ['env_terrain_rock_desert_01c', 74, 24, 1.45, 0.2],
  ];
  for (const [m, x, z, s, ry] of horizon) {
    addProp(b, m, x, z, { scale: s, rotY: ry, y: -0.5, collide: false, shootable: false });
  }

  // The stranded convoy: coaches and short buses scattered across the basin.
  const buses = [
    ['bus_01b', -6.6, 1.2, 1.0, 0.3, 0x3f8c86, 0, -0.03],
    ['bus_01b', 8.6, -4.6, 0.92, -1.05, 0xb98548, 0, -0.05],
    ['bus_01a', -12.8, -9.2, 1.15, 0.95, 0xa8573a, 0.05, -0.2],
    ['bus_01a', 12.4, 8.8, 1.1, -0.55, 0x4f7f5a, 0.1, -0.3],
    ['bus_01a', 3.0, -14.6, 1.02, 0.18, 0xc9b083, -0.04, -0.15],
    ['bus_01b', -11.2, 14.2, 0.9, 1.25, 0x3f8c86, -0.05, -0.12],
    ['bus_01a', -10.6, 23.6, 1.0, -0.55, 0x6a7f4a, 0.04, -0.2],
  ];
  for (const [m, x, z, s, ry, col, rz, dy] of buses) {
    addProp(b, m, x, z, { scale: s, rotY: ry, recolor: col, rotZ: rz, dy });
  }

  // Scavenger camp between the wrecks.
  addProp(b, 'wooden_floor_01a', 0.4, 7.2, { scale: 0.6, rotY: 0.35, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'prop_flag_01a', 0.2, 7.9, { scale: 1.25, rotY: -0.4, collide: false, shootable: false });
  addProp(b, 'prop_fireplace_01a', 1.7, 6.6, { scale: 1.6, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'prop_cauldron_01a', -0.9, 6.2, { scale: 1.3 });
  addProp(b, 'prop_washing_comp', 2.8, 8.2, { scale: 1.0, rotY: -0.7 });

  crateStack(b, -1.9, 5.2, 2, 1.5, 0xa87f4f);
  crateStack(b, 3.6, 10.6, 1, 1.4, 0x9c7446);
  crateStack(b, 5.9, 3.8, 1, 1.4, 0xa87f4f);

  const barrels = [
    [-2.1, 9.6, 0.4, 1.0], [-1.3, 10.5, 1.6, 0.9], [1.8, 4.8, 2.4, 1.0],
    [-8.9, -3.0, 0.2, 1.0], [6.2, -1.6, 1.2, 1.05], [13.8, 5.4, 0.7, 0.95],
    [-13.6, -6.4, 2.1, 1.0], [4.2, -11.0, 0.9, 1.0],
  ];
  for (const [x, z, ry, s] of barrels) addProp(b, 'prop_barrel_01a', x, z, { scale: s, rotY: ry });

  // Mesas, boulders and flat slabs that carve the lanes.
  const rocks = [
    ['env_terrain_rock_desert_01c', -21.0, -2.4, 0.85, 0.3],
    ['env_terrain_rock_desert_01c', 20.2, 15.0, 0.8, 1.25],
    ['env_terrain_rock_desert_01b', 0.6, -21.0, 0.75, 0.15],
    ['env_terrain_rock_desert_01b', -19.6, 19.4, 0.68, 2.2],
    ['env_terrain_rock_desert_01c', 21.6, -16.0, 0.7, 2.4],
    ['env_terrain_rock_desert_01d', 22.8, 2.2, 1.0, 0.6],
    ['env_terrain_rock_desert_01d', -26.5, 27.5, 1.0, 1.9],
    ['env_rocks_sand_01c', -9.0, -20.6, 0.9, 0.6],
    ['env_rocks_sand_01c', 15.2, 1.4, 0.85, 1.9],
    ['env_rocks_sand_01c', -14.2, 9.6, 0.8, 2.7],
    ['env_rocks_sand_01c', 7.8, 18.6, 0.75, 0.2],
    ['env_rocks_sand_01a', -16.4, -16.2, 1.25, 0.4],
    ['env_rocks_sand_01a', 22.4, -4.2, 1.1, 1.3],
    ['env_rocks_sand_01a', -24.4, 8.4, 1.2, 2.0],
    ['env_rocks_p_flat_01b', -9.4, 10.4, 1.05, 0.7],
    ['env_rocks_p_flat_01b', 15.2, -8.2, 1.0, 1.8],
    ['env_rocks_p_flat_01b', -24.8, -10.6, 0.9, 0.2],
  ];
  for (const [m, x, z, s, ry] of rocks) addProp(b, m, x, z, { scale: s, rotY: ry });

  // Dead trees, cacti and dry grass.
  addProp(b, 'env_plants_tree_01b', -17.6, -13.8, { scale: 0.66, rotY: 0.8 });
  addProp(b, 'env_plants_tree_01a', 18.2, 4.2, { scale: 0.9, rotY: 2.0 });
  addProp(b, 'env_plants_tree_01a', -23.0, 11.6, { scale: 0.8, rotY: 0.2 });
  addProp(b, 'env_plants_tree_01b', 15.8, -22.4, { scale: 0.6, rotY: 1.9 });

  const cacti = [
    ['env_plants_cactus_01c', -10.6, 2.4, 1.5, 0.6], ['env_plants_cactus_01b', 26.4, 26.2, 1.6, 1.2],
    ['env_plants_cactus_01c', -24.2, -13.6, 1.35, 2.2], ['env_plants_cactus_01b', 22.6, 25.4, 1.5, 0.2],
    ['env_plants_cactus_01a', -6.4, 24.2, 1.4, 0.9], ['env_plants_cactus_dry_01c', 6.6, 22.2, 1.3, 1.9],
    ['env_plants_cactus_01a', 24.4, -9.2, 1.5, 0.3], ['env_plants_cactus_dry_01c', -22.8, -23.4, 1.2, 2.3],
  ];
  for (const [m, x, z, s, ry] of cacti) addProp(b, m, x, z, { scale: s, rotY: ry, collide: false, shootable: false });

  for (let i = 0; i < 34; i++) {
    const x = (rand() * 2 - 1) * 28;
    const z = (rand() * 2 - 1) * 28;
    addProp(b, rand() > 0.35 ? 'env_plants_grass_dry_01c' : 'env_plants_grass_01a', x, z, {
      scale: 1.1 + rand() * 0.9, rotY: rand() * 6.28, collide: false, shootable: false,
    });
  }

  for (const [x, z, ry, s] of [[1.2, 12.4, 0.7, 1.0], [-7.8, -7.6, 2.0, 0.95], [9.8, 3.2, 1.4, 0.9], [-14.8, 4.6, 0.3, 1.0]]) {
    addProp(b, 'prop_barrel_01a', x, z, { scale: s, rotY: ry, rotZ: 1.5, dy: 0.55, collide: false, shootable: false });
  }
  addProp(b, 'wooden_floor_01e', -4.4, 10.6, { scale: 0.55, rotY: 0.5, rotX: 0.07, dy: 0.1, collide: false, shootable: false });
  addProp(b, 'wooden_floor_01b', 5.6, 12.6, { scale: 0.6, rotY: -0.3, dy: 0.02, collide: false, shootable: false });
  addProp(b, 'animal_bird_01a', 12.4, 8.8, { scale: 2.5, y: 5.4, rotY: 0.7, collide: false, shootable: false });


  return b;
}

export const MAPS = [
  {
    id: 'foundry',
    name: 'THE FOUNDRY',
    preview: './images/theFoundry.png',
    tag: 'CQC / INDOOR',
    blurb: 'Tight rooms, lit corridors and crate cover. Shotguns and SMGs rule here.',
    accent: '#45d7ff',
    build: buildFoundry
  },
  {
    id: 'graveyard',
    name: 'BUS GRAVEYARD',
    preview: './images/busGraveyard.png',
    tag: 'WRECKS / OPEN',
    badge: 'POPULAR NOW',
    blurb: 'A stranded convoy ringed by mesas and cacti. Long lanes for rifles, tight bus cover for everything else.',
    accent: '#e07a4f',
    build: buildGraveyard
  },
  {
    id: 'jungle',
    name: 'VERDANT RUINS',
    preview: './images/VerdantRuins.png',
    tag: 'FOLIAGE / FOG',
    blurb: 'Dense canopy, moss-bound stone and heavy fog. Stay close to your squad.',
    accent: '#5ee08a',
    build: buildJungle
  },
  {
    id: 'atoll',
    name: 'SUNKEN ATOLL',
    preview: './images/sunkenAttoll.png',
    tag: 'OPEN / ISLAND',
    blurb: 'Sun-bleached sand, swaying palms and long sightlines. Bring the rifle.',
    accent: '#ffc857',
    build: buildAtoll
  },
  {
    id: 'bastion',
    name: 'DUST BASTION',
    preview: './images/dustBastion.png',
    tag: 'FORT / DUNES',
    blurb: 'A sun-bleached sand fort: towered walls, bus wrecks and a flag deck in the courtyard. Four gates, plenty of cover.',
    accent: '#ffb45e',
    build: buildBastion
  }
];

export function getMap(id) {
  return MAPS.find((m) => m.id === id) || MAPS[0];
}
