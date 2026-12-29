/* A viewport-sized game camera. Coordinates always use CSS pixels, never the
   canvas backing buffer or the aspect ratio of the complete building. */
"use strict";
class OfficeCamera {
  constructor(base) {
    this.base=base;this.world=base;
    this.w=0;this.h=0;this.scale=1;this.x=0;this.y=0;
  }
  get min(){return Math.min(this.w/this.world.W,this.h/this.world.H);}
  get normal(){return Math.max(this.w/this.base.W,this.h/this.base.H);}
  get max(){return Math.max(2,this.normal*3.5);}
  get visible(){return {x:this.x,y:this.y,w:this.w/this.scale,h:this.h/this.scale};}
  boundScale(v){return Math.max(this.min,Math.min(this.max,v));}
  clamp(){
    const v=this.visible;
    this.x=v.w>=this.world.W?(this.world.W-v.w)/2:Math.max(0,Math.min(this.world.W-v.w,this.x));
    this.y=v.h>=this.world.H?(this.world.H-v.h)/2:Math.max(0,Math.min(this.world.H-v.h,this.y));
  }
  resize(w,h,world){
    if(w<=0||h<=0)return false;
    const initial=!this.w;
    const center=this.point(this.w/2,this.h/2);
    const changed=w!==this.w||h!==this.h||world.W!==this.world.W||world.H!==this.world.H;
    this.world=world;this.w=w;this.h=h;
    if(!changed&&!initial)return false;
    this.scale=this.boundScale(initial?this.normal:this.scale);
    // Keep the viewed location and scale when the building gains new rooms.
    this.center(initial?this.base.W/2:center.x,initial?this.base.H/2:center.y);
    return true;
  }
  point(sx,sy){return {x:this.x+sx/this.scale,y:this.y+sy/this.scale,sx,sy};}
  screen(x,y){return {x:(x-this.x)*this.scale,y:(y-this.y)*this.scale};}
  center(x,y){this.x=x-this.w/(2*this.scale);this.y=y-this.h/(2*this.scale);this.clamp();}
  pan(dx,dy){this.x+=dx/this.scale;this.y+=dy/this.scale;this.clamp();}
  zoom(sx,sy,factor){
    const a=this.point(sx,sy);this.scale=this.boundScale(this.scale*factor);
    this.x=a.x-sx/this.scale;this.y=a.y-sy/this.scale;this.clamp();
  }
  fitAll(){this.scale=this.min;this.center(this.world.W/2,this.world.H/2);}
  focus(r){
    this.scale=this.boundScale(Math.min(this.w/(r.w+180),this.h/(r.h+180)));
    this.center(r.x+r.w/2,r.y+r.h/2);
  }
  // Return a normalized scrolling direction near the screen edge. Diagonal
  // scrolling is no faster than horizontal and the speed ramps up at the edge.
  edge(sx,sy,margin=36){
    if(sx<0||sy<0||sx>this.w||sy>this.h)return {x:0,y:0};
    const edge=(p,span)=>p<margin?-(margin-p)/margin:p>span-margin?(p-span+margin)/margin:0;
    let x=edge(sx,this.w),y=edge(sy,this.h),m=Math.max(1,Math.hypot(x,y));
    return {x:x/m,y:y/m};
  }
}
