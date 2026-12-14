"""Shared downlink validation and motor lease. No network or machine imports."""
import math
COMMAND_SCHEMA='ipc.cave.hardware.command.v1'
STATUS_SCHEMA='ipc.cave.hardware.status.v1'
COMMAND_TOPIC='ipc/cave/v1/hardware/command'
STATUS_TOPIC='ipc/cave/v1/hardware/status'
POSE_TOPIC='ipc/cave/v1/pose'
COMMAND_LEASE_MS=1500

def valid_command(p,device_session=None,now_ms=None):
    finite=lambda v:type(v) in (int,float) and math.isfinite(v)
    text=lambda v:isinstance(v,str) and 0<len(v)<=96
    if not isinstance(p,dict) or p.get('schema')!=COMMAND_SCHEMA:return False
    if not all(text(p.get(k)) for k in ('deviceSession','session','armId')):return False
    if device_session is not None and p['deviceSession']!=device_session:return False
    if type(p.get('sequence')) is not int or p['sequence']<0:return False
    if p.get('action') not in ('ARM','TARGET','DISARM'):return False
    if not finite(p.get('sentAtMs')) or not finite(p.get('expiresAtMs')):return False
    if not 0<p['expiresAtMs']-p['sentAtMs']<=1000:return False
    if now_ms is not None and not p['sentAtMs']-250<=now_ms<p['expiresAtMs']:return False
    channels=p.get('channels')
    if not isinstance(channels,list) or len(channels)!=4:return False
    for index,ch in enumerate(channels):
        if not isinstance(ch,dict) or type(ch.get('channel')) is not int or ch['channel']!=index:return False
        mm=ch.get('targetMm');pulse=ch.get('pulseUs')
        if not finite(mm) or not 0<=mm<=30 or type(pulse) is not int:return False
        if not 600<=pulse<=2150 or pulse!=int(600+1550*mm/30+.5):return False
    return True

class MotorLease:
    def __init__(self,driver,device_session):
        self.driver=driver;self.device_session=device_session;self.armed=False
        self.owner='';self.arm_id='';self.sequence=-1;self.last_command=0;self.reason='initial_off'
    def off(self,reason):
        self.driver.all_off();self.armed=False;self.reason=reason
    def tick(self,elapsed):
        if self.armed and elapsed-self.last_command>=COMMAND_LEASE_MS:self.off('command_timeout')
    def handle(self,p,elapsed,tracking):
        self.tick(elapsed)
        if not valid_command(p,self.device_session):return False
        same=p['session']==self.owner and p['armId']==self.arm_id
        if same and p['sequence']<=self.sequence:return False
        if p['action']=='DISARM':
            self.off('browser_disarm')
            if same:self.sequence=p['sequence']
            return True
        if not tracking:return False
        if p['action']=='ARM':
            if self.armed and not same:return False
            if not self.armed and p['armId']==self.arm_id:return False
            self.owner=p['session'];self.arm_id=p['armId']
        elif not self.armed or not same:return False
        self.driver.apply([ch['pulseUs'] for ch in p['channels']])
        self.armed=True;self.sequence=p['sequence'];self.last_command=elapsed;self.reason='command_applied'
        return True
