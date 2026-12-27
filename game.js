(function(){
'use strict';
// Missing elements (e.g. an older cached index.html) must never stop the game loop.
const _dummyEl=document.createElement('div');
const $ = id => document.getElementById(id)||_dummyEl;
function showError(title,detail){
  const box=document.getElementById('errorBox');if(!box)return;
  box.querySelector('b').textContent=title;box.querySelector('span').textContent=detail||'';box.hidden=false;
}
window.addEventListener('error',e=>showError('게임 실행 중 오류가 났어요','새로고침(Ctrl+Shift+R)해 보세요. 계속되면 이 문구를 알려주세요: '+(e.message||'')));
if(!window.THREE){showError('3D 엔진을 불러오지 못했어요','인터넷 연결을 확인하고 새로고침(Ctrl+Shift+R)해 주세요.');return;}

// ---------------------------------------------------------------- utils
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const rand = mulberry32(20261126);
function hash2(ix,iz){let h=(Math.imul(ix|0,374761393)+Math.imul(iz|0,668265263))|0;h=Math.imul(h^(h>>>13),1274126177);h^=h>>>16;return (h>>>0)/4294967295;}
function vnoise(x,z){const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,ux=fx*fx*(3-2*fx),uz=fz*fz*(3-2*fz);
  const a=hash2(ix,iz),b=hash2(ix+1,iz),c=hash2(ix,iz+1),d=hash2(ix+1,iz+1);
  return (a+(b-a)*ux)*(1-uz)+(c+(d-c)*ux)*uz;}
function fbm(x,z){return (vnoise(x,z)-.5)+(vnoise(x*2.1+5.3,z*2.1+9.1)-.5)*.5+(vnoise(x*4.3+13.7,z*4.3+2.9)-.5)*.25;}
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const lerp=(a,b,t)=>a+(b-a)*t;
function smoothstep(a,b,x){const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);}

// ---------------------------------------------------------------- world layout
// Map: a round mountain with the summit (소리봉) in the middle. You start on the flat foothills round its foot, at one of four spots.
// A river loops round the mountain in a canyon: cross it on one of the bridges, wade the ford, or go round to the north, where
// it runs out onto the plain. Inside the loop stand the front mountain (앞산, a crescent on the south side), the low saddle (안부)
// behind it and the high slopes, with a cliff band round the top that can only be climbed at its two gaps. A creek falls into the
// canyon as a waterfall. Special patches (구간) are scattered at random on every visit.
const RAD=1375,X0=-1395,X1=1395,Z0=-1395,Z1=1395,CELL=2.5;
const SEGX=Math.round((X1-X0)/CELL),SEGZ=Math.round((Z1-Z0)/CELL),VX=SEGX+1,VZ=SEGZ+1;
const MAP_R=RAD-12,inMap=(x,z,edge=0)=>Math.hypot(x,z)<MAP_R-edge;   // you cannot walk farther out than MAP_R
const SUMMIT_X=0,SUMMIT_Z=0,SUMMIT_R=7;
const H=480,LOW=80;   // LOW: the ground between the front mountain and the high one
// angles run as on the paper map, where x goes from right to left: 0 is the east edge, a quarter turn the north (+z)
const DEG=Math.PI/180,angAt=(x,z)=>Math.atan2(z,-x),polar=(a,r)=>[-Math.cos(a)*r,Math.sin(a)*r],turn=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
function table(f){const N=4096,T=new Float32Array(N+1);for(let i=0;i<=N;i++)T[i]=f((i/N*2-1)*Math.PI);   // f(angle), worked out once all the way round
  return a=>{let q=(a/Math.PI+1)/2;q=(q-Math.floor(q))*N;const i=Math.min(N-1,q|0);return lerp(T[i],T[i+1],q-i);};}
const START_SLOTS=[188,242,298,352].map(d=>polar(d*DEG,1290));
// the layout changes every visit; add ?seed=123 to the address to replay a particular map
const LAYOUT_SEED=(()=>{try{const q=new URLSearchParams(location.search).get('seed');if(q&&isFinite(+q))return (+q)|0;}catch(e){}return (100000+Math.random()*900000)|0;})();   // six digits: it doubles as the room code
const lrand=mulberry32(LAYOUT_SEED);
const START=START_SLOTS[Math.abs(LAYOUT_SEED)%START_SLOTS.length];   // 출발 위치는 네 곳 중 하나, 방 코드로 정해진다

// canyon (계곡) with a river that loops round the mountain (물돌이) and runs out in the north: walls you cannot climb, except
// the ramps at the ford (여울) and on the low ground where it leaves the mountain
const CAN={r:965+lrand()*40,p1:lrand()*6.28,p2:lrand()*6.28,depth:28,floorHW:5};
const canyonR=table(a=>CAN.r+32*Math.sin(5*a+CAN.p1)+17*Math.sin(11*a+CAN.p2)+650*Math.pow(1-smoothstep(0.16,0.85,turn(a,Math.PI/2)),1.5));
const canyonK=table(a=>Math.hypot(1,(canyonR(a+0.003)-canyonR(a-0.003))/0.006/canyonR(a)));   // how much the river slants across the radius there
function riverD(x,z){const a=angAt(x,z);return (canyonR(a)-Math.hypot(x,z))/canyonK(a);}   // metres from the middle of the river, positive on the summit's side
// a way across the river at angle a has its own frame: v runs over the river towards the summit, u to its side
function across(a){const [x,z]=polar(a,canyonR(a)),[x1,z1]=polar(a+0.003,canyonR(a+0.003)),rot=Math.atan2(z1-z,x-x1);return {a,x,z,rot,cos:Math.cos(rot),sin:Math.sin(rot)};}
const toLocal=(f,x,z)=>[(x-f.x)*f.cos-(z-f.z)*f.sin,(x-f.x)*f.sin+(z-f.z)*f.cos],toWorld=(f,u,v)=>[f.x+u*f.cos+v*f.sin,f.z-u*f.sin+v*f.cos];
// five ways across, spread round the loop: two rope bridges, a single-log bridge, a stone bridge and the ford. The waterfall is half way between two of them
const BRIDGES_AT=[];let FORD;
{const kinds=['rope','log','rope','stone','ford'];for(let k=0;k<5;k++){const f=across((160+55*k+(lrand()-0.5)*18)*DEG),kind=kinds.splice(lrand()*kinds.length|0,1)[0];if(kind==='ford')FORD=f;else BRIDGES_AT.push({...f,kind});}}
const CASCADE=across((187.5+55*(lrand()*4|0)+(lrand()-0.5)*12)*DEG);

// cliff band (절벽): a 16 m wall all round the top of the mountain, climbable only at two gaps, both on the far side from where you start, so the way winds round the mountain
const CLIFF={r:340+lrand()*55,p:lrand()*6.28,gaps:[]};
const cliffR=table(a=>CLIFF.r+22*Math.sin(3*a+CLIFF.p)+9*Math.sin(8*a+CLIFF.p*2));
for(const side of [-1,1]){const a=angAt(...START)+Math.PI+side*(25+lrand()*35)*DEG,[x,z]=polar(a,cliffR(a));CLIFF.gaps.push({a,x,z,hw:26});}
function cliffD(x,z){return cliffR(angAt(x,z))-Math.hypot(x,z);}   // metres above the wall
function cliffGap(x,z){const a=angAt(x,z);let g=0;for(const gp of CLIFF.gaps)g=Math.max(g,1-smoothstep(gp.hw,gp.hw+2.5,turn(a,gp.a)*CLIFF.r));return g;}   // a clear-cut gap, no half-steep edges
function cliffAdd(x,z){const w=lerp(1.8,32,cliffGap(x,z));return 16*smoothstep(-w,w,cliffD(x,z));}

// the lie of the land follows Seoraksan: one main ridge (주능선) with the summit on it, spurs (지능선) running down from it on both
// sides with valleys between them, the front mountain in the south and lower spurs outside the river.
// Points are [x, y, height] as they look on the paper map: x to the right, y up, the summit at 0,0, in steps of 1.25 m
const ringPts=pts=>pts.map(([d,h,r])=>[Math.cos(d*DEG)*r,Math.sin(d*DEG)*r,h]);
const RIDGES=[
  // 소리봉, heights above the saddle
  ...[[[-600,80,90],[-480,90,215],[-330,40,262],[-200,60,318],[-95,20,310],[0,0,H-LOW],[95,-25,318],[210,-60,330],[330,-30,262],[470,-80,215],[600,-65,90]],
    [[0,0,H-LOW],[-25,-130,318],[30,-250,235],[-5,-360,130]],[[-200,60,318],[-240,-90,240],[-210,-220,170],[-250,-330,90]],[[210,-60,330],[250,-190,250],[220,-300,175],[255,-390,95]],
    [[0,0,H-LOW],[40,140,320],[-20,280,240],[30,420,170],[0,560,105]],[[-200,60,318],[-230,200,245],[-190,330,180],[-250,480,115]],[[210,-60,330],[260,110,250],[220,250,180],[280,410,115]],
    [[-480,90,230],[-520,-60,160],[-480,-190,95]],[[470,-80,225],[520,-210,150],[490,-290,95]],[[470,-80,225],[540,90,150],[500,240,95]],[[-480,90,230],[-550,240,150],[-490,390,90]]].map(L=>L.map(([x,y,h])=>[x,y,h+LOW])),
  // the front mountain, then the spurs outside the river
  ringPts([[186,115,560],[200,160,565],[214,205,560],[228,160,570],[243,215,570],[257,170,560],[271,225,555],[286,175,565],[300,210,570],[315,160,560],[330,190,565],[345,120,560]]),
  ...[[208,1],[232,0],[256,1],[282,0],[306,1],[332,0],[356,1],[20,0],[150,1],[176,0]].map(([d,k])=>ringPts([[d,150,850],[d+4,112+k*12,905],[d-3,60,965],[d+2,14,1040]]))].map(L=>L.map(([x,y,h])=>[x*1.25,y*1.25,h]));
const SEGS=RIDGES.flatMap(L=>L.slice(1).map(([bx,by,bh],i)=>{const [ax,ay,ah]=L[i],ux=bx-ax,uy=by-ay,far=Math.min(400,1.31*Math.max(ah,bh)+107);   // far: beyond that it has sunk below the base and does not matter
  return {ax,ay,ah,dh:bh-ah,ux,uy,l2:ux*ux+uy*uy,x0:Math.min(ax,bx)-far,x1:Math.max(ax,bx)+far,y0:Math.min(ay,by)-far,y1:Math.max(ay,by)+far};}));
const bendX=(x,y)=>fbm(x/70,y/70)*34,bendY=(x,y)=>fbm(x/70+9,y/70+4)*34,BEND0=[bendX(0,0),bendY(0,0)];
let ridgeD=0;   // set by mtnShape: how far (x,z) is from the nearest ridge line
function mtnShape(x,z){
  const X=-x,px=X+bendX(X,z)-BEND0[0],py=z+bendY(X,z)-BEND0[1],K=9;let sum=0;ridgeD=1e9;
  for(const s of SEGS){if(py<s.y0||py>s.y1||px<s.x0||px>s.x1)continue;
    const qx=px-s.ax,qy=py-s.ay,t=clamp((qx*s.ux+qy*s.uy)/s.l2,0,1),ex=qx-s.ux*t,ey=qy-s.uy*t,far2=ex*ex+ey*ey,d=Math.sqrt(far2+484)-22,h=s.ah+s.dh*t;   // d: rounded, so the crests are not knife-sharp
    if(far2<ridgeD)ridgeD=far2;sum+=Math.exp((h-(25+0.2*h)*(1-Math.exp(-d/78))-0.26*d-0.35*Math.max(0,d-200))/K);}
  ridgeD=Math.sqrt(ridgeD);
  const r=Math.hypot(x,z),bank=Math.min(canyonR(angAt(x,z)),1040)+25,base=LOW*(1-smoothstep(bank,1270,r))+130*Math.pow(clamp(1-r/590,0,1),1.05)+30*Math.exp(-(((r-706)/112)**2)),edge=fbm(X/160+3,z/160)*130;
  return lerp(base,Math.max(base,K*Math.log(sum)),smoothstep(22,170,Math.abs(riverD(x,z))))   // the ridges die out at the canyon, so its rims stay even
    *smoothstep(-30,260,RAD-r+edge*0.22);
}
const laneAt=(g,t)=>{const [x,z]=polar(g.a,cliffR(g.a)+40),l=Math.hypot(x,z),w=26*Math.sin(t*9)*(1-t);return [x*(1-t)-z/l*w,z*(1-t)+x/l*w];};   // the clear way from a cliff gap to the summit
// rock towers (바위 봉우리) along the high ridges. Call right after mtnShape(x,z)=m. Too steep to climb: you go between
// them, and a lane from each cliff gap to the summit is always clear
function cragAt(x,z,m){
  const up=smoothstep(170,300,m-LOW*(1-smoothstep(600,700,Math.hypot(x,z))))*(1-smoothstep(10,75,ridgeD));if(up<=0)return 0;
  let lane=1e9;for(const g of CLIFF.gaps){const [ax,az]=laneAt(g,0),t=clamp(1-(x*ax+z*az)/(ax*ax+az*az),0,1),[lx,lz]=laneAt(g,t);lane=Math.min(lane,Math.hypot(x-lx,z-lz));}
  for(const C of RUINS)lane=Math.min(lane,Math.hypot(x-C.x,z-C.z)-8);
  return up*Math.max(0,Math.abs(fbm(x/21,z/21))*70-6)*smoothstep(28,60,Math.hypot(x-SUMMIT_X,z-SUMMIT_Z))*smoothstep(9,24,lane)*smoothstep(50,100,Math.abs(riverD(x,z)));
}
function roughAt(x,z){const foot=lerp(1,0.35,smoothstep(1150,1310,Math.hypot(x,z)));return (fbm(x/45,z/45)*6+fbm(x/9,z/9)*1.2)*foot;}

const riverMid=table(a=>mtnShape(...polar(a,canyonR(a))));
const fordW=table(a=>Math.max(1-smoothstep(16,40,turn(a,FORD.a)*CAN.r),1-smoothstep(12,55,riverMid(a))));   // 1: gentle banks, at the ford and where the land is too low for a gorge
const canyonFloor=table(a=>Math.max(riverMid(a)-CAN.depth+fordW(a)*7,-2));   // never below the plain outside
function canyonCut(x,z,h){
  const d=Math.abs(riverD(x,z)),a=angAt(x,z),f=fordW(a);
  return Math.min(h,canyonFloor(a)+Math.max(0,d-CAN.floorHW)*lerp(2.4,0.4,f)+Math.max(0,d-50)*0.9*f);
}
// a creek running down to the canyon, where it drops as a waterfall (폭포); u and v in the frame of CASCADE
const CREEK_V0=12,CREEK_V1=140;
function creekU(v){return 7*Math.sin(v/38)*smoothstep(CREEK_V0,CREEK_V0+35,v);}   // straight where it reaches the lip
function creekD(x,z){const [u,v]=toLocal(CASCADE,x,z);return v<CREEK_V0||v>CREEK_V1?1e9:Math.abs(u-creekU(v));}
function creekCut(x,z,h){const d=creekD(x,z);return d>6?h:h-1.6*(1-smoothstep(1.8,5,d));}

// the climb runs through four belts, split half way up to the canyon, at the canyon and at the cliff band; the saddle behind the front mountain is wet again,
// and in the north, where there is no front mountain, the belts go straight down to the plain
const BANDS=['산자락 숲','젖은 골짜기','바위 비탈','능선'];
const inSaddle=(x,z)=>{const r=Math.hypot(x,z);return smoothstep(60,-120,z)*(smoothstep(490,540,r)-smoothstep(600,660,r));};
function bandAt(x,z){const r=Math.hypot(x,z),inside=smoothstep(-15,15,riverD(x,z));return 1-smoothstep(1100,1170,r)+inside*(1-smoothstep(-120,60,z)*smoothstep(700,800,r))-inSaddle(x,z)+smoothstep(-15,15,cliffD(x,z));}   // 0..3, blending at the edges
// the ruins (낡은 구조물): one of each, in the part of the mountain it belongs to, on the flattest spot found there and well apart
const RUINS=[];
for(const [b,name,a0,a1,r0,r1] of [[9,'멈춘 물레방아'],[7,'부러진 철탑'],[6,'낡은 정자'],[8,'쓰러진 장승',195,345,1150,1200],   // the ones with little choice first; angles in degrees, metres from the summit
  [11,'잊힌 무덤',150,390,1090,1170],[10,'이끼 낀 석탑',150,390,1070,1140],[0,'산속 헬스장',195,345,680,800],[12,'버려진 벙커',190,350,590,660],
  [5,'방치된 신목',190,350,490,575],[1,'오래된 약수터',10,170,500,700],[2,'돌탑 무리',0,360,30,90]]){let best=null,bs=1e9;
  for(let t=0;t<400;t++){let x,z;if(b===7||b===6)[x,z]=laneAt(CLIFF.gaps[t%2],0.2+lrand()*0.45);else if(b===9){const v=lerp(CREEK_V0+60,CREEK_V1-20,lrand());[x,z]=toWorld(CASCADE,creekU(v)+5.6,v);}
    else{const a=lerp(a0,a1,lrand())*DEG;[x,z]=polar(a,lerp(r0,r1,lrand())+(b===2?cliffR(a):0));}   // the cairns stand just below the cliff
    let s=Math.hypot(mtnShape(x+9,z)-mtnShape(x-9,z),mtnShape(x,z+9)-mtnShape(x,z-9));
    for(const o of [...RUINS,{x:0,z:110},...START_SLOTS.map(([x,z])=>({x,z}))]){const dx=Math.abs(o.x-x),dz=Math.abs(o.z-z);if(dx<300&&dz<155)s+=60-0.2*Math.max(dx,dz);}   // the names on the map must not run into each other
    const [fu,fv]=toLocal(CASCADE,x,z);if(Math.abs(riverD(x,z))<65||b!==9&&fv>-20&&fv<CREEK_V1+30&&Math.abs(fu)<45)s+=200;
    if(s<bs){bs=s;best={b,name,x,z,y:mtnShape(x,z)+cliffAdd(x,z),rot:b===9?CASCADE.rot:Math.atan2(-x,-z)+(lrand()-0.5)*1.4};}}   // facing down the mountain
  RUINS.push(best);}
function byBand(a,b){const i=Math.min(2,b|0);return lerp(a[i],a[i+1],b-i);}

// ---------------------------------------------------------------- special patches (구간)
const Z_STAIRS=0,Z_SCREE=1,Z_STEEP=2,Z_MOSS=3,Z_WIND=4,Z_FOG=5,Z_MUD=6,Z_ROCKFALL=7,Z_LOGS=8,Z_LEAF=9;
const ZONES=[
  {name:'구불구불 돌계단',     desc:'계단은 안전해요. 옆 바위 비탈은 미끄럽고 덜컹거려요'},
  {name:'너덜지대',           desc:'돌이 흘러내려요. 멈춰 있으면 아래로 미끄러져요'},
  {name:'가파른 비탈',         desc:'멈추면 뒤로 밀려 내려가요. Space로 숙이세요'},
  {name:'이끼 낀 바위',        desc:'미끄러워서 잘 멈추지도 돌지도 못해요'},
  {name:'바람 부는 억새 능선', desc:'돌풍이 불면 Q/E로 버티세요'},
  {name:'안개 낀 단풍 숲',     desc:'안개 때문에 앞이 안 보이고 나침반도 꺼져요'},
  {name:'진흙탕',             desc:'발이 푹푹 빠져 아주 느리고 뛸 수 없어요'},
  {name:'낙석 지대',           desc:'위에서 돌이 굴러와요. 맞으면 지게에서 떨어져요'},
  {name:'쓰러진 나무',         desc:'통나무를 넘을 때마다 덜컹. 천천히 넘으세요'},
  {name:'낙엽 구덩이',         desc:'짙은 자국 밑은 구덩이예요. 빠지면 휘청해요'},
];
const ZONE_COLORS=[0x6e6250,0x6e5f4c,0x7c6a52,0x4d6a3c,0xc4ad68,0x6b3d24,0x4a3a28,0x75654f,0x6a5a34,0xb5652a],ZONE_TINT=[0.8,0.85,0.45,0.75,0.55,0.6,0.8,0.7,0.35,0.75];
const PATCHES=[],patchG=makeGrid(100);
{
  // most of the mountain is special ground now: big patches first, then smaller ones fill the gaps
  // each belt has its own kinds, taken in turn
  const kinds=[[Z_LEAF,Z_LOGS],[Z_MOSS,Z_MUD,Z_FOG],[Z_SCREE,Z_ROCKFALL,Z_STAIRS],[Z_WIND,Z_STEEP]],used=[0,0,0,0];
  for(let tries=0;tries<190000&&PATCHES.length<350;tries++){
    const R=tries<93000?58+lrand()*42:30+lrand()*22,x=-1190+lrand()*2380,z=-1190+lrand()*2380,r=Math.hypot(x,z);
    if(r>1190||r<R+28||Math.abs(riverD(x,z))<R+12||Math.abs(cliffD(x,z))<R*0.85+6)continue;
    if([FORD,...BRIDGES_AT].some(f=>Math.hypot(x-f.x,z-f.z)<R+34)||RUINS.some(C=>Math.hypot(x-C.x,z-C.z)<R+24))continue;
    const [fu,fv]=toLocal(CASCADE,x,z);if(Math.abs(fu)<R+12&&fv>-20&&fv<CREEK_V1+R)continue;
    if(PATCHES.some(p=>Math.hypot(p.x-x,p.z-z)<(p.R+R)*0.86))continue;   // neighbours may touch a little
    const e=3,gx=(mtnShape(x+e,z)-mtnShape(x-e,z))/(2*e),gz=(mtnShape(x,z+e)-mtnShape(x,z-e))/(2*e),gl=Math.hypot(gx,gz)||1;
    const b=Math.round(bandAt(x,z)),ux=gl>1e-6?gx/gl:0,uz=gl>1e-6?gz/gl:1,up=[];for(let s=-1;s<=1.01;s+=0.25)up.push(mtnShape(x+ux*s*R,z+uz*s*R));
    let type=kinds[b][used[b]++%kinds[b].length];
    if(type===Z_STAIRS&&(up[8]-up[0]>1.1*R||up.some((h,i)=>i&&h-up[i-1]<0.03*R)||CLIFF.gaps.some(g=>Math.hypot(x-g.x,z-g.z)<R+30)))type=Z_SCREE;   // stairs only where the slope climbs evenly and not too steeply, and never across a cliff gap: beside the steps you slide back as fast as you climb
    gridAdd(patchG,x,z,PATCHES.length);PATCHES.push({x,z,R,type,ux,uz,lo:up[0],hi:up[8]});
  }
}
const _zi={i:-1,w:0,type:-1};
function zoneInfo(x,z,out){
  out.i=-1;out.w=0;out.type=-1;
  gridEach(patchG,x,z,i=>{const p=PATCHES[i],d=Math.hypot(x-p.x,z-p.z);
    if(d<p.R){const w=1-smoothstep(p.R*0.84,p.R,d);if(w>out.w){out.w=w;out.i=i;out.type=p.type;}}});
  return out;
}
function zoneAt(x,z){if(!(isFinite(x)&&isFinite(z))){_zi.i=-1;_zi.w=0;_zi.type=-1;return _zi;}return zoneInfo(x,z,_zi);}

const TOP=mtnShape(SUMMIT_X,SUMMIT_Z)+cliffAdd(SUMMIT_X,SUMMIT_Z);
let crag=0;   // set by terrainHeight: how much of the height is rock tower
const SM=new Float32Array(VX*VZ),SR=new Float32Array(VX*VZ);   // mtnShape and ridgeD at every second cell each way; it is smooth, so the cells between are averaged, for faster loading
for(let iz=0;iz<VZ;iz+=2)for(let ix=0;ix<VX;ix+=2){const x=X0+ix*CELL,z=Z0+iz*CELL;if(Math.hypot(x,z)<=RAD+30){SM[iz*VX+ix]=mtnShape(x,z);SR[iz*VX+ix]=ridgeD;}}
function terrainHeight(x,z,ix,iz){
  const a=(iz&~1)*VX+(ix&~1),b=ix&1?a+2:a,c=iz&1?a+2*VX:a,d=b+c-a,m=(SM[a]+SM[b]+SM[c]+SM[d])/4,rough=roughAt(x,z);ridgeD=(SR[a]+SR[b]+SR[c]+SR[d])/4;crag=cragAt(x,z,m);let h=m;
  const zi=zoneInfo(x,z,_zi);if(zi.type===Z_STAIRS)crag*=1-zi.w;
  if(zi.i>=0){
    const p=PATCHES[zi.i],w=zi.w;
    if(zi.type===Z_STEEP||zi.type===Z_STAIRS||zi.type===Z_ROCKFALL){   // the climb squeezed into a steep pitch
      const lo=p.lo,hi=p.hi;
      if(hi-lo>4){const t=clamp((m-lo)/(hi-lo),0,1),k=zi.type===Z_STEEP?3.6:3.2,tt=0.5+0.5*Math.tanh((t-0.5)*k)/Math.tanh(k/2);h+=(lo+(hi-lo)*tt-clamp(m,lo,hi))*w*(1-smoothstep(0.8,1.6,(hi-lo)/p.R));}   // a slope that is steep already stays as it is
      h+=rough;
      if(zi.type===Z_STAIRS)h+=w*(fbm(x/5.5,z/5.5)*4.2+(vnoise(x/3.4,z/3.4)-0.5)*2.2);   // broken, bouldery slope around the stairs
    }else if(zi.type===Z_SCREE)h+=rough+w*(fbm(x/6,z/6)*3.4+(vnoise(x/4.1,z/4.1)-0.5)*1.6);
    else if(zi.type===Z_MOSS||zi.type===Z_WIND)h+=rough*lerp(1,0.3,w);
    else if(zi.type===Z_MUD)h+=rough*lerp(1,0.2,w)-w*0.6+w*(vnoise(x/5,z/5)-0.5)*0.5;   // soggy hollow
    else h+=rough;
  }else h+=rough;
  h+=cliffAdd(x,z)+crag;
  for(const C of RUINS){const d=Math.hypot(x-C.x,z-C.z);if(d<30)h=lerp(C.y,h,smoothstep(8,30,d));}   // level ground
  h=canyonCut(x,z,h);h=creekCut(x,z,h);
  return lerp(TOP,h,smoothstep(8,45,Math.hypot(x-SUMMIT_X,z-SUMMIT_Z)));
}

// ---------------------------------------------------------------- heightfield
const HF=new Float32Array(VX*VZ),CRAG=new Float32Array(VX*VZ),ZT=new Int8Array(VX*VZ),ZW=new Float32Array(VX*VZ);
for(let iz=0;iz<VZ;iz++)for(let ix=0;ix<VX;ix++){
  const i=iz*VX+ix,x=X0+ix*CELL,z=Z0+iz*CELL;ZT[i]=-1;if(Math.hypot(x,z)>RAD+20)continue;HF[i]=terrainHeight(x,z,ix,iz);ZT[i]=_zi.type;ZW[i]=_zi.w;CRAG[i]=crag;
}
function onCrag(x,z){const fx=(x-X0)/CELL,fz=(z-Z0)/CELL;if(!(fx>=0&&fz>=0&&fx<SEGX&&fz<SEGZ))return false;const i=(fz|0)*VX+(fx|0);return Math.max(CRAG[i],CRAG[i+1],CRAG[i+VX],CRAG[i+VX+1])>1;}
{ // nobody may get shut in between the towers: walk back from the summit over every cell, and level the towers around any cell that is not reached
  const wall=new Uint8Array(VX*VZ),line=new Int32Array(VX*VZ),nb=[1,-1,VX,-VX],out=new Uint8Array(VX*VZ),band=new Uint8Array(VX*VZ);
  for(let i=0;i<out.length;i++){const x=X0+(i%VX)*CELL,z=Z0+((i/VX)|0)*CELL;out[i]=inMap(x,z)?0:1;band[i]=isCliffBand(x,z)?1:0;}
  for(let pass=0;pass<60;pass++){
    for(let i=0;i<wall.length;i++){if(out[i])continue;const x=X0+(i%VX)*CELL,z=Z0+((i/VX)|0)*CELL;wall[i]=band[i]||onCrag(x,z)?(slopeAt(x,z)>1.6?2:1):0;}   // 2: so steep that you only slide down it
    const seen=out.slice();let n=1,fixed=false;line[0]=Math.round((SUMMIT_Z-Z0)/CELL)*VX+Math.round((SUMMIT_X-X0)/CELL);seen[line[0]]=1;
    for(let q=0;q<n;q++){const c=line[q],cx=c%VX;for(const d of nb){const j=c+d;if(j<0||j>=seen.length||seen[j]||Math.abs(j%VX-cx)>1)continue;
      if((wall[c]||wall[j])&&HF[c]-HF[j]>0.9*CELL||(wall[c]===2||wall[j]===2)&&HF[c]>=HF[j])continue;seen[j]=1;line[n++]=j;}}
    for(let i=0;i<seen.length;i++)if(!seen[i]&&wall[i]!==2)for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){const j=i+a*VX+b;if(a*a+b*b<6&&CRAG[j]>0){HF[j]-=CRAG[j];CRAG[j]=0;fixed=true;}}
    if(!fixed)break;}
}
function sampleGrid(A,x,z){
  const fx=(x-X0)/CELL,fz=(z-Z0)/CELL;
  if(!(fx>=0&&fz>=0&&fx<SEGX&&fz<SEGZ))return 0;
  const ix=Math.floor(fx),iz=Math.floor(fz),tx=fx-ix,tz=fz-iz,i=iz*VX+ix;
  return lerp(lerp(A[i],A[i+1],tx),lerp(A[i+VX],A[i+VX+1],tx),tz);
}
function groundH(x,z){return sampleGrid(HF,x,z);}
// generic spatial grid
function makeGrid(cell){const nx=Math.ceil((X1-X0)/cell),nz=Math.ceil((Z1-Z0)/cell);return {cell,nx,nz,cells:Array.from({length:nx*nz},()=>[])};}
function gridAdd(G,x,z,item){G.cells[clamp(Math.floor((z-Z0)/G.cell),0,G.nz-1)*G.nx+clamp(Math.floor((x-X0)/G.cell),0,G.nx-1)].push(item);}
function gridEach(G,x,z,fn){
  if(!(isFinite(x)&&isFinite(z)))return;
  const bx=Math.floor((x-X0)/G.cell),bz=Math.floor((z-Z0)/G.cell);
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const cx=bx+dx,cz=bz+dz;if(cx<0||cz<0||cx>=G.nx||cz>=G.nz)continue;
    const L=G.cells[cz*G.nx+cx];for(let k=0;k<L.length;k++)if(fn(L[k])===true)return;}
}

// ---------------------------------------------------------------- winding stone stairs
const TREAD=0.62,STEPS=[],STAIR_STARTS=[];
{
  for(const p of PATCHES){
    if(p.type!==Z_STAIRS)continue;
    const vx=-p.uz,vz=p.ux,span=p.R-6,first=STEPS.length,pts=[];
    for(let k=0;k<=600;k++){const u=k/600,s=lerp(-span,span,u),lat=9*Math.sin(u*Math.PI*3.5)+3*Math.sin(u*Math.PI*9);pts.push([p.x+p.ux*s+vx*lat,p.z+p.uz*s+vz*lat]);}
    let acc=0,next=0;
    for(let k=1;k<pts.length;k++){const [x0,z0]=pts[k-1],[x1,z1]=pts[k],seg=Math.hypot(x1-x0,z1-z0);if(seg<1e-6)continue;
      while(acc+seg>=next){const t=(next-acc)/seg;STEPS.push({x:lerp(x0,x1,t),z:lerp(z0,z1,t),top:0,dx:(x1-x0)/seg,dz:(z1-z0)/seg});next+=TREAD;}acc+=seg;}
    const last=STEPS.length;
    for(let k=first;k<last;k++){let sum=0,n=0;for(let j=Math.max(first,k-4);j<=Math.min(last-1,k+4);j++){sum+=groundH(STEPS[j].x,STEPS[j].z);n++;}STEPS[k].top=sum/n+0.12;}
    for(let k=first+1;k<last;k++)STEPS[k].top=Math.max(STEPS[k].top,STEPS[k-1].top);
    if(last>first)STAIR_STARTS.push(first);
  }
  // carve a bench under the stairs so every step stands ~40 cm proud of the ground. Each ground
  // point takes the height of its NEAREST step (doing it step by step let later, higher steps
  // overwrite earlier ones), and the bench is wide enough that a cross-slope can't bury the edges.
  const near=makeGrid(6);STEPS.forEach((st,k)=>gridAdd(near,st.x,st.z,k));
  const touched=new Set();
  for(const st of STEPS){const ix0=Math.round((st.x-X0)/CELL),iz0=Math.round((st.z-Z0)/CELL);
    for(let iz=iz0-2;iz<=iz0+2;iz++)for(let ix=ix0-2;ix<=ix0+2;ix++)if(ix>=0&&iz>=0&&ix<=SEGX&&iz<=SEGZ)touched.add(iz*VX+ix);}
  for(const i of touched){
    const x=X0+(i%VX)*CELL,z=Z0+((i/VX)|0)*CELL;let bd=1e9;const cand=[];
    gridEach(near,x,z,k=>{const d=Math.hypot(x-STEPS[k].x,z-STEPS[k].z);if(d<5){cand.push([d,STEPS[k].top]);if(d<bd)bd=d;}});
    let bt=1e9;for(const [d,t] of cand)if(d<bd+1.3)bt=Math.min(bt,t);   // the lowest of the closest steps, so no step's edge gets covered
    const w=1-smoothstep(1.9,4.0,bd);if(w>0&&bt<1e8)HF[i]=lerp(HF[i],bt-0.45,w);
  }
}
const stepGrid=makeGrid(6);STEPS.forEach((st,k)=>gridAdd(stepGrid,st.x,st.z,k));
function stepAt(x,z){let best=-1,bd=1e9;
  gridEach(stepGrid,x,z,k=>{const st=STEPS[k],ox=x-st.x,oz=z-st.z,al=Math.abs(ox*st.dx+oz*st.dz),lat=Math.abs(-ox*st.dz+oz*st.dx);
    if(al<TREAD*0.55&&lat<1.25){const d=al+lat*0.1;if(d<bd){bd=d;best=k;}}});
  return best;}

// ---------------------------------------------------------------- swaying rope bridge (흔들다리)
const BRIDGE_KINDS={
  rope: {name:'흔들다리',   desc:'천천히, Q/E로 버티며 건너세요',     toast:'흔들다리 · 뛰면 크게 흔들려요',          half:1.05,rail:0.9, sag:1.8},
  log:  {name:'외나무다리', desc:'가운데로! 떨어지면 계곡 아래예요',  toast:'외나무다리 · A/D로 가운데를 지키세요',    half:0.5, rail:0,   sag:0.4},
  stone:{name:'돌다리',     desc:'흔들리지 않는 튼튼한 다리예요',      toast:'돌다리 · 흔들림 없이 건너요',             half:1.6, rail:1.35,sag:-1.4},
};
// each bridge spans exactly from rim to rim (where the gorge wall meets the slope), plus a little
function rimDist(f,side){for(let d=CAN.floorHW+1;d<70;d+=0.5)if(slopeAt(...toWorld(f,0,side*d))<0.9&&slopeAt(...toWorld(f,0,side*(d+1)))<0.9)return d;return 30;}
const BRIDGES=BRIDGES_AT.map(f=>{const b={...f,K:BRIDGE_KINDS[f.kind],v0:-rimDist(f,-1)-2.5,v1:rimDist(f,1)+2.5,ang:0,vel:0,bob:0,group:null,pivotY:0};
  b.y0=groundH(...toWorld(b,0,b.v0))+0.2;b.y1=groundH(...toWorld(b,0,b.v1))+0.2;b.pivotY=Math.max(b.y0,b.y1)+2.5;return b;});
function bridgeDeck(b,v){const t=clamp((v-b.v0)/(b.v1-b.v0),0,1);return lerp(b.y0,b.y1,t)-b.K.sag*4*t*(1-t)+b.bob*4*t*(1-t);}   // v: how far along the bridge, from its middle
// the bridge under (x,z), or null; yHint keeps things down in the canyon from snapping up onto it
// a rope bridge is tied down at both ends and swings in the middle: at swing b.ang the deck's
// centre line moves sideways by up to ~1.4 m mid-span (none at the ends) and the deck tilts.
// These give the swung deck's centre line, tilt and height at (x,z); the planks follow the same.
const ROPE_SWING=5;
function bridgeSpanU(b,v){const t=clamp((v-b.v0)/(b.v1-b.v0),0,1);return 4*t*(1-t);}
function bridgeU(b,v){return b.kind==='rope'?ROPE_SWING*Math.sin(b.ang)*bridgeSpanU(b,v):0;}
function bridgeRoll(b,v){return b.kind==='rope'?b.ang*0.8*bridgeSpanU(b,v):0;}
function deckAt(b,x,z){const [u,v]=toLocal(b,x,z);return bridgeDeck(b,v)+(u-bridgeU(b,v))*Math.sin(bridgeRoll(b,v));}
function bridgeAt(x,z,y){for(const b of BRIDGES){if(Math.abs(x-b.x)>80||Math.abs(z-b.z)>80)continue;const [u,v]=toLocal(b,x,z);
  if(v>b.v0-0.5&&v<b.v1+0.5&&Math.abs(u-bridgeU(b,v))<b.K.half+0.35&&(y===undefined||y>deckAt(b,x,z)-3))return b;}return null;}
function sideways(b,o,du){o.x+=du*b.cos;o.z-=du*b.sin;}   // shift o across the bridge
function onBridge(x,z,y){return !!bridgeAt(x,z,y);}
// walking surface: ground, a stair step, or the bridge deck (yHint keeps things under the bridge on the ground)
function surfaceH(x,z,yHint){
  const g=groundH(x,z);
  const br=bridgeAt(x,z,yHint);if(br)return Math.max(g,deckAt(br,x,z));
  const k=stepAt(x,z);return k>=0?Math.max(g,STEPS[k].top):g;
}
// the same for the walker, but stairs are a ramp through the middle of each tread, so you glide up instead of hopping
function walkH(x,z,yHint){
  const k=stepAt(x,z);if(k<0||bridgeAt(x,z,yHint))return surfaceH(x,z,yHint);
  const s=STEPS[k],al=(x-s.x)*s.dx+(z-s.z)*s.dz,n=STEPS[k+(al>0?1:-1)],joined=n&&Math.hypot(n.x-s.x,n.z-s.z)<1;
  return Math.max(groundH(x,z),joined?lerp(s.top,n.top,Math.abs(al)/TREAD):s.top);}
// only the real barriers count as cliffs: the canyon walls (except the ford), the cliff band
// (except its gaps) and the rock towers. Elsewhere a steep spot just slows you down; it never stops you or throws you off.
function isCliffBand(x,z){return Math.abs(riverD(x,z))<45&&fordW(angAt(x,z))<0.5||Math.abs(cliffD(x,z))<8&&cliffGap(x,z)<0.5;}
function isCliffFeature(x,z){return isCliffBand(x,z)||onCrag(x,z);}
function inWater(x,z,y){return Math.abs(riverD(x,z))<CAN.floorHW+0.5&&y<canyonFloor(angAt(x,z))+1.2;}

const _n=new THREE.Vector3();
function groundN(x,z,out){const e=0.5;out.set(groundH(x-e,z)-groundH(x+e,z),2*e,groundH(x,z-e)-groundH(x,z+e)).normalize();return out;}
function slopeAt(x,z){const e=0.6;return Math.hypot(groundH(x+e,z)-groundH(x-e,z),groundH(x,z+e)-groundH(x,z-e))/(2*e);}
function downhill(x,z,out){const e=0.8,gx=groundH(x+e,z)-groundH(x-e,z),gz=groundH(x,z+e)-groundH(x,z-e),l=Math.hypot(gx,gz)||1;out.x=-gx/l;out.z=-gz/l;return out;}

// ---------------------------------------------------------------- renderer / scene
const canvas=$('game');
let renderer;
try{renderer=new THREE.WebGLRenderer({canvas,antialias:(window.devicePixelRatio||1)<1.5,powerPreference:'high-performance'});}
catch(err){showError('이 브라우저에서 3D 그래픽(WebGL)을 켤 수 없어요','브라우저 설정에서 "하드웨어 가속 사용"을 켜고 다시 실행해 주세요. Chrome: 설정 → 시스템.');return;}
let pixelRatio=Math.min(window.devicePixelRatio||1,1.5);
renderer.setPixelRatio(pixelRatio);
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();showError('그래픽이 잠시 멈췄어요','자동으로 복구하는 중이에요. 계속 검은 화면이면 새로고침해 주세요.');},false);
canvas.addEventListener('webglcontextrestored',()=>{const b=document.getElementById('errorBox');if(b)b.hidden=true;},false);
renderer.setSize(innerWidth,innerHeight,false);
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;
const scene=new THREE.Scene();
const FOG=0x929c9e,FOG_MIST=0xa0a7a7,FOG_NEAR=2,FOG_FAR=1800;   // the summit shows from the front mountain; clear air under a grey sky; real fog only in the misty forest and when DRIFT rolls in
// one colour grade for every material: drained, slightly blue, applied before the fog is mixed in
THREE.ShaderChunk.fog_fragment='gl_FragColor.rgb=mix(vec3(dot(gl_FragColor.rgb,vec3(.3,.59,.11))),gl_FragColor.rgb,.58)*vec3(.95,1.,1.05);\n'+THREE.ShaderChunk.fog_fragment;
scene.background=new THREE.Color(FOG);
scene.fog=new THREE.Fog(FOG,FOG_NEAR,FOG_FAR);
const camera=new THREE.PerspectiveCamera(58,innerWidth/innerHeight,0.05,5200);

scene.add(new THREE.HemisphereLight(0xd3dde2,0x56544e,0.92));
const sun=new THREE.DirectionalLight(0xd9e2e6,0.5);
sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
const sc=sun.shadow.camera;sc.left=-34;sc.right=34;sc.top=34;sc.bottom=-34;sc.near=1;sc.far=260;
sun.shadow.bias=-0.0008;
scene.add(sun);scene.add(sun.target);
const SUN_OFF=new THREE.Vector3(-70,95,55);

{ // sky dome
  // clouds.jpg: upper half = cloud colour, lower half = its opacity (from the redwood forest scene)
  const sky=new THREE.Mesh(new THREE.SphereGeometry(3000,32,16),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,uniforms:{t:{value:null},on:{value:0},f:{value:scene.fog.color},m:{value:0}},
    vertexShader:'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform sampler2D t;uniform float on,m;uniform vec3 f;varying vec3 d;void main(){vec3 v=normalize(d);float h=clamp(v.y,0.,1.);vec3 c=mix(f,vec3(.42,.47,.50),smoothstep(.05,.7,h));if(on>.5&&h>.004){vec2 u=vec2(atan(v.z,v.x)/6.2831853+.25,asin(h)/1.5707963);float a=texture2D(t,vec2(u.x,u.y*.5)).r,w=smoothstep(.06,.4,h);a*=w;vec3 k=texture2D(t,vec2(u.x,.5+u.y*.5)).rgb;c=mix(c,vec3(.34,.38,.41)+.36*dot(pow(k,vec3(.6)),vec3(.333)),a*.8);}gl_FragColor=vec4(mix(c,f,m*(1.-.45*h)),1.);}'}));   // m: how deep in the fog the view is
  sky.frustumCulled=false;sky.onBeforeRender=(r,s,cam)=>{sky.material.uniforms.m.value=1-smoothstep(95,FOG_FAR,scene.fog.far);sky.material.uniformsNeedUpdate=true;sky.matrixWorld.setPosition(cam.position);};scene.add(sky);   // centred on the camera, or its far side falls behind the far plane
  new THREE.TextureLoader().load('models/clouds.jpg',x=>{x.wrapS=THREE.RepeatWrapping;x.generateMipmaps=false;x.minFilter=THREE.LinearFilter;sky.material.uniforms.t.value=x;sky.material.uniforms.on.value=1;},undefined,e=>console.warn('clouds.jpg',e));
}
function lam(c,o){const opts=Object.assign({color:c},o||{});delete opts.flatShading;return new THREE.MeshLambertMaterial(opts);} // r128 Lambert has no flatShading

const uRock={value:new THREE.DataTexture(new Uint8Array([128,128,128,255]),1,1)};uRock.value.needsUpdate=true;   // plain grey until rock.jpg arrives
const uMoss={value:new THREE.DataTexture(new Uint8Array([90,110,60,255]),1,1)};uMoss.value.needsUpdate=true;
new THREE.TextureLoader().load('models/moss.jpg',tx=>{tx.wrapS=tx.wrapT=THREE.RepeatWrapping;uMoss.value=tx;},undefined,e=>console.warn('moss.jpg',e));
const treeShade=new Float32Array(VX*VZ),uEye={value:new THREE.Vector3()};
{ // terrain
  const g=new THREE.PlaneGeometry(X1-X0,Z1-Z0,SEGX,SEGZ);g.rotateX(-Math.PI/2);g.translate((X0+X1)/2,0,(Z0+Z1)/2);
  const pos=g.attributes.position,cols=new Float32Array(pos.count*3),mat=new Float32Array(pos.count*3);   // mat: how much bare rock, open soil and moss shows through the fallen leaves
  const cMossy=new THREE.Color(0x3f4a30),cStone=new THREE.Color(0x7b6a53),cDry=new THREE.Color(0x8a7650);
  const cG1=new THREE.Color(0x6f5240),cG2=new THREE.Color(0x85664e),cG3=new THREE.Color(0x4a5232),cRock=new THREE.Color(0x8a8070),cWet=new THREE.Color(0x5b5a4c),c=new THREE.Color();
  const tints=ZONE_COLORS.map(h=>new THREE.Color(h)),cScree=new THREE.Color(0x85755c);const cDirt=new THREE.Color(0x4f3b2f);
  {const I=g.index.array;let n=0;for(let k=0;k<I.length;k+=3)if(Math.hypot(pos.getX(I[k]),pos.getZ(I[k]))<RAD+16){I[n++]=I[k];I[n++]=I[k+1];I[n++]=I[k+2];}g.setIndex(new THREE.BufferAttribute(I.slice(0,n),1));}   // a round mountain on a square grid: drop the corners
  for(let iz=0;iz<VZ;iz++)for(let ix=0;ix<VX;ix++){
    const i=iz*VX+ix,x=X0+ix*CELL,z=Z0+iz*CELL;
    // after rotateX(-90°) PlaneGeometry row iz sits at z=Z0+iz*CELL, so vertex i matches HF[i]
    const vi=i;pos.setY(vi,HF[i]);
    const hx=HF[iz*VX+Math.min(ix+1,SEGX)]-HF[iz*VX+Math.max(ix-1,0)],hz=HF[Math.min(iz+1,SEGZ)*VX+ix]-HF[Math.max(iz-1,0)*VX+ix];
    const slope=Math.hypot(hx,hz)/(2*CELL);
    const n1=vnoise(x/14,z/14),n2=vnoise(x/5+40,z/5+40);
    c.copy(cG1).lerp(cG2,n1).lerp(cG3,n2*0.45);
    const b=bandAt(x,z),stony=Math.max(0,1-Math.abs(b-2));
    c.lerp(cMossy,Math.max(0,1-Math.abs(b-1))*0.6).lerp(cStone,stony*0.6).lerp(cDry,Math.max(0,b-2)*0.55);
    // leaves gather in the hollows; ribs are blown and washed down to soil and rock
    const at=(a,e)=>HF[clamp(iz+e,0,SEGZ)*VX+clamp(ix+a,0,SEGX)],rib=clamp((HF[i]-(at(4,0)+at(-4,0)+at(0,4)+at(0,-4))/4)*0.35,-0.5,0.5),own=ZT[i]>=0?1-ZW[i]:1;
    mat[vi*3]=Math.max((0.05+0.2*Math.max(stony,Math.min(1,b/2)*0.6)+rib*0.45)*own,smoothstep(1.0,1.8,slope),smoothstep(1,4,CRAG[i]),ZT[i]===Z_SCREE||ZT[i]===Z_ROCKFALL?ZW[i]*0.5:0);
    mat[vi*3+1]=clamp(0.33+0.17*stony+0.1*Math.max(0,b-2)+rib*0.6+0.3*smoothstep(0.45,1,slope),0,1)*(own*0.8+0.2);
    mat[vi*3+2]=Math.max((0.12+0.18*Math.max(0,1-Math.abs(b-1))-0.1*Math.max(0,b-1.5)-rib*0.25)*own,ZT[i]===Z_MOSS?ZW[i]*0.6:0);
    if(ZT[i]>=0){c.lerp(tints[ZT[i]],ZW[i]*ZONE_TINT[ZT[i]]*(0.75+0.5*n2));if(ZT[i]===Z_SCREE)c.lerp(cScree,ZW[i]*hash2(ix,iz)*0.55);}
    c.lerp(cDirt,smoothstep(0.55,0.8,vnoise(x/9+90,z/9+90))*0.6);   // damp, darker patches on the forest floor
    if(Math.abs(riverD(x,z))<CAN.floorHW+3)c.lerp(cWet,0.6);
    c.lerp(cRock,smoothstep(H*0.75,H*1.05,HF[i])*0.4);
    cols[vi*3]=c.r;cols[vi*3+1]=c.g;cols[vi*3+2]=c.b;
  }
  g.setAttribute('color',new THREE.BufferAttribute(cols,3));g.computeVertexNormals();
  const terrain=new THREE.Mesh(g,lam(0xffffff,{vertexColors:true}));terrain.receiveShadow=true;scene.add(terrain);
  // real shadows only reach ~34 m: beyond that the ground under trees is darkened by how many stand there (filled in where the trees are placed)
  g.setAttribute('shade',new THREE.BufferAttribute(treeShade,1));g.setAttribute('mat',new THREE.BufferAttribute(mat,3));
  terrain.material.onBeforeCompile=s=>{s.uniforms.uEye=uEye;s.uniforms.uRock=uRock;s.uniforms.uMoss=uMoss;s.vertexShader='uniform vec3 uEye;attribute float shade;attribute vec3 mat;varying float vShade,vCanopy;varying vec3 vMat,vW,vN;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvMat=mat;vW=position;vN=normal;vShade=1.-0.5*min(shade,1.)*smoothstep(24.,36.,distance(position.xz,uEye.xz));vCanopy=.88*min(shade*1.6,1.)*smoothstep(90.,300.,distance(position.xz,uEye.xz));');   // far slopes are painted with treetops, so they look wooded where the trees themselves are thinned out
    // fallen leaves with soil, moss and bedrock showing through in ragged patches; rock is projected from three sides, so steep faces are not smeared
    s.fragmentShader='varying float vShade,vCanopy;varying vec3 vMat,vW,vN;uniform sampler2D uRock,uMoss;\nvec3 tri(vec3 p,vec3 a){return texture2D(uRock,p.xz).rgb*a.y+texture2D(uRock,p.xy).rgb*a.z+texture2D(uRock,p.zy).rgb*a.x;}\n'+s.fragmentShader.replace('#include <map_fragment>',`#ifdef USE_MAP
      float far=smoothstep(8.,45.,gl_FragCoord.z/gl_FragCoord.w);
      vec3 a=pow(abs(vN),vec3(4.));a/=a.x+a.y+a.z;
      vec2 n1=texture2D(uRock,vW.xz*.017).rg-.5,n2=texture2D(uRock,vW.zx*.071+.3).rg-.5,n3=texture2D(uRock,vW.xz*.31).rg-.5;
      float e1=n1.x*2.2+n2.x*1.7+n3.x*.9,e2=n2.y*2.2-n1.y*1.7+n3.y*.9,e3=n1.x*-1.7+n2.y*2.+n3.x*1.2;
      vec3 leaf=mix(texture2D(map,vUv).rgb,texture2D(map,vUv.yx*.21).rgb,.55*far),grit=texture2D(uRock,vW.xz*1.9).rgb;
      vec3 rock=mix(tri(vW*.55,a),tri(vW*.09,a),.35+.35*far);
      float dry=smoothstep(.2,.6,vMat.x);
      vec3 col=leaf*vColor;
      float kS=smoothstep(.43,.62,vMat.y+e2+(leaf.g-.5)*.5)*step(.01,vMat.y);
      vec3 soil=mix(vColor,mix(vec3(.27,.2,.145),vec3(.45,.365,.265),dry),.75)*mix(.35+1.3*grit.g,1.,.35);
      col=mix(col,soil*.5,kS*.85);
      float kM=smoothstep(.42,.62,vMat.z+e3+(leaf.r-.5)*.4)*step(.01,vMat.z);
      col=mix(col,texture2D(uMoss,vW.xz*.7).rgb*mix(vec3(.62,.62,.42),vec3(.47,.46,.3),far),kM*.72);
      float kR=smoothstep(.46,.56,vMat.x+e1*(1.-smoothstep(.75,1.,vMat.x)))*step(.01,vMat.x);
      vec3 stone=rock*mix(vec3(.39,.38,.35),vec3(.49,.45,.39),smoothstep(-.12,.12,n2.x));
      stone=mix(stone,texture2D(uMoss,vW.xz*.9).rgb*vec3(.5,.56,.36),.75*smoothstep(.05,.2,vMat.z+e3-.35)*a.y);   // moss on its flat tops
      col=mix(col,stone,kR);
      col*=1.-.38*(kR*(1.-kR)*4.)-.12*(kS*(1.-kS)*4.);   // a shadow line where one lies over the other
      diffuseColor.rgb*=col;
      #else
      diffuseColor.rgb*=vColor;
      #endif`).replace('#include <color_fragment>','diffuseColor.rgb=mix(diffuseColor.rgb*vShade,vec3(.17,.24,.13),vCanopy);');};
  // pine needles and oak leaves, normalised to mean 0.5, so colour x2 keeps the zone tints
  new THREE.TextureLoader().load('models/ground.jpg',tx=>{tx.wrapS=tx.wrapT=THREE.RepeatWrapping;tx.repeat.set((X1-X0)/4,(Z1-Z0)/4);tx.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    terrain.material.map=tx;terrain.material.color.setScalar(2);terrain.material.needsUpdate=true;},undefined,e=>console.warn('ground.jpg',e));
  const out=new THREE.Mesh(new THREE.PlaneGeometry(9000,9000),lam(0x4a5a42));out.rotation.x=-Math.PI/2;out.position.set(0,-3,0);scene.add(out);
}

const dummy=new THREE.Object3D(),farChunks=[];   // farChunks: whatever is not drawn beyond userData.far metres from its ball
function instMesh(geo,mat,list,fn,shadow){const m=new THREE.InstancedMesh(geo,mat,Math.max(1,list.length));m.count=list.length;m.castShadow=shadow!==false;m.receiveShadow=true;const c=new THREE.Color();
  list.forEach((t,i)=>{fn(t,dummy,c);dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);m.setColorAt(i,c);});m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;scene.add(m);return m;}

// stone steps
// stone for steps, normalised to mean 0.5 so colour x2 keeps each stone's tint
const rockMat=lam(0xffffff);new THREE.TextureLoader().load('models/rock.jpg',tx=>{tx.wrapS=tx.wrapT=THREE.RepeatWrapping;rockMat.map=uRock.value=tx;rockMat.color.setScalar(2);rockMat.needsUpdate=true;},undefined,e=>console.warn('rock.jpg',e));
instMesh(new THREE.BoxGeometry(1,1,1),rockMat,STEPS,(st,d,c)=>{const k=STEPS.indexOf(st);
  let low=st.top;for(const a of [-1.2,0,1.2])for(const b of [-0.35,0.35])low=Math.min(low,groundH(st.x-st.dz*a+st.dx*b,st.z+st.dx*a+st.dz*b));
  const hgt=Math.max(0.95,st.top-low+0.35);   // reach down to the ground so no step floats
  d.position.set(st.x,st.top-hgt/2,st.z);d.rotation.set(0,Math.atan2(st.dx,st.dz)+(hash2(k,3)-0.5)*0.08,0);d.scale.set(2.3+hash2(k,5)*0.3,hgt,TREAD+0.05);const v=0.5+hash2(k,9)*0.12;c.setRGB(v+0.02,v,v-0.04);});

// water: the river on the canyon floor, the creek, and the waterfall
// where the inner canyon wall meets the slope above it (the lip the creek spills over)
const lipV=(()=>{const s=v=>slopeAt(...toWorld(CASCADE,0,v));let v=CAN.floorHW+1;for(;v<60;v+=0.5)if(s(v+0.6)<1.1&&s(v+1.6)<1.1)break;return v;})();
const waterMat=new THREE.MeshLambertMaterial({color:0x5d7078,transparent:true,opacity:0.86});
function ribbon(points,width,mat){ // points: [{x,y,z,tx,tz}]
  const pos=[],idx=[];points.forEach((p,i)=>{const nx=-p.tz,nz=p.tx;pos.push(p.x+nx*width,p.y,p.z+nz*width,p.x-nx*width,p.y,p.z-nz*width);if(i>0){const a=(i-1)*2;idx.push(a,a+2,a+1,a+1,a+2,a+3);}});
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setIndex(idx);g.computeVertexNormals();
  const m=new THREE.Mesh(g,mat);m.receiveShadow=true;scene.add(m);return m;}
{
  const pts=[],along=(p,q)=>{const l=Math.hypot(q[0]-p[0],q[1]-p[1]);return {x:p[0],z:p[1],tx:(q[0]-p[0])/l,tz:(q[1]-p[1])/l};},at=a=>polar(a,canyonR(a));
  for(let a=Math.PI/2+0.2;a<Math.PI*2.5-0.2;a+=0.005)if(canyonR(a)<RAD+16)pts.push({...along(at(a),at(a+0.002)),y:canyonFloor(a)+0.45});
  const river=ribbon(pts,CAN.floorHW-0.4,waterMat);river.material.side=THREE.DoubleSide;
  const cp=[],bed=v=>toWorld(CASCADE,creekU(v),v);for(let v=lipV+0.5;v<=CREEK_V1;v+=3){const p=along(bed(v),bed(v+1));cp.push({...p,y:groundH(p.x,p.z)+0.25});}
  ribbon(cp,1.5,waterMat).material.side=THREE.DoubleSide;
  // stepping stones across the ford
  const stones=[];for(let k=-4;k<=4;k++){const [x,z]=toWorld(FORD,(hash2(k,7)-0.5)*1.2,k*1.15);stones.push({x,z,y:canyonFloor(FORD.a)+0.5});}
  instMesh(new THREE.CylinderGeometry(0.55,0.65,0.5,7),lam(0x8d877b),stones,(s,d,c)=>{d.position.set(s.x,s.y,s.z);d.rotation.set(0,s.x,0);d.scale.setScalar(1);c.setHex(0x8d877b);});
}
let fallTex=null,fallTex2=null;const WF={};
function softTex(inner,outer){const cv=document.createElement('canvas');cv.width=cv.height=128;const g=cv.getContext('2d');const gr=g.createRadialGradient(64,64,4,64,64,62);gr.addColorStop(0,inner);gr.addColorStop(1,outer);g.fillStyle=gr;g.fillRect(0,0,128,128);return new THREE.CanvasTexture(cv);}
{
  // built in the frame of CASCADE: x across the fall, z up towards the summit
  const vLip=lipV+2.5,vBot=CAN.floorHW-0.8,floorY=canyonFloor(CASCADE.a)+0.45,gh=(u,v)=>groundH(...toWorld(CASCADE,u,v)),yTop=gh(0,vLip),fall=new THREE.Group();
  fall.position.set(CASCADE.x,0,CASCADE.z);fall.rotation.y=CASCADE.rot;scene.add(fall);[WF.x,WF.z]=toWorld(CASCADE,0,vBot);WF.yBot=floorY;
  // streaky falling-water texture (transparent between the streaks so the sheet looks layered)
  const cv=document.createElement('canvas');cv.width=128;cv.height=256;const g=cv.getContext('2d');
  g.fillStyle='rgba(185,222,240,0.55)';g.fillRect(0,0,128,256);
  for(let i=0;i<90;i++){const x=Math.random()*128,w=1+Math.random()*4,y=Math.random()*256,h=30+Math.random()*120,al=0.35+Math.random()*0.6;
    const gr=g.createLinearGradient(0,y,0,y+h);gr.addColorStop(0,'rgba(255,255,255,0)');gr.addColorStop(0.5,'rgba(255,255,255,'+al+')');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(x,y,w,h);g.fillRect(x,y-256,w,h);}
  fallTex=new THREE.CanvasTexture(cv);fallTex.wrapS=fallTex.wrapT=THREE.RepeatWrapping;
  fallTex2=fallTex.clone();fallTex2.needsUpdate=true;fallTex2.wrapS=fallTex2.wrapT=THREE.RepeatWrapping;fallTex2.repeat.set(1.6,1);
  // rows from the lip down the rock face to the river; the sheet bows a little away from the wall
  function sheet(lift,widthScale,tex,opacity){
    const N=30,C=6,pos=[],uv=[],idx=[];let acc=0,py=0,pz=0;
    for(let r=0;r<=N;r++){
      const t=r/N,z=lerp(vLip,vBot,t),bow=Math.sin(Math.PI*Math.min(1,t*1.15))*0.9*(1-t*0.3);
      const half=lerp(1.5,3.4,Math.pow(t,0.8))*widthScale;
      let yc=Math.max(gh(0,z),floorY)+lift+bow*0.5;if(r===N)yc=floorY+0.05;
      const zz=z-bow*1.1-lift;
      if(r>0)acc+=Math.hypot(yc-py,zz-pz);py=yc;pz=zz;
      for(let c=0;c<=C;c++){const u=c/C,x=(u-0.5)*2*half;pos.push(x,Math.max(yc,gh(x,z)+lift),zz);uv.push(u,acc/6);}
      if(r>0)for(let c=0;c<C;c++){const a0=(r-1)*(C+1)+c,b0=r*(C+1)+c;idx.push(a0,b0,a0+1,a0+1,b0,b0+1);}
    }
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(idx);
    const m=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:tex,transparent:true,opacity,side:THREE.DoubleSide,depthWrite:false}));fall.add(m);return m;
  }
  sheet(0.35,1.0,fallTex,0.95);
  sheet(0.75,0.85,fallTex2,0.6);
  // white water where the creek tips over the lip
  const lip=new THREE.Mesh(new THREE.PlaneGeometry(3.4,2.2),new THREE.MeshBasicMaterial({map:softTex('rgba(255,255,255,0.95)','rgba(255,255,255,0)'),transparent:true,depthWrite:false}));
  lip.rotation.x=-Math.PI/2;lip.position.set(0,yTop+0.35,vLip+0.6);fall.add(lip);
  // foam pool on the river
  const foam=new THREE.Mesh(new THREE.CircleGeometry(5.5,24),new THREE.MeshBasicMaterial({map:softTex('rgba(255,255,255,0.9)','rgba(255,255,255,0)'),transparent:true,depthWrite:false}));
  foam.rotation.x=-Math.PI/2;foam.position.set(0,floorY+0.08,vBot-1.2);fall.add(foam);WF.foam=foam;
  // soft drifting spray
  const mistTex=softTex('rgba(255,255,255,0.55)','rgba(255,255,255,0)');
  WF.mist=[];for(let k=0;k<8;k++){const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:mistTex,transparent:true,opacity:0.5,depthWrite:false}));
    sp.userData.base=5+hash2(k,4)*4;sp.userData.y=floorY+1.2+hash2(k,6)*2.5;sp.position.set((hash2(k,2)-0.5)*7,sp.userData.y,vBot-1-hash2(k,1)*3.5);sp.scale.setScalar(sp.userData.base);fall.add(sp);WF.mist.push(sp);}
}

// bridges: rope bridges hang from a pivot above the deck so they can swing sideways
for(const br of BRIDGES){
  const wood=lam(0x8a6038),dark=lam(0x5a3a20),own=new THREE.Group();own.position.set(br.x,0,br.z);own.rotation.y=br.rot;scene.add(own);own.userData={ball:new THREE.Sphere(new THREE.Vector3(br.x,br.y0,br.z),30),far:450};farChunks.push(own);   // x across the bridge, z along it
  if(br.kind==='rope'){
    const g=new THREE.Group(),pivotY=br.pivotY;g.position.y=pivotY;own.add(g);br.group=g;
    const ropeMat=lam(0x5a4630);
    const part=(m,x,y,z,above)=>{m.position.set(x,y,z);m.userData={bx:x,by:y,z,above};g.add(m);};
    for(let z=br.v0;z<=br.v1;z+=0.55){const p=new THREE.Mesh(new THREE.BoxGeometry(2.1,0.08,0.42),wood);p.castShadow=true;p.receiveShadow=true;part(p,(hash2(z*10|0,1)-0.5)*0.06,bridgeDeck(br,z)-0.04-pivotY,z,-0.04);}
    for(const sx of [-1.05,1.05])for(let z=br.v0;z<br.v1;z+=1.5){const a=bridgeDeck(br,z)+1.0-pivotY,b=bridgeDeck(br,z+1.5)+1.0-pivotY,len=Math.hypot(1.5,b-a);
      const r=new THREE.Mesh(new THREE.CylinderGeometry(0.03,0.03,len,4),ropeMat);r.rotation.x=Math.atan2(1.5,b-a);part(r,sx,(a+b)/2,z+0.75,1.0);
      const v=new THREE.Mesh(new THREE.CylinderGeometry(0.015,0.015,1.0,3),ropeMat);part(v,sx,a-0.5,z,0.5);}
    for(const [z,y] of [[br.v0,br.y0],[br.v1,br.y1]])for(const sx of [-1.2,1.2]){const post=new THREE.Mesh(new THREE.CylinderGeometry(0.12,0.14,2.4,6),dark);post.position.set(sx,y+1.0,z);post.castShadow=true;own.add(post);}
  }else if(br.kind==='log'){
    // one fallen trunk across the gap, bark side up, with a few broken branch stubs
    const N=8;for(let k=0;k<N;k++){const za=lerp(br.v0-1.5,br.v1+1.5,k/N),zb=lerp(br.v0-1.5,br.v1+1.5,(k+1)/N),ya=bridgeDeck(br,za)-0.38,yb=bridgeDeck(br,zb)-0.38,len=Math.hypot(zb-za,yb-ya);
      const seg=new THREE.Mesh(new THREE.CylinderGeometry(0.42,0.46,len+0.05,9),lam(0x6b4a2b));seg.position.set(0,(ya+yb)/2,(za+zb)/2);seg.rotation.x=Math.atan2(zb-za,yb-ya);seg.castShadow=true;seg.receiveShadow=true;own.add(seg);}
    for(let k=0;k<5;k++){const z=lerp(br.v0+3,br.v1-3,hash2(k,11)),side=k%2?1:-1,st=new THREE.Mesh(new THREE.CylinderGeometry(0.06,0.09,0.7,5),dark);st.position.set(side*0.45,bridgeDeck(br,z)-0.2,z);st.rotation.z=side*1.1;own.add(st);}
    { // the torn-up root plate sits off to one side of the far end, out of the way
      const ball=new THREE.Mesh(new THREE.DodecahedronGeometry(1.0,0),lam(0x5b3f25));ball.position.set(1.5,br.y1+0.3,br.v1+2.5);ball.scale.set(1,0.8,0.45);ball.castShadow=true;own.add(ball);}
  }else{
    // arched stone bridge with low parapets and two piers down to the river
    const stone=lam(0x9a948a),stone2=lam(0x86807a);
    for(let z=br.v0-1;z<=br.v1+1;z+=0.85){const y=bridgeDeck(br,z),slab=new THREE.Mesh(new THREE.BoxGeometry(3.3,0.55,0.88),hash2(z*7|0,2)>0.5?stone:stone2);slab.position.set(0,y-0.28,z);slab.castShadow=true;slab.receiveShadow=true;own.add(slab);
      for(const sx of [-1.55,1.55]){const w=new THREE.Mesh(new THREE.BoxGeometry(0.32,0.65,0.86),stone2);w.position.set(sx,y+0.3,z);w.castShadow=true;own.add(w);}}
    for(const u of [0.34,0.66]){const z=lerp(br.v0,br.v1,u),top=bridgeDeck(br,z)-0.5,bot=canyonFloor(br.a)-0.5,pier=new THREE.Mesh(new THREE.CylinderGeometry(1.1,1.5,top-bot,8),stone2);pier.position.set(0,(top+bot)/2,z);pier.castShadow=true;own.add(pier);}
  }
}

// trees, rocks, silver grass
const blockG=makeGrid(6),bumpG=makeGrid(6),MAP_TREES=[];
function nearBlocker(x,z,gap){let hit=false;gridEach(blockG,x,z,o=>{if(Math.hypot(o.x-x,o.z-z)<o.r+gap){hit=true;return true;}});return hit;}
function nearStairs(x,z,d){let hit=false;gridEach(stepGrid,x,z,k=>{if(Math.hypot(STEPS[k].x-x,STEPS[k].z-z)<d){hit=true;return true;}});return hit;}
function keepClear(x,z){ // places where nothing should grow
  if(!inMap(x,z,-22)||Math.abs(riverD(x,z))<24||creekD(x,z)<5)return true;
  for(const br of BRIDGES){const [u,v]=toLocal(br,x,z);if(Math.abs(u)<5&&v>br.v0-10&&v<br.v1+10)return true;}
  if(START_SLOTS.some(s=>Math.hypot(x-s[0],z-s[1])<16))return true;
  if(Math.hypot(x-SUMMIT_X,z-SUMMIT_Z)<14||RUINS.some(C=>Math.hypot(x-C.x,z-C.z)<([5,7].includes(C.b)?14:8)))return true;
  return false;
}
// ---------------------------------------------------------------- forest models
// models/forest.glb (made from the redwood-3d generators): every kind has a detailed "near" mesh, drawn only
// around the player, and a light "far" mesh for the rest of the mountain. Vertex colours are stored / 1.25.
const NEAR_R=36,_white=new THREE.Color(1,1,1);
const uLod={value:new THREE.Vector3(1e9,1e9,NEAR_R)};   // x, z, radius of the near circle
const forestQ=[];let FOREST=null,RIBBONS=[];
function onForest(fn){if(FOREST)fn(FOREST);else forestQ.push(fn);}
const LEAFY={needle:1,oakleaf:1,mapleleaf:1,fir:1,fern:1,sasa:1,shrub:1};
const PART_TINT={bark:1.9,pinered:2.0,oak:1.75,wood:1.5,rock:1.5,moss:1.7,needle:1.95,oakleaf:1.8,mapleleaf:1.5,fir:1.55,fern:1.6,sasa:1.6,shrub:1.7};
// far meshes skip whatever stands inside the near circle; ground plants shrink away at its edge
function lodShader(m,mode,sharp){
  m.onBeforeCompile=s=>{
    if(mode){s.uniforms.uLod=uLod;s.vertexShader='uniform vec3 uLod;\n'+s.vertexShader;
      if(mode==='far')s.vertexShader=s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nif(distance(instanceMatrix[3].xz,uLod.xy)<uLod.z)gl_Position=vec4(0.,0.,2.,1.);');
      else s.vertexShader=s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed*=1.-smoothstep(uLod.z*0.6,uLod.z*0.86,distance(instanceMatrix[3].xz,uLod.xy));');}
    if(sharp)s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>','vec4 texelColor=texture2D(map,vUv,-1.6);diffuseColor*=texelColor;');   // keep needles from blurring into broad leaves
    // light coming through a leaf from behind, instead of a flat dark back side
    s.fragmentShader=s.fragmentShader.replace('( gl_FrontFacing ) ? vLightFront : vLightBack','vLightFront+vLightBack*vec3(0.5,0.48,0.18)').replace('( gl_FrontFacing ) ? vIndirectFront : vIndirectBack','vIndirectFront');
  };
  m.customProgramCacheKey=()=>'forest'+mode+!!sharp;return m;
}
const forestTex={};
function forestMat(name,mode){const k=name+mode;if(forestTex[k])return forestTex[k];
  const tx=forestTex[name+'#']||(forestTex[name+'#']=new THREE.TextureLoader().load('models/'+name+(LEAFY[name]?'.png':'.jpg'),undefined,undefined,e=>console.warn(name,e)));
  tx.flipY=!!LEAFY[name];if(!LEAFY[name])tx.wrapS=tx.wrapT=THREE.RepeatWrapping;tx.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  const m=lam(0xffffff,{map:tx,vertexColors:true});m.color.setScalar(PART_TINT[name]*(mode==='far'&&name!=='rock'?0.8:1));   // no shadows fall on the far ones
  if(LEAFY[name]){m.alphaTest=name==='needle'?(mode==='far'?0.42:0.5):mode==='far'?0.3:0.4;m.side=THREE.DoubleSide;}
  return forestTex[k]=(LEAFY[name]||mode)?lodShader(m,mode,name==='needle'||name==='fir'):m;}
function leafDepth(mat){return new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,map:mat.map,alphaTest:0.4});}
// shuffles the leaf cards (6 indices each), so drawing only the first part of them thins a tree evenly
function mixQuads(a){if(a.mixed)return;a.mixed=true;for(let i=a.length/6-1;i>0;i--){const j=hash2(i,a.length)*(i+1)|0;for(let k=0;k<6;k++){const t=a[i*6+k];a[i*6+k]=a[j*6+k];a[j*6+k]=t;}}}
const nearSets=[],CHUNK=240;let nearX=1e9,nearZ=1e9;
// a long list as square chunks, each with the ball round it, so whatever is behind you is not drawn
function chunksOf(list){const cells={};for(const t of list){const c=Math.floor(t.x/CHUNK)+','+Math.floor(t.z/CHUNK);(cells[c]=cells[c]||[]).push(t);}
  return Object.values(cells).map(L=>{const lo=new THREE.Vector3(1e9,1e9,1e9),hi=lo.clone().negate();for(const t of L){const y=t.y===undefined?groundH(t.x,t.z):t.y;lo.x=Math.min(lo.x,t.x);lo.y=Math.min(lo.y,y);lo.z=Math.min(lo.z,t.z);hi.x=Math.max(hi.x,t.x);hi.y=Math.max(hi.y,y+14);hi.z=Math.max(hi.z,t.z);}
    return [L,new THREE.Sphere(lo.clone().add(hi).multiplyScalar(0.5),lo.distanceTo(hi)/2+8)];});}
function chunkMesh(geo,mat,L,ball,fn,shadow,far){const g=new THREE.BufferGeometry();for(const a in geo.attributes)g.setAttribute(a,geo.attributes[a]);g.setIndex(geo.index);g.boundingSphere=ball;
  const m=instMesh(g,mat,L,fn,shadow);m.frustumCulled=true;m.userData={ball,far:far||900};farChunks.push(m);return m;}
function loadForest(kinds,done){
  if(!THREE.GLTFLoader)return;
  new THREE.GLTFLoader().load('models/forest.glb',g=>{
    const geo={};g.scene.traverse(o=>{if(o.isMesh)geo[o.name]=o.geometry;});
    // GLTFLoader drops the dot from node names: "pine0_near.bark" -> "pine0_nearbark"
    const parts=(k,mode)=>Object.keys(PART_TINT).filter(p=>geo[k+p]).map(p=>({geo:geo[k+p],mat:forestMat(p,mode||''),part:p}));
    for(const k in kinds){const list=kinds[k],src=k.replace('maple','oak'),fix=ps=>{if(src!==k)for(const p of ps)if(p.part==='oakleaf')p.mat=forestMat('mapleleaf',p.far?'far':'');return ps;};
      const near=fix(parts(src+'_near')),far=parts(src+'_far','far');for(const p of far){p.far=true;if(LEAFY[p.part])mixQuads(p.geo.index.array);}fix(far);
      for(const [L,ball] of chunksOf(list)){
        for(const p of far){const m=chunkMesh(p.geo,p.mat,L,ball,plantPose,false),g2=m.geometry;m.receiveShadow=false;
          m.onBeforeRender=(r,s,cam)=>{const d=cam.position.distanceTo(ball.center)-ball.radius;m.count=Math.ceil(L.length*lerp(1,0.35,smoothstep(120,500,d)));   // fewer trees the farther the chunk, and fewer leaves on them
            if(LEAFY[p.part])g2.setDrawRange(0,Math.ceil(g2.index.count/6*(game==='title'?1:lerp(1,0.4,smoothstep(40,320,d))))*6);};}}
      nearSets.push({list,ms:nearMeshes(near,260)});}
    const under=['fern0','fern1','sasa0','shrub0'].map(k=>({k,ms:nearMeshes(parts(k,'plant'),700,false)}));
    under.push({k:'silver',ms:nearMeshes([{geo:silverGrass(),mat:lodShader(lam(0xffffff,{vertexColors:true,side:THREE.DoubleSide}),'plant')}],1400,false)});
    for(const k of ['stone0','log0'])under.push({k,ms:nearMeshes(parts(k,'plant'),700,false)});
    FOREST={parts:k=>parts(k,''),under};nearX=1e9;forestQ.splice(0).forEach(f=>f(FOREST));done();
  },undefined,e=>console.warn('forest.glb',e));
}
// a tuft of silver grass (억새): arching blades and drooping, feathery plumes
function silverGrass(){
  const pos=[],col=[],h=(i,j)=>hash2(i*7+3,j*13+5),base=new THREE.Color(0x5e5a36),tip=new THREE.Color(0xa89a68),fluff=new THREE.Color(0xb9ae96);
  const tri=(...v)=>{for(const [x,y,z,c] of v){pos.push(x,y,z);col.push(c.r,c.g,c.b);}};
  for(let i=0;i<14;i++){const a=i*2.4,len=0.75+0.55*h(i,1),out=0.25+0.4*h(i,2),w=0.014,cx=Math.cos(a),cz=Math.sin(a),r=0.1*h(i,3),mid=base.clone().lerp(tip,0.6);
    const P=u=>[cx*(r+out*u*u),len*(u-0.28*u*u*u*(out+0.3)),cz*(r+out*u*u)],S=(p,s,c)=>[p[0]-cz*w*s,p[1],p[2]+cx*w*s,c],p0=P(0),p1=P(0.55),p2=P(1);
    tri(S(p0,-1,base),S(p0,1,base),S(p1,0.8,mid));tri(S(p0,-1,base),S(p1,0.8,mid),S(p1,-0.8,mid));tri(S(p1,-0.8,mid),S(p1,0.8,mid),S(p2,0,tip));}
  for(let i=0;i<5;i++){const a=i*1.35+0.5,H1=1.2+0.45*h(i,6),l=0.16+0.12*h(i,7),cx=Math.cos(a),cz=Math.sin(a),at=u=>[cx*l*u*u,H1*u,cz*l*u*u],b=at(0),e=at(1);
    tri([b[0]-0.006,b[1],b[2],base],[b[0]+0.006,b[1],b[2],base],[...e,tip]);
    for(let k=0;k<18;k++){const u=0.78+0.22*k/17,p=at(u),g=a+(h(i*19+k,8)-0.5)*2.8,L=0.24-0.08*k/17,x=Math.cos(g),z=Math.sin(g);tri([p[0]-z*0.005,p[1],p[2]+x*0.005,fluff],[p[0]+z*0.005,p[1]+0.008,p[2]-x*0.005,fluff],[p[0]+x*L*0.5,p[1]+L*0.62,p[2]+z*L*0.5,fluff]);}}
  const g=new THREE.BufferGeometry(),n=pos.map((_,i)=>i%3===1?1:0);g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));return g;}
function plantPose(t,d,c){d.position.set(t.x,t.y,t.z);d.rotation.set(0,t.rot,0);if(t.q)d.quaternion.premultiply(t.q);d.scale.set(t.s,t.sy,t.s);c.setRGB(t.c[0],t.c[1],t.c[2]);}
function nearMeshes(ps,cap,shadow){return ps.map(p=>{const m=new THREE.InstancedMesh(p.geo,p.mat,cap);m.setColorAt(0,_white);m.count=0;m.frustumCulled=false;m.castShadow=shadow!==false&&p.part!=='moss';m.receiveShadow=true;if(LEAFY[p.part]&&m.castShadow)m.customDepthMaterial=leafDepth(p.mat);scene.add(m);return m;});}
function fillNear(ms,L){const c=new THREE.Color();for(const m of ms){m.count=Math.min(L.length,m.instanceMatrix.count);for(let i=0;i<m.count;i++){plantPose(L[i],dummy,c);dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);m.setColorAt(i,c);}m.instanceMatrix.needsUpdate=true;m.instanceColor.needsUpdate=true;}}
// ferns, bamboo grass and shrubs: one possible plant per 1.5 m cell, always the same one, kept off anything you must see or step on
const _yUp=new THREE.Vector3(0,1,0),UCELL=1.5,ucache=new Map();
function underAt(ix,iz){const key=ix*100003+iz;let t=ucache.get(key);if(t!==undefined)return t;t=null;
  const u=hash2(ix,iz),v=hash2(iz+977,ix),x=(ix+0.15+0.7*hash2(ix+31,iz))*UCELL,z=(iz+0.15+0.7*hash2(ix,iz+57))*UCELL,patch=vnoise(x/11+3,z/11+8);
  const zi=zoneInfo(x,z,_zi),silver=zi.type===Z_WIND?zi.w>0.3:zi.type<0&&patch>0.45&&bandAt(x,z)>2.5;
  if(u<(silver?0.8:(0.22+0.7*smoothstep(0.3,0.6,patch))*byBand([1,1.2,0.35,0.5],bandAt(x,z)))){
    const open=!silver&&zi.i>=0&&zi.w>0.2&&zi.type!==Z_MOSS&&zi.type!==Z_FOG;
    let clear=!open&&!keepClear(x,z)&&!nearStairs(x,z,2.4)&&slopeAt(x,z)<1.2;
    if(clear)gridEach(bumpG,x,z,b=>{if(Math.hypot(b.x-x,b.z-z)<1.3){clear=false;return true;}});
    if(clear){const k=silver?4:bandAt(x,z)>1.5?(v<0.35?2:3):patch>0.62?(v<0.7?2:3):v<0.42?0:v<0.84?1:3,s=(k===4?0.8:k===2?0.55:k===3?0.45:0.6)+0.45*hash2(ix+7,iz+7),l=0.85+0.3*v;t={k,x,y:groundH(x,z)+(k<2?0.12*s:0),z,rot:u*40,s,sy:s,c:[l,l,l*0.95]};}
  }
  else if(v<0.4&&!keepClear(x,z)&&!nearStairs(x,z,2)&&slopeAt(x,z)<1.2){const b=bandAt(x,z),twig=hash2(ix+3,iz+19)>byBand([0.45,0.5,0.8,0.8],b),s=twig?0.07+0.12*v:0.07+0.45*v*v+0.05*u,l=0.75+0.5*u;
    t={k:twig?6:5,x,y:groundH(x,z)+(twig?0.03:-0.25*s),z,rot:u*40,q:new THREE.Quaternion().setFromUnitVectors(_yUp,groundN(x,z,_n)),s,sy:twig?s*0.8:s*0.8,c:b>0.5&&b<1.5?[0.7*l,0.8*l,0.6*l]:[0.8*l,0.77*l,0.71*l]};}
  if(ucache.size>30000)ucache.clear();ucache.set(key,t);return t;}
function updateForest(){
  uEye.value.set(P.x,P.y,P.z);
  for(const m of farChunks)m.visible=camera.position.distanceTo(m.userData.ball.center)-m.userData.ball.radius<(game==='title'&&m.isMesh?1e9:Math.min(scene.fog.far,m.userData.far));   // too small to see beyond that, or behind the haze
  if(!FOREST||Math.hypot(P.x-nearX,P.z-nearZ)<3)return;
  nearX=P.x;nearZ=P.z;uLod.value.set(nearX,nearZ,NEAR_R);
  for(const S of nearSets){const L=[];for(const t of S.list){const dx=t.x-nearX,dz=t.z-nearZ;if(dx*dx+dz*dz<NEAR_R*NEAR_R)L.push(t);}fillNear(S.ms,L);}
  const sn=EV.cur&&EV.cur.kind==='snake'?EV.cur:null;   // no plants over the snake: you have to be able to see it
  const B2=[[],[],[],[],[],[],[]],R2=NEAR_R*0.9,n=Math.ceil(R2/UCELL),cx=Math.floor(nearX/UCELL),cz=Math.floor(nearZ/UCELL);
  for(let i=-n;i<=n;i++)for(let j=-n;j<=n;j++){if(i*i+j*j>n*n)continue;const t=underAt(cx+i,cz+j);if(t&&!(sn&&Math.hypot(t.x-sn.cx,t.z-sn.cz)<2.1))B2[t.k].push(t);}
  FOREST.under.forEach((U,k)=>fillNear(U.ms,B2[k]));
}

{
  const pines=[],leafy=[],rocks=[],grass=[],_up=new THREE.Vector3(0,1,0),_v=new THREE.Vector3();
  // a tall, tightly packed forest everywhere; special patches keep their own (thinner) cover
  const keep=[0.2,0.16,0.4,0.55,0.08,1.0,0.1,0.15,0.7,1.0];
  // laid out the way a wild forest grows: a few old giants standing apart, groves of grown trees with ragged gaps between
  // them, and thickets of young ones filling the gaps. Each kind keeps to its own stands: pines on the ribs, broadleaf in the hollows
  for(const [size,upTo,gap] of [[0,16500,4],[1,126000,2],[2,184000,2]])for(let k=0;k<1600000&&(pines.length+leafy.length)<upTo;k++){
    const x=X0+20+rand()*(X1-X0-40),z=Z0+20+rand()*(Z1-Z0-40),grove=smoothstep(-0.3,0.28,fbm(x/46+7,z/46+3)*0.75+fbm(x/13+2,z/13+9)*0.55);
    if(!inMap(x,z,-22)||rand()>(size===2?(1.15-grove)*smoothstep(0,0.3,fbm(x/8+30,z/8+11)):lerp(size?0.07:0.3,1,grove)))continue;
    if(keepClear(x,z))continue;
    const zi=zoneInfo(x,z,_zi);
    if(rand()>lerp(1,zi.type>=0?keep[zi.type]:1,zi.w))continue;
    const band=bandAt(x,z);if(rand()>byBand([1,1,0.8,0.45],band))continue;
    if(nearStairs(x,z,3.2)||nearBlocker(x,z,gap))continue;       // trunks at least ~2.3 m apart: tight, but you can squeeze through
    const y=groundH(x,z);if(slopeAt(x,z)>1.3)continue;
    const rib=clamp((y-(groundH(x-14,z)+groundH(x+14,z)+groundH(x,z-14)+groundH(x,z+14))/4)*0.13,-0.35,0.35),stand=fbm(x/58+21,z/58+4)*1.5;   // rib: above or below the ground around it
    const maple=zi.type===Z_FOG&&zi.w>0.3||rand()<byBand([0.08,0.4,0,0],band)*clamp(1-rib*2+fbm(x/30+40,z/30)*4,0,2.2),tall=byBand([1.05,1,0.72,0.5],band)*[1.2+rand()*0.2,0.78+rand()*0.4,0.3+rand()*0.3][size];   // shorter the higher you get
    const n=groundN(x,z,_v),lean=(size?0.13:0.05)*rand()**2,la=rand()*6.283;   // most stand nearly straight, a few lean, and on a slope they lean out over it
    const t={x,y,z,rot:rand()*6.28,g:[1.35,0.75+rand()*0.45,0.45+rand()*0.15][size],tall,maple,band,size,lx:Math.cos(la)*lean+n.x*0.1,lz:Math.sin(la)*lean+n.z*0.1};
    if(!maple&&rand()<clamp((byBand([0.35,0.55,0.8,1],band)-0.5)*1.4+0.5+rib+stand,0.04,1))pines.push(t);else leafy.push(t);
    gridAdd(blockG,x,z,{x,z,r:0.3*t.g+0.06,h:20});
    if(size===1&&leafy[leafy.length-1]===t&&rand()<0.2)for(let j=1+(rand()*2.4|0);j>0;j--){const a=la+j*2.2,d=0.55+rand()*0.35,X=x+Math.cos(a)*d,Z=z+Math.sin(a)*d,g=t.g*(0.6+rand()*0.3);   // stems sprouting from one stump, spreading apart
      leafy.push({...t,x:X,z:Z,y:groundH(X,Z),rot:rand()*6.28,g,tall:tall*(0.65+rand()*0.35),lx:Math.cos(a)*0.13,lz:Math.sin(a)*0.13});gridAdd(blockG,X,Z,{x:X,z:Z,r:0.3*g+0.06,h:20});}
  }
  for(let k=0;k<48000&&rocks.length<11000;k++){const x=X0+20+rand()*(X1-X0-40),z=Z0+20+rand()*(Z1-Z0-40);
    if(keepClear(x,z)||nearStairs(x,z,2.5))continue;
    const zi=zoneInfo(x,z,_zi),scree=(zi.type===Z_SCREE||zi.type===Z_STAIRS)&&zi.w>0.3,moss=zi.type===Z_MOSS&&zi.w>0.3,cliff=slopeAt(x,z)>1.3;
    const band=bandAt(x,z);if(!scree&&!moss&&!cliff&&rand()<byBand([0.92,0.8,0.3,0.65],band))continue;
    const s=0.4+rand()*(scree?1.9:moss?2.2:1.6);if(s>1.3&&nearBlocker(x,z,s*0.6+1.6))continue;
    rocks.push({x,y:groundH(x,z),z,s,rot:rand()*6.28,moss:moss||Math.abs(band-1)<0.5});if(s>1.3)gridAdd(blockG,x,z,{x,z,r:s*0.55,h:s*0.55});}
  // boulder-strewn slope on both sides of every stone staircase: the steps are the safe line
  for(const p of PATCHES){if(p.type!==Z_STAIRS)continue;
    for(let k=0;k<260;k++){const a=rand()*6.283,r=Math.sqrt(rand())*p.R*0.95,x=p.x+Math.cos(a)*r,z=p.z+Math.sin(a)*r;
      if(nearStairs(x,z,2.6))continue;const s=0.6+rand()*1.9;if(s>1.1&&nearBlocker(x,z,s*0.55+0.9))continue;
      rocks.push({x,y:groundH(x,z),z,s,rot:rand()*6.28,moss:false});if(s>1.1)gridAdd(blockG,x,z,{x,z,r:s*0.55,h:s*0.55});}}
  for(let k=0;k<120000&&grass.length<5000;k++){const x=X0+20+rand()*(X1-X0-40),z=Z0+20+rand()*(Z1-Z0-40);
    const zi=zoneInfo(x,z,_zi);if(rand()>(zi.type===Z_WIND?zi.w:0.3*Math.max(0,bandAt(x,z)-2)*(1-zi.w))||keepClear(x,z))continue;
    const s=0.8+rand()*0.45;grass.push({x,y:groundH(x,z)-0.04,z,s,sy:s,rot:rand()*6.28,c:[1,1,1]});}
  // tall conifers (bare trunk below, a long narrow crown above head height) and tall broadleaf trees
  const trunkG=new THREE.CylinderGeometry(0.62,1,1,6);trunkG.translate(0,0.5,0);
  const coneG=new THREE.ConeGeometry(1,1,7);coneG.translate(0,0.5,0);
  const leafG=new THREE.IcosahedronGeometry(1,0);leafG.scale(1.6,3.4,1.6);leafG.translate(0,3.5,0);   // metres, crown base at 0
  for(const t of pines){t.h=13*t.tall;t.cr=2.3*t.g*Math.sqrt(t.tall);}
  for(const t of leafy){t.h=9*t.tall;t.cr=3.0*t.g*Math.sqrt(t.tall);t.bl=1;}   // bl: slimmer broadleaf trunk
  const all=pines.concat(leafy);for(let i=0;i<all.length;i+=8)MAP_TREES.push([all[i].x,all[i].z,all[i].maple]);
  const barks=[0xb8a898,0x9c8c7c,0xc0b0a0,0xa89888];
  // simple shapes, shown only until (or unless) models/forest.glb arrives
  const pinePal=[0x2f5a37,0x3a6a3c,0x2a4d33,0x46703f,0x25472f];
  const simple=[
    instMesh(trunkG,lam(0x8a6a4a),all,(t,d,c)=>{d.position.set(t.x,t.y-0.3,t.z);d.rotation.set(0,t.rot,0);const w=(t.bl?0.2:0.3)*t.g;d.scale.set(w,t.bl?t.h+0.3:t.h*0.88,w);c.setHex(barks[(t.rot*7|0)%4]);}),
    instMesh(coneG,lam(0xffffff),pines,(t,d,c)=>{d.position.set(t.x,t.y+t.h*0.4,t.z);d.rotation.set(0,t.rot,0);d.scale.set(t.cr,t.h*0.6,t.cr);c.setHex(pinePal[(t.rot*10|0)%5]);}),
    instMesh(leafG,lam(0x6b7a2e),leafy,(t,d,c)=>{const s=t.h/9.7;d.position.set(t.x,t.y+t.h*0.3,t.z);d.rotation.set(0,t.rot,0);d.scale.set(s*t.g,s,s*t.g);c.setHex(t.maple?0xe0521e:0xf2f0d8);}),
    instMesh(new THREE.DodecahedronGeometry(0.6,0),lam(0xffffff),rocks,(t,d,c)=>{d.position.set(t.x,t.y,t.z);d.rotation.set(t.rot,t.rot*1.7,t.rot*.5);d.scale.set(t.s,t.s*(t.moss?0.55:0.7),t.s*1.1);if(t.moss)c.setRGB(0.36,0.46,0.3);else c.setRGB(0.5,0.48,0.44);})];
  for(const t of all){const ix=Math.round((t.x-X0)/CELL),iz=Math.round((t.z-1.5-Z0)/CELL);for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){const i=ix+a,j=iz+b;if(i>=0&&j>=0&&i<VX&&j<VZ)treeShade[j*VX+i]+=(a||b?0.3:0.6)*Math.min(1.4,t.cr/2.6);}}
  // which model each spot gets: red pines and oaks low down, firs and maples in the wet valley, dead snags on the rocks, small pines on the ridge
  const kinds={};const put=(k,o)=>{(kinds[k]=kinds[k]||[]).push(o);};
  for(const t of all){const u=hash2(t.x*31|0,t.z*37|0),v=hash2(t.z*41|0,t.x*43|0),w=(0.82+v*0.3)*(t.size?1:1.15);let k,s,c;
    if(t.bl&&(t.maple||u>0.42)){k=(t.maple?'maple':'oak')+(v<0.5?0:1);s=t.h/11;c=t.maple?[1,0.85+v*0.35,0.9]:[0.9+v*0.25,0.95+u*0.12,0.85];}
    else if(t.bl||u>byBand([0.12,0.85,0.9,0.3],t.band)){k='pine'+(v*3|0);s=(t.bl?t.h*1.4:t.h)/14;c=[0.9+v*0.22,0.92+u*0.14,0.86];}
    else if(v<byBand([0,0.05,0.6,0.2],t.band)){k='snag0';s=t.h/12;c=[1,1,1];}
    else{k='fir'+(v*2|0);s=t.h/12;c=[0.92+u*0.14,0.94+v*0.12,0.95];}
    t.k=k;t.s=s*w;t.sy=s;if(k[0]==='f'){t.lx*=0.3;t.lz*=0.3;}   // firs grow straight
    put(k,{x:t.x,y:t.y,z:t.z,rot:t.rot,q:new THREE.Quaternion().setFromUnitVectors(_up,_v.set(t.lx,1,t.lz).normalize()),s:s*w,sy:s,c});}
  for(const t of rocks){const v=hash2(t.x*31|0,t.z*37|0),l=0.92+v*0.16;put('rock'+(v*3|0),{x:t.x,y:t.y-t.s*0.04,z:t.z,rot:t.rot,q:new THREE.Quaternion().setFromUnitVectors(_up,groundN(t.x,t.z,new THREE.Vector3())),s:t.s,sy:t.s*(t.moss?0.8:1),c:t.moss?[0.72*l,0.86*l,0.62*l]:[l,l,l]});}
  { // faded ribbons tied to trees below every way across: the bridges, the ford and the cliff gaps, denser the nearer you are
    const tied=[];
    for(const [gx,gz] of BRIDGES.map(b=>toWorld(b,0,b.v0)).concat([toWorld(FORD,0,-24)],CLIFF.gaps.map(g=>polar(g.a,cliffR(g.a)+8)))){
      const D=t=>Math.hypot(t.x-gx,t.z-gz),L=[];
      for(const t of all.filter(t=>D(t)<100&&Math.hypot(t.x,t.z)>Math.hypot(gx,gz)-2&&!tied.includes(t)).sort((a,b)=>D(a)-D(b)))if(L.length<14&&L.every(o=>Math.hypot(o.x-t.x,o.z-t.z)>7+0.22*D(t)))L.push(t);
      tied.push(...L);}
    RIBBONS=tied;
    onForest(F=>{
      const trunks={},trunk=(t,y)=>{const k=t.k+Math.round(y*5);if(trunks[k])return trunks[k];   // where the (crooked) trunk is at height y of its model, and how thick
        const a=F.parts(t.k.replace('maple','oak')+'_near').find(p=>/bark|pinered|oak$|wood/.test(p.part)).geo.attributes.position;const P=[],mid=v=>v.sort((a,b)=>a-b)[v.length>>1];   // medians, so side branches don't count
        for(let i=0;i<a.count;i++)if(Math.abs(a.getY(i)-y)<0.35&&Math.hypot(a.getX(i),a.getZ(i))<(t.k==='snag0'?0.4:1.1))P.push([a.getX(i),a.getZ(i)]);
        if(!P.length)return trunks[k]={x:0,z:0,r:0.25};const x=mid(P.map(p=>p[0])),z=mid(P.map(p=>p[1]));return trunks[k]={x,z,r:mid(P.map(p=>Math.hypot(p[0]-x,p[1]-z)))};};
      const mat=lam(0xd96a34,{side:THREE.DoubleSide,emissive:0x5a2208}),ring=new THREE.CylinderGeometry(1,1,0.09,10,1,true),tail=new THREE.PlaneGeometry(0.075,0.62,1,4);tail.translate(0,-0.31,0);
      {const p=tail.attributes.position;for(let i=0;i<p.count;i++)p.setZ(i,0.05*Math.sin(p.getY(i)*8));tail.computeVertexNormals();}
      const at=(t,d,k)=>{const y=1.65,q=trunk(t,y/t.sy),c=Math.cos(t.rot),s=Math.sin(t.rot),x=q.x*t.s,z=q.z*t.s,r=q.r*t.s*1.12+0.01;d.position.set(t.x+x*c+z*s+y*t.lx,t.y+y,t.z-x*s+z*c+y*t.lz);
        if(k)d.position.add(_v3.set((k-1.5)*0.09,0,-r));d.rotation.set(0,0,k?(k-1.5)*0.35:0.05);if(k)d.scale.set(1,k===1?1:0.72,1);else d.scale.set(r,1,r);};
      const _v3=new THREE.Vector3();
      instMesh(ring,mat,tied,(t,d,c)=>{at(t,d,0);c.setHex(0xffffff);},false);
      for(const k of [1,2])instMesh(tail,mat,tied,(t,d,c)=>{at(t,d,k);c.setHex(0xffffff);},false);});
  }
  loadForest(kinds,()=>simple.forEach(m=>{scene.remove(m);m.dispose();}));
  instMesh(silverGrass(),lodShader(lam(0xffffff,{vertexColors:true,side:THREE.DoubleSide}),''),grass,plantPose,false);   // scattered ones, seen from afar; the dense growth around you is in underAt
}

{ // far ranges around the map
  // two rings of wooded ridges fading into the haze
  for(const [r0,r1,hh,seed,col] of [[1420,2200,190,3,0x4d6a52],[2100,3300,430,11,0x5f7c84]]){
    const NA=420,NR=36,pos=[],cols=[],idx=[],c=new THREE.Color(),_haze=new THREE.Color(),lit=new THREE.Color(col).multiplyScalar(1.35);
    for(let j=0;j<=NR;j++)for(let i=0;i<=NA;i++){const a=(i%NA)/NA*Math.PI*2,q=j/NR,r=lerp(r0,r1,q),x=Math.cos(a)*r,z=Math.sin(a)*r;
      const n=1-Math.abs(vnoise(x/330+seed,z/330+seed)*2-1),m=1-Math.abs(vnoise(x/120+seed,z/120+9)*2-1),w=vnoise(x/26+seed,z/26)+vnoise(x/11,z/11+seed)*0.6,e=Math.pow(Math.sin(Math.PI*Math.min(1,q*1.05)),0.8);
      const y=-12+hh*e*(0.2+0.68*n*n+0.26*m*m)+w*13*e;pos.push(x,y,z);c.setHex(col).lerp(lit,w*0.55);cols.push(c.r,c.g,c.b);
      if(j<NR&&i<NA){const k=j*(NA+1)+i;idx.push(k,k+1,k+NA+1,k+1,k+NA+2,k+NA+1);}}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));g.setIndex(idx);g.computeVertexNormals();
    const N=g.attributes.normal,C=g.attributes.color,L=SUN_OFF.clone().normalize();for(let i=0;i<N.count;i++){const y=pos[i*3+1],s=0.62+0.5*Math.abs(N.getX(i)*L.x+N.getY(i)*L.y+N.getZ(i)*L.z);
      c.setRGB(C.getX(i)*s,C.getY(i)*s,C.getZ(i)*s).lerp(_haze.setHex(FOG),lerp(r0>1000?0.82:0.62,1,Math.pow(clamp(1-y/(hh*0.7),0,1),1.5)));C.setXYZ(i,c.r,c.g,c.b);}
    const ridge=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:0xffffff,vertexColors:true,side:THREE.DoubleSide,fog:false,transparent:true}));
    ridge.onBeforeRender=()=>{ridge.material.opacity=(1-fogMix)*smoothstep(300,1100,scene.fog.far);};scene.add(ridge);   // only seen from the title view and near the summit
  }
}

// small stones: a few everywhere, lots on the scree. Stepping on one jolts the radio.
// fallen logs, leaf litter with hidden holes, mud puddles, and the rockfall boulders
const logG=makeGrid(8),holeG=makeGrid(6),LOGS=[],HOLES=[];
{
  const leaves=[],puddles=[],holeMarks=[];
  for(const p of PATCHES){
    const vx=-p.uz,vz=p.ux;
    if(p.type===Z_LOGS){
      // rows of long fallen trunks across the slope: whichever way you go up, you climb over them
      for(let s=-p.R*0.8;s<=p.R*0.8;s+=4.5+lrand()*2.5){
        const w=Math.sqrt(Math.max(0,p.R*p.R-s*s))*0.95;
        for(let off=-w+lrand()*3;off<w;off+=9+lrand()*3){
          const a=(lrand()-0.5)*0.6,dx=vx*Math.cos(a)-p.ux*Math.sin(a),dz=vz*Math.cos(a)-p.uz*Math.sin(a);
          const L={x:p.x+p.ux*s+vx*off,z:p.z+p.uz*s+vz*off,dx,dz,half:4+lrand()*2.5,hitT:-9};LOGS.push(L);
          for(let sd=-L.half;sd<=L.half;sd+=3)gridAdd(logG,L.x+dx*sd,L.z+dz*sd,L);
        }
      }
    }else if(p.type===Z_LEAF){
      const nh=Math.floor(Math.PI*p.R*p.R/34);
      for(let k=0;k<nh;k++){const a=lrand()*6.283,r=Math.sqrt(lrand())*p.R*0.85,o={x:p.x+Math.cos(a)*r,z:p.z+Math.sin(a)*r,cd:0};HOLES.push(o);gridAdd(holeG,o.x,o.z,o);holeMarks.push(o);}
      for(let k=0;k<2600;k++){const a=lrand()*6.283,r=Math.sqrt(lrand())*p.R,x=p.x+Math.cos(a)*r,z=p.z+Math.sin(a)*r;leaves.push({x,z,y:groundH(x,z)+0.04,rot:lrand()*6.283,c:lrand()});}
    }else if(p.type===Z_MUD){
      for(let k=0;k<70;k++){const a=lrand()*6.283,r=Math.sqrt(lrand())*p.R*0.8,x=p.x+Math.cos(a)*r,z=p.z+Math.sin(a)*r;puddles.push({x,z,y:groundH(x,z)+0.14,s:1+lrand()*2.6,sx:0.6+lrand()*0.8});}
    }
  }
  const logGeo=new THREE.CylinderGeometry(0.22,0.26,1,7);const simpleLogs=
  instMesh(logGeo,lam(0xffffff),LOGS,(L,d,c)=>{d.position.set(L.x,groundH(L.x,L.z)+0.2,L.z);d.rotation.set(0,Math.atan2(L.dz,-L.dx),Math.PI/2);d.scale.set(1,L.half*2,1);c.setHex(0x6b4a2b);});
  onForest(F=>{for(const p of F.parts('log0'))for(const [Q,ball] of chunksOf(LOGS))chunkMesh(p.geo,p.mat,Q,ball,(L,d,c)=>{d.position.set(L.x,groundH(L.x,L.z)+0.2,L.z);d.rotation.set(0,Math.atan2(-L.dz,L.dx),0);d.scale.set(L.half*2/9.9,0.4,0.4);c.setRGB(1,1,1);});scene.remove(simpleLogs);simpleLogs.dispose();});
  const leafPal=[0xc8452b,0xe07a2e,0xd8962f,0xb5392a,0x9a5a2a];
  const leafGeo=new THREE.PlaneGeometry(0.42,0.32);leafGeo.rotateX(-Math.PI/2);
  const leafM=instMesh(leafGeo,lam(0xffffff,{side:THREE.DoubleSide}),leaves,(l,d,c)=>{d.position.set(l.x,l.y,l.z);d.rotation.set(0,l.rot,0);d.scale.setScalar(1);c.setHex(leafPal[(l.c*leafPal.length)|0]);},false);
  onForest(()=>{const up=new THREE.Vector3(0,1,0),n=new THREE.Vector3(),q=new THREE.Quaternion();leafM.material=new THREE.MeshLambertMaterial({map:forestMat('mapleleaf','').map,alphaTest:0.4,side:THREE.DoubleSide});
    leaves.forEach((l,i)=>{groundN(l.x,l.z,n);dummy.position.set(l.x,l.y,l.z);dummy.quaternion.setFromUnitVectors(up,n).multiply(q.setFromAxisAngle(up,l.rot));dummy.scale.setScalar(1.7);dummy.updateMatrix();leafM.setMatrixAt(i,dummy.matrix);const b=0.8+0.5*l.c;leafM.setColorAt(i,new THREE.Color(b,b,b));});leafM.instanceMatrix.needsUpdate=leafM.instanceColor.needsUpdate=true;});
  const discGeo=new THREE.CircleGeometry(1,14);discGeo.rotateX(-Math.PI/2);
  instMesh(discGeo,lam(0xffffff),holeMarks,(o,d,c)=>{d.position.set(o.x,groundH(o.x,o.z)+0.08,o.z);d.quaternion.setFromUnitVectors(d.up,groundN(o.x,o.z,new THREE.Vector3()));d.scale.set(0.75,1,0.75);c.setHex(0x3e1d0c);},false);   // the tell-tale dark patch over a hole
  instMesh(discGeo,new THREE.MeshPhongMaterial({color:0xffffff,shininess:90,specular:0x8a8a8a}),puddles,(o,d,c)=>{d.position.set(o.x,o.y,o.z);d.rotation.set(0,o.s,0);d.scale.set(o.s,1,o.s*o.sx);c.setHex(0x2a2016);},false);   // glossy wet puddles
}
const ROCKS=[],RF={t:2};
{const geo=new THREE.DodecahedronGeometry(0.8,0),mat=lam(0x8a8276);for(let k=0;k<4;k++){const m=new THREE.Mesh(geo,mat);m.castShadow=true;m.visible=false;scene.add(m);ROCKS.push({m,on:false,x:0,z:0,vx:0,vz:0,life:0,hit:false});}
  onForest(F=>{const p=F.parts('stone0')[0],g=p.geo.clone();g.scale(0.72,0.8,0.76);for(const r of ROCKS){r.m.geometry=g;r.m.material=p.mat;}});}

const bumps=[],roots=[];
{
  for(let k=0;k<310000&&bumps.length<42000;k++){const x=X0+20+rand()*(X1-X0-40),z=Z0+20+rand()*(Z1-Z0-40);
    if(keepClear(x,z)||nearStairs(x,z,1.6))continue;
    const zi=zoneInfo(x,z,_zi),p=zi.type===Z_SCREE?lerp(0.04,1,zi.w):0.04;if(rand()>p)continue;
    const b={x,z,y:groundH(x,z),s:0.22+rand()*0.18,cd:0};bumps.push(b);gridAdd(bumpG,x,z,b);}
  const pose=(b,d,c)=>{d.position.set(b.x,b.y+0.02,b.z);d.rotation.set(b.x,b.z,b.s*7);d.scale.set(b.s*1.2,b.s*0.6,b.s);c.setHex(0xffffff);};
  const pebbles=instMesh(new THREE.DodecahedronGeometry(1,0),lam(0x8c8577),bumps,pose);
  onForest(F=>{const p=F.parts('stone0')[0];for(const [L,ball] of chunksOf(bumps))chunkMesh(p.geo,p.mat,L,ball,pose,true,160);scene.remove(pebbles);pebbles.dispose();});
}
function bumpsNear(x,z){const out=[];gridEach(bumpG,x,z,b=>{out.push(b);});return out;}

// signposts
const signs=[];
function makeSign(l1,l2,x,z,faceYaw){
  const cv=document.createElement('canvas');cv.width=256;cv.height=128;   // drawn at half size: there are many signs
  const tex=new THREE.CanvasTexture(cv);
  const fit=(g,text,size,weight,family,maxW)=>{let fs=size;do{g.font=weight+' '+fs+'px '+family;fs-=2;}while(g.measureText(text).width>maxW&&fs>16);};
  const draw=()=>{const g=cv.getContext('2d');g.setTransform(0.5,0,0,0.5,0,0);g.fillStyle='#6e4626';g.fillRect(0,0,512,256);
    g.strokeStyle='rgba(0,0,0,.18)';g.lineWidth=3;for(let y=18;y<256;y+=22){g.beginPath();g.moveTo(0,y+Math.sin(y)*4);g.bezierCurveTo(170,y-6,340,y+8,512,y);g.stroke();}
    g.strokeStyle='#4a2d16';g.lineWidth=14;g.strokeRect(7,7,498,242);
    g.fillStyle='#f3ecdc';g.textAlign='center';g.textBaseline='middle';
    fit(g,l1,80,'','"Black Han Sans", "Malgun Gothic", sans-serif',460);g.fillText(l1,256,100);
    fit(g,l2,36,'600','"IBM Plex Sans KR", "Malgun Gothic", sans-serif',470);g.fillStyle='#ffcf7a';g.fillText(l2,256,190);tex.needsUpdate=true;};
  draw();signs.push(draw);
  const grp=new THREE.Group();
  const post=new THREE.Mesh(new THREE.CylinderGeometry(0.07,0.08,2.2,6),lam(0x5a3a20));post.position.y=1.1;post.castShadow=true;grp.add(post);
  const wood=lam(0x6e4626),face=new THREE.MeshLambertMaterial({map:tex});
  const board=new THREE.Mesh(new THREE.BoxGeometry(1.6,0.8,0.08),[wood,wood,wood,wood,face,face]);board.position.set(0,1.85,0.11);board.castShadow=true;grp.add(board);
  grp.position.set(x,surfaceH(x,z),z);grp.rotation.y=faceYaw;scene.add(grp);grp.userData={ball:new THREE.Sphere(grp.position,0),far:130};farChunks.push(grp);
}
for(const [x,z] of START_SLOTS){const l=Math.hypot(x,z);makeSign('소리봉 정상 '+(l/1000).toFixed(1)+'km','길 없음 · 어디로든 오르세요',x*(1-5/l)+z/l*2.5,z*(1-5/l)-x/l*2.5,Math.atan2(x,z));}
for(const p of PATCHES){const x=p.x-p.ux*(p.R+2)+p.uz*3,z=p.z-p.uz*(p.R+2)-p.ux*3;makeSign(ZONES[p.type].name,ZONES[p.type].desc,x,z,Math.atan2(-p.ux,-p.uz));}
for(const br of BRIDGES){makeSign(br.K.name,br.K.desc,...toWorld(br,br.K.half+1.6,br.v0-3),br.rot+Math.PI);makeSign(br.K.name,br.K.desc,...toWorld(br,-br.K.half-1.6,br.v1+3),br.rot);}
makeSign('여울','물을 건너 계곡을 넘어요',...toWorld(FORD,4,-26),FORD.rot+Math.PI);
for(const g of CLIFF.gaps){const [x,z]=polar(g.a+(g.hw-3)/CLIFF.r,cliffR(g.a)+34);makeSign('절벽 틈','여기로 오를 수 있어요',x,z,Math.atan2(x,z));}
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>signs.forEach(f=>f()));

function cairn(n){const g=new THREE.Group(),sm=lam(0x9a9284);
  let y=0;for(let k=0;k<n;k++){const s=0.75-k*0.08;const st=new THREE.Mesh(new THREE.DodecahedronGeometry(s,0),sm);st.scale.set(1,0.55,1);st.position.set((rand()-.5)*.15,y+s*0.45,(rand()-.5)*.15);st.rotation.y=k;st.castShadow=true;g.add(st);y+=s*0.8;
    onForest(F=>{const p=F.parts('stone0')[0];st.geometry=p.geo;st.material=p.mat;st.scale.set(0.95*s,1.05*s,0.95*s);st.position.y-=0.3*s;});}
  return g;}
// an untended sacred tree (신목): a hollow giant with one side dead and its lowest limb broken off, the straw rope parted,
// paper and coloured cloth washed out, the offering stone knocked askew. Its own random numbers, so nothing else on the mountain moves
function sacredTree(S,block){const T=THREE,V=(x,y,z)=>new T.Vector3(x,y,z);
 let sd=71;const rnd=()=>{sd=(sd*16807)%2147483647;return sd/2147483647},rr=(a,b)=>a+(b-a)*rnd(),cl=(x,a=0,b=1)=>clamp(x,a,b),ss=smoothstep;
 const h3=(x,y,z)=>{const s=Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453;return s-Math.floor(s)},no=(x,y,z)=>{const a=Math.floor(x),b=Math.floor(y),c=Math.floor(z),f=t=>t*t*(3-2*t),u=f(x-a),v=f(y-b),w=f(z-c),L=lerp;return L(L(L(h3(a,b,c),h3(a+1,b,c),u),L(h3(a,b+1,c),h3(a+1,b+1,c),u),v),L(L(h3(a,b,c+1),h3(a+1,b,c+1),u),L(h3(a,b+1,c+1),h3(a+1,b+1,c+1),u),v),w)};
 const Y0=groundH(S.x,S.z),G=new T.Group(),face=S.rot+Math.PI;G.position.set(S.x,Y0,S.z);G.rotation.y=face;   /* the hollow looks down the mountain, at whoever comes up */const cs=Math.cos(face),sn=Math.sin(face),gh=(x,z)=>groundH(S.x+x*cs+z*sn,S.z-x*sn+z*cs)-Y0;
 const mesh=(d,mat,tint=[1,1,1],cast=true)=>{const q=new T.BufferGeometry();q.setAttribute('position',new T.Float32BufferAttribute(d.p,3));q.setAttribute('uv',new T.Float32BufferAttribute(d.u,2));q.setAttribute('color',new T.Float32BufferAttribute(d.c.map((v,i)=>v*tint[i%3]),3));q.setIndex(d.i);if(d.n)q.setAttribute('normal',new T.Float32BufferAttribute(d.n,3));else q.computeVertexNormals();const m=new T.Mesh(q,mat);m.castShadow=cast;m.receiveShadow=true;G.add(m);return m},D=(n)=>({p:[],u:[],c:[],i:[],n:n?[]:null});
 const bark=D(),straw=D(),leaf=D(1),ivy=D(1),cloth=D(),litter=D(),stone=D(),pale=D(),fern=D(1);
 // --- trunk: huge, twisted, buttressed, with a rotten hollow in front
 const TH=4.3,ax=h=>[0.55*Math.pow(h/TH,1.5)+0.12*Math.sin(h*1.4),0.1*Math.sin(h*1.1+1)],HA=Math.PI/2+0.22;
 const dent=(a,h)=>{let d=a-HA-0.13*Math.sin(h*2.3);d=Math.atan2(Math.sin(d),Math.cos(d));const w=0.36*ss(0.05,0.6,h)*(1-ss(1.75,2.75,h))+0.001;return Math.exp(-Math.pow(d/w,4))*ss(0.02,0.35,h)*(1-ss(2.1,2.7,h))};
 const lip=(a,h)=>{let d=a-HA-0.13*Math.sin(h*2.3);d=Math.atan2(Math.sin(d),Math.cos(d));return Math.exp(-Math.pow((Math.abs(d)-0.47)/0.13,2))*ss(0,0.5,h)*(1-ss(2.2,3,h))};
 const tR=(a,h)=>{const b=Math.max(0,h),tw=a+h*0.2,base=1.22+0.95*Math.exp(-b*1.35)+0.16*ss(3,TH,h);
  const but=0.62*Math.exp(-b*1.15)*(Math.pow(Math.abs(Math.cos(tw*3.5+0.6)),2.2)-0.35)+0.13*Math.sin(tw*5+1.1)+0.075*Math.sin(tw*9+h*0.7)+0.04*Math.sin(tw*17+2);
  return base+but+0.22*(no(Math.cos(a)*1.6+5,h*1.1,Math.sin(a)*1.6+5)-0.5)+0.07*(no(Math.cos(a)*7,h*2.2,Math.sin(a)*7)-0.5)+0.13*lip(a,h)};
 {const N=96,M=54,K=10;for(let j=0;j<=M+K;j++){const cap=Math.max(0,j-M)/K,h=j<=M?-0.5+(TH+0.5)*j/M:TH+0.62*Math.sin(cap*1.57),sh=Math.pow(Math.cos(cap*1.5),.75),[ox,oz]=ax(Math.max(0,Math.min(h,TH)));for(let i=0;i<=N;i++){const a=i/N*6.28318,dn=dent(a,h),r=tR(a,h)*(1-0.62*dn)*(cap?sh:1),x=ox+Math.cos(a)*r,z=oz+Math.sin(a)*r;bark.p.push(x,h,z);bark.u.push(i/N*5,h*0.42);
   const crease=cl(0.62+0.75*(tR(a,h)-(1.22+0.95*Math.exp(-Math.max(0,h)*1.35))),0.42,1.1),mo=cl((no(x*1.3+9,h*0.9,z*1.3)-0.42)*2.6)*(0.35+0.65*Math.max(0,-Math.sin(a-0.6)))+0.75*Math.exp(-Math.max(0,h)*1.7)*no(x*2,h*2,z*2),k=(1-0.93*ss(0.12,0.75,dn))*crease*(0.72+0.28*ss(-0.1,0.9,h)),m=cl(mo);
   bark.c.push(k*lerp(1,0.6,m),k*lerp(0.97,0.74,m),k*lerp(0.92,0.36,m));if(i<N&&j<M+K){const q=j*(N+1)+i;bark.i.push(q,q+N+1,q+1,q+1,q+N+1,q+N+2)}}}}
 // --- tubes for limbs, roots, ropes
 const tube=(d,pts,rad,seg,col,uvs=1,vs=0.4,wob=0.12)=>{const b=d.p.length/3;let n=V(0,0,1),len=0;for(let j=0;j<pts.length;j++){const t=pts[Math.min(j+1,pts.length-1)].clone().sub(pts[Math.max(0,j-1)]).normalize();if(Math.abs(t.dot(n))>0.95)n=V(1,0,0);n.sub(t.clone().multiplyScalar(t.dot(n))).normalize();const bi=t.clone().cross(n);if(j)len+=pts[j].distanceTo(pts[j-1]);
   for(let i=0;i<=seg;i++){const a=i/seg*6.28318,r=rad[j]*(1+wob*Math.sin(a*3+len*1.1)+wob*(no(Math.cos(a)*2+b%97,len*1.6,Math.sin(a)*2)-0.5)*1.6),o=n.clone().multiplyScalar(Math.cos(a)*r).add(bi.clone().multiplyScalar(Math.sin(a)*r)),p=pts[j].clone().add(o);d.p.push(p.x,p.y,p.z);d.u.push(i/seg*uvs,len*vs);const c=col(p,o.y/(rad[j]+1e-6),len);d.c.push(c[0],c[1],c[2]);
    if(i<seg&&j<pts.length-1){const q=b+j*(seg+1)+i;d.i.push(q,q+1,q+seg+1,q+1,q+seg+2,q+seg+1)}}}};
 const live=(p,up)=>{const m=cl((no(p.x*1.2,p.y*1.2,p.z*1.2)-0.45)*2.2+up*0.55)*0.85,k=0.86;return [k*lerp(1,0.58,m),k*lerp(0.97,0.7,m),k*lerp(0.92,0.36,m)]},dead=(p,up)=>{const k=1.12+0.3*(no(p.x*3,p.y*3,p.z*3)-0.5)+0.1*up;return [k,k*1.01,k*1.02]};
 const LG=[[.78,.68,.42],[.95,.70,.38],[1.15,.74,.36],[.70,.64,.42],[1.05,.58,.32]];
 const frond=(p,b,s,w,c)=>{const sd=V(-Math.sin(b),0,Math.cos(b)).multiplyScalar(w/2),B=fern.p.length/3,N=5;for(let j=0;j<=N;j++){const u=j/N,o=s*(.25*u+.62*u*u),y=s*(1.0*u-.82*u*u);for(const q of [-1,1]){fern.p.push(p.x+Math.cos(b)*o+sd.x*q,p.y+y,p.z+Math.sin(b)*o+sd.z*q);fern.u.push((q+1)/2,u);fern.c.push(c[0],c[1],c[2]);fern.n.push(0,1,0)}if(j<N){const a=B+j*2;fern.i.push(a,a+1,a+2,a+1,a+3,a+2)}}};
 const card=(d,p,dir,s,c,nrm)=>{const u=dir.clone().normalize(),sd=V(rnd()-.5,rnd()-.5,rnd()-.5).cross(u).normalize().multiplyScalar(s*0.5),e=u.multiplyScalar(s),b=d.p.length/3;for(const [q,w,U,W] of [[-1,0,0,0],[1,0,1,0],[1,1,1,1],[-1,1,0,1]]){d.p.push(p.x+sd.x*q+e.x*w,p.y+sd.y*q+e.y*w,p.z+sd.z*q+e.z*w);d.u.push(U,W);d.c.push(...c);d.n.push(nrm.x,nrm.y,nrm.z)}d.i.push(b,b+1,b+2,b,b+2,b+3)};
 const CC=V(0.4,7.6,0);
 const leaves=(p,dir,thin)=>{if(rnd()<thin||p.y<5.1+1.1*no(p.x*.6,2,p.z*.6))return;const n=7+rnd()*6|0,base=LG[Math.min(4,(no(p.x*0.35+3,p.y*0.35,p.z*0.35)*1.5-0.12+rnd()*0.35)*5|0)]||LG[0];for(let q=0;q<n;q++){const d=dir.clone().add(V(rr(-1,1),rr(-0.7,0.8),rr(-1,1))),o=p.clone().add(V(rr(-.45,.45),rr(-.35,.35),rr(-.45,.45))),nr=o.clone().sub(CC).normalize().add(V(0,0.55,0)).normalize(),k=rr(0.72,1.12)*(0.62+0.38*cl(o.distanceTo(CC)/6));card(leaf,o,d,rr(0.48,0.82),base.map(v=>v*k),nr)}};
 const grow=(p0,dir,len,r,lv,isDead,thin,low=false)=>{const n=lv<2?9:6,pts=[p0.clone()],rad=[r*(lv?1:1.4)];let d=dir.clone().normalize(),p=p0.clone();for(let j=1;j<=n;j++){d.add(V(rr(-1,1),rr(-0.75,0.85),rr(-1,1)).multiplyScalar(lv?0.32:0.3)).add(V(0,(lv<1?0.06:lv<3?-0.01:-0.03)+(low||lv<1?0:.3*(1-ss(4.6,6,p.y))),0)).normalize();p=p.clone().add(d.clone().multiplyScalar(len/n));pts.push(p);rad.push(r*lerp(1,lv>3?0.2:0.52,j/n)*(lv?1:1+.32*Math.exp(-j*1.1)))}
  const f=lv<3?3:1,P2=f===1?pts:new T.CatmullRomCurve3(pts).getPoints(n*f),R2=P2.map((_,j)=>{const u=j/f,i=Math.min(n-1,u|0);return lerp(rad[i],rad[i+1],u-i)});
  tube(bark,P2,R2,lv===0?22:lv===1?12:lv===2?7:lv===3?5:3,isDead?dead:live,Math.max(1,Math.round(r*4)),0.45,lv<2?0.13:0.05);
  if(lv>=4){if(!isDead){leaves(p,d,thin);leaves(pts[3],d,thin)}return}
  const kids=lv===0?5:lv===1?4:3+(rnd()<0.4);for(let q=0;q<kids;q++){if(isDead&&lv>1&&rnd()<0.42)continue;const at=q===kids-1?n:Math.max(2,Math.round(lerp(n*0.4,n,(q+rnd()*0.6)/kids))),b=pts[at],t=pts[at].clone().sub(pts[at-1]).normalize(),side=V(rr(-1,1),rr(-0.45,0.75),rr(-1,1)).normalize();const nd=t.multiplyScalar(q===kids-1?1.1:0.55).add(side.multiplyScalar(q===kids-1?0.32:0.95));grow(b,nd,len*rr(0.56,0.76),rad[at]*(q===kids-1?1:rr(0.5,0.68)),lv+1,isDead,thin,low)}};
 const top=(a,y,k=0.55)=>{const [x,z]=ax(y);return V(x+Math.cos(a)*k,y,z+Math.sin(a)*k)};
 grow(top(0.1,3.75,.4),V(1,0.6,0.2),5.4,0.7,0,false,0.42);grow(top(1.9,4.35,.12),V(-0.5,0.85,0.55),4.9,0.66,0,false,0.45);grow(top(4.5,3.75,.35),V(-0.25,0.6,-1),5.2,0.64,0,false,0.35);grow(top(5.5,4.1,.2),V(0.5,1.0,-0.45),4.8,0.58,0,false,0.5);
 grow(top(3.0,3.8,.4),V(-1,0.62,0.05),5.4,0.6,0,true,1);          // this side has died
 // the lowest limb snapped off long ago: a splintered stump, the limb itself lies in the grass
 const splinter=(p,d,r)=>{d=d.clone().normalize();for(let q=0;q<17;q++){const a=q/17*6.283+rr(-.2,.2),s=V(Math.cos(a),0,Math.sin(a));s.sub(d.clone().multiplyScalar(s.dot(d))).normalize();const b=p.clone().add(s.multiplyScalar(r*rr(.15,.88)));tube(pale,[b.clone().sub(d.clone().multiplyScalar(.25)),b.clone().add(d.clone().multiplyScalar(rr(.02,.12))),b.clone().add(d.clone().multiplyScalar(rr(.2,.65)))],[r*.26,r*.2,.006],5,()=>{const k=rr(.7,1);return [1.05*k,.86*k,.62*k]},1,.5,.05)}};
 const F=[];{const d=V(-0.75,0.42,0.7).normalize(),b=top(2.35,2.95,.75),e=b.clone().add(d.clone().multiplyScalar(1.45));tube(bark,[b,b.clone().add(d.clone().multiplyScalar(.7)),e],[.5,.42,.4],16,live,2,.45);splinter(e,d,.4);
  for(let j=0;j<=10;j++){const x=-3.1-j*.5,z=3.3-j*.13+.25*Math.sin(j*.8);F.push(V(x,gh(x,z)+.27-j*.004,z))}const fr=F.map((_,j)=>.37*(1-j/10*.62));tube(bark,F,fr,14,(p,up)=>{const m=cl(up*.9+no(p.x*2,1,p.z*2)-.35);return [lerp(.9,.44,m),lerp(.88,.56,m),lerp(.84,.26,m)]},2,.45);splinter(F[0],V(1,.15,-.25),.37);
  const keep=sd;for(const [j,x,z,y] of [[4,-.7,.8,.35],[6,-.6,-.8,.6],[8,-.9,.6,.4],[10,-1,-.1,.15]])grow(F[j],V(x,y,z),1.9,fr[j]*.42,2,true,1,true);sd=keep+9}
 // --- roots running out over the ground
 for(let k=0;k<11;k++){const a=k/11*6.283+rr(-.2,.2);if(Math.abs(Math.atan2(Math.sin(a-HA),Math.cos(a-HA)))<.2)continue;const L=rr(2.2,4.4),pts=[],rad=[];let b=a;for(let j=0;j<=11;j++){const u=j/11,r=1.35+L*u;b+=rr(-.1,.1);const x=Math.cos(b)*r,z=Math.sin(b)*r;pts.push(V(x,gh(x,z)+lerp(.34,-.09,Math.pow(u,.6))+.07*Math.sin(j*1.7+k),z));rad.push(lerp(.36,.06,Math.pow(u,.75)))}
  tube(bark,pts,rad,10,(p,up)=>{const m=cl(up*.7+no(p.x*2,3,p.z*2)-.35),s=.82;return [s*lerp(1,.54,m),s*lerp(.95,.68,m),s*lerp(.88,.32,m)]},1,.45)}
 // --- 금줄: straw rope, two strands, slack and fraying; the lower one has parted and hangs down
 const rope=(P,r=.045)=>{for(let s=0;s<2;s++){const pts=[],rad=[];for(let j=0;j<P.length;j++){const t=P[Math.min(j+1,P.length-1)].clone().sub(P[Math.max(0,j-1)]).normalize(),n=V(0,1,0).sub(t.clone().multiplyScalar(t.y));if(n.length()<.1)n.set(1,0,0);n.normalize();const b=t.clone().cross(n),a=-j*1.05+s*3.1416;pts.push(P[j].clone().add(n.multiplyScalar(Math.cos(a)*r*.8)).add(b.multiplyScalar(Math.sin(a)*r*.8)));rad.push(r)}tube(straw,pts,rad,6,p=>{const k=.72+.5*(no(p.x*9,p.y*9,p.z*9)-.3);return [.80*k,.70*k,.47*k]},1,2,.08)}
  for(let j=0;j<P.length;j+=1){if(rnd()<.45)continue;const d=V(rr(-1,1),rr(-1.3,.5),rr(-1,1)).normalize().multiplyScalar(rr(.06,.2));tube(straw,[P[j].clone(),P[j].clone().add(d.clone().multiplyScalar(.6)),P[j].clone().add(d).add(V(0,-.03,0))],[.006,.005,.002],3,()=>[.78,.68,.45],1,1,0)}};
 const on=(a,h,out=.07)=>{const [x,z]=ax(h);let r=0;for(let q=-3;q<=3;q++)r=Math.max(r,tR(a+q*.09,h)*Math.cos(q*.09));return V(x+Math.cos(a)*(r+out),h,z+Math.sin(a)*(r+out))};
 const R1=[],hr=a=>2.95-.26*Math.exp(-Math.pow(Math.atan2(Math.sin(a-HA-.25),Math.cos(a-HA-.25))/.8,2))+.07*Math.sin(a*2);for(let j=0;j<=190;j++){const a=j/190*6.283;R1.push(on(a,hr(a)))}rope(R1,.062);
 const R2=[];for(let j=0;j<=150;j++){const a=HA+.75+j/150*5.0;R2.push(on(a,2.35+.1*Math.sin(a*2)))}{let p=R2[0].clone(),q=[];for(let j=1;j<=34;j++){const y=p.y-j*.055,a=HA+.75-.05*Math.sin(j*.2),b=on(a,Math.max(.25,y),.09);q.push(V(b.x,Math.max(gh(b.x,b.z)+.05,y),b.z))}R2.unshift(...q.reverse())}rope(R2,.05);
 // paper and cloth: one worn, holed, stained strip, tinted per piece
 const cv=document.createElement('canvas');cv.width=128;cv.height=512;{const c=cv.getContext('2d'),W=128,H=512;c.fillStyle='#e6e0d2';c.beginPath();c.moveTo(8,0);for(let y=0;y<=430;y+=12)c.lineTo(6+rr(0,7),y);for(let x=8;x<=120;x+=7)c.lineTo(x,rr(375,508));for(let y=430;y>=0;y-=12)c.lineTo(W-6-rr(0,7),y);c.fill();c.globalCompositeOperation='source-atop';for(let q=0;q<46;q++){const x=rr(0,W),y=rr(60,H),s=rr(10,46),l=c.createRadialGradient(x,y,0,x,y,s);l.addColorStop(0,'rgba(88,70,44,'+rr(.12,.4)+')');l.addColorStop(1,'rgba(88,70,44,0)');c.fillStyle=l;c.fillRect(0,0,W,H)}for(let q=0;q<150;q++){c.fillStyle=q%2?'rgba(60,50,40,.10)':'rgba(255,250,235,.12)';c.fillRect(rr(0,W),rr(0,H),1,rr(20,120))}c.globalCompositeOperation='destination-out';for(let q=0;q<7;q++){c.beginPath();c.ellipse(rr(20,108),rr(190,440),rr(3,10),rr(6,26),rr(-.4,.4),0,7);c.fill()}}
 const strip=(p,out,w,l,c,cur=.12)=>{const s=out.clone().cross(V(0,1,0)).normalize(),b=cloth.p.length/3,N=10,ph=rr(0,6),lean=rr(-.12,.12),fl=rnd()<.5;for(let j=0;j<=N;j++){const u=j/N;for(const q of [-1,0,1]){const o=p.clone().add(s.clone().multiplyScalar(q*w/2*(1-.25*Math.sin(u*3+ph)*u)+lean*l*u*u)).add(out.clone().multiplyScalar(.02+cur*Math.sin(u*4.2+ph)*u+(q?0:.025*Math.sin(u*9+ph)))).add(V(0,-l*u,0));cloth.p.push(o.x,o.y,o.z);cloth.u.push(fl?(1-q)/2:(q+1)/2,1-u);const k=lerp(1,.74,u);cloth.c.push(c[0]*k,c[1]*k,c[2]*k)}if(j<N)for(let q=0;q<2;q++){const a=b+j*3+q;cloth.i.push(a,a+3,a+1,a+1,a+3,a+4)}}};
 const outA=a=>V(Math.cos(a),0,Math.sin(a));
 for(let j=0;j<23;j++){if(h3(j,2,5)<.24)continue;const a=j/23*6.283+rr(-.05,.05);strip(on(a,hr(a)-.05,.1),outA(a),rr(.11,.17),rr(.34,.72),[.97,.93,.83],.05)}
 const DYE=[[.60,.34,.29],[.40,.46,.54],[.72,.62,.40],[.80,.77,.70],[.44,.51,.42]];
 for(let j=0;j<15;j++){const a=HA+[-.95,-.82,-.7,-.55,.52,.66,.8,.95,1.12,-1.15,1.9,2.6,3.4,4.2,-1.4][j];strip(on(a,hr(a)-.03,.12),outA(a),rr(.12,.2),rr(.9,1.75),DYE[j%5],.07)}
 // --- 담쟁이: ivy has climbed the shaded side
 for(let k=0;k<9;k++){let a=HA+1.55+k*.17,h=.1;const top_=rr(1.8,4.1),V1=[];while(h<top_){V1.push(on(a,h,.012));a+=rr(-.09,.09);h+=.15}if(V1.length>2)tube(bark,V1,V1.map((_,j)=>.028*(1-j/V1.length*.7)),5,()=>[.55,.48,.4],1,1,0);for(const p of V1)for(let q=0;q<3;q++){const b=a+rr(-.14,.14),n=outA(b),o=on(b,p.y+rr(-.1,.1),.05),t=rnd();card(ivy,o,V(rr(-1,1),rr(-.6,1),rr(-1,1)).sub(n.clone().multiplyScalar(.2)),rr(.2,.36),t<.3?[.95,.42,.25]:[.42+.2*t,.62+.2*t,.3],n.clone().add(V(0,.4,0)).normalize())}}
 // --- stones: an offering slab knocked askew, bowls on their sides, a prayer cairn that has slid apart
 const rock=(x,y,z,sx,sy,sz,ry=0,rx=0,rz=0,box=0,tint=1)=>{const q=box?new T.BoxGeometry(1,1,1,9,3,7):new T.IcosahedronGeometry(.5,2),e=new T.Euler(rx,ry,rz,'YXZ'),P=q.attributes.position,b=stone.p.length/3,k=rnd()*90,w=V();for(let j=0;j<P.count;j++){w.fromBufferAttribute(P,j);const f=box?1+.05*(no(w.x*5+k,w.y*5,w.z*5)-.5):.78+.5*no(w.x*3+k,w.y*3,w.z*3);w.multiplyScalar(f).multiply(V(sx,sy,sz));const up=w.y/sy;w.applyEuler(e).add(V(x,y,z));stone.p.push(w.x,w.y,w.z);stone.u.push(0,0);const m=cl((no(w.x*2.4,w.y*2.4,w.z*2.4)-.42)*2.4*(up>.1?1:.3)),s=tint*(.62+.25*cl(up+.5));stone.c.push(s*lerp(1,.56,m),s*lerp(1,.68,m),s*lerp(.95,.34,m))}const I=q.index?[...q.index.array]:[...Array(P.count).keys()];for(let j=0;j<I.length;j+=3){const at=k=>stone.p.slice((b+I[j+k])*3,(b+I[j+k])*3+3),A=at(0),B=at(1),C=at(2),e=k=>B[k]-A[k],f=k=>C[k]-A[k],N=[e(1)*f(2)-e(2)*f(1),e(2)*f(0)-e(0)*f(2),e(0)*f(1)-e(1)*f(0)].map(Math.abs),m=N.indexOf(Math.max(...N)),[u,v]=[[2,1],[0,2],[0,1]][m];for(let k=0;k<3;k++){const w=b+I[j+k];stone.u[w*2]=stone.p[w*3+u]*.42+3;stone.u[w*2+1]=stone.p[w*3+v]*.42+5;stone.i.push(w)}}};
 const A=V(.62,0,3.55);{const y=gh(A.x,A.z);rock(A.x-.62,y+.16,A.z,.42,.5,.62,.1,0,0,1);rock(A.x+.78,y+.02,A.z+.1,.4,.34,.55,-.2,.2,0,1);rock(A.x,y+.44,A.z,2,.2,1.05,.06,.05,-.17,1,1.08);rock(A.x+1.55,y+.08,A.z+.55,.75,.18,.8,.7,.1,-.22,1,1.05)}
 for(let j=0;j<46;j++){const a=rnd()*6.283,l=Math.pow(rnd(),.6),x=-2.35+Math.cos(a)*l*1.25,z=2.75+Math.sin(a)*l*.85,lay=(1-l)*.75,s=rr(.2,.42);if(x<-2.6&&z>3.0)continue;rock(x,gh(x,z)+.06+lay*rr(.5,1),z,s*1.25,s*.72,s,rnd()*6,rr(-.35,.35),rr(-.35,.35),0,rr(.85,1.15))}
 for(let j=0;j<4;j++)rock(-2.42+rr(-.05,.05),gh(-2.4,2.6)+.72+j*.2,2.55+rr(-.05,.05),.5-j*.09,.24,.42-j*.07,j*1.3,rr(-.1,.1),rr(-.1,.1));
 const pot=(x,y,z,s,rx,rz,col)=>{const q=new T.LatheGeometry([[.0,.0],[.28,0],[.3,.07],[.36,.12],[.46,.3],[.5,.48],[.47,.48],[.42,.3],[.3,.16],[0,.13]].map(([a,b])=>new T.Vector2(a*s,b*s)),20),m=new T.Mesh(q,lam(col,{side:T.DoubleSide}));m.position.set(x,y,z);m.rotation.set(rx,0,rz);m.castShadow=m.receiveShadow=true;G.add(m)};
 {const y=gh(A.x,A.z);pot(A.x-.45,y+.63,A.z+.1,.3,0,-.16,0x8d8877);pot(A.x+.42,y+.6,A.z+.15,.3,1.75,.35,0x9a927c);pot(A.x+1.15,gh(A.x+1.15,A.z+1)+.12,A.z+.95,.34,1.5,.9,0x8d8877);pot(A.x-1.25,gh(A.x-1.2,A.z+.7)+.1,A.z+.75,.28,-1.35,.2,0x6f6a5c);
  for(const [x,z,h,t] of [[-.12,-.12,.2,.1],[.05,.02,.1,-.2]]){const m=new T.Mesh(new T.CylinderGeometry(.035,.045,h,9),lam(0xa79f8c));m.position.set(A.x+x,y+.55+h/2-x*.17,A.z+z);m.rotation.z=t;m.castShadow=true;G.add(m)}}
 // --- years of leaves on the ground, ferns and seedlings round the foot
 for(let j=0;j<7500;j++){const a=rnd()*6.283,r=1.5+Math.pow(rnd(),.7)*8,x=Math.cos(a)*r,z=Math.sin(a)*r,s=rr(.035,.07),y=gh(x,z)+.015+rnd()*.035,q=rnd()*6.3,b=litter.p.length/3,t=rnd(),c=t<.45?[.44,.31,.17]:t<.75?[.62,.46,.2]:t<.92?[.33,.24,.16]:[.6,.3,.15],dx=Math.cos(q)*s,dz=Math.sin(q)*s;litter.p.push(x-dx,y,z-dz,x-dz*.45,y+rr(0,.035),z+dx*.45,x+dx,y+rr(0,.02),z+dz,x+dz*.45,y+rr(0,.03),z-dx*.45);litter.u.push(0,0,0,0,0,0,0,0);for(let k=0;k<4;k++)litter.c.push(...c);litter.i.push(b,b+1,b+2,b,b+2,b+3)}
 for(let j=0;j<44;j++){const a=rnd()*6.283,d=Math.atan2(Math.sin(a-HA),Math.cos(a-HA)),r=rr(2.3,5.6);if(Math.abs(d)<.5&&r<5.2)continue;const x=Math.cos(a)*r,z=Math.sin(a)*r,y=gh(x,z),s=rr(.55,1.05),n=8+rnd()*5|0,br=rnd()<.4;for(let q=0;q<n;q++){const b=q/n*6.283+rr(-.2,.2);const k=rr(.7,1);frond(V(x,y-.03,z),b,s*rr(.75,1.1),s*.36,(br?[.95,.62,.36]:[.62,.64,.44]).map(v=>v*k))}}
 // the forest's own bark and leaf materials, toned down
 mesh(bark,forestMat('oak',''),[.93,.89,.86]);mesh(pale,forestMat('wood',''),[1,.93,.83]);mesh(stone,forestMat('rock',''),[.87,.87,.84]);mesh(straw,lam(0xffffff,{vertexColors:true}));
 const lm=forestMat('oakleaf','');mesh(leaf,lm,[.75,.75,.75]).customDepthMaterial=leafDepth(lm);mesh(ivy,lm,[.75,.75,.75],false);mesh(fern,forestMat('fern',''),[.84,.84,.84],false);mesh(litter,lam(0xffffff,{vertexColors:true,side:T.DoubleSide}),[1,1,1],false);
 const ct=new T.CanvasTexture(cv);ct.anisotropy=8;mesh(cloth,lam(0xffffff,{map:ct,vertexColors:true,side:T.DoubleSide,alphaTest:.5}));scene.add(G);
 // solid parts, turned round like the tree itself
 for(const [x,z,r,h] of [[0,0,1.75,4],[-2.35,2.75,0.95,0.9],[0,3.55,0.55,0.6],[0.7,3.55,0.55,0.6],[1.3,3.55,0.55,0.6],[2.2,4.1,0.4,0.3]])block(-x,-z,r,h);
 for(const p of F)block(-p.x,-p.z,0.4,0.6);}
{ // the ruins themselves, one of each
  const sod=lam(0xa8a070);new THREE.TextureLoader().load('models/moss.jpg',tx=>{tx.wrapS=tx.wrapT=THREE.RepeatWrapping;tx.repeat.set(5,2);sod.map=tx;sod.color.setRGB(1.7,1.5,1.05);sod.needsUpdate=true;},undefined,e=>console.warn('moss.jpg',e));
  const beams=[],stones=[],rust=[],steel=[],discs=[],slabs=[],X=new THREE.Vector3(1,0,0),plank=lam(0x6b5a48);
  for(const S of RUINS){
    const c=Math.cos(S.rot),s=Math.sin(S.rot),at=(x,z)=>[S.x+x*c+z*s,S.z-x*s+z*c],y0=groundH(S.x,S.z);
    const beam=(ax,ay,az,bx,by,bz,w,list=beams)=>{const [x1,z1]=at(ax,az),[x2,z2]=at(bx,bz);list.push({a:new THREE.Vector3(x1,ay,z1),b:new THREE.Vector3(x2,by,z2),w});};
    const block=(x,z,r,h)=>{const [wx,wz]=at(x,z);gridAdd(blockG,wx,wz,{x:wx,z:wz,r,h});};
    const board=(x,y,z,w,l,ry,rx,rz)=>{const [wx,wz]=at(x,z),m=new THREE.Mesh(new THREE.BoxGeometry(w,0.05,l),plank);m.position.set(wx,y,wz);m.rotation.y=S.rot;m.rotateY(ry);m.rotateX(rx);m.rotateZ(rz);m.castShadow=m.receiveShadow=true;scene.add(m);};
    const slab=(x,y,z,w,h,d,ry=0,rx=0,rz=0)=>{const [wx,wz]=at(x,z);slabs.push({x:wx,y,z:wz,w,h,d,r:S.rot+ry,rx,rz,v:0.46+0.12*hash2(slabs.length,S.b),g:S.b===1?hash2(slabs.length,7)*0.65:0});};   // dressed stone or concrete
    const put=(geo,mat,x,y,z,rx=0,ry=0,rz=0)=>{const [wx,wz]=at(x,z),m=new THREE.Mesh(geo,mat);m.position.set(wx,y,wz);m.rotation.y=S.rot;m.rotateY(ry);m.rotateX(rx);m.rotateZ(rz);m.castShadow=m.receiveShadow=true;scene.add(m);return m;};
    // a painted board facing down the mountain, streaked by the rain
    const panel=(x,y,z,w,h,ry,rx,rz,cw,ch,paint)=>{const cv=document.createElement('canvas');cv.width=cw;cv.height=ch;const c=cv.getContext('2d');paint(c,cw,ch);for(let q=0;q<46;q++){c.fillStyle=q%3?'rgba(70,54,34,'+0.12*hash2(q,8)+')':'rgba(220,216,200,.12)';c.fillRect(hash2(q,5)*cw,hash2(q,6)*ch*0.7,2+hash2(q,7)*7,ch*(0.2+0.6*hash2(q,9)));}
      return put(new THREE.BoxGeometry(w,h,0.035),lam(0xffffff,{map:new THREE.CanvasTexture(cv)}),x,y,z,rx,ry+Math.PI,rz);};
    if(S.b===0){
      // a hillside gym (산속 헬스장) nobody comes to any more: home-made weights and painted bars out in the open
      const pipe=(ax,ay,az,bx,by,bz,w,col)=>{beam(ax,y0+ay,az,bx,y0+by,bz,w,steel);steel[steel.length-1].c=col;},plate=(ax,ay,az,bx,by,bz,w,col)=>{beam(ax,y0+ay,az,bx,y0+by,bz,w,discs);discs[discs.length-1].c=col;},YEL=0xe0bf62,GRN=0x86a58a,IRON=0x5b5e60,CEM=0x8d897d;
      // bench press: torn red vinyl, a bar on its stands, two iron plates one side and a cement one the other
      put(new THREE.BoxGeometry(0.34,0.09,1.3),lam(0x8a4a42),-0.9,y0+0.5,-0.1);put(new THREE.BoxGeometry(0.2,0.1,0.22),lam(0xb7a783),-0.86,y0+0.5,-0.45,0,0.4,0.03);
      for(const z of [-0.6,0.4])for(const x of [-1.05,-0.75])pipe(x,0,z,x,0.46,z,0.05,IRON);for(const x of [-1.35,-0.45]){pipe(x,0,0.5,x,1.08,0.5,0.07,YEL);pipe(x,1.08,0.5,x,1.16,0.42,0.05,YEL);pipe(x,0.03,0.15,x,0.03,0.85,0.06,YEL);}pipe(-1.35,0.35,0.5,-0.45,0.35,0.5,0.05,YEL);
      pipe(-1.95,1.09,0.46,0.15,1.14,0.46,0.045,0xc3c8c9);plate(-1.72,1.1,0.46,-1.66,1.1,0.46,0.5,IRON);plate(-1.64,1.1,0.46,-1.59,1.1,0.46,0.4,IRON);plate(-0.16,1.13,0.46,-0.06,1.13,0.46,0.42,CEM);
      plate(0.35,0.03,-0.75,0.35,0.09,-0.75,0.5,IRON);plate(0.44,0.09,-0.68,0.43,0.15,-0.69,0.4,IRON);plate(-2.05,0.05,-0.5,-2.0,0.15,-0.52,0.44,CEM);block(-0.9,0.3,0.45,1.1);block(-0.9,-0.35,0.35,0.6);
      // a sit-up board, dumb-bells on a plank, a cracked mirror propped on two posts
      put(new THREE.BoxGeometry(0.42,0.07,1.6),lam(0x4e6a5a),1.05,y0+0.42,0.5,-0.36);pipe(0.85,0,1.15,0.85,0.68,1.15,0.05,GRN);pipe(1.25,0,1.15,1.25,0.68,1.15,0.05,GRN);pipe(0.75,0.86,1.2,1.35,0.86,1.2,0.07,GRN);block(1.05,0.75,0.4,0.8);
      put(new THREE.BoxGeometry(2,0.06,0.32),plank,-1.3,y0+0.4,1.65);for(const x of [-2.1,-0.5])slab(x,y0+0.18,1.65,0.3,0.4,0.3);
      for(let q=0;q<5;q++){const x=q===4?-0.1:-2.1+q*0.44,y=q===4?0.09:0.52,z=q===4?1.1:1.65,r=0.16+0.02*(q%3),a=q===4?0.7:0.08;pipe(x-Math.sin(a)*0.13,y,z-Math.cos(a)*0.13,x+Math.sin(a)*0.13,y,z+Math.cos(a)*0.13,0.035,0xc3c8c9);for(const s of [-1,1])plate(x+s*Math.sin(a)*0.11,y,z+s*Math.cos(a)*0.11,x+s*Math.sin(a)*0.18,y,z+s*Math.cos(a)*0.18,r,q%2?CEM:IRON);}
      for(const x of [-2,-1.3,-0.6])block(x,1.65,0.35,0.6);
      panel(1.75,y0+0.86,1.72,0.9,1.65,0.12,-0.13,0.03,180,330,(c,w,h)=>{const g=c.createLinearGradient(0,0,w,h);g.addColorStop(0,'#8d9a9c');g.addColorStop(0.5,'#5f6d6b');g.addColorStop(1,'#39423c');c.fillStyle=g;c.fillRect(0,0,w,h);c.strokeStyle='rgba(225,232,230,.75)';c.lineWidth=1.6;for(let q=0;q<9;q++){let x=118,y=120;c.beginPath();c.moveTo(x,y);for(let k=0;k<5;k++){const a=q*0.7+(hash2(q,k)-0.5)*0.7;x+=Math.cos(a)*36;y+=Math.sin(a)*46;c.lineTo(x,y);}c.stroke();}c.strokeStyle='#4a3a2a';c.lineWidth=16;c.strokeRect(0,0,w,h);});for(const x of [1.4,2.1])pipe(x,-0.1,1.9,x,1.55,1.86,0.07,0xb9a08a);block(1.75,1.8,0.45,1.6);
      // chin-up bars at two heights, and parallel bars with one rail down
      for(const [z,h] of [[-2.1,2.35],[-0.5,2.35],[1.1,1.95]]){pipe(4,-0.1,z,4,h,z,0.1,GRN);block(4,z,0.12,2.3);}pipe(4,2.3,-2.1,4,2.3,-0.5,0.06,YEL);pipe(4,1.9,-0.5,4,1.9,1.1,0.06,YEL);
      for(const x of [-4.5,-3.9])for(const z of [-1.2,0.7]){pipe(x,-0.1,z,x,1.25,z,0.08,YEL);block(x,z,0.12,1.2);}pipe(-4.5,1.25,-1.45,-4.5,1.25,0.95,0.07,YEL);pipe(-3.9,1.25,0.95,-3.75,0.05,-1.5,0.07,YEL);
      // hoops left on the chin-up bars and in the leaves
      for(const [x,y,z,rx,ry,col] of [[4.02,1.52,0.2,0,1.62,0xc08a94],[4.05,1.47,0.42,0.06,1.4,0xc9b26a],[0.9,0.03,-1.9,1.57,0,0x8fb0b8]])put(new THREE.TorusGeometry(0.44,0.016,6,30),lam(col),x,y0+y,z,rx,ry);
    }else if(S.b===1){
      // a mineral spring (약수터): boulders and a stone-faced wall, a pipe still dripping into its trough, dippers left on their nails, and the notice that ended it
      for(let k=0;k<4;k++)for(let q=0;q<8-k;q++){const x=(q-(7-k)/2)*0.95+(hash2(q,k)-0.5)*0.4,[wx,wz]=at(x,1.35+0.3*k+0.5*hash2(q,k+1));stones.push({x:wx,y:y0-0.25+k*0.58-0.25*hash2(q,k+2),z:wz,s:0.85+0.4*hash2(q,k+3),r:q*1.7+k,t:(hash2(q,k+4)-0.5)*0.6});}
      for(let k=0;k<4;k++)for(let q=0;q<6;q++)if(!(k===3&&(q<1||q>4)||(k===1||k===2)&&(q===2||q===3)))slab(-1.75+q*0.7+(k%2?0.12:-0.05),y0+0.17+k*0.37,0.5+0.05*hash2(q,k),0.68,0.35,0.5,(hash2(q,k+3)-0.5)*0.08,(hash2(q,k+5)-0.5)*0.06,(hash2(q,k+7)-0.5)*0.05);
      slab(0.05,y0+0.76,0.52,1.36,0.74,0.4);panel(0.05,y0+0.86,0.31,1,0.48,0,0,0,240,115,(c,w,h)=>{c.fillStyle='#7d7f78';c.fillRect(0,0,w,h);for(let q=0;q<260;q++){c.fillStyle=q%3?'rgba(50,56,46,.16)':'rgba(190,192,180,.14)';c.fillRect(hash2(q,1)*w,hash2(q,2)*h,2+hash2(q,3)*7,2+hash2(q,4)*5);}c.font='bold 80px "Batang","Nanum Myeongjo",serif';c.textAlign='center';c.fillStyle='rgba(200,202,190,.5)';c.fillText('약 수',w/2+2,86);c.fillStyle='#2c302a';c.fillText('약 수',w/2,84);});
      beam(0.05,y0+0.55,0.5,0.05,y0+0.5,-0.02,0.08,steel);
      // the trough and what still runs into it
      slab(0.05,y0+0.1,-0.28,1.5,0.2,0.85);slab(0.05,y0+0.27,-0.66,1.5,0.26,0.13,0,0,0.02);slab(-0.64,y0+0.27,-0.28,0.13,0.27,0.8);slab(0.74,y0+0.26,-0.28,0.13,0.25,0.8);
      put(new THREE.PlaneGeometry(1.26,0.68),new THREE.MeshPhongMaterial({color:0x33443c,shininess:80,specular:0x6f7a78}),0.05,y0+0.33,-0.27,-Math.PI/2);
      put(new THREE.CylinderGeometry(0.012,0.018,0.2,6),lam(0xdce8ea,{transparent:true,opacity:0.6}),0.05,y0+0.42,-0.04).castShadow=false;
      for(let q=0;q<9;q++)put(new THREE.PlaneGeometry(0.11,0.07),lam([0xa8642e,0x8a5a2a,0xb98a3a][q%3],{side:THREE.DoubleSide}),-0.45+hash2(q,1),y0+0.336,-0.52+hash2(q,2)*0.45,-Math.PI/2,0,q).castShadow=false;
      {const m=put(new THREE.CircleGeometry(1,22),new THREE.MeshPhongMaterial({color:0x2a2418,shininess:70,specular:0x666a66}),0.5,y0+0.02,-1.35,-Math.PI/2);m.scale.set(1.15,0.62,1);m.castShadow=false;}
      for(let q=0;q<11;q++)slab(-1.6+(q%4)*0.95+0.25*hash2(q,1),y0-0.02+0.02*hash2(q,2),-1.15-(q/4|0)*0.72-0.2*hash2(q,3),0.62+0.3*hash2(q,8),0.09,0.5+0.16*hash2(q,9),(hash2(q,4)-0.5)*0.9,(hash2(q,5)-0.5)*0.05,(hash2(q,6)-0.5)*0.05);
      // dippers: three on the rail, one dropped
      beam(-2.5,y0-0.1,-0.55,-2.5,y0+1.35,-0.55,0.1);beam(-1.35,y0-0.1,-0.55,-1.3,y0+1.3,-0.55,0.1);beam(-2.65,y0+1.27,-0.55,-1.2,y0+1.22,-0.55,0.08);block(-2.5,-0.55,0.12,1.3);block(-1.32,-0.55,0.12,1.3);
      const bowl=new THREE.SphereGeometry(0.11,14,7,0,6.3,Math.PI/2,Math.PI/2);for(const [x,y,z,rx,rz,col] of [[-2.25,0.9,-0.62,-1.45,0.05,0xa85a4e],[-1.93,0.89,-0.62,-1.5,-0.06,0x6d8ea3],[-1.6,0.87,-0.62,-1.4,0.1,0xb7a45c],[-0.95,0.12,-1.5,0.12,0.4,0xa85a4e]]){const mat=lam(col,{side:THREE.DoubleSide}),m=put(bowl,mat,x,y0+y,z,rx,0,rz),h=new THREE.Mesh(new THREE.BoxGeometry(0.03,0.012,0.26),mat);h.position.set(0,-0.005,0.23);h.castShadow=true;m.add(h);}
      // the water-quality notice, a jug left behind, a stone to sit on
      for(const x of [1.75,2.75]){beam(x,y0-0.1,-0.75,x+0.05,y0+1.75,-0.75,0.09);block(x,-0.75,0.1,1.7);}
      panel(2.28,y0+1.25,-0.83,1.2,0.95,-0.04,0,0.05,360,285,(c,w,h)=>{c.fillStyle='#cfcab8';c.fillRect(0,0,w,h);c.fillStyle='#46604f';c.fillRect(0,0,w,56);c.textAlign='center';c.fillStyle='#e6e2d2';c.font='bold 32px "IBM Plex Sans KR",sans-serif';c.fillText('약수터 수질검사 안내',w/2,40);c.strokeStyle='rgba(60,60,50,.6)';c.lineWidth=2;c.fillStyle='#5b594d';c.font='22px "IBM Plex Sans KR",sans-serif';['일반세균','대장균군','탁도'].forEach((t,q)=>{c.strokeRect(24,76+q*44,w-48,44);c.fillText(t,100,106+q*44);c.fillText(q===1?'검출':'',250,106+q*44);});c.save();c.translate(w/2+18,190);c.rotate(-0.2);c.strokeStyle=c.fillStyle='rgba(164,52,40,.85)';c.lineWidth=6;c.strokeRect(-122,-36,244,72);c.font='bold 46px "IBM Plex Sans KR",sans-serif';c.fillText('음용 부적합',0,17);c.restore();});
      {const m=put(new THREE.CylinderGeometry(0.14,0.15,0.34,14),lam(0xa9b0a6),1.3,y0+0.15,-1.75,1.5,0.5,0),n=new THREE.Mesh(new THREE.CylinderGeometry(0.045,0.13,0.08,14),m.material),k=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.05,0.05,12),lam(0x4f7391));n.position.y=0.21;k.position.y=0.27;m.add(n,k);}
      slab(-2.5,y0+0.4,-2.1,1.4,0.17,0.46,0.35,0,0.04);slab(-2.95,y0+0.15,-1.95,0.32,0.36,0.36,0.3);slab(-2.05,y0+0.15,-2.27,0.32,0.36,0.36,0.4);
      for(const x of [-2.6,-1.8,-1,-0.2,0.6,1.4,2.2])block(x,0.75,0.5,1.6);for(const x of [-2,-0.9,0.1,1.1,2])block(x,2,0.8,1.8);for(const x of [-0.35,0.1,0.5])block(x,-0.3,0.42,0.4);block(-2.7,-2,0.35,0.5);block(-2.2,-2.2,0.35,0.5);
    }else if(S.b===5)sacredTree(S,block);
    else if(S.b===7){
      // a steel mast snapped two thirds of the way up, its top hanging down; weathered grey, with only a brace or two rusted
      const C4=[[-1,-1],[1,-1],[1,1],[-1,1]],leg=([a,b],t)=>[a*lerp(1.1,0.42,t)+0.7*t,y0-0.1+9*t,b*lerp(1.1,0.42,t)],top=([a,b],t)=>[1.1+3*t+b*0.1,y0+9-5.2*t+a*lerp(0.4,0.1,t),b*lerp(0.42,0.12,t)];
      C4.forEach((c4,q)=>{const n4=C4[(q+1)%4];beam(...leg(c4,0),...leg(c4,1),0.11,steel);beam(...top(c4,0),...top(c4,1),0.08,steel);block(c4[0]*1.05,c4[1]*1.05,0.2,5);
        for(let k=0;k<6;k++)if(hash2(k,q)>0.12){const a=k/6,b=(k+1)/6;const old=hash2(k,q)>0.88?rust:steel;beam(...leg(c4,a),...leg(n4,b),0.05,old);beam(...leg(c4,b),...leg(n4,b),0.05,old);}
        for(let k=0;k<4;k++)beam(...top(c4,k/4),...top(n4,(k+1)/4),0.04,steel);});
      for(const [x,z] of [[-5,3],[-4.4,-3.6]])beam(0.3,y0+6,0,x,y0,z,0.025,steel);
      for(let k=0;k<4;k++)beam(3.1+k*0.24,y0+4.9-k*0.4,-0.8+k*0.1,3.1+k*0.24,y0+4.9-k*0.4,0.8-k*0.1,0.04,steel);
    }else if(S.b===8){
      // village guardians (장승): one still up but leaning, the other on its back
      for(const [x,z,name,up] of [[-1.1,0,'천하대장군',1],[1.2,0.3,'지하여장군',0]]){
        const cv=document.createElement('canvas');cv.width=256;cv.height=512;const c=cv.getContext('2d');c.fillStyle='#6d5a45';c.fillRect(0,0,256,512);
        for(let q=0;q<150;q++){c.fillStyle=q%2?'rgba(40,30,22,.2)':'rgba(170,150,120,.13)';c.fillRect(hash2(q,1)*256,hash2(q,2)*400-60,1+hash2(q,3)*3,90+hash2(q,4)*160);}
        c.strokeStyle=c.fillStyle='#241a12';c.lineWidth=7;c.lineCap='round';c.beginPath();c.moveTo(88,74);c.quadraticCurveTo(104,48,122,72);c.moveTo(134,72);c.quadraticCurveTo(152,48,168,74);c.stroke();
        for(const X of [106,150]){c.fillStyle='#b8a98c';c.beginPath();c.ellipse(X,96,15,18,0,0,7);c.fill();c.lineWidth=4;c.stroke();c.fillStyle='#1c130d';c.beginPath();c.arc(X,98,6,0,7);c.fill();}
        c.lineWidth=5;c.beginPath();c.moveTo(124,100);c.quadraticCurveTo(100,150,128,150);c.quadraticCurveTo(156,150,132,100);c.stroke();
        c.fillStyle='#b8a98c';c.beginPath();c.ellipse(128,180,34,13,0,0,7);c.fill();c.stroke();for(let q=-2;q<3;q++){c.beginPath();c.moveTo(128+q*11,170);c.lineTo(128+q*11,190);c.stroke();}
        c.fillStyle='#1e150e';c.font='bold 48px "IBM Plex Sans KR",sans-serif';c.textAlign='center';[...name].forEach((ch,q)=>c.fillText(ch,128,256+q*52));
        const m=new THREE.Mesh(new THREE.CylinderGeometry(0.31,0.27,3,14),lam(0xffffff,{map:new THREE.CanvasTexture(cv)})),[wx,wz]=at(x,z);m.castShadow=m.receiveShadow=true;
        const hat=new THREE.Mesh(new THREE.CylinderGeometry(0.3,0.42,0.28,14),lam(0x54412f));hat.position.y=1.6;hat.castShadow=true;m.add(hat);
        if(up){m.position.set(wx,y0+1.35,wz);m.rotation.set(0.1,S.rot,0.14);block(x,z,0.35,2.8);}
        else{m.position.set(wx,y0+0.24,wz);m.rotation.y=S.rot+0.5;m.rotateX(Math.PI/2);block(x-0.4,z-0.7,0.4,0.5);block(x+0.4,z+0.7,0.4,0.5);}
        scene.add(m);}
      for(let q=0;q<9;q++){const [wx,wz]=at(-1.1+(hash2(q,5)-0.5)*1.5,(hash2(q,6)-0.5)*1.5);stones.push({x:wx,y:y0,z:wz,s:0.16+0.12*hash2(q,7),r:q});}
    }else if(S.b===9){
      // a water wheel (물레방아) stopped beside the creek, paddles missing, the mill behind it down to its posts
      const W=(a,r,x)=>[-2.7+x+Math.sin(a)*r*0.12,y0+1.35+Math.sin(a)*r,Math.cos(a)*r];
      for(let q=0;q<14;q++){const a=q/14*6.283,b=(q+1)/14*6.283;for(const x of [-0.42,0.42])if(!(x>0&&q===3)){beam(...W(a,1.9,x),...W(b,1.9,x),0.15);if(q%2===0)beam(...W(a,0.1,x),...W(a,1.9,x),0.11);}
        if(![2,3,8].includes(q))beam(...W(a,1.75,-0.5),...W(a,1.75,0.5),0.24);}
      beam(-3.5,y0+1.35,0,0.4,y0+1.35,0,0.26);for(const [x,h] of [[-1.7,1.3],[0.3,1.3]])for(const s of [-1,1])beam(x,y0-0.2,s*0.6,x,y0+h,0,0.2);
      for(const [x,z,h] of [[1,-1.6,2.4],[3.6,-1.6,1.3],[3.6,1.7,2.2],[1,1.7,2.4]]){beam(x,y0-0.1,z,x+0.1,y0+h,z,0.24);block(x,z,0.25,h);}
      beam(0.9,y0+2.4,-1.8,1.1,y0+2.4,1.9,0.2);beam(1,y0+2.4,1.7,3.8,y0+2.1,1.7,0.2);beam(3.7,y0+0.15,-2.2,1.2,y0+2.3,-0.4,0.18);
      for(let q=0;q<6;q++)board(1.3+q*0.42,y0+0.08+0.03*q,-0.2+hash2(q,3),0.36,2.4,hash2(q,4)*0.7-0.3,0,0.06);
      for(let q=0;q<5;q++)board(1.35+q*0.4,y0+1.1,1.78,0.34,2.1-0.5*hash2(q,8),0,Math.PI/2,0);
      block(-2.7,-1,0.7,2.8);block(-2.7,0,0.8,3.2);block(-2.7,1,0.7,2.8);for(let x=1.2;x<3.6;x+=0.7)block(x,1.75,0.35,2);
    }else if(S.b===10){
      // a stone pagoda (석탑) gone out of true, its top storey lying in the leaves
      slab(0,y0+0.18,0,2.7,0.42,2.7,0.05);slab(0.03,y0+0.72,0,1.9,0.74,1.9,0.02);slab(0.03,y0+1.18,0,2.25,0.2,2.25,0.04,0.02);
      let y=y0+1.28;for(let q=0;q<3;q++){const w=1.25-q*0.22,h=0.72-q*0.16,o=0.05+q*0.07;slab(o,y+h/2,0,w,h,w,q*0.07,0,-0.03*q);y+=h;slab(o,y+0.08,0,w+0.62,0.17,w+0.62,q*0.09,0,-0.03*q);slab(o,y+0.22,0,w+0.3,0.14,w+0.3,q*0.09,0,-0.03*q);y+=0.28;}
      slab(2.3,y0+0.22,-1.2,0.6,0.5,0.6,0.6,0.5,0.2);slab(1.9,y0+0.12,-2.1,1.1,0.17,1.1,0.9,0.12,0.1);slab(-2.1,y0+0.15,-1.3,0.4,0.4,0.4,0.3,0.7,0.4);
      block(0,0,1.5,4);block(1.9,-1.9,0.6,0.4);
    }else if(S.b===11){
      // a forgotten grave (무덤): an overgrown mound, its headstone tilting and the offering slab sunk to one side
      const m=new THREE.Mesh(new THREE.SphereGeometry(1,24,12,0,6.3,0,1.6),sod),[wx,wz]=at(0,1.2);{const p=m.geometry.attributes.position;for(let q=0;q<p.count;q++){const n=1+0.14*(vnoise(p.getX(q)*3+S.x,p.getZ(q)*3+p.getY(q)*2)-0.5);p.setXYZ(q,p.getX(q)*n,p.getY(q)*n,p.getZ(q)*n);}m.geometry.computeVertexNormals();}
      m.position.set(wx,y0-0.1,wz);m.scale.set(2.3,1.45,2.5);m.rotation.y=S.rot;m.castShadow=m.receiveShadow=true;scene.add(m);
      slab(-1.1,y0+0.75,-1.9,0.62,1.6,0.2,0.1,0.16,0.1);slab(-1.1,y0+0.05,-1.9,1,0.3,0.6,0.08);slab(0.5,y0+0.2,-1.9,1.5,0.18,0.95,-0.08,0.03,0.09);slab(0.1,y0+0.05,-1.9,0.3,0.3,0.5);slab(1,y0+0,-1.9,0.3,0.25,0.5);
      for(let q=0;q<22;q++){const a=q/22*3.6-0.25,[X,Z]=at(Math.cos(a)*3.5,1.2+Math.sin(a)*3.5);if(hash2(q,4)>0.25)stones.push({x:X,y:y0,z:Z,s:0.24+0.12*hash2(q,6),r:q});}
      for(const [x,z] of [[0,1.2],[-0.8,2.2],[0.8,2.2],[-0.8,0.2],[0.8,0.2]])block(x,z,1.35,1.2);block(-1.1,-1.9,0.4,1.5);block(0.5,-1.9,0.6,0.35);
    }else if(S.b===12){
      // a concrete guard post (벙커), its roof slab cracked in two
      slab(0,y0+0.5,-1.7,4.6,1.1,0.4);slab(-1.75,y0+1.35,-1.7,1.1,0.65,0.4);slab(1.85,y0+1.35,-1.7,0.9,0.65,0.4);slab(-2.1,y0+0.8,0.2,0.4,1.75,3.6);slab(2.1,y0+0.8,-0.5,0.4,1.75,2.2);slab(0,y0+0.8,2,4.6,1.75,0.4);
      slab(-1.15,y0+1.84,0.1,2.9,0.3,4.7,0,0,0.03);slab(1.45,y0+1.56,0.2,2.5,0.3,4.6,0.04,0.02,-0.3);slab(3,y0+0.2,1.7,0.9,0.4,0.7,0.7,0.2,0.3);
      {const [wx,wz]=at(0,0.1),m=new THREE.Mesh(new THREE.BoxGeometry(3.9,1.35,3.3),new THREE.MeshBasicMaterial({color:0x0c0e0d}));m.position.set(wx,y0+0.75,wz);m.rotation.y=S.rot;scene.add(m);}
      for(let k=0;k<3;k++)for(let q=0;q<11-k*2;q++)if(hash2(q,k+9)>0.22){const [wx,wz]=at(-2.5+k*0.25+q*0.5,-3.1);stones.push({x:wx,y:y0+0.08+k*0.24,z:wz,s:0.27,r:q});}
      for(let q=0;q<5;q++)beam(0.15+q*0.12,y0+1.7,-0.4+q*0.4,0.5+q*0.13,y0+1.95+0.2*hash2(q,2),-0.4+q*0.4,0.03,rust);
      for(let x=-2;x<=2;x+=0.8)for(let z=-1.6;z<=2;z+=0.8)block(x,z,0.55,2);for(let x=-2.4;x<=2.4;x+=0.6)block(x,-3.1,0.3,0.5);
    }else if(S.b===6){
      // an old pavilion (정자): a raised floor on stone feet, broken railings, and a tiled roof that sags with one side fallen through
      const R=3.1,roofY=(u,v,x)=>y0+5-1.95*Math.pow(u,0.72)+0.34*u*u*u*Math.pow(Math.abs(v),3)-0.09*x,side=(k,p,q)=>[[p,-q],[q,p],[-p,q],[-q,-p]][k],roof=(k,u,v,up=0)=>{const [x,z]=side(k,v*u*R,u*R);return [x,roofY(u,v,x)+up,z];};
      for(const [x,z,lean] of [[-1.75,-1.75,0],[1.75,-1.75,0.14],[-1.75,1.75,0],[1.75,1.75,0.08]]){slab(x,y0+0.15,z,0.6,0.5,0.6);beam(x,y0+0.35,z,x+lean,y0+3.15-0.09*x,z,0.27);}
      for(let k=0;k<4;k++){const [ax,az]=side(k,-1.95,1.75),[bx,bz]=side(k,1.95,1.75);beam(ax,y0+3.12-0.09*ax,az,bx,y0+3.12-0.09*bx,bz,0.24);beam(ax,y0+0.5,az,bx,y0+0.5,bz,0.2);
        if(k)for(const [h,from,to] of [[0.98,-1.75,k===1?0.3:1.75],[1.25,k===2?-0.4:-1.75,k===1?-0.2:1.75]]){const [cx,cz]=side(k,from,1.75),[dx,dz]=side(k,to,1.75);beam(cx,y0+h,cz,dx,y0+h-(to<1?0.3:0),dz,0.09);}
        if(k)for(let q=-2;q<3;q++)if(hash2(q+9,k)>0.3){const [x,z]=side(k,q*0.58,1.75);beam(x,y0+0.5,z,x,y0+1.22,z,0.08);}
        beam(...roof(k,0.02,1,-0.12),...roof(k,0.55,1,-0.12),0.17);beam(...roof(k,0.55,1,-0.12),...roof(k,1,1,-0.1),0.17);for(const v of [-0.6,-0.2,0.2,0.6])beam(...roof(k,0.25,v,-0.13),...roof(k,0.97,v,-0.13),0.1);}
      for(let q=0;q<10;q++)if(q!==6)board(-1.6+q*0.36,y0+0.62-(q===7?0.12:0),q===7?0.5:0,0.33,q===7?2.4:3.5,0,q===7?0.1:0,0);
      const cv=document.createElement('canvas');cv.width=cv.height=128;const c=cv.getContext('2d');for(let q=0;q<4;q++){const g=c.createLinearGradient(q*32,0,q*32+32,0);g.addColorStop(0,'#2c2f31');g.addColorStop(0.35,'#777b7a');g.addColorStop(0.6,'#4d5152');g.addColorStop(1,'#26292b');c.fillStyle=g;c.fillRect(q*32,0,32,128);}
      for(let q=0;q<4;q++){c.fillStyle='rgba(15,17,18,.55)';c.fillRect(0,q*32,128,4);}for(let q=0;q<60;q++){c.fillStyle='rgba(84,98,48,'+(0.12+0.3*hash2(q,1))+')';c.beginPath();c.arc(hash2(q,2)*128,hash2(q,3)*128,3+9*hash2(q,4),0,7);c.fill();}
      const tex=new THREE.CanvasTexture(cv);tex.wrapS=tex.wrapT=THREE.RepeatWrapping;const pos=[],uv=[],idx=[],N=10,W=14;
      for(let k=0;k<4;k++){const o=pos.length/3;for(let i=0;i<=N;i++)for(let j=0;j<=W;j++){const u=0.03+0.97*i/N,v=j/W*2-1,[x,y,z]=roof(k,u,v),[wx,wz]=at(x,z);pos.push(wx,y,wz);uv.push(v*u*R*0.9,u*2.6);
        if(i<N&&j<W&&!(k===1&&Math.hypot((i-6.5)/3,(j-9)/3.4)+0.5*(hash2(i,j)-0.5)<1)){const a=o+i*(W+1)+j,b=a+W+1;idx.push(a,b,a+1,a+1,b,b+1);}}}
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();
      const m=new THREE.Mesh(g,lam(0xffffff,{map:tex,side:THREE.DoubleSide}));m.castShadow=m.receiveShadow=true;scene.add(m);
      slab(0,y0+5.12,0,0.42,0.36,0.42,0.3);slab(0.1,y0+0.12,-2.5,1.3,0.3,0.6,0.05);
      for(let q=0;q<12;q++)slab(2.6+hash2(q,2)*1.3,y0+0.04+0.05*hash2(q,4),(hash2(q,3)-0.4)*2.6,0.34,0.05,0.3,q,(hash2(q,5)-0.5)*0.7,(hash2(q,6)-0.5)*0.7);
      for(let x=-1.6;x<=1.7;x+=0.8)for(let z=-1.6;z<=1.7;z+=0.8)block(x,z,0.55,1.2);
    }else for(const [x,z,n,k] of [[0,0,7,1.05],[2.1,0.9,5,0.8],[-1.9,1.3,6,0.7],[-1.1,-2,4,0.75],[1.6,-1.9,3,0.9],[3.4,-0.8,3,0.6]]){
      const g=cairn(n),[wx,wz]=at(x,z);g.position.set(wx,groundH(wx,wz)-0.1,wz);g.rotation.y=x*3;g.scale.setScalar(k);scene.add(g);block(x,z,0.65*k,1.8*k);}
  }
  const d1=new THREE.Vector3(),lay=len=>(o,d,c)=>{d.position.copy(o.a).add(o.b).multiplyScalar(0.5);d1.copy(o.b).sub(o.a);const l=d1.length();d.quaternion.setFromUnitVectors(X,d1.divideScalar(l));d.scale.set(l/len,o.w,o.w);if(o.c)c.setHex(o.c);else c.setRGB(0.8,0.8,0.76);};
  const rod=new THREE.CylinderGeometry(0.5,0.5,1,7);rod.rotateZ(Math.PI/2);instMesh(rod,lam(0x7d4a33),rust,lay(1));instMesh(rod,lam(0x9aa1a3),steel,lay(1));{const g=new THREE.CylinderGeometry(0.5,0.5,1,22);g.rotateZ(Math.PI/2);instMesh(g,lam(0xffffff),discs,lay(1));}
  instMesh(new THREE.BoxGeometry(1,1,1),rockMat,slabs,(o,d,c)=>{d.position.set(o.x,o.y,o.z);d.rotation.set(0,o.r,0);d.rotateX(o.rx);d.rotateZ(o.rz);d.scale.set(o.w,o.h,o.d);c.setRGB(o.v*(1-0.2*o.g),o.v*(0.99-0.1*o.g),o.v*(0.93-0.5*o.g));});   // g: moss, by the water
  const simpleBeams=instMesh(rod,lam(0x6b4a2b),beams,lay(1));
  const pebble=instMesh(new THREE.DodecahedronGeometry(1,0),lam(0x8c8577),stones,(o,d,c)=>{d.position.set(o.x,o.y,o.z);d.rotation.set(o.t||0,o.r,0);d.scale.setScalar(o.s);c.setRGB(1,1,1);});
  onForest(F=>{plank.map=forestMat('wood','').map;plank.color.setHex(0xc4b5a2);plank.needsUpdate=true;for(const p of F.parts('log0')){p.geo.computeBoundingBox();const s=p.geo.boundingBox.max.z-p.geo.boundingBox.min.z;instMesh(p.geo,p.mat,beams,(o,d,c)=>{lay(9.9)(o,d,c);d.scale.y/=s;d.scale.z/=s;});}scene.remove(simpleBeams);simpleBeams.dispose();
    const p=F.parts('stone0')[0];pebble.geometry=p.geo;pebble.material=p.mat;});
}

// summit cairn + a tall flag you can see from far away
let summitFlag=null;
const SUMMIT_H=groundH(SUMMIT_X,SUMMIT_Z);
const ALT0=420, ALT_SCALE=(1350-420)/SUMMIT_H;
{
  const g=cairn(7);
  const pole=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.11,12,6),lam(0x5a3a20));pole.position.set(1.6,6,0);pole.castShadow=true;g.add(pole);
  summitFlag=new THREE.Mesh(new THREE.PlaneGeometry(3,1.8,10,1),new THREE.MeshBasicMaterial({color:0xffb23e,side:THREE.DoubleSide}));
  summitFlag.position.set(3.1,11.0,0);summitFlag.scale.setScalar(1.6);g.add(summitFlag);
  g.position.set(SUMMIT_X,SUMMIT_H,SUMMIT_Z);scene.add(g);
}

// ---------------------------------------------------------------- characters
function box(w,h,d,m){const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.castShadow=true;return o;}
function cyl(rt,rb,h,m,seg){const o=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||8),m);o.castShadow=true;return o;}
const M={skin:lam(0xe2b48c),white:lam(0xece3cc),pants:lam(0x4a586b),wood:lam(0x8b5a2b),woodDark:lam(0x5e3c1e),straw:lam(0xd6b25e),dark:lam(0x2b2520)};

let headMesh=null;
const player=new THREE.Group();scene.add(player);
const hips=new THREE.Group();hips.position.y=0.92;player.add(hips);
const legs=[];
for(const sx of [-1,1]){const g=new THREE.Group();g.position.set(0.11*sx,0,0);const l=cyl(0.075,0.065,0.86,M.pants);l.position.y=-0.43;g.add(l);const f=box(0.12,0.08,0.24,M.dark);f.position.set(0,-0.88,0.05);g.add(f);hips.add(g);legs.push(g);}
const torso=new THREE.Group();hips.add(torso);
{const c=cyl(0.2,0.25,0.64,M.white);c.position.y=0.32;torso.add(c);
 const b=cyl(0.255,0.255,0.07,M.pants);b.position.y=0.04;torso.add(b);
 const hd=new THREE.Mesh(new THREE.SphereGeometry(0.15,12,10),M.skin);hd.position.y=0.8;hd.castShadow=true;torso.add(hd);headMesh=hd;
 const brim=cyl(0.33,0.33,0.025,M.straw,16);brim.position.y=0.9;torso.add(brim);
 const crown=cyl(0.12,0.15,0.13,M.straw,12);crown.position.y=0.97;torso.add(crown);
 const band=cyl(0.151,0.151,0.03,M.dark,12);band.position.y=0.93;torso.add(band);}
const arms=[];
for(const sx of [-1,1]){const g=new THREE.Group();g.position.set(0.27*sx,0.58,0);const a=cyl(0.055,0.05,0.56,M.white);a.position.y=-0.28;g.add(a);const hand=new THREE.Mesh(new THREE.SphereGeometry(0.05,8,6),M.skin);hand.position.y=-0.58;g.add(hand);torso.add(g);arms.push(g);}
{const st=cyl(0.022,0.026,1.25,M.woodDark,6);st.position.set(0,-0.85,0.06);arms[0].add(st);} // 작대기 in right hand

// 지게
const jige=new THREE.Group();jige.position.set(0,-0.2,-0.27);jige.rotation.x=-0.06;torso.add(jige);
for(const sx of [-1,1]){const p=cyl(0.03,0.04,1.75,M.wood,6);p.position.set(0.19*sx,0.72,0);p.rotation.z=sx*0.035;jige.add(p);
  const pr=new THREE.Group();pr.position.set(0.19*sx,0.28,0);pr.rotation.x=-(Math.PI/2-0.26);const pc=cyl(0.03,0.022,0.5,M.wood,6);pc.position.y=0.25;pr.add(pc);jige.add(pr);}
for(const y of [0.0,0.36,1.05,1.45]){const r=cyl(0.022,0.022,0.39-y*0.035,M.wood,6);r.rotation.z=Math.PI/2;r.position.y=y;jige.add(r);}
{const pad=box(0.3,0.42,0.06,M.straw);pad.position.set(0,0.62,0.07);jige.add(pad);
 for(const sx of [-1,1]){const s=box(0.045,0.62,0.02,M.dark);s.position.set(0.12*sx,0.78,0.16);s.rotation.x=0.25;jige.add(s);}}
const radioPivot=new THREE.Group();radioPivot.position.set(0,0.36,-0.14);jige.add(radioPivot);

// The load on the 지게: a person sitting on the prongs, back to the frame, facing backward (-z) with legs dangling.
function makeRadio(){
  const g=new THREE.Group();
  const coat=lam(0x7a8f6a),pants=lam(0x9a8466),hair=lam(0x2a221c);
  const seat=box(0.32,0.14,0.26,pants);seat.position.set(0,0.07,-0.02);g.add(seat);
  const body=cyl(0.14,0.17,0.44,coat,10);body.position.set(0,0.36,0.03);g.add(body);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.12,12,10),M.skin);head.position.set(0,0.7,0.02);head.castShadow=true;g.add(head);
  const hairCap=new THREE.Mesh(new THREE.SphereGeometry(0.127,12,8,0,Math.PI*2,0,Math.PI*0.55),hair);hairCap.position.copy(head.position);hairCap.rotation.x=0.35;g.add(hairCap);
  for(const sx of [-1,1]){
    const thigh=cyl(0.06,0.055,0.28,pants);thigh.rotation.x=Math.PI/2;thigh.position.set(0.08*sx,0.08,-0.24);g.add(thigh);
    const shin=cyl(0.05,0.045,0.26,pants);shin.position.set(0.08*sx,-0.05,-0.37);g.add(shin);
    const foot=box(0.09,0.06,0.15,M.dark);foot.position.set(0.08*sx,-0.19,-0.41);g.add(foot);
    const arm=cyl(0.045,0.04,0.36,coat);arm.position.set(0.19*sx,0.36,-0.04);arm.rotation.set(0.35,0,-0.12*sx);g.add(arm);
    const hand=new THREE.Mesh(new THREE.SphereGeometry(0.045,8,6),M.skin);hand.position.set(0.21*sx,0.2,-0.11);g.add(hand);
  }
  return g;
}
// First person: you see your own arms, 작대기 and legs; only the head is hidden (it still casts a shadow).
const HK={ready:false,full:true,head:[],friendHead:[]};   // the redwood hiker model, see loadHiker
const bodyMeshes=[];
player.traverse(o=>{if(o.isMesh){o.material=o.material.clone();bodyMeshes.push(o);}});
const headParts=torso.children.filter(o=>o.isMesh&&o.position.y>=0.75);   // head, hat brim, crown, band
function setBodyVisible(full){const own=full||riding(),friend=full||!riding();for(const m of bodyMeshes){const show=own||!headParts.includes(m);m.material.colorWrite=show;m.material.depthWrite=show;}
  HK.full=full;for(const m of HK.head)m.material.colorWrite=m.material.depthWrite=own;for(const m of HK.friendHead)m.material.colorWrite=m.material.depthWrite=friend;}
const radio=makeRadio();radioPivot.add(radio);
// radioSquash sits at the contact point with no rotation so a bounce can squash the radio in world space
const radioSquash=new THREE.Group();scene.add(radioSquash);
const radioHolder=new THREE.Group();radioHolder.position.y=0.2;radioSquash.add(radioHolder);
const marker=new THREE.Mesh(new THREE.ConeGeometry(0.22,0.45,4),new THREE.MeshBasicMaterial({color:0xff8a4a}));marker.rotation.x=Math.PI;marker.visible=false;scene.add(marker);

// ---------------------------------------------------------------- hiker model
// models/hiker.glb: the hiker, the 지게 and the friend on it share one skeleton. The simple shapes above stay as the
// rig that drives the game (balance, camera height, pickup point) and are only hidden once the model is in.
const _hp=new THREE.Vector3(),_hc=new THREE.Vector3(),HIKER_MATS={};
function dressHiker(o,own){const s=o.userData.src||(o.userData.src=o.material),k=s.name+own,mats=HIKER_MATS;if(!mats[k]){for(const t of [s.map,s.normalMap])if(t)t.encoding=THREE.LinearEncoding;
    const p={map:s.map,color:0xffffff,side:s.side,alphaTest:s.alphaTest,transparent:s.transparent,skinning:true};
    mats[k]=s.normalMap?new THREE.MeshPhongMaterial(Object.assign(p,{normalMap:s.normalMap,specular:0x141210,shininess:12})):new THREE.MeshLambertMaterial(p);}
  mats[k].color.setScalar(1.25);o.material=mats[k];o.frustumCulled=false;o.castShadow=!s.transparent;o.receiveShadow=true;}
function rigHiker(H,g){
  const root=g.scene,bone={};root.traverse(o=>{if(o.isBone)bone[o.name]=o;if(o.isSkinnedMesh&&o.name==='SafetyRope')H.rope=o;});
  const mixer=new THREE.AnimationMixer(root);H.act={};for(const c of g.animations){
    c.tracks=c.tracks.filter(t=>!/^FriendSeat\./.test(t.name));const a=mixer.clipAction(c);a.play();a.setEffectiveWeight(0);a.timeScale=0;H.act[c.name]=a;}
  // the friend hangs from a pivot at the seat, so he can rock on the 지게, fall off and be picked up again
  const seat=bone.FriendSeat,hip=new THREE.Vector3(-bone.FriendHips.position.x,bone.FriendHips.position.y-0.1,-bone.FriendHips.position.z);
  H.sway=new THREE.Group();H.at=seat.position.clone().add(hip);H.jige=bone.JigeBone;H.sway.add(seat);seat.position.copy(hip).negate();
  Object.assign(H,{ready:true,root,mixer,neck:bone.Neck,friendEye:bone.FriendHead,on:null,w:{}});
}
if(THREE.GLTFLoader)new THREE.GLTFLoader().load('models/hiker.glb',g=>{
  const root=g.scene,skins=[];root.traverse(o=>{if(o.isSkinnedMesh)skins.push(o);});
  const HEAD=/^(Friend)?(Head|Jaw|(Left|Right)(Eye|UpperLid|LowerLid))$/;
  for(const o of skins){
    const friend=o.name.startsWith('Friend'),list=friend?HK.friendHead:HK.head,key=friend?'friendHead':'head';
    if(/^(Friend)?Body$/.test(o.name)){ // face and hands are one mesh: split off the head so first person can hide it but keep its shadow
      const G=o.geometry,ix=G.index.array,J=G.attributes.skinIndex,W=G.attributes.skinWeight,B=o.skeleton.bones,a=[],b=[];
      const isHead=v=>{let s=0;for(let k=0;k<4;k++)if(HEAD.test(B[J.getComponent?J.getComponent(v,k):J.array[v*4+k]].name))s+=W.array[v*4+k]/(W.normalized?255:1);return s>0.35;};
      for(let i=0;i<ix.length;i+=3)(isHead(ix[i])||isHead(ix[i+1])||isHead(ix[i+2])?b:a).push(ix[i],ix[i+1],ix[i+2]);
      const h=o.clone();h.geometry=new THREE.BufferGeometry();for(const n in G.attributes)h.geometry.setAttribute(n,G.attributes[n]);h.geometry.setIndex(b);G.setIndex(a);
      h.userData={src:o.material};h.bind(o.skeleton,o.bindMatrix);o.parent.add(h);dressHiker(o,'');dressHiker(h,key);list.push(h);
    }else{const head=/^(Friend)?(Hair|Eyes|Eyebrows|Eyelashes|Cap)$/.test(o.name);dressHiker(o,head?key:'');if(head)list.push(o);}
  }
  rigHiker(HK,g);
  for(const m of bodyMeshes)m.visible=false;for(const m of radio.children)m.visible=false;
  player.add(root);setBodyVisible(HK.full);
},undefined,e=>console.warn('hiker.glb',e));
// H: a rigged hiker; p: whose walk it shows ({x,y,z,yaw,speed,step,busy}); dropped: what the friend lies on once he has fallen off
function poseHiker(H,p,carried,tilt,dropped,dt){
  if(H.on!==carried){H.on=carried;if(carried){H.jige.add(H.sway);H.sway.position.copy(H.at);}else{dropped.add(H.sway);H.sway.position.set(0,0.1,0);H.sway.rotation.set(0,0,0);}H.rope.visible=carried;}
  if(carried)H.sway.rotation.copy(tilt);
  // walk, climb or descend by how fast and how steeply you are going; the steps follow the game's own step counter
  const fx=Math.sin(p.yaw)*0.6,fz=Math.cos(p.yaw)*0.6,grade=(walkH(p.x+fx,p.z+fz,p.y)-walkH(p.x-fx,p.z-fz,p.y))/1.2;
  const mv=smoothstep(0.15,0.9,Math.abs(p.speed)),up=smoothstep(0.1,0.36,grade),dn=smoothstep(0.08,0.25,-grade),run=smoothstep(4.2,5.2,Math.abs(p.speed)),kneel=p.busy>0?Math.sin(clamp(p.busy/0.6,0,1)*Math.PI)*0.8:0,flat=1-up-dn,k=1-Math.exp(-dt*9);
  const want={Idle:(1-mv)*(1-up),ClimbIdle:(1-mv)*up,Walk:mv*flat*(1-run),Hurry:mv*flat*run,Climb:mv*up,Descend:mv*dn},ph=((p.step/(Math.PI*2))%1+1)%1;
  for(const n in H.act){const a=H.act[n],d=a.getClip().duration,t=n==='Rest'?kneel:(want[n]||0)*(1-kneel);H.w[n]=lerp(H.w[n]===undefined?t:H.w[n],t,k);a.setEffectiveWeight(H.w[n]);a.time=/Idle|Rest/.test(n)?clock%d:ph*d;}
  H.mixer.update(0);
}
function updateHiker(dt){
  if(!HK.ready)return;
  poseHiker(HK,P,R.state==='carried',radioPivot.rotation,radio,dt);
  // first person: keep the leaning neck behind your eyes
  let z=0;if(!HK.full&&!riding()){HK.root.position.z=0;HK.neck.getWorldPosition(_hp);_hc.copy(camera.position).sub(_hp);z=Math.min(0,_hc.x*Math.sin(P.yaw)+_hc.z*Math.cos(P.yaw)-0.2);}
  HK.root.position.z=z;
}

// ---------------------------------------------------------------- audio
let AC=null,master,musicBus,musicGain,staticGain,radioOut,muted=false,radioVol=1;
const BEAT=60/112;
const MEL=[[64,1],[67,1],[69,1.5],[67,.5],[64,1],[62,1],[60,2],
           [62,1],[64,1],[67,1],[69,.5],[72,.5],[69,1],[67,1],[64,2],
           [69,1],[72,1],[74,1.5],[72,.5],[69,1],[67,1],[69,2],
           [67,1],[64,1],[62,1],[64,.5],[62,.5],[60,4]];
const BARS=[48,43,45,48,41,48,43,48];
let mi=0,bi=0,tNextMel=0,tNextBass=0,tNextTick=0;
function midiF(m){return 440*Math.pow(2,(m-69)/12);}
function radioDetune(){if(R.state!=='carried')return (Math.random()-.5)*70;return clamp(Math.hypot(Math.max(0,B.pitch),B.roll)*45,0,40)*(Math.random()<.5?-1:1);}
function playNote(m,t,dur,type,vol){
  const o=AC.createOscillator(),g=AC.createGain();o.type=type;o.frequency.value=midiF(m);o.detune.value=radioDetune();
  g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+0.015);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
  o.connect(g);g.connect(musicBus);o.start(t);o.stop(t+dur+0.05);
}
let noiseBuf=null;
function playNoise(t,dur,vol,freq,dest){const s=AC.createBufferSource();s.buffer=noiseBuf;const f=AC.createBiquadFilter();f.type='bandpass';f.frequency.value=freq;f.Q.value=1.2;const g=AC.createGain();g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);s.connect(f);f.connect(g);g.connect(dest||master);s.start(t,Math.random()*1.5);s.stop(t+dur+0.02);}
function scheduler(){
  if(!AC)return;const ahead=AC.currentTime+0.3;
  while(tNextMel<ahead){const n=MEL[mi];playNote(n[0],tNextMel,n[1]*BEAT*0.92,'triangle',0.2);playNote(n[0]+12,tNextMel,n[1]*BEAT*0.5,'square',0.025);tNextMel+=n[1]*BEAT;mi=(mi+1)%MEL.length;}
  while(tNextBass<ahead){const root=BARS[(bi>>1)%BARS.length],m=(bi&1)?root+7:root;playNote(m,tNextBass,BEAT*1.6,'sine',0.26);tNextBass+=BEAT*2;bi=(bi+1)%(BARS.length*2);}
  while(tNextTick<ahead){playNoise(tNextTick+BEAT*0.5,0.05,0.05,7000,musicBus);tNextTick+=BEAT;}
}
function initAudio(){
  if(AC)return;
  try{AC=new (window.AudioContext||window.webkitAudioContext)();}catch(e){AC=null;return;}
  master=AC.createGain();master.gain.value=0.7;master.connect(AC.destination);
  radioOut=AC.createGain();radioOut.gain.value=radioVol*radioVol;radioOut.connect(master);   // everything the radio plays: music and static
  musicBus=AC.createGain();
  const hp=AC.createBiquadFilter();hp.type='highpass';hp.frequency.value=280;
  const lp=AC.createBiquadFilter();lp.type='lowpass';lp.frequency.value=3200;
  const shaper=AC.createWaveShaper();const cv=new Float32Array(256);for(let i=0;i<256;i++){const x=i/128-1;cv[i]=Math.tanh(x*1.8);}shaper.curve=cv;
  musicGain=AC.createGain();musicGain.gain.value=0.5;
  musicBus.connect(hp);hp.connect(shaper);shaper.connect(lp);lp.connect(musicGain);musicGain.connect(radioOut);
  noiseBuf=AC.createBuffer(1,AC.sampleRate*2,AC.sampleRate);const d=noiseBuf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
  const ns=AC.createBufferSource();ns.buffer=noiseBuf;ns.loop=true;const nf=AC.createBiquadFilter();nf.type='bandpass';nf.frequency.value=2600;nf.Q.value=0.5;
  staticGain=AC.createGain();staticGain.gain.value=0;ns.connect(nf);nf.connect(staticGain);staticGain.connect(radioOut);ns.start();
  const ws=AC.createBufferSource();ws.buffer=noiseBuf;ws.loop=true;const wl=AC.createBiquadFilter();wl.type='lowpass';wl.frequency.value=900;
  waterGain=AC.createGain();waterGain.gain.value=0;ws.connect(wl);wl.connect(waterGain);waterGain.connect(master);ws.start(0,0.7);
  tNextMel=tNextBass=tNextTick=AC.currentTime+0.1;
  setInterval(scheduler,60);
}
// what the carrier hears, the friend on the 지게 hears too
function hush(name,x){relay(name,x||0);return ghost||!AC;}
function playThud(v){if(hush('Thud',v))return;const t=AC.currentTime;const o=AC.createOscillator(),g=AC.createGain();o.type='sine';o.frequency.setValueAtTime(140,t);o.frequency.exponentialRampToValueAtTime(45,t+0.18);g.gain.setValueAtTime(Math.min(0.6,v*0.12),t);g.gain.exponentialRampToValueAtTime(0.0001,t+0.22);o.connect(g);g.connect(master);o.start(t);o.stop(t+0.25);playNoise(t,0.25,Math.min(0.5,v*0.1),900);}
function playBoing(n){if(hush('Boing',n))return;const t=AC.currentTime,v=0.34/n;const o=AC.createOscillator(),g=AC.createGain();o.type='sine';
  o.frequency.setValueAtTime(150+n*30,t);o.frequency.exponentialRampToValueAtTime(560+n*70,t+0.11);o.frequency.exponentialRampToValueAtTime(320,t+0.32);
  g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(v,t+0.01);g.gain.exponentialRampToValueAtTime(0.0001,t+0.36);
  o.connect(g);g.connect(master);o.start(t);o.stop(t+0.4);playNoise(t,0.08,v*0.6,1100);}
let waterGain=null;
function playGust(){if(hush('Gust'))return;const t=AC.currentTime,s=AC.createBufferSource();s.buffer=noiseBuf;const f=AC.createBiquadFilter();f.type='bandpass';f.frequency.setValueAtTime(400,t);f.frequency.linearRampToValueAtTime(900,t+0.8);f.frequency.linearRampToValueAtTime(300,t+2);f.Q.value=0.7;const g=AC.createGain();g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(0.35,t+0.5);g.gain.exponentialRampToValueAtTime(0.0001,t+2.2);s.connect(f);f.connect(g);g.connect(master);s.start(t,Math.random());s.stop(t+2.3);}
function playRumble(){if(hush('Rumble'))return;const t=AC.currentTime,s=AC.createBufferSource();s.buffer=noiseBuf;const f=AC.createBiquadFilter();f.type='lowpass';f.frequency.value=220;const g=AC.createGain();g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(0.55,t+0.25);g.gain.exponentialRampToValueAtTime(0.0001,t+1.6);s.connect(f);f.connect(g);g.connect(master);s.start(t,Math.random());s.stop(t+1.7);}
function playSquelch(){if(hush('Squelch'))return;const t=AC.currentTime;playNoise(t,0.12,0.18,320);}
function playCrunch(){if(hush('Crunch'))return;const t=AC.currentTime;playNoise(t,0.18,0.3,1500);playNoise(t+0.05,0.25,0.25,500);}
function playClick(){if(hush('Click'))return;const t=AC.currentTime;playNoise(t,0.05,0.25,3000);playNoise(t+0.08,0.05,0.2,2000);}
function playWin(){if(!AC)return;const t=AC.currentTime+0.05;[72,76,79,84].forEach((m,i)=>{const o=AC.createOscillator(),g=AC.createGain();o.type='triangle';o.frequency.value=midiF(m);g.gain.setValueAtTime(0.0001,t+i*0.13);g.gain.exponentialRampToValueAtTime(0.25,t+i*0.13+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+i*0.13+0.6);o.connect(g);g.connect(master);o.start(t+i*0.13);o.stop(t+i*0.13+0.7);});}
function setMuted(m){muted=m;$('muteBtn').firstChild.nodeValue=m?'소리 켜기 ':'소리 끄기 ';if(master)master.gain.setTargetAtTime(m?0:0.7,AC.currentTime,0.05);}
function setRadioVol(v){radioVol=Math.round(clamp(v,0,1)*20)/20;const s=$('volRange');s.value=Math.round(radioVol*100);$('volNum').textContent=s.value+'%';
  if(radioOut)radioOut.gain.setTargetAtTime(radioVol*radioVol,AC.currentTime,0.05);try{localStorage.setItem('jige-radio-vol',String(radioVol));}catch(e){}}
{let v=NaN;try{v=parseFloat(localStorage.getItem('jige-radio-vol'));}catch(e){}setRadioVol(isFinite(v)?v:1);
  const s=$('volRange');s.addEventListener('input',()=>{initAudio();setRadioVol(s.value/100);});
  s.addEventListener('pointerup',()=>canvas.focus());s.addEventListener('keydown',e=>{if(e.code.startsWith('Arrow'))e.stopPropagation();});}   // arrow keys move the slider, not the hiker
$('muteBtn').addEventListener('click',()=>{initAudio();setMuted(!muted);canvas.focus();});

// ---------------------------------------------------------------- game state
const P={x:0,z:0,y:0,yaw:0,pitch:0,vx:0,vz:0,speed:0,accel:0,lat:0,lean:0,side:0,step:0,busy:0,grace:0,ease:0,slip:0,
  yawPrev:0,yawVel:0,yawVelPrev:0,shake:0,stair:-1,zone:-1,wasBridge:false,wasWet:false,mudStep:0,deckVel:0,deckAcc:0};
const B={pitch:0,roll:0,pv:0,rv:0};
const R={state:'carried',pos:new THREE.Vector3(),vel:new THREE.Vector3(),ang:new THREE.Vector3(),q:new THREE.Quaternion(),rest:0,pick:0,from:new THREE.Vector3(),fromQ:new THREE.Quaternion(),bounces:0,air:false,fallT:0,squash:0};
// 떨어질 때마다 1~3번 중 무작위로 튀고, 그다음 땅에 닿으면 그 자리에서 멈춘다
// the climb is saved in both browsers as they go, so either of them can carry on from there
function okSave(s){return !!s&&Number.isInteger(s.seed)&&[s.x,s.z,s.t,s.drops].every(num)&&inMap(s.x,s.z)&&s.t>=0&&s.drops>=0;}
function loadSave(){try{const s=JSON.parse(localStorage.getItem('jige-save-round'));return okSave(s)?s:null;}catch(e){return null;}}
function hereSave(){const s=loadSave();return s&&s.seed===LAYOUT_SEED?s:null;}
function keepSave(s){try{if(s)localStorage.setItem('jige-save-round',JSON.stringify(s));else localStorage.removeItem('jige-save-round');}catch(e){}}
let saveT=0;
function autoSave(dt){   // every 10 seconds, but never on a bridge, in the canyon or on a slope too steep to stand on
  if(game!=='play'||R.state!=='carried'||(saveT+=dt)<10||P.busy>0||Math.abs(riverD(P.x,P.z))<45||slopeAt(P.x,P.z)>0.7)return;
  saveT=0;keepSave({seed:LAYOUT_SEED,x:P.x,z:P.z,t:elapsed,drops});}
let game='title',elapsed=0,drops=0,clock=0,titleT=0,toastT=0;
const FALL=0.85,NO_RETURN=0.62,FWD_LIMIT=-0.12;
const keys=new Set();
const camState={pos:new THREE.Vector3(),look:new THREE.Vector3(),drag:false,lx:0,ly:0};

function reset(){
  const S=hereSave();saveT=0;
  P.x=S?S.x:START[0];P.z=S?S.z:START[1];P.yaw=Math.atan2(SUMMIT_X-P.x,SUMMIT_Z-P.z);P.pitch=0.05;P.vx=0;P.vz=0;P.speed=0;P.accel=0;P.lat=0;P.lean=0;P.side=0;P.busy=0;
  P.yawPrev=P.yaw;P.yawVel=0;P.yawVelPrev=0;P.shake=0;P.stair=-1;P.zone=-1;
  P.y=walkH(P.x,P.z);P.ease=P.slip=0;
  B.pitch=0;B.roll=0;B.pv=0;B.rv=0;
  attachRadio();elapsed=S?S.t:0;drops=S?S.drops:0;$('drops').textContent=drops;
  if(typeof evEnd==='function'&&EV){evEnd();EV.t=45;EV.last=-1;}
}
function attachRadio(){radioPivot.add(radio);radio.position.set(0,0,0);radio.rotation.set(0,0,0);R.state='carried';R.squash=0;radioSquash.scale.set(1,1,1);marker.visible=false;}
function syncHolder(){
  radioSquash.position.set(R.pos.x,R.pos.y-0.2,R.pos.z);radioHolder.quaternion.copy(R.q);
  const s=R.squash*R.squash;radioSquash.scale.set(1+0.3*s,1-0.4*s,1+0.3*s);
}

// ghost: the friend's browser replaying a hazard only to show it; what it does comes from the carrier
let ghost=false;
// forFriend: what the friend on the 지게 reads instead ('' = nothing)
function toast(msg,dur,forFriend){if(ghost)return;if(forFriend!=='')relay('toast',forFriend||msg,dur||2.2);const t=$('toast');t.textContent=msg;t.classList.add('show');toastT=dur||2.2;}

// input
const GAME_KEYS=new Set(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
addEventListener('keydown',e=>{
  if(GAME_KEYS.has(e.code))e.preventDefault();
  const dv=e.code==='Minus'||e.code==='NumpadSubtract'?-0.1:e.code==='Equal'||e.code==='NumpadAdd'?0.1:0;
  if(dv&&!e.ctrlKey&&!e.metaKey){initAudio();setRadioVol(radioVol+dv);if(game==='play')toast('라디오 볼륨 '+Math.round(radioVol*100)+'%',1,'');}
  if(e.repeat)return;keys.add(e.code);
  if(e.code==='KeyM'){initAudio();setMuted(!muted);}
  if(e.code==='KeyT')showMap($('mapBox').hidden);
  if(e.code==='Space'||e.code==='KeyF')tryPickup();
  if(e.code==='KeyR'&&game==='play'&&e.shiftKey&&!riding()){reset();}
});
addEventListener('keyup',e=>keys.delete(e.code));
addEventListener('blur',()=>keys.clear());
const k=c=>keys.has(c);
// mouse look: click the view to lock the mouse (Esc releases it). Where pointer lock is not
// available (touch, some embedded frames) dragging the view does the same.
const LOOK_SENS=0.0022;
let locked=false;
const isTouch=!!(window.matchMedia&&matchMedia('(pointer: coarse)').matches);
function look(dx,dy){if(!isFinite(dx)||!isFinite(dy))return;dx=clamp(dx,-300,300);dy=clamp(dy,-300,300);
  if(riding()){SEAT.yaw=clamp(SEAT.yaw-dx*LOOK_SENS,-2.7,2.7);SEAT.pitch=clamp(SEAT.pitch-dy*LOOK_SENS,-1.2,1.25);return;}
  P.yaw-=dx*LOOK_SENS;P.pitch=clamp(P.pitch-dy*LOOK_SENS,-1.35,1.25);}
function requestLook(){
  if(game!=='play'||isTouch||!canvas.requestPointerLock)return;
  try{const pr=canvas.requestPointerLock();if(pr&&pr.catch)pr.catch(()=>{});}catch(e){}
}
function updateLookHint(){$('lookHint').hidden=locked||game!=='play'||isTouch;}
document.addEventListener('pointerlockchange',()=>{locked=document.pointerLockElement===canvas;updateLookHint();});
addEventListener('mousemove',e=>{if(locked)look(e.movementX||0,e.movementY||0);});
canvas.addEventListener('pointerdown',e=>{canvas.focus();if(AC&&AC.state==='suspended')AC.resume();if(e.pointerType==='mouse'&&!locked)requestLook();camState.drag=true;camState.lx=e.clientX;camState.ly=e.clientY;try{canvas.setPointerCapture(e.pointerId);}catch(_){}});
canvas.addEventListener('pointermove',e=>{if(!camState.drag||locked)return;look((e.clientX-camState.lx)*1.4,(e.clientY-camState.ly)*1.4);camState.lx=e.clientX;camState.ly=e.clientY;});
canvas.addEventListener('pointerup',()=>{camState.drag=false;});
canvas.addEventListener('pointercancel',()=>{camState.drag=false;});

// touch pad
if(window.matchMedia&&matchMedia('(pointer: coarse)').matches){
  $('touch').hidden=false;$('help').hidden=true;
  document.querySelectorAll('.tbtn').forEach(b=>{const code=b.dataset.key;
    const on=e=>{e.preventDefault();initAudio();keys.add(code);b.classList.add('on');if(code==='Space'||code==='KeyF')tryPickup();};
    const off=e=>{keys.delete(code);b.classList.remove('on');};
    b.addEventListener('pointerdown',on);b.addEventListener('pointerup',off);b.addEventListener('pointercancel',off);b.addEventListener('pointerleave',off);});
}

function startGame(){
  initAudio();if(AC&&AC.state==='suspended')AC.resume();
  reset();game='play';DRIFT.on=0;DRIFT.t=60+Math.random()*90;document.body.classList.remove('title');$('titleScreen').hidden=true;$('winScreen').hidden=true;canvas.focus();
  SEAT.yaw=SEAT.pitch=0;SEAT.on='';setBodyVisible(false);requestLook();updateLookHint();
  toast(hereSave()?'지난번 자리에서 이어서 출발해요':riding()?'지게에 탔어요. 몸을 기울여 균형을 잡아 주세요':'길은 없어요. 친구를 태우고 정상을 찾아가세요',2.6,'');
}
$('startBtn').addEventListener('click',startGame);
$('againBtn').addEventListener('click',()=>{if(NET.both)startGame();else toTitle();});   // the friend has left: wait for one at the title
function toTitle(){if(document.exitPointerLock&&locked)document.exitPointerLock();
  reset();game='title';document.body.classList.add('title');$('winScreen').hidden=true;$('titleScreen').hidden=false;$('compass').style.visibility='';updateLookHint();}

// ---------------------------------------------------------------- radio physics
const _v=new THREE.Vector3(),_v2=new THREE.Vector3(),_q=new THREE.Quaternion(),_e=new THREE.Euler();
const UP=new THREE.Vector3(0,1,0);
function detachRadio(){radioHolder.add(radio);radio.position.set(0,-0.17,0);radio.scale.set(1,1,1);radio.rotation.set(0,0,0);}
function dropRadio(){
  if(ghost||R.state!=='carried')return;
  drops++;$('drops').textContent=drops;
  radio.updateWorldMatrix(true,false);
  const fx=Math.sin(P.yaw),fz=Math.cos(P.yaw),rx=-Math.cos(P.yaw),rz=Math.sin(P.yaw);
  // center of radio in world
  radio.getWorldPosition(R.pos);radio.getWorldQuaternion(R.q);
  _v.set(0,0.17,0).applyQuaternion(R.q);R.pos.add(_v);
  const pb=Math.max(0,B.pitch),dirx=-fx*pb+rx*B.roll,dirz=-fz*pb+rz*B.roll,dl=Math.hypot(dirx,dirz)||1;
  const tdx=dirx/dl,tdz=dirz/dl;
  R.vel.set(P.vx*0.5+tdx*3.0,4.2,P.vz*0.5+tdz*3.0);
  _v.set(tdx,0,tdz);R.ang.crossVectors(UP,_v).multiplyScalar(6.5);
  syncHolder();
  detachRadio();
  R.state='falling';R.rest=0;R.bounces=0;R.maxB=1+Math.floor(Math.random()*3);R.air=true;R.fallT=0;R.squash=0;marker.visible=true;
  {const way=B.pitch>Math.abs(B.roll)?'뒤로':'옆으로';toast('친구가 '+way+' 떨어졌다!',2.4,way+' 떨어졌어요!');}
  B.pitch=0;B.roll=0;B.pv=0;B.rv=0;
}
function updateRadioPhysics(dt){
  const sub=3,h=dt/sub;R.fallT+=dt;
  for(let s=0;s<sub&&R.state==='falling';s++){
    R.vel.y-=9.8*h;R.pos.addScaledVector(R.vel,h);
    // trunks and boulders: bounce off them
    gridEach(blockG,R.pos.x,R.pos.z,o=>{const ox=R.pos.x-o.x,oz=R.pos.z-o.z,d=Math.hypot(ox,oz),min=o.r+0.24;
      if(d<min&&d>1e-4&&R.pos.y<groundH(o.x,o.z)+(o.h||2)){const nx=ox/d,nz=oz/d;R.pos.x=o.x+nx*min;R.pos.z=o.z+nz*min;
        const vn=R.vel.x*nx+R.vel.z*nz;if(vn<0){R.vel.x-=1.55*vn*nx;R.vel.z-=1.55*vn*nz;R.ang.set(Math.random()-.5,Math.random()-.5,Math.random()-.5).normalize().multiplyScalar(6);if(-vn>1)playThud(-vn*0.8);}}});
    const g=surfaceH(R.pos.x,R.pos.z,R.pos.y),rad=0.2;
    if(R.pos.y-rad<g){
      R.pos.y=g+rad;groundN(R.pos.x,R.pos.z,_n);
      const vn=R.vel.dot(_n);
      if(R.air&&vn<0){
        // a new touch of the ground
        R.bounces++;R.air=false;R.squash=1;
        if(R.bounces>R.maxB||R.fallT>10){ // 정해진 횟수(1~3번)만큼 튄 뒤 다음 착지에서 그 자리에 멈춤
          R.vel.set(0,0,0);R.ang.set(0,0,0);R.state='ground';playThud(3);break;
        }
        // 탱탱볼: 매번 확실히 다시 튀어 오르고, 튈수록 조금씩 낮아진다
        const out=clamp(-vn*0.9,6.6-R.bounces*1.2,7);   // 약 1.5m → 0.9m → 0.45m, 아무리 세게 떨어져도 2.5m까지만
        // 높은 곳에서 떨어져 세게 부딪힐수록 옆으로도 멀리 튀어 나간다
        // 지게 높이에서 떨어지면 한 번에 2m쯤, 10m 위에서 떨어지면 6m쯤 날아가고 이후 튕김에도 일부 이어진다
        const impact=-vn;
        let hx=R.vel.x-_n.x*vn,hz=R.vel.z-_n.z*vn;let hl=Math.hypot(hx,hz);
        if(hl<0.3){hx=_n.x;hz=_n.z;hl=Math.hypot(hx,hz);if(hl<0.05){const a=Math.random()*Math.PI*2;hx=Math.cos(a);hz=Math.sin(a);hl=1;}} // 거의 수직이면 비탈 아래쪽으로
        const fly=Math.min(6,Math.max(0.3*impact,0.55*hl));
        _v2.copy(_n).lerp(UP,0.6).normalize();
        R.vel.set(hx/hl*fly,0,hz/hl*fly).addScaledVector(_v2,out);
        R.ang.set(Math.random()-.5,Math.random()-.5,Math.random()-.5).normalize().multiplyScalar(5+Math.random()*5);
        playBoing(R.bounces);
      }else if(vn<0){R.vel.addScaledVector(_n,-vn);}
    }else if(R.pos.y-rad>g+0.04){R.air=true;}
    const w=R.ang.length();if(w>1e-4){_q.setFromAxisAngle(_v.copy(R.ang).multiplyScalar(1/w),w*h);R.q.premultiply(_q);}
  }
  const lost=!inMap(R.pos.x,R.pos.z)||R.pos.y<groundH(R.pos.x,R.pos.z)-6;
  // down in the gorge (on the river floor) while you're up top: carry it back to the nearest bridge
  const ra=angAt(R.pos.x,R.pos.z),inGorge=Math.abs(riverD(R.pos.x,R.pos.z))<CAN.floorHW+2&&fordW(ra)<0.5&&R.pos.y<canyonFloor(ra)+3&&P.y>canyonFloor(angAt(P.x,P.z))+6;
  if(inGorge&&!lost){
    let best=null,bd=1e9;for(const b of BRIDGES){const d=Math.hypot(b.x-R.pos.x,b.z-R.pos.z);if(d<bd){bd=d;best=b;}}
    if(best){const near=riverD(P.x,P.z)<0,[xx,zz]=toWorld(best,near?0.8:-0.8,near?best.v0-2.5:best.v1+2.5);
      R.pos.set(xx,groundH(xx,zz)+0.9,zz);R.vel.set(0,0,0);R.ang.set(0,0,0);R.air=true;R.bounces=R.maxB;   // just drops down and settles
      toast('협곡에 떨어진 친구가 '+best.K.name+' 초입으로 돌아왔어요',2.6,'협곡에서 '+best.K.name+' 초입으로 돌아왔어요');syncHolder();return;}
  }
  const sunk=inWater(R.pos.x,R.pos.z,R.pos.y)&&!inWater(P.x,P.z,P.y);
  if(lost||sunk){ // off the map, or into the river while you're up on the bank: put it back next to you
    R.pos.set(P.x-Math.sin(P.yaw)*1.5,P.y+0.8,P.z-Math.cos(P.yaw)*1.5);R.vel.set(0,0,0);R.air=true;
    toast(sunk?'강물에 빠진 친구를 건져 왔어요':'친구를 가까이에 다시 앉혔어요',2,sunk?'지게꾼이 강물에서 건져 줬어요':'지게꾼 곁으로 돌아왔어요');
  }
  syncHolder();
}
function settleRadio(dt){
  // lie on its bottom, facing the same way
  _e.setFromQuaternion(R.q,'YXZ');_q.setFromEuler(_e.set(0,_e.y,0,'YXZ'));
  R.q.slerp(_q,1-Math.exp(-dt*6));
  if(onCrag(R.pos.x,R.pos.z)&&slopeAt(R.pos.x,R.pos.z)>0.7){downhill(R.pos.x,R.pos.z,_dh);R.pos.x+=_dh.x*3*dt;R.pos.z+=_dh.z*3*dt;}   // slides off a rock tower, to where the carrier can walk
  const g=surfaceH(R.pos.x,R.pos.z,R.pos.y);R.pos.y=lerp(R.pos.y,g+0.17,1-Math.exp(-dt*8));
  syncHolder();
}
function radioDist(){return Math.hypot(R.pos.x-P.x,R.pos.z-P.z);}
function canPickup(){return game==='play'&&!riding()&&R.state==='ground'&&radioDist()<2.4;}
function tryPickup(){
  if(!canPickup())return;
  R.state='pickup';R.pick=0;R.from.copy(R.pos);R.fromQ.copy(R.q);P.busy=0.6;P.vx=0;P.vz=0;P.speed=0;marker.visible=false;playClick();
}
function updatePickup(dt){
  R.pick+=dt/0.6;const t=Math.min(1,R.pick),e=t*t*(3-2*t);
  radioPivot.updateWorldMatrix(true,false);radioPivot.getWorldPosition(_v);radioPivot.getWorldQuaternion(_q);
  _v2.set(0,0.17,0).applyQuaternion(_q);_v.add(_v2);
  R.pos.lerpVectors(R.from,_v,e);R.pos.y+=Math.sin(e*Math.PI)*0.6;
  R.q.copy(R.fromQ).slerp(_q,e);
  syncHolder();
  if(t>=1){attachRadio();P.grace=1.6;B.pitch=0.05;B.pv=0;B.roll=0;B.rv=0;toast('친구를 다시 지게에 태웠다',1.4,'다시 지게에 탔어요');}
}

// ---------------------------------------------------------------- update
// gusts on the windy ridges
const DRIFT={t:0,on:0,dur:1};   // passing fog: seconds to the next bank, seconds left of this one
const WIND={t:2+Math.random()*3,on:0,dur:0,dir:0,str:0,x:0,z:0};
const _dh={x:0,z:0};
let fogMix=0;
// ---------------------------------------------------------------- one-off hazards
// Every so often, while you carry the radio, one thing happens once: a magpie dives at the radio,
// a boar charges, a wasp swarm gives chase, a branch snaps overhead, or a snake lies in your way.
// Each is announced (sound, message and direction arrow) a moment before it strikes, each can be
// dodged, and when it is over it is gone: nothing keeps bothering you.
const EV={t:45,cur:null,last:-1,n:0,buzz:null};
const EV_NAMES={magpie:'까치',boar:'멧돼지',wasps:'말벌 떼',branch:'부러진 가지',snake:'뱀'};
const EV_KINDS=Object.keys(EV_NAMES);
const evRoot=new THREE.Group();scene.add(evRoot);
const evM={};
{
  // magpie (drawn a bit larger than life so it reads at a distance)
  const g=new THREE.Group(),black=lam(0x16181d),white=lam(0xecebe4),blue=lam(0x2a4470);
  const body=new THREE.Mesh(new THREE.SphereGeometry(0.18,8,6),black);body.scale.set(1,0.9,1.7);g.add(body);
  const belly=new THREE.Mesh(new THREE.SphereGeometry(0.15,8,6),white);belly.scale.set(1.05,0.8,1.2);belly.position.set(0,-0.05,0);g.add(belly);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.11,8,6),black);head.position.set(0,0.08,0.3);g.add(head);
  const beak=new THREE.Mesh(new THREE.ConeGeometry(0.035,0.13,5),black);beak.rotation.x=Math.PI/2;beak.position.set(0,0.07,0.44);g.add(beak);
  const tail=new THREE.Mesh(new THREE.BoxGeometry(0.1,0.02,0.55),blue);tail.position.set(0,0.03,-0.5);g.add(tail);
  const wg1=new THREE.BoxGeometry(0.6,0.02,0.26);wg1.translate(0.3,0,0);const wg2=wg1.clone();wg2.translate(-0.6,0,0);
  const wl=new THREE.Mesh(wg1,black),wr=new THREE.Mesh(wg2,black);g.add(wl,wr);
  const tip1=new THREE.Mesh(new THREE.BoxGeometry(0.22,0.025,0.2),white);tip1.position.set(0.42,0,0);wl.add(tip1);
  const tip2=tip1.clone();tip2.position.set(-0.42,0,0);wr.add(tip2);
  g.scale.setScalar(1.7);g.visible=false;evRoot.add(g);evM.magpie={g,wl,wr};
}
{
  // boar
  const g=new THREE.Group(),fur=lam(0x3f3226),dark=lam(0x241b14),tusk=lam(0xf1ead8),snout=lam(0x6b4a3a);
  const body=new THREE.Mesh(new THREE.BoxGeometry(0.72,0.72,1.45),fur);body.position.y=0.78;g.add(body);
  const ridge=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.16,1.2),dark);ridge.position.set(0,1.18,0.05);g.add(ridge);
  const head=new THREE.Group();head.position.set(0,0.78,0.78);g.add(head);
  const skull=new THREE.Mesh(new THREE.BoxGeometry(0.52,0.5,0.55),fur);skull.position.set(0,0,0.2);head.add(skull);
  const nose=new THREE.Mesh(new THREE.CylinderGeometry(0.13,0.15,0.3,8),snout);nose.rotation.x=Math.PI/2;nose.position.set(0,-0.1,0.58);head.add(nose);
  for(const s of [-1,1]){const t=new THREE.Mesh(new THREE.ConeGeometry(0.035,0.2,5),tusk);t.position.set(s*0.15,-0.12,0.6);t.rotation.set(-0.6,0,s*0.5);head.add(t);
    const e=new THREE.Mesh(new THREE.ConeGeometry(0.08,0.2,4),dark);e.position.set(s*0.2,0.3,0.05);head.add(e);}
  const legs=[];for(const [lx,lz] of [[-0.24,0.5],[0.24,0.5],[-0.24,-0.5],[0.24,-0.5]]){const p=new THREE.Group();p.position.set(lx,0.5,lz);const l=new THREE.Mesh(new THREE.BoxGeometry(0.16,0.5,0.16),dark);l.position.y=-0.25;p.add(l);g.add(p);legs.push(p);}
  g.traverse(o=>{if(o.isMesh)o.castShadow=true;});g.scale.setScalar(1.15);g.visible=false;evRoot.add(g);evM.boar={g,head,legs};
}
{
  // wasp swarm: a cloud of little striped bodies
  const g=new THREE.Group(),y=lam(0xf0b81e),k=lam(0x1a1408),geo=new THREE.SphereGeometry(0.05,5,4);geo.scale(1,1,1.8);
  const bees=[];for(let i=0;i<22;i++){const m=new THREE.Mesh(geo,i%3?y:k);g.add(m);bees.push({m,a:Math.random()*6.3,b:Math.random()*6.3,r:0.3+Math.random()*0.6,s:3+Math.random()*4});}
  g.visible=false;evRoot.add(g);evM.wasps={g,bees};
}
{
  // a heavy branch with leaves, and its shadow on the ground
  const g=new THREE.Group(),bark=lam(0x4d3826),leaf=lam(0x6f7d34);
  const main=new THREE.Mesh(new THREE.CylinderGeometry(0.1,0.17,4.2,7),bark);main.rotation.z=Math.PI/2;g.add(main);
  for(const [x,a,l] of [[-1.1,0.7,1.4],[0.3,-0.8,1.6],[1.3,0.6,1.1]]){const t=new THREE.Mesh(new THREE.CylinderGeometry(0.04,0.07,l,5),bark);t.position.set(x,0,0);t.rotation.set(0,a,Math.PI/2-0.9);t.translateY(l/2);g.add(t);
    const c=new THREE.Mesh(new THREE.IcosahedronGeometry(0.55,0),leaf);c.position.copy(t.position).add(new THREE.Vector3(Math.cos(a)*0.2,0.5,-Math.sin(a)*l*0.5));g.add(c);}
  g.traverse(o=>{if(o.isMesh)o.castShadow=true;});
  const sg=new THREE.CircleGeometry(1,24);sg.rotateX(-Math.PI/2);
  const shadow=new THREE.Mesh(sg,new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0,depthWrite:false}));shadow.renderOrder=2;
  g.visible=false;shadow.visible=false;evRoot.add(g,shadow);evM.branch={g,shadow};
}
{
  // snake: a chain of beads that slithers
  const g=new THREE.Group(),c1=lam(0x2e2618),c2=lam(0xc29a2a),segs=[];
  for(let i=0;i<24;i++){const r=i===0?0.1:0.088*(1-i/30);const m=new THREE.Mesh(new THREE.SphereGeometry(r,7,5),i%3===1?c2:c1);m.scale.set(1,0.7,1.5);g.add(m);segs.push(m);}
  const eye=lam(0xd8c21a);for(const s of [-1,1]){const e=new THREE.Mesh(new THREE.SphereGeometry(0.018,5,4),eye);e.position.set(s*0.05,0.04,0.04);segs[0].add(e);}
  g.visible=false;evRoot.add(g);evM.snake={g,segs};
}

// models/animals.glb takes the place of the simple boar, magpie, wasps and snake above (they stay if it cannot be loaded).
// Only the looks change: the events keep moving the same groups.
if(THREE.GLTFLoader)new THREE.GLTFLoader().load('models/animals.glb',gl=>{
  const geo={};gl.scene.traverse(o=>{if(o.isMesh)geo[o.name]=o.geometry;});
  const coat=lam(0xffffff,{vertexColors:true}),gloss=new THREE.MeshPhongMaterial({vertexColors:true,shininess:16,specular:0x1c2f3c}),wingM=lam(0xffffff,{vertexColors:true,transparent:true,opacity:0.45,side:THREE.DoubleSide,depthWrite:false});
  const mk=(n,mat,par,x,y,z)=>{const m=new THREE.Mesh(geo[n],mat);m.castShadow=true;m.position.set(x||0,y||0,z||0);par.add(m);return m;};
  { // boar
    const m=evM.boar;m.g.clear();m.g.rotation.order='YXZ';mk('boar_body',coat,m.g);m.head=mk('boar_head',coat,m.g,0,0.80,0.66);m.legs=[];
    for(const [n,z,hy,ky,kz] of [['front',0.46,0.55,-0.23,0.005],['hind',-0.52,0.57,-0.21,-0.03]])for(const s of [-1,1]){const l=mk('boar_'+n+'_up',coat,m.g,s*0.2,hy,z);l.knee=mk('boar_'+n+'_low',coat,l,0,ky,kz);m.legs.push(l);}
  }
  { // magpie: each wing bends at the wrist
    const m=evM.magpie;m.g.clear();mk('magpie_body',gloss,m.g);
    const wing=s=>{const w=new THREE.Group();w.position.set(s*0.075,0.045,0.06);m.g.add(w);const in_=new THREE.Group();in_.scale.x=s;w.add(in_);mk('magpie_wing',gloss,in_);const hand=mk('magpie_hand',gloss,in_,0.28,0,0.005);w.hand=hand;return w;};
    m.wl=wing(1);m.wr=wing(-1);
  }
  { // hornets
    const m=evM.wasps;m.g.clear();for(const b of m.bees){b.m=new THREE.Group();b.wings=mk('wasp_wings',wingM,b.m);b.wings.castShadow=false;mk('wasp_body',coat,b.m);m.g.add(b.m);}
  }
  { // snake: a scaly tube bent along the same wave the beads followed
    const m=evM.snake,N=96,S=12,LEN=1.84,cv=document.createElement('canvas');cv.width=256;cv.height=2048;const c=cv.getContext('2d');
    c.fillStyle='#4d5433';c.fillRect(0,0,256,2048);
    for(let i=0;i<5000;i++){const s=hash2(i,3);c.fillStyle=s<0.5?'rgba(25,24,12,.16)':'rgba(140,135,85,.14)';c.fillRect(hash2(i,5)*256,hash2(i,7)*2048,5,12);}
    for(let y=0,i=0;y<2048;y+=44,i++)for(const u of [52,100,156,204]){const side=u<60||u>200;c.fillStyle=(i+(side?1:0))%2?'#17170f':(y<760&&side?'#9c3c22':'#535b36');c.beginPath();c.ellipse(u+(hash2(i,u)-0.5)*9,y+22,(side?14:17)+hash2(u,i)*8,12+hash2(i+9,u)*8,hash2(i,u+4)-0.5,0,6.3);c.fill();}
    c.fillStyle='#c4ba8e';c.fillRect(0,0,30,2048);c.fillRect(226,0,30,2048);c.fillStyle='rgba(60,55,25,.5)';for(let y=0;y<2048;y+=14){c.fillRect(0,y,30,2);c.fillRect(226,y,30,2);}
    c.strokeStyle='rgba(12,12,4,.42)';c.lineWidth=1.6;c.beginPath();for(let y=-196;y<2048;y+=14){c.moveTo(30,y);c.lineTo(226,y+196);c.moveTo(226,y);c.lineTo(30,y+196);}c.stroke();
    const tx=new THREE.CanvasTexture(cv);tx.anisotropy=4;
    const g=new THREE.BufferGeometry(),pos=new Float32Array((N+1)*(S+1)*3),nor=new Float32Array(pos.length),uv=[],idx=[];
    for(let i=0;i<=N;i++)for(let k=0;k<=S;k++){uv.push(k/S,1-i/N);if(i<N&&k<S){const a=i*(S+1)+k;idx.push(a,a+1,a+S+1,a+1,a+S+2,a+S+1);}}
    g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);
    for(const s of m.segs)m.g.remove(s);
    const body=new THREE.Mesh(g,lam(0xffffff,{map:tx}));body.material.color.setScalar(1.35);body.castShadow=body.receiveShadow=true;body.frustumCulled=false;m.g.add(body);
    const head=mk('snake_head',coat,m.g),tongue=mk('snake_tongue',coat,head);head.rotation.order='YXZ';head.scale.setScalar(1.12);
    const q=[],T=new THREE.Vector3(),A=new THREE.Vector3(),U=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);for(let i=0;i<=N;i++)q.push(new THREE.Vector3());
    m.bend=(e,ch,sh)=>{
      const f=e.phase==='leave'?14:5,lift=e.phase==='warn'?0.17+Math.sin(clock*3)*0.02:0.02;
      const rad=t=>0.056*Math.min(1,0.62+t*2.2)*Math.pow(Math.max(0,1-Math.pow(t,2.4)),0.75)+0.002;
      for(let i=0;i<=N;i++){const back=i/N*LEN,w=Math.sin(clock*f-back/0.08*0.7)*0.12*Math.min(1,back/0.3),x=e.x-ch*back-sh*w,z=e.z-sh*back+ch*w;
        q[i].set(x,groundH(x,z)+rad(i/N)*0.8+lift*(1-smoothstep(0.06,0.36,back)),z);}
      for(let i=0;i<=N;i++){T.copy(q[Math.max(0,i-1)]).sub(q[Math.min(N,i+1)]).normalize();A.crossVectors(T,up).normalize();U.crossVectors(A,T);const r=rad(i/N);
        for(let k=0;k<=S;k++){const a=k/S*Math.PI*2,s=Math.sin(a),o=-Math.cos(a),j=(i*(S+1)+k)*3;
          nor[j]=A.x*s+U.x*o;nor[j+1]=A.y*s+U.y*o;nor[j+2]=A.z*s+U.z*o;pos[j]=q[i].x+nor[j]*r;pos[j+1]=q[i].y+nor[j+1]*r*0.86;pos[j+2]=q[i].z+nor[j+2]*r;}}
      g.attributes.position.needsUpdate=g.attributes.normal.needsUpdate=true;
      T.copy(q[0]).sub(q[4]).normalize();head.position.copy(q[0]).addScaledVector(T,0.03);head.rotation.set(0.12,Math.atan2(T.x,T.z),0);tongue.visible=Math.sin(clock*2.3)>0.2;tongue.scale.z=0.8+0.2*Math.sin(clock*40);};
  }
},undefined,e=>console.warn('animals.glb',e));

// sounds
function evOsc(type,f0,f1,t,dur,vol,filt){const o=AC.createOscillator(),g=AC.createGain(),f=AC.createBiquadFilter();o.type=type;o.frequency.setValueAtTime(f0,t);o.frequency.exponentialRampToValueAtTime(f1,t+dur);
  f.type='bandpass';f.frequency.value=filt;f.Q.value=1.4;g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);o.connect(f);f.connect(g);g.connect(master);o.start(t);o.stop(t+dur+0.05);}
function playCaw(){if(hush('Caw'))return;const t=AC.currentTime;for(let i=0;i<3;i++){evOsc('sawtooth',1250,780,t+i*0.2,0.15,0.22,1500);}}
function playGrunt(){if(hush('Grunt'))return;const t=AC.currentTime;evOsc('sawtooth',95,62,t,0.35,0.45,320);evOsc('sawtooth',90,58,t+0.42,0.3,0.4,300);playNoise(t,0.3,0.22,260);}
function playHiss(){if(hush('Hiss'))return;const t=AC.currentTime;playNoise(t,1.0,0.32,5200);playNoise(t+0.1,0.9,0.22,7500);}
function playCrack(){if(hush('Crack'))return;const t=AC.currentTime;for(let i=0;i<6;i++)playNoise(t+i*0.06+Math.random()*0.03,0.05,0.55,2200+Math.random()*1500);playNoise(t+0.38,0.35,0.4,700);}
function startBuzz(){if(!AC||EV.buzz)return;const g=AC.createGain(),f=AC.createBiquadFilter();f.type='bandpass';f.frequency.value=650;f.Q.value=2;g.gain.value=0;
  const o1=AC.createOscillator(),o2=AC.createOscillator(),lfo=AC.createOscillator(),lg=AC.createGain();o1.type='sawtooth';o2.type='sawtooth';o1.frequency.value=212;o2.frequency.value=227;lfo.frequency.value=23;lg.gain.value=18;
  lfo.connect(lg);lg.connect(o1.frequency);lg.connect(o2.frequency);o1.connect(f);o2.connect(f);f.connect(g);g.connect(master);o1.start();o2.start();lfo.start();EV.buzz={g,o:[o1,o2,lfo]};}
function stopBuzz(){if(!EV.buzz)return;const b=EV.buzz;EV.buzz=null;try{b.g.gain.setTargetAtTime(0,AC.currentTime,0.08);b.o.forEach(o=>o.stop(AC.currentTime+0.5));}catch(e){}}

// the warning line under the message, with an arrow pointing at the threat
const alertEl=$('alert');
function evAlert(msg){EV.msg=msg;}
function evArrow(x,z){camera.getWorldDirection(projV);let a=Math.atan2(x-P.x,z-P.z)-Math.atan2(projV.x,projV.z);a=Math.atan2(Math.sin(a),Math.cos(a));
  const d=Math.abs(a);return d<0.45?'↑':d>2.6?'↓':a>0?(d<1.4?'↖':'←'):(d<1.4?'↗':'→');}
function evEnd(){const e=EV.cur;if(!e)return;for(const k of EV_KINDS){evM[k].g.visible=false;}evM.branch.shadow.visible=false;stopBuzz();EV.cur=null;EV.msg='';EV.t=95+Math.random()*55;}   // about one hazard every 2 minutes of carrying
const _evA=new THREE.Vector3(),_evB=new THREE.Vector3();

// pick a spot on open ground: not in the gorge, not on a cliff or bridge, not in water
function evGroundOK(x,z){return inMap(x,z,5)&&Math.abs(riverD(x,z))>CAN.floorHW+16&&!isCliffFeature(x,z)&&!bridgeAt(x,z)&&!inWater(x,z,groundH(x,z)+0.5);}
function evStart(kind,fx,fz,rx,rz){
  const mvx=P.speed>0.5?P.vx/P.speed:fx,mvz=P.speed>0.5?P.vz/P.speed:fz;   // where you are heading
  const e={kind,t:0,phase:'warn',hit:false};
  if(kind==='magpie'){
    const side=Math.random()<0.5?-1:1;e.side=side;e.x=P.x+rx*side*26+fx*8;e.z=P.z+rz*side*26+fz*8;e.y=P.y+13;e.vx=0;e.vy=0;e.vz=0;
    playCaw();toast('까치가 친구를 노려요!',2.2,'까치가 노리고 있어요!');evAlert('까치! 쳐다보면 달아나요 · 아니면 부딪히기 직전 '+(side>0?'E':'Q'));   // a bird from the right knocks the radio left: lean right (E)
  }else if(kind==='boar'){
    let ok=false;for(const side of (Math.random()<0.5?[-1,1]:[1,-1])){const x=P.x+rx*side*23+mvx*5,z=P.z+rz*side*23+mvz*5;if(evGroundOK(x,z)&&groundH(x,z)-P.y<14){e.x=x;e.z=z;ok=true;break;}}
    if(!ok)return false;
    e.dx=P.x-e.x;e.dz=P.z-e.z;const l=Math.hypot(e.dx,e.dz);e.dx/=l;e.dz/=l;e.run=0;
    playGrunt();toast('멧돼지가 노려봐요!',2.2);evAlert('멧돼지가 곧 돌진해요 · 앞뒤로 비켜서세요');
  }else if(kind==='wasps'){
    const s=(Math.random()-0.5)*6;e.x=P.x+mvx*6.5+rx*s;e.z=P.z+mvz*6.5+rz*s;e.y=groundH(e.x,e.z)+2.6;
    startBuzz();playCrunch();toast('말벌집을 건드렸어요!',2.2);evAlert('말벌 떼! 달려서(Shift) 따돌리세요');
  }else if(kind==='branch'){
    const lead=1.6;e.x=P.x+P.vx*lead;e.z=P.z+P.vz*lead;if(!evGroundOK(e.x,e.z)){e.x=P.x;e.z=P.z;}
    e.gy=groundH(e.x,e.z);e.rot=Math.random()*6.3;playCrack();toast('머리 위에서 우지끈!',2);evAlert('가지가 떨어져요! 그림자 밖으로');
  }else if(kind==='snake'){
    const x=P.x+mvx*6,z=P.z+mvz*6;if(!evGroundOK(x,z)||stepAt(x,z)>=0)return false;
    e.x=x;e.z=z;e.h=Math.atan2(-mvx,-mvz)+(Math.random()-0.5)*0.6;   // lies across your way, slowly crossing it
    e.cx=x-Math.cos(e.h)*0.8;e.cz=z+Math.sin(e.h)*0.8;nearX=1e9;
    playHiss();toast('발밑에 뱀이 있어요!',2.2);evAlert('뱀! 가까이 가지 말고 돌아가세요');
  }
  EV.cur=e;EV.last=kind;EV.n++;return true;
}
function updateEvents(dt,playing,fx,fz,rx,rz,brNow,wet,zt){
  const e=EV.cur;
  if(!e){
    // count down only while you're carrying the radio on ordinary footing
    if(!playing||R.state!=='carried'||P.grace>0)return;
    EV.t-=dt;if(EV.t>0)return;
    if(brNow||wet||P.stair>=0||zt===Z_ROCKFALL||Math.abs(riverD(P.x,P.z))<CAN.floorHW+22||Math.hypot(P.x-SUMMIT_X,P.z-SUMMIT_Z)<45){EV.t=4;return;}
    const pool=EV_KINDS.filter(k=>k!==EV.last);
    for(let tries=0;tries<4;tries++){if(evStart(pool[Math.floor(Math.random()*pool.length)],fx,fz,rx,rz))return;}
    EV.t=5;return;
  }
  e.t+=dt;
  if(!playing){evEnd();return;}
  const carried=R.state==='carried';
  if(e.kind==='magpie'){
    const m=evM.magpie;m.g.visible=true;const flap=Math.sin(clock*(e.phase==='dive'?9:16))*0.8;m.wl.rotation.z=flap;m.wr.rotation.z=-flap;
    if(m.wl.hand)m.wl.hand.rotation.z=m.wr.hand.rotation.z=Math.sin(clock*(e.phase==='dive'?9:16)-1.1)*0.6-0.1;
    radio.getWorldPosition(_evA);
    if(e.phase==='warn'){e.x+=Math.cos(clock*2)*dt*4;e.z+=Math.sin(clock*2)*dt*4;if(e.t>1.6){e.phase='dive';playCaw();}}
    else if(e.phase==='dive'){
      _evB.set(_evA.x-e.x,_evA.y-e.y,_evA.z-e.z);const d=_evB.length();_evB.multiplyScalar(1/Math.max(d,1e-3));
      e.vx=_evB.x*15;e.vy=_evB.y*15;e.vz=_evB.z*15;
      // look it in the eye and it sheers off (turning to face it swings the radio, though)
      camera.getWorldDirection(projV);_evB.set(e.x-camera.position.x,e.y-camera.position.y,e.z-camera.position.z).normalize();
      if(!ghost&&d<20&&d>3&&projV.dot(_evB)>0.9){e.phase='leave';e.vy=9;e.vx*=-0.4;e.vz*=-0.4;toast('까치가 놀라 달아났어요',1.6);EV.msg='';}
      else if(d<0.7||e.t>9){e.phase='leave';EV.msg='';
        if(carried&&d<0.7){const push=Math.sign(e.vx*rx+e.vz*rz)||e.side*-1,resist=clamp(-P.side*push,0,1);   // hold Q/E against the hit
          B.rv+=push*3.0*(1-0.7*resist);B.pv+=0.3;playThud(2.5);playCaw();toast('까치가 친구를 쪼았어요!',1.8,'까치에게 쪼였어요!');}
        e.vy=8;}
    }else{e.vy-=dt*2;if(e.t>12||e.y-P.y>40)evEnd();}
    if(e.phase!=='warn'){e.x+=e.vx*dt;e.y+=e.vy*dt;e.z+=e.vz*dt;}else e.y=lerp(e.y,P.y+13,dt);
    if(!EV.cur)return;
    m.g.position.set(e.x,e.y,e.z);const hv=Math.hypot(e.vx,e.vz);m.g.rotation.set(-Math.atan2(e.vy,Math.max(hv,0.1))*0.8,e.phase==='warn'?clock*2+Math.PI/2:Math.atan2(e.vx,e.vz),0);
    if(EV.msg)EV.arrow=evArrow(e.x,e.z);
  }else if(e.kind==='boar'){
    const m=evM.boar;m.g.visible=true;
    if(e.phase==='warn'){
      // pawing the ground, head low
      m.legs.forEach((l,i)=>{const u=i?0:Math.max(0,Math.sin(e.t*9));l.rotation.x=u*-0.9;if(l.knee)l.knee.rotation.x=u*1.3;});m.head.rotation.x=0.25+Math.sin(e.t*4)*0.08;
      if(e.t>1.0&&!e.g2){e.g2=true;playGrunt();}
      if(e.t>2.1){e.phase='charge';e.dx=P.x-e.x;e.dz=P.z-e.z;const l=Math.hypot(e.dx,e.dz)||1;e.dx/=l;e.dz/=l;playRumble();playGrunt();EV.msg='멧돼지 돌진!';}
    }else{
      const v=e.phase==='charge'?10.5:7;e.x+=e.dx*v*dt;e.z+=e.dz*v*dt;e.run+=v*dt;
      const a=e.t*18;m.legs.forEach((l,i)=>{const q=a+(i%2?0:Math.PI)+(i>1?1.2:0);l.rotation.x=Math.sin(q)*0.8;if(l.knee)l.knee.rotation.x=Math.max(0,-Math.cos(q))*(i>1?0.6:1.2);});m.head.rotation.x=0.35;
      if(!e.hit&&Math.hypot(e.x-P.x,e.z-P.z)<1.25&&Math.abs(groundH(e.x,e.z)-P.y)<1.5){e.hit=true;EV.msg='';
        P.vx+=e.dx*6;P.vz+=e.dz*6;P.busy=0.6;playThud(5);playGrunt();
        if(carried){B.pitch=0.25;B.roll=0.95*(Math.sign(e.dx*rx+e.dz*rz)||1);dropRadio();toast('멧돼지에 받혔어요!',2.2);}}
      if(e.run>16&&!e.hit&&EV.msg){EV.msg='';toast('멧돼지를 피했어요',1.4);}
      if(e.run>55||e.t>9||isCliffFeature(e.x,e.z)&&e.run>20){evEnd();return;}
    }
    m.g.position.set(e.x,groundH(e.x,e.z)+(e.phase==='charge'?Math.abs(Math.sin(e.t*18))*0.12:0),e.z);m.g.rotation.y=Math.atan2(e.dx,e.dz);
    if(m.legs[0].knee)m.g.rotation.x=-Math.atan((groundH(e.x+e.dx*0.6,e.z+e.dz*0.6)-groundH(e.x-e.dx*0.6,e.z-e.dz*0.6))/1.2);   // stands along the slope
    if(EV.msg)EV.arrow=evArrow(e.x,e.z);
  }else if(e.kind==='wasps'){
    const m=evM.wasps;m.g.visible=true;
    const tx=P.x,ty=P.y+1.7,tz=P.z,dx=tx-e.x,dy=ty-e.y,dz=tz-e.z,d=Math.hypot(dx,dy,dz);
    if(e.phase==='warn'){if(e.t>0.9)e.phase='chase';}
    else if(e.phase==='chase'){const v=5.7;e.x+=dx/d*v*dt;e.y+=dy/d*v*dt;e.z+=dz/d*v*dt;
      if(d<1.1){e.phase='leave';e.t=0;EV.msg='';P.busy=0.4;playCrunch();
        if(carried){const s=Math.random()<0.5?-1:1;B.rv+=s*2.5;B.pv+=0.8;toast('벌에 쏘였어요! 움찔!',1.8);}}
      else if(e.t>5.5){e.phase='leave';e.t=0;EV.msg='';toast('말벌을 따돌렸어요',1.4);}}
    else{e.y+=dt*1.5;if(e.t>1.4){evEnd();return;}}
    const sc=e.phase==='warn'?e.t/0.9:e.phase==='leave'?1-e.t/1.4:1;
    m.g.position.set(e.x,e.y,e.z);m.g.scale.setScalar(Math.max(0.05,sc));
    for(const b of m.bees){b.a+=dt*b.s;b.b+=dt*b.s*0.7;b.m.position.set(Math.cos(b.a)*b.r,Math.sin(b.b)*b.r*0.6,Math.sin(b.a)*b.r);b.m.rotation.y=b.wings?-b.a:b.a+1.57;if(b.wings)b.wings.rotation.x=Math.sin(clock*90+b.r*50)*0.35;}
    if(EV.buzz&&AC)EV.buzz.g.gain.setTargetAtTime((muted?0:0.2)*clamp(1-d/30,0.1,1)*Math.max(0.05,sc),AC.currentTime,0.05);
    if(EV.msg)EV.arrow=evArrow(e.x,e.z);
  }else if(e.kind==='branch'){
    const m=evM.branch,T=2.0,R0=1.75;m.g.visible=true;m.shadow.visible=e.phase!=='down';
    if(e.phase==='warn'){
      const h=e.t<0.6?13+Math.sin(e.t*40)*0.1:Math.max(0,13-0.5*(13*2/((T-0.6)*(T-0.6)))*(e.t-0.6)*(e.t-0.6));
      m.g.position.set(e.x,e.gy+0.2+h,e.z);m.g.rotation.set(e.t<0.6?Math.sin(e.t*30)*0.05:(e.t-0.6)*0.8,e.rot,0);
      m.shadow.position.set(e.x,e.gy+0.12,e.z);m.shadow.scale.setScalar(R0*(0.6+0.4*Math.min(1,e.t/T)));m.shadow.material.opacity=0.55*Math.min(1,e.t/0.8);
      if(e.t>=T){e.phase='down';e.t=0;EV.msg='';playThud(6);playCrunch();m.g.position.y=e.gy+0.18;m.g.rotation.x=0;
        const d=Math.hypot(P.x-e.x,P.z-e.z);
        if(carried&&d<R0){B.pitch=0.9;dropRadio();toast('떨어진 가지에 맞았어요!',2.2);P.busy=0.4;}
        else if(carried&&d<R0+1.4){B.pv+=0.7;B.rv+=(Math.random()-.5)*1.4;toast('아슬아슬하게 피했어요',1.4);}
        else toast('가지를 피했어요',1.2);}
    }else{m.g.position.set(e.x,e.gy+0.18-Math.max(0,e.t-9)*0.6,e.z);m.g.rotation.x=0;if(e.t>11){evEnd();return;}}
    if(EV.msg)EV.arrow=evArrow(e.x,e.z);
  }else if(e.kind==='snake'){
    const m=evM.snake;m.g.visible=true;const d=Math.hypot(P.x-e.x,P.z-e.z);
    const spd=e.phase==='leave'?2.2:0.25;e.x+=Math.cos(e.h)*spd*dt;e.z-=Math.sin(e.h)*spd*dt;
    if(e.phase==='warn'){
      if(d<2.1){e.phase='leave';e.t=0;EV.msg='';playHiss();
        // you jump back from it: the radio tips hard backwards (Space to catch it)
        const ax=(P.x-e.x)/(d||1),az=(P.z-e.z)/(d||1);P.vx=ax*3.2;P.vz=az*3.2;P.busy=0.45;
        if(carried){B.pv+=1.5*(1-0.55*P.lean);B.rv+=(Math.random()-.5)*0.6;toast('뱀에 놀라 뒷걸음질!',1.8);}}
      else if(e.t>16||d>40){evEnd();return;}
      else if(d>9&&e.t>4&&EV.msg){EV.msg='';}
    }else if(e.t>2.5){evEnd();return;}
    // slither: each bead follows a sine wave along the body
    const ch=Math.cos(e.h),sh=-Math.sin(e.h);
    if(m.bend)m.bend(e,ch,sh);else m.segs.forEach((s,i)=>{const back=i*0.08,w=Math.sin(clock*(e.phase==='leave'?14:5)-i*0.7)*0.12*Math.min(1,i/3);
      const x=e.x-ch*back-sh*w,z=e.z-sh*back+ch*w;s.position.set(x,groundH(x,z)+0.06+(i===0&&e.phase==='warn'?0.12+Math.sin(clock*3)*0.03:0),z);s.rotation.y=Math.atan2(ch,sh);});
    if(EV.msg)EV.arrow=evArrow(e.x,e.z);
  }
}

function rollRocks(dt,playing){
  for(const r of ROCKS){if(!r.on)continue;r.life-=dt;const k2=1-Math.exp(-dt*2.5);r.vx=lerp(r.vx,r.dx*6.2,k2);r.vz=lerp(r.vz,r.dz*6.2,k2);r.x+=r.vx*dt;r.z+=r.vz*dt;
    const ry=groundH(r.x,r.z)+0.75+Math.abs(Math.sin(r.life*6))*0.4;r.m.position.set(r.x,ry,r.z);r.m.rotation.x+=dt*Math.hypot(r.vx,r.vz)/0.8;r.m.rotation.y=Math.atan2(r.vx,r.vz);
    if(r.life<=0||!inMap(r.x,r.z)){r.on=false;r.m.visible=false;continue;}
    if(!r.hit&&playing&&Math.hypot(r.x-P.x,r.z-P.z)<1.3&&Math.abs(ry-P.y-1)<2.2){r.hit=true;P.vx+=r.vx*0.5;P.vz+=r.vz*0.5;playThud(4);
      if(R.state==='carried'){B.pitch=0.9;dropRadio();toast('굴러온 돌에 맞았어요!',2);}RF.t=Math.max(RF.t,4);}}
}
function poseBridge(br){
   for(const m of br.group.children){const d=m.userData,roll=bridgeRoll(br,d.z),off=bridgeU(br,d.z);
     m.position.x=d.bx+off-d.above*Math.sin(roll);m.position.y=d.by+d.bx*Math.sin(roll)+br.bob*bridgeSpanU(br,d.z);m.rotation.z=roll;}
}
function update(dt){
  if(!(dt>0))return;
  clock+=dt;
  if(riding()&&ride(dt))return;
  const playing=game==='play';
  if(playing)elapsed+=dt;
  // input
  let fwdIn=((k('KeyW')||k('ArrowUp'))?1:0)-((k('KeyS')||k('ArrowDown'))?1:0);
  let strafeIn=((k('KeyD')||k('ArrowRight'))?1:0)-((k('KeyA')||k('ArrowLeft'))?1:0);   // 옆걸음
  const runT=playing&&(k('ShiftLeft')||k('ShiftRight'));            // 달리기
  const leanT=playing&&R.state==='carried'&&k('Space')?1:0;         // 몸 숙이기
  const sideT=playing?((k('KeyE')?1:0)-(k('KeyQ')?1:0)):0;
  if(!playing||P.busy>0){fwdIn=0;strafeIn=0;}
  P.busy=Math.max(0,P.busy-dt);
  P.lean+=(leanT-P.lean)*Math.min(1,dt*7);
  P.side+=(sideT-P.side)*Math.min(1,dt*7);

  // where are we?
  const zi=zoneAt(P.x,P.z),zt=zi.type,zw=zi.w;
  const brNow=bridgeAt(P.x,P.z,P.y),bridgeNow=!!brNow,stairNow=stepAt(P.x,P.z),wet=inWater(P.x,P.z,P.y);
  const zone=zw>0.45?zt:-1;
  if(zone>=0&&zone!==P.zone&&playing){P.zone=zone;toast(ZONES[zone].name+' · '+ZONES[zone].desc,3);}
  if(zone<0&&zw<0.15)P.zone=-1;
  if(brNow&&P.wasBridge!==brNow&&playing)toast(brNow.K.toast,2.2);
  P.wasBridge=brNow||false;
  if(wet&&!P.wasWet&&playing)toast('물살 · 발이 느려지고 미끄러워요',2);
  P.wasWet=wet;

  // the body faces where you look; the mouse sets P.yaw directly
  const fx=Math.sin(P.yaw),fz=Math.cos(P.yaw),rx=-Math.cos(P.yaw),rz=Math.sin(P.yaw);
  if(brNow&&brNow.kind==='log')strafeIn*=0.3;   // on the log, A/D are small careful side-steps
  let mx=fx*fwdIn+rx*strafeIn,mz=fz*fwdIn+rz*strafeIn;const ml=Math.hypot(mx,mz);if(ml>0){mx/=ml;mz/=ml;}
  const mScale=(brNow&&brNow.kind==='log'&&fwdIn===0)?0.3:1;
  const hereSlope=(bridgeNow||stairNow>=0)?0:slopeAt(P.x,P.z);
  const mGrade=ml>0?(walkH(P.x+mx*0.6,P.z+mz*0.6,P.y)-walkH(P.x-mx*0.6,P.z-mz*0.6,P.y))/1.2:0;
  const sideSlope=bridgeNow?0:(groundH(P.x+rx*0.5,P.z+rz*0.5)-groundH(P.x-rx*0.5,P.z-rz*0.5))/1.0;
  let maxSpd=(runT&&fwdIn>0?6.8:4.4)*(hereSlope>0.6?0.75:1)*(1-P.lean*0.5);
  if(fwdIn<0)maxSpd=Math.min(maxSpd,1.8);else if(fwdIn===0&&strafeIn!==0)maxSpd=Math.min(maxSpd,2.8);
  maxSpd*=clamp(1-Math.max(0,mGrade)*1.1,0.3,1);
  if(zt===Z_STEEP)maxSpd*=lerp(1,0.6,zw);
  if(zt===Z_SCREE)maxSpd*=lerp(1,0.75,zw);
  const offStairs=zt===Z_STAIRS&&zw>0.35&&stairNow<0&&!bridgeNow;   // stairs patch, but not on the steps
  if(offStairs)maxSpd*=lerp(1,0.6,zw);
  if(zt===Z_MUD)maxSpd=Math.min(maxSpd,lerp(maxSpd,1.6,zw));     // knee-deep: no running
  if(wet)maxSpd*=0.5;
  // cliffs and canyon walls can't be climbed: go round, or find the gap, the ford or the bridge
  const wall=ml>0&&mGrade>1.45&&!bridgeNow&&isCliffFeature(P.x+mx*0.6,P.z+mz*0.6);
  if(wall){maxSpd=0;if(toastT<=0&&playing)toast('절벽이라 오를 수 없어요. 다른 길을 찾으세요',2.2);}
  const tvx=ml>0?mx*maxSpd*mScale:0,tvz=ml>0?mz*maxSpd*mScale:0;
  const pvx=P.vx,pvz=P.vz;
  // traction: mossy rock and water barely let you speed up, slow down or turn
  const speedingUp=Math.hypot(tvx,tvz)>Math.hypot(P.vx,P.vz);
  const grip=(zt===Z_MOSS?lerp(1,speedingUp?0.3:0.09,zw):1)*(zt===Z_MUD?lerp(1,0.5,zw):1)*(wet?0.45:1);   // on moss you get going slowly and stop even more slowly
  {let dvx=tvx-P.vx,dvz=tvz-P.vz;const dvl=Math.hypot(dvx,dvz),rate=(speedingUp?4.5:7)*grip*dt;
   if(dvl>rate&&dvl>1e-9){dvx*=rate/dvl;dvz*=rate/dvl;}P.vx+=dvx;P.vz+=dvz;}
  if(zt===Z_MOSS&&zw>0.4&&P.speed>1&&Math.random()<dt*0.9){const s=(Math.random()-.5)*3.2;P.vx+=rx*s;P.vz+=rz*s;}   // a foot slips sideways
  if(!isFinite(P.vx)||!isFinite(P.vz)){P.vx=0;P.vz=0;}
  if(!isFinite(P.x)||!isFinite(P.z))[P.x,P.z]=START;
  {const ax=(P.vx-pvx)/Math.max(dt,1e-3),az=(P.vz-pvz)/Math.max(dt,1e-3);
   P.accel=lerp(P.accel,ax*fx+az*fz,0.3);P.lat=lerp(P.lat,ax*rx+az*rz,0.3);}
  const mx0=P.x,mz0=P.z;
  P.x+=P.vx*dt;P.z+=P.vz*dt;
  // loose ground: scree slides you down; on the steep pitch you slide back unless you keep climbing
  if(!bridgeNow&&stairNow<0){
    if(offStairs){downhill(P.x,P.z,_dh);const s=zw*(0.6+0.8*Math.min(1,slopeAt(P.x,P.z)))*(fwdIn>0?0.35:1);P.x+=_dh.x*s*dt;P.z+=_dh.z*s*dt;}   // loose rock beside the stairs
    if(zt===Z_SCREE&&zw>0.2){downhill(P.x,P.z,_dh);const s=zw*(0.5+0.7*Math.min(1,slopeAt(P.x,P.z)))*(fwdIn>0?0.3:1);   /* slides you down when you stop; keep walking and it only drags a little */P.x+=_dh.x*s*dt;P.z+=_dh.z*s*dt;}
    if(zt===Z_STEEP&&zw>0.2&&fwdIn<=0){downhill(P.x,P.z,_dh);const s=1.8*zw*Math.min(1,slopeAt(P.x,P.z)*1.5);P.x+=_dh.x*s*dt;P.z+=_dh.z*s*dt;}
  }
  // fallen logs: stepping over one slows you and jolts the load
  let logHit=0;
  gridEach(logG,P.x,P.z,L=>{if(clock-L.hitT<1.0)return;   /* a log sits in several grid cells: time-stamp, not a countdown */const ox=P.x-L.x,oz=P.z-L.z,al=ox*L.dx+oz*L.dz,pe=Math.abs(-ox*L.dz+oz*L.dx);
    if(Math.abs(al)<L.half&&pe<0.45&&P.speed>0.3){L.hitT=clock;logHit=Math.max(logHit,P.speed);P.vx*=0.55;P.vz*=0.55;hips.position.y=1.06;}});
  // hidden holes under the leaves
  let holeHit=false;
  if(zt===Z_LEAF)gridEach(holeG,P.x,P.z,o=>{o.cd=Math.max(0,o.cd-dt);if(o.cd>0)return;if(Math.hypot(P.x-o.x,P.z-o.z)<0.62&&P.speed>0.2){o.cd=4;holeHit=true;P.vx*=0.2;P.vz*=0.2;hips.position.y=0.6;}});
  if(holeHit){playCrunch();if(playing&&toastT<=0.6)toast('낙엽 밑 구덩이에 발이 빠졌어요!',1.8);}
  // mud: every step sucks at your boots
  let mudStep=false;{const ms=Math.floor(P.step/Math.PI);if(ms!==P.mudStep){P.mudStep=ms;mudStep=zt===Z_MUD&&zw>0.4&&P.speed>0.3;if(mudStep&&Math.random()<0.6)playSquelch();}}
  // rockfall: boulders come rolling down the slope at you
  if(playing&&zt===Z_ROCKFALL&&zw>0.3&&R.state==='carried'&&P.grace<=0){RF.t-=dt;   /* no new boulders while you're fetching the radio or just picked it up */if(RF.t<=0){RF.t=2.2+Math.random()*2.5;const r=ROCKS.find(r=>!r.on);
    if(r){downhill(P.x,P.z,_dh);const lat=(Math.random()-0.5)*7;r.x=P.x-_dh.x*26-_dh.z*lat;r.z=P.z-_dh.z*26+_dh.x*lat;/* aimed at where you stand now: step aside to dodge */{const ax=P.x-r.x,az=P.z-r.z,al=Math.hypot(ax,az)||1;r.dx=ax/al;r.dz=az/al;}r.vx=0;r.vz=0;r.life=8;r.hit=false;r.on=true;r.m.visible=true;playRumble();if(toastT<=0.6)toast('낙석! 굴러오는 돌을 피하세요',1.6);}}}
  rollRocks(dt,playing);
  // one-off hazards (magpie, boar, wasps, branch, snake)
  updateEvents(dt,playing,fx,fz,rx,rz,brNow,wet,zt);
  // wind gusts on the ridges also shove you a little
  if(zt===Z_WIND&&WIND.on>0){P.x+=WIND.x*0.5*zw*dt;P.z+=WIND.z*0.5*zw*dt;}
  // trees and big rocks block the way
  gridEach(blockG,P.x,P.z,o=>{const ox=P.x-o.x,oz=P.z-o.z,d=Math.hypot(ox,oz),min=o.r+0.32;
    if(d<min&&d>1e-4){const nx=ox/d,nz=oz/d;P.x=o.x+nx*min;P.z=o.z+nz*min;const vn=P.vx*nx+P.vz*nz;if(vn<0){P.vx-=vn*nx;P.vz-=vn*nz;}}});
  // the bridge has rope rails
  if(brNow&&brNow.K.rail>0){const [u,v]=toLocal(brNow,P.x,P.z),off=u-bridgeU(brNow,v),lim=brNow.K.rail;
    if(v>brNow.v0+0.6&&v<brNow.v1-0.6&&Math.abs(off)>lim){sideways(brNow,P,Math.sign(off)*lim-off);const s=0.7*(P.vx*brNow.cos-P.vz*brNow.sin);P.vx-=s*brNow.cos;P.vz+=s*brNow.sin;}}
  // the single log rolls under your feet and nudges you sideways; no rails
  if(brNow&&brNow.kind==='log')sideways(brNow,P,fbm(clock*0.8,brNow.x)*0.8*dt*(0.6+P.speed*0.35));
  {const r=Math.hypot(P.x,P.z);if(r>MAP_R){P.x*=MAP_R/r;P.z*=MAP_R/r;}}
  const prevY=P.y;
  // at the ends of the rope and stone bridges, the gorge edge beside the deck is fenced off:
  // you can't step off sideways into the canyon there (the single log has no such help)
  {const onDeck=bridgeAt(P.x,P.z,prevY);
   if(!onDeck){const ny=surfaceH(P.x,P.z,prevY),edge=prevY-ny>2||(slopeAt(P.x,P.z)>1.4&&isCliffFeature(P.x,P.z));
     if(edge)for(const b of BRIDGES){if(b.kind==='log')continue;const [u,v]=toLocal(b,P.x,P.z),nearEnd=Math.abs(u)<6&&(Math.abs(v-b.v0)<7||Math.abs(v-b.v1)<7);
       if(nearEnd){P.x=mx0;P.z=mz0;P.vx=0;P.vz=0;break;}}}}
  P.y=walkH(P.x,P.z,prevY);
  // stepping on or off the stairs: the body eases over the kerb
  P.ease*=Math.exp(-dt*9);if((stairNow>=0)!==(stepAt(P.x,P.z)>=0)&&Math.abs(prevY-P.y)<1)P.ease+=prevY-P.y;
  // stepping off a bridge (or any sudden drop): you land hard and the radio flies off
  if(playing&&prevY-P.y>2.5&&R.state==='carried'){B.pitch=0.9;dropRadio();toast(P.wasBridge?'다리에서 떨어졌어요!':'높은 데서 떨어졌어요!',2.4);}
  // stepping off a cliff edge: you tumble down and the radio goes flying
  if(!bridgeNow&&stairNow<0&&slopeAt(P.x,P.z)>1.7&&isCliffFeature(P.x,P.z)){
    downhill(P.x,P.z,_dh);P.vx=_dh.x*4;P.vz=_dh.z*4;P.slip+=dt;
    if(R.state==='carried'&&playing&&(P.slip>0.35||!onCrag(P.x,P.z))){/* brushing the foot of a rock tower only pushes you off it */B.pitch=0.9;dropRadio();toast('절벽에서 미끄러졌어요!',2.4);}
  }else P.slip=0;
  P.speed=Math.hypot(P.vx,P.vz);
  P.step+=P.speed*dt*2.3;
  const vGrade=P.speed>0.1?(walkH(P.x+P.vx/P.speed*0.6,P.z+P.vz/P.speed*0.6,P.y)-walkH(P.x-P.vx/P.speed*0.6,P.z-P.vz/P.speed*0.6,P.y))/1.2:0;
  // mouse turning speed: a slow look is harmless, shaking the view left-right is not
  {let dy=P.yaw-P.yawPrev;dy=Math.atan2(Math.sin(dy),Math.cos(dy));P.yawPrev=P.yaw;
   P.yawVel=lerp(P.yawVel,dy/dt,0.5);P.shake=lerp(P.shake,Math.abs(P.yawVel),1-Math.exp(-dt/0.35));}
  const stairChanged=stairNow>=0&&P.stair>=0&&stairNow!==P.stair;P.stair=stairNow;

  // the rope bridge swings; walking pumps it, running pumps it hard
  for(const br of BRIDGES){if(br.kind!=='rope')continue;const on=brNow===br;let drive=0;if(on&&P.speed>0.3)drive=Math.sin(P.step*0.5)*P.speed*P.speed*0.09;
   const pv=toLocal(br,P.x,P.z)[1],uOld=bridgeU(br,pv),rv=R.state==='ground'&&bridgeAt(R.pos.x,R.pos.z,R.pos.y)===br?toLocal(br,R.pos.x,R.pos.z)[1]:null,ruOld=rv===null?0:bridgeU(br,rv);
   br.vel+=(-14*br.ang-0.35*br.vel+drive)*dt;br.ang=clamp(br.ang+br.vel*dt,-0.3,0.3);
   if(on){const dx=bridgeU(br,pv)-uOld;sideways(br,P,dx);          // the deck carries you sideways as it swings
     const v=dx/dt;P.deckAcc=lerp(P.deckAcc,(v-P.deckVel)/dt,0.35);P.deckVel=v;}
   if(rv!==null)sideways(br,R.pos,bridgeU(br,rv)-ruOld);
   br.bob=lerp(br.bob,on?-0.35-Math.abs(Math.sin(P.step))*0.12:0,0.1);
   poseBridge(br);}
  if(!brNow||brNow.kind!=='rope'){P.deckVel*=0.8;P.deckAcc*=0.8;}
  // gust timer (only matters on the ridges)
  WIND.t-=dt;
  if(WIND.on>0){WIND.on-=dt;const ph=1-WIND.on/WIND.dur;WIND.str=Math.sin(ph*Math.PI)*WIND.peak;WIND.x=Math.cos(WIND.dir)*WIND.str;WIND.z=Math.sin(WIND.dir)*WIND.str;if(WIND.on<=0){WIND.str=0;WIND.x=WIND.z=0;}}
  else if(WIND.t<=0){WIND.dur=1.4+Math.random()*1.2;WIND.on=WIND.dur;WIND.peak=1.2+Math.random()*0.7;WIND.dir=Math.random()*Math.PI*2;WIND.t=3.5+Math.random()*3.5;
    if(zt===Z_WIND&&zw>0.3&&playing){playGust();}}

  // balance
  if(R.state==='carried'&&playing){
    const sp=P.speed;
    let fp=0,fr=0;const pv0=B.pv;
    fp+=clamp(P.accel*0.085,-0.4,0.4);
    fp+=vGrade*sp*0.55;
    fp+=Math.sin(P.step*2)*sp*0.03;
    if(sp>4.8){const rs=(sp-4.4)/2.4;fp+=Math.abs(Math.sin(P.step*2))*0.4*rs;fr+=Math.sin(P.step)*0.3*rs;} // 달리면 라디오가 크게 출렁인다
    fp+=fbm(clock*0.9,3.3)*0.3*(sp/4.4);
    fp-=P.lean*1.5;
    fr+=clamp(-P.lat*0.085,-0.36,0.36);   // sideways shove when you change walking direction (a little stronger)
    fr-=sideSlope*0.6*Math.min(1,sp/4.4);
    fr+=fbm(clock*0.8,17.1)*0.4*(sp/4.4);
    fr+=P.side*1.05;
    fr+=NET.lean.r*0.7;fp-=NET.lean.f*0.7;   // the friend throws their weight about: less than the carrier's own lean, so it can be held
    if(sp>0.5&&Math.random()<dt*1.4){const rough=hereSlope>0.6?0.9:0.45;B.pv+=(Math.random()*0.8)*rough*(sp/4.4);B.rv+=(Math.random()-.5)*1.1*rough*(sp/4.4);}
    // every stair step bumps the radio; running up stairs is asking for trouble
    if(stairChanged&&sp>0.3){const imp=0.06+0.014*sp*sp;B.pv+=imp*(0.8+Math.random()*0.4);B.rv+=(Math.random()-.5)*imp*0.8;}
    // off the stairs in a stairs patch: broken rock throws the load about
    if(offStairs&&Math.random()<dt*3.5*zw){const s=0.45+sp/4.4*0.5;B.pv+=Math.random()*0.6*s;B.rv+=(Math.random()-.5)*1.2*s;}
    // scree: the ground keeps shoving the load around
    if(zt===Z_SCREE&&zw>0.3&&Math.random()<dt*3*zw){const s=0.35+sp/4.4*0.4;B.pv+=Math.random()*0.5*s;B.rv+=(Math.random()-.5)*0.9*s;}
    // water: the current tugs at you
    if(wet&&Math.random()<dt*1.5){B.rv+=(Math.random()-.5)*0.7;B.pv+=Math.random()*0.25;}
    if(logHit){const imp=0.18+0.035*logHit*logHit;B.pv+=imp*(0.8+Math.random()*0.4);B.rv+=(Math.random()-.5)*imp;}
    if(holeHit){B.pv+=0.5+Math.random()*0.3;B.rv+=(Math.random()-.5)*0.9;}
    if(mudStep){B.pv+=0.08+Math.random()*0.14;B.rv+=(Math.random()-.5)*0.28;}
    // waterfall spray
    {const d=Math.hypot(P.x-WF.x,P.z-WF.z);if(d<22&&P.y<WF.yBot+6&&Math.random()<dt*2)B.rv+=(Math.random()-.5)*0.9*(1-d/22);}
    // windy ridge: gusts lean the radio away from the wind (hold it with Q/E, or turn into the wind)
    if(zt===Z_WIND&&WIND.on>0){const wr=WIND.x*rx+WIND.z*rz,wf=WIND.x*fx+WIND.z*fz;fr+=wr*0.62*zw;fp+=-wf*0.4*zw;}
    // the rope bridge rolls the radio with it
    // rope bridge: the radio rides the deck. Every lurch of the deck flings it the other way,
    // the deck's tilt leans it, and the bouncing deck jolts it back
    if(brNow&&brNow.kind==='rope'){const pv=toLocal(brNow,P.x,P.z)[1],sp2=bridgeSpanU(brNow,pv);
      fr+=clamp(-P.deckAcc*0.12,-0.85,0.85)+bridgeRoll(brNow,pv)*3.5+(brNow.ang*2.5+brNow.vel*0.3)*(0.3+0.7*sp2);
      fp+=Math.min(0.5,Math.abs(P.deckAcc)*0.04+Math.abs(brNow.vel)*0.1*sp2);
      if(sp>4.8)fr+=Math.sin(P.step)*0.55*sp2;}   // running thumps the deck under you
    if(brNow&&brNow.kind==='log'){fr+=(P.x-brNow.x)*1.6+fbm(clock*1.6,brNow.x+3)*0.6;}   // off-centre on the log, the load leans out
    // turning the view swings the radio: it leans out of every turn, a sudden flick kicks it,
    // and shaking the view left-right pumps it over within a second or so
    {const dw=P.yawVel-P.yawVelPrev;P.yawVelPrev=P.yawVel;B.rv+=clamp(-dw*0.07,-0.45,0.45);
     fr+=clamp(P.yawVel*0.1,-0.4,0.4);
     if(P.shake>1.6){const ex=P.shake-1.6,dir=Math.abs(B.roll)>0.02?Math.sign(B.roll):(Math.sign(P.yawVel)||1);fr+=dir*ex*0.75;fp+=ex*0.18;}}
    for(const b of bumpsNear(P.x,P.z)){b.cd=Math.max(0,b.cd-dt);if(b.cd>0)continue;const dx=b.x-P.x,dz=b.z-P.z;if(dx*dx+dz*dz<0.55&&sp>0.4){b.cd=1.5;const sev=lerp(0.55,1.05,clamp(P.y/SUMMIT_H,0,1));B.pv+=(0.75+Math.random()*0.5)*sev*(sp/4.4);B.rv+=(Math.random()-.5)*1.4*sev*(sp/4.4);hips.position.y=1.02;}}
    B.pv=pv0+(B.pv-pv0)*0.7;   // bumps, steps and logs tip the radio back 30% less
    if(P.grace>0){P.grace-=dt;fp*=0.35;fr*=0.35;}
    const KF=3.0,K=9,G=6,C=2.6,SAT=0.45,KFP=KF*0.73;   // backward push 27% weaker than sideways
    const pa=KFP*fp-K*clamp(B.pitch,-SAT,SAT)+G*Math.sin(B.pitch)-C*B.pv;
    const ra=KF*fr-K*clamp(B.roll,-SAT,SAT)+G*Math.sin(B.roll)-C*B.rv;
    B.pv+=pa*dt;B.rv+=ra*dt;B.pitch+=B.pv*dt;B.roll+=B.rv*dt;
    if(B.pitch<FWD_LIMIT){B.pitch=FWD_LIMIT;if(B.pv<0)B.pv*=-0.2;}
    if(B.pitch>FALL||Math.abs(B.roll)>FALL)dropRadio();
  }
  if(R.state==='carried'){radioPivot.rotation.set(-B.pitch,0,B.roll);radio.position.y=Math.abs(Math.sin(P.step*2))*0.012*Math.min(1,P.speed);}
  else if(R.state==='falling'){R.squash=Math.max(0,R.squash-dt*4.5);updateRadioPhysics(dt);}
  else if(R.state==='ground'){R.squash=Math.max(0,R.squash-dt*4.5);settleRadio(dt);}
  else if(R.state==='pickup')updatePickup(dt);

  // win check
  const toSummit=Math.hypot(P.x-SUMMIT_X,P.z-SUMMIT_Z);
  if(playing&&toSummit<SUMMIT_R){
    if(R.state==='carried')win();
    else if(toastT<=0)toast('친구를 두고 왔어요! 다시 태워 오세요',2.2,'지게꾼이 혼자 정상에 갔어요');
  }
  show(dt);
}
// everything that is only shown: the same for the carrier and for the friend on the 지게
function show(dt){
  const playing=game==='play',{type:zt,w:zw}=zoneAt(P.x,P.z);
  // fog: thick in the misty maple forest, and now and then a bank drifts over (twice as often in the wet valley, never at the summit)
  {const target=(playing&&zt===Z_FOG)?zw:0;fogMix=lerp(fogMix,target,1-Math.exp(-dt*1.5));
   const band=bandAt(P.x,P.z);let drift=0;
   if(playing){if(DRIFT.on>0){DRIFT.on-=dt;drift=smoothstep(0,8,DRIFT.on)*smoothstep(0,8,DRIFT.dur-DRIFT.on)*(1-smoothstep(H*0.75,H,P.y));}
    else if(!riding()&&(DRIFT.t-=dt*byBand([1,2,1,1],band))<=0){DRIFT.on=DRIFT.dur=35+Math.random()*30;DRIFT.t=90+Math.random()*120;}}
   const title=game==='title',far=FOG_FAR*Math.pow(byBand([80,60,90,110],band)/FOG_FAR,drift);   // powers, so it closes in evenly to the eye
   scene.fog.near=title?150:lerp(FOG_NEAR,3,fogMix);scene.fog.far=title?2500:far*Math.pow(38/far,fogMix);scene.fog.color.setHex(FOG).lerp(_fogC.setHex(FOG_MIST),fogMix);scene.background.copy(scene.fog.color);}
  if(fallTex){fallTex.offset.y-=dt*0.9;fallTex2.offset.y-=dt*1.35;}
  for(let i=0;i<WF.mist.length;i++){const m=WF.mist[i],s=1+0.18*Math.sin(clock*1.3+i*1.7);m.scale.setScalar(m.userData.base*s);m.position.y=m.userData.y+Math.sin(clock*0.8+i)*0.6;m.material.opacity=0.4+0.15*Math.sin(clock*1.1+i*2.3);}

  // rig pose
  player.position.set(P.x,P.y+P.ease,P.z);player.rotation.y=P.yaw;
  const amp=Math.min(1,Math.abs(P.speed)/3)*(P.speed>4.8?1.45:1);
  legs[0].rotation.x=Math.sin(P.step)*0.6*amp;legs[1].rotation.x=-Math.sin(P.step)*0.6*amp;
  arms[0].rotation.x=-Math.sin(P.step)*0.35*amp-0.15;arms[1].rotation.x=Math.sin(P.step)*0.35*amp-0.5;
  hips.position.y=lerp(hips.position.y,0.92+Math.abs(Math.cos(P.step))*0.05*amp-(P.busy>0?Math.sin(P.busy/0.6*Math.PI)*0.35:0),0.35);
  torso.rotation.x=0.08+P.lean*0.38+(P.busy>0?Math.sin(P.busy/0.6*Math.PI)*0.5:0);
  torso.rotation.z=P.side*0.22;
  {const p=summitFlag.geometry.attributes.position;for(let i=0;i<p.count;i++){const x=p.getX(i);p.setZ(i,Math.sin(clock*4+x*2)*0.28*((x+1.5)/3));}p.needsUpdate=true;}

  marker.visible=!riding()&&R.state!=='carried'&&R.state!=='pickup';
  if(marker.visible){marker.position.set(R.pos.x,R.pos.y+0.9+Math.sin(clock*4)*0.12,R.pos.z);marker.rotation.y=clock*2;}
  if(riding()){updateHiker(dt);updateCamera(dt);}else{updateCamera(dt);updateHiker(dt);}   // the friend's eyes hang on the model, the model hangs behind the carrier's eyes
  updateForest();autoSave(dt);
  sun.position.set(P.x+SUN_OFF.x,P.y+SUN_OFF.y,P.z+SUN_OFF.z);sun.target.position.set(P.x,P.y,P.z);
  if(toastT>0){toastT-=dt;if(toastT<=0)$('toast').classList.remove('show');}
}
const _fogC=new THREE.Color();

function win(){
  game='win';playWin();keepSave(null);
  if(document.exitPointerLock&&locked)document.exitPointerLock();updateLookHint();
  const t=fmt(elapsed);$('wTime').textContent=t;$('wDrops').textContent=drops;
  let best=null;try{best=parseFloat(localStorage.getItem('jige-best-round'));}catch(e){}
  if(!best||elapsed<best){best=elapsed;try{localStorage.setItem('jige-best-round',String(elapsed));}catch(e){}}
  $('wBest').textContent=fmt(best);
  $('winMsg').textContent=drops===0?'한 번도 떨어지지 않고 둘이 함께 올라왔어요. 라디오 소리가 산 아래 마을까지 울려 퍼집니다.':drops<=3?'몇 번 굴렀지만 끝까지 함께 올라왔어요. 정상에서 듣는 라디오가 각별합니다.':drops+'번이나 굴러떨어졌지만 둘 다 무사해요. 튼튼한 친구예요.';
  setTimeout(()=>{if(game==='win')$('winScreen').hidden=false;},900);
}
function fmt(s){const m=Math.floor(s/60),r=s-m*60;return String(m).padStart(2,'0')+':'+(r<10?'0':'')+r.toFixed(1);}

// the friend's seat: facing backwards on the 지게. yaw/pitch: where they look from there; base: which way the seat faces
const SEAT={yaw:0,pitch:0,on:'',base:0,turn:0,tilt:new THREE.Quaternion(),pos:new THREE.Vector3(),shift:new THREE.Vector3()};
function sit(dt){
  const S=SEAT,held=R.state==='carried';
  if(held||R.state==='ground'){(HK.ready?HK.friendEye:radio.children[2]).getWorldPosition(_v);_v.y+=0.1;}else _v.set(R.pos.x,R.pos.y+0.6,R.pos.z);
  // tumbling, you keep your bearings: only the place is thrown about; once it lies still you turn to face along your legs
  const to=held||!S.on?P.yaw:R.state==='ground'?_e.setFromQuaternion(R.q,'YXZ').y:S.base;
  if(S.on!==R.state){S.turn=S.on?Math.atan2(Math.sin(S.base-to),Math.cos(S.base-to)):0;if(S.on)S.shift.copy(S.pos).sub(_v);else S.shift.set(0,0,0);S.on=R.state;}
  S.turn*=Math.exp(-dt*4);S.base=to+S.turn;S.shift.multiplyScalar(Math.exp(-dt*8));
  S.tilt.slerp(_q.setFromEuler(_e.set(held?-B.pitch:0,0,held?B.roll:0,'XYZ')),1-Math.exp(-dt*12));
  _v.add(S.shift);_v.y=Math.max(_v.y,groundH(_v.x,_v.z)+0.35);S.pos.copy(_v);
  camera.quaternion.setFromAxisAngle(UP,S.base).multiply(S.tilt).multiply(_q.setFromEuler(_e.set(S.pitch,S.yaw,0,'YXZ')));
  camera.position.copy(_v).add(_v2.set(-Math.sin(S.base)*0.14,0,-Math.cos(S.base)*0.14));camState.pos.copy(camera.position);
}
function updateCamera(dt){
  if(game==='title'){
    titleT+=dt*0.035;const a=titleT-1.2;
    camera.position.set(Math.cos(a)*1800,680,Math.sin(a)*1800);camera.lookAt(0,110,0);
    camState.pos.copy(camera.position);camState.look.set(0,110,0);return;
  }
  if(game==='win'){ // step back and circle the summit to celebrate
    setBodyVisible(true);
    const yaw=P.yaw+clock*0.25,cx=P.x-Math.sin(yaw)*9,cz=P.z-Math.cos(yaw)*9;
    camState.pos.lerp(_v.set(cx,Math.max(P.y+4,groundH(cx,cz)+1.2),cz),1-Math.exp(-dt*3));
    camera.position.copy(camState.pos);camera.lookAt(P.x,P.y+1.5,P.z);return;
  }
  if(riding())sit(dt);else{
  // first person: eyes at the head (so leaning and walking bob the view), looking where the mouse points
  headMesh.getWorldPosition(_v);
  _v.x+=Math.sin(P.yaw)*0.26;_v.z+=Math.cos(P.yaw)*0.26;_v.y+=0.02;
  _v.y=Math.max(_v.y,groundH(_v.x,_v.z)+0.4);
  camera.position.copy(_v);camState.pos.copy(_v);
  camera.rotation.set(P.pitch,P.yaw+Math.PI,P.wasBridge&&P.wasBridge.kind==='rope'?bridgeRoll(P.wasBridge,toLocal(P.wasBridge,P.x,P.z)[1])*0.7:0,'YXZ');}   // the view rolls with a rope bridge
  const fov=lerp(camera.fov,P.speed>4.8&&!riding()?78:70,1-Math.exp(-dt*3));
  if(Math.abs(fov-camera.fov)>0.01){camera.fov=fov;camera.updateProjectionMatrix();}
}

// ---------------------------------------------------------------- HUD
const lcd=$('lcdText');let lcdMode='';
const projV=new THREE.Vector3();
const compassEl=$('compass');
function updateHUD(){
  if(game==='title')return;
  const t=clamp(P.y/SUMMIT_H,0,1);
  $('prog').style.height=(t*100).toFixed(1)+'%';
  $('alt').textContent=Math.round(ALT0+Math.max(0,P.y)*ALT_SCALE).toLocaleString('ko')+' m';
  const G={x:SUMMIT_X,z:SUMMIT_Z};$('dist').textContent='정상까지 직선 '+Math.round(Math.hypot(P.x-G.x,P.z-G.z))+' m';
  {const zt=P.zone>=0?ZONES[P.zone].name:inSaddle(P.x,P.z)>0.5?'안부':BANDS[Math.round(bandAt(P.x,P.z))];const ze=$('zoneName');if(ze.textContent!==zt)ze.textContent=zt;}
  // compass: arrow points to the next shelter, at last to the summit, relative to where the camera looks
  camera.getWorldDirection(projV);
  const rel=Math.atan2(G.x-P.x,G.z-P.z)-Math.atan2(projV.x,projV.z);
  compassEl.style.transform='rotate('+(-rel).toFixed(3)+'rad)';
  compassEl.style.visibility=fogMix>0.5?'hidden':'visible';   // the compass is useless in the mist
  $('time').textContent=fmt(elapsed);
  const danger=R.state==='carried'&&Math.hypot(Math.max(0,B.pitch),B.roll)>NO_RETURN*0.85;   // the balance gauge is gone; only its warnings remain
  const lbl=$('gaugeLbl');
  let msg='',warn=false;
  if(riding()){
    if(R.state!=='carried'){msg='지게꾼이 태우러 올 때까지 기다리세요';warn=true;}
    else if(danger&&game==='play'){warn=true;   // lean against the tilt, as seen from where you look
      const a=Math.PI+SEAT.yaw,d=B.pitch*Math.sin(a)-B.roll*Math.cos(a),w=B.pitch*Math.cos(a)+B.roll*Math.sin(a);
      msg=Math.abs(d)>Math.abs(w)?(d>0?'몸을 오른쪽으로! D':'몸을 왼쪽으로! A'):(w>0?'몸을 앞으로! W':'몸을 뒤로! S');}
  }else if(R.state==='carried'&&game==='play'){
    if(P.shake>1.6){warn=true;msg='화면을 흔들지 마세요!';}
    else if(P.zone===Z_WIND&&WIND.on>0&&WIND.str>0.5){warn=true;const wr=WIND.x*(-Math.cos(P.yaw))+WIND.z*Math.sin(P.yaw);msg=wr>0?'돌풍! 오른쪽으로 밀려요 Q':'돌풍! 왼쪽으로 밀려요 E';}
    else if(danger){warn=true;msg=B.pitch>Math.abs(B.roll)?'뒤로 넘어가요! Space':(B.roll>0?'오른쪽으로 쏠려요! Q':'왼쪽으로 쏠려요! E');}
  }else if(R.state!=='carried'&&R.state!=='pickup'){msg='친구를 다시 태우세요';warn=true;}
  if(lbl.textContent!==msg)lbl.textContent=msg;lbl.classList.toggle('warn',warn);
  // radio lcd
  let mode=R.state==='carried'||R.state==='pickup'?(danger?'weak':'ok'):'off';
  if(mode!==lcdMode){lcdMode=mode;lcd.textContent=mode==='ok'?'FM 98.1 ♪ 소리봉 방송':mode==='weak'?'FM 98.1 ~ 지지직…':'-- 신호 약함 --';lcd.classList.toggle('off',mode==='off');}
  // hazard warning with an arrow toward it
  {const on=game==='play'&&!!EV.msg;if(alertEl.hidden===on)alertEl.hidden=!on;if(on){const tx=(EV.arrow||'!')+' '+EV.msg;if(alertEl.textContent!==tx)alertEl.textContent=tx;}}
  // pickup prompt + marker
  $('prompt').hidden=!canPickup();
  const mk=$('marker');
  if(marker.visible&&game==='play')pinLabel(mk,R.pos.x,R.pos.y+1.4,R.pos.z,'친구 '+radioDist().toFixed(0)+' m');
  else if(riding()&&game==='play'&&R.state==='ground')pinLabel(mk,P.x,P.y+2.3,P.z,'지게꾼 '+radioDist().toFixed(0)+' m');else mk.hidden=true;
}
function pinLabel(el,x,y,z,text){
  projV.set(x,y,z).project(camera);
  let sx=(projV.x*0.5+0.5)*innerWidth,sy=(-projV.y*0.5+0.5)*innerHeight;
  if(projV.z>1){sx=innerWidth-sx;sy=innerHeight-40;}
  sx=clamp(sx,60,innerWidth-60);sy=clamp(sy,110,innerHeight-60);
  el.style.transform='translate('+sx.toFixed(0)+'px,'+sy.toFixed(0)+'px) translate(-50%,-100%)';
  el.textContent=text;el.hidden=false;
}
function updateAudio(){
  if(!AC||!musicGain)return;
  const carried=R.state==='carried'||R.state==='pickup';
  const d=carried||riding()?0:radioDist();   // the friend has the radio with them
  const distF=carried||riding()?1:Math.max(0.06,1-d/45);
  const tilt=carried&&R.state==='carried'?clamp(Math.hypot(Math.max(0,B.pitch),B.roll)/FALL,0,1):0;
  const stat=carried?tilt*tilt*0.75:0.5;
  const titleDim=game==='title'?0.55:1;
  musicGain.gain.setTargetAtTime(0.5*distF*(1-stat*0.6)*titleDim,AC.currentTime,0.08);
  staticGain.gain.setTargetAtTime(stat*0.2*distF,AC.currentTime,0.06);
  if(waterGain){const dW=Math.hypot(P.x-WF.x,P.z-WF.z),dR=Math.abs(riverD(P.x,P.z));
    waterGain.gain.setTargetAtTime(game==='title'?0:Math.max(0.45*(1-clamp(dW/140,0,1)),0.16*(1-clamp(dR/70,0,1))),AC.currentTime,0.2);}
}

// ---------------------------------------------------------------- playing together
// The browsers talk to each other directly (WebRTC, through PeerJS, whose public server only introduces them).
// A game for two: the room code is the map seed, so both have the same mountain. Whoever makes the room is number 1,
// the friend number 2. One carries the 지게 (NET.carry, number 1 at first), the other is the load on it. The whole game runs in the carrier's browser. The
// friend's browser gets its state 20 times a second and shows it from the seat, and sends back how they lean.
const NET={peer:null,me:0,carry:1,c:null,both:false,t:0,tick:0,out:[],lean:{r:0,f:0},q:[],at:0},ROOM='jige-ride-';
const NO_LINK='연결하지 못했어요. 인터넷을 확인하거나 다른 와이파이, 휴대폰 데이터로 해 보세요';
const ROPES=BRIDGES.filter(b=>b.kind==='rope'),R_STATES=['carried','falling','ground','pickup'];
const SFX={Thud:playThud,Boing:playBoing,Gust:playGust,Rumble:playRumble,Squelch:playSquelch,Crunch:playCrunch,Click:playClick,Caw:playCaw,Grunt:playGrunt,Hiss:playHiss,Crack:playCrack};
const num=v=>typeof v==='number'&&Math.abs(v)<1e6;
function riding(){return NET.both&&NET.me!==NET.carry;}
function relay(name,x,dur){if(NET.both&&!riding()&&NET.out.length<30)NET.out.push([name,x,dur||0]);}
// the first six are steps, the rest is glided between two states
function myState(){const p=R.pos,q=R.q;
  return [game==='title'?0:game==='play'?1:2,R_STATES.indexOf(R.state),P.zone,drops,DRIFT.on,DRIFT.dur,elapsed,P.x,P.y+P.ease,P.z,P.yaw,P.speed,P.step,P.busy,P.lean,P.side,B.pitch,B.roll,
    p.x,p.y,p.z,q.x,q.y,q.z,q.w,R.squash,...ROPES.flatMap(b=>[b.ang,b.bob])].map(v=>Math.round(v*1000)/1000);}
function snapshot(){const m={t:clock,s:myState(),e:EV.cur&&{...EV.cur,say:!!EV.msg},r:ROCKS.flatMap((r,i)=>r.on?[[i,r.x,r.z,r.vx,r.vz,r.dx,r.dz,r.life]]:[]),f:NET.out};NET.out=[];return m;}
// messages come from another person's browser: take nothing but the right number of sane numbers and known names
function gotState(d){
  if(!num(d.t)||!Array.isArray(d.s)||d.s.length!==myState().length||!d.s.every(num)||!R_STATES[d.s[1]])return;
  const e=d.e,list=(a,ok)=>Array.isArray(a)?a.filter(v=>Array.isArray(v)&&ok(v)).slice(0,30):[];NET.t=performance.now();
  NET.q.push({t:d.t,s:d.s,
    e:e&&EV_KINDS.includes(e.kind)&&num(e.t)&&num(e.x)&&num(e.z)&&Object.values(e).every(v=>num(v)||typeof v==='boolean'||typeof v==='string'&&v.length<12)?e:null,
    r:list(d.r,v=>v.length===8&&v.every(num)&&ROCKS[v[0]]),
    f:list(d.f,v=>num(v[2])&&(v[0]==='toast'?typeof v[1]==='string'&&v[1].length<80:Object.keys(SFX).includes(v[0])&&num(v[1])))});
  if(NET.q.length>40)NET.q.shift();}   // this tab is asleep: keep the last two seconds
function gotLean(l){if(!Array.isArray(l)||l.length!==2||!l.every(num))return;NET.t=performance.now();const n=Math.max(1,Math.hypot(l[0],l[1]));NET.lean.r=l[0]/n;NET.lean.f=l[1]/n;}
// how the friend leans, turned from where they look into the carrier's right and forward
function myLean(){if(game!=='play')return [0,0];
  const d=(k('KeyD')||k('KeyE')||k('ArrowRight')?1:0)-(k('KeyA')||k('KeyQ')||k('ArrowLeft')?1:0),w=(k('KeyW')||k('ArrowUp')?1:0)-(k('KeyS')||k('ArrowDown')?1:0),a=Math.PI+SEAT.yaw;
  return [d*Math.cos(a)-w*Math.sin(a),d*Math.sin(a)+w*Math.cos(a)];}
// a new state's turn has come: everything that switches rather than glides
function beginState(n){const s=n.s,on=s[0];
  if(on===1&&game!=='play')startGame();
  if(on===0&&game!=='title')toTitle();
  if(game==='title')return;
  P.zone=s[2];DRIFT.on=s[4];DRIFT.dur=Math.max(1,s[5]);elapsed=s[6];if(drops!==s[3]){drops=s[3];$('drops').textContent=drops;}
  const st=R_STATES[s[1]];if((st==='carried')!==(R.state==='carried')){if(st==='carried')attachRadio();else detachRadio();}R.state=st;
  EV.msg='';if(!n.e||EV.cur&&EV.cur.kind!==n.e.kind)evEnd();   // the replay may have ended it a moment earlier: clear the warning either way
  if(n.e){if(!EV.cur){EV.cur={};if(n.e.kind==='snake')nearX=1e9;if(n.e.kind==='wasps')startBuzz();}
    Object.assign(EV.cur,n.e);EV.msg=n.e.say?EV_NAMES[n.e.kind]+'! 지게꾼에게 알려 주세요':'';}
  for(const r of ROCKS)r.on=r.m.visible=false;
  for(const [i,x,z,vx,vz,dx,dz,life] of n.r)Object.assign(ROCKS[i],{x,z,vx,vz,dx,dz,life,on:true,hit:true}).m.visible=true;
  if(n.t>NET.at-0.5)for(const [name,x,dur] of n.f)if(name==='toast')toast(x,dur);else SFX[name](x);
  if(on===2&&game==='play')win();}
// the friend's turn of update(): play the carrier's states back a moment late, so there is always a next one to glide to
function ride(dt){const q=NET.q;if(!q.length)return false;
  const lag=q[q.length-1].t-0.12-NET.at;NET.at+=Math.abs(lag)>0.5?lag:dt+lag*Math.min(1,dt*2);
  for(;;){if(!q[0].seen){q[0].seen=true;beginState(q[0]);}if(q.length>1&&q[1].t<=NET.at)q.shift();else break;}
  if(game==='title')return false;
  const a=q[0].s,b=(q[1]||q[0]).s,k=a[0]!==b[0]||a[1]!==b[1]||!q[1]||Math.hypot(a[7]-b[7],a[9]-b[9])>5?0:clamp((NET.at-q[0].t)/Math.max(1e-3,q[1].t-q[0].t),0,1),g=i=>lerp(a[i],b[i],k);
  P.x=g(7);P.y=g(8);P.ease=0;P.z=g(9);P.yaw=a[10]+Math.atan2(Math.sin(b[10]-a[10]),Math.cos(b[10]-a[10]))*k;P.speed=g(11);P.step=g(12);P.busy=g(13);P.lean=g(14);P.side=g(15);B.pitch=g(16);B.roll=g(17);
  R.pos.set(g(18),g(19),g(20));R.q.set(g(21),g(22),g(23),g(24)).normalize();R.squash=g(25);
  ROPES.forEach((br,i)=>{br.ang=g(26+i*2);br.bob=g(27+i*2);poseBridge(br);});
  if(R.state==='carried')radioPivot.rotation.set(-B.pitch,0,B.roll);else syncHolder();
  const msg=EV.msg;ghost=true;try{if(EV.cur)updateEvents(dt,true,Math.sin(P.yaw),Math.cos(P.yaw),-Math.cos(P.yaw),Math.sin(P.yaw),null,false,-1);rollRocks(dt,false);}finally{ghost=false;}EV.msg=msg;
  show(dt);return true;}
// roles change only between climbs. Number 1 decides, so two clicks at once cannot leave two carriers
function askSwap(){if(!NET.both||game==='play')return;if(NET.me===1)setCarrier(3-NET.carry);else NET.c.send({swap:1});}
function setCarrier(n){NET.carry=n;NET.out=[];NET.q=[];NET.at=0;NET.lean.r=NET.lean.f=0;if(NET.me===1)NET.c.send({carry:n});
  $('roomMsg').textContent=riding()?'역할을 바꿨어요. 이제 지게에 타요':'역할을 바꿨어요. 이제 지게꾼이에요';roomUI();}
function gotMessage(d){
  if(d.save){const s=d.save,m=hereSave();if(okSave(s)&&s.seed===LAYOUT_SEED&&(!m||s.t>m.t)&&game!=='play'){keepSave({seed:s.seed,x:s.x,z:s.z,t:s.t,drops:s.drops});roomUI();}}   // they have a later save of this climb
  else if(d.swap){if(NET.me===1)askSwap();}
  else if(d.carry){if(NET.me===2&&(d.carry===1||d.carry===2))setCarrier(d.carry);}
  else if(riding())gotState(d);else gotLean(d.l);}
function roomUI(){const on=NET.me>0,r=riding();for(const b of document.querySelectorAll('.swapBtn'))b.hidden=!NET.both;document.body.classList.toggle('rider',r);$('roomOut').hidden=on;$('startBtn').hidden=!NET.both||r;{$('startBtn').textContent=hereSave()?'이어서 오르기':'산 오르기';const l=loadSave();$('resumeBtn').hidden=on||!l;if(l)$('resumeBtn').textContent='이어 하기 (방 '+l.seed+')';}$('roomIn').hidden=$('roomHud').hidden=!on;
  if(on){$('roomCode').textContent=LAYOUT_SEED;$('roomCount').textContent=r?'나는 탄 친구 · 지게꾼의 출발을 기다리는 중…':NET.both?'나는 지게꾼 · 친구가 지게에 탔어요':'지게에 탈 친구를 기다리는 중…';
    $('roomHud').textContent='방 '+LAYOUT_SEED+(r?' · 탄 친구':NET.both?' · 지게꾼':' · 친구 없음');}}
function paired(c){NET.c=c;NET.both=true;NET.carry=1;NET.t=performance.now();NET.out=[];NET.q=[];$('roomMsg').textContent='';if(game==='play')toast('친구가 지게에 탔어요',2,'');if(hereSave())c.send({save:hereSave()});roomUI();}
function leaveRoom(msg){const p=NET.peer,rode=riding();NET.peer=NET.c=null;NET.me=0;NET.both=false;NET.q=[];NET.lean.r=NET.lean.f=0;
  if(p)p.destroy();if(rode&&game!=='title')toTitle();$('roomMsg').textContent=msg||'';roomUI();if(msg&&game==='play')toast(msg,3);}
function loadPeerJS(){return window.Peer?Promise.resolve():new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
  s.integrity='sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';s.crossOrigin='anonymous';s.onload=ok;s.onerror=no;document.head.appendChild(s);});}
async function enterRoom(host){
  if(NET.peer||NET.busy)return;NET.busy=true;$('roomMsg').textContent='연결하는 중…';
  try{await loadPeerJS();}catch(e){$('roomMsg').textContent=NO_LINK;return;}finally{NET.busy=false;}
  const peer=NET.peer=host?new Peer(ROOM+LAYOUT_SEED):new Peer(),mine=()=>NET.peer===peer;
  // once you are in, losing the introduction server does not matter to the two already connected
  peer.on('error',e=>{if(mine()&&!NET.me&&host&&hereSave()&&e.type==='unavailable-id'){leaveRoom('');enterRoom(false);}   // carrying on, and the friend has opened the room already
    else if(mine()&&!NET.me)leaveRoom(e.type==='peer-unavailable'?'그 코드의 방이 없어요. 방을 만든 친구가 창을 열어 두었는지 확인해 주세요':e.type==='unavailable-id'?'이미 쓰이는 방 코드예요. 새로고침하고 다시 만들어 주세요':NO_LINK);});
  peer.on('disconnected',()=>setTimeout(()=>{if(mine()&&peer.disconnected&&!peer.destroyed)peer.reconnect();},3000));
  if(host){
    peer.on('open',()=>{if(mine()&&!NET.me){NET.me=1;$('roomMsg').textContent='';roomUI();}});
    peer.on('connection',c=>c.on('open',()=>{
      if(!mine()||NET.c){c.send({full:1});setTimeout(()=>c.close(),1000);return;}
      c.send({you:2});paired(c);
      c.on('data',d=>{if(NET.c===c&&d)gotMessage(d);});
      c.on('close',()=>{if(NET.c===c)friendGone();});}));
  }else{
    peer.on('open',()=>{if(!mine()||NET.c)return;const c=NET.c=peer.connect(ROOM+LAYOUT_SEED,{serialization:'json',reliable:true});
      c.on('data',d=>{if(!mine()||!d)return;
        if(d.full)leaveRoom('이미 두 명이 있는 방이에요');
        else if(NET.me)gotMessage(d);
        else if(d.you===2){NET.me=2;paired(c);}});
      c.on('close',()=>{if(mine())leaveRoom(NET.me?lost():NO_LINK);});});
    setTimeout(()=>{if(mine()&&!NET.me)leaveRoom(NO_LINK);},20000);
  }
}
// the room stays open: they can come back with the same code. Until then the load is just a load again
function friendGone(){const c=NET.c,rode=riding(),msg=lost();NET.c=null;NET.both=false;NET.q=[];NET.lean.r=NET.lean.f=0;if(c)c.close();
  if(rode&&game!=='title')toTitle();$('roomMsg').textContent=msg;roomUI();if(game==='play')toast(msg,2);}
const lost=()=>riding()?'지게꾼과 연결이 끊겼어요':'지게에 탄 친구와 연결이 끊겼어요';
setInterval(()=>{   // a timer, not the frame loop: it keeps going while the tab is in the background
  if(!NET.both)return;const now=performance.now(),slept=now-NET.tick>2000;NET.tick=now;
  if(slept)NET.t=now;   // it was this tab that stopped, not them
  else if(now-NET.t>10000){if(NET.me===1)friendGone();else leaveRoom(lost());return;}
  if(NET.c.open)NET.c.send(riding()?{l:myLean()}:snapshot());
},50);
addEventListener('pagehide',()=>{if(NET.peer)NET.peer.destroy();});
const roomLink=()=>location.origin+location.pathname+'?seed='+LAYOUT_SEED+'&join=1';
$('hostBtn').addEventListener('click',()=>enterRoom(true));
$('resumeBtn').addEventListener('click',()=>{const s=loadSave();if(!s)roomUI();else if(s.seed===LAYOUT_SEED)enterRoom(true);else location.search='?seed='+s.seed+'&host=1';});
for(const b of document.querySelectorAll('.swapBtn'))b.addEventListener('click',askSwap);
$('leaveBtn').addEventListener('click',()=>leaveRoom(''));
$('linkBtn').addEventListener('click',()=>{const ok=()=>{$('roomMsg').textContent='초대 링크를 복사했어요. 친구에게 보내 주세요';},no=()=>{$('roomMsg').textContent=roomLink();};
  if(navigator.clipboard)navigator.clipboard.writeText(roomLink()).then(ok,no);else no();});
$('roomOut').addEventListener('submit',e=>{e.preventDefault();const code=$('joinCode').value.trim();
  if(!/^\d{1,10}$/.test(code)){$('roomMsg').textContent='방 코드를 숫자로 넣어 주세요';return;}
  if(+code===LAYOUT_SEED)enterRoom(false);else location.search='?seed='+code+'&join=1';});   // another mountain: load it, then join
$('joinCode').addEventListener('keydown',e=>e.stopPropagation());   // typing is not playing
if(new URLSearchParams(location.search).get('join')){$('joinCode').value=LAYOUT_SEED;enterRoom(false);}
else if(new URLSearchParams(location.search).get('host'))enterRoom(true);
roomUI();

// ---------------------------------------------------------------- map (지도)
// a painted paper map of this room's whole mountain, with clouds round its edge. Like any paper map it does not know where
// you are, and it leaves out the bridges, the ford and the cliff with its gaps: the way is for the two of you to find.
// Up on the map is +z, and x runs from right to left
const MAP_S=0.464;   // px per metre
const MAP_ICONS=[   // by landmark kind: gym, spring, cairns, (3 and 4 are gone), sacred tree, pavilion, mast
  [[[-10,0],[10,0]],[[-4,-7],[-4,7]],[[4,-7],[4,7]],[[-8,-4],[-8,4]],[[8,-4],[8,4]]],[[[0,-10],[6,0],[6,5],[3,9],[-3,9],[-6,5],[-6,0],[0,-10]],[[-2,5],[1,6]]],[[[-8,7],[8,7]],[[-5,1],[5,1]],[[-3,-5],[3,-5]]],
  null,null,
  [[[0,10],[0,2]],[[-9,-1],[-7,-7],[0,-10],[7,-7],[9,-1],[4,2],[-4,2],[-9,-1]],[[-4,6],[4,6]]],[[[-10,-1],[-5,-4],[0,-10],[5,-4],[10,-1],[-10,-1]],[[-6,-1],[-6,9]],[[6,-1],[6,9]],[[-8,5],[8,5]]],[[[-6,10],[0,-8],[6,10]],[[-4,4],[4,4]],[[-2,-2],[2,-2]],[[0,-8],[8,-5]]],   // then: guardian, water wheel, pagoda, grave, guard post
  [[[-5,9],[-5,-9],[5,-9],[5,9]],[[-2,-4],[-2,-3]],[[2,-4],[2,-3]],[[-3,2],[3,2]]],[[[0,-9],[6,-6],[9,0],[6,6],[0,9],[-6,6],[-9,0],[-6,-6],[0,-9]],[[-9,0],[9,0]],[[0,-9],[0,9]]],
  [[[-9,8],[9,8]],[[-7,3],[7,3]],[[-5,-2],[5,-2]],[[0,8],[0,-9]]],[[[-10,7],[-7,0],[0,-3],[7,0],[10,7],[-10,7]],[[0,-3],[0,-9]],[[-3,-7],[3,-7]]],[[[-9,7],[-9,-5],[9,-5],[9,7],[-9,7]],[[-5,0],[5,0]]]];
let mapLand=null;
function paintLand(W,Ht){   // everything that never changes, drawn the first time the map is opened
  const cv=document.createElement('canvas');cv.width=W;cv.height=Ht;const c=cv.getContext('2d'),im=c.createImageData(W,Ht),a=[0,0,0],alt=new Float32Array(W*Ht),X=i=>(W/2-i-0.5)/MAP_S,Z=j=>(Ht/2-j-0.5)/MAP_S;
  const mix=(r,g,b,t)=>{a[0]=lerp(a[0],r,t);a[1]=lerp(a[1],g,t);a[2]=lerp(a[2],b,t);};
  for(let j=0;j<Ht;j++)for(let i=0;i<W;i++){const x=X(i),z=Z(j),d=Math.abs(riverD(x,z));if(Math.hypot(x,z)>RAD+10)continue;
    let h=(groundH(x-5,z)+groundH(x+5,z)+groundH(x,z-5)+groundH(x,z+5))/4-cliffAdd(x,z);const w=Math.min(smoothstep(12,30,Math.abs(cliffD(x,z))),smoothstep(110,150,d));if(w<1)h=lerp(mtnShape(x,z),h,w);alt[j*W+i]=h;}   // softened, and without the cliff and the canyon walls, which would give away the ways through
  for(let j=0;j<Ht;j++)for(let i=0;i<W;i++){const q=j*W+i,x=X(i),z=Z(j),t=alt[q]/SUMMIT_H,n=fbm(x/38,z/38),br=fbm(x/9+3,z/4.5),river=Math.abs(riverD(x,z))+br*3;
    const sx=(alt[i<W-1?q+1:q]-alt[i?q-1:q])*MAP_S/2,sy=(alt[j<Ht-1?q+W:q]-alt[j?q-W:q])*MAP_S/2,L=(sx+sy)*0.62;
    a[0]=112;a[1]=146;a[2]=118;mix(158,170,122,clamp(t/0.35,0,1));mix(206,190,140,clamp((t-0.35)/0.35,0,1));mix(233,222,196,clamp((t-0.7)/0.3,0,1));
    mix(96,128,112,smoothstep(-0.05,0.2,n)*0.45*(1-smoothstep(0.5,0.8,t)));mix(172,158,146,smoothstep(0.9,1.8,Math.hypot(sx,sy))*0.75);
    if(L>0)mix(255,246,218,Math.min(0.55,L*0.55));else mix(66,80,106,Math.min(0.62,-L*0.75));
    mix(236,226,190,0.55*(1-smoothstep(8,15,river)));if(river<8){const w=smoothstep(-0.2,0.2,br);mix(lerp(74,136,w),lerp(154,204,w),lerp(168,204,w),1-smoothstep(5,8,river));}
    for(let e=0;e<3;e++)im.data[q*4+e]=a[e]+br*16;im.data[q*4+3]=255;}
  c.putImageData(im,0,0);
  for(const [x,z,maple] of MAP_TREES){const h=hash2(x|0,z|0),r=1.5+h*1.3,u=W/2-x*MAP_S,v=Ht/2-z*MAP_S;c.fillStyle='rgba(44,72,66,.5)';c.beginPath();c.arc(u+1,v+1.1,r,0,7);c.fill();
    c.fillStyle=maple?'#b98a4c':h<0.4?'#5f8a68':h<0.75?'#6d9269':'#4f7a62';c.beginPath();c.arc(u,v,r,0,7);c.fill();}
  const cl=document.createElement('canvas');cl.width=W;cl.height=Ht;
  for(let j=0;j<Ht;j++)for(let i=0;i<W;i++){const x=X(i),z=Z(j),q=(j*W+i)*4,m=fbm(i/150+5,j/110),t=smoothstep(-0.2,0.25,fbm(i/44+m*3,j/30+m*2)*0.6+m*0.4);
    im.data[q]=lerp(150,232,t);im.data[q+1]=lerp(170,234,t);im.data[q+2]=lerp(178,222,t);im.data[q+3]=255*smoothstep(-20,40,Math.hypot(x,z)-RAD+48+m*24);}
  cl.getContext('2d').putImageData(im,0,0);c.drawImage(cl,0,0);
  const G=c.createRadialGradient(W/2,Ht/2,W*0.44,W/2,Ht/2,W*0.72);G.addColorStop(0,'rgba(36,46,58,0)');G.addColorStop(1,'rgba(36,46,58,.72)');c.fillStyle=G;c.fillRect(0,0,W,Ht);
  return cv;
}
function drawMap(){
  const cv=$('mapCanvas'),W=cv.width,Ht=cv.height,c=cv.getContext('2d'),px=x=>W/2-x*MAP_S,py=z=>Ht/2-z*MAP_S;
  if(!mapLand){mapLand=paintLand(W,Ht);document.fonts.load('30px "Song Myung"','소리봉 산역').then(()=>{if(!$('mapBox').hidden)drawMap();},()=>{});}
  c.drawImage(mapLand,0,0);c.lineJoin=c.lineCap='round';
  const text=(s,x,y,size,gap)=>{c.font=size+'px "Song Myung",serif';c.textAlign='center';c.letterSpacing=(gap||0)+'px';c.shadowColor='rgba(30,40,52,.9)';c.shadowBlur=8;c.fillStyle='#fdf6df';c.fillText(s,x,y);c.fillText(s,x,y);c.shadowBlur=0;c.letterSpacing='0px';};
  const taken=[...RUINS.map(s=>[px(s.x),py(s.z)+24]),[px(START[0]),py(START[1])],[px(0),py(0)-20]];   // each belt's name goes where its belt has the most room
  for(const [name,r,a0,a1] of [['앞산',750,200,340],['안부',550,190,350],['능선',250,0,360],['바위 비탈',600,15,165],['깊은 골',1125,135,405],['산자락 숲',1200,205,335]]){let best,bs=-1;
    for(let a=a0;a<=a1;a+=3){const [x,z]=polar(a*DEG,r),s=Math.min(...taken.map(([u,v])=>Math.max(Math.abs(px(x)-u)/190,Math.abs(py(z)-10-v)/75)));if(s>bs){bs=s;best=[px(x),py(z)];}}
    text(name,...best,32,6);taken.push([best[0],best[1]-10]);}
  const gem=(x,y,r,fill,draw)=>{c.save();c.translate(x,y);c.shadowColor='rgba(20,28,36,.6)';c.shadowBlur=8;c.rotate(Math.PI/4);c.fillStyle='#f3e6bd';c.fillRect(-r,-r,2*r,2*r);c.shadowBlur=0;c.fillStyle=fill;c.fillRect(3-r,3-r,2*r-6,2*r-6);c.rotate(-Math.PI/4);c.fillStyle=c.strokeStyle='#fbf1d2';c.lineWidth=2.6;draw();c.restore();};
  const strokes=L=>()=>{c.beginPath();for(const l of L)l.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();};
  const start=()=>{c.beginPath();c.moveTo(-9,7);c.lineTo(0,-8);c.lineTo(9,7);c.closePath();c.moveTo(0,-8);c.lineTo(0,7);c.stroke();},flag=()=>{c.beginPath();c.moveTo(-4,9);c.lineTo(-4,-9);c.lineTo(8,-4);c.lineTo(-4,1);c.stroke();};
  for(const s of RUINS){gem(px(s.x),py(s.z),18,'#8a5a3c',strokes(MAP_ICONS[s.b]));text(s.name,px(s.x),py(s.z)+48,24,0);}
  gem(px(START[0]),py(START[1]),18,'#4b7f77',start);
  gem(px(SUMMIT_X),py(SUMMIT_Z),20,'#c0703c',flag);text('소리봉',px(SUMMIT_X),py(SUMMIT_Z)-32,38,8);
  c.strokeStyle='rgba(243,230,189,.85)';c.lineWidth=2;c.strokeRect(22,22,W-44,Ht-44);c.lineWidth=1;c.strokeRect(29,29,W-58,Ht-58);
  for(const [x,y] of [[25,25],[W-25,25],[25,Ht-25],[W-25,Ht-25]]){c.save();c.translate(x,y);c.rotate(Math.PI/4);c.fillStyle='#f3e6bd';c.fillRect(-7,-7,14,14);c.fillStyle='#3b4a55';c.fillRect(-3.5,-3.5,7,7);c.restore();}
  c.textAlign='left';c.shadowColor='rgba(20,28,36,.9)';c.shadowBlur=8;c.fillStyle='#fdf6df';c.font='42px "Song Myung",serif';c.fillText('소리봉 산역',56,92);c.shadowBlur=0;
  c.save();c.translate(W-96,Ht-104);c.strokeStyle=c.fillStyle='#f3e6bd';c.lineWidth=1.5;c.beginPath();c.arc(0,0,34,0,7);c.stroke();for(let k=0;k<4;k++){c.rotate(Math.PI/2);c.beginPath();c.moveTo(0,-44);c.lineTo(6,-6);c.lineTo(-6,-6);c.fill();}c.font='22px "Song Myung",serif';c.textAlign='center';c.fillText('북',0,-52);c.restore();
}
function showMap(on){$('mapBox').hidden=!on;if(on)drawMap();$('mapBtn').firstChild.nodeValue=on?'지도 닫기 ':'지도 보기 ';}
$('mapBtn').addEventListener('click',()=>{showMap($('mapBox').hidden);canvas.focus();});
$('mapBox').addEventListener('click',()=>showMap(false));

// ---------------------------------------------------------------- loop
function resize(){renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();}
addEventListener('resize',resize);
let last=performance.now();
let slowFrames=0,frameCount=0,reportedLoopError=false;
function frame(now){
  requestAnimationFrame(frame);                       // schedule first so one bad frame can't freeze the game
  // the first rAF timestamp can be earlier than performance.now() taken at load: never let dt go negative
  const raw=(now-last)/1000,dt=clamp(isFinite(raw)?raw:0,0,0.05);last=now;
  try{update(dt);updateHUD();updateAudio();}
  catch(err){if(!reportedLoopError){reportedLoopError=true;console.error(err);showError('게임 실행 중 오류가 났어요','새로고침(Ctrl+Shift+R)해 보세요. 계속되면 이 문구를 알려주세요: '+err.message);}}
  if(!isFinite(camera.position.x)||!isFinite(camera.position.y)||!isFinite(camera.position.z)){P.pitch=0;if(!isFinite(P.yaw))P.yaw=0;camera.position.set(P.x,P.y+1.7,P.z);}
  renderer.render(scene,camera);
  // drop resolution, then shadows, if the machine can't keep up
  frameCount++;if(raw>0.045&&raw<1)slowFrames++;
  if(frameCount%120===0){
    if(slowFrames>70){
      if(pixelRatio>0.75){pixelRatio=Math.max(0.75,pixelRatio-0.25);renderer.setPixelRatio(pixelRatio);resize();}
      else if(renderer.shadowMap.enabled){renderer.shadowMap.enabled=false;sun.castShadow=false;scene.traverse(o=>{if(o.material)o.material.needsUpdate=true;});}
    }
    slowFrames=0;
  }
}
document.body.classList.add('title');
reset();
requestAnimationFrame(frame);
window.__game={drawMap,showMap,RUINS,hereSave,mtnShape,CRAG,onCrag,NET,gotState,gotLean,myLean,SEAT,HK,EV,evM,evStart,scene,camera,renderer,setBodyVisible,P,B,R,WIND,DRIFT,LAYOUT_SEED,bandAt,RIBBONS,get state(){return game;},get fog(){return fogMix;},keys,dropRadio,tryPickup,groundH,slopeAt,surfaceH,stepAt,zoneAt,onBridge,bridgeAt,bridgeDeck,deckAt,toLocal,toWorld,polar,angAt,blockG,gridEach,inWater,riverD,canyonR,canyonFloor,fordW,cliffR,cliffD,laneAt,CLIFF,BRIDGES,FORD,CASCADE,RAD,PATCHES,STEPS,STAIR_STARTS,ZONES,ROCKS,LOGS,HOLES,isCliffFeature,SUMMIT_X,SUMMIT_Z,SUMMIT_H,START_SLOTS,
  step(n,dt,quiet){for(let i=0;i<n;i++)update(dt);if(!quiet){updateHUD();renderer.render(scene,camera);}},start:startGame,EV,triggerEvent(kind){const f=Math.sin(P.yaw),g=Math.cos(P.yaw);evEnd();return evStart(kind,f,g,-g,f);}};
})();
