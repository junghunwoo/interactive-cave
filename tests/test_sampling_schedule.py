"""Reproduce115200-baud write stalls without accessing a board or network."""
from pathlib import Path
import sys,types,json,math
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'firmware'))
sys.modules['machine']=types.SimpleNamespace(Pin=object,SoftI2C=object,unique_id=lambda:b'offline-test')
import cave_integrated as app

class Clock:
    def __init__(self):self.now=0
    def ticks_ms(self):return self.now
    def ticks_diff(self,a,b):return a-b
    def sleep_ms(self,n):self.now+=n
class Sensor:
    def __init__(self,clock):self.clock=clock;self.slept=False
    def read(self):self.clock.now+=3;return [0,9.80665,0],[0,0,0],24
    def sleep(self):self.slept=True
class Driver:
    def __init__(self):self.pulses=[None]*4
    def all_off(self):self.pulses=[None]*4
    def health(self):clock.now+=3
class Commands:
    def __init__(self):self.last=-1
    def read(self):
        if clock.now//500!=self.last:self.last=clock.now//500;return 'PING'
        return None
clock=Clock();sensor=Sensor(clock);driver=Driver();packets=[];max_write=0
app.time=clock;app.MPU6050=lambda bus:sensor
def slow_usb(packet):
    global max_write
    duration=math.ceil(len((json.dumps(packet)+'\n').encode())*1000/11520)
    max_write=max(max_write,duration);clock.now+=duration;packets.append(packet)
app.write=slow_usb
app.run_session(None,driver,Commands())
assert any(p.get('state')=='tracking' for p in packets)
assert not any(p.get('state')=='error' for p in packets)
assert packets[-1]['reason']=='duration_limit' and packets[-1]['elapsedMs']==300000
assert packets[-1]['allOffVerified'] and driver.pulses==[None]*4 and sensor.slept
assert 0<packets[-1]['sampleTiming']['maxGapMs']<=100
assert clock.now<300500
print(json.dumps({'finite_300s_slow_USB_test':'passed','max_sample_gap_ms':packets[-1]['sampleTiming']['maxGapMs'],'max_write_ms':max_write,'motor_commands':0}))
