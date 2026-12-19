// Procedural world primitives shared by all three maps.
import * as THREE from 'three';

export const STEP_UP = 0.55;

/** Deterministic pseudo-random generator so maps look the same every run. */
export function makeRandom(seed = 1337) {
  let s = seed >>> 0;
  return function random() {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Cheap deterministic 2D value noise used for terrain heights. */
export function terrainNoise(x, z, seed = 1) {
  const s = Math.sin(x * 0.11 + seed) * Math.cos(z * 0.13 - seed * 0.7);
  const t = Math.sin((x + z) * 0.047 + seed * 2.1) * 0.6;
  const u = Math.sin(x * 0.31 - seed) * Math.cos(z * 0.27 + seed) * 0.18;
  return s * 0.55 + t + u;
}

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 ground;
uniform vec3 sunDir;
uniform vec3 sunTint;
varying vec3 vDir;
void main() {
  float h = clamp(vDir.y, -1.0, 1.0);
  vec3 col = h > 0.0
    ? mix(horizon, zenith, pow(h, 0.55))
    : mix(horizon, ground, pow(-h, 0.45));
  float disc = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
  col += sunTint * (pow(disc, 220.0) * 1.4 + pow(disc, 9.0) * 0.28);
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * Accumulates procedural geometry, AABB colliders, raycast targets and
 * per-frame animations into a single disposable group.
 */
/** Axis-aligned envelope plus an exact rotated-rectangle footprint (OBB). */
function orientedCollider(cx, cz, rotY, hx, hz, minY, height) {
  const cos = Math.cos(rotY || 0);
  const sin = Math.sin(rotY || 0);
  const ex = Math.abs(cos) * hx + Math.abs(sin) * hz;
  const ez = Math.abs(sin) * hx + Math.abs(cos) * hz;
  const box = new THREE.Box3(
    new THREE.Vector3(cx - ex, minY, cz - ez),
    new THREE.Vector3(cx + ex, minY + height, cz + ez)
  );
  box.oriented = { cx, cz, hx, hz, cos, sin, angle: rotY || 0 };
  return box;
}

/** Axis-aligned envelope plus a circular footprint (posts, barrels, cylinders). */
function circularCollider(cx, cz, r, minY, height) {
  const box = new THREE.Box3(
    new THREE.Vector3(cx - r, minY, cz - r),
    new THREE.Vector3(cx + r, minY + height, cz + r)
  );
  box.circle = { cx, cz, r };
  return box;
}

export class WorldBuilder {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'world';
    scene.add(this.group);

    this.colliders = [];
    this.platforms = [];
    this.shootables = [];
    this.animated = [];
    this.playerSpawns = opts.playerSpawns || [new THREE.Vector3(0, 0, 8)];
    this.botSpawns = opts.botSpawns || [];
    this.bounds = opts.bounds || { minX: -30, maxX: 30, minZ: -30, maxZ: 30 };
    this.groundHeight = Number.isFinite(opts.groundHeight) ? opts.groundHeight : 0;
    // Optional sea: movement is allowed while the water is at most knee deep
    // (maxWadeDepth below waterLevel), then blocked instead of an early wall.
    this.waterLevel = Number.isFinite(opts.waterLevel) ? opts.waterLevel : null;
    this.maxWadeDepth = Number.isFinite(opts.maxWadeDepth) ? opts.maxWadeDepth : 0.45;
    this.heightFn = opts.heightFn || null;

    scene.background = new THREE.Color(opts.sky ?? 0x0b1018);
    scene.fog = opts.fogColor
      ? new THREE.FogExp2(opts.fogColor, opts.fogDensity ?? 0.02)
      : null;
    this.fogColor = opts.fogColor ?? opts.sky ?? 0x0b1018;

    const hemi = new THREE.HemisphereLight(
      opts.hemiSky ?? 0xbfd9ef,
      opts.hemiGround ?? 0x30343c,
      opts.hemiIntensity ?? 0.75
    );
    this.group.add(hemi);

    const sun = new THREE.DirectionalLight(opts.sunColor ?? 0xffffff, opts.sunIntensity ?? 1.05);
    sun.position.set(opts.sunPos?.[0] ?? 24, opts.sunPos?.[1] ?? 40, opts.sunPos?.[2] ?? 16);
    this.group.add(sun);

    if (opts.ambientIntensity) {
      this.group.add(new THREE.AmbientLight(opts.ambientColor ?? 0xffffff, opts.ambientIntensity));
    }
  }

  /** Register a mesh; optionally solid for movement and/or hit by bullets. */
  add(mesh, collide = false, shootable = true) {
    this.group.add(mesh);
    if (shootable) this.shootables.push(mesh);
    if (collide) {
      mesh.updateWorldMatrix(true, false);
      const box = new THREE.Box3().setFromObject(mesh);
      this.colliders.push(box);
      if (mesh.userData.platform) this.platforms.push(box);
    }
    return mesh;
  }

  material(color, opts = {}) {
    return new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? 0.88,
      metalness: opts.metalness ?? 0.04,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 0,
      flatShading: !!opts.flatShading,
      transparent: !!opts.transparent,
      opacity: opts.opacity ?? 1,
      side: opts.side ?? THREE.FrontSide,
      depthWrite: opts.depthWrite !== false
    });
  }

  box(x, y, z, w, h, d, color, opts = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.material(color, opts));
    mesh.position.set(x, y, z);
    if (opts.rotY) mesh.rotation.y = opts.rotY;
    if (opts.rotX) mesh.rotation.x = opts.rotX;
    if (opts.rotZ) mesh.rotation.z = opts.rotZ;
    if (opts.platform) mesh.userData.platform = true;
    if (opts.collide && opts.rotY && !opts.rotX && !opts.rotZ) {
      // Yawed crate/cover: keep the true rotated rectangle instead of an
      // axis-aligned box whose corners wall off neighbouring walkable space.
      this.group.add(mesh);
      if (opts.shootable !== false) this.shootables.push(mesh);
      const box = orientedCollider(x, z, opts.rotY, w / 2, d / 2, y - h / 2, h);
      this.colliders.push(box);
      if (opts.platform) this.platforms.push(box);
      return mesh;
    }
    return this.add(mesh, !!opts.collide, opts.shootable !== false);
  }

  cylinder(x, y, z, rTop, rBottom, h, color, opts = {}) {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(rTop, rBottom, h, opts.segments ?? 8, 1),
      this.material(color, opts)
    );
    mesh.position.set(x, y, z);
    if (opts.rotY) mesh.rotation.y = opts.rotY;
    if (opts.rotX) mesh.rotation.x = opts.rotX;
    if (opts.rotZ) mesh.rotation.z = opts.rotZ;
    if (opts.platform) mesh.userData.platform = true;
    if (opts.collide && !opts.rotX && !opts.rotZ) {
      this.group.add(mesh);
      if (opts.shootable !== false) this.shootables.push(mesh);
      const r = Math.max(rTop, rBottom) * (opts.colliderScale ?? 0.92);
      const box = circularCollider(x, z, r, y - h / 2, h);
      this.colliders.push(box);
      if (opts.platform) this.platforms.push(box);
      return mesh;
    }
    return this.add(mesh, !!opts.collide, opts.shootable !== false);
  }

  cone(x, y, z, radius, h, color, opts = {}) {
    return this.cylinder(x, y, z, 0, radius, h, color, opts);
  }

  sphere(x, y, z, r, color, opts = {}) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, opts.segments ?? 12, opts.segments ?? 10),
      this.material(color, opts)
    );
    mesh.position.set(x, y, z);
    if (opts.sx || opts.sy || opts.sz) mesh.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    return this.add(mesh, !!opts.collide, opts.shootable !== false);
  }

  rock(x, y, z, r, color, opts = {}) {
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), this.material(color, { flatShading: true, ...opts }));
    mesh.position.set(x, y, z);
    mesh.rotation.set(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0);
    mesh.scale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
    return this.add(mesh, !!opts.collide, opts.shootable !== false);
  }

  /** Flat horizontal surface. Not solid — it sits under the player's feet. */
  ground(sizeX, sizeZ, color, y = 0, opts = {}) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(sizeX, sizeZ, opts.segsX ?? 1, opts.segsZ ?? 1),
      this.material(color, { ...opts, side: THREE.DoubleSide })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    this.add(mesh, false, opts.shootable !== false);
    return mesh;
  }

  /* ------------------------------ terrain ------------------------------- */

  /**
   * Sets the walkable height everywhere (rolling hills, dunes). Trees, rocks
   * and roads placed afterwards can sample it through `sample(x, z)`.
   */
  setTerrain(fn) {
    this.heightFn = fn;
    return this;
  }

  sample(x, z) {
    return this.heightFn ? this.heightFn(x, z) : this.groundHeight;
  }

  /**
   * Displaced heightfield mesh with height-based vertex colours. Purely
   * visual: the walkable height comes from setTerrain's fn.
   */
  terrain(sizeX, sizeZ, segs, fn, low, high, opts = {}) {
    const geometry = new THREE.PlaneGeometry(sizeX, sizeZ, segs, segs);
    geometry.rotateX(-Math.PI / 2);
    const pos = geometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cLow = new THREE.Color(low);
    const cHigh = new THREE.Color(high);
    const tmp = new THREE.Color();
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = fn(x, z);
      pos.setY(i, h);
      min = Math.min(min, h); max = Math.max(max, h);
    }
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const t = max > min ? (fn(x, z) - min) / (max - min) : 0;
      tmp.copy(cLow).lerp(cHigh, t);
      // Slight per-vertex jitter breaks the banding of flat vertex colours.
      const jitter = 0.94 + 0.12 * Math.abs(Math.sin(x * 3.1 + z * 2.3));
      colors[i * 3] = tmp.r * jitter;
      colors[i * 3 + 1] = tmp.g * jitter;
      colors[i * 3 + 2] = tmp.b * jitter;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, this.material(0xffffff, {
      vertexColors: true, roughness: opts.roughness ?? 0.95, metalness: 0, flatShading: opts.flatShading !== false,
    }));
    mesh.material.vertexColors = true;
    mesh.position.y = opts.y ?? 0;
    mesh.receiveShadow = false;
    this.add(mesh, false, opts.shootable !== false);
    return mesh;
  }

  /* ------------------------------- sky ---------------------------------- */

  /** Gradient sky dome with a sun disc; the fog colour stays as configured. */
  sky(opts = {}) {
    const geometry = new THREE.SphereGeometry(380, 24, 16);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        zenith: { value: new THREE.Color(opts.zenith ?? 0x1b3a63) },
        horizon: { value: new THREE.Color(opts.horizon ?? 0x9fc4dd) },
        ground: { value: new THREE.Color(opts.ground ?? 0x1a222b) },
        sunDir: { value: new THREE.Vector3(...(opts.sunDir ?? [0.4, 0.35, 0.25])) },
        sunTint: { value: new THREE.Color(opts.sunTint ?? 0xffe3b0) },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    mesh.name = 'sky';
    this.group.add(mesh);
    return mesh;
  }

  /* ------------------------------ props --------------------------------- */

  /** Shipping container with corrugated ribs and door seams. Solid. */
  container(x, y, z, rotY, color = 0x2f6d8f, opts = {}) {
    const w = opts.w ?? 6.2, h = opts.h ?? 2.6, d = opts.d ?? 2.5;
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.material(color, { roughness: 0.7, metalness: 0.35 }));
    g.add(body);
    const ribMat = this.material(0xffffff, { roughness: 0.6, metalness: 0.4 });
    ribMat.color.copy(body.material.color).offsetHSL(0, 0, -0.06);
    for (let i = -5; i <= 5; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.09, h * 0.86, 0.06), ribMat);
      rib.position.set(i * (w / 12), 0, d / 2 + 0.03);
      g.add(rib);
      const ribBack = rib.clone();
      ribBack.position.z = -d / 2 - 0.03;
      g.add(ribBack);
    }
    const frame = this.material(0x1d232b, { roughness: 0.55, metalness: 0.5 });
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, 0.14), frame);
        rail.position.set(0, sy * (h / 2 - 0.05), sx * (d / 2 + 0.02));
        g.add(rail);
      }
    }
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.07, h * 0.9, 0.08), frame);
    seam.position.set(0, 0, d / 2 + 0.05);
    g.add(seam);
    g.position.set(x, y + h / 2, z);
    g.rotation.y = rotY;
    this.group.add(g);
    this.colliders.push(orientedCollider(x, z, rotY, w / 2, d / 2, y, h));
    this.shootables.push(body);
    return g;
  }

  /** Staircase of low steps along +X or +Z, each step walkable. */
  stairs(x, y, z, opts = {}) {
    const steps = opts.steps ?? 6;
    const rise = opts.rise ?? 0.28;
    const run = opts.run ?? 0.46;
    const width = opts.width ?? 2.4;
    const axis = opts.axis ?? 'z';       // direction the stairs climb
    const dir = opts.dir ?? 1;           // -1 climbs toward -axis
    const color = opts.color ?? 0x4b5a6b;
    for (let i = 0; i < steps; i++) {
      const h = rise * (i + 1);
      const yMid = y + h / 2;
      const off = i * run * dir;
      if (axis === 'z') {
        this.box(x, yMid, z + off, width, h, run + 0.02, color,
          { collide: true, platform: true, roughness: 0.8, metalness: 0.25 });
      } else {
        this.box(x + off, yMid, z, run + 0.02, h, width, color,
          { collide: true, platform: true, roughness: 0.8, metalness: 0.25 });
      }
    }
    return { top: y + rise * steps, length: run * steps, end: z + run * steps * dir };
  }

  /** Elevated walkway at height y with railings and support posts. */
  catwalk(x, y, z, w, d, opts = {}) {
    this.box(x, y - 0.12, z, w, 0.24, d, opts.color ?? 0x3d4a57,
      { collide: true, platform: true, roughness: 0.7, metalness: 0.35 });
    const rail = this.material(opts.railColor ?? 0x8a9aa8, { roughness: 0.5, metalness: 0.6 });
    const sides = opts.rails ?? ['n', 's'];
    for (const s of sides) {
      if (s === 'n' || s === 's') {
        const zz = z + (s === 'n' ? -1 : 1) * (d / 2 - 0.06);
        const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, 0.07), rail);
        top.position.set(x, y + 1.05, zz);
        this.group.add(top);
        const mid = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, 0.05), rail);
        mid.position.set(x, y + 0.55, zz);
        this.group.add(mid);
        for (let i = -Math.floor(w / 2); i <= Math.floor(w / 2); i += 2) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.05, 0.07), rail);
          post.position.set(x + i, y + 0.53, zz);
          this.group.add(post);
        }
      } else {
        const xx = x + (s === 'w' ? -1 : 1) * (w / 2 - 0.06);
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, d), rail);
        top.position.set(xx, y + 1.05, z);
        this.group.add(top);
        for (let i = -Math.floor(d / 2); i <= Math.floor(d / 2); i += 2) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.05, 0.07), rail);
          post.position.set(xx, y + 0.53, z + i);
          this.group.add(post);
        }
      }
    }
    if (!opts.noPosts) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const px = x + sx * (w / 2 - 0.3), pz = z + sz * (d / 2 - 0.3);
        this.box(px, y / 2, pz, 0.22, y, 0.22, opts.color ?? 0x3d4a57, { collide: false, roughness: 0.7, metalness: 0.4 });
      }
    }
  }

  /**
   * A wall with large glazing: solid sill below `sill`, glass between sill and
   * `head`, wall above. Frames and mullions give the panes depth.
   */
  windowWall(axis, pos, from, to, sill, head, height, opts = {}) {
    const color = opts.color ?? 0x4b5a6b;
    const thickness = opts.thickness ?? 0.7;
    const panes = opts.panes ?? Math.max(2, Math.round((to - from) / 2.6));
    const gap = 0.12;
    // Sill and header.
    if (axis === 'x') {
      this.box((from + to) / 2, sill / 2, pos, to - from, sill, thickness, color, { collide: true });
      this.box((from + to) / 2, (height + head) / 2, pos, to - from, height - head, thickness, color, { collide: true });
    } else {
      this.box(pos, sill / 2, (from + to) / 2, thickness, sill, to - from, color, { collide: true });
      this.box(pos, (height + head) / 2, (from + to) / 2, thickness, height - head, to - from, color, { collide: true });
    }
    const span = to - from;
    const step = span / panes;
    const frame = this.material(opts.frameColor ?? 0x27323d, { roughness: 0.5, metalness: 0.5 });
    const glass = this.material(opts.glassColor ?? 0x8fd3ff, {
      transparent: true, opacity: opts.glassOpacity ?? 0.22, roughness: 0.08, metalness: 0.1,
      emissive: opts.glassTint ?? 0x2a6f96, emissiveIntensity: opts.glassGlow ?? 0.35, depthWrite: false, side: THREE.DoubleSide,
    });
    for (let i = 0; i <= panes; i++) {
      const at = from + i * step;
      const vertical = new THREE.Mesh(
        axis === 'x' ? new THREE.BoxGeometry(0.09, head - sill, thickness + 0.12) : new THREE.BoxGeometry(thickness + 0.12, head - sill, 0.09),
        frame
      );
      if (axis === 'x') vertical.position.set(at, (sill + head) / 2, pos); else vertical.position.set(pos, (sill + head) / 2, at);
      this.group.add(vertical);
    }
    const midBar = new THREE.Mesh(
      axis === 'x' ? new THREE.BoxGeometry(span, 0.08, thickness + 0.1) : new THREE.BoxGeometry(thickness + 0.1, 0.08, span),
      frame
    );
    if (axis === 'x') midBar.position.set((from + to) / 2, (sill + head) / 2, pos); else midBar.position.set(pos, (sill + head) / 2, (from + to) / 2);
    this.group.add(midBar);
    for (let i = 0; i < panes; i++) {
      const centre = from + (i + 0.5) * step;
      const pane = new THREE.Mesh(
        axis === 'x' ? new THREE.PlaneGeometry(step - gap, head - sill - gap) : new THREE.PlaneGeometry(step - gap, head - sill - gap),
        glass
      );
      if (axis === 'x') {
        pane.position.set(centre, (sill + head) / 2, pos);
      } else {
        pane.rotation.y = Math.PI / 2;
        pane.position.set(pos, (sill + head) / 2, centre);
      }
      this.group.add(pane);
    }
    return { sill, head };
  }

  /** Oil drum with two hoops. Solid. */
  barrel(x, y, z, color = 0xb5562b, opts = {}) {
    const r = opts.r ?? 0.36, h = opts.h ?? 0.92;
    this.cylinder(x, y + h / 2, z, r, r, h, color, { collide: true, segments: 10, roughness: 0.62, metalness: 0.45 });
    for (const t of [0.3, 0.7]) {
      this.cylinder(x, y + h * t, z, r + 0.03, r + 0.03, 0.07, 0x2a2f35, { collide: false, segments: 10, roughness: 0.5, metalness: 0.6, shootable: false });
    }
    if (opts.rim !== false) {
      this.cylinder(x, y + h - 0.02, z, r * 0.86, r * 0.86, 0.04, 0x161a1f, { collide: false, segments: 10, shootable: false });
    }
    return this;
  }

  /** Straight pipe run between two points (no collider by default). */
  pipe(x1, y1, z1, x2, y2, z2, radius, color, opts = {}) {
    const a = new THREE.Vector3(x1, y1, z1), c = new THREE.Vector3(x2, y2, z2);
    const length = a.distanceTo(c);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8), this.material(color, { roughness: 0.5, metalness: 0.55 }));
    mesh.position.copy(a).add(c).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.clone().sub(a).normalize());
    return this.add(mesh, !!opts.collide, opts.shootable !== false);
  }

  pointLight(x, y, z, color, intensity, distance = 22) {
    const light = new THREE.PointLight(color, intensity, distance, 2);
    light.position.set(x, y, z);
    this.group.add(light);
    return light;
  }

  animate(fn) { this.animated.push(fn); }

  /** Periodically spawns a VFX sprite at pos (embers, mist, spray...). */
  emit(vfx, key, pos, every, opts = {}) {
    if (!vfx) return;
    let acc = Math.random() * every;
    this.animate((dt, time) => {
      acc += dt;
      if (acc < every || !vfx.ready) return;
      acc = 0;
      const p = pos.clone();
      if (opts.jitter) {
        p.x += (Math.random() - 0.5) * opts.jitter;
        p.z += (Math.random() - 0.5) * opts.jitter;
        p.y += Math.random() * (opts.jitterUp ?? 0.4);
      }
      if (opts.drift) p.x += Math.sin(time * 0.4 + p.z) * opts.drift;
      vfx.sprite(key, { ...opts, pos: p });
    });
  }

  update(dt, time) {
    for (const fn of this.animated) fn(dt, time);
  }

  /** Highest walkable surface at (x, z) that is not above feet + STEP_UP. */
  floorAt(x, z, feet = -Infinity) {
    let y = this.heightFn ? this.heightFn(x, z) : this.groundHeight;
    const reach = feet + STEP_UP;
    for (const box of this.platforms) {
      if (x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z && box.max.y <= reach && box.max.y > y) {
        y = box.max.y;
      }
    }
    return y;
  }

  /** Cylinder-vs-AABB movement test plus arena bounds. Low boxes are steps. */
  blocked(x, z, feet, radius = 0.45, height = 1.75) {
    const b = this.bounds;
    if (x - radius < b.minX || x + radius > b.maxX || z - radius < b.minZ || z + radius > b.maxZ) return true;
    if (this.waterLevel !== null && this.heightFn) {
      // Wade into the shallows until the water passes knee height, then stop.
      const seaFloor = this.heightFn(x, z);
      if (this.waterLevel - seaFloor > this.maxWadeDepth) return true;
    }
    const head = feet + height;
    for (const box of this.colliders) {
      if (head <= box.min.y || feet >= box.max.y) continue;
      if (box.circle) {
        // Circular footprint (posts, barrels, columns): exact circle test.
        const dx = x - box.circle.cx;
        const dz = z - box.circle.cz;
        const reach = box.circle.r + radius;
        if (dx * dx + dz * dz > reach * reach) continue;
      } else if (box.ellipse) {
        // Natural boulders/mesas: elliptical footprint instead of a rectangle
        // so the empty corners around a rock silhouette stay walkable.
        const e = box.ellipse;
        const dx = x - e.cx;
        const dz = z - e.cz;
        const lx = dx * e.cos - dz * e.sin;
        const lz = dx * e.sin + dz * e.cos;
        const rx = e.rx + radius;
        const rz = e.rz + radius;
        if ((lx * lx) / (rx * rx) + (lz * lz) / (rz * rz) > 1) continue;
      } else if (box.oriented) {
        // Rotated rectangle footprint: test the player circle in the box's
        // local frame so corners of a yawed bus/wall do not act like walls.
        const o = box.oriented;
        const dx = x - o.cx;
        const dz = z - o.cz;
        const lx = dx * o.cos - dz * o.sin;
        const lz = dx * o.sin + dz * o.cos;
        const qx = Math.max(-o.hx, Math.min(o.hx, lx));
        const qz = Math.max(-o.hz, Math.min(o.hz, lz));
        const ex = lx - qx;
        const ez = lz - qz;
        if (ex * ex + ez * ez > radius * radius) continue;
      } else if (!(x + radius > box.min.x && x - radius < box.max.x &&
                   z + radius > box.min.z && z - radius < box.max.z)) {
        continue;
      }
      // Anything whose top is within one step is climbable instead of solid.
      if (box.max.y - feet <= STEP_UP) continue;
      if (box.min.y - feet >= height) continue;
      return true;
    }
    return false;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m.dispose());
      }
    });
    this.colliders.length = 0;
    this.platforms.length = 0;
    this.shootables.length = 0;
    this.animated.length = 0;
  }
}
