/* static background: floor, wall, wall decor, rug, edge props.
   Everything floor-standing is bottom-anchored ON the floor; wall decor sits
   fully inside the wall band — nothing gets clipped by the wall/floor seam. */
"use strict";

class Scene {
  constructor() {
    this.layer = document.createElement("canvas");
    this.scale = 1;
    this.built = false;
    this.extended = false;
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
    Scene.planks(ctx,0,wallBottom,W,H-wallBottom,"#e6bd97","#c08d6d");
    // rooms with their own floor
    for (const r of LAYOUT.rooms) {
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      ctx.fillStyle = gradient(r.x, r.y, r.x + r.w * 0.4, r.y + r.h, r.from, r.to);
      ctx.fillRect(r.x, r.y, r.w, r.h);
      if (r.floor === "tiles") {
        ctx.fillStyle = "rgba(120,160,150,.28)";
        for (let y = r.y, j = 0; y < r.y + r.h; y += 40, j++) for (let x = r.x + (j % 2) * 40; x < r.x + r.w; x += 80) ctx.fillRect(x, y, 40, 40);
      } else {
        ctx.strokeStyle = "rgba(255,255,255,.35)";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(r.x + 18, r.y + 18, r.w - 36, r.h - 36, 18); ctx.stroke();
      }
      ctx.restore();
    }
    for (const r of LAYOUT.offices) {
      ctx.fillStyle = gradient(r.x, wallBottom, r.x + 100, 500, "#a99cc9", "#8576ad");
      ctx.fillRect(r.x, wallBottom, r.w, 350);
    }
    // light from the windows
    ctx.fillStyle = gradient(0, wallBottom, 0, 420, "rgba(255,244,220,.22)", "rgba(255,244,220,0)");
    const windows = LAYOUT.offices.flatMap(r => r.windows || [r.window || r.x + r.w / 2]);
    for (const x of windows) {
      ctx.beginPath();
      ctx.moveTo(x - 70, wallBottom); ctx.lineTo(x + 72, wallBottom); ctx.lineTo(x + 140, 420); ctx.lineTo(x - 50, 420);
      ctx.fill();
    }

    // wall and baseboard
    ctx.fillStyle = gradient(0, 0, 0, wallBottom, "#f7e8dd", "#f1ddcf", "#e6cbbb");
    ctx.fillRect(0, 0, W, wallBottom - 12);
    ctx.fillStyle = gradient(0, wallBottom - 12, 0, wallBottom, "#d3a98f", "#b98770");
    ctx.fillRect(0, wallBottom - 12, W, 12);
    ctx.fillStyle = gradient(0, wallBottom, 0, wallBottom + 14, "rgba(60,30,50,.20)", "rgba(60,30,50,0)");
    ctx.fillRect(0, wallBottom, W, 14);

    // wall decor — all fully inside the wall band
    for (const x of windows) SPRITES.draw(ctx, "window", x, 138);
    SPRITES.draw(ctx, "certificate", LAYOUT.award.x, LAYOUT.award.bottom);
    const b = LAYOUT.board;
    ctx.save();ctx.strokeStyle="#836950";ctx.lineWidth=7;ctx.lineCap="round";
    for(const dx of [-35,35]){ctx.beginPath();ctx.moveTo(b.x+dx,b.bottom-24);ctx.lineTo(b.x+dx*1.12,b.bottom+8);ctx.stroke();}
    ctx.restore();
    SPRITES.draw(ctx, "chart", b.x, b.bottom-10);
    ctx.fillStyle = gradient(0, b.bottom + 10, 0, b.bottom + 25, "#f6d077", "#dfa63a");
    ctx.beginPath();
    ctx.roundRect(b.x - 38, b.bottom + 10, 76, 15, 5);
    ctx.fill();
    ctx.fillStyle = "#3a2c3c";
    ctx.font = "bold 11px 'Segoe UI','Helvetica Neue',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ЗАДАЧИ", b.x, b.bottom + 18);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
    SPRITES.draw(ctx, "clock", LAYOUT.boss.x+110, 92);

    // When the building expands the old entry becomes an interior hallway.
    if (!this.extended) Scene.entrance(ctx,LAYOUT.door.x,H);

    // rug under the boss zone
    SPRITES.draw(ctx, "rug", LAYOUT.boss.x, LAYOUT.boss.deskBottom + 44);

    this.built = true;
  }

  /** Shared wood floor, used by both the original building and the extension. */
  static planks(ctx,x0,y0,w,h,from,to) {
    ctx.save();ctx.beginPath();ctx.rect(x0,y0,w,h);ctx.clip();
    const g=ctx.createLinearGradient(x0,y0,x0+w*.3,y0+h);
    g.addColorStop(0,from);g.addColorStop(.5,"#dba980");g.addColorStop(1,to);
    ctx.fillStyle=g;ctx.fillRect(x0,y0,w,h);
    for(let y=y0,row=0;y<y0+h;y+=48,row++){
      for(let x=x0-((row*137)%260),i=0;x<x0+w;x+=260,i++){
        ctx.fillStyle=(row*3+i*5)%4===0?"rgba(255,240,225,.10)":(row+i*3)%4===1?"rgba(90,45,40,.05)":"transparent";
        ctx.fillRect(x,y,260,48);ctx.fillStyle="rgba(140,85,60,.32)";ctx.fillRect(x,y,1.5,48);
      }
      ctx.fillStyle="rgba(140,85,60,.38)";ctx.fillRect(x0,y,w,1.5);
      ctx.fillStyle="rgba(255,245,235,.16)";ctx.fillRect(x0,y+1.5,w,1.5);
    }
    ctx.restore();
  }

  static entrance(ctx,x,bottom){
    const g=ctx.createLinearGradient(0,bottom-60,0,bottom);
    g.addColorStop(0,"#8d5a68");g.addColorStop(1,"#6f4354");
    ctx.save();ctx.fillStyle=g;ctx.beginPath();ctx.roundRect(x-90,bottom-60,180,60,12);ctx.fill();
    ctx.fillStyle="rgba(255,244,220,.85)";ctx.font="bold 20px 'Segoe UI','Helvetica Neue',sans-serif";
    ctx.textAlign="center";ctx.fillText("ВХОД",x,bottom-24);ctx.restore();
  }

  /** inner wall: a solid lower part, glass above it, a wooden rail on top */
  static wall(ctx, w) {
    const h = LAYOUT.wallHeight, face = (x, y, width) => {
      ctx.fillStyle = "rgba(205,228,240,.50)";
      ctx.fillRect(x, y - h, width, h * 0.5);
      ctx.fillStyle = "#eadccf";
      ctx.fillRect(x, y - h * 0.5, width, h * 0.5);
      ctx.fillStyle = "#b98770";
      ctx.fillRect(x, y - 5, width, 5);
    };
    ctx.fillStyle = "rgba(60,30,50,.16)";
    if (w.x == null) {
      ctx.fillRect(w.x0, w.y, w.x1 - w.x0, 7);
      face(w.x0, w.y, w.x1 - w.x0);
      ctx.fillStyle = "#a8745a";
      ctx.fillRect(w.x0, w.y - h - 5, w.x1 - w.x0, 9);
      ctx.fillStyle = "rgba(255,255,255,.28)";
      ctx.fillRect(w.x0, w.y - h - 5, w.x1 - w.x0, 2);
    } else {
      ctx.fillRect(w.x + 6, w.y0 - h, 7, w.y1 - w.y0 + h);
      face(w.x - 6, w.y1, 12);
      ctx.fillStyle = "#a8745a";
      ctx.fillRect(w.x - 6, w.y0 - h - 5, 12, w.y1 - w.y0 + 9);
      ctx.fillStyle = "rgba(255,255,255,.28)";
      ctx.fillRect(w.x - 6, w.y0 - h - 5, 3, w.y1 - w.y0 + 9);
    }
  }

  /** the name of a room or the role of an employee, centered at x */
  static sign(ctx, x, y, text, max = 264) {
    SPRITES.stamp(ctx, "sign " + text, x - max / 2 - 30, y - 32, max + 60, 64, c => Scene.paintSign(c, x, y, text, max));
  }

  static paintSign(ctx, x, y, text, max) {
    ctx.save();
    ctx.font = "bold 17px 'Segoe UI','Helvetica Neue',sans-serif";
    let t = text;
    while (t.length > 2 && ctx.measureText(t).width > max) t = t.slice(0, -1);
    if (t !== text) t = t.slice(0, -1).trimEnd() + "…";
    const w = ctx.measureText(t).width + 26;
    ctx.fillStyle = "#4b3f68";
    ctx.shadowColor = "rgba(58,32,60,.35)";
    ctx.shadowBlur = 5;
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - 14, w, 28, 8); ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#fff3d6";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(t, x, y + 1);
    ctx.restore();
  }

  hitBoard(x, y) {
    const b = LAYOUT.board;
    return Math.abs(x - b.x) <= b.w / 2 + 4 && y >= b.bottom - b.h - 14 && y <= b.bottom + 25;
  }

  hitAward(x,y) {
    const a=LAYOUT.award;
    return Math.abs(x-a.x)<=a.w/2+3&&y>=a.bottom-a.h-3&&y<=a.bottom+17;
  }

  /** the bookshelf at this point, or undefined */
  hitArchive(x, y) {
    return LAYOUT.archives.find(a => Math.abs(x - a.x) <= a.w / 2 + 2 && y >= a.bottom - a.h - 2 && y <= a.bottom);
  }

  /** over the furniture: the plate on the bookshelf that is the archive */
  static archivePlate(ctx, a, hover) {
    if (hover) {
      ctx.strokeStyle = "#f0bd4a";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(a.x - a.w / 2, a.bottom - a.h, a.w, a.h, 8); ctx.stroke();
    }
    Scene.sign(ctx, a.x, a.bottom - a.h + 2, a.label || "АРХИВ");
  }

  hitReports(x, y) {
    const r = LAYOUT.reports;
    return Math.abs(x - r.x) <= r.w / 2 + 4 && y >= r.bottom - r.h - 4 && y <= r.bottom + 4;
  }

  /** stands on the secretary's desk, drawn together with it */
  static reportsFolder(ctx, hover) {
    const r = LAYOUT.reports;
    SPRITES.draw(ctx, "folder", r.x, r.bottom);
    if (!hover) return;
    ctx.save();
    ctx.strokeStyle = "#f0bd4a";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(r.x - r.w / 2 - 3, r.bottom - r.h - 3, r.w + 6, r.h + 5, 7); ctx.stroke();
    ctx.restore();
  }

  /** unread: results nobody has opened yet */
  draw(ctx, { hover = false, unread = 0, extended = false, roi = false, overAward = false } = {}) {
    if(this.extended!==extended){this.extended=extended;this.built=false;}
    if (!this.built) this.build();
    ctx.drawImage(this.layer, 0, 0, LAYOUT.W, LAYOUT.H);
    const b = LAYOUT.board, top = b.bottom - b.h - 10;
    ctx.save();
    if(roi){
      const a=LAYOUT.award;
      if(overAward){ctx.strokeStyle="#f0bd4a";ctx.lineWidth=3;ctx.beginPath();ctx.roundRect(a.x-a.w/2-2,a.bottom-a.h-2,a.w+4,a.h+4,7);ctx.stroke();}
      ctx.fillStyle=overAward?"#ffe09b":"#f2c56b";ctx.beginPath();ctx.roundRect(a.x-28,a.bottom+2,56,15,4);ctx.fill();
      ctx.fillStyle="#3a2c3c";ctx.font="bold 11px 'Segoe UI',sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("ROI · 7 Д",a.x,a.bottom+10);
    }
    if (hover) {
      ctx.strokeStyle = "#f0bd4a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(b.x - b.w / 2 - 2, top - 2, b.w + 4, b.h + 30, 8);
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
