"""Laptop only: USB NDJSON -> EMQX TLS. No flash, no motor commands, max300s."""
import argparse,getpass,json,math,ssl,time,uuid

class CalibrationRejected(RuntimeError):pass

class PublishLimiter:
    """No burst/catch-up: latest incoming pose only, with space below EMQX's 10/s cap."""
    def __init__(self,hz=8):
        if not 1<=hz<=9:raise ValueError('publish rate must be 1..9 Hz')
        self.interval=1/hz;self.next_send=None
    def delay(self,now):return 0 if self.next_send is None else max(0,self.next_send-now)
    def take(self,now):
        if self.delay(now)>1e-9:return False
        self.next_send=now+self.interval
        return True

class LineFramer:
    """Preserve serial lines across read timeouts, bound incomplete/oversize frames."""
    def __init__(self):self.buffer=bytearray();self.discard=False
    def feed(self,data):
        lines=[]
        for char in data:
            if char==10:
                if not self.discard:lines.append(bytes(self.buffer))
                self.buffer.clear();self.discard=False
            elif not self.discard:
                self.buffer.append(char)
                if len(self.buffer)>4096:self.buffer.clear();self.discard=True
        return lines

def valid_packet(p):
    finite=lambda x:type(x) in (int,float) and math.isfinite(x)
    vector=lambda v,n:isinstance(v,list) and len(v)==n and all(finite(x) for x in v)
    if not (isinstance(p,dict) and p.get('schema')=='ipc.cave.pose.v1'
            and p.get('state') in ('calibrating','tracking','stopped','error')
            and isinstance(p.get('session'),str) and 0<len(p['session'])<=96
            and isinstance(p.get('deviceId'),str) and 0<len(p['deviceId'])<=64
            and type(p.get('sequence')) is int and p['sequence']>=0
            and finite(p.get('elapsedMs')) and 0<=p['elapsedMs']<=301000
            and finite(p.get('sampleMs')) and 0<=p['sampleMs']<=301000
            and p.get('position') is None):return False
    if p['state']=='tracking' and p['elapsedMs']>=300000:return False
    orientation=p.get('orientation')
    if orientation is not None and not isinstance(orientation,dict):return False
    q=orientation.get('quaternion') if orientation else None
    if p['state']=='tracking' and q is None:return False
    if q is not None and (not vector(q,4) or not .8<=math.sqrt(sum(x*x for x in q))<=1.2):return False
    return all(p.get(key) is None or vector(p[key],3) for key in ('accelMps2','gyroRadS'))

def open_serial(port):
    import serial
    line=serial.Serial(port=None,baudrate=115200,timeout=.2,write_timeout=.5)
    # ESP32-S3 native USB needs host DTR asserted for complete CDC output.
    # Keep RTS low; do not apply a USB-UART bootloader reset sequence.
    line.dtr=True;line.rts=False;line.port=port;line.open()
    return line

def arm_board(line):
    """Explicit soft reset of the installed main.py; never erase or flash firmware."""
    line.write(b'\x03\x03\x02');time.sleep(.1);line.reset_input_buffer()
    line.write(b'\x04')
    deadline=time.monotonic()+8;framer=LineFramer()
    while time.monotonic()<deadline:
        for frame in framer.feed(line.read(min(4096,max(1,line.in_waiting)))):
            if b'# CAVE IMU ready:' in frame:return
    raise RuntimeError('CAVE START-wait not found after soft reset; check installed main.py/COM')

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',required=True,help='actual serial port, e.g. COM5')
    parser.add_argument('--host',default='gf9ca91f.ala.asia-southeast1.emqxsl.com')
    parser.add_argument('--tls-port',type=int,default=8883)
    parser.add_argument('--topic',default='ipc/cave/v1/pose')
    parser.add_argument('--username',help='MQTT authentication username; not the EMQX dashboard account')
    parser.add_argument('--ca',help='optional PEM CA if OS trust store cannot validate deployment')
    parser.add_argument('--seconds',type=int,default=300,choices=range(1,301),metavar='1..300')
    parser.add_argument('--publish-hz',type=int,default=8,choices=range(1,10),metavar='1..9',help='MQTT publish ceiling (default8); USB logging keeps every valid packet')
    parser.add_argument('--log',help='optional local NDJSON sensor recording path; contains no credentials')
    parser.add_argument('--reset-board',action='store_true',help='explicit MicroPython soft reset before START; no firmware flashing')
    parser.add_argument('--arm-only',action='store_true',help='soft reset into 120s START wait, release USB for browser, then exit')
    args=parser.parse_args()
    if not args.topic.startswith('ipc/cave/') or any(c in args.topic for c in '+#'):parser.error('use a single ipc/cave/ topic')
    if args.arm_only:
        line=open_serial(args.port)
        try:arm_board(line)
        finally:line.close()
        print('CAVE ready; USB released. Click USB connect in the browser within120s. No sensing started.')
        return
    import paho.mqtt.client as mqtt
    user=args.username or input('MQTT username: ').strip()
    password=getpass.getpass('MQTT password (hidden): ')
    client=mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,client_id='cave-usb-'+uuid.uuid4().hex[:12],protocol=mqtt.MQTTv311,reconnect_on_failure=False)
    client.username_pw_set(user,password);client.tls_set_context(ssl.create_default_context(cafile=args.ca))
    client.connect_timeout=8
    client.max_queued_messages_set(2)
    connected=False;rejected=False;disconnect_reason=None;event_record=None
    def event(name,**details):
        if event_record:
            event_record.write(json.dumps({'event':name,'monotonicS':round(time.monotonic(),3),**details},separators=(',',':'))+'\n')
            event_record.flush()
    def on_connect(c,userdata,flags,reason,properties):
        nonlocal connected,rejected
        connected=not reason.is_failure;rejected=reason.is_failure
        event('connect',code=reason.value,reason=str(reason))
    def on_disconnect(c,userdata,flags,reason,properties):
        nonlocal connected,disconnect_reason
        connected=False;disconnect_reason=str(reason)+' (code='+str(reason.value)+', server_packet='+str(flags.is_disconnect_packet_from_server)+')'
        event('disconnect',code=reason.value,reason=str(reason),serverPacket=flags.is_disconnect_packet_from_server)
    def on_log(c,userdata,level,message):
        # Never persist general MQTT debug output (can include CONNECT metadata/payloads).
        if message.startswith('Sending PINGREQ'):event('pingreq')
        elif message.startswith('Received PINGRESP'):event('pingresp')
    client.on_connect=on_connect
    client.on_disconnect=on_disconnect;client.on_log=on_log
    line=None;record=None;ended_by_sensor=False
    try:
        if args.log:event_record=open(args.log+'.mqtt.jsonl','w',encoding='utf-8')
        event('start',publishHz=args.publish_hz,keepaliveS=20,protocol='MQTT3.1.1')
        client.connect(args.host,args.tls_port,keepalive=20);client.loop_start();start_wait=time.monotonic()
        while not connected and not rejected and time.monotonic()-start_wait<8:time.sleep(.05)
        if not connected:raise RuntimeError('MQTT authentication/connect failed; verify deployment credentials and TLS')
        # Assert native USB host-ready before opening; verified on this ESP32-S3.
        line=open_serial(args.port)
        if args.reset_board:arm_board(line)
        if args.log:record=open(args.log,'w',encoding='utf-8')
        started=time.monotonic();line.write(b'START\n');deadline=started+args.seconds;last_start=started;last_report=0;count=0;received_bytes=0;invalid_frames=0;framer=LineFramer();session=None;sequence=-1;last_elapsed=-1;last_sample=-1;finished=False
        limiter=PublishLimiter(args.publish_hz);published=0
        print('USB -> MQTT started; prepare3s, then hold still10s. Max duration:',args.seconds,'s. Ctrl-C stops.')
        print('MQTT publish ceiling:',args.publish_hz,'Hz; USB log keeps all valid sensor packets. No queued stale poses.')
        while time.monotonic()<deadline and not finished:
            if not client.is_connected():raise RuntimeError('MQTT disconnected: '+(disconnect_reason or 'reason callback pending')+'; stopping sensor instead of buffering stale poses')
            if count==0:
                if time.monotonic()-started>=5:
                    detail='no USB bytes received; check START wait, COM and cable' if received_bytes==0 else 'USB bytes received but no valid pose JSON; check DTR/firmware and USB framing'
                    raise RuntimeError('no valid sensor response in5s: '+detail+' (bytes='+str(received_bytes)+', invalid_frames='+str(invalid_frames)+')')
                if time.monotonic()-last_start>=1:line.write(b'START\n');last_start=time.monotonic()
            data=line.read(min(4096,max(1,line.in_waiting)))
            received_bytes+=len(data)
            for frame in framer.feed(data):
                if time.monotonic()>=deadline:break
                try:p=json.loads(frame)
                except (ValueError,UnicodeError):
                    if frame.strip() and not frame.startswith(b'# '):invalid_frames+=1
                    continue
                if not valid_packet(p):invalid_frames+=1;continue
                key=(p['deviceId'],p['session'])
                if session is not None and key!=session:raise RuntimeError('sensor restarted; explicitly start a new trial')
                if p['sequence']<=sequence or p['elapsedMs']<last_elapsed or p['sampleMs']<last_sample:continue
                session=key;sequence=p['sequence'];last_elapsed=p['elapsedMs'];last_sample=p['sampleMs'];payload=json.dumps(p,separators=(',',':'),allow_nan=False)
                if record:record.write(payload+'\n')
                count+=1
                if time.monotonic()-last_report>1:
                    print('packets',count,'published',published,'state',p['state'],'phase',(p.get('calibration') or {}).get('phase','-'),'elapsed_ms',p['elapsedMs']);last_report=time.monotonic()
                    event('progress',sensorPackets=count,publishedPackets=published,elapsedMs=p['elapsedMs'])
                if p['state']=='tracking' and (p.get('calibration') or {}).get('samples'):
                    print('TRACKING: calibration complete. You can move the sensor with your head now.')
                terminal=p['state'] in ('stopped','error')
                if terminal:
                    # Terminal events also respect spacing; a single bounded wait, never a retry loop.
                    delay=limiter.delay(time.monotonic())
                    if delay:time.sleep(delay)
                if not limiter.take(time.monotonic()):continue
                info=client.publish(args.topic,payload,qos=0,retain=False)
                if info.rc!=mqtt.MQTT_ERR_SUCCESS:raise RuntimeError('MQTT publish failed (code='+str(info.rc)+')')
                published+=1
                if p['state'] in ('stopped','error'):
                    info.wait_for_publish(timeout=.5)
                    finished=True;ended_by_sensor=True
                    if p['state']=='error':
                        if str(p.get('reason','')).startswith('calibration moved'):
                            cal=p.get('calibration') or {}
                            raise CalibrationRejected('moving samples=%.1f%% (limit5%%), gyro std=%.4f rad/s (limit%.4f), accel std=%.3f m/s2; failed=%s'%(
                                100*cal.get('movingFraction',0),max(cal.get('gyroStdRadS',[0])),cal.get('gyroStdLimitRadS',.035),
                                max(cal.get('accelStdMps2',[0])),','.join(cal.get('failedChecks',[]))))
                        raise RuntimeError('sensor error: '+str(p.get('reason','unknown')))
                    break
    except KeyboardInterrupt:print('User stopped.')
    except CalibrationRejected as error:
        print('CALIBRATION REJECTED:',error)
        print('Keep the same grip, support your hand, and rerun explicitly. No automatic retry.')
        return 2
    except (RuntimeError,OSError,ValueError) as error:
        print('CAVE error:',error)
        return 1
    finally:
        if line:
            if not ended_by_sensor:
                try:line.write(b'STOP\n')
                except Exception:pass
            line.close()
        if record:record.close()
        client.disconnect();client.loop_stop()
        event('end')
        if event_record:event_record.close()
        password=None
        print('Bridge ended; USB released. No automatic restart.')

if __name__=='__main__':raise SystemExit(main())
