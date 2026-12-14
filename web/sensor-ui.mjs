import { PoseReceiver, DisplayPose, anglesFromQuaternion, inverseQuaternion, multiplyQuaternion, quaternionFromAngles, poseSchema, sessionLimitMs } from './pose.mjs';
import { createFaceRenderer } from './face.mjs';

export function createSensorUI(onPose,onMode) {
  const el=id=>document.getElementById(id),clock=()=>performance.now();
  const receiver=new PoseReceiver(),displayPose=new DisplayPose();let face;
  try{face=createFaceRenderer(el('face-renderer'));}catch(e){el('sensor-status').textContent=e.message;}
  let mode='manual',active=false,started=0,lastQ=[0,0,0,1],reference=[0,0,0,1],display=[0,0,0,1];
  let port,reader,writer,serialTask,demoTimer,timer,timerToken=0,buffer='',overlong=false,invalid=0;
  let log=[],logSize=0,lastStartSent=0,lastUsbPing=0;
  let poseFrame,latestPosition=null;
  const format=v=>(v*180/Math.PI).toFixed(1)+'°';
  function status(text){el('sensor-status').textContent=text;}
  function draw(q){display=q;face?.draw(q);const angles=anglesFromQuaternion(q);
    for(const key of ['yaw','pitch','roll'])el('pose-'+key).textContent=format(angles[key]);
    el('face-renderer').dataset.quaternion=JSON.stringify(q);
  }
  function applyDisplay(q){draw(q);onPose(anglesFromQuaternion(q),latestPosition);}
  function cancelPoseFrame(){if(poseFrame!=null)cancelAnimationFrame(poseFrame);poseFrame=undefined;}
  function animatePose(){
    poseFrame=undefined;
    const now=clock();
    if(!active||now-started>=sessionLimitMs||receiver.last?.state!=='tracking'||receiver.isStale(now))return;
    applyDisplay(displayPose.step(now));
    if(displayPose.moving())poseFrame=requestAnimationFrame(animatePose);
  }
  function updateDisplay(){
    const q=displayPose.setTarget(multiplyQuaternion(reference,lastQ),clock());
    applyDisplay(q);
    if(displayPose.moving()&&poseFrame==null)poseFrame=requestAnimationFrame(animatePose);
  }
  function setMode(next){mode=next;el('sensor-source').textContent=({manual:'수동 입력',demo:'모의 센서',usb:'USB 센서',mqtt:'EMQX 센서'})[mode];
    for(const b of document.querySelectorAll('[data-input-mode]'))b.setAttribute('aria-pressed',String(b.dataset.inputMode===next));onMode(mode);
  }
  function begin(next){receiver.reset();displayPose.reset();latestPosition=null;reference=[0,0,0,1];lastQ=[0,0,0,1];invalid=0;log=[];logSize=0;lastStartSent=0;lastUsbPing=0;el('sensor-log').disabled=true;el('pose-invalid').textContent='0';started=clock();active=true;setMode(next);el('sensor-stop').disabled=false;el('pose-calibration').textContent='대기';}
  function command(s){if(!writer)return Promise.resolve();return writer.write(new TextEncoder().encode(s+'\n'));}
  async function closeSerial(){
    const r=reader;reader=undefined;
    if(r){try{await r.cancel();}catch{}try{await serialTask;}catch{} }
    if(writer){try{writer.releaseLock();}catch{}writer=undefined;}
    const p=port;port=undefined;if(p){try{await p.close();}catch{}}
  }
  async function stop(reason='사용자 정지',sendStop=true){
    timerToken++;active=false;clearInterval(demoTimer);demoTimer=undefined;cancelPoseFrame();
    if(sendStop){try{await command('STOP');}catch{}}
    await closeSerial();
    status(reason+' · 마지막 자세 고정');el('sensor-stop').disabled=true;el('sensor-age').textContent='종료';
    el('sensor-usb').disabled=false;el('sensor-mqtt').disabled=false;el('sensor-demo').disabled=false;
  }
  function receive(payload,source){
    if(!active||source!==mode||clock()-started>=sessionLimitMs)return false;
    const p=receiver.accept(payload,clock());
    if(!p){invalid++;el('pose-invalid').textContent=String(invalid);return false;}
    const clean={};for(const key of ['schema','deviceId','session','sequence','sampleMs','elapsedMs','state','orientation','position','accelMps2','gyroRadS','calibration','temperatureC','quality','reason'])if(p[key]!==undefined)clean[key]=p[key];
    const line=JSON.stringify(clean)+'\n';log.push(line);logSize+=line.length;
    while(logSize>8000000||log.length>6500)logSize-=log.shift().length;
    el('pose-raw').textContent=JSON.stringify(clean,null,2);el('sensor-log').disabled=false;
    el('pose-device').textContent=p.deviceId;
    el('pose-calibration').textContent=p.state==='calibrating'?(p.calibration?.phase==='preparing'?`준비 ${Math.ceil((p.calibration.remainingMs??0)/1000)}초`:`${Math.round(Math.min(1,Math.max(0,p.calibration?.progress??0))*100)}%`):(p.state==='tracking'?'완료':p.state);
    el('pose-xyz').textContent=p.position ? p.position.xyzM.map(v=>v.toFixed(3)).join(' / ')+' m' : '미측정 · 위치 입력 유지';
    if(p.state==='stopped'||p.state==='error'){
      const moved=p.state==='error'&&typeof p.reason==='string'&&p.reason.startsWith('calibration moved');
      void stop(moved?`교정 실패 · 움직임 ${((p.calibration?.movingFraction??0)*100).toFixed(1)}% · 손을 받쳐 정지한 뒤 실행기를 다시 시작해 주세요`:(p.state==='error'?'센서 오류':'센서 시험 종료')+(typeof p.reason==='string'?' · '+p.reason.slice(0,180):''),false);return true;
    }
    if(p.state==='calibrating'){status(p.calibration?.phase==='preparing'?'준비 중 · 센서를 잡고 정면으로 정렬해 주세요. 이어서 10초간 정지합니다.':'기준 자세 교정 중 · 정면을 보고 가만히 있어 주세요');return true;}
    lastQ=p.orientation.quaternion;
    latestPosition=p.position;updateDisplay();
    status((mode==='demo'?'모의 데이터':'실제 센서 데이터')+(p.position?' · 회전 추정 / 웹캠 위치 입력':' · 회전 추정 / XYZ 미측정')+(p.quality?.gravityCorrection===false?' · 가속 중: 중력 보정 제외':''));
    return true;
  }
  async function readSerial(p){
    const decoder=new TextDecoder();const local=p.readable.getReader();reader=local;
    try{
      while(active&&mode==='usb'){
        const {done,value}=await local.read();if(done)break;
        const text=decoder.decode(value,{stream:true});
        for(const char of text){
          if(char==='\n'){
            if(!overlong&&buffer.trim().startsWith('{'))receive(buffer.trim(),'usb');
            buffer='';overlong=false;
          }else if(!overlong){buffer+=char;if(buffer.length>4096){buffer='';overlong=true;}}
        }
      }
    }catch(e){if(active)status('USB 읽기 오류 · '+e.message);}
    finally{try{local.releaseLock();}catch{}if(reader===local)reader=undefined;}
    if(active&&mode==='usb')void stop('USB 연결 종료');
  }
  let connecting=false;
  el('sensor-usb').addEventListener('click',async()=>{
    if(connecting)return;
    if(!navigator.serial){status('Chrome/Edge의 HTTPS 또는 localhost에서 USB를 연결해 주세요.');return;}
    connecting=true;el('sensor-usb').disabled=true;
    const token=++timerToken;
    try{
      // Keep the device chooser within the user gesture; no automatic port access.
      const selected=await navigator.serial.requestPort();
      if(token!==timerToken)return;
      await stop('입력 전환');
      port=selected;await port.open({baudRate:115200});
      await port.setSignals({dataTerminalReady:true,requestToSend:false});
      if(!port.readable||!port.writable)throw Error('USB 읽기/쓰기 스트림이 없습니다.');
      writer=port.writable.getWriter();buffer='';overlong=false;begin('usb');
      serialTask=readSerial(port);await command('START');status('USB 연결됨 · START 전송 · 센서 응답 대기');
    }catch(e){await stop('USB 연결 실패');status(e.name==='NotFoundError'?'USB 포트 선택 취소':'USB 연결 실패 · '+e.message);}
    finally{connecting=false;el('sensor-usb').disabled=false;}
  });
  async function useMqtt(){
    await stop('입력 전환');begin('mqtt');status('EMQX 자세 수신 대기 · 아래 연결 설정에서 브로커에 연결하세요.');
  }
  el('sensor-mqtt').addEventListener('click',()=>void useMqtt());
  async function useDemo({skipCalibration=false}={}){
    await stop('입력 전환');begin('demo');let sequence=0;const session=crypto.randomUUID?.()??String(Date.now());
    demoTimer=setInterval(()=>{
      const t=clock()-started+(skipCalibration?13000:0),calElapsed=Math.max(0,t-3000),tracking=calElapsed>=10000;
      receive({schema:poseSchema,deviceId:'browser-demo',session,sequence:sequence++,sampleMs:Math.round(t),elapsedMs:Math.round(t),state:tracking?'tracking':'calibrating',
        orientation:tracking?{quaternion:quaternionFromAngles({yaw:.6*Math.sin((t-13000)/2200),pitch:.25*Math.sin((t-13000)/1600),roll:.18*Math.sin((t-13000)/1900)})}:null,
        position:null,calibration:{phase:t<3000?'preparing':tracking?'complete':'collecting',remainingMs:t<3000?3000-t:Math.max(0,10000-calElapsed),progress:Math.min(1,calElapsed/10000)}},'demo');
    },50);
  }
  el('sensor-demo').addEventListener('click',()=>void useDemo());
  el('sensor-manual').addEventListener('click',async()=>{await stop('수동 입력');setMode('manual');status('수동 슬라이더 · 실제 센서 미연결');el('pose-xyz').textContent='미측정 · 위치 입력 유지';});
  el('sensor-stop').addEventListener('click',()=>void stop());
  el('sensor-log').addEventListener('click',()=>{
    const url=URL.createObjectURL(new Blob(log,{type:'application/x-ndjson'})),a=document.createElement('a');a.href=url;a.download='cave-pose-'+mode+'.ndjson';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  el('sensor-neutral').addEventListener('click',()=>{
    if(mode==='manual'){draw([0,0,0,1]);onPose({yaw:0,pitch:0,roll:0},null);return;}
    if(!active||receiver.last?.state!=='tracking'||receiver.isStale(clock())){status('최신 회전 데이터가 있을 때 정면을 지정할 수 있습니다.');return;}
    reference=inverseQuaternion(lastQ);cancelPoseFrame();displayPose.reset();draw([0,0,0,1]);onPose({yaw:0,pitch:0,roll:0},null);status('현재 자세를 정면으로 설정 · 5분 제한은 유지');
  });
  el('sensor-soften').addEventListener('change',()=>{
    displayPose.enabled=el('sensor-soften').checked;
    if(active&&receiver.last?.state==='tracking'&&!receiver.isStale(clock())){cancelPoseFrame();updateDisplay();}
  });
  for(const button of document.querySelectorAll('[data-face-view]'))button.addEventListener('click',()=>{
    face?.setView(button.dataset.faceView);for(const b of document.querySelectorAll('[data-face-view]'))b.setAttribute('aria-pressed',String(b===button));draw(display);
  });
  new ResizeObserver(()=>draw(display)).observe(el('face-renderer'));
  timer=setInterval(()=>{
    if(!active)return;
    const elapsed=clock()-started;el('sensor-remaining').textContent=Math.max(0,Math.ceil((sessionLimitMs-elapsed)/1000))+'초';
    if(elapsed>=sessionLimitMs){void stop('5분 제한 도달');return;}
    if(mode==='usb'&&elapsed-lastUsbPing>=800){lastUsbPing=elapsed;void command('PING').catch(()=>{});}
    if(mode==='usb'&&receiver.receivedAt==null){
      if(elapsed>=5000){void stop('5초간 센서 응답 없음 · 보드의 START 대기 프로그램 확인');return;}
      if(elapsed-lastStartSent>=1000){lastStartSent=elapsed;void command('START').catch(()=>{});}
    }
    el('sensor-age').textContent=receiver.receivedAt==null?'대기':Math.round(clock()-receiver.receivedAt)+' ms';
    if(receiver.isStale(clock())&&receiver.receivedAt!=null)status('데이터 끊김 · 마지막 자세 고정 / 센서 연결 확인');
  },200);
  window.addEventListener('pagehide',()=>{clearInterval(timer);void stop('페이지 종료');});
  draw(display);
  return {receiveMqtt:payload=>receive(payload,'mqtt'),renderManual:angles=>{if(mode==='manual')draw(quaternionFromAngles(angles));},stop,
    useMqtt,useDemo,getMode:()=>mode};
}
