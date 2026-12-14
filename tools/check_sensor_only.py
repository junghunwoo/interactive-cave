"""Bounded on-board pose/cleanup check. Never sends ARM, TARGET, or motor pulses."""
from pathlib import Path
import json,sys,time
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'tools'))
from cave_mqtt_bridge import arm_board,open_serial,LineFramer

def main():
    line=None;started=False;ended=False;tracking=False;terminal_hw=None;packets=[];error=None
    framer=LineFramer();last_ping=0.;tracking_at=None
    def receive():
        nonlocal ended,tracking,tracking_at,terminal_hw,error
        for raw in framer.feed(line.read(min(4096,max(1,line.in_waiting)))):
            try:p=json.loads(raw)
            except (ValueError,UnicodeError):continue
            if not isinstance(p,dict) or p.get('schema') not in ('ipc.cave.pose.v1','ipc.cave.hardware.status.v1'):continue
            packets.append(p)
            if p['schema']=='ipc.cave.pose.v1' and p.get('state')=='tracking':
                if not tracking:tracking_at=time.monotonic();print('MPU tracking reached:',p['elapsedMs'],'ms',flush=True)
                tracking=True
            if p.get('state')=='error':error=p.get('reason','unknown')
            if p['schema']=='ipc.cave.hardware.status.v1':
                if p.get('armed') or any(v is not None for v in p.get('channelsUs',[])):raise RuntimeError('Unexpected motor output in sensor-only check')
                if p.get('state') in ('stopped','error'):terminal_hw=p;ended=True
    try:
        line=open_serial('COM6');arm_board(line);line.write(b'START\n');started=True;deadline=time.monotonic()+24
        while time.monotonic()<deadline and not ended:
            if time.monotonic()-last_ping>=.8:line.write(b'PING\n');last_ping=time.monotonic()
            receive()
            if tracking_at is not None and time.monotonic()-tracking_at>=1.5:break
    finally:
        if line:
            try:
                if started:
                    line.write(b'STOP\n');deadline=time.monotonic()+2
                    while time.monotonic()<deadline and not ended:receive()
                    if not ended:line.write(b'\x03\x03\x02')
            finally:line.close()
    report={'tracking_reached':tracking,'error':error,'motor_commands_sent':0,'terminal_hardware':terminal_hw,
            'port_released':line is not None and not line.is_open,'pose_packets':sum(p['schema']=='ipc.cave.pose.v1' for p in packets),
            'all_packets':packets,'physical_motor_test':False}
    (ROOT/'BOARD_SENSOR_ONLY_CHECK.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PCA OFF:',terminal_hw and terminal_hw.get('allOffVerified'),'tracking:',tracking,'error:',error,flush=True)
    return 0 if tracking and not error and terminal_hw and terminal_hw.get('allOffVerified') else 1
if __name__=='__main__':raise SystemExit(main())
