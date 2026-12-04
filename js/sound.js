// Sound: all effects and the background music are synthesized with Web Audio,
// so there are no audio files to load. Mute state is remembered on the device.
const Sound = {
  ctx: null,
  muted: false,
  _musicTimer: null,

  init() {
    try { this.muted = localStorage.getItem("hp_maze_muted") === "1"; } catch (e) { /* ignore */ }
    // Browsers only allow audio after a user gesture: unlock on the first touch/click/key.
    const unlock = () => {
      this._ensure();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    };
    ["pointerdown", "touchstart", "keydown"].forEach((ev) =>
      window.addEventListener(ev, unlock, { passive: true }));
  },

  _ensure() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    this.master.connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.8;
    this.sfx.connect(this.master);
    this.music = ctx.createGain();
    this.music.gain.value = 0.28;
    // soft echo for the music
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.34;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    this.music.connect(this.master);
    this.music.connect(delay);
    delay.connect(fb); fb.connect(delay);
    delay.connect(this.master);
    // shared noise buffer
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    if (this._pendingMusic !== undefined) this.startMusic(this._pendingMusic);
    return ctx;
  },

  toggle() {
    this.muted = !this.muted;
    try { localStorage.setItem("hp_maze_muted", this.muted ? "1" : "0"); } catch (e) { /* ignore */ }
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.05);
    return this.muted;
  },

  // ---------- building blocks ----------
  _tone(freq, start, dur, { type = "sine", gain = 0.3, to = null, dest = null, attack = 0.005 } = {}) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (to) o.frequency.exponentialRampToValueAtTime(to, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g); g.connect(dest || this.sfx);
    o.start(start); o.stop(start + dur + 0.05);
  },

  _noise(start, dur, { gain = 0.3, filter = "bandpass", freq = 1000, to = null, q = 1 } = {}) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = filter; f.Q.value = q;
    f.frequency.setValueAtTime(freq, start);
    if (to) f.frequency.exponentialRampToValueAtTime(to, start + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f); f.connect(g); g.connect(this.sfx);
    src.start(start, Math.random() * 0.5); src.stop(start + dur + 0.05);
  },

  _go(fn) {
    if (!this._ensure() || this.muted) return;
    fn(this.ctx.currentTime + 0.01);
  },

  // ---------- effects ----------
  step() {
    this._go((t) => this._noise(t, 0.07, { gain: 0.22, freq: 600 + Math.random() * 400, q: 2 }));
  },
  bump() {
    this._go((t) => {
      this._tone(110, t, 0.16, { type: "sine", gain: 0.5, to: 50 });
      this._noise(t, 0.08, { gain: 0.25, filter: "lowpass", freq: 400 });
    });
  },
  magic() {
    this._go((t) => [1047, 1319, 1568, 2093].forEach((f, i) =>
      this._tone(f, t + i * 0.07, 0.4, { gain: 0.18, type: "triangle" })));
  },
  correct() {
    this._go((t) => { this._tone(784, t, 0.25, { gain: 0.25 }); this._tone(1175, t + 0.1, 0.4, { gain: 0.25 }); });
  },
  wrong() {
    this._go((t) => { this._tone(160, t, 0.3, { type: "square", gain: 0.12, to: 110 }); this._tone(165, t, 0.3, { type: "square", gain: 0.1, to: 112 }); });
  },
  gateOpen() {
    this._go((t) => {
      this._noise(t, 0.8, { gain: 0.18, filter: "lowpass", freq: 250, to: 1400, q: 4 }); // grinding bars
      this._tone(523, t + 0.5, 0.5, { gain: 0.15, type: "triangle" });
      this._tone(784, t + 0.62, 0.6, { gain: 0.15, type: "triangle" });
    });
  },
  levelUp() {
    this._go((t) => [523, 659, 784, 1047, 1319].forEach((f, i) =>
      this._tone(f, t + i * 0.1, 0.5, { gain: 0.2, type: "triangle" })));
  },
  win() {
    this._go((t) => {
      [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) =>
        this._tone(f, t + i * 0.12, 0.6, { gain: 0.2, type: "triangle" }));
      [262, 330, 392].forEach((f) => this._tone(f, t + 0.96, 1.6, { gain: 0.12, attack: 0.05 }));
    });
  },
  lose() {
    this._go((t) => [392, 330, 262, 196].forEach((f, i) =>
      this._tone(f, t + i * 0.16, 0.4, { gain: 0.18, type: "triangle" })));
  },

  // ---------- background music ----------
  // A quiet, original ambient loop: a low drone plus slow random notes from a
  // per-maze scale, echoed. Each maze gets its own key and pace.
  _SCALES: [
    { root: 110.0, steps: [0, 3, 5, 7, 10, 12, 15], beat: 0.62 },  // dungeons — A minor pentatonic
    { root: 130.8, steps: [0, 2, 4, 7, 9, 12, 14], beat: 0.5 },    // hedge — C major pentatonic
    { root: 146.8, steps: [0, 2, 3, 7, 8, 12, 14], beat: 0.7 },    // library — D, soft minor
    { root: 98.0,  steps: [0, 1, 5, 7, 8, 12, 13], beat: 0.78 },   // forest — G, mysterious
    { root: 123.5, steps: [0, 2, 4, 6, 7, 11, 12], beat: 0.46 },   // roofs — B lydian, airy
  ],

  startMusic(themeIndex) {
    this.stopMusic();
    this._pendingMusic = themeIndex;
    if (!this.ctx) return; // starts after the first user gesture
    const ctx = this.ctx;
    const sc = this._SCALES[themeIndex % this._SCALES.length];
    const hz = (step, oct) => sc.root * Math.pow(2, step / 12 + oct);

    // drone
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0;
    droneGain.gain.setTargetAtTime(0.18, ctx.currentTime, 1.5);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 500;
    lp.connect(droneGain); droneGain.connect(this.music);
    const oscs = [0, 7].map((st, i) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(st, -1);
      o.detune.value = i ? 6 : -6;
      o.connect(lp); o.start();
      return o;
    });
    this._drone = { oscs, droneGain };

    // melody scheduler
    let next = ctx.currentTime + 0.5;
    let last = 2;
    this._musicTimer = setInterval(() => {
      while (next < ctx.currentTime + 1) {
        if (Math.random() < 0.72) {
          last = Math.max(0, Math.min(sc.steps.length - 1, last + Math.floor(Math.random() * 5) - 2));
          const oct = Math.random() < 0.25 ? 2 : 1;
          this._tone(hz(sc.steps[last], oct), next, sc.beat * 2.2, { gain: 0.16, type: "sine", attack: 0.02, dest: this.music });
          if (Math.random() < 0.3) this._tone(hz(sc.steps[last], oct + 1), next, sc.beat * 1.5, { gain: 0.04, dest: this.music });
        }
        next += sc.beat * (Math.random() < 0.15 ? 2 : 1);
      }
    }, 250);
  },

  stopMusic() {
    this._pendingMusic = undefined;
    if (this._musicTimer) { clearInterval(this._musicTimer); this._musicTimer = null; }
    if (this._drone && this.ctx) {
      const { oscs, droneGain } = this._drone;
      const t = this.ctx.currentTime;
      droneGain.gain.setTargetAtTime(0, t, 0.3);
      oscs.forEach((o) => o.stop(t + 1.5));
      this._drone = null;
    }
  },
};
