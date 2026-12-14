// Coordinate convention: right handed, X right, Y up, Z backward; face looks -Z.
// Quaternion [x,y,z,w], rotation order Y(yaw) X(pitch) Z(roll), radians internally.
export const poseTopic = 'ipc/cave/v1/pose';
export const poseSchema = 'ipc.cave.pose.v1';
export const sessionLimitMs = 300000;
export const staleAfterMs = 1000;
export const displayAngleSigns = Object.freeze({yaw:1,pitch:-1,roll:-1});

export function multiplyQuaternion(a, b) {
  const [x,y,z,w]=a, [X,Y,Z,W]=b;
  return [w*X+x*W+y*Z-z*Y,w*Y-x*Z+y*W+z*X,w*Z+x*Y-y*X+z*W,w*W-x*X-y*Y-z*Z];
}
export function inverseQuaternion(q) { return [-q[0],-q[1],-q[2],q[3]]; }
export function quaternionFromAngles({yaw=0,pitch=0,roll=0}) {
  const a=[0,Math.sin(yaw/2),0,Math.cos(yaw/2)];
  const b=[Math.sin(pitch/2),0,0,Math.cos(pitch/2)];
  return multiplyQuaternion(multiplyQuaternion(a,b),[0,0,Math.sin(roll/2),Math.cos(roll/2)]);
}
export function anglesFromQuaternion([x,y,z,w]) {
  const m11=1-2*(y*y+z*z),m13=2*(x*z+y*w),m21=2*(x*y+z*w);
  const m22=1-2*(x*x+z*z),m23=2*(y*z-x*w),m31=2*(x*z-y*w),m33=1-2*(x*x+y*y);
  const pitch=Math.asin(-Math.min(1,Math.max(-1,m23)));
  return Math.abs(m23)<.999999
    ? {yaw:Math.atan2(m13,m33),pitch,roll:Math.atan2(m21,m22)}
    : {yaw:Math.atan2(-m31,m11),pitch,roll:0};
}

// Conjugation by a 180deg Y rotation: yaw stays, pitch/roll reverse together.
// This works for mixed rotations without negating Euler angles near their wrap points.
export function correctSensorOrientation([x,y,z,w]) { return [-x,y,-z,w]; }

export function softenRotation(q) {
  const positive=q[3]<0?q.map(v=>-v):q;
  const sine=Math.hypot(...positive.slice(0,3));
  if(sine<1e-12)return [0,0,0,1];
  const angle=2*Math.atan2(sine,Math.max(0,positive[3]));
  const knee=3*Math.PI/180;
  // Half response close to neutral, smoothly approaches 1:1 for larger rotations.
  const gain=1-.5*Math.exp(-((angle/knee)**2)),half=angle*gain/2;
  const scale=Math.sin(half)/sine;
  return [positive[0]*scale,positive[1]*scale,positive[2]*scale,Math.cos(half)];
}

export function slerpQuaternion(a,b,t) {
  let dot=a.reduce((sum,v,i)=>sum+v*b[i],0);
  if(dot<0){b=b.map(v=>-v);dot=-dot;}
  dot=Math.min(1,Math.max(-1,dot));
  const angle=Math.acos(dot),sine=Math.sin(angle);
  const left=sine<1e-6?1-t:Math.sin((1-t)*angle)/sine;
  const right=sine<1e-6?t:Math.sin(t*angle)/sine;
  const q=a.map((v,i)=>left*v+right*b[i]),length=Math.hypot(...q);
  return q.map(v=>v/length);
}

export class DisplayPose {
  constructor(){this.enabled=true;this.reset();}
  reset(){this.current=[0,0,0,1];this.target=[0,0,0,1];this.updatedAt=null;}
  setTarget(relative,now){
    if(this.updatedAt!=null)this.step(now);
    const corrected=correctSensorOrientation(relative);
    this.target=this.enabled?softenRotation(corrected):corrected;
    if(this.updatedAt==null||!this.enabled)this.current=[...this.target];
    this.updatedAt=now;
    return this.current;
  }
  step(now){
    if(this.updatedAt==null)return this.current;
    const dt=Math.max(0,now-this.updatedAt);this.updatedAt=now;
    this.current=this.enabled?slerpQuaternion(this.current,this.target,1-Math.exp(-dt/60)):[...this.target];
    if(!this.moving())this.current=[...this.target];
    return this.current;
  }
  moving(){return Math.min(Math.hypot(...this.current.map((v,i)=>v-this.target[i])),Math.hypot(...this.current.map((v,i)=>v+this.target[i])))>1e-7;}
}

export function parsePose(payload) {
  let p;
  try { p=typeof payload==='string'?JSON.parse(payload):payload; } catch { return null; }
  const finiteArray=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
  if (!p||p.schema!==poseSchema||!['calibrating','tracking','stopped','error'].includes(p.state)
      ||typeof p.session!=='string'||p.session.length<1||p.session.length>96
      ||typeof p.deviceId!=='string'||p.deviceId.length<1||p.deviceId.length>64
      ||!Number.isSafeInteger(p.sequence)||p.sequence<0
      ||!Number.isFinite(p.elapsedMs)||p.elapsedMs<0||p.elapsedMs>sessionLimitMs+1000
      ||!Number.isFinite(p.sampleMs)||p.sampleMs<0) return null;
  if(p.state==='tracking'&&p.elapsedMs>=sessionLimitMs)return null;
  let q=p.orientation?.quaternion;
  if (p.state==='tracking'&&!finiteArray(q,4)) return null;
  if (q!=null) {
    if (!finiteArray(q,4)) return null;
    const norm=Math.hypot(...q);
    if(norm<.8||norm>1.2)return null;
    q=q.map(v=>v/norm);
  }
  let position=null;
  // An IMU-only packet may never claim measured XYZ translation.
  if(p.position!=null) {
    if(!finiteArray(p.position.xyzM,3)||!['camera','fused'].includes(p.position.source)
        ||p.position.xyzM.some(v=>Math.abs(v)>5))return null;
    position={xyzM:[...p.position.xyzM],source:p.position.source};
  }
  for(const key of ['accelMps2','gyroRadS'])if(p[key]!=null&&!finiteArray(p[key],3))return null;
  return {...p,orientation:q?{quaternion:q}:null,position};
}

export class PoseReceiver {
  constructor(){this.reset();}
  reset(){this.session=null;this.device=null;this.sequence=-1;this.lastElapsed=-1;this.lastSample=-1;this.receivedAt=null;this.closed=new Set();this.last=null;}
  accept(raw,now){
    const p=parsePose(raw);if(!p)return null;
    const key=p.deviceId+'|'+p.session;
    if(this.closed.has(key))return null;
    if(this.session&&key!==this.device+'|'+this.session)return null; // Explicit reconnect selects a new session/device.
    if(p.sequence<=this.sequence||p.elapsedMs<this.lastElapsed||p.sampleMs<this.lastSample)return null;
    this.session=p.session;this.device=p.deviceId;this.sequence=p.sequence;this.lastElapsed=p.elapsedMs;this.lastSample=p.sampleMs;
    this.receivedAt=now;this.last=p;
    if(p.state==='stopped'||p.state==='error')this.closed.add(key);
    return p;
  }
  isStale(now){return this.receivedAt==null||now-this.receivedAt>staleAfterMs;}
}
