// Environment prop kits built from FBX packs converted to GLB with Blender 4.2.
// The source models carry untextured grey materials, so every prop is re-tinted
// here: a sun-bleached desert palette for the Cucumber pack and a pine-forest
// palette for the Boletus pack (trees, ferns, plantains, mushrooms, stumps).
// Templates are loaded once at boot and cloned into each map.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const DESERT_BASE = './models/desert/';
const FOREST_BASE = './models/forest/';

export const PROP_NAMES = [
  'bld_tower_main_01a', 'bld_tower_main_01b', 'bld_tower_main_02a',
  'bld_wall_straight_01a', 'bld_wall_straight_01b', 'bld_wall_straight_01c', 'bld_wall_straight_01d', 'bld_wall_straight_01e',
  'mesh1_003',
  'env_terrain_rock_desert_01b', 'env_terrain_rock_desert_01c', 'env_terrain_rock_desert_01d',
  'env_terrain_desert_01b', 'env_terrain_desert_01c', 'env_terrain_desert_01d',
  'env_rocks_sand_01a', 'env_rocks_sand_01b', 'env_rocks_sand_01c', 'env_rocks_sand_01d', 'env_rocks_p_flat_01b',
  'env_plants_tree_01a', 'env_plants_tree_01b',
  'env_plants_cactus_01a', 'env_plants_cactus_01b', 'env_plants_cactus_01c', 'env_plants_cactus_dry_01c',
  'env_plants_grass_dry_01c', 'env_plants_grass_01a',
  'bus_01a', 'bus_01b', 'wehicule_raft_01a',
  'prop_barrel_01a', 'prop_cauldron_01a', 'prop_fireplace_01a', 'prop_flag_01a', 'prop_skull_01a', 'prop_washing_comp', 'prop_cover_01a',
  'wooden_floor_01a', 'wooden_floor_01b', 'wooden_floor_01c', 'wooden_floor_01e', 'wooden_pole_color_01a', 'wooden_desk_01a',
  'env_cloud_ring_01a', 'env_cloud_01a', 'env_cloud_01b', 'animal_bird_01a',
];

/** Boletus edulis forest kit: LOD0 conifers + understory plants. */
export const FOREST_NAMES = [
  'pine_tree', 'cedar_tree_03', 'larch_tree', 'stump',
  'fern', 'plantain', 'dandelion_02', 'boletus_edulis',
];

const templates = new Map();
const sizes = new Map();
const bounds = new Map(); // local Box3 of each template (centred x/z, base at y=0)
let loadPromise = null;

function styleFor(name) {
  // --- green forest kit (Boletus) -------------------------------------------
  if (name === 'pine_tree') return { main: 0x2e5c3c, atlas: 0x2e5c3c, bark: 0x5a4030, trim: 0x4a3324 };
  if (name === 'cedar_tree_03') return { main: 0x3c6e46, atlas: 0x3c6e46, bark: 0x604632, trim: 0x4a3527 };
  if (name === 'larch_tree') return { main: 0x5d8842, atlas: 0x5d8842, bark: 0x6e5338, trim: 0x553f2c };
  if (name === 'stump') return { main: 0x6f563d, atlas: 0xc29a66, bark: 0x5d4531, trim: 0x4a3728 };
  if (name === 'fern') return { main: 0x3f7a40, atlas: 0x3f7a40, trim: 0x2f5c31 };
  if (name === 'plantain') return { main: 0x5a9448, atlas: 0x5a9448, trim: 0x477638 };
  if (name === 'dandelion_02') return { main: 0x6ba048, atlas: 0x6ba048, trim: 0x557f39 };
  if (name === 'boletus_edulis') return { main: 0xe4d3ae, atlas: 0xe4d3ae, trim: 0xb9a07c };

  // --- desert kit (Cucumber) ------------------------------------------------
  if (name.startsWith('bld_tower') || name.startsWith('bld_wall') || name === 'mesh1_003') {
    return { main: 0xdcb680, trim: 0xa98557, wood: 0x8b5a2f, cloth: 0xa84432, decal: 0xe6c47a };
  }
  if (name.startsWith('bus_')) return { main: 0x3f8c86, trim: 0x666f6c, wood: 0x7c5a3a, cloth: 0xe4d5a6, decal: 0xeae2c4 };
  if (name.includes('raft')) return { main: 0x8c6238, trim: 0x6f4d2b, wood: 0x7a5230, cloth: 0xd8c6a0, decal: 0xd9b45e };
  if (name.startsWith('prop_barrel')) return { main: 0xb3542c, trim: 0x6f6558, wood: 0x7a5230, cloth: 0xd8c6a0, decal: 0xe8d5a6 };
  if (name.startsWith('prop_flag')) return { main: 0x7b5a37, trim: 0x5e4630, wood: 0x8a6038, cloth: 0xb13b2e, decal: 0xe8d5a6 };
  if (name.startsWith('prop_washing')) return { main: 0xd9cfb8, trim: 0x8c7a5c, wood: 0x7a5532, cloth: 0xcfc6b0, decal: 0xb95a44 };
  if (name.startsWith('wooden_floor') || name.startsWith('wooden_pole') || name.startsWith('wooden_desk')) {
    return { main: 0xa17044, trim: 0x6f5b45, wood: 0x8f6037, cloth: 0xd8c6a0, decal: 0xe8d5a6 };
  }
  if (name.startsWith('prop_cauldron')) return { main: 0x4d4c48, trim: 0x33322f, wood: 0x7a5532, cloth: 0xd8c6a0, decal: 0xe8d5a6 };
  if (name.startsWith('prop_fireplace')) return { main: 0x8f8779, trim: 0x6d665c, wood: 0x7a5532, cloth: 0xd8c6a0, decal: 0xe8d5a6 };
  if (name.startsWith('prop_skull')) return { main: 0xe6ddc6, trim: 0xcbbfa4, wood: 0x8a6038, cloth: 0xd8c6a0, decal: 0xe8d5a6 };
  if (name.startsWith('prop_cover')) return { main: 0xc0a271, trim: 0x8f6f47, wood: 0x8a6038, cloth: 0xd8c6a0, decal: 0xe8d5a6 };
  if (name.startsWith('env_terrain_rock')) return { main: 0xb07f4f, trim: 0x916540, decal: 0xc4915d };
  if (name.startsWith('env_terrain_desert')) return { main: 0xd3a96c, trim: 0xb98b5a, decal: 0xe0bb80 };
  if (name.startsWith('env_rocks_sand')) return { main: 0xac7a4b, trim: 0x8c603b, decal: 0xbf8b58 };
  if (name.startsWith('env_rocks_p_flat')) return { main: 0xb38257, trim: 0x946843, decal: 0xc49467 };
  if (name.startsWith('env_plants_tree')) return { main: 0x8a6744, trim: 0x6d5034, wood: 0x8a6744, cloth: 0x7f9a55, decal: 0x98b066 };
  if (name.includes('cactus_dry')) return { main: 0xb8a06c, trim: 0x9a8457 };
  if (name.includes('cactus')) return { main: 0x4f8f4b, trim: 0x3c713b };
  if (name.includes('grass_dry')) return { main: 0xc2aa6f, trim: 0xa8925c };
  if (name.includes('grass')) return { main: 0x8a9c51, trim: 0x6f8042 };
  if (name.startsWith('env_cloud')) return { main: 0xfff1d8, trim: 0xffe6c0 };
  if (name.startsWith('animal_bird')) return { main: 0x3b3a38, trim: 0x2c2b29 };
  return { main: 0xc9a26b, trim: 0x9c7b52, wood: 0x8a6038, cloth: 0xb14a38, decal: 0xe6d0a0 };
}

function materialFor(kind, style, name) {
  if (name.startsWith('env_cloud')) {
    return new THREE.MeshStandardMaterial({
      color: style.main, roughness: 1, metalness: 0, transparent: true, opacity: 0.8,
      depthWrite: false, fog: false, side: THREE.DoubleSide,
    });
  }
  const color = kind === 'metal' ? (style.trim ?? style.main) : (style[kind] ?? style.main);
  const metal = kind === 'metal';
  const foliage = kind === 'atlas';
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: metal ? 0.62 : 0.94,
    metalness: metal ? 0.3 : 0.02,
    flatShading: foliage && !name.includes('boletus'),
    transparent: kind === 'clothAlpha',
    opacity: kind === 'clothAlpha' ? 0.92 : 1,
    side: kind === 'clothAlpha' ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: kind !== 'clothAlpha',
  });
  material.userData.kind = kind;
  return material;
}

function kindFor(materialName) {
  if (/atlas/i.test(materialName)) return 'atlas';
  if (/bark/i.test(materialName)) return 'bark';
  if (/metal/i.test(materialName)) return 'metal';
  if (/wood/i.test(materialName)) return 'wood';
  if (/decal/i.test(materialName)) return 'decal';
  if (/alpha/i.test(materialName)) return 'clothAlpha';
  if (/syntetic/i.test(materialName)) return 'cloth';
  return 'standard';
}


/** Small deterministic PRNG so every foliage card texture is identical run to run. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const canopyTextures = new Map();

/**
 * Paints a needle-bough silhouette on a transparent canvas. The alpha channel is
 * what the material's alphaTest clips along, so leaf clusters show as cutout
 * foliage around the solid LOD0 crown instead of a solid billboard sheet.
 */
function canopyTexture(name) {
  if (canopyTextures.has(name)) return canopyTextures.get(name);
  const W = 256, H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const rand = rng(name.length * 7919 + name.charCodeAt(0) * 131 + name.charCodeAt(name.length - 1));
  const cx = W / 2;
  // Layer boughs from the bottom of the canopy up to the apex. Each bough is a
  // chain of small facets: dense in the middle, ragged at the tips, so the
  // alpha test leaves gaps between needles.
  const tiers = 30;
  for (let tier = 0; tier < tiers; tier++) {
    const t = tier / (tiers - 1);                    // 0 = canopy base, 1 = apex
    const y = H - 10 - t * (H - 46);
    const half = Math.pow(1 - t, 0.82) * (W * 0.47) + 4;
    for (const side of [-1, 1]) {
      const boughs = 3;
      for (let b = 0; b < boughs; b++) {
        const reach = half * (0.5 + 0.5 * rand());
        const droop = 8 + 26 * rand();
        const steps = 8;
        for (let s = 0; s < steps; s++) {
          const u = s / (steps - 1);
          const x = cx + side * reach * u;
          const yy = y + droop * u * u - 5 * Math.sin(u * 3);
          const sz = (10.5 - 6.5 * u) * (0.6 + 0.55 * rand());
          const sh = 205 + Math.floor(rand() * 50);
          g.fillStyle = `rgba(${sh}, ${Math.min(255, sh + 18)}, ${sh - 8}, 1)`;
          g.beginPath();
          g.ellipse(x, yy, sz, sz * 0.52, (rand() - 0.5) * 1.3, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    // central spine tuft
    g.fillStyle = 'rgba(225, 245, 215, 1)';
    g.beginPath();
    g.ellipse(cx + (rand() - 0.5) * 8, y, 7 + 5 * (1 - t), 5, rand() * 1.5, 0, Math.PI * 2);
    g.fill();
  }
  // pointed leader at the top
  for (let i = 0; i < 9; i++) {
    g.fillStyle = 'rgba(220, 242, 210, 1)';
    g.beginPath();
    g.ellipse(cx + (rand() - 0.5) * 10, 36 - i * 3 + rand() * 6, 5 - i * 0.35, 9 - i * 0.5, 0.1, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  canopyTextures.set(name, tex);
  return tex;
}

/** Removes tree crown triangles that sit below the walk-under clearance line. */
function pruneLowCrown(root, frac) {
  root.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.userData.kind !== 'atlas') return;
    const g = o.geometry;
    const pos = g.attributes.position;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const h = Math.max(1e-4, bb.max.y - bb.min.y);
    const idx = g.index;
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    const keep = [];
    const at = (k) => (idx ? idx.getX(k) : k);
    for (let t = 0; t < triCount; t++) {
      const a = at(t * 3), b = at(t * 3 + 1), c = at(t * 3 + 2);
      const top = Math.max(pos.getY(a), pos.getY(b), pos.getY(c));
      if ((top - bb.min.y) / h >= frac) keep.push(a, b, c);
    }
    g.setIndex(keep);
  });
}

/** Adds crossed, alpha-clipped needle cards over the crown for leafy silhouettes. */
function addCanopyCards(root, name, style, frac) {
  root.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(root);
  const size = bb.getSize(new THREE.Vector3());
  const baseY = bb.min.y + size.y * frac;
  const cardH = (bb.max.y - baseY) * 1.01;
  const cardW = size.x * 0.9;
  const cx = (bb.min.x + bb.max.x) / 2;
  const cz = (bb.min.z + bb.max.z) / 2;
  const cy = baseY + cardH / 2;
  const map = canopyTexture(name);
  const cardMat = new THREE.MeshStandardMaterial({
    map, color: style.atlas, roughness: 0.95, metalness: 0,
    alphaTest: 0.42, side: THREE.DoubleSide, transparent: false, depthWrite: true,
  });
  cardMat.userData.kind = 'atlas';
  const geo = new THREE.PlaneGeometry(cardW, cardH);
  for (let i = 0; i < 2; i++) {
    const card = new THREE.Mesh(geo, cardMat);
    card.position.set(cx, cy, cz);
    card.rotation.y = i * (Math.PI / 2) + 0.35;
    card.userData.noShoot = true;
    root.add(card);
  }
}

// Walk-under canopy line per species: foliage below this fraction of the tree
// height is pruned away so characters pass beneath the boughs.
const CANOPY_BASE = { pine_tree: 0.34, cedar_tree_03: 0.36, larch_tree: 0.36 };

/** Two-tone vertex paint for porcini: pale stem, ochre gills, terracotta cap. */
function paintBoletus(root) {
  const stem = new THREE.Color(0xe8d8b4);
  const gill = new THREE.Color(0xcbb894);
  const cap = new THREE.Color(0xa9512f);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const pos = g.attributes.position;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const h = Math.max(1e-4, bb.max.y - bb.min.y);
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) - bb.min.y) / h;
      const c = t < 0.42 ? stem : t < 0.56 ? gill : cap;
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (o.material) {
      o.material.vertexColors = true;
      o.material.color.setHex(0xffffff);
      o.material.needsUpdate = true;
    }
  });
}

/** Drops the LOD1 billboard-card meshes that ship in the Boletus kit (no atlas texture, so they would render as solid sheets). */
function stripBillboards(root) {
  const doomed = [];
  root.traverse((o) => { if (o.isMesh && /LOD1/i.test(o.name || '')) doomed.push(o); });
  for (const o of doomed) o.removeFromParent();
}

/** Loads every desert + forest prop once. Safe to call repeatedly. */
export function loadDesertProps() {
  if (loadPromise) return loadPromise;
  const loader = new GLTFLoader();
  loadPromise = (async () => {
    const queue = [
      ...PROP_NAMES.map((name) => ({ name, base: DESERT_BASE })),
      ...FOREST_NAMES.map((name) => ({ name, base: FOREST_BASE })),
    ];
    const worker = async () => {
      while (queue.length) {
        const { name, base } = queue.shift();
        try {
          const gltf = await loader.loadAsync(`${base}${name}.glb`);
          const root = gltf.scene;
          stripBillboards(root);
          const style = styleFor(name);
          root.traverse((obj) => {
            if (!obj.isMesh) return;
            const matName = (obj.material && obj.material.name) || '';
            obj.material = materialFor(kindFor(matName), style, name);
            obj.castShadow = false;
            obj.receiveShadow = false;
          });
          if (name === 'boletus_edulis') paintBoletus(root);
          if (CANOPY_BASE[name]) {
            pruneLowCrown(root, CANOPY_BASE[name]);
            addCanopyCards(root, name, style, CANOPY_BASE[name]);
          }
          // Ground the solid geometry: re-centre x/z and rest the base on y=0.
          root.updateMatrixWorld(true);
          const first = new THREE.Box3().setFromObject(root);
          const c = first.getCenter(new THREE.Vector3());
          root.position.x -= c.x;
          root.position.y -= first.min.y;
          root.position.z -= c.z;
          root.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(root);
          templates.set(name, root);
          sizes.set(name, box.getSize(new THREE.Vector3()));
          bounds.set(name, box.clone());
        } catch (err) {
          console.warn(`Arena Ledger: prop ${name} could not load.`, err);
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  })();
  return loadPromise;
}

export function propsReady() {
  return templates.size;
}

export function propSize(name) {
  return sizes.get(name) || null;
}

/**
 * Clones a prop into the map at (x, z), sitting on the terrain by default.
 * opts: scale, rotY, rotX, rotZ, dy, y, collide (default true), collider ('trunk'
 * for thin tree trunks), platform, shootable (default true), recolor (hex),
 * recolorKinds (default ['standard']), fallback [w, h, d] for the pre-load stand-in.
 */
export function addProp(builder, name, x, z, opts = {}) {
  const scale = opts.scale ?? 1;
  const baseY = opts.y ?? (builder.heightFn ? builder.sample(x, z) : builder.groundHeight);
  const y = baseY + (opts.dy ?? 0);
  const style = styleFor(name);
  const template = templates.get(name);
  if (!template) {
    const dims = opts.fallback || [2 * scale, 2 * scale, 2 * scale];
    return builder.box(x, y + dims[1] / 2, z, dims[0], dims[1], dims[2], style.main, {
      collide: opts.collide !== false, rotY: opts.rotY || 0, shootable: opts.shootable !== false,
    });
  }
  const inner = template.clone(true);
  const obj = new THREE.Group();
  obj.add(inner);
  obj.position.set(x, y, z);
  obj.rotation.set(opts.rotX || 0, opts.rotY || 0, opts.rotZ || 0);
  obj.scale.setScalar(scale);
  if (opts.recolor) {
    const kinds = opts.recolorKinds || ['standard'];
    obj.traverse((child) => {
      if (!child.isMesh) return;
      const mat = child.material;
      if (mat && mat.userData && kinds.includes(mat.userData.kind)) {
        child.material = mat.clone();
        child.material.color.setHex(opts.recolor);
      }
    });
  }
  builder.group.add(obj);
  if (opts.collide !== false) {
    let box;
    // Trees (desert dead trees and forest conifers) use a slim trunk collider so
    // branches/canopies never wall off the path; everything else uses a rotated
    // footprint (OBB) inset slightly inside its visual bounds.
    const kind = opts.collider || (/tree/i.test(name) ? 'trunk' : 'footprint');
    if (kind === 'trunk') {
      // Thin trunk collider so the canopy never blocks movement.
      const size = sizes.get(name) || new THREE.Vector3(2, 6, 2);
      const w = Math.min(1.6, Math.max(0.55, size.x * scale * 0.07));
      const h = Math.min(5.0, Math.max(1.5, size.y * scale * 0.35));
      box = new THREE.Box3(new THREE.Vector3(x - w, y, z - w), new THREE.Vector3(x + w, y + h, z + w));
    } else {
      obj.updateMatrixWorld(true);
      const full = new THREE.Box3().setFromObject(obj);
      const local = bounds.get(name);
      if (local) {
        const theta = opts.rotY || 0;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        const size = local.getSize(new THREE.Vector3());
        const inset = opts.colliderInset ?? 0.86;
        const hx = Math.max(0.08, size.x * scale * 0.5 * inset);
        const hz = Math.max(0.08, size.z * scale * 0.5 * inset);
        if (/barrel|cauldron|pot|urn/i.test(name)) {
          // Round prop: circular footprint rather than a square around it.
          const r = Math.max(0.1, Math.max(size.x, size.z) * scale * 0.5 * (opts.colliderInset ?? 0.9));
          box = new THREE.Box3(
            new THREE.Vector3(x - r, full.min.y, z - r),
            new THREE.Vector3(x + r, full.max.y, z + r)
          );
          box.circle = { cx: x, cz: z, r };
        } else if (/^env_terrain_rock|^env_rocks/.test(name)) {
          // Irregular boulders/mesas: elliptical footprint inscribed in the
          // model bounds, rotated with the prop; corners stay walkable.
          const f = opts.colliderInset ?? 0.88;
          const rx = Math.max(0.12, size.x * scale * 0.5 * f);
          const rz = Math.max(0.12, size.z * scale * 0.5 * f);
          const ex = Math.abs(cos) * rx + Math.abs(sin) * rz;
          const ez = Math.abs(sin) * rx + Math.abs(cos) * rz;
          box = new THREE.Box3(
            new THREE.Vector3(x - ex, full.min.y, z - ez),
            new THREE.Vector3(x + ex, full.max.y, z + ez)
          );
          box.ellipse = { cx: x, cz: z, rx, rz, cos, sin };
        } else {
          // Rotated rectangle footprint. Envelope (min/max) stays the projected
          // AABB so minimap/other broad-phase readers keep working.
          const ex = Math.abs(cos) * hx + Math.abs(sin) * hz;
          const ez = Math.abs(sin) * hx + Math.abs(cos) * hz;
          box = new THREE.Box3(
            new THREE.Vector3(x - ex, full.min.y, z - ez),
            new THREE.Vector3(x + ex, full.max.y, z + ez)
          );
          box.oriented = { cx: x, cz: z, hx, hz, cos, sin, angle: theta };
        }
      } else {
        box = full;
      }
    }
    builder.colliders.push(box);
    if (opts.platform) builder.platforms.push(box);
  }
  if (opts.shootable !== false) {
    obj.traverse((child) => { if (child.isMesh && !child.userData.noShoot) builder.shootables.push(child); });
  }
  return obj;
}
