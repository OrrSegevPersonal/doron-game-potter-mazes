// 3D WebGL renderer (Three.js) with a chase camera that follows the player.
// Same API as Renderer2D: init / buildLevel / resize / render, plus effects
// (bump, burst, screenPos) that Game calls when the renderer has them.
// World mapping: maze cell (x, y) -> world (x + 0.5, 0, y + 0.5). Grid "up"
// (y - 1) is world -z, i.e. into the screen, so the controls keep their meaning.
import * as THREE from "./vendor/three.module.min.js";
import {
  THEMES, canvasTex, skyGradient, moonTexture, skylineTexture,
  glowTexture, flameTexture, stoneTexture,
} from "./themes3d.js";

const WALL_H = 0.7;
const WALL_T = 0.14;
const GATE_COLOR = 0x7b5cff;
const EXIT_COLOR = 0xf0c75e;
const TORCH_LIGHTS = 3;     // fixed light count => shaders compile once
const TRAIL_MAX = 90;

// Draw text/emoji into a square canvas texture.
function glyphTexture(text, opts = {}) {
  return canvasTex(128, 128, (ctx, size) => {
    if (opts.disc) {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = opts.disc;
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.stroke();
    }
    ctx.fillStyle = opts.color || "#ffffff";
    ctx.font = (opts.weight || "") + " " + Math.floor(size * (opts.scale || 0.78)) + "px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, size / 2, size / 2 + size * 0.04);
  });
}

function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      if (m.map && !m.map.userData.shared) m.map.dispose();
      m.dispose();
    }
  });
}

function makeStars() {
  const N = 1400, R = 45;
  const posArr = new Float32Array(N * 3);
  const colArr = new Float32Array(N * 3);
  const tint = [[1, 1, 1], [0.85, 0.9, 1], [1, 0.92, 0.75], [0.8, 0.75, 1]];
  for (let i = 0; i < N; i++) {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    posArr.set([R * r * Math.cos(th), R * u, R * r * Math.sin(th)], i * 3);
    const t = tint[i % tint.length], b = 0.45 + Math.random() * 0.55;
    colArr.set([t[0] * b, t[1] * b, t[2] * b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({
    size: 2.2, sizeAttenuation: false, vertexColors: true, fog: false,
    transparent: true, depthWrite: false,
  }));
}

// Additive glowing point cloud whose positions/colors are rewritten each frame.
function makeGlowPoints(count, size, map) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({
    size, map, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  pts.frustumCulled = false;
  return pts;
}

class Renderer3D {
  init(canvas) {
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    } catch (e) {
      return false;
    }
    if (!this.renderer.getContext()) return false;
    this.canvas = canvas;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x000000, 7, 16);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 80);

    // Shared textures (kept across levels).
    this.tex = { glow: glowTexture(), flame: flameTexture(), stone: stoneTexture() };
    for (const t of Object.values(this.tex)) t.userData.shared = true;

    // Sky: stars all around + a moon and a skyline pinned to the top of the view.
    this.stars = makeStars();
    this.scene.add(this.stars);
    const skyMat = () => new THREE.SpriteMaterial({ transparent: true, fog: false, depthWrite: false });
    this.moon = new THREE.Sprite(skyMat());
    this.moon.renderOrder = 2;
    this.skyline = new THREE.Sprite(skyMat());
    this.skyline.renderOrder = 1;
    this.scene.add(this.moon, this.skyline);

    // Lights. The count never changes (intensity 0 = off) so shaders compile once.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
    this.moonLight = new THREE.DirectionalLight(0xffffff, 1);
    this.moonLight.position.set(-4, 10, 6);
    this.playerLight = new THREE.PointLight(0xffa84a, 7, 5, 1.2);
    this.magicLight = new THREE.PointLight(0xffd36b, 0, 3, 1.5);
    this.torchLights = [];
    for (let i = 0; i < TORCH_LIGHTS; i++) {
      const l = new THREE.PointLight(0xff8a3a, 0, 4, 1.4);
      this.torchLights.push(l);
      this.scene.add(l);
    }
    this.scene.add(this.hemi, this.moonLight, this.playerLight, this.magicLight);

    // Sparkle particles (wand trail + collect bursts), shared across levels.
    this.trail = makeGlowPoints(TRAIL_MAX, 0.16, this.tex.glow);
    this.trailP = Array.from({ length: TRAIL_MAX }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, c: [1, 1, 1] }));
    this.trailNext = 0;
    this.scene.add(this.trail);

    this.level = null;
    this.maze = null;
    this._v = new THREE.Vector3();
    return true;
  }

  // opts: { theme: index, houseColor: "#rrggbb" }
  buildLevel(maze, gates, playerEmoji, opts = {}) {
    if (this.level) {
      this.scene.remove(this.level);
      disposeTree(this.level);
    }
    this.maze = maze;
    const theme = THEMES[Math.min(THEMES.length - 1, Math.max(0, opts.theme || 0))];
    this.theme = theme;
    const level = new THREE.Group();
    this.level = level;
    this.scene.add(level);
    const W = maze.cols, H = maze.rows;

    this._applyThemeSky(theme);

    // Floor + the stone slab the maze floats on.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshStandardMaterial({ map: theme.floor(W, H), roughness: 0.95 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(W / 2, 0, H / 2);
    level.add(floor);

    const slabTex = stoneTexture();
    slabTex.wrapS = slabTex.wrapT = THREE.RepeatWrapping;
    slabTex.repeat.set(Math.ceil(W / 1.5), 1);
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(W + 0.4, 0.8, H + 0.4),
      new THREE.MeshStandardMaterial({ map: slabTex, color: 0x8a8278, roughness: 0.95 })
    );
    slab.position.set(W / 2, -0.401, H / 2);
    level.add(slab);
    this.stars.position.set(W / 2, 0, H / 2);

    // Walls: each segment once, all in a single instanced mesh.
    const segs = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = maze.grid[y][x];
        if (c.top) segs.push([x + 0.5, y, true]);
        if (c.left) segs.push([x, y + 0.5, false]);
        if (y === H - 1 && c.bottom) segs.push([x + 0.5, y + 1, true]);
        if (x === W - 1 && c.right) segs.push([x + 1, y + 0.5, false]);
      }
    }
    const walls = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ map: theme.wall(), roughness: 0.9, emissive: 0x0c0806 }),
      segs.length
    );
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const pos = new THREE.Vector3(), scl = new THREE.Vector3();
    segs.forEach(([wx, wz, horizontal], i) => {
      pos.set(wx, WALL_H / 2, wz);
      if (horizontal) scl.set(1 + WALL_T, WALL_H, WALL_T);
      else scl.set(WALL_T, WALL_H, 1 + WALL_T);
      m.compose(pos, q, scl);
      walls.setMatrixAt(i, m);
    });
    walls.instanceMatrix.needsUpdate = true;
    level.add(walls);

    this._buildTorches(segs, W, H, theme);
    this._buildFloaters(W, H, theme);
    this._buildGates(maze, gates);
    this._buildPlayer(playerEmoji, opts.houseColor || "#f0c75e");

    // Magic piece: sparkle sprite (its light is permanent, see init).
    this.magic = new THREE.Sprite(new THREE.SpriteMaterial({ map: glyphTexture("✨"), transparent: true }));
    this.magic.scale.set(0.6, 0.6, 0.6);
    this.magic.visible = false;
    level.add(this.magic);

    // Clear leftover sparkles from the previous maze.
    for (const p of this.trailP) p.life = 0;

    this.pv = null;        // player visual position, snapped on first render
    this.camReady = false;
    this.bumpT = 0;
  }

  _applyThemeSky(theme) {
    if (this.scene.background) this.scene.background.dispose();
    this.scene.background = skyGradient(theme.sky);
    this.scene.fog.color.setHex(theme.fog);
    this.stars.material.opacity = Math.min(1, theme.stars);
    this.stars.material.size = 2.2 * Math.max(0.8, theme.stars);
    this.hemi.color.setHex(theme.hemi[0]);
    this.hemi.groundColor.setHex(theme.hemi[1]);
    this.hemi.intensity = theme.hemi[2];
    this.moonLight.color.setHex(theme.moon[0]);
    this.moonLight.intensity = theme.moon[1];
    for (const l of this.torchLights) l.color.setHex(theme.torches.color);

    if (this.moon.material.map) this.moon.material.map.dispose();
    this.moon.material.map = moonTexture(theme.moonTint);
    this.moon.material.needsUpdate = true;
    if (this.skyline.material.map) this.skyline.material.map.dispose();
    this.skyline.material.map = skylineTexture(theme.skyline[0], theme.skyline[1]);
    this.skyline.material.needsUpdate = true;
  }

  // Torches on wall faces that look into the maze. Flames are one point cloud;
  // the TORCH_LIGHTS nearest the player get real flickering lights.
  _buildTorches(segs, W, H, theme) {
    const n = Math.max(3, Math.round(W * H * theme.torches.density));
    const pool = segs.slice().sort(() => Math.random() - 0.5);
    this.torches = [];
    const used = new Set();
    for (const [wx, wz, horizontal] of pool) {
      if (this.torches.length >= n) break;
      const key = Math.round(wx * 2) + "," + Math.round(wz * 2);
      if (used.has(key)) continue;
      used.add(key);
      let x = wx, z = wz;
      const off = WALL_T / 2 + 0.05;
      if (horizontal) z += wz < H ? off : -off;    // face the camera side when possible
      else x += wx < W ? off : -off;
      this.torches.push({ x, y: 0.58, z, phase: Math.random() * 10 });
    }
    // Brackets
    const bracket = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.05, 0.16, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x2a2420, metalness: 0.6, roughness: 0.5 }),
      this.torches.length
    );
    const m = new THREE.Matrix4();
    this.torches.forEach((t, i) => {
      m.makeTranslation(t.x, t.y - 0.1, t.z);
      bracket.setMatrixAt(i, m);
    });
    bracket.instanceMatrix.needsUpdate = true;
    this.level.add(bracket);

    this.torchFlames = makeGlowPoints(this.torches.length, 0.42, this.tex.flame);
    const p = this.torchFlames.geometry.attributes.position;
    this.torches.forEach((t, i) => p.setXYZ(i, t.x, t.y + 0.05, t.z));
    this.level.add(this.torchFlames);
  }

  // Floating candles (bodies + flames) or wandering fireflies.
  _buildFloaters(W, H, theme) {
    const f = theme.floaters;
    const count = Math.round(f.count * Math.min(1.6, (W * H) / 169));
    this.floatType = f.type;
    this.floatColor = f.color;
    this.floaters = [];
    for (let i = 0; i < count; i++) {
      this.floaters.push({
        x: 0.5 + Math.random() * (W - 1), z: 0.5 + Math.random() * (H - 1),
        y: f.type === "candle" ? 1.35 + Math.random() * 0.7 : 0.3 + Math.random() * 0.9,
        p: Math.random() * 10, s: 0.6 + Math.random() * 0.8,
      });
    }
    this.candleBodies = null;
    if (f.type === "candle" && count) {
      this.candleBodies = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.035, 0.035, 0.22, 10),
        new THREE.MeshStandardMaterial({ color: 0xf3ead8, emissive: 0x3a2a10, roughness: 0.7 }),
        count
      );
      this.candleBodies.frustumCulled = false;
      this.level.add(this.candleBodies);
    }
    const isCandle = f.type === "candle";
    this.floatGlow = makeGlowPoints(Math.max(1, count), isCandle ? 0.26 : 0.14, isCandle ? this.tex.flame : this.tex.glow);
    this.level.add(this.floatGlow);
  }

  // Stone arch with an iron portcullis across the corridor the player arrives
  // through; the bars slide up into the arch when the gate opens.
  _buildGates(maze, gates) {
    const stoneMat = new THREE.MeshStandardMaterial({ map: this.tex.stone, roughness: 0.9 });
    const goldMat = new THREE.MeshStandardMaterial({ color: EXIT_COLOR, metalness: 0.7, roughness: 0.35, emissive: 0x3a2800 });
    const pillarGeo = new THREE.BoxGeometry(0.16, 1.0, 0.2);
    const lintelGeo = new THREE.BoxGeometry(1.02, 0.16, 0.22);
    const barGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.9, 6);
    barGeo.translate(0, -0.45, 0); // hang from the top so scaling y raises them
    const crossGeo = new THREE.BoxGeometry(0.74, 0.04, 0.04);
    crossGeo.translate(0, -0.45, 0);
    const padGeo = new THREE.CylinderGeometry(0.26, 0.28, 0.03, 28);

    this.gateViews = gates.map((g) => {
      const color = g.isExit ? EXIT_COLOR : GATE_COLOR;
      const path = maze.solvePath(maze.start, g);
      const prev = path.length > 1 ? path[path.length - 2] : { x: g.x, y: g.y + 1 };
      const ax = g.x - prev.x, az = g.y - prev.y;

      const pad = new THREE.Mesh(padGeo, new THREE.MeshStandardMaterial({
        color, emissive: color, emissiveIntensity: 0.6, transparent: true, opacity: 0.85,
      }));
      pad.position.set(g.x + 0.5, 0.02, g.y + 0.5);
      this.level.add(pad);

      const arch = new THREE.Group();
      arch.position.set(g.x + 0.5 - ax * 0.32, 0, g.y + 0.5 - az * 0.32);
      if (ax !== 0) arch.rotation.y = Math.PI / 2;
      const frameMat = g.isExit ? goldMat : stoneMat;
      const pl = new THREE.Mesh(pillarGeo, frameMat); pl.position.set(-0.43, 0.5, 0);
      const pr = new THREE.Mesh(pillarGeo, frameMat); pr.position.set(0.43, 0.5, 0);
      const li = new THREE.Mesh(lintelGeo, frameMat); li.position.set(0, 1.0, 0);
      arch.add(pl, pr, li);

      const bars = new THREE.InstancedMesh(barGeo, new THREE.MeshStandardMaterial({
        color: g.isExit ? 0xd8b048 : 0x34343c, metalness: 0.8, roughness: 0.4,
        emissive: color, emissiveIntensity: 0.25,
      }), 6);
      const m = new THREE.Matrix4();
      for (let i = 0; i < 6; i++) { m.makeTranslation(-0.3 + i * 0.12, 0, 0); bars.setMatrixAt(i, m); }
      bars.instanceMatrix.needsUpdate = true;
      const cross = new THREE.Mesh(crossGeo, bars.material);
      const cross2 = cross.clone(); cross2.position.y = -0.3; cross.position.y = 0.3;
      const portcullis = new THREE.Group();
      portcullis.add(bars, cross, cross2);
      portcullis.position.y = 0.95;
      arch.add(portcullis);
      this.level.add(arch);

      const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true }));
      label.scale.set(0.46, 0.46, 0.46);
      label.position.set(g.x + 0.5 - ax * 0.32, 1.38, g.y + 0.5 - az * 0.32);
      this.level.add(label);

      const view = { gate: g, pad, portcullis, label, opened: null, openT: g.opened ? 1 : 0, phase: Math.random() * 6 };
      this._updateGateLabel(view);
      return view;
    });
  }

  _updateGateLabel(view) {
    const g = view.gate;
    if (view.opened === g.opened) return;
    view.opened = g.opened;
    if (view.label.material.map) view.label.material.map.dispose();
    const text = g.opened ? "✓" : (g.isExit ? "★" : String(g.index));
    view.label.material.map = glyphTexture(text, {
      disc: g.isExit ? "#f0c75e" : "#7b5cff",
      color: g.isExit ? "#2a1f00" : "#ffffff",
      weight: "700", scale: 0.5,
    });
    view.label.material.needsUpdate = true;
    view.label.material.opacity = g.opened ? 0.45 : 1;
    view.pad.material.opacity = g.opened ? 0.25 : 0.85;
  }

  _buildPlayer(emoji, houseColor) {
    const map = glyphTexture(emoji);
    this.player = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true }));
    this.player.scale.set(0.8, 0.8, 0.8);
    this.level.add(this.player);
    this.facing = 1;      // 1 = as drawn, -1 = mirrored
    this.facingAnim = 1;
    this.lastTx = null;

    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.26, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.012;
    this.level.add(this.shadow);

    // Glowing ring in the player's house colour.
    this.houseColor = new THREE.Color(houseColor);
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.4, 40),
      new THREE.MeshBasicMaterial({
        color: this.houseColor, transparent: true, opacity: 0.8, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.018;
    this.level.add(this.ring);
  }

  // ---------- effects called by Game ----------
  bump(dir) {
    const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir] || [0, 0];
    this.bumpDir = d;
    this.bumpT = 0.22;
  }

  burst(x, y) {
    const gold = [1, 0.85, 0.35], hc = [this.houseColor.r, this.houseColor.g, this.houseColor.b];
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 1.8;
      this._emit(x + 0.5, 0.6, y + 0.5, Math.cos(a) * s, 1.2 + Math.random() * 2, Math.sin(a) * s, 0.9, i % 3 ? gold : hc);
    }
  }

  screenPos(x, y) {
    const v = this._v.set(x + 0.5, 0.6, y + 0.5).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  _emit(x, y, z, vx, vy, vz, life, c) {
    const p = this.trailP[this.trailNext];
    this.trailNext = (this.trailNext + 1) % TRAIL_MAX;
    Object.assign(p, { x, y, z, vx, vy, vz, life, max: life, c });
  }

  resize() {
    if (!this.renderer) return;
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // state: { player, gates, magicPiece }
  render(state, now, dt) {
    if (!this.maze) return;
    const t = now / 1000;
    const k = Math.min(0.1, dt / 1000);

    // ---- player: smooth move, hop, facing, bump ----
    const tx = state.player.x + 0.5, tz = state.player.y + 0.5;
    if (!this.pv) this.pv = new THREE.Vector3(tx, 0, tz);
    if (this.lastTx !== null && tx !== this.lastTx) this.facing = tx > this.lastTx ? -1 : 1;
    this.lastTx = tx;
    const a = 1 - Math.exp(-k * 18);
    this.pv.x += (tx - this.pv.x) * a;
    this.pv.z += (tz - this.pv.z) * a;
    const rem = Math.min(1, Math.hypot(tx - this.pv.x, tz - this.pv.z));
    const hop = Math.sin(rem * Math.PI) * 0.18;
    const bob = Math.sin(t * 3) * 0.03;

    let bx = 0, bz = 0, shake = 0;
    if (this.bumpT > 0) {
      this.bumpT = Math.max(0, this.bumpT - k);
      const s = Math.sin(Math.PI * (1 - this.bumpT / 0.22)) * 0.16;
      bx = this.bumpDir[0] * s; bz = this.bumpDir[1] * s;
      shake = s * 0.25;
    }
    const px = this.pv.x + bx, pz = this.pv.z + bz;
    this.player.position.set(px, 0.48 + hop + bob, pz);

    // Turn: squash to a sliver, swap the mirrored texture, and grow back.
    this.facingAnim += (this.facing - this.facingAnim) * (1 - Math.exp(-k * 20));
    const map = this.player.material.map;
    const mirrored = this.facingAnim < 0;
    if ((map.repeat.x < 0) !== mirrored) {
      map.repeat.x = mirrored ? -1 : 1;
      map.offset.x = mirrored ? 1 : 0;
    }
    this.player.scale.set(0.8 * Math.max(0.12, Math.abs(this.facingAnim)), 0.8, 1);

    this.shadow.position.x = px; this.shadow.position.z = pz;
    this.ring.position.x = px; this.ring.position.z = pz;
    const pulse = 1 + Math.sin(t * 3.2) * 0.08;
    this.ring.scale.set(pulse, pulse, pulse);
    this.ring.material.opacity = 0.6 + Math.sin(t * 3.2) * 0.2;
    this.playerLight.position.set(px, 1.3, pz);
    this.playerLight.intensity = 6.5 + Math.sin(t * 13) * 0.4 + Math.sin(t * 7.3) * 0.4;

    // Wand-sparkle trail while moving.
    if (rem > 0.06) {
      const hc = [this.houseColor.r, this.houseColor.g, this.houseColor.b];
      for (let i = 0; i < 2; i++) {
        this._emit(px + (Math.random() - 0.5) * 0.25, 0.35 + Math.random() * 0.35, pz + (Math.random() - 0.5) * 0.25,
          (Math.random() - 0.5) * 0.3, 0.3 + Math.random() * 0.4, (Math.random() - 0.5) * 0.3,
          0.55 + Math.random() * 0.3, Math.random() < 0.5 ? hc : [1, 0.9, 0.55]);
      }
    }
    this._updateParticles(k);

    // ---- gates ----
    for (const v of this.gateViews) {
      this._updateGateLabel(v);
      if (v.gate.opened && v.openT < 1) v.openT = Math.min(1, v.openT + k / 0.8);
      const e = 1 - Math.pow(1 - v.openT, 3);
      v.portcullis.scale.y = 1 - e * 0.95;
      if (!v.gate.opened) {
        v.label.position.y = 1.38 + Math.sin(t * 2 + v.phase) * 0.05;
        v.pad.material.emissiveIntensity = 0.45 + Math.sin(t * 3 + v.phase) * 0.2;
      }
    }

    // ---- magic piece ----
    const mp = state.magicPiece;
    this.magic.visible = !!mp;
    this.magicLight.intensity = mp ? 2.5 : 0;
    if (mp) {
      this.magic.position.set(mp.x + 0.5, 0.55 + Math.sin(t * 2.5) * 0.12, mp.y + 0.5);
      this.magic.material.rotation = Math.sin(t * 1.5) * 0.4;
      this.magicLight.position.set(mp.x + 0.5, 0.9, mp.y + 0.5);
    }

    this._updateTorches(t, px, pz);
    this._updateFloaters(t);

    // ---- chase camera ----
    // Behind (south of) and above the player; narrow portrait screens pull back.
    const pull = Math.pow(Math.min(1.7, Math.max(1, 1 / this.camera.aspect)), 0.7);
    const W = this.maze.cols, H = this.maze.rows;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const fx = clamp(this.pv.x, Math.min(W / 2, 1.8), Math.max(W / 2, W - 1.8));
    const fz = clamp(this.pv.z, Math.min(H / 2, 2.6 * pull), Math.max(H / 2, H - 1.2));
    const desired = new THREE.Vector3(fx, 5.6 * pull, fz + 3.0 * pull);
    if (!this.camReady) { this.camera.position.copy(desired); this.camReady = true; }
    else this.camera.position.lerp(desired, 1 - Math.exp(-k * 6));
    const cx = this.camera.position.x, cz = this.camera.position.z;
    if (shake) this.camera.position.x += (Math.random() - 0.5) * shake;
    this.camera.lookAt(cx, 0, cz - 3.0 * pull - 0.5);
    this.camera.position.x = cx;
    const fs = this.theme.fogScale;
    this.scene.fog.near = 5 * pull * fs;
    this.scene.fog.far = 13 * pull * fs;

    this._placeSky(t);
    this.renderer.render(this.scene, this.camera);
  }

  _updateParticles(k) {
    const pos = this.trail.geometry.attributes.position, col = this.trail.geometry.attributes.color;
    for (let i = 0; i < TRAIL_MAX; i++) {
      const p = this.trailP[i];
      if (p.life > 0) {
        p.life -= k;
        p.vx *= 0.96; p.vz *= 0.96; p.vy -= 1.2 * k;
        p.x += p.vx * k; p.y = Math.max(0.05, p.y + p.vy * k); p.z += p.vz * k;
      }
      const f = Math.max(0, p.life / p.max);
      const tw = 0.7 + Math.random() * 0.3;
      pos.setXYZ(i, p.x, p.y, p.z);
      col.setXYZ(i, p.c[0] * f * tw, p.c[1] * f * tw, p.c[2] * f * tw);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  _updateTorches(t, px, pz) {
    const col = this.torchFlames.geometry.attributes.color;
    this.torches.forEach((tr, i) => {
      const f = 0.75 + 0.25 * Math.sin(t * 11 + tr.phase) * Math.sin(t * 7.7 + tr.phase * 2);
      tr.f = f;
      tr.d = (tr.x - px) ** 2 + (tr.z - pz) ** 2;
      col.setXYZ(i, f, f, f);
    });
    col.needsUpdate = true;
    const near = this.torches.slice().sort((a, b) => a.d - b.d);
    this.torchLights.forEach((l, i) => {
      const tr = near[i];
      if (!tr) { l.intensity = 0; return; }
      l.position.set(tr.x, tr.y + 0.15, tr.z);
      l.intensity = 3.2 * tr.f;
    });
  }

  _updateFloaters(t) {
    const pos = this.floatGlow.geometry.attributes.position, col = this.floatGlow.geometry.attributes.color;
    const c = this.floatColor, m = new THREE.Matrix4();
    this.floaters.forEach((f, i) => {
      let x = f.x, y = f.y, z = f.z, b;
      if (this.floatType === "candle") {
        y += Math.sin(t * 0.9 * f.s + f.p) * 0.08;
        b = 0.8 + 0.2 * Math.sin(t * 9 + f.p);
        if (this.candleBodies) { m.makeTranslation(x, y, z); this.candleBodies.setMatrixAt(i, m); }
        y += 0.15;
      } else {
        x += Math.sin(t * 0.5 * f.s + f.p) * 0.45;
        z += Math.cos(t * 0.37 * f.s + f.p * 1.3) * 0.45;
        y += Math.sin(t * 0.8 * f.s + f.p) * 0.2;
        b = Math.max(0, Math.sin(t * 1.6 * f.s + f.p)) ** 2;
      }
      pos.setXYZ(i, x, y, z);
      col.setXYZ(i, c[0] * b, c[1] * b, c[2] * b);
    });
    pos.needsUpdate = true;
    col.needsUpdate = true;
    if (this.candleBodies) this.candleBodies.instanceMatrix.needsUpdate = true;
  }

  // Pin the moon and the distant skyline to fixed spots near the top of the view,
  // far away so the maze covers them where it is in front.
  _placeSky(t) {
    const place = (obj, ndcX, ndcY, dist, w, h) => {
      const v = this._v.set(ndcX, ndcY, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
      obj.position.copy(this.camera.position).addScaledVector(v, dist);
      obj.scale.set(w, h, 1);
    };
    const ar = Math.min(1, this.camera.aspect);
    place(this.moon, 0.62, 0.8, 40, 9 * (1.4 - ar * 0.4), 9 * (1.4 - ar * 0.4));
    place(this.skyline, -0.3, 0.74, 44, 26, 13);
    this.stars.rotation.y = t * 0.01;
  }
}

window.Renderer3D = Renderer3D;
