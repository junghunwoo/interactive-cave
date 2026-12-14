"""Bounded USB<->EMQX bridge. No Wi-Fi credentials, no retained/replayed motor commands."""
from pathlib import Path
import argparse,getpass,json,queue,ssl,sys,time,uuid
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'firmware'))
from cave_final_protocol import valid_command,COMMAND_TOPIC,STATUS_TOPIC,POSE_TOPIC,STATUS_SCHEMA
from imu_usb_mqtt_bridge import valid_packet,PublishLimiter,LineFramer,open_serial

def arm_board(line):
    line.write(b'\x03\x03\x02');time.sleep(.1);line.reset_input_buffer();line.write(b'\x04')
    deadline=time.monotonic()+10;framer=LineFramer()
    while time.monotonic()<deadline:
        for raw in framer.feed(line.read(min(4096,max(1,line.in_waiting)))):
            if b'# CAVE_INTEGRATED_READY:' in raw:return
    raise RuntimeError('Integrated START-wait not found; check installed firmware/COM')

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',default='COM6');parser.add_argument('--seconds',type=int,default=300,choices=range(1,301),metavar='1..300')
    parser.add_argument('--host',default='gf9ca91f.ala.asia-southeast1.emqxsl.com')
    parser.add_argument('--username');parser.add_argument('--ca')
    args=parser.parse_args()
    import paho.mqtt.client as mqtt
    user=args.username or input('MQTT username: ').strip();password=getpass.getpass('MQTT password (hidden): ')
    client=mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,client_id='cave-final-'+uuid.uuid4().hex[:10],
                       protocol=mqtt.MQTTv311,reconnect_on_failure=False)
    client.username_pw_set(user,password);client.tls_set_context(ssl.create_default_context(cafile=args.ca));client.connect_timeout=8
    client.max_queued_messages_set(2)
    connected=False;subscribed=False;rejected=False;disconnect_reason=''
    device_session=None;control=queue.Queue(maxsize=8);latest_target=None;invalid_commands=0
    def on_connect(c,u,flags,reason,properties):
        nonlocal connected,rejected
        connected=not reason.is_failure;rejected=reason.is_failure
        if connected:c.subscribe(COMMAND_TOPIC,qos=0)
    def on_subscribe(c,u,mid,reasons,properties):
        nonlocal subscribed,rejected
        subscribed=bool(reasons) and all(r.value==0 for r in reasons);rejected=not subscribed
    def on_disconnect(c,u,flags,reason,properties):
        nonlocal connected,disconnect_reason
        connected=False;disconnect_reason=str(reason)
    def on_message(c,u,msg):
        nonlocal latest_target,invalid_commands
        if msg.topic!=COMMAND_TOPIC or msg.retain or len(msg.payload)>4096:return
        try:p=json.loads(msg.payload)
        except (ValueError,UnicodeError):invalid_commands+=1;return
        if device_session is None or not valid_command(p,device_session,time.time()*1000):invalid_commands+=1;return
        if p['action']=='TARGET':latest_target=p;return
        if p['action']=='DISARM':
            latest_target=None
            for _ in range(8):
                try:control.get_nowait()
                except queue.Empty:break
        try:control.put_nowait(p)
        except queue.Full:invalid_commands+=1
    client.on_connect=on_connect;client.on_subscribe=on_subscribe;client.on_disconnect=on_disconnect;client.on_message=on_message
    line=None;record=None;started=False;terminal=False;terminal_hw=False;terminal_error=False;all_off_confirmed=False;last_pose_seq=-1;last_hw_seq=-1
    last_rx=None;last_ping=0;last_print=0;pending_pose=None;pending_status=None
    global_limit=PublishLimiter(8);pose_limit=PublishLimiter(4);status_limit=PublishLimiter(1)
    logs=ROOT/'logs';logs.mkdir(exist_ok=True);stem='final-'+time.strftime('%Y%m%d-%H%M%S');logpath=logs/(stem+'.ndjson')
    def receive(raw):
        nonlocal device_session,last_pose_seq,last_hw_seq,pending_pose,pending_status,terminal,terminal_hw,terminal_error,all_off_confirmed,last_rx
        try:p=json.loads(raw)
        except (ValueError,UnicodeError):return
        if valid_packet(p):
            if device_session is not None and p['session']!=device_session:raise RuntimeError('ESP32 session changed; explicitly restart')
            if p['sequence']<=last_pose_seq:return
            device_session=p['session'];last_pose_seq=p['sequence'];pending_pose=p
            terminal=p['state'] in ('stopped','error')
            terminal_error=terminal_error or p['state']=='error'
        elif isinstance(p,dict) and p.get('schema')==STATUS_SCHEMA:
            if not isinstance(p.get('deviceSession'),str) or type(p.get('sequence')) is not int:return
            if device_session is not None and p['deviceSession']!=device_session:raise RuntimeError('Hardware session changed')
            if p['sequence']<=last_hw_seq:return
            device_session=p['deviceSession'];last_hw_seq=p['sequence'];pending_status=p
            all_off_confirmed=p.get('allOffVerified') is True
            if p.get('state') in ('stopped','error'):terminal=True;terminal_hw=True
            terminal_error=terminal_error or p.get('state')=='error'
        else:return
        last_rx=time.monotonic();record.write(json.dumps(p,separators=(',',':'),allow_nan=False)+'\n');record.flush()
    def publish_one(force=False):
        nonlocal pending_pose,pending_status
        now=time.monotonic()
        if not client.is_connected() or global_limit.delay(now)>0:return
        if pending_status is not None and (force or status_limit.delay(now)<=0):
            p=pending_status;pending_status=None;topic=STATUS_TOPIC;status_limit.take(now)
        elif pending_pose is not None and (force or pose_limit.delay(now)<=0):
            p=pending_pose;pending_pose=None;topic=POSE_TOPIC;pose_limit.take(now)
        else:return
        global_limit.take(now)
        result=client.publish(topic,json.dumps(p,separators=(',',':'),allow_nan=False),qos=0,retain=False)
        if result.rc!=mqtt.MQTT_ERR_SUCCESS:raise RuntimeError('MQTT publish failed; no stale queue')
    exit_code=0
    try:
        record=logpath.open('w',encoding='utf-8');client.connect(args.host,8883,keepalive=20);client.loop_start()
        connect_deadline=time.monotonic()+8
        while time.monotonic()<connect_deadline and not rejected and not (connected and subscribed):time.sleep(.05)
        if not connected or not subscribed:raise RuntimeError('EMQX TLS/authentication/command subscription failed')
        line=open_serial(args.port);arm_board(line);line.write(b'START\n');started=True
        began=time.monotonic();deadline=began+args.seconds;last_rx=began;framer=LineFramer()
        print('Final CAVE: prepare3s + hold still10s; sensor+PCA, maximum',args.seconds,'s.',flush=True)
        print('Motor outputs default OFF. Enable explicitly in the HTML. Ctrl-C stops everything.',flush=True)
        print('MQTT pose<=4Hz + hardware status<=1Hz; latest targets only, no replay/reconnect.',flush=True)
        while time.monotonic()<deadline and not terminal:
            if not connected or not client.is_connected():raise RuntimeError('MQTT disconnected: '+disconnect_reason)
            now=time.monotonic()
            if now-last_ping>=.8:line.write(b'PING\n');last_ping=now
            if now-last_rx>=5:raise RuntimeError('No valid ESP32 data for5s')
            for _ in range(2):
                try:p=control.get_nowait()
                except queue.Empty:break
                if valid_command(p,device_session,time.time()*1000):line.write(('HW '+json.dumps(p,separators=(',',':'))+'\n').encode('utf-8'))
            p=latest_target;latest_target=None
            if p is not None and valid_command(p,device_session,time.time()*1000):
                line.write(('HW '+json.dumps(p,separators=(',',':'))+'\n').encode('utf-8'))
            for raw in framer.feed(line.read(min(4096,max(1,line.in_waiting)))):
                if b'# CAVE_INTEGRATED_READY:' in raw:raise RuntimeError('Board restarted; explicit restart required')
                receive(raw)
            publish_one()
            if now-last_print>=1:
                print('elapsed',round(now-began,1),'s / sensor packets',last_pose_seq+1,'/ hardware packets',last_hw_seq+1,
                      '/ rejected MQTT',invalid_commands,flush=True);last_print=now
        if terminal and pending_pose and pending_pose.get('state')=='error':exit_code=1
    except KeyboardInterrupt:print('User Ctrl-C: stopping.',flush=True)
    except (RuntimeError,OSError,ValueError) as error:print('CAVE bridge error:',error,flush=True);exit_code=1
    finally:
        if line:
            try:
                if started:
                    line.write(b'STOP\n');stop_deadline=time.monotonic()+2;framer=LineFramer()
                    while time.monotonic()<stop_deadline and not (terminal_hw and all_off_confirmed):
                        for raw in framer.feed(line.read(min(4096,max(1,line.in_waiting)))):receive(raw)
                    if not (terminal_hw and all_off_confirmed):line.write(b'\x03\x03\x02')
                flush_deadline=time.monotonic()+1.2
                while connected and (pending_pose is not None or pending_status is not None) and time.monotonic()<flush_deadline:
                    publish_one(True);time.sleep(.02)
            except (OSError,RuntimeError,ValueError):exit_code=1
            finally:line.close()
        if record:record.close()
        client.disconnect();client.loop_stop();password=None
        all_off_confirmed=terminal_hw and all_off_confirmed
        if started and not all_off_confirmed:exit_code=1
        if terminal_error:exit_code=1
        report={'log':str(logpath),'port':args.port,'deviceSession':device_session,'all_off_confirmed':all_off_confirmed,
                'port_released':line is not None and not line.is_open,'exit_code':exit_code,'pose_sequence':last_pose_seq,
                'hardware_sequence':last_hw_seq,'invalid_mqtt_commands':invalid_commands,'automatic_restart':False}
        (logs/(stem+'.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        print('USB released; no automatic restart. PCA OFF confirmed:',all_off_confirmed,flush=True)
        if started and not all_off_confirmed:print('Disconnect external servo5V: software OFF was not confirmed.',flush=True)
    return exit_code
if __name__=='__main__':raise SystemExit(main())
