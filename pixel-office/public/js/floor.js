/* the plan of the office (logical 2760x1220): rooms, walls, furniture, seats
   and the way around them. A y of furniture or of a wall is the line where it
   stands on the floor.
     top:    accounting | analyst | PM | the boss | connected technical office | archive
     middle: development | reception and compact corridor | support & AML | marketing
     bottom: development | entrance | compact lounge and kitchen | marketing */
"use strict";

const LAYOUT = {
  W: 2760, H: 1220,
  wallBottom: 150,
  boss: { x: 1045, deskBottom: 352, chairBottom: 305, bossBottom: 256, headX: 1045, headY: 180 },
  // boss_desk.svg is 600×256, rendered 340×145 from bottom y=352.
  // Its front tabletop edge starts at SVG y=50, logical y≈235.
  bossDeskProps: {
    surfaceY: 236,
    notes: { x: 900, y: 207, w: 60, h: 29 },
    journal: { x: 1132, y: 204, w: 63, h: 32 },
    delivered: { x: 1021, y: 236, w: 20 },
  },
  // the queue goes from the boss through his door to the entrance hall
  queueSlots: [
    { x: 1045, y: 396 },
    {x:985,y:486},{x:1105,y:486},
    ...[576,666,756,846,936,1026,1116].flatMap(y=>[{x:1240,y},{x:1320,y}]),
    ...[846,936,1026,1116].map(y=>({x:1100,y})),
  ],
  // freestanding task board in the development room, between workstations
  board: { x: 335, bottom: 710, w: 100, h: 76 },
  // the existing framed award opens the weekly ROI ranking
  award: { x: 862, bottom: 124, w: 66, h: 84 },
  // the bookshelf next to the boss opens the knowledge archive, the others the closed
  // sections of their departments (server/sections.mjs)
  archives: [
    { section: "", label:"АРХИВ", x: 2380, bottom: 262, w: 116, h: 223 },
    { section: "accounting", label:"ФАЙЛЫ", x: 210, bottom: 262, w: 116, h: 223 },
    { section: "marketing", label:"МАТЕРИАЛЫ", x: 2694, bottom: 1202, w: 116, h: 223 },
  ],
  cabinetSlots:[{x:2530,bottom:262,w:116,h:223},{x:2680,bottom:262,w:116,h:223}],
  // the folder on the secretary's desk opens the reports about spent tokens
  reports: { x: 1165, bottom: 637, w: 46, h: 40 },
  door: { x: 1200, y: 1206 },
  rooms: [
    {name:"Архив проектов",sign:2530,signY:472,x:2300,y:150,w:460,h:350,floor:"carpet",from:"#c2b992",to:"#a29876"},
    {name:"Разработка",sign:500,x:0,y:620,w:1000,h:600,floor:"carpet",from:"#9db4d6",to:"#7a92ba"},
    {name:"Support / AML",sign:1900,x:1400,y:620,w:1000,h:260,floor:"carpet",from:"#b2d1bd",to:"#87aa9e"},
    {name:"Зона отдыха",sign:1650,x:1400,y:880,w:500,h:340,floor:"carpet",from:"#9fcfc4",to:"#74aca2"},
    {name:"Кухня",sign:2150,x:1900,y:880,w:500,h:340,floor:"tiles",from:"#f4ece2",to:"#dfcfc0"},
    {name:"Маркетинг",sign:2512,x:2400,y:620,w:360,h:600,floor:"carpet",from:"#f0c4ae",to:"#d3958a"},
  ],
  // Private rooms are slightly narrower, preserving the original building size.
  offices: [
    {x:0,w:265},{x:275,w:260},{x:545,w:265},
    {x:1305,w:990,windows:[1420,1660,1900,2130]},
  ],
  secretary: 6,
  staffDesks: [
    {x:2130,y:345,roleSlot:"security"},
    {x:405,y:345,roleSlot:"analyst"},
    {x:675,y:345,roleSlot:"pm"},
    {x:1420,y:345,roleSlot:"sysadmin"},
    {x:1660,y:345,roleSlot:"architect"},
    {x:1900,y:345,roleSlot:"devops"},
    { x: 1108, y: 680 },
    { x: 100, y: 345, section: "accounting", free: "Кабинет бухгалтера" },
    // sign: how high above the desk the role is written, for desks in a shared room
    ...[765, 945, 1125].map(y => ({ x: 2512, y, section: "marketing", free: "Свободное место", sign: 122 })),
    {x:290,y:1080,sign:122,free:"QA",roleSlot:"qa"},
    {x:710,y:1080,sign:122,free:"UX/UI дизайнер",roleSlot:"designer"},
    {x:1630,y:775,sign:122,free:"Support",roleSlot:"support"},
    {x:2170,y:775,sign:122,free:"AML",roleSlot:"aml"},
    {x:2530,y:409,sign:105,free:"Архивариус",roleSlot:"archivist"},
  ],
  desks: [765, 910].flatMap(y => [830, 500, 170].map(x => ({ x, y }))),
  wallHeight: 58,
  /* inner walls: h = along x from x0 to x1 standing at y, v = along y */
  walls: [
    ...[[0,80],[190,350],[460,620],[730,935],[1155,1365],[1475,1605],[1715,1845],
      [1955,2100],[2210,2450],[2610,2760]].map(([x0,x1])=>({x0,x1,y:500})),
    {x0:0,x1:1000,y:620},{x0:1400,x1:2400,y:620},{x0:2400,x1:2625,y:620},{x0:2735,x1:2760,y:620},
    {x0:1400,x1:2400,y:880},
    ...[270,540,810,1300,2300].map(x=>({x,y0:190,y1:500})),
    {x:1000,y0:620,y1:835},{x:1000,y0:1035,y1:1220},
    {x:1400,y0:620,y1:700},{x:1400,y0:845,y1:970},{x:1400,y0:1130,y1:1220},
    {x:1900,y0:880,y1:1000},{x:1900,y0:1190,y1:1220},
    {x:2400,y0:620,y1:1220},
  ],
  /* [sprite, x, y, half of the width taken on the floor (0: walk over it), its depth] */
  furniture: [
    ["bookshelf",2380,262,58,60],["bookshelf",210,262,58,60],
    ["bookshelf",2694,1202,58,60],["plant2",2436,1202,26,24],
    ["plant1",850,430,26,24],["plant2",1260,430,26,24],
    ...[34,304,574].map(x=>["plant1",x,230,26,24]),...[1330,1570,1810].map(x=>["plant2",x,236,26,24]),
    ["plant1",2050,230,26,24],
    ["plant1", 956, 722, 26, 24],
    ["copier", 865, 1170, 52, 40], ["water", 943, 1170, 22, 24],
    ["plant2",1446,845,26,24],["plant1",2350,845,26,24],
    ["fridge",1948,1045,42,50],["kitchen",2185,1035,190,60],["table",2150,1150,76,36],
    ["plant1",2358,1185,26,24],
    ["tv",1650,1032,105,40],["pouf",1500,1110,32,22],["pouf",1660,1110,32,22],["chaise",1750,1190,74,34],
  ],
  restSpots: [
    {x:1500,y:1111,kind:"game"},{x:1660,y:1111,kind:"game"},
    {x:1750,y:1191,kind:"chaise"},
    {x:2055,y:1152,kind:"coffee"},{x:2245,y:1152,kind:"coffee"},{x:2150,y:1200,kind:"coffee"},
    {x:2080,y:1080,kind:"coffee"},{x:2180,y:1080,kind:"coffee"},{x:2280,y:1080,kind:"coffee"},
  ],
  trashBins: [
    {x:405,y:740},{x:665,y:740},{x:2728,y:975},
    ...[32, 302, 572, 1332, 1572, 1812, 2052].map(x => ({ x, y: 345 })),
    {x:120,y:1080},{x:540,y:1080},{x:1500,y:775},{x:2040,y:775},{x:2665,y:409},
  ],
};

/** Reserve the reception and named role desks before allocating the other
 * seats. Saved/custom role names also match, preserving the existing roster. */
const STAFF_ROLE_SLOTS = {
  sysadmin:/sys\s*admin|system admin|системн.*админ|сисадмин|network|сетев.*админ/i,
  architect:/архитект|architect|system design/i,
  devops:/dev\s*-?ops|девопс|\bsre\b/i,
  security:/security|кибер|безопасност/i,
  analyst:/аналити|analyst|analytics|research|data scien/i,
  pm:/project manager|менеджер проект|проджект|\bpm\b/i,
  qa: /\bqa\b|тестиров|tester|quality assurance/i,
  designer: /дизайн|designer|\bux\b|\bui\b/i,
  support: /саппорт|support|поддержк|helpdesk/i,
  aml: /\baml\b|амл|финмониторинг|финансовый мониторинг|антиотмыв/i,
  archivist:/архивариус|архивист|делопроизвод|records manager|archivist/i,
};
function staffSeatIndex(p,people){
  const staff=people.filter(a=>a.staff&&!a.projectId&&(a.section||"")===(p.section||""));
  const slots=LAYOUT.staffDesks.map((d,i)=>i).filter(i=>(LAYOUT.staffDesks[i].section||"")===(p.section||""));
  const assigned=new Map();
  const reserve=(i,role,matcher)=>{
    const free=staff.filter(a=>!assigned.has(a.id));
    const a=free.find(a=>a.id==="st-"+role&&matcher.test(a.role||""))||free.find(a=>matcher.test(a.role||""));
    if(a)assigned.set(a.id,i);
  };
  if(!p.section){
    const secretary=staff.find(a=>a.id==="st-secretary")||staff.find(a=>/^секретар/i.test(a.role||""));
    if(secretary)assigned.set(secretary.id,LAYOUT.secretary);
    for(const i of slots){const role=LAYOUT.staffDesks[i].roleSlot;if(role)reserve(i,role,STAFF_ROLE_SLOTS[role]);}
  }
  const occupied=new Set(assigned.values());
  const freeSlots=slots.filter(i=>!occupied.has(i));
  for(const a of staff)if(!assigned.has(a.id))assigned.set(a.id,freeSlots.shift());
  return assigned.get(p.id);
}

/** the way from a to b around walls and furniture, as a list of corners */
const route = (() => {
  const S = 20, cols = LAYOUT.W / S, rows = Math.ceil(LAYOUT.H / S), BODY = 20;
  const wall = new Uint8Array(cols * rows);
  const block = (x0, y0, x1, y1) => {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * S, y = (r + 0.5) * S;
      if (x > x0 && x < x1 && y > y0 && y < y1) wall[r * cols + c] = 1;
    }
  };
  block(-1, -1, LAYOUT.W + 1, LAYOUT.wallBottom + 30);
  block(-1, -1, 26, LAYOUT.H + 20); block(LAYOUT.W - 26, -1, LAYOUT.W + 1, LAYOUT.H + 20);
  // behind a wall legs would be hidden, so people keep away from it
  for (const w of LAYOUT.walls) {
    if (w.x == null) block(w.x0 - BODY, w.y - LAYOUT.wallHeight, w.x1 + BODY, w.y + 10);
    else block(w.x - BODY - 6, w.y0 - LAYOUT.wallHeight, w.x + BODY + 6, w.y1 + 10);
  }
  for (const [, x, y, half, depth] of LAYOUT.furniture) if (half) block(x - half - BODY, y - depth, x + half + BODY, y + 8);
  const b=LAYOUT.board;block(b.x-b.w/2-BODY,b.bottom-12,b.x+b.w/2+BODY,b.bottom+15);
  for(const a of LAYOUT.cabinetSlots)block(a.x-a.w/2-BODY,a.bottom-60,a.x+a.w/2+BODY,a.bottom+8);
  for (const d of [...LAYOUT.desks, ...LAYOUT.staffDesks]) block(d.x - 82 - BODY, d.y - 70, d.x + 82 + BODY, d.y - 6);
  block(LAYOUT.boss.x - 190, 150, LAYOUT.boss.x + 190, LAYOUT.boss.deskBottom + 10);

  const DIRS = [1, -1, cols, -cols], TURN = 5;
  function nearest(x, y) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < wall.length; i++) {
      if (wall[i]) continue;
      const d = Math.hypot((i % cols + 0.5) * S - x, (Math.floor(i / cols) + 0.5) * S - y);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  return (a, b) => {
    const start = nearest(a.x, a.y), goal = nearest(b.x, b.y);
    // Dijkstra over (cell, direction): a turn costs as much as a few steps
    const cost = new Int32Array(wall.length * 4).fill(1e9), from = new Int32Array(wall.length * 4).fill(-1);
    const buckets = [[]];
    for (let d = 0; d < 4; d++) { cost[start * 4 + d] = 0; buckets[0].push(start * 4 + d); }
    let end = -1;
    for (let k = 0; k < buckets.length && end < 0; k++) {
      for (const s of buckets[k] || []) {
        if (cost[s] !== k) continue;
        const cell = s >> 2;
        if (cell === goal) { end = s; break; }
        for (let d = 0; d < 4; d++) {
          const n = cell + DIRS[d];
          if (n < 0 || n >= wall.length || wall[n] || (d < 2 && Math.floor(n / cols) !== Math.floor(cell / cols))) continue;
          const c = k + 1 + (d === (s & 3) ? 0 : TURN), t = n * 4 + d;
          if (c < cost[t]) { cost[t] = c; from[t] = s; (buckets[c] ||= []).push(t); }
        }
      }
    }
    if (end < 0) return [{ x: b.x, y: b.y }];
    const cells = [];
    for (let s = end; s >= 0; s = from[s]) if (cells.at(-1) !== s >> 2) cells.push(s >> 2);
    cells.reverse();
    const pts = cells.map(i => ({ x: (i % cols + 0.5) * S, y: (Math.floor(i / cols) + 0.5) * S }));
    const out = pts.filter((p, i) => !i || i === pts.length - 1
      || (pts[i - 1].x === p.x) !== (pts[i + 1].x === p.x));
    // begin and end exactly on the wanted lines instead of the centers of the cells
    if (out.length > 1) {
      const vertical = out[0].x === out[1].x, last = out.length - 1, lastVertical = out[last - 1].x === out[last].x;
      if (vertical) { out[0].x = a.x; out[1].x = a.x; } else { out[0].y = a.y; out[1].y = a.y; }
      if (last > 1 || vertical !== lastVertical) {
        if (lastVertical) { out[last - 1].x = b.x; out[last].x = b.x; } else { out[last - 1].y = b.y; out[last].y = b.y; }
      }
      out.shift();
    }
    out.push({ x: b.x, y: b.y });
    return out.filter((p, i) => i === out.length - 1 || Math.hypot(p.x - out[i + 1].x, p.y - out[i + 1].y) > 1);
  };
})();
