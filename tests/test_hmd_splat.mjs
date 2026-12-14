import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {viewFrame,framePoint,transformDirection,eyeReference} from '../web/view-frame.mjs';
import {quaternionFromAngles} from '../web/pose.mjs';
import {makeLayout,sampleLayout,shapes} from '../web/model.mjs';
import {canWalkScan,fieldDistance,sampleScan,ScanTargetFilter} from '../web/digital-twin.mjs';
const state={camera:'eye',avatar:[0,0],headAngles:{yaw:0,pitch:0,roll:0},headPosition:[0,0,0],correction:true,
 viewCameras:{world:{look:{yaw:Math.PI,elevation:0},orbit:{yaw:0}}}};
const near=(a,b,t=1e-6)=>assert(a.every((v,i)=>Math.abs(v-b[i])<t),`${a} != ${b}`);
const neutral=viewFrame(state);
for(const angles of [{yaw:.7,pitch:0,roll:0},{yaw:0,pitch:.5,roll:0},{yaw:0,pitch:0,roll:.7},{yaw:1.4,pitch:1.56,roll:-.8}]){
 state.headAngles=angles;const frame=viewFrame(state);
 near(frame.sceneViewer,neutral.sceneViewer);near(framePoint(frame,eyeReference),frame.sceneViewer);
 const q=quaternionFromAngles(angles),[x,y,z,w]=q;
 const expected=[1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w),2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w),2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y)];
 near(frame.rotation,expected);
 for(let c=0;c<3;c++)near([Math.hypot(...frame.rotation.slice(3*c,3*c+3))],[1]);
}
// All axes must change actual sampled geometry, not just numbers or a face.
const snapshot=shapes.slice(),layout=makeLayout(2,['A']);
try{
 shapes.splice(0,shapes.length,{kind:0,center:[-.4,-.65],half:[.45,.18],height:1.1,baseY:.2,color:[1,0,0]});
 state.headAngles={yaw:0,pitch:0,roll:0};const baseline=sampleLayout(layout,state.avatar,viewFrame(state)).map(t=>t.targetMm);
 for(const axis of ['yaw','pitch','roll']){
  state.headAngles={yaw:0,pitch:0,roll:0,[axis]:.6};
  assert.notDeepEqual(sampleLayout(layout,state.avatar,viewFrame(state)).map(t=>t.targetMm),baseline,axis+' must reach depth sampling');
 }
}finally{shapes.splice(0,shapes.length,...snapshot);}
const base=new URL('../assets/sasaek/',import.meta.url),meta=JSON.parse(fs.readFileSync(new URL('sasaek-pilot.json',base),'utf8'));
for(const name of [meta.renderFile,meta.collisionFile]){
 const bytes=fs.readFileSync(new URL(name,base));assert.equal(bytes.length,meta[name].bytes);
 assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),meta[name].sha256);
}
const collision=fs.readFileSync(new URL(meta.collisionFile,base)),copy=collision.buffer.slice(collision.byteOffset,collision.byteOffset+collision.byteLength);
const scan={meta,sdf:new Float32Array(copy)};assert(canWalkScan(...meta.spawn,scan));
assert(!canWalkScan(5.5,0,scan)&&!canWalkScan(0,9.2,scan));
near(meta.walkBounds[0],[-7.5,-9]);near(meta.walkBounds[1],[5.25,9]);
assert.equal(meta.points,600000);
let maximumRawChange=0,last,blocked=0,hits=0,finite=0;
// Restricted paving region, several near-arcade paths and mixed head angles.
for(const z of [-4,-2,0,2,4])for(let x=-1;x<3.6;x+=.04){
 if(!canWalkScan(x,z,scan)){blocked++;continue;}
 state.avatar=[x,z];state.viewCameras.world.look.yaw=Math.PI/2;
 state.headAngles={yaw:Math.sin(x)*.15,pitch:Math.sin(z)*.12,roll:Math.sin(x+z)*.2};
 const values=sampleScan(layout,viewFrame(state),scan).map(t=>t.targetMm);
 assert(values.every(v=>Number.isFinite(v)&&v>=0&&v<=30));finite++;
 if(values.some(v=>v>0))hits++;
 if(last)maximumRawChange=Math.max(maximumRawChange,...values.map((v,i)=>Math.abs(v-last[i])));last=values;
}
assert(hits>0&&blocked>0,'Real dense structures must produce output and stop movement');
// Continuity at a grid edge and a bounded command rate despite a 0 -> 30 jump.
for(let x=-.1;x<.1;x+=.001){
 const a=fieldDistance([x,1,0],scan),b=fieldDistance([x+.001,1,0],scan);
 assert(Math.abs(a-b)<.005);
}
const filter=new ScanTargetFilter();let previous=filter.step([{id:'one',targetMm:0}],0)[0].targetMm,maximumStep=0;
for(let time=50;time<=5000;time+=50){
 const value=filter.step([{id:'one',targetMm:time<2500?30:0}],time)[0].targetMm;
 maximumStep=Math.max(maximumStep,Math.abs(value-previous));assert(Math.abs(value-previous)<=1.01);previous=value;
}
console.log(JSON.stringify({HMD_axes_and_quaternion_composition:true,rotation_about_eyes:true,all_axes_change_depth:true,source_hashes:true,paths:finite,blocked,hits,maximumRawChange,maximumFilteredStepAt50ms:maximumStep}));
