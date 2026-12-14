import { clamp, maxStroke } from './model.mjs';

export const hardwareTopic = 'ipc/cave/v1/hardware/command';
export const hardwareStatusTopic = 'ipc/cave/v1/hardware/status';
export const hardwareSchema = 'ipc.cave.hardware.command.v1';
export const hardwareStatusSchema = 'ipc.cave.hardware.status.v1';
export const servoLimits = { min: 600, max: 2150 };
// R1 is the bottom row; CH0/CH1 are the top row, viewed from the front.
export const channelForTile = tile => (2 - tile.row) * 2 + tile.column - 1;
export function pulseForTarget(mm) {
  if (!Number.isFinite(mm)) throw new Error('유효한 목표 변위가 필요합니다.');
  return Math.round(servoLimits.min + (servoLimits.max - servoLimits.min) * clamp(mm / maxStroke, 0, 1));
}
export function normalizedChannels(tiles) {
  const channels = tiles.filter(t => t.wall === 'A').map(t => ({
    channel: channelForTile(t), id: t.id, targetMm: t.targetMm, pulseUs: pulseForTarget(t.targetMm),
  })).sort((a,b) => a.channel - b.channel);
  if (channels.length !== 4 || channels.some((c,i) => c.channel !== i)) throw new Error('A면 2×2 네 채널이 필요합니다.');
  return channels;
}
export function makeHardwareCommand(tiles, deviceSession, session, sequence, action, armId, now = Date.now()) {
  return { schema: hardwareSchema, deviceSession, session, sequence, action, armId,
    sentAtMs: now, expiresAtMs: now + 750, channels: normalizedChannels(tiles) };
}

export function validHardwareCommand(p, deviceSession, now = Date.now()) {
  const text=v=>typeof v==='string'&&v.length>0&&v.length<=96;
  if(!p||p.schema!==hardwareSchema||!['ARM','TARGET','DISARM'].includes(p.action)
    ||!['deviceSession','session','armId'].every(k=>text(p[k]))||p.deviceSession!==deviceSession
    ||!Number.isInteger(p.sequence)||p.sequence<0||!Number.isFinite(p.sentAtMs)||!Number.isFinite(p.expiresAtMs)
    ||p.expiresAtMs<=p.sentAtMs||p.expiresAtMs-p.sentAtMs>1000||now<p.sentAtMs-250||now>=p.expiresAtMs
    ||!Array.isArray(p.channels)||p.channels.length!==4)return false;
  return p.channels.every((ch,i)=>ch&&ch.channel===i&&Number.isFinite(ch.targetMm)&&ch.targetMm>=0&&ch.targetMm<=maxStroke
    &&Number.isInteger(ch.pulseUs)&&ch.pulseUs===pulseForTarget(ch.targetMm));
}
export function parseHardwareStatus(payload) {
  let p;try{p=typeof payload==='string'?JSON.parse(payload):payload;}catch{return null;}
  if(p?.schema!==hardwareStatusSchema||typeof p.deviceSession!=='string'||!p.deviceSession||p.deviceSession.length>96
    ||!Number.isInteger(p.sequence)||p.sequence<0||!Number.isFinite(p.elapsedMs)||p.elapsedMs<0||p.elapsedMs>301000
    ||!['calibrating','tracking','stopped','error'].includes(p.state)||typeof p.armed!=='boolean'||typeof p.pcaOk!=='boolean'
    ||!Array.isArray(p.channelsUs)||p.channelsUs.length!==4
    ||p.channelsUs.some(v=>v!==null&&(!Number.isInteger(v)||v<600||v>2150)))return null;
  return p;
}
