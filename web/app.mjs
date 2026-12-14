import {
  canStand, clamp, coarseResolution, commandTopic, fineResolution, makeCommand, makeLayout, maxStroke, presets,
  sampleLayout, selectScene,
} from './model.mjs';
import { hardwareTopic, hardwareStatusTopic, hardwareStatusSchema, channelForTile, pulseForTarget, makeHardwareCommand } from './hardware.mjs';
import { createRenderer } from './renderer.mjs';
import { openMqtt, readSimulationAck } from './mqtt.mjs';
import { createSensorUI } from './sensor-ui.mjs';
import { displayAngleSigns } from './pose.mjs';
import { BrowserBridge } from './browser-bridge.mjs';

const byId = id => document.getElementById(id);
const surfaces = [...document.querySelectorAll('[data-view]')];
const presetButtons = [...document.querySelectorAll('[data-preset]')];
const cameraButtons = [...document.querySelectorAll('[data-camera]')];
const correctionButtons = [...document.querySelectorAll('[data-correction]')];
const poseInputs = [...document.querySelectorAll('[data-position], [data-angle]')];
const dialog = byId('transport');
const coarseLayout = makeLayout(coarseResolution, ['A']);
const fineLayout = makeLayout(fineResolution);
const session = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');

function initialState() {
  return {
    avatar: [...presets.cylinder],
    camera: 'overview',
    scene: 'original', activeView: 'world',
    viewCameras: Object.fromEntries(['world','coarse','fine','monitor'].map(name => [name, {
      orbit: { yaw: 0.62, elevation: 0.54, zoom: 1 },
      look: { yaw: Math.PI, elevation: 0, zoom: 1 },
    }])),
    headPosition: [0, 0, 0],
    headAngles: { yaw: 0, pitch: 0, roll: 0 },
    correction: true,
    orbit: { yaw: 0.62, elevation: 0.54, zoom: 1 },
    look: { yaw: Math.PI + Math.atan(0.60), elevation: -0.18, zoom: 1 },
  };
}

let state = initialState();
let sensorUI;
let archiveActive=false,archiveStarting=false,archiveTimer;
let coarse;
let fine;
let render;
let frame = 0;
let lastFrame = 0;
let drag;
let sequence = 0;
const keys = new Set();
const keyDirections = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const cells = coarseLayout.map(tile => {
  if (tile.row === 1 && tile.column === 1) {
    const grid = document.createElement('div');
    grid.className = 'wall-grid';
    const label = document.createElement('b');
    label.textContent = tile.wall;
    grid.append(label);
    byId('channel-grid').append(grid);
  }
  const cell = document.createElement('span');
  cell.className = 'channel';
  cell.style.gridRow = coarseResolution + 1 - tile.row;
  cell.style.gridColumn = tile.column + 1;
  byId('channel-grid').lastElementChild.append(cell);
  return cell;
});

function showCommand(command) {
  const json = JSON.stringify(command, null, 2);
  byId('payload').textContent = json;
  return json;
}

function updateTargets() {
  coarse = sampleLayout(coarseLayout, state.avatar);
  fine = sampleLayout(fineLayout, state.avatar);
  coarse.forEach((tile, index) => {
    const { id, targetMm } = tile;
    const value = targetMm.toFixed(1);
    cells[index].textContent = `CH${channelForTile(tile)} · ${value}mm · ${pulseForTarget(targetMm)}µs`;
    cells[index].title = `${id} · ${value} mm → ${pulseForTarget(targetMm)}µs (명령값)`;
    cells[index].style.setProperty('--heat', `${100 * targetMm / maxStroke}%`);
  });
  byId('avatar-pos').textContent = `X ${state.avatar[0].toFixed(2)} · Z ${state.avatar[1].toFixed(2)}`;
  byId('peak').textContent = `최대 ${Math.max(...coarse.map(tile => tile.targetMm)).toFixed(1)} mm`;
  if (dialog.open) showCommand(makeCommand(coarse, session, sequence + 1));
}

function updateButtons(buttons, property, value) {
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset[property] === value));
}

function move(dx, dz) {
  const [x, z] = state.avatar;
  const nextX = canStand(x + dx, z) ? x + dx : x;
  const nextZ = canStand(nextX, z + dz) ? z + dz : z;
  if (nextX === x && nextZ === z) return;
  state.avatar = [nextX, nextZ];
  updateButtons(presetButtons, 'preset', '');
  updateTargets();
  requestRender();
}

function draw(time) {
  frame = 0;
  if (keys.size) {
    const dt = lastFrame ? Math.min((time - lastFrame) / 1000, 0.05) : 0;
    lastFrame = time;
    const directions = [...keys].map(key => keyDirections[key]);
    const x = Math.sign(directions.reduce((sum, direction) => sum + direction[0], 0));
    const z = Math.sign(directions.reduce((sum, direction) => sum + direction[1], 0));
    const speed = 1.55 * dt / (Math.hypot(x, z) || 1);
    const controls = state.viewCameras[state.activeView];
    if (document.pointerLockElement || state.camera === 'eye') {
      const yaw = state.camera === 'eye' ? controls.look.yaw + state.headAngles.yaw : controls.orbit.yaw + Math.PI;
      move((x*Math.cos(yaw)-z*Math.sin(yaw))*speed, (-x*Math.sin(yaw)-z*Math.cos(yaw))*speed);
    } else move(x * speed, z * speed);
  } else {
    lastFrame = 0;
  }
  render?.(state, coarse, fine);
  sensorUI?.renderManual(state.headAngles);
  if (keys.size) requestRender();
}

function requestRender() {
  if (!frame) frame = requestAnimationFrame(draw);
}

for (const button of presetButtons) {
  button.addEventListener('click', () => {
    state.avatar = [...presets[button.dataset.preset]];
    updateButtons(presetButtons, 'preset', button.dataset.preset);
    updateTargets();
  requestRender();
  });
}

for (const button of document.querySelectorAll('[data-scene]')) button.addEventListener('click', () => {
  state.scene = button.dataset.scene; selectScene(state.scene);
  state.avatar = state.scene === 'cubes' ? [0,0] : [...presets.cylinder];
  for(const preset of presetButtons)preset.disabled=state.scene!=='original';
  updateButtons([...document.querySelectorAll('[data-scene]')], 'scene', state.scene);
  updateButtons(presetButtons, 'preset', state.scene === 'cubes' ? '' : 'cylinder');
  updateTargets(); requestRender();
});

for (const button of cameraButtons) {
  button.addEventListener('click', () => {
    state.camera = button.dataset.camera;
    updateCameraControls();
    requestRender();
  });
}

function updateCameraControls() {
  updateButtons(cameraButtons, 'camera', state.camera);
  byId('pose-hint').textContent = state.camera === 'eye'
    ? '눈 위치를 옮긴 상태에서 보정을 껐다 켜고, 왼쪽 위의 가상 공간과 패널에서 보이는 도형을 비교하세요.'
    : '관찰 카메라를 고정한 채 눈 위치를 옮기고 보정을 껐다 켜면 패널에 그려진 이미지의 이동을 비교할 수 있습니다.';
}

for (const button of correctionButtons) {
  button.addEventListener('click', () => {
    state.correction = button.dataset.correction === 'on';
    updateButtons(correctionButtons, 'correction', button.dataset.correction);
    requestRender();
  });
}

function updatePoseInput(slider) {
  const value = slider.valueAsNumber;
  const { position, angle } = slider.dataset;
  if (angle) {
    state.headAngles[angle] = displayAngleSigns[angle] * value * Math.PI / 180;
  } else {
    state.headPosition[Number(position)] = value / 100;
  }
  const text = angle ? `${displayAngleSigns[angle]*value}°` : `${value} cm`;
  slider.closest('label').querySelector('output').textContent = text;
  slider.setAttribute('aria-valuetext', text);
}

for (const slider of poseInputs) {
  updatePoseInput(slider);
  slider.addEventListener('input', () => {
    updatePoseInput(slider);
    requestRender();
  });
}

byId('reset').addEventListener('click', () => {
  byId('sensor-manual').click();
  state = initialState();
  selectScene('original');
  for(const preset of presetButtons)preset.disabled=false;
  document.exitPointerLock?.();
  updateButtons([...document.querySelectorAll('[data-scene]')], 'scene', 'original');
  for (const slider of poseInputs) {
    slider.value = 0;
    updatePoseInput(slider);
  }
  updateButtons(presetButtons, 'preset', 'cylinder');
  updateCameraControls();
  updateButtons(correctionButtons, 'correction', 'on');
  updateTargets();
  requestRender();
});

window.addEventListener('keydown', event => {
  if(event.code==='Escape'&&document.pointerLockElement){document.exitPointerLock();keys.clear();lastFrame=0;return;}
  if (!Object.hasOwn(keyDirections, event.code) || event.altKey || event.ctrlKey || event.metaKey
      || dialog.open || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  keys.add(event.code);
  requestRender();
});
window.addEventListener('keyup', event => {
  keys.delete(event.code);
  if (!keys.size) lastFrame = 0;
});
window.addEventListener('blur', () => {
  keys.clear();
  lastFrame = 0;
});

for (const button of document.querySelectorAll('[data-move]')) {
  button.addEventListener('click', () => {
    const [x, z] = button.dataset.move.split(',').map(Number);
    move(x * 0.16, z * 0.16);
  });
}

const activeCamera = (name=state.activeView) => state.camera === 'overview' ? state.viewCameras[name].orbit : state.viewCameras[name].look;
function turnView(name,dx,dy) {
  const camera=activeCamera(name), third=state.camera==='overview';
  camera.yaw -= dx*0.0025;
  camera.elevation=clamp(camera.elevation+dy*(third?0.0025:-0.0025),third?0.03:-1.48,1.48);
  requestRender();
}
document.addEventListener('mousemove',event => {
  const surface=document.pointerLockElement;
  if(surface?.dataset.view)turnView(surface.dataset.view,event.movementX,event.movementY);
});
document.addEventListener('pointerlockchange',() => {
  keys.clear();lastFrame=0;
  for(const surface of surfaces)surface.classList.toggle('pointer-locked',surface===document.pointerLockElement);
  byId('mouse-hint').textContent=document.pointerLockElement?'마우스로 시점 회전 · WASD 이동 · Esc로 마우스 해제':'화면 클릭: 시점 조작 · Esc: 마우스 해제 · WASD: 이동';
});
document.addEventListener('pointerlockerror',()=>{byId('mouse-hint').textContent='마우스 잠금이 허용되지 않았습니다. 화면을 다시 클릭하거나 터치로 드래그하세요.';});
for (const surface of surfaces) {
  surface.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0 || event.target.closest('button')) return;
    state.activeView=surface.dataset.view;
    if(event.pointerType==='mouse'&&surface.requestPointerLock){
      Promise.resolve(surface.requestPointerLock()).catch(()=>{byId('mouse-hint').textContent='화면을 다시 클릭하여 마우스를 잠가 주세요.';});return;
    }
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    turnView(surface.dataset.view,event.clientX-drag.x,event.clientY-drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
    requestRender();
  });
  surface.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
  surface.addEventListener('wheel', event => {
    if (event.ctrlKey) return;
    event.preventDefault();
    const camera = activeCamera(surface.dataset.view);
    const delta = event.deltaY * ([1, 16, 200][event.deltaMode] ?? 1);
    const maximum = state.camera === 'overview' ? 2.6 : 1.4;
    camera.zoom = clamp(camera.zoom * Math.exp(delta * 0.001), 0.55, maximum);
    requestRender();
  }, { passive: false });
}

let connection;
let browserBridge,mqttReady=false,mqttConnecting=false,connectionSettings;
let pending;
let ackTimer;
let hardwareState,hardwareReceivedAt=0,hardwareRequested=false,hardwareArmId='',hardwareSequence=0,hardwareLastSequence=-1;

function publishHardware(action) {
  if(!connection?.connected||!hardwareState?.deviceSession)return false;
  const command=makeHardwareCommand(coarse,hardwareState.deviceSession,session,++hardwareSequence,action,hardwareArmId);
  connection.publish(hardwareTopic,JSON.stringify(command),{qos:0,retain:false},error=>{
    if(error){hardwareRequested=false;byId('hardware-status').textContent='명령 전송 실패 · 실물 출력 중단';}
  });
  return true;
}
function stopHardware(reason='실물 출력 정지') {
  const wasRequested=hardwareRequested;hardwareRequested=false;
  if(wasRequested)publishHardware('DISARM');
  hardwareArmId='';
  byId('hardware-arm').textContent='실물 출력 켜기';
  byId('hardware-status').textContent=reason;
}
function receiveHardware(payload) {
  if(archiveActive)return;
  let p;try{p=JSON.parse(payload);}catch{return;}
  if(p?.schema!==hardwareStatusSchema||typeof p.deviceSession!=='string'||!p.deviceSession||p.deviceSession.length>96
    ||!Number.isInteger(p.sequence)||p.sequence<0||!Array.isArray(p.channelsUs)||p.channelsUs.length!==4
    ||p.channelsUs.some(v=>v!==null&&(!Number.isInteger(v)||v<600||v>2150)))return;
  if(browserBridge?.busy&&(!browserBridge.deviceSession||p.deviceSession!==browserBridge.deviceSession))return;
  if(hardwareState?.deviceSession!==p.deviceSession){
    if(hardwareRequested)stopHardware('보드 세션 변경 · 출력을 다시 켜 주세요');
    hardwareLastSequence=-1;
  }
  if(p.sequence<=hardwareLastSequence)return;
  hardwareLastSequence=p.sequence;hardwareState=p;hardwareReceivedAt=performance.now();
  if(hardwareRequested&&p.armed===false&&p.armId===hardwareArmId)stopHardware('보드가 실물 출력을 중단했습니다 · '+(p.reason??''));
  const ready=p.state==='tracking'&&p.pcaOk===true;
  byId('hardware-arm').disabled=archiveActive||!ready||!connection?.connected;
  byId('hardware-arm').textContent=hardwareRequested?'실물 출력 중':'실물 출력 켜기';
  byId('hardware-status').textContent=`${p.armed?'출력 중':'출력 OFF'} · ${p.state} · 남은 ${Math.max(0,Math.ceil((300000-p.elapsedMs)/1000))}초`;
  byId('hardware-actual').textContent=p.channelsUs.map((us,ch)=>`CH${ch}: ${us==null?'OFF':us+'µs'}`).join(' / ');
  byId('live-badge').textContent=p.armed?'PCA 명령 적용':'PCA 연결 · OFF';
  if(p.state==='stopped'||p.state==='error'){
    stopHardware('보드 세션 종료 · USB 연결·시작으로 다시 실행해 주세요');byId('hardware-arm').disabled=true;
  }
}
byId('hardware-arm').addEventListener('click',()=>{
  if(archiveActive)return;
  if(hardwareRequested){stopHardware();return;}
  if(!hardwareState||hardwareState.state!=='tracking'||performance.now()-hardwareReceivedAt>2000||!connection?.connected)return;
  hardwareArmId=crypto.randomUUID?.()??String(Date.now());hardwareRequested=true;
  if(!publishHardware('ARM'))stopHardware('연결을 확인해 주세요');
  else{byId('hardware-arm').textContent='실물 출력 중';byId('hardware-status').textContent='보드의 출력 승인 대기';}
});
byId('hardware-stop').addEventListener('click',()=>stopHardware());
const hardwareTimer=setInterval(()=>{
  const stale=performance.now()-hardwareReceivedAt>2000;
  if(stale){byId('hardware-arm').disabled=true;if(hardwareRequested)stopHardware('보드 응답 끊김 · 출력 중단');}
  if(hardwareRequested){
    if(document.hidden||!connection?.connected||stale)stopHardware('페이지·연결 상태 변경 · 출력 중단');
    else publishHardware('TARGET');
  }
},250);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopHardware('페이지 숨김 · 출력 중단');});
window.addEventListener('pagehide',()=>{stopHardware('페이지 종료');clearInterval(hardwareTimer);});

function finishAck(message) {
  clearTimeout(ackTimer);
  pending = undefined;
  byId('ack-status').textContent = message;
}

function receiveAck(payload, source) {
  const ack = readSimulationAck(payload, pending);
  if (ack) finishAck(`${source} · 명령 #${ack.sequence} ${ack.accepted ? '수신 확인' : '거절'}`);
}

function startCommand() {
  const command = makeCommand(coarse, session, ++sequence);
  finishAck(`명령 #${command.sequence} 응답 대기`);
  pending = command;
  ackTimer = setTimeout(() => finishAck(`명령 #${command.sequence} 응답 시간 초과`), command.expiresAtMs - command.sentAtMs);
  return { command, json: showCommand(command) };
}

byId('inspect').addEventListener('click', () => {
  keys.clear();
  lastFrame = 0;
  dialog.showModal();
  showCommand(makeCommand(coarse, session, sequence + 1));
});
byId('close').addEventListener('click', () => dialog.close());
byId('mock').addEventListener('click', () => {
  const { command } = startCommand();
  receiveAck(JSON.stringify({
    schema: 'ipc.cave.status.v1',
    mode: 'simulation',
    session,
    sequence: command.sequence,
    accepted: true,
  }), '로컬 모의 응답');
});
byId('download').addEventListener('click', () => {
  const json = showCommand(makeCommand(coarse, session, ++sequence));
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'cave-targets.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function showConnection(message, ready = false) {
  mqttReady=ready;
  byId('mqtt-status').textContent = message;
  byId('live-badge').textContent = archiveActive?'시뮬레이션 · 실물 미출력':ready ? 'MQTT 연결' : '장치 미연결';
  if(!ready){
    stopHardware('MQTT 연결 종료 · 출력 중단');byId('hardware-arm').disabled=true;
    if(browserBridge?.busy)void browserBridge.stop('MQTT 연결 종료');
  }
  byId('send').disabled = !ready;
  byId('sensor-broker-status').textContent = message;
  byId('sensor-broker-connect').textContent=ready?'1. MQTT 연결 해제':'1. MQTT 연결';
  byId('browser-usb-start').disabled=archiveActive||!ready||!!browserBridge?.busy;
}

byId('connection').addEventListener('submit', async event => {
  event.preventDefault();
  if (connection) {
    stopHardware('MQTT 연결 해제');
    await browserBridge?.stop('MQTT 연결 해제');
    connection.end(true);
    connection = undefined;
    connectionSettings=undefined;
    if (pending) finishAck('연결 종료 · 응답 대기 취소');
    showConnection('브로커 미연결');
    byId('connect').textContent = '연결';
    return;
  }
  if(mqttConnecting)return;
  mqttConnecting=true;byId('sensor-broker-connect').disabled=true;

  const button = byId('connect');
  button.disabled = true;
  showConnection('MQTT 연결 준비 중');
  try {
    const settings={address:byId('broker').value.trim(),username:byId('mqtt-user').value,password:byId('mqtt-password').value,poseTopic:byId('sensor-topic').value.trim()};
    let client;
    client = await openMqtt(settings.address, (message, ready) => {
      if (client !== connection) return;
      showConnection(message, ready);
      if (!ready && pending) finishAck('연결 끊김 · 응답 대기 취소');
    }, payload => {
      if (client === connection) receiveAck(payload, 'MQTT 모의 장치');
    }, { username: settings.username, password: settings.password,
      onHardwareStatus: payload => {if(client===connection)receiveHardware(payload);},
      poseTopic: settings.poseTopic, onPose: payload => {
        if(client!==connection)return;
        if(browserBridge?.busy){try{if(JSON.parse(payload).session!==browserBridge.deviceSession)return;}catch{return;}}
        sensorUI?.receiveMqtt(payload);
      } });
    connection = client;
    connectionSettings=settings;
    button.textContent = '연결 해제';
    showConnection('브로커에 연결 중');
  } catch (error) {
    showConnection(error.message);
  } finally {
    mqttConnecting=false;byId('sensor-broker-connect').disabled=false;
    button.disabled = false;
  }
});

byId('send').addEventListener('click', () => {
  if (!connection?.connected) return;
  const { command, json } = startCommand();
  connection.publish(commandTopic, json, { qos: 0, retain: false }, error => {
    if (error && pending === command) finishAck('MQTT 전송 실패');
  });
});

const canvas = byId('renderer');
sensorUI = createSensorUI((angles, position) => {
  state.headAngles=angles;
  if(position)state.headPosition=[...position.xyzM];
  for(const slider of poseInputs){
    const key=slider.dataset.angle;
    if(key){const degrees=angles[key]*180/Math.PI;slider.value=degrees;slider.closest('label').querySelector('output').textContent=degrees.toFixed(1)+'°';}
    else if(position){const cm=position.xyzM[Number(slider.dataset.position)]*100;slider.value=cm;slider.closest('label').querySelector('output').textContent=cm.toFixed(1)+' cm';}
  }
  requestRender();
}, source => {
  if(archiveActive&&source!=='demo')leaveArchiveUI('시뮬레이션 종료 · 입력 방식 변경');
  for(const slider of poseInputs.filter(x=>x.dataset.angle))slider.disabled=source!=='manual';
  if(source==='manual')for(const slider of poseInputs.filter(x=>x.dataset.angle)){
    const degrees=state.headAngles[slider.dataset.angle]*180/Math.PI;
    slider.value=degrees/displayAngleSigns[slider.dataset.angle];
    slider.closest('label').querySelector('output').textContent=degrees.toFixed(1)+'°';
  }
  requestRender();
});
byId('sensor-broker-connect').addEventListener('click', async () => {
  if(archiveActive)await stopArchive();
  byId('broker').value=byId('sensor-broker').value.trim();
  byId('connection').requestSubmit();
});
function updateBridgeControls(message) {
  const busy=!!browserBridge?.busy;
  byId('browser-usb-start').disabled=archiveActive||!mqttReady||busy;
  byId('browser-usb-stop').disabled=!busy;
  byId('browser-bridge-status').textContent=message;
  byId('browser-log').disabled=!browserBridge?.serialLog.length;
  for(const id of ['sensor-usb','sensor-demo','sensor-manual','sensor-mqtt'])byId(id).disabled=busy;
}
browserBridge=new BrowserBridge({
  uiReady:()=>mqttReady&&!!connection?.connected,
  beforeStart:async()=>{
    stopHardware('새 USB 세션 · 출력 OFF');hardwareState=undefined;hardwareLastSequence=-1;hardwareReceivedAt=0;
    byId('hardware-arm').disabled=true;
    await sensorUI.stop('USB 연결 준비');
  },
  beforeRun:()=>sensorUI.useMqtt(),
  onState:({message})=>updateBridgeControls(message),
  onTime:seconds=>{byId('browser-remaining').textContent=seconds+'초';byId('browser-log').disabled=!browserBridge.serialLog.length;},
  onStopping:reason=>{stopHardware(reason);byId('hardware-arm').disabled=true;},
  onStopped:reason=>{void sensorUI.stop(reason,false);byId('hardware-arm').disabled=true;},
  onSettled:()=>updateBridgeControls(byId('browser-bridge-status').textContent),
});
byId('browser-usb-start').addEventListener('click',()=>{
  if(connectionSettings?.poseTopic!=='ipc/cave/v1/pose'){
    byId('browser-bridge-status').textContent='상세 설정의 자세 토픽을 ipc/cave/v1/pose로 되돌린 뒤 MQTT를 다시 연결해 주세요.';return;
  }
  void browserBridge.startFromUserGesture(connectionSettings);
});
byId('browser-usb-stop').addEventListener('click',()=>void browserBridge.stop('사용자 전체 정지'));
byId('sensor-stop').addEventListener('click',()=>{if(browserBridge.busy)void browserBridge.stop('사용자 전체 정지');if(archiveActive)void stopArchive();});
byId('browser-log').addEventListener('click',()=>{
  const url=URL.createObjectURL(new Blob([browserBridge.exportLog()],{type:'application/x-ndjson'}));
  const a=document.createElement('a');a.href=url;a.download='cave-browser-usb.ndjson';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
function leaveArchiveUI(message) {
  archiveActive=false;clearTimeout(archiveTimer);archiveTimer=null;
  byId('archive-start').disabled=false;byId('archive-stop').disabled=true;
  byId('archive-status').textContent=message;
  byId('hardware-arm').disabled=true;
  byId('browser-usb-start').disabled=!mqttReady||browserBridge.busy;
}
async function stopArchive(message='시뮬레이션 정지 · 마지막 화면 유지') {
  leaveArchiveUI(message);await sensorUI.stop(message,false);
  byId('live-badge').textContent='시뮬레이션 종료 · 실물 미출력';
}
byId('archive-start').addEventListener('click',async()=>{
  if(archiveActive||archiveStarting)return;
  archiveStarting=true;byId('archive-start').disabled=true;
  try{
    stopHardware('보드 없는 시뮬레이션 시작');await browserBridge.stop('시뮬레이션으로 전환');
    const previous=connection;connection=undefined;connectionSettings=undefined;previous?.end(true);
    showConnection('시뮬레이션 · MQTT 연결 불필요');byId('connect').textContent='연결';
    hardwareState=undefined;hardwareLastSequence=-1;hardwareReceivedAt=0;
    archiveActive=true;
    document.querySelector('[data-scene="cubes"]').click();
    await sensorUI.useDemo({skipCalibration:true});
    byId('archive-start').disabled=true;byId('archive-stop').disabled=false;
    byId('archive-status').textContent='시뮬레이션 · WASD로 이동 / 눈 시점으로 회전 확인 · 최대5분';
    byId('live-badge').textContent='시뮬레이션 · 실물 미출력';
    byId('hardware-status').textContent='가상 목표만 계산 · USB·MQTT·모터 명령 없음';
    byId('hardware-actual').textContent='실물 위치·출력 피드백 없음';
    byId('hardware-arm').disabled=true;byId('browser-usb-start').disabled=true;
    archiveTimer=setTimeout(()=>void stopArchive('시뮬레이션 5분 제한 도달'),300000);
  }finally{archiveStarting=false;}
});
byId('archive-stop').addEventListener('click',()=>void stopArchive());
document.addEventListener('visibilitychange',()=>{if(document.hidden&&archiveActive)void stopArchive('페이지 숨김 · 시뮬레이션 정지');});
function initRenderer() {
  try {
    render = createRenderer(canvas, surfaces);
    byId('error').hidden = true;
    requestRender();
  } catch (error) {
    console.error(error);
    byId('error').textContent = '3D 화면을 초기화할 수 없습니다. 브라우저의 WebGL 2 지원을 확인해 주세요.';
    byId('error').hidden = false;
  }
}
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  render = undefined;
  byId('error').textContent = '3D 그래픽 연결이 끊어졌습니다. 복구를 기다리는 중입니다.';
  byId('error').hidden = false;
});
canvas.addEventListener('webglcontextrestored', initRenderer);
const resize = new ResizeObserver(requestRender);
resize.observe(byId('views'));
function fitWorkspace(){
  if(innerWidth<1280)return;
  const work=document.querySelector('.workspace'),footer=document.querySelector('footer');
  const top=work.getBoundingClientRect().top+scrollY;
  const height=Math.floor(Math.max(380,innerHeight-top-footer.getBoundingClientRect().height-26));
  const value=height+'px';if(work.style.getPropertyValue('--workspace-height')!==value)work.style.setProperty('--workspace-height',value);
}
new ResizeObserver(fitWorkspace).observe(document.querySelector('.pose-panel'));
window.addEventListener('resize',fitWorkspace);
fitWorkspace();
window.addEventListener('resize', requestRender);
updateTargets();
initRenderer();
