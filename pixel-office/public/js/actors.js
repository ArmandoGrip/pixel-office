/* dynamic actors: workers (subagents) and the boss (orchestrator).
   Worker animation is a small state machine driven by server events:
     spawning -> working -> (completed) delivering: waits in the queue at the
     boss until the user reads the result -> resting ; anyone idle -> leaving
     resting/working <- recalled ; working -> failed -> failed_idle
*/
"use strict";

const WALK_SPEED = 210;         // px/s
const FRAME_MS = 170;           // walk frame flip
const ZZZ_MS = 950;

const deliveryQueue = [];       // worker ids waiting at the boss
let deliveredPile = 0;          // paper stack on the boss desk
const restSpotOwners = new Map(); // spotIndex -> workerId

function claimRestSpot(id, kind = "") {
  for (let i = 0; i < LAYOUT.restSpots.length; i++) {
    if (!restSpotOwners.has(i) && (!kind || LAYOUT.restSpots[i].kind === kind)) {
      restSpotOwners.set(i, id);
      return { idx: i, ...LAYOUT.restSpots[i] };
    }
  }
  if (kind) return claimRestSpot(id);       // that place is taken: any other will do
  // all taken: squeeze beside the last spot with a small offset
  const s = LAYOUT.restSpots[LAYOUT.restSpots.length - 1];
  return { idx: -1, ...s, x: s.x - 26 };
}
function releaseRestSpot(id) {
  for (const [i, owner] of restSpotOwners) if (owner === id) restSpotOwners.delete(i);
}

/** small light sign with a status dot, used on desks */
function plate(ctx, x, y, label, color) {
  SPRITES.stamp(ctx, `plate ${color} ${label}`, x - 20, y - 20, 340, 64, c => paintPlate(c, x, y, label, color));
}
function paintPlate(ctx, x, y, label, color) {
  ctx.save();
  ctx.font = "16px 'Segoe UI','Helvetica Neue',sans-serif";
  const w = ctx.measureText(label).width + 28;
  ctx.fillStyle = "#fff6dc";
  ctx.shadowColor = "rgba(58,32,60,.35)";
  ctx.shadowBlur = 5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, 23, 8);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "#3a2c3c";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + 20, y + 12.5);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + 11, y + 11.5, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

class Worker {
  constructor(id, name, deskIdx, no, staff = false) {
    this.id = id;
    this.look = "";                           // sprite prefix
    this.staff = staff;                      // permanent: has an own desk, never leaves
    this.no = no || null;                    // task number, worn on the back
    this.name = name;
    this.deskIdx = deskIdx;                  // -1 => no desk (overflow)
    this.desk = deskIdx >= 0 ? (staff ? LAYOUT.staffDesks : LAYOUT.desks)[deskIdx] : null;
    this.state = "spawning";
    this.x = LAYOUT.door.x;
    this.y = LAYOUT.door.y;
    this.waypoints = [];
    this.facing = 1;                         // 1 right, -1 left (side sprites)
    this.bubble = new CloudBubble();
    this.bobT = Math.random() * 10;
    this.frame = 0;
    this.lastFrame = 0;
    this.zzz = [];                           // resting particles
    this.lastZzz = 0;
    this.throwAnim = null;                   // {t0, from, to}
    this.alpha = 1;
    if (this.desk) {
      this.waypoints = this.pathTo(this.desk.x - 12, this.desk.y + 4);
    } else {
      // overflow: stand by the door with a briefcase
      this.waypoints = [{ x: LAYOUT.door.x - 100 + (id.charCodeAt(3) % 5) * 50, y: LAYOUT.door.y - 6 }];
    }
  }

  /* ---------- movement ---------------------------------------------- */
  pathTo(x, y) { return route(this, { x, y }); }

  moveStep(now, dt) {
    if (!this.waypoints.length) return false;
    const tgt = this.waypoints[0];
    const dx = tgt.x - this.x, dy = tgt.y - this.y;
    const dist = Math.hypot(dx, dy);
    const step = WALK_SPEED * dt / 1000;
    if (dist <= step) {
      this.x = tgt.x; this.y = tgt.y;
      this.waypoints.shift();
      return this.waypoints.length > 0;
    }
    this.x += dx / dist * step;
    this.y += dy / dist * step;
    if (Math.abs(dx) > Math.abs(dy)) this.facing = dx > 0 ? 1 : -1;
    if (now - this.lastFrame > FRAME_MS) { this.frame ^= 1; this.lastFrame = now; }
    return true;
  }

  /* ---------- server-driven state changes --------------------------- */
  setText(text) { this.bubble.setText(text); }
  queueSlot() {
    const i = deliveryQueue.indexOf(this.id);
    return LAYOUT.queueSlots[Math.min(i, LAYOUT.queueSlots.length - 1)];
  }

  onCompleted(reportTo=null,workers=new Map()) {
    if (["delivering", "colleague_delivery", "resting", "rest_walk", "leaving"].includes(this.state)) return;
    this.bubble.mood="normal";
    if(reportTo&&reportTo.kind!=="owner"){
      this.leaveQueue();releaseRestSpot(this.id);this.restSpot=null;
      const host=workers.get(reportTo.id);
      // The issuing agent already receives the Agent tool result. This walk
      // is a visual internal handoff, not another owner decision or model call.
      if(host&&host.id!==this.id&&host.desk&&(host.no===this.no||reportTo.kind==="lead")){
        this.reportTarget=reportTo;this.reportArrived=null;this.state="colleague_delivery";
        this.waypoints=this.pathTo(host.desk.x-72,host.desk.y+40);
      }else this.finishInternalDelivery();
      return;
    }
    this.state = "delivering";
    this.bubble.mood = "normal";
    if (!deliveryQueue.includes(this.id)) deliveryQueue.push(this.id);
    const slot = this.queueSlot();
    this.waypoints = this.pathTo(slot.x, slot.y);
  }

  leaveQueue() {
    const i = deliveryQueue.indexOf(this.id);
    if (i >= 0) deliveryQueue.splice(i, 1);
  }

  finishInternalDelivery(){
    this.reportTarget=null;this.reportArrived=null;
    this.leaveQueue();
    if(this.staff){this.goHome();return;}
    releaseRestSpot(this.id);this.state="rest_walk";
    this.restSpot=claimRestSpot(this.id);this.waypoints=this.pathTo(this.restSpot.x,this.restSpot.y);
  }

  /** the user opened the result: hand the paper over and go to rest */
  onRead(now) {
    if (this.staff && this.state.startsWith("failed")) { this.goHome(); return; }
    if (this.state !== "delivering") return;
    this.leaveQueue();
    deliveredPile = Math.min(deliveredPile + 1, 6);
    Boss.nod(now);
    if (this.staff) { this.goHome(); return; }
    this.state = "rest_walk";
    this.restSpot = claimRestSpot(this.id);
    const s = this.restSpot;
    this.waypoints = this.pathTo(s.x, s.y);
  }

  /** a break of a permanent employee */
  goRest(kind, host) {
    this.leaveQueue();
    releaseRestSpot(this.id);
    this.throwAnim = null;
    this.state = "rest_walk";
    // a visitor stands at the side of the colleague's desk
    this.restSpot = kind === "visit" ? { kind, x: host.desk.x - 72, y: host.desk.y + 40, host } : claimRestSpot(this.id, kind);
    this.waypoints = this.pathTo(this.restSpot.x, this.restSpot.y);
  }

  /** a permanent employee returns to the own desk and waits for work */
  goHome() {
    releaseRestSpot(this.id);
    this.restSpot = null;
    this.throwAnim = null;
    this.bubble.mood = "normal";
    this.state = "returning";
    this.waypoints = this.seated() ? [] : this.pathTo(this.desk.x - 12, this.desk.y + 4);
  }

  /** already at the desk */
  seated() {
    return !!this.desk && Math.abs(this.x - this.desk.x + 12) < 3 && Math.abs(this.y - this.desk.y - 4) < 3;
  }

  /** a new task has begun and this one is finished: go home */
  onLeave() {
    if (this.staff || this.state === "leaving") return;
    this.leaveQueue();
    releaseRestSpot(this.id);
    this.throwAnim = null;
    this.state = "leaving";
    this.waypoints = this.pathTo(LAYOUT.door.x, LAYOUT.door.y);
  }

  onRecalled() {
    if (this.state === "working") return;
    this.state = "recalled";
    this.reportTarget=null;this.reportArrived=null;
    // called back before handing over: free the queue for the others
    this.leaveQueue();
    this.throwAnim = null;
    this.bubble.mood = "normal";
    releaseRestSpot(this.id);
    this.restSpot = null;
    if (this.desk) this.waypoints = this.seated() ? [] : this.pathTo(this.desk.x - 12, this.desk.y + 4);
  }

  onFailed(now) {
    if (this.state === "failed" || this.state === "failed_idle") return;
    this.leaveQueue();
    this.throwAnim = null;
    releaseRestSpot(this.id);
    this.restSpot = null;
    this.state = "failed";
    // walk to the nearest trash bin, then throw the papers away
    let bin = LAYOUT.trashBins[0];
    if (this.desk) {
      for (const b of LAYOUT.trashBins) {
        if (Math.hypot(b.x - this.desk.x, b.y - this.desk.y) <
            Math.hypot(bin.x - this.desk.x, bin.y - this.desk.y)) bin = b;
      }
    }
    this.bin = bin;
    this.waypoints = this.pathTo(bin.x + 24, bin.y + 20);
    this.bubble.mood = "error";
  }

  /* ---------- per-frame update -------------------------------------- */
  update(now, dt, workers) {
    this.bubble.update(now);
    switch (this.state) {
      case "spawning": {
        this.alpha = Math.min(1, (this.alpha ?? 0) + dt / 500);
        if (!this.moveStep(now, dt)) this.state = "working";
        break;
      }
      case "working":
        this.bobT += dt;
        break;
      case "delivering": {
        if (this.moveStep(now, dt)) break;
        // stand there until the user reads the result; move up when others go
        const slot = this.queueSlot();
        if (Math.abs(this.x - slot.x) > 2 || Math.abs(this.y - slot.y) > 2) {
          this.waypoints = [{ x: slot.x, y: slot.y }];
        }
        break;
      }
      case "colleague_delivery": {
        const target=workers.get(this.reportTarget?.id);
        if(!target||this.reportTarget.kind!=="lead"&&target.no!==this.no){this.finishInternalDelivery();break;}
        if(this.moveStep(now,dt))break;
        if(this.reportArrived===null)this.reportArrived=now;
        if(now-this.reportArrived>=800)this.finishInternalDelivery();
        break;
      }
      case "rest_walk":
        if (!this.moveStep(now, dt)) {
          this.state = "resting";
          this.bubble.mood = "dim";
          if (!this.bubble.text) this.bubble.setText("Готово, отдыхаю…");
        }
        break;
      case "resting":
        if (now - this.lastZzz > ZZZ_MS && ["chaise", "pouf"].includes(this.restSpot?.kind)) {
          this.lastZzz = now;
          this.zzz.push({ x: this.x + 26, y: this.y - 58, t: 0 });
          if (this.zzz.length > 3) this.zzz.shift();
        }
        for (const z of this.zzz) z.t += dt;
        break;
      case "recalled":
        if (!this.moveStep(now, dt)) this.state = "working";
        break;
      case "failed": {
        if (this.moveStep(now, dt)) break;
        if (!this.throwAnim) {
          this.throwAnim = { t0: now, from: { x: this.x + 8, y: this.y - 44 }, to: this.bin };
        }
        if (now - this.throwAnim.t0 > 650) {
          this.throwAnim = null;
          this.state = "failed_back";
          if (this.desk) this.waypoints = this.pathTo(this.desk.x - 12, this.desk.y + 4);
          else this.state = "failed_idle";
        }
        break;
      }
      case "failed_back":
        if (!this.moveStep(now, dt)) this.state = "failed_idle";
        break;
      case "failed_idle":
      case "idle":
        break;
      case "note_delivery":
        if (!this.moveStep(now,dt)) SecretaryWindow.arrived(this,now);
        break;
      case "returning":
        if (!this.moveStep(now, dt)) this.state = "idle";
        break;
      case "leaving":
        if (!this.moveStep(now, dt)) this.gone = true;
        break;
    }
  }

  /* ---------- drawing ------------------------------------------------ */
  isWalking() {
    return this.waypoints.length > 0 &&
      ["spawning", "delivering", "rest_walk", "recalled", "failed", "failed_back", "leaving", "returning", "note_delivery", "colleague_delivery"].includes(this.state);
  }

  // no bubble in the queue or on the way anywhere: it would cover the boss.
  // Those who rest have been read already.
  bubbleHidden() {
    return ["delivering", "colleague_delivery", "resting", "idle"].includes(this.state) || this.isWalking();
  }

  /** how often the picture changes by itself: 0 never, 1 slow swaying, 2 a real movement */
  motion() {
    if (this.isWalking() || this.throwAnim || this.state === "failed") return 2;
    if (!this.bubbleHidden() && this.bubble.text && this.bubble.scrollAnim > 0) return 2;
    if (this.state === "working") return this.desk ? 1 : 0;
    if (this.state === "resting") return ["chaise", "pouf", "game", "visit"].includes(this.restSpot?.kind) ? 1 : 0;
    return ["delivering","colleague_delivery"].includes(this.state) ? 1 : 0;
  }

  /** task number on the shirt; y is the middle of the back */
  drawNo(ctx, x, y) {
    if (!this.no) return;
    ctx.save();
    ctx.globalAlpha = this.alpha;
    ctx.fillStyle = "#4a56b8";
    ctx.font = `bold ${this.no > 99 ? 12 : 17}px 'Segoe UI','Helvetica Neue',sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(this.no, x, y + 1);
    ctx.restore();
  }

  drawSprite(ctx, now) {
    const walking = this.isWalking();

    if (walking) {
      const dx = this.waypoints[0].x - this.x;
      const dy = this.waypoints[0].y - this.y;
      let name;
      if (Math.abs(dx) >= Math.abs(dy)) {
        name = this.frame ? "walk_side_a" : "walk_side_b";
        SPRITES.draw(ctx, this.look + name, this.x, this.y, { flip: this.facing === 1, alpha: this.alpha });
      } else {
        name = dy < 0 ? "walk_back" : "walk_front";
        // subtle 2-frame hop so vertical walks don't look static
        const y = this.y + (this.frame ? -2 : 0);
        SPRITES.draw(ctx, this.look + name, this.x, y, { alpha: this.alpha });
        if (dy < 0) this.drawNo(ctx, this.x - 1, y - 37);
      }
      if(this.state==="note_delivery"||this.state==="colleague_delivery"){
        ctx.save();ctx.translate(this.x+20,this.y-31);ctx.rotate(.1);ctx.fillStyle="#fff6dc";ctx.strokeStyle="#b4987c";ctx.lineWidth=1;
        ctx.fillRect(-8,-12,16,24);ctx.strokeRect(-8,-12,16,24);ctx.fillStyle="#b4987c";ctx.fillRect(-5,-6,10,2);ctx.fillRect(-5,0,10,2);ctx.restore();
      }
      return;
    }

    switch (this.state) {
      case "colleague_delivery":
      case "delivering": {
        // facing the recipient with the result in his hand
        SPRITES.draw(ctx, this.look + "stand_back", this.x, this.y);
        this.drawNo(ctx, this.x - 1, this.y - 37);
        ctx.save();
        ctx.translate(this.x + 22, this.y - 32 + Math.sin(now / 500 + this.bobT) * 1.5);
        ctx.rotate(0.12);
        ctx.shadowColor = "rgba(58,32,60,.35)";
        ctx.shadowBlur = 5;
        ctx.fillStyle = "#fffdf6";
        ctx.beginPath();
        ctx.roundRect(-9, -13, 18, 24, 2);
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.fillStyle = "#8b98a8";
        for (let i = 0; i < 4; i++) ctx.fillRect(-5, -8 + i * 5, i === 3 ? 6 : 10, 2);
        ctx.restore();
        break;
      }
      case "failed": {
        SPRITES.draw(ctx, this.look + "documents", this.x, this.y);
        break;
      }
      case "resting": {
        // chaise tilt / sitting on a pouf / playing at the TV / billiards / coffee
        const kind = this.restSpot ? this.restSpot.kind : "coffee";
        if (kind === "chaise") {
          SPRITES.draw(ctx, this.look + "sit_naked", this.x, this.y - 24, { rotate: -0.16 });
        } else if (kind === "pouf") {
          SPRITES.draw(ctx, this.look + "sit_naked", this.x, this.y - 22);
        } else if (kind === "game") {
          SPRITES.draw(ctx, this.look + "upper_back", this.x, this.y - 24 + Math.sin(now / 180 + this.bobT) * 1.2);
        } else if (kind === "visit") {
          SPRITES.draw(ctx, this.look + "walk_side_b", this.x, this.y, { flip: true });
        } else if (kind === "billiard") {
          SPRITES.draw(ctx, this.look + "stand_back", this.x, this.y);
          ctx.save();                         // the cue
          ctx.lineCap = "round";
          for (const [color, width, k] of [["#e8c48e", 4, 1], ["#6b4030", 5, 0.4]]) {
            ctx.strokeStyle = color; ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(this.x + 25, this.y - 4); ctx.lineTo(this.x + 25 + 9 * k, this.y - 4 - 96 * k);
            ctx.stroke();
          }
          ctx.restore();
        } else {
          SPRITES.draw(ctx, this.look + "coffee", this.x, this.y);
        }
        break;
      }
      case "failed_idle": {
        // face-down on the desk: slumped low, only the back of the head shows
        if (this.desk) {
          SPRITES.draw(ctx, this.look + "upper_back", this.desk.x - 8, this.desk.y - 18);
          this.drawNo(ctx, this.desk.x - 9, this.desk.y - 36);
        } else SPRITES.draw(ctx, this.look + "stand_front", this.x, this.y);
        break;
      }
      case "idle":
      case "returning":
      case "recalled":
      case "working": {
        if (this.desk) {
          const bob = this.state === "working" ? Math.sin(this.bobT / 140) * 1.6 : 0;
          SPRITES.draw(ctx, this.look + "upper_back", this.desk.x - 8, this.desk.y + 2 + bob);
          if (this.state !== "idle") this.drawNo(ctx, this.desk.x - 9, this.desk.y - 16 + bob);
        } else {
          SPRITES.draw(ctx, this.look + "briefcase", this.x, this.y);
        }
        break;
      }
      default:
        SPRITES.draw(ctx, this.look + "stand_front", this.x, this.y, { alpha: this.alpha });
    }
  }

  visualPose() {
    if (this.isWalking()) return { x: this.x, y: this.y, sprite: "walk_front" };
    if (["working", "idle", "returning", "recalled"].includes(this.state) && this.desk) {
      return { x: this.desk.x - 8, y: this.desk.y + 2, sprite: "upper_back" };
    }
    if (this.state === "failed_idle" && this.desk) {
      return { x: this.desk.x - 8, y: this.desk.y - 18, sprite: "upper_back" };
    }
    if (this.state === "resting") {
      const kind = this.restSpot ? this.restSpot.kind : "coffee";
      if (kind === "chaise" || kind === "pouf") return { x: this.x, y: this.y - 22, sprite: "sit_naked" };
      if (kind === "game") return { x: this.x, y: this.y - 24, sprite: "upper_back" };
      return { x: this.x, y: this.y, sprite: "coffee" };
    }
    if (this.state === "working" && !this.desk) {
      return { x: this.x, y: this.y, sprite: "briefcase" };
    }
    if (["delivering","colleague_delivery","failed"].includes(this.state)) {
      return { x: this.x, y: this.y, sprite: "documents" };
    }
    return { x: this.x, y: this.y, sprite: "stand_front" };
  }

  headPos() {
    const pose = this.visualPose();
    const sprite = SPRITES.get(pose.sprite);
    return { x: pose.x, y: pose.y - (sprite?.h || 90) + 14 };
  }

  hitBounds() {
    const pose = this.visualPose();
    const sprite = SPRITES.get(pose.sprite);
    const pad = pose.pad || 10;
    const w = Math.max(sprite?.w || 56, 56) + pad * 2;
    const h = (sprite?.h || 90) + pad * 2;
    return { x: pose.x - w / 2, y: pose.y - h + pad, w, h };
  }

  hitTest(px, py) {
    const b = this.hitBounds();
    return px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
  }

  /** name over the head of a worker waiting in the queue */
  drawTag(ctx, x, y) {
    SPRITES.stamp(ctx, "tag " + this.name, x - 80, y - 30, 160, 60, c => this.paintTag(c, x, y));
  }
  paintTag(ctx, x, y) {
    ctx.save();
    ctx.font = "bold 15px 'Segoe UI','Helvetica Neue',sans-serif";
    let label = this.name;
    while (label.length > 2 && ctx.measureText(label).width > 82) label = label.slice(0, -1);
    if (label !== this.name) label = label.slice(0, -1).trimEnd() + "…";
    const w = ctx.measureText(label).width + 10;
    ctx.fillStyle = "#fff6dc";
    ctx.shadowColor = "rgba(58,32,60,.35)";
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 11, w, 22, 8);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#3a2c3c";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 0.5);
    ctx.restore();
  }

  /** a silent chat: the visitor and the colleague take turns */
  drawChat(ctx, now) {
    const host = this.restSpot.host;
    if (host.state !== "idle") return;
    const beat = now / 2200 + this.bobT, mine = Math.floor(beat) % 2 === 0, head = (mine ? this : host).headPos();
    const x = head.x + (mine ? -14 : 14), y = head.y - 34;
    ctx.save();
    ctx.globalAlpha = Math.min(1, 6 * Math.min(beat % 1, 1 - beat % 1));
    ctx.fillStyle = "#fffdf6";
    ctx.shadowColor = "rgba(58,32,60,.35)";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.roundRect(x - 24, y - 14, 48, 28, 13);
    ctx.moveTo(x - 5, y + 13); ctx.lineTo(x + (mine ? 8 : -8), y + 22); ctx.lineTo(x + 6, y + 13);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#6b5f86";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(x - 12 + i * 12, y + Math.sin(now / 160 - i) * 2, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawBubble(ctx, now) {
    if (this.state === "resting" && this.restSpot?.kind === "visit") this.drawChat(ctx, now);
    this.bubble.visible = !this.bubbleHidden();
    const h = this.headPos();
    if (["delivering","colleague_delivery"].includes(this.state) && !this.waypoints.length) this.drawTag(ctx, h.x, this.y - 88);
    const cx = Math.max(BUBBLE.width / 2 + 6,
      Math.min(LAYOUT.W - BUBBLE.width / 2 - 6, h.x));
    this.bubble.draw(ctx, cx, h.x, h.y, now);
    if (this.state === "resting") {
      ctx.save();
      ctx.font = "bold 18px 'Segoe UI','Helvetica Neue',sans-serif";
      for (const z of this.zzz) {
        const t = z.t / 1400;
        if (t > 1) continue;
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = "#5a4a78";
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3;
        const zx = z.x + t * 16, zy = z.y - t * 30;
        ctx.strokeText("Z", zx, zy);
        ctx.fillText("Z", zx, zy);
      }
      ctx.restore();
    }
    if (this.throwAnim) {
      const t = Math.min(1, (now - this.throwAnim.t0) / 650);
      const { from, to } = this.throwAnim;
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - 14 - from.y) * t - 46 * Math.sin(Math.PI * t);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 5);
      ctx.fillStyle = "#fffdf6";
      ctx.strokeStyle = "#b4b0c4";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-6, -4, 12, 9, 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
}

/* ------------------------------------------------------------------ boss */
const Boss = {
  nodUntil: 0,
  nodCount: 0,
  bubble: new BossBubble(),
  nextShout: 0,

  /** the boss himself and his desk */
  hitTest(x, y) {
    const b = LAYOUT.boss;
    return (Math.abs(x - b.x) <= 50 && y >= 150 && y <= b.bossBottom)
      || (Math.abs(x - b.x) <= 170 && y >= b.deskBottom - 145 && y <= b.deskBottom);
  },

  /** permanent bubble while the office waits for a task */
  invite(on) {
    const text = "Нажмите, чтобы дать задачу";
    if (on) { this.bubble.text = text; this.bubble.until = Infinity; }
    else if (this.bubble.text === text) this.bubble.until = 0;
  },

  nod(now) {
    this.nodUntil = now + 620;
  },

  /** see Worker.motion */
  motion(now) {
    const { text, until, since } = this.bubble;
    if (now < this.nodUntil || (text && now <= until && now - since < 200)) return 2;
    return text && now <= until && until !== Infinity ? 1 : 0;
  },

  update(now, anyWorking) {
    if (anyWorking) {
      if (!this.nextShout) this.nextShout = now + 12000 + Math.random() * 8000;
      if (now >= this.nextShout && now > this.bubble.until) {
        this.bubble.shout(now);
        this.nextShout = now + 20000 + Math.random() * 20000;   // 20-40s
      }
    } else {
      this.nextShout = 0;
    }
  },

  draw(ctx, now) {
    const nodding = now < this.nodUntil;
    const dy = nodding ? Math.round(Math.sin((this.nodUntil - now) / 90) * 2 + 2) : 0;
    SPRITES.draw(ctx, "boss_chair", LAYOUT.boss.x, LAYOUT.boss.chairBottom, { dy });
    SPRITES.draw(ctx, "boss", LAYOUT.boss.x, LAYOUT.boss.bossBottom, { dy });
    SPRITES.draw(ctx, "boss_desk", LAYOUT.boss.x, LAYOUT.boss.deskBottom);
    // delivered paper pile on the desk
    ctx.save();
    for (let i = 0; i < deliveredPile; i++) {
      ctx.fillStyle = "#fffdf6";
      ctx.strokeStyle = "#b4b0c4";
      ctx.lineWidth = 1;
      const at=LAYOUT.bossDeskProps.delivered;
      const px=at.x+(i%2)*2,py=at.y-4-i*2;
      ctx.fillRect(px,py,at.w,4);
      ctx.strokeRect(px,py,at.w,4);
    }
    ctx.restore();
  },

  drawBubble(ctx, now) {
    this.bubble.draw(ctx, LAYOUT.boss.headX, LAYOUT.boss.headY, now);
  },
};

/* ------------------------------------------------------- office director */
class Office {
  constructor() {
    this.workers = new Map();   // id -> Worker
    this.freeDesks = [...Array(LAYOUT.desks.length).keys()];
    this.usedDesks = new Map(); // id -> deskIdx
  }

  /** a permanent employee, sitting at the desk number i */
  seat(p, i) {
    const w = new Worker(p.id, p.name, i, p.no, true);
    w.role = p.role || "";
    if (p.look === "woman") w.look = "woman_";
    w.x = w.desk.x - 12; w.y = w.desk.y + 4;
    w.waypoints = [];
    w.state = "idle";
    this.workers.set(p.id, w);
    return w;
  }

  spawn(id, name, no) {
    if (this.workers.has(id)) return this.workers.get(id);
    const deskIdx = this.freeDesks.length ? this.freeDesks.shift() : -1;
    const w = new Worker(id, name, deskIdx, no);
    if (deskIdx >= 0) this.usedDesks.set(id, deskIdx);
    this.workers.set(id, w);
    return w;
  }

  get(id) { return this.workers.get(id); }

  /** the desk of an office nobody has yet */
  freeOffice(p) {
    return LAYOUT.staffDesks.some(d => Math.abs(p.x - d.x) <= 90 && p.y > d.y - 110 && p.y < d.y + 20
      && ![...this.workers.values()].some(w => w.desk === d));
  }

  remove(id) {
    if (!this.workers.delete(id)) return;
    if (this.usedDesks.has(id)) {
      this.freeDesks.push(this.usedDesks.get(id));
      this.freeDesks.sort((a, b) => a - b);
      this.usedDesks.delete(id);
    }
    const q = deliveryQueue.indexOf(id);
    if (q >= 0) deliveryQueue.splice(q, 1);
    releaseRestSpot(id);
  }

  reset() {
    this.workers.clear();
    this.freeDesks = [...Array(LAYOUT.desks.length).keys()];
    this.usedDesks.clear();
    deliveryQueue.length = 0;
    restSpotOwners.clear();
    deliveredPile = 0;
  }

  anyWorking() {
    return [...this.workers.values()].some(w =>
      ["working", "spawning", "recalled"].includes(w.state));
  }

  update(now, dt) {
    SecretaryWindow.tick(this);
    for (const w of [...this.workers.values()]) {
      w.update(now, dt, this.workers);
      if (w.gone) this.remove(w.id);
    }
    Boss.update(now, this.anyWorking());
  }

  /** see Worker.motion */
  motion(now) {
    let most = Boss.motion(now);
    for (const w of this.workers.values()) most = Math.max(most, w.motion());
    return most;
  }

  draw(ctx, now, { overArchive = null, reports = false, overReports = false, overJournal = false, overSecretary = false, overManagement = null } = {}) {
    // z-order: boss (back) -> entities sorted by feet y -> bubbles on top
    Boss.draw(ctx, now);
    JournalWindow.draw(ctx,overJournal);
    SecretaryWindow.drawDesk(ctx,overSecretary);
    if(JournalWindow.enabled())plate(ctx,LAYOUT.boss.x-48,LAYOUT.boss.deskBottom-22,JournalWindow.metricsLabel("boss"),JournalWindow.tone("boss"));

    const ents = [];
    for (const [name, x, y] of LAYOUT.furniture) ents.push({ y, draw: () => SPRITES.draw(ctx, name, x, y) });
    for (const w of LAYOUT.walls) ents.push({ y: w.x == null ? w.y : w.y1, draw: () => Scene.wall(ctx, w) });
    for (const b of LAYOUT.trashBins) {
      ents.push({ y: b.y, draw: () => SPRITES.draw(ctx, "trash", b.x, b.y) });
    }
    // desks always stand there, name plates only on the taken ones
    const owners = new Map();
    for (const w of this.workers.values()) if (w.desk) owners.set(w.desk, w);
    for (const d of [...LAYOUT.desks, ...LAYOUT.staffDesks]) {
      ents.push({
        y: d.y,
        draw: () => {
          Workstations.draw(ctx,owners.get(d),d.x,d.y);
          if (reports && d === LAYOUT.staffDesks[LAYOUT.secretary]) Scene.reportsFolder(ctx, overReports);
          if (owners.has(d)) this.drawNameplate(ctx, owners.get(d));
        },
      });
      if (!owners.has(d)) ents.push({ y: d.y + 16, draw: () => SPRITES.draw(ctx, "chair", d.x - 8, d.y + 18) });
    }
    // workers: seated ones sit on a chair in front of their desk
    for (const w of this.workers.values()) {
      const seated = w.desk && ["working", "failed_idle", "idle"].includes(w.state) && !w.waypoints.length;
      if (seated) {
        ents.push({
          y: w.desk.y + 16,
          draw: () => SPRITES.draw(ctx, "chair", w.desk.x - 8, w.desk.y + 18),
        });
        ents.push({ y: w.desk.y + 18, draw: () => w.drawSprite(ctx, now) });
      } else {
        ents.push({ y: w.y, draw: () => w.drawSprite(ctx, now) });
      }
    }
    ents.sort((a, b) => a.y - b.y);
    for (const e of ents) e.draw();
    if(reports)Workstations.drawManagement(ctx,this.workers.values(),overManagement);

    for (const a of LAYOUT.archives) Scene.archivePlate(ctx, a, a === overArchive);
    for (const room of LAYOUT.rooms) if(room.name)Scene.sign(ctx, room.sign, room.signY ?? room.y - 34, room.name);
    Scene.sign(ctx,1775,408,"Технический кабинет",320);
    LAYOUT.staffDesks.forEach((d, i) => {
      const w = owners.get(d);
      if (d.sign) Scene.sign(ctx, d.x, d.y - d.sign, w ? w.role : d.free, 200);
      else if (i !== LAYOUT.secretary) {
        const label=w?(d.roleSlot==="sysadmin"&&STAFF_ROLE_SLOTS.sysadmin.test(w.role)?"Сисадмин":d.roleSlot==="architect"&&STAFF_ROLE_SLOTS.architect.test(w.role)?"Тех. архитектор":w.role):d.free||"Свободный кабинет";
        Scene.sign(ctx,d.x,452,label,200);
      }
      else Scene.sign(ctx, d.x, d.y - 122, w ? w.role : "Секретарь");
    });

    // bubbles above everything
    for (const w of this.workers.values()) {
      if(JournalWindow.enabled()&&!w.gone){
        const seated=w.desk&&["working","failed_idle","idle"].includes(w.state)&&!w.waypoints.length;
        const cx=seated?w.desk.x-8:w.x,y=seated?w.desk.y+24:w.y+6;
        ctx.save();ctx.globalAlpha=w.alpha??1;ctx.font="600 10px 'Segoe UI',sans-serif";const label=JournalWindow.metricsLabel(w.id),width=ctx.measureText(label).width+8;
        ctx.fillStyle="rgba(255,246,220,.92)";ctx.beginPath();ctx.roundRect(cx-width/2,y,width,13,4);ctx.fill();
        ctx.fillStyle=JournalWindow.tone(w.id);ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(label,cx,y+6.5);ctx.restore();
      }
      w.drawBubble(ctx, now);
    }
    Boss.drawBubble(ctx, now);
  }

  drawNameplate(ctx, w) {
    const max = w.staff ? 12 : 11;
    const name = w.name.length > max ? w.name.slice(0, max - 1).trimEnd() + "…" : w.name;
    const colors = {
      working: "#5fce5f", spawning: "#e8c94a", delivering: "#e8c94a", colleague_delivery:"#e8c94a",
      resting: "#6a9fd8", failed: "#e05a4a", failed_idle: "#e05a4a", failed_back: "#e05a4a", recalled: "#5fce5f",
    };
    plate(ctx, w.desk.x + 22, w.desk.y - 11, w.no && w.state !== "idle" ? `№${w.no} ${name}` : name, colors[w.state] || "#a9adc0");
  }
}
