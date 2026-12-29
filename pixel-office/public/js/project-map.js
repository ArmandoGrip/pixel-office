/* Dynamic project wing on the same canvas as the original office.
   The original LAYOUT, route graph and furniture stay untouched. Each room uses
   the already saved project roster, not a second set of employees. */
"use strict";
const ProjectMap = (() => {
  const GAP = 40, ROOM_W = 960;
  let projects = [], rev = 0;
  const images = new Map();
  const color = c => /^#[0-9a-f]{6}$/i.test(c) ? c : "#407bc0";
  const rect = (x,y,w,h) => ({x,y,w,h});
  const contains = (r,x,y) => x >= r.x && x <= r.x+r.w && y >= r.y && y <= r.y+r.h;
  function geometry(records, people, base) {
    const rooms = records.map((project,i) => {
      const x = base.W + GAP + i*(ROOM_W+GAP), y = 0, w = ROOM_W, h = base.H;
      const staff = people.filter(p => p.projectId === project.id && p.staff);
      const lead = staff.find(p => p.projectLead);
      const employees = staff.filter(p => !p.projectLead);
      const seats = [];
      if (lead) seats.push({person:lead, lead:true, x:x+w/2, y:y+266, box:rect(x+w/2-132,y+113,264,220)});
      // Four columns; centre partially filled rows so 1–12 seats all fit.
      for (let k=0;k<employees.length;k++) {
        const row = Math.floor(k/4), col = k%4, n = Math.min(4, employees.length-row*4);
        const sx = x+w/2+(col-(n-1)/2)*216, sy=y+490+row*225;
        seats.push({person:employees[k],lead:false,x:sx,y:sy,box:rect(sx-101,sy-130,202,198)});
      }
      const temporary = people.filter(p=>p.projectId===project.id&&!p.staff);
      const lobby = temporary.slice(0,8).map((person,k) => {
        const ax=x+100+k*108, ay=y+h-145;
        return {person,x:ax,y:ay,box:rect(ax-44,ay-35,88,105)};
      });
      return {id:project.id,project,x,y,w,h,seats,lobby,temporaryCount:temporary.length,header:rect(x+20,y+12,w-40,72)};
    });
    return {W:base.W+rooms.length*(ROOM_W+GAP),H:base.H,rooms};
  }
  function world() {
    // Completed temporary employees can leave after the answer is read and a
    // newer task starts, matching the main office's existing behaviour.
    const all=[...People.all.values()].filter(p=>p.staff||p.state==="working"||!People.isSeen(p)||p.no===TaskBoard.latest());
    return geometry(projects,all,LAYOUT);
  }
  function sync(records) {
    const next=Array.isArray(records)?records:[];
    if (JSON.stringify(projects)!==JSON.stringify(next)) { projects=next; rev++; }
  }
  function find(x,y,layout=world()) {
    for (const room of layout.rooms) {
      if (!contains(room,x,y)) continue;
      for (const seat of [...room.seats,...room.lobby].reverse()) if (contains(seat.box,x,y)) return {person:seat.person.id,project:room.id};
      return {project:room.id};
    }
    return null;
  }
  function focus(id) { return world().rooms.find(r=>r.id===id)||null; }
  function shirt(person,pose) {
    const look=person.look==="woman"?"woman":"worker";
    const key=look+color(person.shirtColor)+pose;
    if (!images.has(key)) {
      const entry={ready:false,img:null};
      images.set(key,entry);
      ProjectRooms.spriteUrl(person,pose).then(url=>{
        const img=new Image();
        img.onload=()=>{entry.ready=true;entry.img=img;rev++;};
        img.onerror=()=>{rev++;};
        img.src=url;
      });
    }
    return images.get(key);
  }
  function drawPerson(ctx,p,pose,x,bottom,width,offset=0) {
    const sprite=shirt(p,pose);
    if (sprite.ready) {
      const h=width*sprite.img.height/sprite.img.width;
      ctx.drawImage(sprite.img,x-width/2,bottom-h+offset,width,h);
    } else SPRITES.draw(ctx,(p.look==="woman"?"woman_":"")+pose,x,bottom,{dy:offset});
  }
  function text(ctx,label,x,y,max,size=20,ink="#3a2c3c",weight="bold") {
    ctx.save();ctx.font=weight+" "+size+"px 'Segoe UI',sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
    let value=String(label||"");
    while (value.length>1&&ctx.measureText(value).width>max) value=value.slice(0,-1).trimEnd();
    if(value!==String(label||""))value=value.slice(0,-1)+"…";
    ctx.fillStyle=ink;ctx.fillText(value,x,y);ctx.restore();
  }
  function rounded(ctx,x,y,w,h,r,fill,stroke) {
    ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();
    if (stroke) {ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();}
  }
  function stateColor(p) {
    if(p.waiting)return "#e7bb46";
    if(p.state==="working")return "#57bd68";
    if(p.state==="failed"||p.state==="failed_idle")return "#e06055";
    if(p.state==="completed"&&!People.isSeen(p))return "#e7bb46";
    return "#7da5d8";
  }
  function statusPlate(ctx,p,x,y,w=182) {
    rounded(ctx,x-w/2,y,w,42,8,"#fff6dc","#af9584");
    ctx.beginPath();ctx.arc(x-w/2+13,y+12,5,0,Math.PI*2);ctx.fillStyle=stateColor(p);ctx.fill();
    text(ctx,p.name,x+7,y+12,w-30,15);
    text(ctx,People.status(p)[0],x,y+30,w-12,12,"#5a4a78","normal");
  }
  function working(p) { return p.state==="working"&&!p.waiting; }
  function drawRoom(ctx,room,now) {
    const {x,y,w,h,project}=room;
    ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
    // hallway connector between the old and new rooms, visible on the common floor.
    const floor=ctx.createLinearGradient(x,y,x+w,y+h);
    floor.addColorStop(0,"#c6c1de");floor.addColorStop(1,"#a79bc5");ctx.fillStyle=floor;ctx.fillRect(x,y,w,h);
    ctx.strokeStyle="#dfd7f0";ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(x+22,y+94,w-44,h-170,18);ctx.stroke();
    // Matching wood-and-glass partitions, with a doorway in the lobby.
    ctx.fillStyle="#eadccf";ctx.fillRect(x,y,w,90);
    ctx.fillStyle="#b98770";ctx.fillRect(x,y+88,w,10);
    ctx.fillStyle="#805744";ctx.fillRect(x,y,8,h-104);ctx.fillRect(x+w-8,y,8,h);
    ctx.fillRect(x,y+h-8,w,h<8?h:8);
    ctx.fillStyle=color(project.color);ctx.fillRect(x+10,y+6,w-20,8);
    rounded(ctx,x+174,y+21,w-348,56,10,"#fff6dc","#b98770");
    text(ctx,project.name,x+w/2,y+41,w-380,28);
    text(ctx,"ПРОЕКТ · "+room.seats.filter(s=>!s.lead).length+" АГЕНТОВ",x+w/2,y+63,w-380,14,"#7e6491");
    SPRITES.draw(ctx,"plant1",x+56,y+156);SPRITES.draw(ctx,"plant2",x+w-56,y+156);
    SPRITES.draw(ctx,"bookshelf",x+w-72,y+330);
    // Lead has a highlighted office inside the project room.
    rounded(ctx,x+w/2-150,y+113,300,214,15,"#ead9aa","#b6a070");
    text(ctx,"РУКОВОДИТЕЛЬ",x+w/2,y+128,268,16,"#684b3e");
    ctx.strokeStyle="#7e6d9d";ctx.lineWidth=3;ctx.setLineDash([12,10]);
    ctx.beginPath();ctx.moveTo(x+38,y+347);ctx.lineTo(x+w-38,y+347);ctx.stroke();ctx.setLineDash([]);
    for(const seat of room.seats) {
      const p=seat.person,bob=working(p)?Math.sin(now/280+p.name.length)*1.6:0;
      SPRITES.draw(ctx,"desk",seat.x,seat.y);
      SPRITES.draw(ctx,"chair",seat.x-8,seat.y+18);
      drawPerson(ctx,p,"upper_back",seat.x-8,seat.y+4,58,bob);
      statusPlate(ctx,p,seat.x,seat.y+25,seat.lead?210:182);
    }
    // Temp workers are on the project floor, not in the old development room.
    const lobbyY=y+h-232;
    rounded(ctx,x+28,lobbyY,w-56,186,12,"#cbb9aa","#af9584");
    text(ctx,room.temporaryCount?"ВРЕМЕННЫЕ СУБАГЕНТЫ ("+room.temporaryCount+")":"ВХОД В ПРОЕКТ",x+w/2,lobbyY+22, w-100,18,"#745b58");
    for(const spot of room.lobby){
      const p=spot.person;
      drawPerson(ctx,p,"stand_front",spot.x,spot.y+45,46,working(p)?Math.sin(now/250)*1.5:0);
      text(ctx,p.name,spot.x,spot.y+57,96,12);
    }
    if(room.temporaryCount>room.lobby.length)text(ctx,"+"+(room.temporaryCount-room.lobby.length)+" · все в карточке проекта",x+w/2,y+h-61,w-80,14,"#745b58");
    ctx.restore();
  }
  function draw(ctx,now,layout=world(),hover=null,visible=null) {
    for (const room of layout.rooms) {
      if(visible&&(room.x>visible.x+visible.w||room.x+room.w<visible.x))continue;
      // A shared wood corridor connects each extension to the existing office.
      ctx.fillStyle="#c7a18b";ctx.fillRect(room.x-GAP,0,GAP,room.h);
      ctx.fillStyle="#e1c4aa";ctx.fillRect(room.x-GAP+4,room.h-116,GAP-8,116);
      drawRoom(ctx,room,now);
      if(hover?.project===room.id){
        ctx.strokeStyle="#f0bd4a";ctx.lineWidth=3;ctx.strokeRect(room.x+5,room.y+5,room.w-10,room.h-10);
      }
    }
  }
  return { geometry, sync, world, find, focus, draw, revision:()=>rev };
})();
