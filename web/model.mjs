import { framePoint, transformDirection } from './view-frame.mjs';
export const pitch = { column: 55, row: 70, panel: 40 };
export const width = 1.92;
export const height = 2.40;
export const floor = 0.12;
export const wall = width / 2;
export const worldPerMm = width / (2 * pitch.column);
export const maxStroke = 30;
const referenceEye = [0, 1.56, 0.32];
export const coarseResolution = 2;
export const fineResolution = 30;
const baseShapes = [
  { kind: 0, center: [-0.72, -0.73], half: [0.49, 0.49], height: 1.42, color: [0.74, 0.51, 0.34] },
  { kind: 1, center: [1.18, -0.52], half: [0.67, 0.67], height: 1.85, color: [0.42, 0.73, 0.63] },
  { kind: 2, center: [-0.76, 1.78], half: [0.52, 0.75], height: 1.58, color: [0.57, 0.59, 0.83] },
];
const cubeShapes = [-0.48, 0.48].flatMap((x,column) => [0.44, 1.64].map((baseY,row) => ({
  kind: 0, center: [x + 3.15, -2.25 - 0.12 * ((column + row) % 2)], half: [0.28, 0.28],
  height: 0.56, baseY, color: row ? [0.52,0.70,0.86] : [0.82,0.61,0.38],
})));
const originalShapes = [...baseShapes,...cubeShapes,
  { kind:0, center:[-2.75,-1.35],half:[.055,.65],height:1.9,color:[.68,.78,.81] },
  { kind:0, center:[-3.25,-3.05],half:[.64,.38],height:.07,baseY:1.05,color:[.84,.65,.43] },
  { kind:3, center:[-3.0,1.45],half:[.65,.65],height:1.55,color:[.79,.48,.42] },
  { kind:4, center:[3.2,2.0],half:[.62,.62],height:1.8,color:[.47,.67,.81] },
];
export const shapes = originalShapes.slice();
export function selectScene(name) {
  if (name !== 'original') throw new Error('디지털 트윈은 SPZ 연동 후 사용할 수 있습니다.');
  // Keep the exported array stable for both ESM and the standalone bundle.
  shapes.splice(0, shapes.length, ...originalShapes);
  return shapes;
}
export const presets = {
  box: [0.24, 0.24],
  cylinder: [1.26, 0.87],
  ramp: [0.49, 1.89],
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function movementOffset(strafe, longitudinal, heading) {
  return [-strafe*Math.cos(heading)-longitudinal*Math.sin(heading),strafe*Math.sin(heading)-longitudinal*Math.cos(heading)];
}

export function playerHeading(state) {
  const camera=state.viewCameras.world;
  return state.camera==='eye'?camera.look.yaw+state.headAngles.yaw:camera.orbit.yaw+Math.PI;
}

export function caveHeading(state) {
  return playerHeading(state)+(state.camera==='overview'?state.headAngles.yaw:0);
}

export function rotateToScene([x,y,z], heading=Math.PI) {
  const angle=heading-Math.PI,c=Math.cos(angle),s=Math.sin(angle);
  return [c*x+s*z,y,-s*x+c*z];
}

export function getEyePositions(avatar, pose, correction, heading=Math.PI) {
  const viewer = referenceEye.map((coordinate, index) => coordinate + pose[index]);
  const projection = correction ? viewer : referenceEye;
  const inScene = point => {
    const [x,y,z]=rotateToScene(point,heading);
    return [x+avatar[0],y,z+avatar[1]];
  };
  return {
    viewer,
    sceneViewer: inScene(viewer),
    projection,
    sceneProjection: inScene(projection),
  };
}

function boxInterval(origin, direction, low, high) {
  let entry = 0;
  let exit = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(direction[axis]) < 1e-8) {
      if (origin[axis] < low[axis] || origin[axis] > high[axis]) return null;
      continue;
    }
    const a = (low[axis] - origin[axis]) / direction[axis];
    const b = (high[axis] - origin[axis]) / direction[axis];
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  return entry <= exit ? [entry, exit] : null;
}

function hitShape(origin, direction, shape) {
  const [x, z] = shape.center;
  const [halfX, halfZ] = shape.half;
  const baseY = shape.baseY ?? 0;
  const interval = boxInterval(origin, direction, [x - halfX, baseY, z - halfZ], [x + halfX, baseY + shape.height, z + halfZ]);
  if (!interval) return Infinity;
  let [entry, exit] = interval;
  if (shape.kind === 1) {
    const dx = origin[0] - x;
    const dz = origin[2] - z;
    const a = direction[0] ** 2 + direction[2] ** 2;
    const b = dx * direction[0] + dz * direction[2];
    const c = dx ** 2 + dz ** 2 - halfX ** 2;
    if (a < 1e-8) return c <= 0 ? entry : Infinity;
    const d = b ** 2 - a * c;
    if (d < 0) return Infinity;
    entry = Math.max(entry, (-b - Math.sqrt(d)) / a);
    exit = Math.min(exit, (-b + Math.sqrt(d)) / a);
  }
  if (shape.kind === 2) {
    const slope = shape.height / (2 * halfZ);
    const offset = origin[1] - baseY - slope * (origin[2] - z + halfZ);
    const rate = direction[1] - slope * direction[2];
    if (rate > 1e-8) exit = Math.min(exit, -offset / rate);
    else if (rate < -1e-8) entry = Math.max(entry, -offset / rate);
    else if (offset > 0) return Infinity;
  }
  if (shape.kind >= 3) {
    const sides=shape.kind===3?3:6;
    for(let i=0;i<sides;i++) {
      const angle=(i+.5)*2*Math.PI/sides,c=Math.cos(angle),s=Math.sin(angle);
      const offset=(origin[0]-x)/halfX*c+(origin[2]-z)/halfZ*s-Math.cos(Math.PI/sides);
      const rate=direction[0]/halfX*c+direction[2]/halfZ*s;
      if(rate>1e-8)exit=Math.min(exit,-offset/rate);
      else if(rate< -1e-8)entry=Math.max(entry,-offset/rate);
      else if(offset>0)return Infinity;
    }
  }
  return entry <= exit ? entry : Infinity;
}

export function canStand(x, z) {
  if(!Number.isFinite(x)||!Number.isFinite(z))return false;
  const clearance = 0.20;
  return shapes.every(shape => {
    if((shape.baseY??0)>1.6)return true;
    const dx = Math.abs(x - shape.center[0]);
    const dz = Math.abs(z - shape.center[1]);
    if(shape.kind>=3){
      const sides=shape.kind===3?3:6;
      return Array.from({length:sides},(_,i)=>{
        const angle=(i+.5)*2*Math.PI/sides;
        return (x-shape.center[0])*Math.cos(angle)+(z-shape.center[1])*Math.sin(angle)>=shape.half[0]*Math.cos(Math.PI/sides)+clearance;
      }).some(Boolean);
    }
    return shape.kind === 1
      ? Math.hypot(dx, dz) >= shape.half[0] + clearance
      : dx >= shape.half[0] + clearance || dz >= shape.half[1] + clearance;
  });
}

export function makeLayout(count, sides = ['A', 'B']) {
  const panelWidth = width / count * pitch.panel / pitch.column;
  const panelHeight = height / count * pitch.panel / pitch.row;
  return sides.flatMap(side =>
    Array.from({ length: count * count }, (_, index) => {
      const row = Math.floor(index / count) + 1;
      const column = index % count + 1;
      return {
        id: `${side}-R${row}-C${column}`,
        wall: side,
        wallIndex: side === 'A' ? 0 : 1,
        row,
        column,
        tangent: -wall + (column - 0.5) * width / count,
        y: floor + (row - 0.5) * height / count,
        panelWidth,
        panelHeight,
        cornerLimited: sides.length>1,
      };
    })
  );
}

export function sampleTarget(tile, avatar, heading=Math.PI) {
  const local=tile.wallIndex===0?[tile.tangent,tile.y,0]:[0,tile.y,tile.tangent];
  const frame=typeof heading==='object'?heading:null;
  const [x,y,z]=frame?framePoint(frame,local):rotateToScene(local,heading);
  const origin = frame?[x,y,z]:[x+avatar[0],y,z+avatar[1]];
  const ray=tile.wallIndex===0?[0,0,-1]:[-1,0,0];
  const direction = frame?transformDirection(frame.rotation,ray):rotateToScene(ray,heading);
  const depth = Math.min(...shapes.map(shape => hitShape(origin, direction, shape)));
  // Keep the ideal rectangular panels apart near the corner in the preview.
  const cornerClearance = Math.max(0, (tile.tangent + wall - tile.panelWidth / 2 - 0.015) / worldPerMm);
  const travelLimit = tile.cornerLimited?Math.floor(10 * Math.min(maxStroke, cornerClearance)):10*maxStroke;
  return clamp(Math.round(10 * (wall - depth) / worldPerMm), 0, travelLimit) / 10;
}

export function sampleLayout(layout, avatar, heading=Math.PI) {
  return layout.map(tile => ({ ...tile, targetMm: sampleTarget(tile, avatar,heading) }));
}

export const commandTopic = 'ipc/cave/v1/command';
export const statusTopic = 'ipc/cave/v1/status';

export function makeCommand(tiles, session, sequence, now = Date.now()) {
  return {
    schema: 'ipc.cave.target.v1',
    mode: 'simulation',
    session,
    sequence,
    sentAtMs: now,
    expiresAtMs: now + 4000,
    channels: tiles.map(({ id, wall, row, column, targetMm }) => ({ id, wall, row, column, targetMm })),
  };
}
