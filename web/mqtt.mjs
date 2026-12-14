import { statusTopic } from './model.mjs';
import { hardwareTopic, hardwareStatusTopic } from './hardware.mjs';

const libraryUrl = './assets/vendor/mqtt-5.16.0.min.js';

function loadMqtt() {
  if (globalThis.mqtt?.connect) return Promise.resolve(globalThis.mqtt);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('MQTT.js를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
    };
    const timeout = setTimeout(fail, 8000);
    script.src = libraryUrl;
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timeout);
      if (globalThis.mqtt?.connect) resolve(globalThis.mqtt);
      else fail();
    };
    document.head.append(script);
  });
}

export async function openMqtt(address, onConnection, onStatus, options = {}) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new Error('ws:// 또는 wss:// 형식의 브로커 주소를 입력해 주세요.');
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error('브로커의 MQTT WebSocket 주소(ws:// 또는 wss://)가 필요합니다.');
  }
  if (location.protocol === 'https:' && url.protocol !== 'wss:') {
    throw new Error('HTTPS 화면에서는 wss:// 주소를 사용해 주세요.');
  }
  if(url.username||url.password)throw new Error('인증 정보는 주소 대신 아이디·비밀번호 입력칸에 넣어 주세요.');
  const sensorTopic=options.poseTopic;
  if(sensorTopic&&(!/^ipc\/cave\/[\w/-]+$/.test(sensorTopic)||sensorTopic.length>160))throw new Error('자세 토픽은 ipc/cave/로 시작하는 개별 토픽을 사용해 주세요.');

  const mqtt = await loadMqtt();
  const client = mqtt.connect(url.href, {
    protocolVersion: 4,
    reconnectPeriod: 0,
    connectTimeout: 5000,
    queueQoSZero: false,
    clean: true,
    ...(options.username ? { username: options.username, password: options.password ?? '' } : {}),
  });
  client.on('connect', () => {
    const topics=options.bridge ? [hardwareTopic] : sensorTopic ? [statusTopic,sensorTopic,hardwareStatusTopic] : [statusTopic,hardwareStatusTopic];
    client.subscribe(topics, { qos: 0 }, (error, granted) => {
      if (!client.connected) return;
      if (error || !granted?.length || granted.some(item=>item.qos!==0)) {
        onConnection('연결됨 · 응답 토픽 구독 실패', false);
      } else {
        onConnection(options.bridge?'USB 중계 MQTT 연결 완료':'브로커 연결됨 · 응답/자세 토픽 구독 완료', true);
      }
    });
  });
  client.on('message', (topic, payload, packet) => {
    if (topic === statusTopic && !packet.retain) onStatus(payload.toString());
    if (topic === sensorTopic && !packet.retain && payload.length<=4096) options.onPose?.(payload.toString());
    if (topic === hardwareStatusTopic && !packet.retain && payload.length<=4096) options.onHardwareStatus?.(payload.toString());
    if (options.bridge && topic === hardwareTopic && !packet.retain && payload.length<=4096) options.onHardwareCommand?.(payload.toString());
  });
  client.on('close', () => onConnection('브로커 연결 종료 · 연결 해제 후 다시 시도', false));
  client.on('error', error => onConnection(`MQTT 연결 오류 · ${error.message}`, false));
  return client;
}

export function readSimulationAck(payload, command, now = Date.now()) {
  if (!command || now >= command.expiresAtMs) return null;
  let ack;
  try {
    ack = JSON.parse(payload);
  } catch {
    return null;
  }
  if (ack?.schema !== 'ipc.cave.status.v1' || ack.mode !== 'simulation' || ack.session !== command.session
      || ack.sequence !== command.sequence || typeof ack.accepted !== 'boolean') return null;
  return ack;
}
