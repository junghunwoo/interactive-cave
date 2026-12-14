import { framePoint, transformDirection } from './view-frame.mjs';
import { wall, worldPerMm, maxStroke, clamp } from './model.mjs';

let loaded,loading;
export function digitalTwin(){return loaded;}
async function binary(url,expected){
  if(!expected||!Number.isInteger(expected.bytes)||expected.bytes<1||expected.bytes>32000000||!/^[a-f0-9]{64}$/.test(expected.sha256))throw Error('스캔 파일 정보 오류');
  // Bind the asset cache entry to this manifest's exact bytes across deployments.
  url.searchParams.set('v',expected.sha256);
  const response=await fetch(url,{signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw Error('스캔 파일을 읽지 못했습니다 ('+response.status+')');
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength!==expected.bytes)throw Error('스캔 파일 크기가 일치하지 않습니다');
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
  if(hash!==expected.sha256)throw Error('스캔 파일 검증 실패');
  return bytes;
}
export async function loadDigitalTwin(base){
  if(loaded)return loaded;if(loading)return loading;
  loading=(async()=>{
    const response=await fetch(new URL('sasaek-pilot.json',base),{cache:'no-cache',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('디지털 트윈 정보를 읽지 못했습니다');
    const meta=await response.json();
    if(meta.schema!=='ipc.cave.splat-pilot.v1'||!Number.isInteger(meta.points)||meta.points<1||meta.points>750000)throw Error('지원하지 않는 스캔 데이터');
    if(!Array.isArray(meta.grid?.dims)||meta.grid.dims.length!==3||meta.grid.dims.some(v=>!Number.isInteger(v)||v<2||v>256)
      ||meta.grid.dims.reduce((a,b)=>a*b,1)>4000000||!(meta.grid.cell>=.01&&meta.grid.cell<=1)
      ||!Array.isArray(meta.grid.low)||meta.grid.low.length!==3||!meta.grid.low.every(Number.isFinite))throw Error('스캔 격자 정보 오류');
    const [render,collision]=await Promise.all([binary(new URL(meta.renderFile,base),meta[meta.renderFile]),binary(new URL(meta.collisionFile,base),meta[meta.collisionFile])]);
    const header=new DataView(render);
    if(header.getUint32(0,true)!==0x31534743||header.getUint32(4,true)!==meta.points||header.getUint32(8,true)!==40||render.byteLength!==16+40*meta.points)throw Error('가우시안 형식 오류');
    const sdf=new Float32Array(collision);
    if(sdf.length!==meta.grid.dims.reduce((a,b)=>a*b,1)||!sdf.every(Number.isFinite))throw Error('깊이 필드 오류');
    const floats=new Float32Array(render,16);
    for(let i=0;i<meta.points;i++)for(let j=0;j<9;j++)if(!Number.isFinite(floats[i*10+j]))throw Error('가우시안 좌표 오류');
    loaded={meta,render:new Uint8Array(render,16),floats,sdf};
    return loaded;
  })();
  try{return await loading;}finally{loading=null;}
}

export function fieldDistance(point,scan=loaded){
  if(!scan)return Infinity;
  const {low,dims,cell}=scan.meta.grid;
  const c=point.map((v,i)=>(v-low[i])/cell-.5),index=c.map(Math.floor),t=c.map((v,i)=>v-index[i]);
  if(index.some((v,i)=>v<0||v>=dims[i]-1))return Infinity;
  const [nx,ny]=dims;let result=0;
  for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
    const id=index[0]+x+nx*(index[1]+y+ny*(index[2]+z));
    result+=scan.sdf[id]*(x?t[0]:1-t[0])*(y?t[1]:1-t[1])*(z?t[2]:1-t[2]);
  }
  return result;
}
export function canWalkScan(x,z,scan=loaded){
  if(!scan||!Number.isFinite(x)||!Number.isFinite(z))return false;
  const [low,high]=scan.meta.walkBounds;
  if(x<low[0]||x>high[0]||z<low[1]||z>high[1])return false;
  return [.35,.75,1.15,1.55].every(y=>fieldDistance([x,y,z],scan)>.25);
}
export function scanRay(origin,direction,limit=wall,scan=loaded){
  let depth=0;
  // Bounded sphere tracing: finite steps even inside/behind a noisy surface.
  for(let step=0;step<48&&depth<=limit;step++){
    const point=origin.map((v,i)=>v+direction[i]*depth);
    const distance=Math.min(fieldDistance(point,scan),point[1]);
    if(distance<.025)return depth;
    if(!Number.isFinite(distance))return Infinity;
    depth+=clamp(distance*.65,.025,.20);
  }
  return Infinity;
}
export function sampleScan(layout,frame,scan=loaded){
  return layout.map(tile=>{
    const local=tile.wallIndex===0?[tile.tangent,tile.y,0]:[0,tile.y,tile.tangent];
    const direction=transformDirection(frame.rotation,tile.wallIndex===0?[0,0,-1]:[-1,0,0]);
    // Panel footprint consensus prevents one thin floater from commanding a jump.
    const depths=[[0,0],[-.065,0],[.065,0],[0,-.065],[0,.065]].map(([dx,dy])=>{
      const p=[...local];p[tile.wallIndex===0?0:2]+=dx;p[1]+=dy;
      return scanRay(framePoint(frame,p),direction,wall,scan);
    }).sort((a,b)=>a-b);
    const corner=Math.max(0,(tile.tangent+wall-tile.panelWidth/2-.015)/worldPerMm);
    const max=tile.cornerLimited?Math.min(maxStroke,corner):maxStroke;
    return {...tile,targetMm:Math.round(clamp((wall-depths[2])/worldPerMm,0,max)*10)/10};
  });
}
export class ScanTargetFilter {
  constructor(){this.reset();}
  reset(){this.values=new Map();this.last=null;this.moving=false;}
  step(tiles,now){
    const dt=this.last==null?0:clamp((now-this.last)/1000,0,.1);this.last=now;this.moving=false;
    return tiles.map(tile=>{
      const previous=this.values.get(tile.id)??0,desired=clamp(Number.isFinite(tile.targetMm)?tile.targetMm:0,0,maxStroke);
      const delta=desired-previous;
      const value=Math.abs(delta)<.35?previous:previous+clamp(delta,-20*dt,20*dt);
      if(Math.abs(desired-value)>=.35)this.moving=true;
      this.values.set(tile.id,value);return {...tile,targetMm:Math.round(value*10)/10};
    });
  }
}
