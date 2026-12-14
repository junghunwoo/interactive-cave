import assert from 'node:assert/strict';
import {shapes,selectScene,canStand,sampleTarget,movementOffset,playerHeading,caveHeading,rotateToScene,getEyePositions,makeLayout,sampleLayout} from '../web/model.mjs';
assert.equal(shapes.length,11);assert(shapes.some(s=>s.kind===3)&&shapes.some(s=>s.kind===4));assert(shapes.some(s=>s.height<.1));
assert(canStand(10,10)&&canStand(-10,-10));assert.throws(()=>selectScene('digital-twin'));assert.throws(()=>selectScene('cubes'));
const near=(a,b)=>assert(a.every((v,i)=>Math.abs(v-b[i])<1e-9));
for(const yaw of [0,Math.PI/2,Math.PI,Math.PI*1.7]){
 near(movementOffset(0,-1,yaw),[Math.sin(yaw),Math.cos(yaw)]);
 near(movementOffset(1,0,yaw),[-Math.cos(yaw),Math.sin(yaw)]);
 const forward=movementOffset(0,-1,yaw),right=movementOffset(1,0,yaw);assert(Math.abs(forward[0]*right[0]+forward[1]*right[1])<1e-9);
}
const state={camera:'overview',headAngles:{yaw:.2},viewCameras:{world:{orbit:{yaw:.5},look:{yaw:2}}}};
assert.equal(playerHeading(state),.5+Math.PI);assert.equal(caveHeading(state),.7+Math.PI);
state.camera='eye';assert.equal(playerHeading(state),2.2);assert.equal(caveHeading(state),2.2);
near(rotateToScene([0,0,-1],Math.PI/2),[1,0,0]);
near(getEyePositions([3,4],[.2,.1,-.1],true,Math.PI/2).sceneProjection,[2.78,1.66,4.2]);
const snapshot=shapes.slice(),tile={wallIndex:0,tangent:0,y:1,panelWidth:.1};
try{
 for(const shape of snapshot.filter(s=>s.kind>=3||s.half[0]<.1)){
  shapes.splice(0,shapes.length,shape);
  const value=sampleTarget(tile,[shape.center[0],shape.center[1]+1.11]);assert(value>0&&value<=30);
  assert.equal(sampleTarget({...tile,y:4},[shape.center[0],shape.center[1]+1.11]),0);
  assert(!canStand(...shape.center));
 }
 shapes.splice(0,shapes.length,
  {kind:0,center:[0,-.7],half:[.25,.25],height:2.4},
  {kind:0,center:[.7,0],half:[.25,.25],height:1.1});
 assert(sampleTarget({...tile,y:1.8},[0,0],Math.PI)>0,'North view hits tall north object');
 assert.equal(sampleTarget({...tile,y:1.8},[0,0],Math.PI/2),0,'East view must stop sampling north object');
 assert(sampleTarget({...tile,y:.6},[0,0],Math.PI/2)>0,'East view samples east object');
 shapes.splice(0,shapes.length,{kind:0,center:[0,-.5],half:[1,.3],height:3});
 assert(sampleLayout(makeLayout(2,['A']),[0,0]).every(t=>t.targetMm===30),'All four one-wall panels use full stroke');
 assert(sampleLayout(makeLayout(2),[0,0])[0].targetMm<30,'Corner clearance remains for multiwall comparison');
}finally{shapes.splice(0,shapes.length,...snapshot);}
console.log('Combined scene, thin objects, polygon intersections, visible collisions, unbounded travel and camera-relative movement passed.');
