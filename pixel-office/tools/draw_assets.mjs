#!/usr/bin/env node
/**
 * Draws every picture of the office as SVG into public/assets.
 *   node tools/draw_assets.mjs
 * Style: soft volume. Light comes from the top left; no outlines, no filters
 * (filters are slow to rasterize), shadows are radial gradients.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "assets");
const C = {
  ink: "#3a2c3c", skin: "#f3c7a2", hair: "#6b4530", bossHair: "#574438", wood: "#a7694a", desk: "#c28260",
  chair: "#5a4a78", suit: "#4a5fae", tie: "#e8604f", shirt: "#f6f3fa", pants: "#5b5f80", shoe: "#4a3440",
  leaf: "#62a874", pot: "#e08a68", gold: "#f0bd4a", sky: "#9fd4f2", blue: "#5a86dc", rug: "#a5586c",
  paper: "#fffdf6", metal: "#a9adc0", white: "#f4f1f6", teal: "#4f9f98",
};
const mix = (a, b, t) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t)
  + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");
const light = (c, t = 0.2) => mix(c, "#ffffff", t), dark = (c, t = 0.2) => mix(c, "#2a1a3a", t);

const defs = new Map();                      // id -> gradient; a file gets only those it uses
const fill = c => {
  const id = "g" + c.slice(1);
  defs.set(id, `<linearGradient id="${id}" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="${light(c, 0.24)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${dark(c, 0.2)}"/></linearGradient>`);
  return `url(#${id})`;
};
const rect = (x, y, w, h, r, c, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill(c)}" ${extra}/>`;
const flat = (x, y, w, h, r, c, o = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}" opacity="${o}"/>`;
const shape = (d, c) => `<path d="${d}" fill="${fill(c)}"/>`;
const plain = (d, c, o = 1) => `<path d="${d}" fill="${c}" opacity="${o}"/>`;
const oval = (x, y, a, b, c) => `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${fill(c)}"/>`;
const dot = (x, y, a, b, c, o = 1) => `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${c}" opacity="${o}"/>`;
const line = (d, c, w, o = 1) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="${o}"/>`;
const turn = (x, y, a, s) => `<g transform="translate(${x} ${y}) rotate(${a})">${s}</g>`;
const shadow = (x, y, a, b) => {
  defs.set("sh", `<radialGradient id="sh"><stop offset="0" stop-color="#2a1a3a" stop-opacity=".42"/><stop offset=".6" stop-color="#2a1a3a" stop-opacity=".2"/><stop offset="1" stop-color="#2a1a3a" stop-opacity="0"/></radialGradient>`);
  return `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="url(#sh)"/>`;
};
const label = (x, y, size, t) => `<text x="${x}" y="${y}" text-anchor="middle" font-family="Segoe UI,Helvetica Neue,Arial,sans-serif" font-size="${size}" font-weight="800" fill="${C.ink}">${t}</text>`;

function save(name, w, h, body) {
  fs.writeFileSync(path.join(OUT, name + ".svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${[...defs].filter(([id]) => body.includes(`url(#${id})`)).map(d => d[1]).join("")}</defs>${body}</svg>\n`);
}

/* ---------------------------------------------------------------- workers */
const W = 104, H = 168;
const ground = shadow(52, 161, 42, 7);
const shoes = (l = 0, r = 0) => rect(31, 152 - l, 20, 12, 6, C.shoe) + rect(53, 152 - r, 20, 12, 6, C.shoe);
const legs = (l = 0, r = 0) => shoes(l, r) + rect(33, 114, 18, 43 - l, 7, C.pants) + rect(53, 114, 18, 43 - r, 7, C.pants);
const neck = rect(43, 66, 18, 18, 7, mix(C.skin, "#a05030", 0.2));
const torso = shape("M27 124q-4-41 13-45h24q17 4 13 45q-25 6-50 0z", C.shirt);
const arm = (d, hx, hy) => line(d, dark(C.shirt, 0.1), 14) + line(d, C.shirt, 11.5) + oval(hx, hy, 6.5, 6.5, C.skin);
const armsDown = arm("M29 90Q22 104 23 117", 23, 123) + arm("M75 90Q82 104 81 117", 81, 123);
const tie = plain("M40 79l12 12 12-12-4-3H44z", "#ffffff") + shape("M52 85l-5 5 3 22 2 5 2-5 3-22z", C.blue);
const eyes = dot(40, 47, 3.2, 4.2, C.ink) + dot(64, 47, 3.2, 4.2, C.ink) + dot(41, 45.6, 1.1, 1.3, "#fff") + dot(65, 45.6, 1.1, 1.3, "#fff");
const closed = line("M35 47q5 4 10 0M59 47q5 4 10 0", C.ink, 2.6);
const smile = line("M46 59q6 4.500 12 0", "#a8543f", 2.6);
const cheeks = dot(32, 55, 5.5, 3.4, "#e8705a", 0.28) + dot(72, 55, 5.5, 3.4, "#e8705a", 0.28);
const shine = line("M34 14q8-7 20-6", "#ffffff", 4, 0.2);
const headFront = (look = eyes) => oval(20, 47, 5.5, 7.5, C.skin) + oval(84, 47, 5.5, 7.5, C.skin)
  + shape("M21 36q0-28 31-28t31 28v10q-3 27-31 27t-31-27z", C.skin) + look + smile + cheeks
  + shape("M16 43q-7-41 36-41t36 41q-6-4-7-16q-16 5-29-4q-13 9-28 6q-1 10-8 14z", C.hair) + shine;
const headBack = oval(20, 45, 5.5, 7.5, C.skin) + oval(84, 45, 5.5, 7.5, C.skin)
  + shape("M17 44q-6-42 35-42t35 42q-1 21-13 27q-22 7-44 0q-12-6-13-27z", C.hair)
  + line("M40 12q-9 13-8 30M62 10q10 14 8 32", light(C.hair, 0.25), 3, 0.55) + shine;
const headSide = shape("M25 34q3-26 29-26q27 0 27 32t-28 33q-19 0-24-14l-5-6q-1-3 2-6z", C.skin)
  + dot(35, 45, 3, 4.200, C.ink) + dot(34, 43.6, 1, 1.2, "#fff") + line("M33 60q4 2 8 0", "#a8543f", 2.4) + dot(43, 55, 5, 3.2, "#e8705a", 0.28)
  + shape("M21 34q0-32 33-32q35 0 33 40q-1 25-14 30q-11 0-13-12q-1-12-6-17q-2-7 0-13q-15 8-33 4z", C.hair)
  + oval(56, 49, 5, 7, C.skin) + shine;
const torsoSide = shape("M34 124q-4-41 11-45h16q15 4 12 45q-20 6-39 0z", C.shirt);
const legSide = (x, y, c) => line(`M54 121L${x + 4} ${y - 8}`, dark(c, 0.12), 17) + line(`M54 121L${x + 4} ${y - 8}`, c, 14.5) + rect(x - 13, y - 9, 25, 12, 6, C.shoe);
const sheet = (x, y, a) => turn(x, y, a, flat(-13, -17, 28, 38, 3, "#2a1a3a", 0.12) + flat(-14, -19, 28, 38, 3, C.paper)
  + line("M-8-11h16M-8-4h16M-8 3h16M-8 10h9", "#9aa6bd", 2.4));

save("worker_stand_front", W, H, ground + legs() + neck + torso + tie + armsDown + headFront());
save("worker_stand_back", W, H, ground + legs() + neck + torso + armsDown + headBack);
save("worker_walk_front", W, H, ground + legs(0, 9) + neck + torso + tie + armsDown + headFront());
save("worker_walk_back", W, H, ground + legs(0, 9) + neck + torso + armsDown + headBack);
save("worker_upper_back", W, 128, neck + shape("M25 128q-3-45 15-49h24q18 4 15 49z", C.shirt)
  + arm("M27 92Q17 104 20 116", 23, 121) + arm("M77 92Q87 104 84 116", 81, 121) + headBack);
save("worker_walk_side_a", W, H, ground + legSide(72, 160, dark(C.pants, 0.18)) + legSide(34, 163, C.pants) + neck + torsoSide
  + headSide + arm("M56 90Q64 102 68 112", 70, 117));
save("worker_walk_side_b", W, H, ground + legSide(60, 157, dark(C.pants, 0.18)) + legSide(48, 163, C.pants) + neck + torsoSide
  + headSide + arm("M55 90Q50 103 42 112", 39, 116));
save("worker_documents", W, H, ground + legs() + neck + torso + tie + headFront()
  + sheet(52, 106, 0) + arm("M28 90Q20 104 32 112", 37, 113) + arm("M76 90Q84 104 72 112", 67, 113));
save("worker_coffee", W, H, ground + legs() + neck + torso + tie + headFront() + arm("M29 90Q22 104 23 117", 23, 123)
  + line("M90 98q9 0 8 7t-8 6", C.white, 3.5) + rect(72, 94, 19, 21, 5, C.white) + dot(81.500, 96.5, 7.5, 2.4, "#6b4530")
  + line("M78 88q-3-4 0-8M85 88q-3-4 0-8", "#ffffff", 2.4, 0.7) + arm("M75 90Q84 100 78 108", 74, 108));
save("worker_briefcase", W, H, ground + legs() + neck + torso + tie + armsDown + headFront()
  + line("M74 130v-6h14v6", dark(C.wood, 0.3), 4) + rect(62, 129, 38, 27, 6, C.wood) + flat(62, 139, 38, 3, 0, "#2a1a3a", 0.25) + rect(77, 136, 8, 9, 2, C.gold));
// cross-legged on a cushion, eyes closed
save("worker_sit", W, H, shadow(52, 161, 46, 7) + `<g transform="translate(0 32)">${neck + torso + tie}</g>`
  + shape("M10 156q0-16 26-19h32q26 3 26 19q-8 8-42 8t-42-8z", C.pants) + rect(26, 151, 22, 11, 5.5, C.shoe) + rect(56, 151, 22, 11, 5.5, C.shoe)
  + arm("M29 122Q17 132 24 143", 28, 146) + arm("M75 122Q87 132 80 143", 76, 146) + `<g transform="translate(0 32)">${headFront(closed)}</g>`);

/* ------------------------------------------------------------------- boss */
save("boss", 120, 168, shape("M0 168q2-60 38-64h44q36 4 38 64z", C.suit) + plain("M43 103l17 40 17-40z", "#ffffff")
  + shape("M60 112l-8 8 5 32h6l5-32z", C.tie) + line("M43 104l13 46M77 104l-13 46", dark(C.suit, 0.35), 3)
  + rect(48, 82, 24, 28, 9, mix(C.skin, "#a05030", 0.2)) + oval(16, 60, 8, 11, C.skin) + oval(104, 60, 8, 11, C.skin)
  + shape("M19 46q0-38 41-38t41 38v18q-4 36-41 36t-41-36z", C.skin)
  + shape("M12 56q-7-56 48-56t48 56q-7-5-9-20q-20 5-41-6q-16 10-35 8q-2 13-11 18z", C.bossHair) + line("M34 13q12-8 28-7", "#ffffff", 5, 0.18)
  + dot(43, 60, 3.8, 4.8, C.ink) + dot(77, 60, 3.800, 4.8, C.ink) + dot(44.2, 58.4, 1.3, 1.5, "#fff") + dot(78.2, 58.4, 1.3, 1.5, "#fff")
  + line("M34 49q8-5 16-1M69 48q8-4 16 1", C.bossHair, 4.4) + dot(33, 73, 7.500, 4.400, "#e8705a", 0.28) + dot(87, 73, 7.500, 4.400, "#e8705a", 0.28)
  + shape("M60 74q-10-8-23 6q12 4 23 0q11 4 23 0q-13-14-23-6z", C.bossHair) + line("M51 88q9 5 18 0", "#a8543f", 3));
save("boss_chair", 160, 184, rect(12, 80, 30, 96, 15, dark(C.chair, 0.15)) + rect(118, 80, 30, 96, 15, dark(C.chair, 0.15))
  + rect(22, 0, 116, 184, 46, C.chair) + rect(38, 16, 84, 150, 34, light(C.chair, 0.12))
  + [[62, 50], [98, 50], [80, 76], [62, 102], [98, 102]].map(([x, y]) => dot(x, y, 3.5, 3.5, dark(C.chair, 0.35), 0.7)).join(""));
const panel = (x, y, w, h, c) => rect(x, y, w, h, 12, dark(c, 0.14)) + rect(x + 6, y + 6, w - 12, h - 12, 9, light(c, 0.1));
save("boss_desk", 600, 256, shadow(300, 246, 296, 12)
  + line("M90 30v20", C.gold, 8) + rect(66, 46, 48, 8, 4, C.gold) + rect(44, 4, 92, 28, 13, C.leaf)
  + turn(214, 42, -4, flat(-40, -8, 84, 20, 3, C.paper) + line("M-30 0h60M-30 6h40", "#9aa6bd", 2.5))
  + line("M438 24q17 0 14 14t-14 9", C.white, 6) + rect(396, 16, 42, 40, 9, C.white)
  + line("M494 22V2M506 22V-4M518 22V6", C.tie, 6) + rect(480, 16, 50, 40, 9, C.blue)
  + rect(22, 62, 556, 186, 18, C.desk) + rect(0, 50, 600, 36, 15, C.wood) + line("M18 56h560", "#ffffff", 3, 0.25)
  + panel(52, 108, 150, 116, C.desk) + panel(398, 108, 150, 116, C.desk)
  + rect(230, 98, 140, 50, 12, C.gold) + label(300, 133, 32, "БОСС"));

/* -------------------------------------------------------------- furniture */
save("desk", 448, 280, shadow(224, 270, 222, 11)
  + rect(204, 104, 40, 30, 5, C.metal) + rect(178, 126, 92, 12, 6, C.metal) + rect(138, 0, 172, 116, 14, "#50527a")
  + `<rect x="148" y="10" width="152" height="94" rx="7" fill="${C.sky}"/>` + plain("M148 10h152v20L148 76z", "#ffffff", 0.18)
  + line("M164 32h70M164 50h104M164 68h52", "#ffffff", 7, 0.9) + rect(122, 132, 122, 12, 5, C.white) + rect(282, 130, 22, 14, 7, C.white)
  + rect(14, 150, 420, 122, 14, C.desk) + rect(0, 138, 448, 28, 12, C.wood) + line("M16 143h412", "#ffffff", 2.6, 0.25)
  + [30, 328].map(x => [176, 218].map(y => rect(x, y, 90, 36, 8, light(C.desk, 0.1)) + rect(x + 32, y + 14, 26, 8, 4, C.gold)).join("")).join("")
  + panel(138, 176, 172, 78, C.desk));
save("chair_office", 104, 144, shadow(52, 136, 48, 7) + line("M52 96v24M52 120L18 132M52 120L86 132M52 120V134", dark(C.metal, 0.35), 8)
  + dot(17, 134, 6, 6, C.ink) + dot(87, 134, 6, 6, C.ink) + dot(52, 137, 6, 6, C.ink)
  + rect(10, 74, 84, 26, 13, dark(C.chair, 0.12)) + rect(16, 2, 72, 90, 24, C.chair) + rect(27, 13, 50, 62, 17, light(C.chair, 0.12)));
save("window", 256, 216, rect(0, 0, 256, 206, 14, C.wood) + `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#86c5ef"/><stop offset="1" stop-color="#d8effa"/></linearGradient>`
  + `<rect x="16" y="16" width="224" height="172" rx="7" fill="url(#sky)"/>` + dot(66, 52, 26, 11, "#fff", 0.95) + dot(86, 45, 20, 11, "#fff", 0.95) + dot(182, 72, 24, 9, "#fff", 0.85)
  + shape("M16 188v-44q50-46 104-10q52-40 120 6v41q0 7-7 7z", "#8cc48c") + shape("M16 188v-22q70-34 128 0q50-24 96-4v19q0 7-7 7z", C.leaf)
  + rect(122, 14, 12, 176, 3, C.wood) + rect(14, 98, 228, 10, 3, C.wood) + plain("M30 16h40L16 96V50z", "#ffffff", 0.2) + rect(-6, 196, 268, 18, 8, light(C.wood, 0.1)));
const books = ["#5a86dc", "#e8604f", "#f0bd4a", "#62a874", "#8a6fc0", "#e08a68", "#4f9f98"];
save("bookshelf", 208, 400, shadow(104, 392, 104, 8) + rect(4, 0, 200, 392, 14, C.wood) + [18, 102, 186, 270].map((y, r) => {
  let s = flat(18, y, 172, 72, 7, dark(C.wood, 0.42)), x = 24;
  for (let i = 0; x < (r === 1 ? 128 : r === 2 ? 118 : 176); i++) {
    const w = 11 + ((i * 7 + r * 5) % 8), h = 44 + ((i * 11 + r * 13) % 20);
    s += rect(x, y + 70 - h, w, h, 3, books[(i * 3 + r * 2) % 7]) + flat(x + 2, y + 78 - h, w - 4, 3, 1, "#ffffff", 0.45);
    x += w + 1.5;
  }
  if (r === 1) s += rect(144, y + 44, 32, 26, 6, C.pot) + [-26, 0, 26].map(a => turn(160, y + 46, a, oval(0, -15, 6, 16, C.leaf))).join("");
  if (r === 2) s += rect(140, y + 60, 34, 10, 3, C.wood) + rect(153, y + 42, 8, 20, 2, C.gold) + shape(`M140 ${y + 10}h34q2 34-17 36q-19-2-17-36z`, C.gold);
  return s;
}).join("") + rect(18, 352, 172, 28, 7, light(C.wood, 0.12)) + rect(88, 362, 32, 8, 4, C.gold));
const frame = (w, h) => rect(0, 0, w, h, 9, C.wood) + `<rect x="8" y="8" width="${w - 16}" height="${h - 16}" rx="4" fill="${C.paper}"/>`;
save("certificate", 88, 112, frame(88, 112) + line("M24 24h40", C.gold, 6) + line("M20 40h48M20 50h48M20 60h34", "#b4b0c4", 3.4)
  + shape("M54 82l-4 18 9-5 9 5-4-18z", C.tie) + oval(59, 80, 10, 10, C.gold) + line("M18 86h20", "#b4b0c4", 3));
save("chart", 136, 104, frame(136, 104) + line("M22 20v62h94", "#b4b0c4", 3)
  + [[30, 34, C.blue], [47, 22, C.leaf], [64, 48, C.blue], [81, 28, C.tie], [98, 40, C.leaf]].map(([x, h, c]) => rect(x, 80 - h, 12, h, 3, c)).join(""));
save("rug", 600, 176, shadow(300, 92, 300, 84) + oval(300, 86, 292, 80, C.rug) + `<ellipse cx="300" cy="85" rx="268" ry="68" fill="none" stroke="${C.gold}" stroke-width="4" opacity=".75"/>`
  + `<ellipse cx="300" cy="85" rx="252" ry="60" fill="none" stroke="#ffffff" stroke-width="2" opacity=".25"/>`);
save("prop_plant1", 90, 114, shadow(45, 108, 34, 6) + [[22, 40, 20], [66, 40, 21], [45, 24, 22], [34, 52, 20], [58, 54, 20], [45, 42, 20]].map(([x, y, r], i) => oval(x, y, r, r * 0.95, i % 2 ? light(C.leaf, 0.08) : C.leaf)).join("")
  + shape("M27 78h36l-5 32H32z", C.pot) + rect(23, 70, 44, 12, 5, light(C.pot, 0.08)));
save("prop_plant2", 78, 138, shadow(39, 132, 28, 6) + [[-34, 58], [32, 60], [-16, 76], [17, 78], [0, 88]].map(([a, l]) => turn(39, 104, a, shape(`M0 0q-13-${l * 0.5} 0-${l}q13 ${l * 0.5} 0 ${l}z`, C.leaf) + line(`M0-4V-${l - 12}`, light(C.leaf, 0.3), 1.6, 0.6))).join("")
  + shape("M20 108h38l-5 26H25z", C.blue) + rect(16, 100, 46, 12, 5, light(C.blue, 0.1)));
save("prop_ac", 138, 54, rect(0, 0, 138, 50, 13, C.white) + flat(12, 34, 114, 7, 3.5, "#c9c5d8") + line("M16 10h60", "#ffffff", 3, 0.8) + dot(118, 16, 4, 4, C.leaf) + line("M14 26h110", "#d8d4e4", 2));
save("prop_clock", 48, 48, oval(24, 24, 23, 23, C.wood) + dot(24, 24, 18, 18, C.paper) + line("M24 24V12M24 24l8 5", C.ink, 3) + dot(24, 24, 2.4, 2.4, C.tie));
save("prop_copier", 138, 120, shadow(66, 114, 68, 6) + rect(6, 26, 114, 86, 11, C.white) + rect(0, 6, 126, 28, 10, "#6a6c90") + rect(18, 48, 72, 22, 6, "#5b5f80")
  + flat(28, 36, 52, 26, 3, C.paper) + line("M36 44h36M36 52h26", "#9aa6bd", 2.6) + rect(96, 46, 18, 20, 4, "#5b5f80") + dot(102, 53, 2.4, 2.4, C.leaf) + dot(109, 53, 2.4, 2.4, C.gold)
  + rect(16, 80, 94, 24, 6, "#dcd8e6") + rect(48, 89, 30, 6, 3, C.metal) + rect(118, 54, 18, 26, 5, C.metal));
save("prop_water", 60, 102, shadow(30, 97, 28, 5) + rect(14, 2, 32, 40, 10, "#a8dcf0") + line("M21 12v20", "#ffffff", 4, 0.6) + rect(6, 36, 48, 60, 9, C.white) + rect(13, 46, 34, 17, 5, "#6a6c90") + dot(23, 54, 3, 3, C.blue) + dot(37, 54, 3, 3, C.tie) + rect(16, 72, 28, 16, 4, "#dcd8e6"));
save("trash", 72, 88, shadow(36, 82, 32, 5) + turn(26, 16, -15, flat(-13, -10, 26, 22, 6, C.paper)) + turn(46, 14, 20, flat(-12, -10, 24, 22, 6, "#ece8f0"))
  + shape("M8 22h56l-7 60H15z", C.metal) + line("M22 34l3 40M36 34v40M50 34l-3 40", dark(C.metal, 0.3), 3, 0.5) + rect(4, 17, 64, 11, 5, light(C.metal, 0.15)));
save("prop_chaise", 174, 78, shadow(87, 73, 86, 5) + rect(28, 56, 10, 18, 4, C.wood) + rect(138, 56, 10, 18, 4, C.wood) + turn(26, 34, -14, rect(-16, -32, 34, 60, 13, C.teal))
  + rect(18, 36, 142, 26, 13, C.teal) + rect(144, 22, 26, 40, 11, dark(C.teal, 0.12)) + line("M34 42h100", "#ffffff", 3.500, 0.25));
save("cushion", 120, 44, shadow(60, 34, 60, 9) + oval(60, 22, 56, 19, C.teal) + dot(52, 16, 32, 8, "#ffffff", 0.16));
console.log("drawn:", fs.readdirSync(OUT).filter(f => f.endsWith(".svg")).length);
