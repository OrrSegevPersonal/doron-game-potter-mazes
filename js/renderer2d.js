// Flat top-down 2D canvas renderer. Used for the minimap overlay, and as the
// main renderer when WebGL is not available.
class Renderer2D {
  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cell = 20;
    this.maze = null;
    return true;
  }

  buildLevel(maze, gates, playerEmoji) {
    this.maze = maze;
    this.gates = gates;
    this.playerEmoji = playerEmoji;
  }

  // Fit a square board inside the canvas's container.
  resize() {
    if (!this.maze) return;
    const box = this.canvas.parentElement;
    const availW = box.clientWidth - 8;
    const availH = box.clientHeight - 8;
    const side = Math.max(80, Math.min(availW, availH));
    this.cell = Math.floor(side / this.maze.cols);
    const px = this.cell * this.maze.cols;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = px + "px";
    this.canvas.style.height = px + "px";
    this.canvas.width = px * dpr;
    this.canvas.height = px * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // state: { player, gates, magicPiece }
  render(state) {
    if (!this.maze) return;
    const ctx = this.ctx;
    const cell = this.cell;
    const px = cell * this.maze.cols;
    ctx.clearRect(0, 0, px, px);

    // path background
    ctx.fillStyle = "#120e2c";
    ctx.fillRect(0, 0, px, px);

    // gates (draw under player)
    for (const g of state.gates) this._drawGate(g);

    // walls
    ctx.strokeStyle = "#6a55c8";
    ctx.lineWidth = Math.max(2, Math.floor(cell * 0.12));
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let y = 0; y < this.maze.rows; y++) {
      for (let x = 0; x < this.maze.cols; x++) {
        const c = this.maze.grid[y][x];
        const x0 = x * cell, y0 = y * cell, x1 = x0 + cell, y1 = y0 + cell;
        if (c.top) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); }
        if (c.left) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y1); }
        if (c.bottom) { ctx.moveTo(x0, y1); ctx.lineTo(x1, y1); }
        if (c.right) { ctx.moveTo(x1, y0); ctx.lineTo(x1, y1); }
      }
    }
    ctx.stroke();

    if (state.magicPiece) {
      this._drawEmoji("✨", state.magicPiece.x, state.magicPiece.y, cell * 0.7);
    }
    this._drawEmoji(this.playerEmoji, state.player.x, state.player.y, cell * 0.72);
  }

  _drawGate(g) {
    const ctx = this.ctx;
    const cell = this.cell;
    const pad = Math.max(2, cell * 0.14);
    const x = g.x * cell + pad, y = g.y * cell + pad;
    const w = cell - pad * 2, h = cell - pad * 2;
    ctx.globalAlpha = g.opened ? 0.28 : 1;
    ctx.fillStyle = g.isExit ? "#f0c75e" : "#7b5cff";
    this._roundRect(x, y, w, h, Math.max(3, cell * 0.15));
    ctx.fill();
    ctx.globalAlpha = g.opened ? 0.4 : 1;
    ctx.fillStyle = g.isExit ? "#2a1f00" : "#ffffff";
    ctx.font = "700 " + Math.floor(cell * 0.42) + "px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = g.opened ? "✓" : (g.isExit ? "★" : String(g.index));
    ctx.fillText(label, g.x * cell + cell / 2, g.y * cell + cell / 2);
    ctx.globalAlpha = 1;
  }

  _roundRect(x, y, w, h, r) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  _drawEmoji(ch, cx, cy, size) {
    const ctx = this.ctx;
    ctx.font = Math.floor(size) + "px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ch, cx * this.cell + this.cell / 2, cy * this.cell + this.cell / 2);
  }
}
