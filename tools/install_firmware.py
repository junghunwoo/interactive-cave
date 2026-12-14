"""Back up live board files, upload the finite test, probe with all channels OFF."""
from pathlib import Path
import argparse,hashlib,json,subprocess,sys,time
ROOT=Path(__file__).resolve().parents[1]
def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--port',default='COM6');args=parser.parse_args()
    def remote(parts,timeout=30):
        result=subprocess.run([sys.executable,'-X','utf8','-m','mpremote','connect',args.port,'resume',*parts],
                              capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=timeout)
        if result.returncode:raise RuntimeError(result.stdout+'\n'+result.stderr)
        return result.stdout
    def json_line(out):
        for line in out.splitlines():
            if line.startswith('{'):return json.loads(line)
        raise RuntimeError('No JSON response from board: '+out)
    before=json_line(remote(['exec',"import os,hashlib,binascii,json; print(json.dumps({n:binascii.hexlify(hashlib.sha256(open(n,'rb').read()).digest()).decode() for n in os.listdir() if n.endswith('.py')}))"]))
    backup=ROOT/'backups'/('before-final-'+time.strftime('%Y%m%d-%H%M%S'));backup.mkdir(parents=True,exist_ok=False)
    for name,digest in before.items():
        if Path(name).name!=name:raise RuntimeError('Unexpected board filename')
        remote(['fs','cp',':'+name,str(backup/name)])
        if hashlib.sha256((backup/name).read_bytes()).hexdigest()!=digest:raise RuntimeError('Backup mismatch: '+name)
    (backup/'BOARD_BACKUP_CHECK.json').write_text(json.dumps({'port':args.port,'sha256':before,'all_match':True},indent=2)+'\n',encoding='utf-8')
    print('Live board backup verified:',backup,flush=True)
    files=['cave_final_protocol.py','cave_pca.py','cave_imu_fusion.py','cave_imu_config.py','cave_imu.py','cave_integrated.py','main.py']
    upload=[]
    for name in files:
        if upload:upload+=['+']
        upload+=['fs','cp',str(ROOT/'firmware'/name),':'+name]
    remote(upload)
    hashes=json_line(remote(['exec',"import hashlib,binascii,json; names=['cave_final_protocol.py','cave_pca.py','cave_imu_fusion.py','cave_imu_config.py','cave_imu.py','cave_integrated.py','main.py']; print(json.dumps({n:binascii.hexlify(hashlib.sha256(open(n,'rb').read()).digest()).decode() for n in names}))"]))
    for name in files:
        if hashlib.sha256((ROOT/'firmware'/name).read_bytes()).hexdigest()!=hashes[name]:raise RuntimeError('Upload mismatch: '+name)
    print('Uploaded files verified7/7. Probing PCA/MPU with all outputs OFF; no START/MOVE.',flush=True)
    probe=json_line(remote(['exec',"import json; from machine import Pin,SoftI2C; from cave_pca import PCA9685; from cave_imu import MPU6050; b=SoftI2C(sda=Pin(8),scl=Pin(9),freq=100000,timeout=20000); d=PCA9685(b); d.initialize(); s=MPU6050(b); a,g,t=s.read(); s.sleep(); d.all_off(); print(json.dumps({'pca_ok':True,'all_off_verified':True,'mpu':{'ok':True,'accelMps2':a,'gyroRadS':g,'temperatureC':t},'i2c_addresses':b.scan()}))"]))
    report={'port':args.port,'backup':str(backup),'uploaded_sha256':hashes,'board_local_all_match':True,
            'probe':probe,'START_sent':False,'MOVE_sent':False,'physical_servo_test':False,
            'external_servo_power':'user reports disconnected; not electrically measured',
            'limitations':'No power voltage/current or OE pin level measurement; no PWM waveform or shaft motion measurement.'}
    (ROOT/'BOARD_INSTALL_CHECK.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PCA9685:', 'OK' if probe.get('pca_ok') else 'ERROR','/ ALL_OFF:',probe.get('all_off_verified'),flush=True)
    print('MPU6050:', 'OK' if probe.get('mpu',{}).get('ok') else 'ERROR',flush=True)
    print('Report:',ROOT/'BOARD_INSTALL_CHECK.json',flush=True)
    return 0 if probe.get('pca_ok') and probe.get('all_off_verified') and probe.get('mpu',{}).get('ok') else 1
if __name__=='__main__':raise SystemExit(main())
