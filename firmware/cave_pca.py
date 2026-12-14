"""PCA9685: bounded I2C, all-off readback, simultaneous four-channel write."""
import time

class PCA9685:
    ADDRESS=0x40
    OSCILLATOR_HZ=25000000
    PRESCALE=121
    def __init__(self,bus):self.bus=bus;self.pulses=[None]*4
    def write(self,reg,data):self.bus.writeto_mem(self.ADDRESS,reg,data)
    def read(self,reg,count):
        result=self.bus.readfrom_mem(self.ADDRESS,reg,count)
        if len(result)!=count:raise OSError('short PCA read')
        return result
    def all_off(self):
        self.write(0xFD,b'\x10')
        if not all(self.read(9+4*i,1)[0]&16 for i in range(16)):
            raise OSError('PCA FULL_OFF verification failed')
        self.pulses=[None]*4
    def initialize(self):
        self.all_off()
        if self.read(0,1)[0]&64:raise OSError('PCA external clock; power cycle required')
        self.write(0,b'\x20');time.sleep_ms(1)
        self.write(0xFA,b'\x00\x00\x00\x10');self.write(1,b'\x04')
        self.write(0,b'\x30');self.write(0xFE,bytes((self.PRESCALE,)))
        self.write(0,b'\x20');time.sleep_ms(1)
        self.write(0xFA,b'\x00\x00\x00\x10');self.health();self.all_off()
    def health(self):
        if self.read(0,2)!=b'\x20\x04' or self.read(0xFE,1)[0]!=self.PRESCALE:
            raise OSError('PCA reset/configuration changed; no automatic recovery')
    def apply(self,pulses):
        if not isinstance(pulses,list) or len(pulses)!=4 or any(type(p) is not int or not 600<=p<=2150 for p in pulses):
            raise ValueError('PCA requires four600..2150us integer pulses')
        self.health();data=bytearray()
        for pulse in pulses:
            ticks=(pulse*self.OSCILLATOR_HZ+500000*(self.PRESCALE+1))//(1000000*(self.PRESCALE+1))
            data.extend(bytes((0,0,ticks&255,(ticks>>8)&15)))
        self.write(6,data)
        if self.read(6,16)!=bytes(data):raise OSError('PCA command readback failed')
        self.pulses=list(pulses)
