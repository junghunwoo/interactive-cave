import fs from 'node:fs';
import assert from 'node:assert/strict';
import {canWalkScan,fieldDistance,sampleScan} from '../web/digital-twin.mjs';
import {viewFrame} from '../web/view-frame.mjs';
import {makeLayout} from '../web/model.mjs';
const folder=new URL('../assets/sasaek/',import.meta.url);
const meta=JSON.parse(fs.readFileSync(new URL('sasaek-pilot.json',folder),'utf8'));
const bytes=fs.readFileSync(new URL(meta.collisionFile,folder));
const scan={meta,sdf:new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength))};
// Reachability from the unchanged spawn, using four-way movement and the same
// capsule collision function as the page. No teleporting through roadside walls.
const step=.16,low=meta.walkBounds[0].map(v=>Math.ceil(v/step)*step),high=meta.walkBounds[1];
const nx=Math.floor((high[0]-low[0])/step)+1,nz=Math.floor((high[1]-low[1])/step)+1;
const point=id=>[low[0]+(id%nx)*step,low[1]+Math.floor(id/nx)*step];
const start=Math.round(-low[0]/step)+nx*Math.round(-low[1]/step);
const parents=new Int32Array(nx*nz).fill(-2),queue=[start];parents[start]=-1;
const reach=[];
for(let k=0;k<queue.length;k++){
 const id=queue[k],[x,z]=point(id);reach.push({id,x,z,d:Math.min(...[.35,.75,1.15,1.55].map(y=>fieldDistance([x,y,z],scan)))});
 for(const next of [id-1,id+1,id-nx,id+nx]){
  if(next<0||next>=parents.length||Math.abs(next%nx-id%nx)>1||parents[next]!==-2)continue;
  const [px,pz]=point(next);if(!canWalkScan(px,pz,scan))continue;
  parents[next]=id;queue.push(next);
 }
}
const left=reach.filter(p=>p.x< -6&&p.d<.7).sort((a,b)=>a.d-b.d)[0];
const right=reach.filter(p=>p.x>3.5&&p.d<.7).sort((a,b)=>a.d-b.d)[0];
const bounds=[Math.min(...reach.map(p=>p.x)),Math.max(...reach.map(p=>p.x)),Math.min(...reach.map(p=>p.z)),Math.max(...reach.map(p=>p.z))];
console.log(JSON.stringify({reachable:reach.length,bounds,left,right}));
assert(left&&right,'Must reach structures on both sides of the widened road');
const paths={};
for(const [name,end] of Object.entries({left,right})){
 const path=[];for(let id=end.id;id!==-1;id=parents[id])path.push(point(id));path.reverse();
 // The initial snapped grid point must be reachable from the actual spawn too.
 assert(Math.hypot(...path[0])<step);
 const state={camera:'eye',avatar:[0,0],headPosition:[0,0,0],headAngles:{yaw:0,pitch:0,roll:0},correction:true,viewCameras:{world:{look:{yaw:Math.PI,elevation:0},orbit:{yaw:0}}}};
 let contacts=0;
 for(let i=0;i<path.length;i++){
  const p=path[i];assert(canWalkScan(...p,scan));state.avatar=p;
  if(i+1<path.length){const q=path[i+1];state.viewCameras.world.look.yaw=Math.atan2(q[0]-p[0],q[1]-p[1]);}
  const tiles=sampleScan(makeLayout(2,['A']),viewFrame(state),scan);
  assert(tiles.every(t=>Number.isFinite(t.targetMm)&&t.targetMm>=0&&t.targetMm<=30));
  if(tiles.some(t=>t.targetMm>0))contacts++;
 }
 let facing=0,best=-1;
 for(let n=0;n<32;n++){
  state.viewCameras.world.look.yaw=n*2*Math.PI/32;
  const total=sampleScan(makeLayout(2,['A']),viewFrame(state),scan).reduce((sum,t)=>sum+t.targetMm,0);
  if(total>best){best=total;facing=state.viewCameras.world.look.yaw;}
 }
 assert(best>0,'Nearby roadside structure must also reach the panel sampler');
 paths[name]={path,closestBodyDistance:end.d,contactSamples:contacts,facing,totalTargetMm:best};
}
const report={walkBounds:meta.walkBounds,spanFactor:1.5,GaussianPoints:meta.points,dataBytes:meta[meta.renderFile].bytes+meta[meta.collisionFile].bytes,reachableSamples:reach.length,reachableBounds:bounds,paths};
fs.mkdirSync(new URL('../.test-results/',import.meta.url),{recursive:true});
fs.writeFileSync(new URL('../.test-results/sasaek-expansion.json',import.meta.url),JSON.stringify(report,null,2));
console.log('Expanded road reaches both roadside structures; every route sample has finite bounded panel targets.');
