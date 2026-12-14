// Shared HMD frame: right-handed RUB, YXZ head rotation, rotation about the eyes.
// Mouse yaw establishes the body heading. Head rotation never invents translation.
export const eyeReference = [0,1.56,.32];
export function transformDirection(m,p) {
  return [0,1,2].map(i=>m[i]*p[0]+m[i+3]*p[1]+m[i+6]*p[2]);
}
function product(a,b) {
  return [0,1,2].flatMap(i=>transformDirection(a,b.slice(3*i,3*i+3)));
}
function rx(a){const c=Math.cos(a),s=Math.sin(a);return [1,0,0,0,c,s,0,-s,c];}
function ry(a){const c=Math.cos(a),s=Math.sin(a);return [c,0,-s,0,1,0,s,0,c];}
function rz(a){const c=Math.cos(a),s=Math.sin(a);return [c,s,0,-s,c,0,0,0,1];}
export function viewFrame(state) {
  const camera=state.viewCameras.world,head=state.headAngles;
  const baseYaw=state.camera==='eye'?camera.look.yaw:camera.orbit.yaw+Math.PI;
  const body=ry(baseYaw-Math.PI);
  const base=product(body,rx(state.camera==='eye'?camera.look.elevation:0));
  const rotation=product(product(product(base,ry(head.yaw)),rx(head.pitch)),rz(head.roll));
  const offset=transformDirection(body,[0,0,eyeReference[2]]);
  const center=[state.avatar[0]+offset[0],eyeReference[1],state.avatar[1]+offset[2]];
  const displacement=transformDirection(body,state.headPosition);
  const sceneViewer=center.map((v,i)=>v+displacement[i]);
  const viewer=eyeReference.map((v,i)=>v+state.headPosition[i]);
  return {rotation,center,viewer,sceneViewer,
    projection:state.correction?viewer:eyeReference,
    sceneProjection:state.correction?sceneViewer:center};
}
export function framePoint(frame,point) {
  const offset=transformDirection(frame.rotation,point.map((v,i)=>v-eyeReference[i]));
  return frame.center.map((v,i)=>v+offset[i]);
}
