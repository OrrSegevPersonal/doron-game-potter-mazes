// Per-maze visual themes + procedural canvas textures for the 3D renderer.
// Theme i is used for maze i+1. Names shown to the player live in CONFIG.LEVEL_NAMES.
import * as THREE from "./vendor/three.module.min.js";

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const rgb = (r, g, b) => "rgb(" + (r | 0) + "," + (g | 0) + "," + (b | 0) + ")";

export function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------- wall textures (256x160, mapped once per wall face) ----------
function bricks({ mortar, base, spread }) {
  return canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = mortar;
    ctx.fillRect(0, 0, w, h);
    const rows = 5, rh = h / rows, bw = w / 3;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw / 2;
      for (let i = -1; i < 4; i++) {
        const x = i * bw + off, v = rnd(-spread / 2, spread / 2);
        ctx.fillStyle = rgb(base[0] + v, base[1] + v, base[2] + v);
        ctx.fillRect(x + 3, r * rh + 3, bw - 6, rh - 6);
        for (let k = 0; k < 18; k++) {
          const s = Math.random() < 0.5 ? 0 : 255;
          ctx.fillStyle = "rgba(" + s + "," + s + "," + s + ",0.08)";
          ctx.fillRect(x + 3 + Math.random() * (bw - 8), r * rh + 3 + Math.random() * (rh - 8), 3, 3);
        }
        ctx.fillStyle = "rgba(255,240,220,0.10)";
        ctx.fillRect(x + 3, r * rh + 3, bw - 6, 3);
      }
    }
  });
}

function hedge() {
  return canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = "#12301a";
    ctx.fillRect(0, 0, w, h);
    const greens = ["#1f5a26", "#2c7031", "#3b8a3a", "#1a4a20", "#4c9a44"];
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = pick(greens);
      ctx.beginPath();
      ctx.ellipse(rnd(0, w), rnd(0, h), rnd(3, 7), rnd(2, 4), rnd(0, Math.PI), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(180,255,150,0.08)";
    ctx.fillRect(0, 0, w, 14);
  });
}

function bookshelf() {
  return canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = "#3a2312";
    ctx.fillRect(0, 0, w, h);
    const shelves = 3, sh = h / shelves;
    const colors = ["#7a1e1e", "#1e4a2a", "#1e2e6a", "#5a3a1a", "#4a1e5a", "#8a6a1a", "#2a2a2a"];
    for (let s = 0; s < shelves; s++) {
      const y0 = s * sh + 4, y1 = (s + 1) * sh - 8;
      let x = 6;
      while (x < w - 6) {
        const bw = rnd(7, 16), bh = (y1 - y0) * rnd(0.72, 0.98);
        if (x + bw > w - 6) break;
        ctx.fillStyle = pick(colors);
        ctx.fillRect(x, y1 - bh, bw - 1, bh);
        ctx.fillStyle = "rgba(240,200,90,0.55)";
        ctx.fillRect(x + 1, y1 - bh + bh * 0.2, bw - 3, 2);
        ctx.fillRect(x + 1, y1 - bh + bh * 0.75, bw - 3, 2);
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.fillRect(x + bw - 3, y1 - bh, 2, bh);
        x += bw;
      }
      ctx.fillStyle = "#5c3a1e"; // shelf board
      ctx.fillRect(0, y1, w, 8);
      ctx.fillStyle = "rgba(255,220,160,0.15)";
      ctx.fillRect(0, y1, w, 2);
    }
  });
}

function bark() {
  return canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = "#2e2016";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const v = rnd(-18, 22);
      ctx.strokeStyle = rgb(58 + v, 42 + v, 28 + v);
      ctx.lineWidth = rnd(1, 4);
      const x = rnd(0, w);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + rnd(-8, 8), h * 0.3, x + rnd(-8, 8), h * 0.7, x + rnd(-6, 6), h);
      ctx.stroke();
    }
    for (let i = 0; i < 260; i++) { // moss creeping up from the ground
      ctx.fillStyle = pick(["rgba(70,120,50,0.6)", "rgba(50,95,40,0.6)", "rgba(95,140,60,0.5)"]);
      const y = h - Math.pow(Math.random(), 2.2) * h * 0.7;
      ctx.fillRect(rnd(0, w), y, rnd(2, 5), rnd(2, 5));
    }
  });
}

// ---------- floor textures (one 32px tile per cell) ----------
const TILE = 32;
function floorCanvas(cols, rows, drawCell, after) {
  return canvasTex(cols * TILE, rows * TILE, (ctx, w, h) => {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) drawCell(ctx, x * TILE, y * TILE, x, y);
    }
    if (after) after(ctx, w, h);
  });
}

function flagstone(base) {
  return (cols, rows) => floorCanvas(cols, rows, (ctx, px, py) => {
    ctx.fillStyle = "rgba(0,0,0,1)";
    ctx.fillRect(px, py, TILE, TILE);
    const v = rnd(-7, 7);
    ctx.fillStyle = rgb(base[0] + v, base[1] + v, base[2] + v);
    ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
  });
}

function grass() {
  return (cols, rows) => floorCanvas(cols, rows, (ctx, px, py) => {
    ctx.fillStyle = rgb(36 + rnd(-4, 4), 62 + rnd(-6, 6), 34);
    ctx.fillRect(px, py, TILE, TILE);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = pick(["#3c6e34", "#2a5426", "#4a7e3c", "#1e3e1c"]);
      ctx.fillRect(px + rnd(0, TILE), py + rnd(0, TILE), 1.5, rnd(2, 4));
    }
  });
}

function planks() {
  return (cols, rows) => floorCanvas(cols, rows, () => {}, (ctx, w, h) => {
    const ph = TILE / 2;
    for (let y = 0; y < h; y += ph) {
      let x = -rnd(0, 60);
      while (x < w) {
        const len = rnd(50, 110), v = rnd(-12, 12);
        ctx.fillStyle = rgb(78 + v, 50 + v, 28 + v);
        ctx.fillRect(x, y, len, ph);
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.fillRect(x, y, 1.5, ph);
        ctx.fillRect(x, y + ph - 1.5, len, 1.5);
        x += len;
      }
    }
  });
}

function moss() {
  return (cols, rows) => floorCanvas(cols, rows, (ctx, px, py) => {
    ctx.fillStyle = rgb(28 + rnd(-4, 4), 34 + rnd(-4, 4), 20);
    ctx.fillRect(px, py, TILE, TILE);
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = pick(["#3a4a22", "#4a3a1e", "#22301a", "#5a4424"]);
      ctx.beginPath();
      ctx.ellipse(px + rnd(0, TILE), py + rnd(0, TILE), rnd(1.5, 3.5), rnd(1, 2), rnd(0, 3), 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function slate() {
  return (cols, rows) => floorCanvas(cols, rows, () => {}, (ctx, w, h) => {
    const th = TILE / 2, tw = TILE * 0.75;
    for (let r = 0, y = 0; y < h; y += th, r++) {
      for (let x = -(r % 2) * tw / 2; x < w; x += tw) {
        const v = rnd(-8, 8);
        ctx.fillStyle = rgb(46 + v, 52 + v, 66 + v);
        ctx.fillRect(x + 1, y + 1, tw - 2, th - 2);
      }
    }
  });
}

// ---------- sky pieces ----------
export function skyGradient(stops) {
  return canvasTex(2, 256, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
  });
}

export function moonTexture(tint) {
  return canvasTex(256, 256, (ctx) => {
    const g = ctx.createRadialGradient(128, 128, 40, 128, 128, 128);
    g.addColorStop(0, "rgba(255,250,225,0.45)");
    g.addColorStop(1, "rgba(255,250,225,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    ctx.beginPath();
    ctx.arc(128, 128, 52, 0, Math.PI * 2);
    ctx.fillStyle = tint;
    ctx.fill();
    ctx.fillStyle = "rgba(120,115,100,0.25)";
    [[110, 112, 11], [146, 140, 8], [122, 152, 6], [150, 108, 5], [100, 140, 4]].forEach(([x, y, r]) => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    });
  });
}

export function skylineTexture(kind, color) {
  return canvasTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = color;
    if (kind === "trees") {
      for (let i = 0; i < 26; i++) {
        const x = rnd(0, w), th = rnd(90, 210), tw = th * rnd(0.3, 0.42);
        ctx.beginPath();
        ctx.moveTo(x, h - th);
        ctx.lineTo(x - tw / 2, h);
        ctx.lineTo(x + tw / 2, h);
        ctx.fill();
      }
      return;
    }
    // castle: towers with pointed roofs and a few lit windows
    const towers = [[60, 110, 26], [120, 170, 34], [190, 130, 28], [260, 210, 40], [330, 150, 30], [395, 120, 26], [450, 165, 30]];
    ctx.fillRect(30, h - 80, w - 60, 80); // curtain wall
    for (const [x, th, tw] of towers) {
      ctx.fillRect(x - tw / 2, h - th, tw, th);
      ctx.beginPath();
      ctx.moveTo(x - tw / 2 - 5, h - th);
      ctx.lineTo(x, h - th - tw * 1.4);
      ctx.lineTo(x + tw / 2 + 5, h - th);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(255,200,100,0.9)";
    for (const [x, th, tw] of towers) {
      for (let k = 0; k < 3; k++) {
        if (Math.random() < 0.6) ctx.fillRect(x - 3 + rnd(-tw / 4, tw / 4), h - th + 18 + k * 28, 5, 8);
      }
    }
    ctx.fillStyle = color;
  });
}

// Soft round glow (sparkles, fireflies) and a teardrop flame (torches, candles).
export function glowTexture() {
  return canvasTex(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.7)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
}

export function flameTexture() {
  return canvasTex(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 40, 0, 32, 36, 30);
    g.addColorStop(0, "rgba(255,250,210,1)");
    g.addColorStop(0.3, "rgba(255,190,80,0.9)");
    g.addColorStop(0.65, "rgba(255,110,20,0.35)");
    g.addColorStop(1, "rgba(255,60,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(32, 36, 20, 28, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

export function stoneTexture() {
  return bricks({ mortar: "#2a2622", base: [112, 106, 98], spread: 40 });
}

// ---------- themes ----------
export const THEMES = [
  { // 1 — dungeons
    wall: () => bricks({ mortar: "#141412", base: [74, 76, 70], spread: 30 }),
    floor: flagstone([34, 32, 38]),
    fog: 0x07080c, fogScale: 0.95,
    hemi: [0x8890b0, 0x1a120a, 0.9], moon: [0x9fb0ff, 0.55],
    sky: ["#020208", "#07071a", "#141028"], stars: 0.55,
    skyline: ["castle", "#06060e"], moonTint: "#e8e4d0",
    torches: { density: 0.11, color: 0xff8a3a },
    floaters: { type: "candle", count: 10, color: [1, 0.75, 0.4] },
  },
  { // 2 — hedge maze
    wall: hedge,
    floor: grass(),
    fog: 0x0b1a16, fogScale: 1.05,
    hemi: [0xb0d0ff, 0x10240e, 1.3], moon: [0xd0e0ff, 1.3],
    sky: ["#030a18", "#0a1a30", "#1c2f3a"], stars: 1,
    skyline: ["castle", "#050c16"], moonTint: "#f6f3e4",
    torches: { density: 0.04, color: 0xffc070 },
    floaters: { type: "firefly", count: 28, color: [0.85, 1, 0.45] },
  },
  { // 3 — library
    wall: bookshelf,
    floor: planks(),
    fog: 0x160d06, fogScale: 1,
    hemi: [0xffe0b0, 0x2a1808, 1.1], moon: [0xffe8c0, 0.55],
    sky: ["#0a0604", "#1a0f08", "#2a1a10"], stars: 0.35,
    skyline: ["castle", "#0d0704"], moonTint: "#f3e6c8",
    torches: { density: 0.06, color: 0xffa040 },
    floaters: { type: "candle", count: 32, color: [1, 0.8, 0.45] },
  },
  { // 4 — forbidden forest
    wall: bark,
    floor: moss(),
    fog: 0x06120a, fogScale: 0.9,
    hemi: [0x9ab8a8, 0x142010, 1.35], moon: [0xb0c8ff, 0.9],
    sky: ["#010604", "#04140c", "#0c2418"], stars: 0.5,
    skyline: ["trees", "#020805"], moonTint: "#dfe8d8",
    torches: { density: 0.035, color: 0xffb060 },
    floaters: { type: "firefly", count: 44, color: [0.6, 1, 0.4] },
  },
  { // 5 — castle roofs at night
    wall: () => bricks({ mortar: "#262a36", base: [118, 124, 140], spread: 30 }),
    floor: slate(),
    fog: 0x0c1430, fogScale: 1.15,
    hemi: [0xb8c8ff, 0x1a1c30, 1.4], moon: [0xd8e0ff, 1.6],
    sky: ["#02041a", "#0a1440", "#22306a"], stars: 1.25,
    skyline: ["castle", "#060a1c"], moonTint: "#fbf8ec",
    torches: { density: 0.05, color: 0xffa050 },
    floaters: { type: "candle", count: 8, color: [1, 0.8, 0.45] },
  },
];
