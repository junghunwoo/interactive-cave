"""USB NDJSON MicroPython sensor trial. No Wi-Fi, no motor outputs, bounded duration."""
import sys,time,math,os
try: import ujson as json
except ImportError: import json
try: import ustruct as struct
except ImportError: import struct
try: import uselect as select
except ImportError: import select
from machine import Pin,SoftI2C,unique_id
from cave_imu_fusion import Fusion,Calibration,norm,validate_mapping,remap
import cave_imu_config as cfg

class MPU6050:
    def __init__(self,bus=None):
        self.bus=bus if bus is not None else SoftI2C(sda=Pin(cfg.SDA_PIN),scl=Pin(cfg.SCL_PIN),freq=100000,timeout=20000)
        self.address=cfg.I2C_ADDRESS
        if self.address not in self.bus.scan():raise OSError('MPU6050 address not detected; check SDA/SCL/VCC/GND and 0x68/0x69')
        who=self.bus.readfrom_mem(self.address,0x75,1)[0]
        if who!=0x68:raise OSError('WHO_AM_I is not MPU6050: '+hex(who))
        try:
            for register,value in [(0x6B,0x01),(0x1A,3),(0x19,9),(0x1B,0),(0x1C,0)]:self.bus.writeto_mem(self.address,register,bytes([value]))
            time.sleep_ms(100)
        except BaseException:
            try:self.sleep()
            except OSError:pass
            raise
    def read(self):
        ax,ay,az,temp,gx,gy,gz=struct.unpack('>hhhhhhh',self.bus.readfrom_mem(self.address,0x3B,14))
        accel=remap([v*cfg.GRAVITY/16384 for v in (ax,ay,az)],cfg.AXIS_MAP)
        gyro=remap([v*math.pi/(180*131) for v in (gx,gy,gz)],cfg.AXIS_MAP)
        return accel,gyro,temp/340+36.53
    def sleep(self):self.bus.writeto_mem(self.address,0x6B,b'\x40')

class Commands:
    def __init__(self):self.poll=select.poll();self.poll.register(sys.stdin,select.POLLIN);self.buffer=''
    def read(self):
        # Bound each poll/read pass even if a host floods the command stream.
        for _ in range(128):
            if not self.poll.poll(0):return None
            char=sys.stdin.read(1)
            if not char:return None
            if char in '\r\n':
                result=self.buffer.strip().upper();self.buffer=''
                if result:return result
            elif len(self.buffer)<64:self.buffer+=char
        return None

def wait_and_run():
    validate_mapping(cfg.AXIS_MAP)
    if not (0<=cfg.PREPARE_MS<=10000 and 1000<=cfg.CALIBRATION_MS and cfg.PREPARE_MS+cfg.CALIBRATION_MS<cfg.MAX_SESSION_MS<=300000):raise ValueError('invalid bounded calibration/session configuration')
    commands=Commands();idle=time.ticks_ms()
    print('# CAVE IMU ready: START within120s. STOP/Ctrl-C supported. No autorun after session.')
    while time.ticks_diff(time.ticks_ms(),idle)<120000:
        c=commands.read()
        if c=='START':break
        if c=='STOP':return
        time.sleep_ms(10)
    else:
        print('# START timeout; returning to REPL');return
    run_session(commands)

def run_session(commands):
    start=time.ticks_ms();sequence=0;sensor=None
    session=''.join('%02x'%b for b in unique_id())+'-'+''.join('%02x'%b for b in os.urandom(8))
    last_send=-1000;last_elapsed=0;state='calibrating';reason='duration_limit';calibration_summary=None
    def emit(state,elapsed,**extra):
        nonlocal sequence
        packet={'schema':'ipc.cave.pose.v1','deviceId':cfg.DEVICE_ID,'session':session,'sequence':sequence,
                'sampleMs':elapsed,'elapsedMs':elapsed,'state':state,'orientation':None,'position':None}
        packet.update(extra);sys.stdout.write(json.dumps(packet)+'\n');sequence+=1
    try:
        sensor=MPU6050();cal_start=time.ticks_ms();cal=Calibration(cfg.GRAVITY,cfg.CALIBRATION_GYRO_STD_MAX);fused=None;previous=None
        while time.ticks_diff(time.ticks_ms(),start)<cfg.MAX_SESSION_MS:
            now=time.ticks_ms();elapsed=time.ticks_diff(now,start);last_elapsed=elapsed
            command=commands.read()
            if command=='STOP':reason='host_stop';break
            if command=='RECENTER' and fused:fused.recenter()
            accel,gyro,temperature=sensor.read()
            calibration_elapsed=time.ticks_diff(now,cal_start)-cfg.PREPARE_MS
            progress=max(0,min(1,calibration_elapsed/cfg.CALIBRATION_MS))
            q=None;force_send=False
            if fused is None and calibration_elapsed<0:
                calibration={'phase':'preparing','progress':0,'remainingMs':-calibration_elapsed,'stationary':False}
            elif fused is None and progress<1:
                cal.add(accel,gyro)
                calibration={'phase':'collecting','progress':progress,'remainingMs':cfg.CALIBRATION_MS-calibration_elapsed,
                             'stationary':cal.bad/max(1,cal.count)<=.05}
            elif fused is None:
                calibration_summary=cal.summary()
                if calibration_summary['failedChecks']:raise ValueError('calibration moved: '+','.join(calibration_summary['failedChecks']))
                fused=Fusion(cal.accel,cal.gyro,cfg.GRAVITY,cfg.TILT_GAIN);previous=now;state='tracking';q=[0,0,0,1]
                calibration=calibration_summary;force_send=True
            else:
                dt=time.ticks_diff(now,previous)/1000;previous=now;q=fused.update(accel,gyro,dt)
                calibration={'phase':'complete','progress':1,'stationary':True}
            if force_send or elapsed-last_send>=cfg.PUBLISH_MS:
                emit(state,elapsed,orientation={'quaternion':q} if q else None,accelMps2=accel,gyroRadS=gyro,
                     calibration=calibration,temperatureC=temperature,
                     quality={'gravityCorrection':bool(fused and .9<norm(accel)/cfg.GRAVITY<1.1),'yawAbsolute':False})
                last_send=elapsed
            remaining=cfg.SAMPLE_MS-time.ticks_diff(time.ticks_ms(),now)
            if remaining>0:time.sleep_ms(remaining)
        emit('stopped',min(cfg.MAX_SESSION_MS,max(last_elapsed,time.ticks_diff(time.ticks_ms(),start))),reason=reason)
    except KeyboardInterrupt:
        emit('stopped',min(cfg.MAX_SESSION_MS,time.ticks_diff(time.ticks_ms(),start)),reason='keyboard_interrupt')
    except Exception as error:
        emit('error',min(cfg.MAX_SESSION_MS,time.ticks_diff(time.ticks_ms(),start)),reason=str(error),calibration=calibration_summary)
    finally:
        if sensor:
            try:sensor.sleep()
            except OSError:pass
        print('# Session ended. Returning to REPL; no automatic restart.')
