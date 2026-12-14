"""Offline protocol/fusion checks; never opens a device or network connection."""
from pathlib import Path
import sys,copy,math
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'firmware'))
from cave_final_protocol import MotorLease,valid_command,COMMAND_SCHEMA
from cave_imu_fusion import Fusion,validate_mapping
for file in (ROOT/'firmware').glob('*.py'):compile(file.read_text(encoding='utf-8'),str(file),'exec')
validate_mapping((1,3,-2));fusion=Fusion([0,9.80665,0],[0,0,0])
for _ in range(100):q=fusion.update([0,9.80665,0],[0,0,0],.01)
assert max(abs(x-y) for x,y in zip(q,[0,0,0,1]))<1e-6
class Driver:
    def __init__(self):self.pulses=[None]*4
    def apply(self,values):self.pulses=values
    def all_off(self):self.pulses=[None]*4
d=Driver();lease=MotorLease(d,'board');p={'schema':COMMAND_SCHEMA,'deviceSession':'board','session':'browser','armId':'arm1',
 'sequence':0,'action':'ARM','sentAtMs':1000,'expiresAtMs':1750,
 'channels':[{'channel':i,'targetMm':mm,'pulseUs':int(600+1550*mm/30+.5)} for i,mm in enumerate([0,15,30,10])]}
assert valid_command(p,'board',1000) and not valid_command(p,'board',1750)
assert not lease.handle(p,0,False) and d.pulses==[None]*4
assert lease.handle(p,13000,True) and d.pulses==[600,1375,2150,1117]
assert not lease.handle(p,13050,True)
lease.tick(14500);assert not lease.armed and d.pulses==[None]*4
p['sequence']=1;p['action']='TARGET';assert not lease.handle(p,15000,True)
print('Firmware compilation, neutral fusion, command validation, explicit ARM and1500ms OFF passed; no hardware accessed.')
