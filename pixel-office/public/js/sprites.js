/* sprite loader + shared layout constants */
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
    cushion:       ["cushion.svg", 66],
  };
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

  return { load, setScale, get, draw };
})();

/* office layout (logical 1280x720) */
const LAYOUT = {
  W: 1280, H: 720,
  wallBottom: 150,
  boss: { x: 640, deskBottom: 352, chairBottom: 305, bossBottom: 256,
          headX: 640, headY: 180, frontY: 396 },
  // two columns in the aisle, then two more beside them for a long queue
  queueSlots: [
    { x: 640, y: 396 }, { x: 596, y: 472 }, { x: 684, y: 472 },
    { x: 596, y: 550 }, { x: 684, y: 550 }, { x: 596, y: 628 }, { x: 684, y: 628 },
    { x: 596, y: 706 }, { x: 684, y: 706 },
    { x: 530, y: 452 }, { x: 742, y: 452 }, { x: 530, y: 620 }, { x: 742, y: 620 },
    { x: 530, y: 700 }, { x: 742, y: 700 },
  ],
  // the picture on the wall behind the boss opens the task board
  board: { x: 452, bottom: 120, w: 100, h: 76 },
  door: { x: 640, y: 706 },
  aisleX: 640,
  chaise: { x: 1160, y: 712 },
  // rest corner: chaise, floor cushions, then coffee spots by the water cooler
  restSpots: [
    { x: 1160, y: 700, kind: "chaise" },
    { x: 1052, y: 706, kind: "cushion" },
    { x: 986,  y: 710, kind: "cushion" },
    { x: 100,  y: 340, kind: "coffee" },
    { x: 152,  y: 346, kind: "coffee" },
    { x: 916,  y: 712, kind: "cushion" },
    { x: 86,   y: 392, kind: "coffee" },
    { x: 130,  y: 370, kind: "coffee" },
  ],
  cushions: [ {x: 1052, y: 710}, {x: 986, y: 714}, {x: 916, y: 716} ],
  trashBins: [ {x: 838, y: 372}, {x: 520, y: 495}, {x: 760, y: 495} ],
  desks: [
    { x: 140,  y: 490 }, { x: 375,  y: 490 }, { x: 845,  y: 490 }, { x: 1080, y: 490 },
    { x: 140,  y: 645 }, { x: 375,  y: 645 }, { x: 845,  y: 645 }, { x: 1080, y: 645 },
  ],
};
