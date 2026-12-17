// Desert prop kit: GLB conversions of the Cucumber desert environment pack
// (FBX -> GLB via Blender 4.2). The source models carry untextured grey
// materials, so each prop is re-tinted here with a sun-bleached desert palette.
// Templates are loaded once at boot and cloned into each map.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = './models/desert/';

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

const templates = new Map();
const sizes = new Map();
let loadPromise = null;

function styleFor(name) {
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
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: metal ? 0.62 : 0.94,
    metalness: metal ? 0.3 : 0.02,
    transparent: kind === 'clothAlpha',
    opacity: kind === 'clothAlpha' ? 0.92 : 1,
    side: kind === 'clothAlpha' ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: kind !== 'clothAlpha',
  });
  material.userData.kind = kind;
  return material;
}

function kindFor(materialName) {
  if (/metal/i.test(materialName)) return 'metal';
  if (/wood/i.test(materialName)) return 'wood';
  if (/decal/i.test(materialName)) return 'decal';
  if (/alpha/i.test(materialName)) return 'clothAlpha';
  if (/syntetic/i.test(materialName)) return 'cloth';
  return 'standard';
}

/** Loads every desert prop once. Safe to call repeatedly. */
export function loadDesertProps() {
  if (loadPromise) return loadPromise;
  const loader = new GLTFLoader();
  loadPromise = (async () => {
    const queue = [...PROP_NAMES];
    const worker = async () => {
      while (queue.length) {
        const name = queue.shift();
        try {
          const gltf = await loader.loadAsync(`${BASE}${name}.glb`);
          const root = gltf.scene;
          const style = styleFor(name);
          root.traverse((obj) => {
            if (!obj.isMesh) return;
            const matName = (obj.material && obj.material.name) || '';
            obj.material = materialFor(kindFor(matName), style, name);
            obj.castShadow = false;
            obj.receiveShadow = false;
          });
          root.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(root);
          templates.set(name, root);
          sizes.set(name, box.getSize(new THREE.Vector3()));
        } catch (err) {
          console.warn(`Arena Ledger: desert prop ${name} could not load.`, err);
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
 * opts: scale, rotY, rotX, rotZ, dy, y, collide (default true), platform,
 * shootable (default true), fallback [w, h, d] for the pre-load stand-in.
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
  const obj = template.clone(true);
  obj.position.set(x, y, z);
  obj.rotation.set(opts.rotX || 0, opts.rotY || 0, opts.rotZ || 0);
  obj.scale.setScalar(scale);
  if (opts.recolor) {
    obj.traverse((child) => {
      if (!child.isMesh) return;
      const mat = child.material;
      if (mat && mat.userData && mat.userData.kind === 'standard') {
        child.material = mat.clone();
        child.material.color.setHex(opts.recolor);
      }
    });
  }
  builder.group.add(obj);
  if (opts.collide !== false) {
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    builder.colliders.push(box);
    if (opts.platform) builder.platforms.push(box);
  }
  if (opts.shootable !== false) {
    obj.traverse((child) => { if (child.isMesh) builder.shootables.push(child); });
  }
  return obj;
}
