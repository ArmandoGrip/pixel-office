/* static background: floor, wall, wall decor, rug, edge props.
   Everything floor-standing is bottom-anchored ON the floor; wall decor sits
   fully inside the wall band — nothing gets clipped by the wall/floor seam. */
"use strict";

class Scene {
  constructor() {
    this.layer = document.createElement("canvas");
    this.scale = 1;
    this.built = false;
  }

  setScale(scale) { this.scale = scale; this.built = false; }

  build() {
    this.layer.width = Math.round(LAYOUT.W * this.scale);
    this.layer.height = Math.round(LAYOUT.H * this.scale);
    const ctx = this.layer.getContext("2d");
    const { W, H, wallBottom } = LAYOUT;
    ctx.setTransform(this.layer.width / W, 0, 0, this.layer.height / H, 0, 0);
    const gradient = (x0, y0, x1, y1, ...stops) => {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
      return g;
    };

    // floor: long planks, each a little different
    ctx.fillStyle = gradient(0, wallBottom, W * 0.3, H, "#e6bd97", "#dba980", "#c08d6d");
    ctx.fillRect(0, wallBottom, W, H - wallBottom);
    for (let y = wallBottom, row = 0; y < H; y += 48, row++) {
      for (let x = -((row * 137) % 260), i = 0; x < W; x += 260, i++) {
        ctx.fillStyle = (row * 3 + i * 5) % 4 === 0 ? "rgba(255,240,225,.10)" : (row + i * 3) % 4 === 1 ? "rgba(90,45,40,.05)" : "transparent";
        ctx.fillRect(x, y, 260, 48);
        ctx.fillStyle = "rgba(140,85,60,.32)";
        ctx.fillRect(x, y, 1.5, 48);
      }
      ctx.fillStyle = "rgba(140,85,60,.38)";
      ctx.fillRect(0, y, W, 1.5);
      ctx.fillStyle = "rgba(255,245,235,.16)";
      ctx.fillRect(0, y + 1.5, W, 1.5);
    }
    // light from the window
    ctx.fillStyle = gradient(0, wallBottom, 0, 420, "rgba(255,244,220,.20)", "rgba(255,244,220,0)");
    ctx.beginPath();
    ctx.moveTo(180, wallBottom); ctx.lineTo(322, wallBottom); ctx.lineTo(450, 420); ctx.lineTo(230, 420);
    ctx.fill();

    // wall and baseboard
    ctx.fillStyle = gradient(0, 0, 0, wallBottom, "#f7e8dd", "#f1ddcf", "#e6cbbb");
    ctx.fillRect(0, 0, W, wallBottom - 12);
    ctx.fillStyle = gradient(0, wallBottom - 12, 0, wallBottom, "#d3a98f", "#b98770");
    ctx.fillRect(0, wallBottom - 12, W, 12);
    ctx.fillStyle = gradient(0, wallBottom, 0, wallBottom + 14, "rgba(60,30,50,.20)", "rgba(60,30,50,0)");
    ctx.fillRect(0, wallBottom, W, 14);

    // wall decor — all fully inside the wall band
    SPRITES.draw(ctx, "window", 250, 138);       // bottom y=138 < 150
    SPRITES.draw(ctx, "certificate", 66, 128);
    const b = LAYOUT.board;
    SPRITES.draw(ctx, "chart", b.x, b.bottom);
    ctx.fillStyle = gradient(0, b.bottom + 2, 0, b.bottom + 17, "#f6d077", "#dfa63a");
    ctx.beginPath();
    ctx.roundRect(b.x - 38, b.bottom + 2, 76, 15, 5);
    ctx.fill();
    ctx.fillStyle = "#3a2c3c";
    ctx.font = "bold 11px 'Segoe UI','Helvetica Neue',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ЗАДАЧИ", b.x, b.bottom + 10);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
    SPRITES.draw(ctx, "clock", 560, 92);
    SPRITES.draw(ctx, "ac", 996, 70);

    // floor-standing furniture, bottom-anchored
    SPRITES.draw(ctx, "bookshelf", 1162, 396);   // right wall, stands on floor
    SPRITES.draw(ctx, "plant2", 1046, 318);
    SPRITES.draw(ctx, "plant1", 66, 214);
    SPRITES.draw(ctx, "copier", 74, 600);
    SPRITES.draw(ctx, "water", 70, 376);
    SPRITES.draw(ctx, "plant1", 1006, 706);

    // rug under the boss zone
    SPRITES.draw(ctx, "rug", LAYOUT.boss.x, LAYOUT.boss.deskBottom + 44);

    this.built = true;
  }

  hitBoard(x, y) {
    const b = LAYOUT.board;
    return Math.abs(x - b.x) <= b.w / 2 + 4 && y >= b.bottom - b.h - 4 && y <= b.bottom + 20;
  }

  /** unread: results nobody has opened yet */
  draw(ctx, { hover = false, unread = 0 } = {}) {
    if (!this.built) this.build();
    ctx.drawImage(this.layer, 0, 0, LAYOUT.W, LAYOUT.H);
    const b = LAYOUT.board, top = b.bottom - b.h;
    ctx.save();
    if (hover) {
      ctx.strokeStyle = "#f0bd4a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(b.x - b.w / 2 - 2, top - 2, b.w + 4, b.h + 4, 8);
      ctx.stroke();
    }
    if (unread) {
      ctx.fillStyle = "#e0503f";
      ctx.strokeStyle = "#fffdf2";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(b.x + b.w / 2, top, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = "bold 12px 'Segoe UI','Helvetica Neue',sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(unread > 99 ? "99" : unread, b.x + b.w / 2, top + 1);
    }
    ctx.restore();
  }
}
