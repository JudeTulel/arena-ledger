// Sprite/particle VFX built from the Cartoon FX Remaster texture set.
// Fire-and-forget: `explosion(point)` spawns one burst, `update(dt)` advances it.
import * as THREE from 'three';

const FILES = {
  flare: 'flare.png',
  fire: 'fire.png',
  smoke: 'smoke.png',        // 4 frames, horizontal strip
  smokeSoft: 'smoke_soft.png',
  debris: 'debris.png',      // 9 frames, horizontal strip
  ring: 'ring.png',          // 8 frames, horizontal strip
  spikes: 'spikes.png',
  skull: 'skull.png',
  ember: 'ember.png',
};

const FRAMES = { smoke: 4, debris: 9, ring: 8 };

const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeIn = (t) => t * t;

function vec(point) {
  if (!point) return new THREE.Vector3();
  if (point.isVector3) return point.clone();
  return new THREE.Vector3(point.x || 0, point.y || 0, point.z || 0);
}

export class Vfx {
  constructor(scene, basePath, camera = null) {
    this.scene = scene;
    this.basePath = basePath;
    this.camera = camera;
    this.planeGeometry = new THREE.PlaneGeometry(1, 1);
    this.live = [];
    this.textures = {};
    this.maxParticles = 420;
    this.ready = false;
  }

  async load() {
    const loader = new THREE.TextureLoader();
    const jobs = Object.entries(FILES).map(([key, file]) => new Promise((resolve) => {
      loader.load(`${this.basePath}${file}`, (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        const frames = FRAMES[key];
        this.textures[key] = frames ? sliceStrip(texture.image, frames) : [texture];
        resolve();
      }, undefined, () => resolve());
    }));
    await Promise.all(jobs);
    this.ready = Object.keys(this.textures).length > 0;
    return this.ready;
  }

  /* -------------------------------------------------------------- spawning */

  sprite(key, opts) {
    const frames = this.textures[key];
    if (!frames || !frames.length) return null;
    const material = new THREE.MeshBasicMaterial({
      map: frames[0],
      color: opts.color ?? 0xffffff,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      opacity: opts.opacity ?? 1,
    });
    const mesh = new THREE.Mesh(this.planeGeometry, material);
    mesh.position.copy(opts.pos);
    const size = opts.size ?? 1;
    mesh.scale.set(size, size, 1);
    if (this.camera) mesh.quaternion.copy(this.camera.quaternion);
    this.scene.add(mesh);
    return this._track({
      obj: mesh,
      skin: 'billboard',
      frames,
      age: 0,
      life: opts.life ?? 1,
      size0: size,
      size1: opts.size1 ?? size,
      vel: opts.vel ? opts.vel.clone() : new THREE.Vector3(),
      gravity: opts.gravity ?? 0,
      drag: opts.drag ?? 0,
      spin: opts.spin ?? 0,
      rot0: opts.rotation ?? 0,
      opacity: opts.opacity ?? 1,
      fadeIn: opts.fadeIn ?? 0.06,
      fadePow: opts.fadePow ?? 1.6,
    });
  }

  plane(key, opts) {
    const frames = this.textures[key];
    if (!frames || !frames.length) return null;
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({
      map: frames[0],
      color: opts.color ?? 0xffffff,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      opacity: opts.opacity ?? 1,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -(opts.tilt ?? Math.PI / 2);
    mesh.rotation.z = opts.rotation ?? 0;
    mesh.position.copy(opts.pos);
    const size = opts.size ?? 1;
    mesh.scale.set(size, size, 1);
    this.scene.add(mesh);
    return this._track({
      obj: mesh,
      skin: 'plane',
      frames,
      age: 0,
      life: opts.life ?? 1,
      size0: size,
      size1: opts.size1 ?? size,
      vel: opts.vel ? opts.vel.clone() : new THREE.Vector3(),
      gravity: opts.gravity ?? 0,
      drag: opts.drag ?? 0,
      spin: opts.spin ?? 0,
      rot0: opts.rotation ?? 0,
      opacity: opts.opacity ?? 1,
      fadeIn: opts.fadeIn ?? 0.03,
      fadePow: opts.fadePow ?? 1.4,
    });
  }

  /** Flat expanding shockwave ring on the ground (procedural, no texture). */
  ring(pos, opts = {}) {
    const geometry = new THREE.RingGeometry(0.82, 1, 64, 1);
    const material = new THREE.MeshBasicMaterial({
      color: opts.color ?? 0xffc98a,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      opacity: opts.opacity ?? 0.85,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(pos);
    const size = opts.size ?? 1;
    mesh.scale.set(size, size, 1);
    this.scene.add(mesh);
    return this._track({
      obj: mesh,
      skin: 'plane',
      frames: [null],
      age: 0,
      life: opts.life ?? 0.4,
      size0: size,
      size1: opts.size1 ?? size * 6,
      vel: new THREE.Vector3(),
      gravity: 0,
      drag: 0,
      spin: 0,
      rot0: 0,
      opacity: opts.opacity ?? 0.85,
      fadeIn: 0.02,
      fadePow: opts.fadePow ?? 1.8,
    });
  }

  light(pos, color = 0xffb066, intensity = 26, life = 0.28) {
    const light = new THREE.PointLight(color, intensity, 16, 2);
    light.position.copy(pos).add(new THREE.Vector3(0, 0.6, 0));
    this.scene.add(light);
    return this._track({ obj: light, skin: 'light', intensity, age: 0, life });
  }

  _track(p) {
    this.live.push(p);
    while (this.live.length > this.maxParticles) this._kill(0);
    return p;
  }

  _kill(index) {
    const p = this.live[index];
    if (!p) return;
    this.scene.remove(p.obj);
    if (p.obj.geometry && p.obj.geometry !== this.planeGeometry) p.obj.geometry.dispose();
    if (p.obj.material) p.obj.material.dispose();
    this.live.splice(index, 1);
  }

  /* --------------------------------------------------------------- effects */

  /** Full launcher detonation: flash, fire, spikes, embers, smoke, debris, ground ring. */
  explosion(point, color = 0xffa657, scale = 1) {
    const pos = vec(point);
    const base = new THREE.Color(color);

    this.sprite('flare', {
      pos, additive: true, color: 0xffb066, size: 1.7 * scale, size1: 4.6 * scale,
      life: 0.16, opacity: 0.5, fadeIn: 0.02,
    });

    // Deep-orange halo behind the white-hot core so the fire reads as fire.
    this.sprite('fire', {
      pos: pos.clone().setY(pos.y + 0.35 * scale), additive: true, color: 0xff5a12,
      size: 3.2 * scale, size1: 6.2 * scale, life: 0.5,
      vel: new THREE.Vector3(0, 1.1, 0), drag: 1.6, opacity: 0.42, fadePow: 1.3,
    });

    for (let i = 0; i < 5; i++) {
      const dir = randomDir(0.75);
      this.sprite('fire', {
        pos: pos.clone().add(dir.clone().multiplyScalar(0.3 * scale)),
        additive: true,
        color: i % 3 === 0 ? 0xff9438 : (i % 3 === 1 ? 0xff7a2a : base),
        size: (1.1 + Math.random() * 0.9) * scale,
        size1: (2.6 + Math.random() * 1.4) * scale,
        life: 0.34 + Math.random() * 0.28,
        vel: dir.clone().multiplyScalar((3.2 + Math.random() * 5) * scale).setY(dir.y * 2.4 + 1.8),
        drag: 2.4, spin: (Math.random() - 0.5) * 2.2, opacity: 0.62,
      });
    }

    for (let i = 0; i < 6; i++) {
      const dir = randomDir(0.2);
      this.sprite('spikes', {
        pos: pos.clone().add(dir.clone().multiplyScalar(0.4 * scale)),
        additive: true, color: 0xff9a3c,
        size: (0.6 + Math.random() * 0.5) * scale,
        size1: (1.7 + Math.random() * 1.3) * scale,
        life: 0.22 + Math.random() * 0.16,
        vel: dir.clone().multiplyScalar((5 + Math.random() * 6) * scale),
        drag: 3.2, spin: (Math.random() - 0.5) * 3.6, opacity: 0.55,
      });
    }

    for (let i = 0; i < 16; i++) {
      const dir = randomDir(0.9);
      this.sprite('ember', {
        pos: pos.clone().add(dir.clone().multiplyScalar(0.5 * scale)),
        additive: true, color: 0xffa855,
        size: 0.16 * scale, size1: 0.05 * scale,
        life: 0.7 + Math.random() * 0.9,
        vel: dir.clone().multiplyScalar((2 + Math.random() * 6) * scale),
        gravity: 12, drag: 0.6, opacity: 0.9, fadePow: 1.1,
      });
    }

    this.sprite('smokeSoft', {
      pos: pos.clone().setY(pos.y + 0.45 * scale), color: 0x2a2724,
      size: 2.2 * scale, size1: 6.4 * scale, life: 1.9,
      vel: new THREE.Vector3(0, 0.85, 0), drag: 1.1, opacity: 0.8, fadePow: 1.3,
    });

    for (let i = 0; i < 10; i++) {
      const dir = randomDir(0.7);
      this.sprite('smoke', {
        pos: pos.clone().add(dir.clone().multiplyScalar(0.5 * scale)),
        color: i % 2 ? 0x6c6660 : 0x4b4642,
        size: (1.1 + Math.random() * 0.7) * scale,
        size1: (3.8 + Math.random() * 1.8) * scale,
        life: 1.3 + Math.random() * 0.9,
        vel: dir.clone().multiplyScalar((1.4 + Math.random() * 2.2) * scale).setY(1.1 + Math.random()),
        drag: 1.4, spin: (Math.random() - 0.5) * 0.9, opacity: 0.85, fadePow: 1.25,
      });
    }

    for (let i = 0; i < 10; i++) {
      const dir = randomDir(0.35);
      this.sprite('debris', {
        pos: pos.clone().add(dir.clone().multiplyScalar(0.35 * scale)),
        color: 0x8d8378,
        size: (0.42 + Math.random() * 0.3) * scale,
        size1: (0.5 + Math.random() * 0.32) * scale,
        life: 0.85 + Math.random() * 0.5,
        vel: dir.clone().multiplyScalar((4.5 + Math.random() * 6) * scale).setY(5 + Math.random() * 5),
        gravity: 17, drag: 0.3, spin: (Math.random() - 0.5) * 9, opacity: 1, fadePow: 0.6,
      });
    }

    // Ground shockwave ring: crisp expanding torus on the floor.
    this.ring(pos.clone().setY(pos.y + 0.06), {
      color: 0xffc98a, size: 0.7 * scale, size1: 8 * scale, life: 0.42, opacity: 0.75,
    });

    this.light(pos, 0xffa855, 22 * scale, 0.3);
  }

  /** Cartoon hit/kill marker. */
  skull(point, scale = 1) {
    const pos = vec(point);
    this.sprite('skull', {
      pos: pos.clone().setY(pos.y + 2.1), color: 0xffffff,
      size: 1.1 * scale, size1: 1.55 * scale, life: 0.85,
      vel: new THREE.Vector3(0, 0.5, 0), opacity: 0.95, fadeIn: 0.12, fadePow: 2.2,
    });
  }

  /** Small spark puff, used for bullet impacts. */
  impact(point, color = 0xffd9a0) {
    const pos = vec(point);
    this.sprite('flare', {
      pos, additive: true, color, size: 0.5, size1: 1.5, life: 0.16, opacity: 0.8, fadeIn: 0.01,
    });
    for (let i = 0; i < 4; i++) {
      const dir = randomDir(0.3);
      this.sprite('ember', {
        pos, additive: true, color,
        size: 0.09, size1: 0.03, life: 0.3 + Math.random() * 0.3,
        vel: dir.clone().multiplyScalar(3 + Math.random() * 4), gravity: 10, opacity: 0.9,
      });
    }
  }

  /* ---------------------------------------------------------------- update */

  update(dt) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) { this._kill(i); continue; }

      if (p.skin === 'light') {
        p.obj.intensity = p.intensity * (1 - t) * (1 - t);
        continue;
      }

      const o = p.obj;
      if (p.vel.lengthSq() > 0) {
        o.position.addScaledVector(p.vel, dt);
        if (p.gravity) p.vel.y -= p.gravity * dt;
        if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      }
      const grow = easeOut(Math.min(1, t * 1.6));
      const s = p.size0 + (p.size1 - p.size0) * grow;
      o.scale.set(s, s, 1);
      if (p.skin === 'billboard') {
        if (this.camera) o.quaternion.copy(this.camera.quaternion);
        o.rotateZ((p.rot0 || 0) + p.spin * t);
      } else if (p.spin) {
        o.rotation.z = p.rot0 + p.spin * t;
      }
      const fadeIn = p.fadeIn > 0 ? Math.min(1, t / p.fadeIn) : 1;
      o.material.opacity = p.opacity * fadeIn * Math.pow(1 - t, p.fadePow);
      if (p.frames.length > 1) {
        const frame = Math.min(p.frames.length - 1, Math.floor(easeIn(Math.min(1, t * 1.15)) * p.frames.length));
        const map = p.frames[frame];
        if (o.material.map !== map) {
          o.material.map = map;
          o.material.needsUpdate = true;
        }
      }
    }
  }

  clear() {
    for (let i = this.live.length - 1; i >= 0; i--) this._kill(i);
  }

  dispose() {
    this.clear();
    for (const frames of Object.values(this.textures)) {
      for (const frame of frames) frame.dispose();
    }
    this.textures = {};
    this.ready = false;
  }
}

function randomDir(spread = 1) {
  const u = Math.random() * 2 - 1;
  const theta = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  return new THREE.Vector3(r * Math.cos(theta), Math.abs(u) * spread, r * Math.sin(theta)).normalize();
}

/** Split a horizontal frame strip into independent canvas textures. */
function sliceStrip(image, frames) {
  const size = image.width / frames;
  const out = [];
  for (let i = 0; i < frames; i++) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, i * size, 0, size, image.height, 0, 0, size, image.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    out.push(texture);
  }
  return out;
}
