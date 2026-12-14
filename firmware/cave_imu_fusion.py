"""CAVE IMU math; shared with CPython tests. Quaternion [x,y,z,w]."""
import math

def norm(v): return math.sqrt(sum(x*x for x in v))
def unit(v):
    n=norm(v)
    if n<1e-12: raise ValueError('zero vector')
    return [x/n for x in v]
def cross(a,b): return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
def mul(a,b):
    x,y,z,w=a;X,Y,Z,W=b
    return [w*X+x*W+y*Z-z*Y,w*Y-x*Z+y*W+z*X,w*Z+x*Y-y*X+z*W,w*W-x*X-y*Y-z*Z]
def inv(q):return [-q[0],-q[1],-q[2],q[3]]
def rotate(q,v): return mul(mul(q,[v[0],v[1],v[2],0]),inv(q))[:3]
def align_up(accel):
    a=unit(accel);b=[0,1,0];d=sum(x*y for x,y in zip(a,b))
    if d<-.999999:return [1,0,0,0]
    return unit(cross(a,b)+[1+d])
def validate_mapping(mapping):
    if sorted(abs(i) for i in mapping)!=[1,2,3]:raise ValueError('AXIS_MAP must be a signed permutation of 1,2,3')
    basis=[[0,0,0] for _ in range(3)]
    for row,i in enumerate(mapping):basis[row][abs(i)-1]=1 if i>0 else -1
    if sum(x*y for x,y in zip(basis[0],cross(basis[1],basis[2])))!=1:raise ValueError('AXIS_MAP must preserve right handed axes')
def remap(v,mapping):return [v[abs(i)-1]*(1 if i>0 else -1) for i in mapping]

class Calibration:
    """Finite-window stationary estimate; Welford variance avoids float32 cancellation."""
    def __init__(self,gravity=9.80665,gyro_std_max=.035):
        self.gravity=gravity;self.gyro_std_max=gyro_std_max;self.count=0;self.bad=0
        self.accel=[0.,0.,0.];self.gyro=[0.,0.,0.];self.a2=[0.,0.,0.];self.g2=[0.,0.,0.]
    def add(self,accel,gyro):
        self.count+=1
        if not .9*self.gravity<norm(accel)<1.1*self.gravity or norm(gyro)>.12:self.bad+=1
        for values,mean,m2 in ((accel,self.accel,self.a2),(gyro,self.gyro,self.g2)):
            for i in range(3):
                delta=values[i]-mean[i];mean[i]+=delta/self.count;m2[i]+=delta*(values[i]-mean[i])
    def summary(self):
        n=max(1,self.count)
        astd=[math.sqrt(max(0,x/n)) for x in self.a2];gstd=[math.sqrt(max(0,x/n)) for x in self.g2]
        failed=[]
        if self.count<100:failed.append('sample_count')
        if self.bad/n>.05:failed.append('moving_fraction')
        if max(gstd)>self.gyro_std_max:failed.append('gyro_variance')
        if max(astd)>.08*self.gravity:failed.append('accel_variance')
        return {'phase':'failed' if failed else 'complete','progress':1,'stationary':not bool(failed),
                'samples':self.count,'movingFraction':self.bad/n,'gyroStdRadS':gstd,'accelStdMps2':astd,
                'gyroBiasRadS':list(self.gyro),'gyroStdLimitRadS':self.gyro_std_max,'failedChecks':failed}

class Fusion:
    def __init__(self,accel,bias,gravity=9.80665,gain=1.5):
        self.q=align_up(accel);self.zero=inv(self.q);self.bias=list(bias);self.gravity=gravity;self.gain=gain
    def update(self,accel,gyro,dt):
        if not 0<dt<=.1:raise ValueError('sampling gap exceeds 100ms; restart session')
        omega=[gyro[i]-self.bias[i] for i in range(3)]
        magnitude=norm(accel)/self.gravity
        if .9<magnitude<1.1:
            predicted=rotate(inv(self.q),[0,1,0]);error=cross(unit(accel),predicted)
            omega=[omega[i]+self.gain*error[i] for i in range(3)]
        speed=norm(omega)
        if speed>1e-12:
            half=speed*dt/2;delta=[x/speed*math.sin(half) for x in omega]+[math.cos(half)]
            self.q=unit(mul(self.q,delta))
        # Relative rotation in the calibrated, gravity-aligned frame.
        return unit(mul(self.q,self.zero))
    def recenter(self):self.zero=inv(self.q)
