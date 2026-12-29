/* Project rooms extend the building along its central hallway, with the same
   floors, partitions and entrance as the original office. The original seats
   and route graph stay unchanged; project rosters are not duplicated. */
"use strict";
const ProjectMap = (() => {
  const ROOM_SIZE = 1080, HALL_LEFT = ROOM_SIZE, HALL_RIGHT = 2760-ROOM_SIZE, MAX_PROJECTS=8;
  let projects = [], rev = 0;
  const images = new Map();
  const color = c => /^#[0-9a-f]{6}$/i.test(c) ? c : "#407bc0";
  const rect = (x,y,w,h) => ({x,y,w,h});
  const contains = (r,x,y) => x >= r.x && x <= r.x+r.w && y >= r.y && y <= r.y+r.h;
  function geometry(records, people, base) {
    // Grow the building in pairs of equal square rooms. Keep a real empty
    // room available until the existing limit is reached, never a purple void.
    const count=Math.min(MAX_PROJECTS,records.length);
    const total=count?Math.min(MAX_PROJECTS,Math.ceil((count+1)/2)*2):0;
    const slots=Array.from({length:total},(_,i)=>{
      const project=records[i]||null;
      const left = i % 2 === 0;
      const x = left ? 0 : HALL_RIGHT, y = base.H + Math.floor(i/2)*ROOM_SIZE;
      const w = ROOM_SIZE, h = ROOM_SIZE;
      const door = {x:left?HALL_LEFT:HALL_RIGHT,y0:y+806,y1:y+1000};
      const staff = project?people.filter(p => p.projectId === project.id && p.staff):[];
      const lead = staff.find(p => p.projectLead);
      const employees = staff.filter(p => !p.projectLead);
      const seats = [];
      if (lead) seats.push({person:lead, lead:true, x:x+w/2, y:y+254, box:rect(x+w/2-132,y+105,264,202)});
      // Four columns; centre partially filled rows so 1–12 seats all fit.
      for (let k=0;k<employees.length;k++) {
        const row = Math.floor(k/4), col = k%4, n = Math.min(4, employees.length-row*4);
        const sx = x+w/2+(col-(n-1)/2)*Math.min(216,(w-54)/4), sy=y+436+row*179;
        seats.push({person:employees[k],lead:false,x:sx,y:sy,box:rect(sx-90,sy-115,180,167)});
      }
      const temporary = project?people.filter(p=>p.projectId===project.id&&!p.staff):[];
      const lobbyBox=rect(x+(left?28:116),y+h-194,w-144,172);
      const spacing=(lobbyBox.w-24)/8;
      const lobby = temporary.slice(0,8).map((person,k) => {
        const ax=lobbyBox.x+12+(k+0.5)*spacing, ay=y+h-116;
        return {person,x:ax,y:ay,box:rect(ax-(spacing-4)/2,ay-35,spacing-4,105)};
      });
      return {id:project?.id??null,project,empty:!project,available:!project&&i===count,index:i,x,y,w,h,door,seats,lobby,lobbyBox,temporaryCount:temporary.length,header:rect(x+20,y+12,w-40,72)};
    });
    return {W:base.W,H:base.H+total/2*ROOM_SIZE,baseH:base.H,rooms:slots.filter(r=>!r.empty),slots};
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
    for (const room of layout.slots) {
      if (!contains(room,x,y)) continue;
      if(room.empty)return room.available?{empty:true,slot:room.index}:null;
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
    const roi=JournalWindow.enabled()?JournalWindow.label(p.id):"";
    if(roi){
      text(ctx,People.status(p)[0],x-34,y+30,w-80,11,"#5a4a78","normal");
      text(ctx,roi,x+w/2-35,y+30,70,11,JournalWindow.tone(p.id));
    }else text(ctx,People.status(p)[0],x,y+30,w-12,12,"#5a4a78","normal");
  }
  function working(p) { return p.state==="working"&&!p.waiting; }
  function drawRoom(ctx,room,now) {
    const {x,y,w,h,project}=room;
    ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
    // Same inset carpet and glass-and-wood wall language as the original rooms.
    const floor=ctx.createLinearGradient(x,y,x+w*0.4,y+h);
    floor.addColorStop(0,"#a99cc9");floor.addColorStop(1,"#8576ad");
    ctx.fillStyle=floor;ctx.fillRect(x,y+58,w,h-58);
    ctx.strokeStyle="rgba(255,255,255,.35)";ctx.lineWidth=2;
    ctx.beginPath();ctx.roundRect(x+18,y+76,w-36,h-96,18);ctx.stroke();
    Scene.wall(ctx,{x0:x,x1:x+w,y:y+58});
    Scene.sign(ctx,x+w/2,y+24,project.name,w-90);
    ctx.fillStyle=color(project.color);ctx.fillRect(x+w/2-36,y+46,72,5);
    SPRITES.draw(ctx,"plant1",x+44,y+128);SPRITES.draw(ctx,"plant2",x+w-44,y+128);
    SPRITES.draw(ctx,"bookshelf",x+w-72,y+304);
    text(ctx,"РУКОВОДИТЕЛЬ",x+w/2,y+94,268,16,"#efe6ff");
    for(const seat of room.seats) {
      const p=seat.person,bob=working(p)?Math.sin(now/280+p.name.length)*1.6:0;
      Workstations.draw(ctx,p,seat.x,seat.y);
      SPRITES.draw(ctx,"chair",seat.x-8,seat.y+18);
      drawPerson(ctx,p,"upper_back",seat.x-8,seat.y+4,58,bob);
      statusPlate(ctx,p,seat.x,seat.y+25,seat.lead?210:174);
    }
    // Temp workers are on the project floor, not in the old development room.
    const b=room.lobbyBox;
    rounded(ctx,b.x,b.y,b.w,b.h,12,"#cbb9aa","#af9584");
    text(ctx,room.temporaryCount?"ВРЕМЕННЫЕ СУБАГЕНТЫ ("+room.temporaryCount+")":"ЗОНА ОЖИДАНИЯ",b.x+b.w/2,b.y+22,b.w-16,18,"#745b58");
    for(const spot of room.lobby){
      const p=spot.person;
      drawPerson(ctx,p,"stand_front",spot.x,spot.y+29,46,working(p)?Math.sin(now/250)*1.5:0);
      text(ctx,p.name,spot.x,spot.y+44,Math.min(96,spot.box.w-2),12);
      if(JournalWindow.enabled())text(ctx,JournalWindow.label(p.id),spot.x,spot.y+59,Math.min(96,spot.box.w-2),11,JournalWindow.tone(p.id));
    }
    if(room.temporaryCount>room.lobby.length)text(ctx,"+"+(room.temporaryCount-room.lobby.length)+" · все в карточке проекта",b.x+b.w/2,y+h-24,b.w-16,14,"#745b58");
    ctx.restore();
  }
  function drawEmpty(ctx,room){
    const {x,y,w,h}=room;
    const g=ctx.createLinearGradient(x,y,x+w*.4,y+h);
    g.addColorStop(0,"#ddd5c5");g.addColorStop(1,"#bdb1a4");
    ctx.fillStyle=g;ctx.fillRect(x,y+58,w,h-58);
    ctx.strokeStyle="rgba(255,255,255,.55)";ctx.lineWidth=2;
    ctx.beginPath();ctx.roundRect(x+18,y+76,w-36,h-96,18);ctx.stroke();
    Scene.wall(ctx,{x0:x,x1:x+w,y:y+58});
    Scene.sign(ctx,x+w/2,y+24,"Свободная комната",w-90);
    SPRITES.draw(ctx,"plant1",x+44,y+128);SPRITES.draw(ctx,"plant2",x+w-44,y+128);
    if(room.available){
      rounded(ctx,x+w/2-145,y+h/2-37,290,74,14,"#fff3d6","#b98770");
      text(ctx,"+ Новый проект",x+w/2,y+h/2,258,23);
    }else text(ctx,"Резерв для следующего проекта",x+w/2,y+h/2,w-80,22,"#745b58");
  }
  // Draw only the rows intersecting the camera viewport.
  function draw(ctx,now,layout=world(),hover=null,visible=null) {
    if (!layout.slots.length) return;
    const minY=visible?.y??0,maxY=minY+(visible?.h??layout.H);
    for(let i=0;i<layout.slots.length;i+=2){
      const left=layout.slots[i],right=layout.slots[i+1],y=left.y,h=left.h;
      if(y+h<minY||y>maxY)continue;
      Scene.planks(ctx,0,y,layout.W,h,"#c08d6d","#dba980");
      for(const room of [left,right]){
        if(room.empty)drawEmpty(ctx,room);else drawRoom(ctx,room,now);
        const d=room.door;
        Scene.wall(ctx,{x:d.x,y0:y+58,y1:d.y0});
        Scene.wall(ctx,{x:d.x,y0:d.y1,y1:y+h});
        if(i+2>=layout.slots.length)Scene.wall(ctx,{x0:room.x,x1:room.x+room.w,y:y+h});
        if(hover&&(room.empty?hover.empty&&hover.slot===room.index:hover.project===room.id)){
          ctx.strokeStyle="#f0bd4a";ctx.lineWidth=3;ctx.strokeRect(room.x+5,room.y+60,room.w-10,room.h-65);
        }
      }
      Scene.sign(ctx,(HALL_LEFT+HALL_RIGHT)/2,y+106,"Коридор");
    }
    if(layout.H>=minY&&layout.H-80<=maxY)Scene.entrance(ctx,LAYOUT.door?.x??1200,layout.H);
  }
  return { geometry, sync, world, find, focus, draw, revision:()=>rev };
})();
