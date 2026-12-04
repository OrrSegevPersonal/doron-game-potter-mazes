// Game controller: state machine, canvas rendering, and wiring of all modules.
const Game = {
  state: "CHARACTER_SELECT",

  init() {
    this._initRenderer();
    this.mapRenderer = new Renderer2D();
    this.mapRenderer.init(document.getElementById("map-canvas"));

    this.magic = new MagicManager();

    UI.init();
    Sound.init();
    const soundBtn = document.getElementById("hud-sound");
    UI.setSoundIcon(Sound.muted);
    soundBtn.onclick = () => UI.setSoundIcon(Sound.toggle());
    Input.init((dir) => this.onMove(dir), () => this.toggleMap());
    document.getElementById("hud-map").onclick = () => this.openMap();

    // The stage changes size when the HUD/D-pad show or hide, not only on window resize.
    const stage = document.getElementById("stage");
    if (window.ResizeObserver) new ResizeObserver(() => this._resize()).observe(stage);
    window.addEventListener("resize", () => this._resize());

    // Leaderboard button on the main screen (persists across menu shows)
    document.getElementById("open-board-btn").onclick = () => {
      UI.showBoard({ showAgain: false, onClose: () => this.showMenu() });
    };

    // How-to-play button on the main screen
    document.getElementById("how-to-btn").onclick = () => {
      UI.showHowTo(() => this.showMenu());
    };

    // Cumulative global player count (unique device = +1)
    this._loadPlayerCount();

    // Show the main menu
    this.showMenu();

    // Main render/update loop
    this.lastFrame = performance.now();
    const loop = (now) => {
      this._tick(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  // ---------- player count ----------
  _loadPlayerCount() {
    const KEY = "hp_maze_counted";
    let counted = false;
    try { counted = !!localStorage.getItem(KEY); } catch (e) { /* ignore */ }
    // First visit on this device increments the global total; later visits read it.
    fetch("/api/players", { method: counted ? "GET" : "POST" })
      .then((r) => r.json())
      .then((d) => {
        if (!counted) { try { localStorage.setItem(KEY, "1"); } catch (e) { /* ignore */ } }
        UI.setPlayerCount(d && typeof d.count === "number" ? d.count : null);
      })
      .catch(() => UI.setPlayerCount(null));
  },

  // ---------- menu ----------
  showMenu() {
    this.state = "CHARACTER_SELECT";
    Sound.stopMusic();
    UI.characterSelect(Storage.getBest(), (char) => this.startRun(char));
  },

  // ---------- run / level lifecycle ----------
  startRun(character) {
    this.character = character;
    const house = HOUSES[character] || HOUSES.gryffindor;
    this.playerEmoji = house.emoji;
    this.houseColor = house.color;
    RNG.seed(CONFIG.SEED);
    this.level = 1;
    this.startTime = performance.now();
    this.lastAnswerPositions = []; // persists across the whole run (not per-level)
    this.magicPieces = 0;          // persists across levels until spent on a skip
    this.startLevel();
  },

  startLevel() {
    const size = CONFIG.MAZE_SIZE[this.level - 1];
    this.maze = new Maze(size);
    this.player = new Player(this.maze);
    this.gates = buildGates(this.maze);
    this.magic.reset(this.level, this.magicPieces); // pieces carry over between levels
    this.usedRiddleIds = new Set();

    this.state = "PLAYING";
    UI.hideAllOverlays();
    UI.setPlaying(true);
    UI.setHud(this.level, this._magicActive(), this.magicPieces);
    this.renderer.buildLevel(this.maze, this.gates, this.playerEmoji, {
      theme: this.level - 1, houseColor: this.houseColor,
    });
    this._resize();
    UI.toast("מבוך " + this.level + " · " + CONFIG.LEVEL_NAMES[this.level - 1]);
    Sound.startMusic(this.level - 1);
  },

  // Magic is a feature from maze 2 onward — controls whether the HUD chip shows.
  _magicActive() {
    return this.level >= CONFIG.MAGIC_FROM_LEVEL;
  },

  // ---------- per-frame tick ----------
  _tick(now) {
    const dt = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;
    if (this.state === "PLAYING") {
      UI.setTimer(now - this.startTime);
      this.magic.ensure(this.maze, this.player, this.gates, now);
      this.magic.tick(this.maze, this.player, this.gates, now);
    }
    // Keep drawing the scene behind riddle/map/level overlays, but not on menus.
    const inLevel = this.maze && this.state !== "CHARACTER_SELECT" && this.state !== "WIN";
    if (inLevel && (this.is3d || this.state === "PLAYING")) {
      this.renderer.render(this._renderState(), now, dt);
    }
  },

  // ---------- movement ----------
  onMove(dir) {
    if (this.state !== "PLAYING") return;
    if (!this.player.tryMove(dir)) {
      if (this.renderer.bump) this.renderer.bump(dir);
      Sound.bump();
      if (navigator.vibrate) navigator.vibrate(25);
      return;
    }
    Sound.step();

    // collect magic
    if (this.magic.tryCollect(this.player)) {
      const { x, y } = this.player;
      if (this.renderer.burst) this.renderer.burst(x, y);
      UI.flyMagic(this.renderer.screenPos ? this.renderer.screenPos(x, y) : null);
      Sound.magic();
      this.magicPieces = Math.min(CONFIG.MAGIC_TARGET, this.magicPieces + 1);
      if (this.magicPieces >= CONFIG.MAGIC_TARGET) this.magic.stop();
      UI.setHud(this.level, this._magicActive(), this.magicPieces);
    }

    // reached a gate?
    const gate = gateAt(this.gates, this.player.x, this.player.y);
    if (gate) this._openRiddle(gate);
  },

  // ---------- riddle flow ----------
  _openRiddle(gate) {
    this.state = "RIDDLE";
    this.currentGate = gate;
    this.lives = CONFIG.START_LIVES; // each riddle = fresh 3 tries

    const riddle = pickRiddle(this.level, this.usedRiddleIds);
    this.usedRiddleIds.add(riddle.id);

    // controlled answer position: forbid a 3rd consecutive identical slot
    const last = this.lastAnswerPositions;
    let forbidden = -1;
    if (last.length >= 2 && last[last.length - 1] === last[last.length - 2]) {
      forbidden = last[last.length - 1];
    }
    const { options, answerIndex } = shuffleOptions(riddle, forbidden);
    this.currentAnswerIndex = answerIndex;
    this.lastAnswerPositions.push(answerIndex);
    if (this.lastAnswerPositions.length > 2) this.lastAnswerPositions.shift();

    const canSkip = this.magicPieces >= CONFIG.MAGIC_TARGET;

    UI.setLives(this.lives);
    UI.renderRiddle(
      { gateIndex: gate.index, question: riddle.q, options, canSkip },
      {
        onSelect: (i, btn) => this._answer(i, btn),
        onSkip: () => this._useMagic(),
      }
    );
  },

  _answer(index, btn) {
    if (index === this.currentAnswerIndex) {
      UI.markCorrect(btn);
      Sound.correct();
      UI.disableOptions();
      setTimeout(() => this._passGate(), 500);
    } else {
      this.lives--;
      UI.markWrong(btn);
      Sound.wrong();
      UI.setLives(this.lives);
      if (this.lives <= 0) {
        UI.disableOptions();
        setTimeout(() => this._die(), 500);
      }
    }
  },

  _useMagic() {
    this.magicPieces = 0;
    this.magic.resume(this.level, this.magicPieces); // pieces can be collected again
    UI.setHud(this.level, this._magicActive(), this.magicPieces);
    this._passGate();
  },

  _passGate() {
    this.currentGate.opened = true;
    if (!this.currentGate.isExit) Sound.gateOpen();
    if (this.currentGate.isExit) {
      this._completeLevel();
    } else {
      this.state = "PLAYING";
      UI.hideAllOverlays();
      UI.setPlaying(true);
    }
  },

  _die() {
    this.state = "DEAD";
    Sound.lose();
    UI.deathScreen(() => this.startLevel()); // restart same level
  },

  _completeLevel() {
    if (this.level >= CONFIG.TOTAL_LEVELS) {
      this._win();
    } else {
      this.state = "LEVEL_COMPLETE";
      Sound.levelUp();
      UI.levelScreen(this.level, () => {
        this.level++;
        this.startLevel();
      });
    }
  },

  _win() {
    this.state = "WIN";
    Sound.stopMusic();
    Sound.win();
    const ms = performance.now() - this.startTime;
    this.lastWinMs = ms;
    const isRecord = Storage.saveBest(ms);
    UI.winScreen(ms, isRecord, {
      onSave: (name) => {
        Storage.submitScore(name, this.lastWinMs, this.playerEmoji).then((res) => {
          UI.showBoard({
            scores: res.scores,
            highlightIndex: res.rank,
            showAgain: true,
            onAgain: () => this.showMenu(),
            onClose: () => this.showMenu(),
          });
        });
      },
      // new run: character is re-chosen (choice is fixed only within a run)
      onPlayAgain: () => this.showMenu(),
    });
  },

  // ---------- rendering ----------
  // Pick the 3D renderer when WebGL works; "?2d" in the URL forces the 2D one.
  _initRenderer() {
    const stage = document.getElementById("stage");
    let canvas = document.getElementById("maze-canvas");
    const force2d = /[?&]2d\b/.test(location.search);
    if (!force2d && window.Renderer3D) {
      const r = new window.Renderer3D();
      if (r.init(canvas)) {
        stage.classList.add("is-3d");
        this.renderer = r;
        this.is3d = true;
        return;
      }
      // A canvas that failed a WebGL context can't be trusted for 2D: replace it.
      const fresh = canvas.cloneNode(false);
      canvas.replaceWith(fresh);
      canvas = fresh;
    }
    this.renderer = new Renderer2D();
    this.renderer.init(canvas);
    this.is3d = false;
  },

  _resize() {
    if (this.maze) this.renderer.resize();
  },

  _renderState() {
    return { player: this.player, gates: this.gates, magicPiece: this.magic.piece };
  },

  // ---------- minimap (time is frozen while it is open) ----------
  openMap() {
    if (this.state !== "PLAYING") return;
    this.state = "MAP";
    this.pausedAt = performance.now();
    UI.showMap(() => this.closeMap());
    this.mapRenderer.buildLevel(this.maze, this.gates, this.playerEmoji);
    this.mapRenderer.resize();
    this.mapRenderer.render(this._renderState());
  },

  closeMap() {
    if (this.state !== "MAP") return;
    const delta = performance.now() - this.pausedAt;
    this.startTime += delta;
    this.magic.nextMoveAt += delta; // the sparkle doesn't jump while paused
    this.state = "PLAYING";
    UI.hideAllOverlays();
    UI.setPlaying(true);
  },

  toggleMap() {
    if (this.state === "MAP") this.closeMap();
    else this.openMap();
  },
};

document.addEventListener("DOMContentLoaded", () => Game.init());
