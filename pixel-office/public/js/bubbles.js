/* speech bubbles: worker cloud bubble (3-line scroll, strict clipping)
   and boss shout bubble. Text NEVER escapes the shape interior:
   drawing is clipped to the bubble path and the text box is inset. */
"use strict";

const BUBBLE_FONT = "18px 'Segoe UI','Helvetica Neue',sans-serif";
const BOSS_FONT = "bold 20px 'Segoe UI','Helvetica Neue',sans-serif";

const BUBBLE = {
  width: 264,
  padX: 16,
  padY: 12,
  lineH: 23,
  maxLines: 3,
  scrollMs: 1500,      // dwell per line when scrolling
  scrollAnimMs: 320,
};

function isCJK(ch) {
  return /[　-鿿豈-﫿＀-￯]/.test(ch);
}

/** wrap text into lines that fit maxW; CJK breaks per char, latin/cyrillic per word */
function wrapText(ctx, text, maxW) {
  const lines = [];
  for (const para of String(text).split("\n")) {
    if (!para) { lines.push(""); continue; }
    let cur = "";
    // tokenize: latin/cyrillic words (with trailing space) or single CJK/punct chars
    const tokens = para.match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{M}0-9_'"«»().,!?;…/:#-]+\s*|\s+|./gu) || [];
    for (const tk of tokens) {
      const probe = cur + tk;
      if (cur && ctx.measureText(probe).width > maxW) {
        lines.push(cur.replace(/\s+$/, ""));
        cur = tk.replace(/^\s+/, "");
        // token itself too long (rare): hard-break it
        while (ctx.measureText(cur).width > maxW && cur.length > 1) {
          let n = cur.length - 1;
          while (n > 1 && ctx.measureText(cur.slice(0, n)).width > maxW) n--;
          lines.push(cur.slice(0, n));
          cur = cur.slice(n);
        }
      } else {
        cur = probe;
      }
    }
    if (cur) lines.push(cur.replace(/\s+$/, ""));
  }
  return lines;
}

/** rounded bubble with a small tail toward (tx) under its bottom edge */
function bubblePath(cx, top, w, h, tx) {
  const p = new Path2D();
  const x = cx - w / 2, base = Math.max(x + 26, Math.min(x + w - 26, tx));
  p.roundRect(x, top, w, h, 16);
  // same direction as the body, otherwise the overlap becomes a gap
  p.moveTo(base + 9, top + h - 1);
  p.quadraticCurveTo(base + 8, top + h + 6, tx, top + h + 14);
  p.quadraticCurveTo(base - 2, top + h + 4, base - 9, top + h - 1);
  p.closePath();
  return p;
}

class CloudBubble {
  constructor() {
    this.text = "";
    this.lines = [];
    this.scrollIdx = 0;        // first visible line
    this.scrollAnim = 0;       // 0..1 while animating
    this.lastScroll = 0;
    this.visible = true;
    this.mood = "normal";      // normal | error | dim
    this.bounds = null;        // for click hit-test
    this.dirty = true;
  }

  setText(text) {
    if (text === this.text) return;
    this.text = text;
    this.dirty = true;
    // jump scroll to show the newest content
    this._needsSnap = true;
  }

  rewrap(ctx) {
    ctx.save();
    ctx.font = BUBBLE_FONT;
    this.lines = wrapText(ctx, this.text, BUBBLE.width - BUBBLE.padX * 2);
    this.textW = Math.max(...this.lines.map(l => ctx.measureText(l).width));
    ctx.restore();
    if (this._needsSnap) {
      this.scrollIdx = Math.max(0, this.lines.length - BUBBLE.maxLines);
      this._needsSnap = false;
    }
    this.dirty = false;
  }

  update(now) {
    const extra = this.lines.length - BUBBLE.maxLines;
    if (extra <= 0) return;
    if (this.scrollAnim > 0) {
      this.scrollAnim = Math.min(1, this.scrollAnim + 16 / BUBBLE.scrollAnimMs);
      return;
    }
    if (now - this.lastScroll > BUBBLE.scrollMs) {
      this.lastScroll = now;
      this.scrollAnim = 0.0001;
      this.scrollIdx = (this.scrollIdx + 1) % (extra + 1);
    }
  }

  draw(ctx, cx, headX, headY, now) {
    if (!this.visible || !this.text) { this.bounds = null; return; }
    if (this.dirty) this.rewrap(ctx);
    const maxTextW = Math.max(40, Math.min(BUBBLE.width - BUBBLE.padX * 2, Math.ceil(this.textW)));
    const bodyW = maxTextW + BUBBLE.padX * 2;
    cx = Math.max(headX - bodyW / 2 + 28, Math.min(headX + bodyW / 2 - 28, cx));
    const bodyH = Math.min(this.lines.length, BUBBLE.maxLines) * BUBBLE.lineH + BUBBLE.padY * 2 - 2;
    const top = Math.max(4, headY - 40 - bodyH);   // sits just above the head
    const fillCol = this.mood === "error" ? "#ffe0d9"
      : this.mood === "dim" ? "#f3eef5" : "#ffffff";

    const mood = this.mood;
    SPRITES.stamp(ctx, `bubble ${mood} ${headX}`, cx - bodyW / 2 - 30, top - 30, bodyW + 60, bodyH + 80, c => {
      c.save();
      c.globalAlpha = mood === "dim" ? 0.9 : 1;
      c.shadowColor = "rgba(58,32,60,.30)";
      c.shadowBlur = 12;
      c.shadowOffsetY = 4;
      c.fillStyle = fillCol;
      c.fill(bubblePath(cx, top, bodyW, bodyH, headX));
      c.restore();
    });
    ctx.save();

    // clip text to the cloud interior (never overflows)
    const inner = new Path2D();
    inner.rect(cx - bodyW / 2, top + BUBBLE.padY - 3, bodyW, bodyH - BUBBLE.padY * 2 + 6);
    ctx.clip(inner);
    ctx.font = BUBBLE_FONT;
    ctx.fillStyle = this.mood === "error" ? "#96301f" : "#3a2c3c";
    ctx.textBaseline = "top";

    const n = BUBBLE.maxLines;
    const total = this.lines.length;
    const extra = total - n;
    let firstLine = Math.min(this.scrollIdx, Math.max(0, extra));
    let yOff = 0;
    if (this.scrollAnim > 0) {
      const t = 1 - Math.pow(1 - this.scrollAnim, 3);
      yOff = -BUBBLE.lineH * t;
      if (this.scrollAnim >= 1) { this.scrollAnim = 0; }
      firstLine = Math.max(0, firstLine - 1);
    }
    const textX = cx - maxTextW / 2;
    for (let i = 0; i < n + 1; i++) {
      const li = firstLine + i;
      if (li >= total) break;
      let s = this.lines[li];
      const y = top + BUBBLE.padY + 1 + i * BUBBLE.lineH + yOff;
      if (y > top + bodyH - BUBBLE.padY) break;
      // last visible line with more below gets an ellipsis
      if (i === n - 1 && li < total - 1 && this.scrollAnim === 0) {
        while (s && ctx.measureText(s + "…").width > maxTextW) s = s.slice(0, -1);
        s += "…";
      }
      ctx.fillText(s, textX, y);
    }
    ctx.restore();

    this.bounds = { x: cx - bodyW / 2, y: top, w: bodyW, h: bodyH + 14 };
  }

  hitTest(px, py) {
    const b = this.bounds;
    return !!b && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
  }
}

/* ------------------------------------------------ boss shout bubble */
const BOSS_PHRASES = [
  "Не хочешь? Агентов полно!",
  "Быстрее! Не умеешь, отдай ИИ",
  "Больше качества и скорости!",
  "Закончишь, станешь начальником!",
];

class BossBubble {
  constructor() {
    this.text = null;
    this.until = 0;
    this.since = 0;
    this.pool = [];
  }

  shout(now, ms = 3600) {
    if (!this.pool.length) this.pool = [...BOSS_PHRASES];
    const i = Math.floor(Math.random() * this.pool.length);
    this.text = this.pool.splice(i, 1)[0];
    this.since = now;
    this.until = now + ms;
  }

  draw(ctx, headX, headY, now) {
    if (!this.text || now > this.until) return;
    const age = now - this.since;
    const pop = age < 180 ? 0.6 + 0.4 * (age / 180) : 1;
    ctx.save();
    ctx.font = BOSS_FONT;
    const tw = ctx.measureText(this.text).width;
    const w = Math.min(tw + 34, 460), h = 46;
    // Align the shout-tail tip with the boss's head instead of placing the
    // bubble in a detached fixed corner.
    const bx = Math.max(8, Math.min(LAYOUT.W - w - 8, headX - w * 0.24));
    const by = Math.max(8, headY - h - 22);
    ctx.translate(bx + w / 2, by + h / 2);
    ctx.scale(pop, pop);
    ctx.translate(-(bx + w / 2), -(by + h / 2));

    const body = bubblePath(bx + w / 2, by, w, h, headX);
    ctx.save();
    ctx.shadowColor = "rgba(58,32,60,.30)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = "#ffe9b3";
    ctx.fill(body);
    ctx.restore();

    ctx.save();
    ctx.clip(body);
    ctx.fillStyle = "#3a2c3c";
    ctx.textBaseline = "middle";
    let text = this.text, maxW = w - 26;
    while (text.length > 2 && ctx.measureText(text).width > maxW) text = text.slice(0, -1);
    if (text !== this.text) text = text.slice(0, -1) + "…";
    ctx.fillText(text, bx + w / 2 - ctx.measureText(text).width / 2, by + h / 2 + 1);
    ctx.restore();
    ctx.restore();
  }
}
