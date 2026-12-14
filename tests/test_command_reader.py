"""A slow incoming command must span sample loops without losing data."""
from pathlib import Path
import sys,types
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'firmware'))
sys.modules['machine']=types.SimpleNamespace(Pin=object,SoftI2C=object,unique_id=lambda:b'test')
import cave_integrated as app
class Clock:
    def __init__(self):self.now=0
    def ticks_us(self):return self.now
    def ticks_diff(self,a,b):return a-b
class Input:
    def __init__(self):self.data=bytearray();self.buffer=self
    def read(self,n):
        clock.now+=500;out=bytes(self.data[:n]);del self.data[:n];return out
class Poll:
    def register(self,*args):pass
    def poll(self,timeout):return [(0,1)] if stream.data else []
clock=Clock();stream=Input();app.time=clock;app.sys=types.SimpleNamespace(stdin=stream)
app.select=types.SimpleNamespace(poll=Poll,POLLIN=1)
reader=app.Commands();payload='HW '+('a'*600);stream.data.extend((payload+'\nPING\n').encode())
lines=[];passes=0
while stream.data:
    before=clock.now;line=reader.read();passes+=1;assert clock.now-before<=8000
    if line:lines.append(line)
    assert passes<200
assert lines==[payload,'PING'] and passes>1
stream.data.extend(b'x'*2100+b'\nSTOP\n');lines=[]
for _ in range(300):
    line=reader.read()
    if line:lines.append(line)
    if not stream.data:break
assert lines==['STOP'] and reader.length==0 and not reader.discard
print('Slow byte stream limited to8ms per pass; fragmented commands and overlength recovery passed.')
