import { clamp, coarseResolution, floor, height, shapes, wall, width, worldPerMm, playerHeading, caveHeading } from './model.mjs';
import { viewFrame, framePoint, transformDirection } from './view-frame.mjs';
import { digitalTwin } from './digital-twin.mjs';
import { createSplatRenderer } from './splat-renderer.mjs';

const vertexSource = `#version 300 es
in vec3 position;
in vec4 paint;
in vec3 offset;
uniform mat4 viewProjection;
out vec3 point;
out vec4 color;
void main() {
  point = position + offset;
  color = paint;
  gl_Position = viewProjection * vec4(point, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec3 point;
in vec4 color;
uniform vec3 projectionEye;
uniform vec3 sceneProjectionEye;
uniform mat3 sceneRotation;
uniform bool scanActive;
uniform samplerCube scanEnvironment;
uniform vec4 shapeBounds[16];
uniform vec4 shapeColor[16];
uniform vec2 shapeData[16];
uniform int shapeCount;
out vec4 pixel;

vec3 ground(vec3 p, vec3 base) {
  vec2 grid = abs(fract(p.xz * 2.0 - 0.5) - 0.5) / max(fwidth(p.xz * 2.0), vec2(0.001));
  return base - vec3(0.045) * (1.0 - min(min(grid.x, grid.y), 1.0));
}

vec2 slab(vec3 origin, vec3 direction, vec3 low, vec3 high) {
  vec2 result = vec2(0.0, 100.0);
  for (int i = 0; i < 3; i++) {
    if (abs(direction[i]) < 0.00001) {
      if (origin[i] < low[i] || origin[i] > high[i]) return vec2(100.0, -1.0);
    } else {
      float a = (low[i] - origin[i]) / direction[i];
      float b = (high[i] - origin[i]) / direction[i];
      result.x = max(result.x, min(a, b));
      result.y = min(result.y, max(a, b));
    }
  }
  return result;
}

vec3 projectScene(vec3 origin, vec3 direction) {
  if(scanActive) return texture(scanEnvironment,direction).rgb;
  float nearest = 100.0;
  vec3 shade = mix(vec3(0.90, 0.92, 0.98), vec3(0.99, 0.99, 1.0), max(direction.y, 0.0));
  if (direction.y < -0.0001) {
    nearest = min(100.0, -origin.y / direction.y);
    shade = ground(origin + direction * nearest, vec3(0.91, 0.92, 0.96));
  }
  for (int i = 0; i < 16; i++) {
    if (i >= shapeCount) break;
    vec4 bounds = shapeBounds[i];
    float h = shapeColor[i].a;
    int kind = int(shapeData[i].y + 0.5);
    vec3 local = origin - vec3(bounds.x, shapeData[i].x, bounds.y);
    vec2 interval = slab(local, direction, vec3(-bounds.z, 0.0, -bounds.w), vec3(bounds.z, h, bounds.w));
    if (kind == 1) {
      float a = dot(direction.xz, direction.xz);
      float b = dot(local.xz, direction.xz);
      float c = dot(local.xz, local.xz) - bounds.z * bounds.z;
      float d = b * b - a * c;
      if (a > 0.00001) {
        if (d < 0.0) continue;
        interval.x = max(interval.x, (-b - sqrt(d)) / a);
        interval.y = min(interval.y, (-b + sqrt(d)) / a);
      } else if (c > 0.0) continue;
    }
    if (kind == 2) {
      float slope = h / (2.0 * bounds.w);
      float offset = local.y - slope * (local.z + bounds.w);
      float rate = direction.y - slope * direction.z;
      if (rate > 0.00001) interval.y = min(interval.y, -offset / rate);
      else if (rate < -0.00001) interval.x = max(interval.x, -offset / rate);
      else if (offset > 0.0) continue;
    }
    if (kind >= 3) {
      int sides = kind == 3 ? 3 : 6;
      for (int edge = 0; edge < 6; edge++) {
        if (edge >= sides) break;
        float angle = (float(edge) + 0.5) * 6.28318530718 / float(sides);
        vec2 n = vec2(cos(angle), sin(angle));
        float offset = dot(local.xz / bounds.zw, n) - cos(3.14159265359 / float(sides));
        float rate = dot(direction.xz / bounds.zw, n);
        if (rate > 0.00001) interval.y = min(interval.y, -offset / rate);
        else if (rate < -0.00001) interval.x = max(interval.x, -offset / rate);
        else if (offset > 0.0) interval = vec2(100.0, -1.0);
      }
    }
    if (interval.x > interval.y || interval.x >= nearest) continue;
    nearest = interval.x;
    vec3 hit = local + direction * nearest;
    vec3 normal;
    if (abs(hit.y - h) < 0.001) normal = vec3(0.0, 1.0, 0.0);
    else if (abs(hit.y) < 0.001) normal = vec3(0.0, -1.0, 0.0);
    else if (kind == 1) normal = normalize(vec3(hit.x, 0.0, hit.z));
    else if (kind >= 3) {
      int sides = kind == 3 ? 3 : 6;
      float closest = 100.0;
      normal = vec3(0.0, 0.0, 1.0);
      for (int edge = 0; edge < 6; edge++) {
        if (edge >= sides) break;
        float angle = (float(edge) + 0.5) * 6.28318530718 / float(sides);
        vec2 n = vec2(cos(angle), sin(angle));
        float distance = abs(dot(hit.xz / bounds.zw, n) - cos(3.14159265359 / float(sides)));
        if (distance < closest) { closest = distance; normal = normalize(vec3(n.x / bounds.z, 0.0, n.y / bounds.w)); }
      }
    }
    else if (kind == 2 && abs(hit.y - h * (hit.z + bounds.w) / (2.0 * bounds.w)) < 0.001) {
      normal = normalize(vec3(0.0, 1.0, -h / (2.0 * bounds.w)));
    } else if (abs(abs(hit.x) - bounds.z) < 0.001) normal = vec3(sign(hit.x), 0.0, 0.0);
    else normal = vec3(0.0, 0.0, sign(hit.z));
    float light = 0.70 + 0.32 * max(0.0, dot(normal, normalize(vec3(0.45, 0.9, 0.65))));
    float stripe = 0.94 + 0.06 * smoothstep(0.10, 0.20, fract(hit.y * 4.0));
    shade = shapeColor[i].rgb * light * stripe;
  }
  return shade;
}

void main() {
  vec3 shade = color.rgb;
  if (color.a > 1.5) shade = ground(point, shade);
  else if (color.a > 0.5) shade = projectScene(sceneProjectionEye, sceneRotation * normalize(point - projectionEye));
  pixel = vec4(shade, 1.0);
}`;

const sub = (a, b) => a.map((value, i) => value - b[i]);
const add = (a, b) => a.map((value, i) => value + b[i]);
const scale = (a, factor) => a.map(value => value * factor);
const normal = a => scale(a, 1 / Math.hypot(...a));
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const shade = (color, light) => [...color.slice(0, 3).map(channel => channel * light), 0];

function viewProjection(eye, target, aspect, fov, roll=0, vertical=[0,1,0]) {
  const z = normal(sub(eye, target));
  const right = normal(cross(vertical, z));
  const up = cross(z, right);
  const x = add(scale(right, Math.cos(roll)), scale(up, Math.sin(roll)));
  const y = cross(z, x);
  const view = [
    x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ];
  const f = 1 / Math.tan(fov / 2);
  const near = 0.025;
  const far = 75;
  const a = (far + near) / (near - far);
  const b = 2 * far * near / (near - far);
  const matrix = [];
  for (let column = 0; column < 4; column++) {
    const j = column * 4;
    matrix.push(view[j] * f / aspect, view[j + 1] * f, view[j + 2] * a + view[j + 3] * b, -view[j + 2]);
  }
  return new Float32Array(matrix);
}

class Mesh {
  vertices = [];

  triangle(a, b, c, color) {
    this.vertices.push(...a, ...color, ...b, ...color, ...c, ...color);
  }

  quad(a, b, c, d, color) {
    this.triangle(a, b, c, color);
    this.triangle(a, c, d, color);
  }

  box(center, size, color) {
    const [x, y, z] = sub(center, scale(size, 0.5));
    const [X, Y, Z] = add(center, scale(size, 0.5));
    const a = [x, y, z], b = [X, y, z], c = [X, Y, z], d = [x, Y, z];
    const e = [x, y, Z], f = [X, y, Z], g = [X, Y, Z], h = [x, Y, Z];
    this.quad(e, f, g, h, shade(color, 0.82));
    this.quad(b, a, d, c, shade(color, 0.65));
    this.quad(f, b, c, g, shade(color, 0.72));
    this.quad(a, e, h, d, shade(color, 0.75));
    this.quad(h, g, c, d, shade(color, 1));
    this.quad(a, b, f, e, shade(color, 0.49));
  }

  cylinder(center, radius, length, color, sides = 32, baseY = 0) {
    const [x, z] = center;
    for (let i = 0; i < sides; i++) {
      const first = i * 2 * Math.PI / sides;
      const second = (i + 1) * 2 * Math.PI / sides;
      const a = [x + radius * Math.cos(first), baseY, z + radius * Math.sin(first)];
      const b = [x + radius * Math.cos(second), baseY, z + radius * Math.sin(second)];
      const A = [a[0], baseY + length, a[2]];
      const B = [b[0], baseY + length, b[2]];
      const light = 0.72 + 0.16 * Math.cos(first - 0.8);
      this.quad(a, b, B, A, shade(color, light));
      this.triangle(A, B, [x, baseY + length, z], shade(color, 1));
    }
  }
}

function drawWorld(avatar, showAvatar, heading, rigHeading, frame, scanMode=false) {
  const mesh = new Mesh();
  mesh.quad([-100, 0, -100], [100, 0, -100], [100, 0, 100], [-100, 0, 100], [0.91, 0.92, 0.96, 2]);
  for (const shape of (scanMode?[]:shapes)) {
    const [x, z] = shape.center;
    const [dx, dz] = shape.half;
    const h = shape.height;
    const baseY = shape.baseY ?? 0;
    if (shape.kind === 0) mesh.box([x, baseY + h / 2, z], [dx * 2, h, dz * 2], shape.color);
    if (shape.kind === 1) mesh.cylinder([x, z], dx, h, shape.color, 32, baseY);
    if (shape.kind >= 3) mesh.cylinder([x, z], dx, h, shape.color, shape.kind===3?3:6, baseY);
    if (shape.kind === 2) {
      const a = [x - dx, baseY, z - dz], b = [x + dx, baseY, z - dz];
      const c = [x + dx, baseY, z + dz], d = [x - dx, baseY, z + dz];
      const e = [x + dx, baseY + h, z + dz], f = [x - dx, baseY + h, z + dz];
      mesh.quad(a, b, e, f, shade(shape.color, 1));
      mesh.quad(d, c, e, f, shade(shape.color, 0.77));
      mesh.triangle(a, d, f, shade(shape.color, 0.68));
      mesh.triangle(b, c, e, shade(shape.color, 0.74));
    }
  }
  if(scanMode){
    const [low,high]=digitalTwin().meta.walkBounds;
    const color=[.62,.66,.84],y=.025;
    for(const x of [low[0],high[0]])mesh.box([x,y,(low[1]+high[1])/2],[.025,.012,high[1]-low[1]],color);
    for(const z of [low[1],high[1]])mesh.box([(low[0]+high[0])/2,y,z],[high[0]-low[0],.012,.025],color);
  }
  if (showAvatar) {
    const [x, z] = avatar;
    const body = new Mesh();
    const bright = [190/255,196/255,232/255];
    const ink = [0.28, 0.30, 0.43];
    body.box([0, 0.94, 0], [0.30, 0.53, 0.21], bright);
    body.box([0, 1.39, 0], [0.23, 0.24, 0.23], [0.96, 0.85, 0.65]);
    body.box([0, 1.53, 0], [0.26, 0.08, 0.30], ink);
    body.box([0,1.4,.112],[.23,.18,.035],ink);
    body.box([0,.98,.12],[.21,.30,.055],shade(bright,.62));
    body.box([0,1.37,-.13],[.055,.045,.045],[.92,.77,.58]);
    for (const sign of [-1, 1]) {
      body.box([sign * 0.094, 0.35, 0], [0.123, 0.65, 0.135], ink);
      body.box([sign * 0.206, 0.90, 0], [0.078, 0.41, 0.10], shade(bright, 0.90));
    }
    const rotation=heading-Math.PI,c=Math.cos(rotation),s=Math.sin(rotation);
    for(let i=0;i<body.vertices.length;i+=7){
      const px=body.vertices[i],pz=body.vertices[i+2];
      body.vertices[i]=x+c*px+s*pz;body.vertices[i+2]=z-s*px+c*pz;
    }
    mesh.vertices.push(...body.vertices);
    const guide=new Mesh();
    guide.box([0,0.022,-wall],[width,.024,.034],[.43,.49,.76]);
    for(let i=0;i<guide.vertices.length;i+=7){
      const point=framePoint(frame,guide.vertices.slice(i,i+3));
      guide.vertices[i]=point[0];guide.vertices[i+1]=point[1];guide.vertices[i+2]=point[2];
    }
    mesh.vertices.push(...guide.vertices);
  }
  return mesh.vertices;
}

function setOnWall(side, tangent, y, depth) {
  return side === 0 ? [tangent, y, depth - wall] : [depth - wall, y, tangent];
}

export function panelCorners(tile, millimeters) {
  const e = tile.panelWidth / 2;
  const f = tile.panelHeight / 2;
  const depth = millimeters * worldPerMm;
  return [
    setOnWall(tile.wallIndex, tile.tangent - e, tile.y - f, depth),
    setOnWall(tile.wallIndex, tile.tangent + e, tile.y - f, depth),
    setOnWall(tile.wallIndex, tile.tangent + e, tile.y + f, depth),
    setOnWall(tile.wallIndex, tile.tangent - e, tile.y + f, depth),
  ];
}

function addPanel(mesh, tile, depth, thickness, projected) {
  const plate = [tile.panelWidth, tile.panelHeight, thickness];
  const size = tile.wallIndex === 0 ? plate : [plate[2], plate[1], plate[0]];
  mesh.box(
    setOnWall(tile.wallIndex, tile.tangent, tile.y, depth * worldPerMm - thickness / 2),
    size,
    projected ? [0.83, 0.85, 0.94] : [0.78, 0.81, 0.90],
  );
  if (projected) mesh.quad(...panelCorners(tile, depth + 0.10), [0, 0, 0, 1]);
}

function drawCave(tiles, projected, sides = [0,1], frameRows = coarseResolution) {
  const mesh = new Mesh();
  const teal = [190/255,196/255,232/255];
  const metal = [0.60, 0.64, 0.77];
  mesh.box([0, -0.05, 0], [2.48, 0.12, 2.48], [0.76, 0.79, 0.88]);
  mesh.quad([-1.14, 0.011, -1.14], [1.14, 0.011, -1.14], [1.14, 0.011, 1.14], [-1.14, 0.011, 1.14], [0.91, 0.92, 0.96, 2]);
  for (const side of sides) {
    for (const x of [-wall, wall]) {
      mesh.box(setOnWall(side, x, floor + height / 2, -0.24), [0.075, height + 0.14, 0.075], metal);
    }
    for (let row = 0; row <= frameRows; row++) {
      const size = side === 0 ? [width + 0.15, 0.058, 0.095] : [0.095, 0.058, width + 0.15];
      mesh.box(setOnWall(side, 0, floor + height * row / frameRows, -0.25), size, teal);
    }
  }
  for (const tile of tiles) {
    const depth = projected ? tile.targetMm : 0;
    const extension = depth * worldPerMm;
    mesh.box(setOnWall(tile.wallIndex, tile.tangent, tile.y, -0.24), [0.20, 0.23, 0.20], [0.61, 0.65, 0.80]);
    const shaft = [0.049, 0.049, 0.049];
    shaft[tile.wallIndex === 0 ? 2 : 0] = extension + 0.19;
    mesh.box(setOnWall(tile.wallIndex, tile.tangent, tile.y, (extension - 0.19) / 2), shaft, metal);
    addPanel(mesh, tile, depth, 0.052, projected);
  }
  return mesh.vertices;
}

function compile(gl, source, type) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
  return shader;
}

const background = {
  world: [0.94, 0.95, 0.98],
  coarse: [0.965, 0.97, 0.99],
  fine: [0.965, 0.97, 0.99],
  monitor: [0.965, 0.97, 0.99],
};

export function createRenderer(canvas, surfaces) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!gl) throw Error('WebGL 2를 사용할 수 없습니다. Chrome 또는 Edge의 하드웨어 가속 설정을 확인해 주세요.');
  const program = gl.createProgram();
  const vertex = compile(gl, vertexSource, gl.VERTEX_SHADER);
  const fragment = compile(gl, fragmentSource, gl.FRAGMENT_SHADER);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);

  const location = name => gl.getUniformLocation(program, name);
  const matrixLocation = location('viewProjection');
  const projectionEyeLocation = location('projectionEye');
  const sceneProjectionEyeLocation = location('sceneProjectionEye');
  const sceneRotationLocation = location('sceneRotation');
  const scanActiveLocation=location('scanActive');
  const drawSplats=createSplatRenderer(gl);
  const cubeSize=256,cubeTexture=gl.createTexture(),cubeFramebuffer=gl.createFramebuffer();
  const cubeDepth=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,cubeDepth);
  gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,cubeSize,cubeSize);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_CUBE_MAP,cubeTexture);
  for(let side=0;side<6;side++)gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+side,0,gl.RGBA,cubeSize,cubeSize,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  for(const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_CUBE_MAP,param,gl.CLAMP_TO_EDGE);
  gl.uniform1i(location('scanEnvironment'),0);
  let environmentCenter;
  function updateEnvironment(scan,eye){
    if(environmentCenter&&Math.hypot(...eye.map((v,i)=>v-environmentCenter[i]))<.04)return;
    environmentCenter=[...eye];
    gl.disable(gl.SCISSOR_TEST);gl.bindFramebuffer(gl.FRAMEBUFFER,cubeFramebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,cubeDepth);
    const axes=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    const ups=[[0,-1,0],[0,-1,0],[0,0,1],[0,0,-1],[0,-1,0],[0,-1,0]];
    for(let side=0;side<6;side++){
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_CUBE_MAP_POSITIVE_X+side,cubeTexture,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('스캔 투영 버퍼 오류');
      gl.viewport(0,0,cubeSize,cubeSize);gl.clearColor(.94,.95,.98,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      drawSplats(scan,viewProjection(eye,add(eye,axes[side]),1,Math.PI/2,0,ups[side]),cubeSize,cubeSize,120000);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.useProgram(program);gl.enable(gl.SCISSOR_TEST);
  }
  function updateSceneUniforms() {
    gl.uniform1i(location('shapeCount'), shapes.length);
    const bounds = new Float32Array(64), colors = new Float32Array(64), data = new Float32Array(32);
    shapes.forEach((shape,i) => {
      bounds.set([...shape.center, ...shape.half], i*4);
      colors.set([...shape.color, shape.height], i*4);
      data.set([shape.baseY ?? 0, shape.kind], i*2);
    });
    gl.uniform4fv(location('shapeBounds[0]'), bounds);
    gl.uniform4fv(location('shapeColor[0]'), colors);
    gl.uniform2fv(location('shapeData[0]'), data);
  }
  updateSceneUniforms();

  const positionLocation = gl.getAttribLocation(program, 'position');
  const paintLocation = gl.getAttribLocation(program, 'paint');
  const offsetLocation = gl.getAttribLocation(program, 'offset');

  function createGeometry() {
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(paintLocation);
    gl.vertexAttribPointer(paintLocation, 4, gl.FLOAT, false, 28, 12);
    return { vao, buffer, count: 0 };
  }

  function upload(geometry, vertices, usage = gl.DYNAMIC_DRAW) {
    gl.bindBuffer(gl.ARRAY_BUFFER, geometry.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), usage);
    geometry.count = vertices.length / 7;
  }

  function drawGeometry(geometry) {
    gl.bindVertexArray(geometry.vao);
    gl.drawArrays(gl.TRIANGLES, 0, geometry.count);
  }

  const buffers = Object.fromEntries(surfaces.map(surface => [surface.dataset.view, createGeometry()]));
  const marker = createGeometry();
  const markerMesh = new Mesh();
  markerMesh.box([0, 0, 0], [0.065, 0.065, 0.065], [0.52, 0.57, 0.83]);
  // A constant attribute gives uninstanced meshes a zero offset. The eye marker uses the same attribute.
  upload(marker, markerMesh.vertices, gl.STATIC_DRAW);
  upload(buffers.fine, drawCave([], true,[0,1],3), gl.STATIC_DRAW);

  const fineWalls = [0, 1].map(() => {
    const geometry = createGeometry();
    const instances = gl.createBuffer();
    gl.bindVertexArray(geometry.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.enableVertexAttribArray(offsetLocation);
    gl.vertexAttribPointer(offsetLocation, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(offsetLocation, 1);
    return { geometry, instances, count: 0 };
  });
  let lastWorld = '';
  let lastCoarse;

  function updateFine(tiles) {
    // Tile geometry is shared by all panels on each wall; only panel translations change.
    const count = tiles.length / fineWalls.length;
    for (const [side, batch] of fineWalls.entries()) {
      const start = side * count;
      if (!batch.count) {
        const mesh = new Mesh();
        addPanel(mesh, { ...tiles[start], tangent: 0, y: 0 }, 0, 0.021, true);
        upload(batch.geometry, mesh.vertices, gl.STATIC_DRAW);
        batch.count = count;
      }
      const offsets = new Float32Array(count * 3);
      for (let index = 0; index < count; index++) {
        const { tangent, y, targetMm } = tiles[start + index];
        const depth = targetMm * worldPerMm;
        offsets.set(side === 0 ? [tangent, y, depth] : [depth, y, tangent], index * 3);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.instances);
      gl.bufferData(gl.ARRAY_BUFFER, offsets, gl.DYNAMIC_DRAW);
    }
  }

  return function render(state, coarse, fine) {
    gl.useProgram(program);
    const page = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(devicePixelRatio, 1.5);
    const w = Math.round(page.width * pixelRatio);
    const h = Math.round(page.height * pixelRatio);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const observer = state.camera === 'eye';
    const rigHeading=caveHeading(state),frame=viewFrame(state);
    const eyes = frame;
    const scan=state.scene==='digital-twin'?digitalTwin():null;
    if(scan)updateEnvironment(scan,eyes.sceneProjection);else environmentCenter=null;
    gl.uniform1i(scanActiveLocation,scan?1:0);
    const heading=playerHeading(state);
    const worldKey = [state.avatar, state.camera, state.scene, heading,frame.rotation].join();
    if (lastWorld !== worldKey) {
      upload(buffers.world, drawWorld(state.avatar, !observer, heading,rigHeading,frame,!!scan));
      updateSceneUniforms();
      lastWorld = worldKey;
    }
    if (lastCoarse !== coarse) {
      upload(buffers.monitor, drawCave(coarse, true,[0]));
      updateFine(fine);
      lastCoarse = coarse;
    }
    gl.uniform3fv(projectionEyeLocation, eyes.projection);
    gl.uniform3fv(sceneProjectionEyeLocation, eyes.sceneProjection);
    gl.uniformMatrix3fv(sceneRotationLocation,false,new Float32Array(frame.rotation));
    canvas.dataset.viewFrame=JSON.stringify(frame.rotation);canvas.dataset.activeScene=state.scene;
    canvas.dataset.splats=String(scan?.meta.points??0);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    for (const surface of surfaces) {
      const name = surface.dataset.view;
      const controls = state.viewCameras?.[name] ?? state;
      const { yaw, elevation, zoom } = controls.orbit;
      const direction = cameraDirection(yaw, elevation);
      const look = controls.look;
      // The proxy displays head rotation in its image. Applying it to the local
      // CAVE preview camera as well would rotate the head twice.
      const gaze = name==='world'?transformDirection(frame.rotation,[0,0,-1]):cameraDirection(look.yaw,look.elevation);
      const fov = observer ? 2 * Math.atan(Math.tan(1.48 / 2) * look.zoom) : 0.69;
      const rect = surface.getBoundingClientRect();
      const sx = Math.round((rect.left - page.left) * pixelRatio);
      const sy = Math.round((page.bottom - rect.bottom) * pixelRatio);
      const sw = Math.round((rect.right - page.left) * pixelRatio) - sx;
      const sh = Math.round((page.bottom - rect.top) * pixelRatio) - sy;
      if (sw < 1 || sh < 1) continue;
      gl.scissor(sx, sy, sw, sh);
      gl.viewport(sx, sy, sw, sh);
      gl.clearColor(...background[name], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const aspect = sw / sh;
      const anchor = name === 'world'
        ? [state.avatar[0] - 0.34, 0.86, state.avatar[1] - 0.51]
        : [-0.17, 1.14, -0.15];
      // Keep the same orbit angle and zoom. Widen the narrow monitor's camera.
      const distance = (name === 'world' ? 5.7 : 5.1) * zoom * Math.max(1, 1.08 / aspect);
      const from = observer ? (name === 'world' ? eyes.sceneViewer : eyes.viewer) : add(anchor, scale(direction, distance));
      const target = observer ? add(from, gaze) : anchor;
      const vertical=observer&&name==='world'?transformDirection(frame.rotation,[0,1,0]):[0,1,0];
      const matrix=viewProjection(from,target,aspect,fov,0,vertical);
      gl.uniformMatrix4fv(matrixLocation, false, matrix);
      drawGeometry(buffers[name]);
      if(name==='world'&&scan){drawSplats(scan,matrix,sw,sh);gl.useProgram(program);}
      if (name === 'fine') {
        for (const { geometry, count } of fineWalls) {
          gl.bindVertexArray(geometry.vao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, geometry.count, count);
        }
      }
      if (!observer && (name === 'coarse' || name === 'fine')) {
        gl.vertexAttrib3f(offsetLocation, ...eyes.viewer);
        drawGeometry(marker);
        gl.vertexAttrib3f(offsetLocation, 0, 0, 0);
      }
    }
  };
}

function cameraDirection(yaw, elevation) {
  const horizontal = Math.cos(elevation);
  return [Math.sin(yaw) * horizontal, Math.sin(elevation), Math.cos(yaw) * horizontal];
}
