"""MPU relative pose + PCA downlink over USB. Explicit START, total300s, no restart."""
import sys,time,os
try:import ujson as json
except ImportError:import json
try:import uselect as select
except ImportError:import select
from machine import Pin,SoftI2C,unique_id
from cave_imu import MPU6050
from cave_imu_fusion import Fusion,Calibration,norm,validate_mapping
import cave_imu_config as cfg
from cave_pca import PCA9685
from cave_final_protocol import MotorLease,STATUS_SCHEMA

class Commands:
    def __init__(self):
        self.poll=select.poll();self.poll.register(sys.stdin,select.POLLIN)
        self.buffer=bytearray(2048);self.length=0;self.discard=False
        self.input=getattr(sys.stdin,'buffer',sys.stdin)
    def read(self):
        started=time.ticks_us()
        for _ in range(128):
            if time.ticks_diff(time.ticks_us(),started)>=8000:return None
            if not self.poll.poll(0):return None
            ch=self.input.read(1)
            if not ch:return None
            code=ch[0] if isinstance(ch,bytes) else ord(ch)
            if code in (10,13):
                line=None if self.discard else bytes(memoryview(self.buffer)[:self.length]).decode().strip()
                self.length=0;self.discard=False
                if line:return line
            elif not self.discard:
                if self.length>=len(self.buffer):self.length=0;self.discard=True
                else:self.buffer[self.length]=code;self.length+=1
        return None

def write(p):sys.stdout.write(json.dumps(p)+'\n')

def run_session(bus,pca,commands):
    start=time.ticks_ms();session=''.join('%02x'%b for b in unique_id())+'-'+''.join('%02x'%b for b in os.urandom(8))
    motors=MotorLease(pca,session);sensor=None;pose_sequence=0;status_sequence=0
    state='calibrating';reason='duration_limit';last_send=-1000;last_status=-1000;last_ping=0
    summary=None;fused=None;previous=None;status_pending=True;last_health=-1000;max_sample_gap=0
    def pose(elapsed,**extra):
        nonlocal pose_sequence
        p={'schema':'ipc.cave.pose.v1','deviceId':cfg.DEVICE_ID,'session':session,'sequence':pose_sequence,
           'sampleMs':elapsed,'elapsedMs':elapsed,'state':state,'orientation':None,'position':None}
        p.update(extra);write(p);pose_sequence+=1
    def status(elapsed):
        nonlocal status_sequence
        write({'schema':STATUS_SCHEMA,'deviceSession':session,'sequence':status_sequence,'elapsedMs':elapsed,
               'state':state,'pcaOk':True,'armed':motors.armed,'armId':motors.arm_id,'owner':motors.owner,
               'lastCommandSequence':motors.sequence,'reason':motors.reason,'channelsUs':pca.pulses,
               'allOffVerified':not motors.armed and pca.pulses==[None]*4,
               'sampleTiming':{'maxGapMs':max_sample_gap,'publishMs':cfg.PUBLISH_MS}})
        status_sequence+=1
    try:
        validate_mapping(cfg.AXIS_MAP)
        if not 0<=cfg.PREPARE_MS<=10000 or not 1000<=cfg.CALIBRATION_MS or not cfg.PREPARE_MS+cfg.CALIBRATION_MS<cfg.MAX_SESSION_MS<=300000:
            raise ValueError('invalid finite session settings')
        motors.off('initial_off');sensor=MPU6050(bus);cal_start=time.ticks_ms()
        cal=Calibration(cfg.GRAVITY,cfg.CALIBRATION_GYRO_STD_MAX)
        while time.ticks_diff(time.ticks_ms(),start)<cfg.MAX_SESSION_MS:
            now=time.ticks_ms();elapsed=time.ticks_diff(now,start)
            # One bounded input pass per sample; a burst must not monopolize fusion.
            for _ in range(1):
                command=commands.read()
                if not command:break
                if command=='STOP':reason='host_stop';break
                if command=='PING':last_ping=elapsed
                elif command=='RECENTER' and fused:fused.recenter()
                elif command.startswith('HW '):
                    try:p=json.loads(command[3:])
                    except ValueError:continue
                    before=(motors.armed,motors.arm_id)
                    motors.handle(p,elapsed,state=='tracking')
                    if before!=(motors.armed,motors.arm_id):status_pending=True
            if reason=='host_stop':break
            if elapsed-last_ping>=5000:reason='host_link_timeout';break
            armed_before=motors.armed;motors.tick(elapsed)
            if armed_before and not motors.armed:status_pending=True
            accel,gyro,temperature=sensor.read()
            sample_now=time.ticks_ms();elapsed=time.ticks_diff(sample_now,start)
            cal_elapsed=time.ticks_diff(sample_now,cal_start)-cfg.PREPARE_MS
            q=None;force=False
            if fused is None and cal_elapsed<0:
                calibration={'phase':'preparing','progress':0,'remainingMs':-cal_elapsed,'stationary':False}
            elif fused is None and cal_elapsed<cfg.CALIBRATION_MS:
                cal.add(accel,gyro)
                calibration={'phase':'collecting','progress':max(0,cal_elapsed/cfg.CALIBRATION_MS),
                             'remainingMs':cfg.CALIBRATION_MS-cal_elapsed,'stationary':cal.bad/max(1,cal.count)<=.05}
            elif fused is None:
                summary=cal.summary()
                if summary['failedChecks']:raise ValueError('calibration moved: '+','.join(summary['failedChecks']))
                fused=Fusion(cal.accel,cal.gyro,cfg.GRAVITY,cfg.TILT_GAIN);previous=sample_now;state='tracking';q=[0,0,0,1]
                calibration={'phase':'complete','progress':1,'stationary':True};force=True;status_pending=True
            else:
                gap=time.ticks_diff(sample_now,previous);max_sample_gap=max(max_sample_gap,gap)
                previous=sample_now;q=fused.update(accel,gyro,gap/1000)
                calibration={'phase':'complete','progress':1,'stationary':True}
            if elapsed-last_health>=1000:pca.health();last_health=elapsed
            # stdout can block on USB. Never emit status plus pose in one sample,
            # including the calibration->tracking transition and ARM acknowledgments.
            if status_pending or elapsed-last_status>=1000:
                status(elapsed);last_status=elapsed;status_pending=False
            elif force or elapsed-last_send>=cfg.PUBLISH_MS:
                pose(elapsed,orientation={'quaternion':q} if q else None,accelMps2=accel,gyroRadS=gyro,
                     temperatureC=temperature,calibration=calibration,
                     quality={'gravityCorrection':bool(fused and .9<norm(accel)/cfg.GRAVITY<1.1),'yawAbsolute':False})
                last_send=elapsed
            remaining=cfg.SAMPLE_MS-time.ticks_diff(time.ticks_ms(),now)
            if remaining>0:time.sleep_ms(remaining)
    except KeyboardInterrupt:reason='keyboard_interrupt'
    except Exception as error:reason=str(error);state='error'
    finally:
        off_ok=False
        try:motors.off(reason);off_ok=True
        except Exception as error:state='error';reason='PCA_OFF_failed: '+str(error)
        if sensor:
            try:sensor.sleep()
            except Exception as error:state='error';reason='MPU_sleep_failed: '+str(error)
        elapsed=min(cfg.MAX_SESSION_MS,max(0,time.ticks_diff(time.ticks_ms(),start)))
        if state!='error':state='stopped'
        pose(elapsed,reason=reason,calibration=summary)
        if off_ok:status(elapsed)
        else:write({'schema':STATUS_SCHEMA,'deviceSession':session,'sequence':status_sequence,'elapsedMs':elapsed,
                    'state':'error','pcaOk':False,'armed':False,'armId':motors.arm_id,'channelsUs':pca.pulses,
                    'reason':reason,'allOffVerified':False})
        print('# Integrated session ended; no automatic restart.')

def wait_and_run():
    pca=None
    try:
        bus=SoftI2C(sda=Pin(8),scl=Pin(9),freq=100000,timeout=20000)
        pca=PCA9685(bus);pca.initialize()
        print('# CAVE_INTEGRATED_READY: START wait60s; PCA OFF; total300s; pose+hardware USB bridge.')
        commands=Commands();started=time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(),started)<60000:
            command=commands.read()
            if command=='START':run_session(bus,pca,commands);return
            if command=='STOP':return
            time.sleep_ms(10)
        print('# START timeout; no automatic restart.')
    except KeyboardInterrupt:print('# Interrupted; no automatic restart.')
    except Exception as error:print('# Integrated initialization error: '+str(error))
    finally:
        if pca:
            try:pca.all_off()
            except Exception as error:print('# PCA OFF could not be confirmed: '+str(error))
