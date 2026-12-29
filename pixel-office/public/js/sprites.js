/* sprite loader; where things stand is in floor.js */
"use strict";

const SPRITES = (() => {
  // name -> [file, display width (px, logical)] — height follows aspect ratio
  const MANIFEST = {
    stand_front:   ["worker_stand_front.svg", 54],
    stand_back:    ["worker_stand_back.svg", 54],
    walk_front:    ["worker_walk_front.svg", 56],
    walk_side_a:   ["worker_walk_side_a.svg", 56],
    walk_side_b:   ["worker_walk_side_b.svg", 56],
    walk_back:     ["worker_walk_back.svg", 55],
    documents:     ["worker_documents.svg", 56],
    coffee:        ["worker_coffee.svg", 60],
    briefcase:     ["worker_briefcase.svg", 56],
    sit_naked:     ["worker_sit.svg", 58],
    upper_back:    ["worker_upper_back.svg", 58],
    chair:         ["chair_office.svg", 36],
    boss:          ["boss.svg", 68],
    boss_chair:    ["boss_chair.svg", 96],
    boss_desk:     ["boss_desk.svg", 340],
    desk:          ["desk.svg", 165],
    folder:        ["folder.svg", 46],
    window:        ["window.svg", 170],
    bookshelf:     ["bookshelf.svg", 116],
    certificate:   ["certificate.svg", 66],
    chart:         ["chart.svg", 100],
    rug:           ["rug.svg", 480],
    plant1:        ["prop_plant1.svg", 58],
    plant2:        ["prop_plant2.svg", 56],
    ac:            ["prop_ac.svg", 122],
    copier:        ["prop_copier.svg", 104],
    chaise:        ["prop_chaise.svg", 150],
    trash:         ["trash.svg", 34],
    clock:         ["prop_clock.svg", 40],
    water:         ["prop_water.svg", 46],
    pouf:          ["pouf.svg", 74],
    billiard:      ["billiard.svg", 310],
    tv:            ["tv.svg", 220],
    kitchen:       ["kitchen.svg", 380],
    fridge:        ["fridge.svg", 84],
    table:         ["table.svg", 156],
  };
  // Role-specific desk variants keep the base 165px footprint.
  for(const kind of Workstations.kinds)MANIFEST["desk_"+kind]=["desk-"+kind+".svg",165];
  // the same poses for women: woman_<pose>
  for (const [name, [file, width]] of Object.entries(MANIFEST)) {
    if (file.startsWith("worker_")) MANIFEST["woman_" + name] = [file.replace("worker_", "woman_"), width];
  }
  const images = {};
  let loaded = 0, total = Object.keys(MANIFEST).length;

  function load(onProgress) {
    const jobs = Object.entries(MANIFEST).map(([name, [file, dw]]) =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          images[name] = { img, w: dw, h: Math.round(img.height * dw / img.width) };
          loaded++; onProgress && onProgress(loaded, total);
          resolve();
        };
        img.onerror = () => { console.warn("missing sprite", file); loaded++; resolve(); };
        img.src = "/assets/" + file + "?v=3";
      }));
    return Promise.all(jobs);
  }

  /** the pictures are vector: redraw them for the real size on the screen */
  function setScale(scale) {
    for (const s of Object.values(images)) {
      const c = document.createElement("canvas");
      c.width = Math.ceil(s.w * scale);
      c.height = Math.ceil(s.h * scale);
      c.getContext("2d").drawImage(s.img, 0, 0, c.width, c.height);
      s.bitmap = c;
    }
  }

  function get(name) { return images[name]; }

  /** draw anchored at bottom-center (feet/base) */
  function draw(ctx, name, x, yBottom, opts = {}) {
    const s = images[name];
    if (!s) return;
    ctx.save();
    if (opts.flip) {
      ctx.translate(x, yBottom);
      ctx.scale(-1, 1);
      x = 0; yBottom = 0;
    }
    if (opts.rotate) {
      ctx.translate(x, yBottom - s.h / 2);
      ctx.rotate(opts.rotate);
      ctx.translate(-x, -(yBottom - s.h / 2));
    }
    if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
    const dy = opts.dy || 0, dx = opts.dx || 0;
    ctx.drawImage(s.bitmap || s.img, x - s.w / 2 + dx, yBottom - s.h + dy, s.w, s.h);
    ctx.restore();
  }

  /* Signs and speech bubbles have a blurred shadow and measured text, which is slow
     to draw, yet they look the same for a long time. The second time in a row they
     are kept as a picture made at the very same screen pixels, so nothing changes. */
  const stamps = new Map();
  let view = "";

  /** paint(ctx) must stay inside the box x, y, w, h; key names everything it depends on */
  function stamp(ctx, key, x, y, w, h, paint) {
    const m = ctx.getTransform(), now = [m.a, m.b, m.c, m.d, m.e, m.f].join(" ");
    if (now !== view || stamps.size > 300) { view = now; stamps.clear(); }
    const id = [key, x, y, w, h].join("|");
    let s = stamps.get(id);
    if (!s) {
      if (s === undefined) stamps.set(id, null);
      else {
        const left = Math.floor(m.a * x + m.e), top = Math.floor(m.d * y + m.f), c = document.createElement("canvas");
        c.width = Math.ceil(m.a * (x + w) + m.e) - left;
        c.height = Math.ceil(m.d * (y + h) + m.f) - top;
        const to = c.getContext("2d");
        to.setTransform(m.a, 0, 0, m.d, m.e - left, m.f - top);
        paint(to);
        stamps.set(id, s = { c, left, top });
      }
    }
    if (!s) { paint(ctx); return; }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(s.c, s.left, s.top);
    ctx.restore();
  }

  return { load, setScale, get, draw, stamp };
})();
