"""Regenerate the original role desk SVGs. Python stdlib only; optional design tool.
The supplied generic desk is preserved; every role retains its silhouette."""
from pathlib import Path
import re
root=Path(__file__).resolve().parents[1]
src=(root/'public/assets/desk.svg').read_text()
# Top coordinates use the supplied 448x280 viewBox. Props never cross the footprint.
def rect(x,y,w,h,fill,rx=5,stroke=None):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}"'+(f' stroke="{stroke}" stroke-width="2"' if stroke else '')+'/>'
def path(d,stroke="#f4f1f6",width=5,fill="none"):
    return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>'
def circle(x,y,r,fill):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}"/>'
def screen(x=148,y=10,w=152,h=94,fill="#334155"):
    return rect(x,y,w,h,fill,7)+path(f'M{x+3} {y+3} H{x+w-3}',"#ffffff",2)
def monitor(x,y,w,h,fill):
    return rect(x+int(w*.4),y+h,w*.2,13,"#9090a5",2)+rect(x+w*.27,y+h+11,w*.46,5,"#b4b1c3",2)+rect(x,y,w,h,"#50527a",7)+rect(x+5,y+5,w-10,h-10,fill,4)
def lines(x,y,widths,colour="#fff9ef",step=14):
    return ''.join(path(f'M{x} {y+i*step}h{w}',colour,4) for i,w in enumerate(widths))
def grid(x,y,col=4,row=3,w=24,h=18,ink="#6a8a82"):
    return ''.join(path(f'M{x+i*w} {y}v{row*h}',ink,2) for i in range(col+1))+''.join(path(f'M{x} {y+i*h}h{col*w}',ink,2) for i in range(row+1))
def graph(x,y,w,h,ink="#8cddaa"):
    return path(f'M{x} {y+h}V{y} M{x} {y+h}H{x+w}',"#a9adc0",2)+path(f'M{x+3} {y+h-8}l{w*.19} -{h*.43} {w*.16} {h*.19} {w*.23} -{h*.35} {w*.16} {h*.16} {w*.18} -{h*.35}',ink,5)
def bars(x,y,heights,colours):
    return ''.join(rect(x+i*23,y-h,17,h,colours[i%len(colours)],2) for i,h in enumerate(heights))
def notebook(x,y,w=90,h=45,accent="#c7a86c"):
    return rect(x,y+5,w,h,"#806654",5)+rect(x,y,w,h,"#fff9e9",5)+path(f'M{x+w/2} {y+3}v{h-6}',"#d4c2b0",2)+lines(x+8,y+12,[w/2-15,w/2-17],accent,12)+lines(x+w/2+7,y+12,[w/2-15,w/2-17],accent,12)
def stack(x,y,w=82,ink="#a0a9af"):
    return rect(x+5,y+8,w,29,"#c9b8a5",4)+rect(x+2,y+4,w,29,"#e6d9c8",4)+rect(x,y,w,29,"#fffdf4",3)+lines(x+9,y+8,[w-18,w-28],ink,11)
def cup(x,y,fill="#e8cabe"):
    return path(f'M{x+30} {y+4}q18 0 15 12q-3 6 -15 6',"#8f7464",5)+rect(x,y,31,34,fill,5)+rect(x+3,y+3,25,7,"#725147",3)
def rack(x,y,w=88,h=68):
    s=rect(x,y,w,h,"#4c5267",6)
    for i in range(3):
        s+=rect(x+7,y+7+i*19,w-14,13,"#293648",3)+circle(x+15,y+13+i*19,3,"#8edba8")+circle(x+26,y+13+i*19,3,"#f4cb75")+path(f'M{x+36} {y+13+i*19}h{w-49}',"#7e90a8",3)
    return s
def check(x,y,c="#8ee6a9"):
    return path(f'M{x} {y}l7 8 14 -16',c,5)
def shield(x,y,fill="#8ecba6"):
    return path(f'M{x} {y}l27 -9 27 9v20q0 27 -27 40q-27 -13 -27 -40z',"#4a5669",3,fill)+check(x+17,y+21,"#fffdf1")
def palette(x,y):
    return rect(x,y,87,38,"#f9e3cd",6)+''.join(circle(x+13+i*15,y+19,7,c) for i,c in enumerate(["#dd796e","#eca95e","#e2cb78","#6bb6ad","#8fa3df"]))
def clipboard(x,y,w=86,h=63):
    return rect(x,y,w,h,"#a7694a",5)+rect(x+6,y+5,w-12,h-10,"#fff6df",3)+rect(x+w*.29,y-4,w*.42,9,"#8590a1",3)+''.join(check(x+13,y+18+i*17,"#619f7c")+path(f'M{x+34} {y+18+i*17}h{w-44}',"#c3b4a1",3) for i in range(3))
def calculator(x,y):
    return rect(x,y,61,73,"#596275",8)+rect(x+8,y+7,45,19,"#a8cba8",4)+path(f'M{x+18} {y+17}h25',"#526652",3)+''.join(rect(x+8+i*16,y+34+j*11,12,8,"#eee4d8" if i<2 else "#dbb975",2) for i in range(3) for j in range(3))
def headset(x,y):
    return path(f'M{x} {y+25}v-9q0 -32 28 -32t28 32v9',"#59637e",8)+rect(x-5,y+10,17,28,"#97b6c1",5)+rect(x+45,y+10,17,28,"#97b6c1",5)+path(f'M{x+49} {y+36}q0 15 -18 15h-9',"#59637e",5)+circle(x+22,y+51,5,"#59637e")
# wood face (light/mid/dark), accent and screen, then monitor motif and props.
profiles={
 "archivist": ("#b6b29a","#938e6c","#716c54","#94a8a2","#f6f1dc",grid(161,23,5,4,25,17,"#aba58b")+rect(161,23,125,17,"#8b9b8b",2)+rect(236,57,25,17,"#d4b66f",2),stack(15,100,100,"#a4a17a"),clipboard(335,74,89,61)),
 "secretary": ("#d5a992","#b57f74","#90665f","#a39ac7","#eff0fb",grid(166,28,5,3,23,19,"#9f9cbf")+rect(190,48,20,16,"#9eb1e2",2)+rect(237,67,20,16,"#e8b8b2",2),notebook(20,93,98,40,"#9d8bb9"),""),
 "manager": ("#d9b78c","#bc8d59","#906b46","#e9c574","#39465f",''.join(rect(159+i*46,21,39,71,"#65728a",4)+rect(164+i*46,29,29,18,["#f0ca78","#9bd6b1","#a8bddf"][i],3)+rect(164+i*46,52,29,14,"#d6d8e6",3) for i in range(3)),clipboard(20,75,95,60),cup(349,100,"#ead1a0")),
 "architect": ("#b6b9c5","#8f9ba9","#657786","#9bbce5","#41658a",path("M166 30h43v25h54v32h-43V70h-54z","#c0e0fc",4)+path("M241 24v16h36V24z M177 82h27","#edf7ff",3),stack(14,101,104,"#6e9dbd")+path("M24 96h81","#8ab1e0",9),path("M329 129h95l-76 -53z","#78a7bd",6,"#d3e2e6")+path("M352 119h39l-29 -19z","#789dac",3)),
 "developer": ("#bdabc7","#8c7eab","#63577e","#9daee5","#30384e",lines(162,27,[36,81,62,99,44],"#9ed0eb",13)+path("M172 40h29 M182 66h27 M235 79h18","#e5b3e1",4),monitor(17,77,102,45,"#414e61")+lines(28,92,[37,58],"#a4e1b5",10),cup(359,99,"#d9c4e7")),
 "qa": ("#c1d1b3","#93b39b","#729181","#8bc5ac","#eff6ed",''.join(rect(161,20+i*24,16,16,"#bfd9cb",3)+check(161,26+i*24,"#49976d")+path(f'M184 {28+i*24}h96',"#7e998b",4) for i in range(3)),clipboard(24,73,92,62),rect(339,90,75,42,"#e6eceb",6)+circle(377,109,12,"#d98979")+path("M377 97v24 M365 105h24","#975a63",3)),
 "devops": ("#a2b3bc","#758996","#536b79","#6ec4c1","#283d4f",graph(164,27,118,55,"#84e1cb")+bars(177,88,[12,21,16,28],["#5bbab7","#f2ca78"]),rack(17,64,100,70),monitor(324,78,104,43,"#324d60")+graph(336,88,79,23,"#8edba8")),
 "sysadmin": ("#abbdb3","#7f9d99","#587d7d","#75b8bd","#27424b",path("M224 48L179 28m45 20 52 -20m-52 20v33","#80b9cb",4)+''.join(rect(x,y,27,16,"#b6dadd",3) for x,y in [(166,20),(262,20),(211,40),(211,77)]),rack(25,65,84,68),rect(326,105,104,27,"#555f75",5)+''.join(rect(334+i*14,112,10,9,"#8dd0b4",2) for i in range(6))),
 "aml": ("#c8c0a1","#a69c71","#786f50","#e4bd70","#f5f0d8",grid(161,23,5,4,25,17,"#b2ad89")+rect(161,23,125,17,"#aca36d",2)+rect(236,57,25,17,"#e8b36c",2)+rect(186,74,25,17,"#d4a19a",2),stack(17,100,100,"#a4a17a")+circle(77,88,18,"#536b72")+circle(77,88,13,"#b5d3d4")+path("M90 101l20 20","#536b72",8),clipboard(335,74,89,61)),
 "security": ("#c5a5a3","#a4797f","#785663","#e1a79a","#293447",shield(197,34,"#e9b377"),rect(24,81,79,52,"#65657e",7)+rect(38,88,51,39,"#85839a",4)+circle(64,106,12,"#e1c183")+path("M64 99v14m-7 -7h14","#796344",3),clipboard(335,74,89,61)),
 "analyst": ("#b7bcd1","#8f9bb9","#677894","#96b6da","#edf3f9",bars(164,87,[28,44,37,62,53],["#74adc4","#89bfa8","#b4a0ce"])+path("M162 89h126","#8198aa",3),stack(16,101,105,"#7da9bb")+bars(28,124,[7,14,10],["#88b6d0"]),rect(327,85,101,48,"#596981",8)+rect(333,91,89,35,"#e4edf3",4)+graph(340,99,74,20,"#5da9a7")),
 "accounting": ("#c5b88f","#aa956c","#7e7052","#99bd92","#f2f6e8",grid(161,24,5,4,25,17,"#9ebd9b")+rect(161,24,125,17,"#88b08d",2)+rect(236,58,25,17,"#cee3c5",2),calculator(38,59),stack(329,101,100,"#8cb18e")),
 "marketing": ("#c9b0d2","#a28abf","#796196","#d8a2cc","#433957",bars(164,87,[27,41,57,35,64],["#efa7a9","#e7c37a","#a7d7c3","#bfa9ed"])+path("M164 65l23 -16 23 5 23 -18 23 6 22 -17","#fff1de",4),path("M26 112l63 -32v48L26 112z","#8669ae",4,"#d7b4e9")+rect(21,101,20,21,"#a384bd",3)+path("M90 105h16 M90 91l13 -7","#d1a76f",4),palette(334,96)),
 "content": ("#d8b8a6","#be947f","#99725f","#e1ac90","#fcf2e7",rect(168,16,112,79,"#fffaf1",4)+lines(178,29,[79,65,86,59,76],"#b78d89",13),notebook(14,87,108,46,"#b48e85")+path("M28 105l74 -22","#8c6b81",5),rect(362,75,25,41,"#6b6780",11)+path("M357 98v9q0 16 17 16t18 -16v-9m-18 25v8m-14 0h28","#9b849c",4)),
 "design": ("#d6c6d3","#b39ab9","#89748e","#e1b896","#f8edea",rect(162,20,125,73,"#fff9f5",3)+circle(192,48,20,"#e4a3b4")+path("M215 66l22 -31 36 40z","#9ec7ce",2,"#9ec7ce")+''.join(circle(176+i*17,82,6,c) for i,c in enumerate(["#e9b7a0","#e7ca85","#b4d2bc","#a5c1e3","#baa1dd"])),rect(16,72,109,61,"#5a596d",8)+rect(23,78,95,48,"#eddef0",5)+path("M40 118l73 -42","#776480",4),palette(332,96)),
 "support": ("#b3c5c6","#8faeaf","#648989","#8dc9c6","#284957",rect(158,22,88,27,"#a1d6d1",8)+path("M173 49v9l14 -9","#a1d6d1",2,"#a1d6d1")+lines(168,32,[54,38],"#497580",9)+rect(210,61,80,25,"#b8c5e0",7)+lines(220,70,[45,29],"#586b9b",8),headset(32,77),stack(334,101,90,"#77b6b7")),
 "legal": ("#c2af9e","#a68c77","#7e6659","#d3b479","#f0e5d4",rect(170,17,108,78,"#fff8e9",5)+lines(182,29,[82,69,82,60,78],"#a9907e",13),stack(18,98,109,"#9e8a77")+rect(28,82,83,15,"#a9875f",3),path("M375 80v47m-25 0h50m-43 -37h36M357 90l-14 27h28z M393 90l-14 27h28z","#b99959",4,"#f4d492")),
 "hr": ("#c6c1b6","#a49d90","#807c70","#d3bc89","#f1eee9",''.join(circle(177+i*43,38,12,["#b7c9e6","#e7b6aa","#b4cbb4"][i])+rect(162+i*43,53,30,31,["#c9d4e7","#f1d2c8","#cddfca"][i],5) for i in range(3)),clipboard(21,75,93,60),stack(334,101,90,"#abbad1")),
 "general": ("#d0bfa4","#b49b7b","#8d785d","#c8b18d","#dae8f0",lines(164,27,[89,101,65,97],"#fffdf4",16),notebook(19,93,104,40,"#a9b69f"),rect(360,109,37,24,"#b99373",4)+path("M378 112v-37m0 22q-34 2 -33 -23q31 -3 33 23m0 1q30 -2 31 -21q-32 -5 -31 21","#6da38a",5,"#95b8a0")),
}
# Keep the entire desk's normal wooden geometry, but recolour its six wood
# gradients. Render custom screen information between the screen bezel and
# keyboard; props are before the front counter so they sit behind its edge.
for name,(light,mid,dark,accent,screenfill,motif,left,right) in profiles.items():
    out=src
    wood_ids=['ga7694a','gc28260','gad735b','gc88f70']
    for grad in wood_ids:
        out=re.sub(fr'(<linearGradient id="{grad}"[^>]+>).*?(</linearGradient>)',lambda m:m.group(1)+f'<stop offset="0" stop-color="{light}"/><stop offset=".55" stop-color="{mid}"/><stop offset="1" stop-color="{dark}"/>'+m.group(2),out,count=1)
    # Accent drawer pulls replace gold while monitor/keyboard silhouette remains.
    out=re.sub(r'(<linearGradient id="gf0bd4a"[^>]+>).*?(</linearGradient>)',lambda m:m.group(1)+f'<stop offset="0" stop-color="#f8ead8"/><stop offset=".6" stop-color="{accent}"/><stop offset="1" stop-color="{mid}"/>'+m.group(2),out,count=1)
    begin=out.index('<rect x="148" y="10"')
    end=out.index('<rect x="122" y="132"',begin)
    out=out[:begin]+screen(fill=screenfill)+motif+out[end:]
    marker='<rect x="14" y="150"'
    out=out.replace(marker,left+right+marker,1)
    (root/'public/assets'/f'desk-{name}.svg').write_text(out+'\n')
