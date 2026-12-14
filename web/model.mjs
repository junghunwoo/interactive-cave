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
const originalShapes = [
  { kind: 0, center: [-0.72, -0.73], half: [0.49, 0.49], height: 1.42, color: [0.74, 0.51, 0.34] },
  { kind: 1, center: [1.18, -0.52], half: [0.67, 0.67], height: 1.85, color: [0.42, 0.73, 0.63] },
  { kind: 2, center: [-0.76, 1.78], half: [0.52, 0.75], height: 1.58, color: [0.57, 0.59, 0.83] },
];
const cubeShapes = [-0.48, 0.48].flatMap((x,column) => [0.44, 1.64].map((baseY,row) => ({
  kind: 0, center: [x, -1.02 - 0.12 * ((column + row) % 2)], half: [0.28, 0.28],
  height: 0.56, baseY, color: row ? [0.52,0.70,0.86] : [0.82,0.61,0.38],
})));
export const shapes = originalShapes.slice();
export function selectScene(name) {
  if (!['original','cubes'].includes(name)) throw new Error('알 수 없는 장면');
  // Keep the exported array stable for both ESM and the standalone bundle.
  shapes.splice(0, shapes.length, ...(name === 'cubes' ? cubeShapes : originalShapes));
  return shapes;
}
export const presets = {
  box: [0.24, 0.24],
  cylinder: [1.26, 0.87],
  ramp: [0.49, 1.89],
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function getEyePositions(avatar, pose, correction) {
  const viewer = referenceEye.map((coordinate, index) => coordinate + pose[index]);
  const projection = correction ? viewer : referenceEye;
  const inScene = ([x, y, z]) => [x + avatar[0], y, z + avatar[1]];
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
  return entry <= exit ? entry : Infinity;
}

export function canStand(x, z) {
  if (Math.abs(x) > 3.7 || Math.abs(z) > 3.7) return false;
  const clearance = 0.20;
  return shapes.every(shape => {
    const dx = Math.abs(x - shape.center[0]);
    const dz = Math.abs(z - shape.center[1]);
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
      };
    })
  );
}

export function sampleTarget(tile, avatar) {
  const origin = [avatar[0], tile.y, avatar[1]];
  origin[tile.wallIndex === 0 ? 0 : 2] += tile.tangent;
  const direction = tile.wallIndex === 0 ? [0, 0, -1] : [-1, 0, 0];
  const depth = Math.min(...shapes.map(shape => hitShape(origin, direction, shape)));
  // Keep the ideal rectangular panels apart near the corner in the preview.
  const cornerClearance = Math.max(0, (tile.tangent + wall - tile.panelWidth / 2 - 0.015) / worldPerMm);
  const travelLimit = Math.floor(10 * Math.min(maxStroke, cornerClearance));
  return clamp(Math.round(10 * (wall - depth) / worldPerMm), 0, travelLimit) / 10;
}

export function sampleLayout(layout, avatar) {
  return layout.map(tile => ({ ...tile, targetMm: sampleTarget(tile, avatar) }));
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
