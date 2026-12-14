import { openMqtt } from './mqtt.mjs';
import { parsePose, poseTopic } from './pose.mjs';
import { hardwareStatusTopic, parseHardwareStatus, validHardwareCommand } from './hardware.mjs';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function bounded(promise,ms,message) {
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms);})]).finally(()=>clearTimeout(timer));
}

export class BrowserBridge {
  constructor(options) {
    this.options=options;this.phase='idle';this.deviceSession=null;this.stopTask=null;
    this.serialLog=[];this.logSize=0;
    navigator.serial?.addEventListener?.('disconnect',event=>{
      if(this.port&&(event.target===this.port||event.port===this.port))void this.stop('ESP32 USB 분리');
    });
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&this.busy)void this.stop('페이지 숨김 · 전체 정지');});
    window.addEventListener('pagehide',()=>{if(this.busy)void this.stop('페이지 종료');});
  }
  get busy(){return this.phase!=='idle'||this.startPending===true;}
  get active(){return this.phase==='running';}
  notify(message){this.options.onState?.({phase:this.phase,message,deviceSession:this.deviceSession,allOffConfirmed:this.allOffConfirmed??false});}
  async startFromUserGesture(settings) {
    if(this.busy)return false;
    if(!navigator.serial){this.notify('Chrome/Edge에서 ESP32 USB 연결을 사용해 주세요.');return false;}
    if(!this.options.uiReady()){this.notify('먼저 1. MQTT 연결을 완료해 주세요.');return false;}
    // Device chooser is invoked directly within the click gesture, before any await.
    const selecting=navigator.serial.requestPort();
    this.didStart=false;this.terminalStatus=null;this.allOffConfirmed=false;
    this.startPending=true;
    this.phase='selecting';this.notify('ESP32 USB 장치를 선택해 주세요.');
    try {
      const selected=await selecting;
      if(this.phase!=='selecting')return false;
      await this.options.beforeStart?.();
      if(!this.options.uiReady())throw new Error('MQTT 연결이 종료됐습니다.');
      this.phase='opening';this.notify('페이지 내 USB 중계 MQTT 연결 중');
      await this.connectGateway(settings);
      if(this.phase!=='opening')return false;
      this.port=selected;
      await bounded(selected.open({baudRate:115200}),3000,'USB 포트를 열지 못했습니다. 다른 프로그램의 COM6 사용을 종료해 주세요.');
      if(this.phase!=='opening'){try{await selected.close();}catch{}return false;}
      await bounded(selected.setSignals({dataTerminalReady:true,requestToSend:false}),1000,'USB 신호 설정 시간 초과');
      if(!selected.readable||!selected.writable)throw new Error('USB 읽기/쓰기 스트림이 없습니다.');
      this.writer=selected.writable.getWriter();this.reader=selected.readable.getReader();this.tail=Promise.resolve();this.writeCount=0;
      this.buffer='';this.discard=false;this.deviceSession=null;this.poseSequence=-1;this.hwSequence=-1;
      this.pendingPose=null;this.pendingStatus=null;this.controls=[];this.latestTarget=null;this.commandSequences=new Map();
      this.serialLog=[];this.logSize=0;this.terminalStatus=null;this.allOffConfirmed=false;this.didStart=false;
      this.phase='resetting';this.notify('ESP32 준비 · 출력 OFF 확인 중');
      const ready=new Promise(resolve=>{this.resolveReady=resolve;});
      this.readTask=this.readSerial();
      await this.send('\x03\x03\x02');await delay(100);await this.send('\x04');
      await bounded(ready,10000,'ESP32 준비 응답 없음 · 현재 최종 펌웨어와 USB 포트를 확인해 주세요.');
      if(this.phase!=='resetting')return false;
      await this.options.beforeRun?.();
      if(this.phase!=='resetting')return false;
      this.phase='running';this.startedAt=performance.now();this.lastRx=this.startedAt;this.lastPing=0;
      this.nextPublish=0;this.nextPose=0;this.nextStatus=0;
      this.didStart=true;await this.send('START\n');
      this.timer=setInterval(()=>this.tick(),50);
      this.notify('USB·EMQX 연결 완료 · 3초 준비 후 10초간 정지 · 모터는 출력 OFF');
      return true;
    } catch(error) {
      const message=error.name==='NotFoundError'?'USB 장치 선택 취소':error.message;
      await this.stop(message);return false;
    } finally {
      this.startPending=false;
      this.options.onSettled?.();
    }
  }
  async connectGateway(settings) {
    let resolveReady,rejectReady;
    const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
    // Same two-client topology as the former Python bridge, now both clients live in this page.
    this.gateway=await openMqtt(settings.address,(message,ok)=>{
      if(ok)resolveReady();
      else {rejectReady(new Error(message));if(this.active)void this.stop('USB 중계 MQTT 연결 종료');}
    },()=>{}, {username:settings.username,password:settings.password,bridge:true,onHardwareCommand:p=>this.receiveCommand(p)});
    if(this.phase!=='opening'){this.gateway.end(true);this.gateway=null;resolveReady();throw new Error('연결이 취소됐습니다.');}
    await bounded(ready,9000,'USB 중계 MQTT 연결 시간 초과 · 인증/토픽 권한을 확인해 주세요.');
  }
  send(text,command=null,force=false) {
    if(!this.writer)return Promise.reject(new Error('USB 연결이 없습니다.'));
    if(this.writeCount>=8)return Promise.reject(new Error('USB 쓰기 대기 초과'));
    this.writeCount++;
    const operation=this.tail.catch(()=>{}).then(async()=>{
      if(command&&(!this.active||!validHardwareCommand(command,this.deviceSession)))return;
      if(this.phase==='stopping'&&!force)return;
      await bounded(this.writer.write(new TextEncoder().encode(text)),700,'USB 쓰기 응답 없음');
    }).finally(()=>{this.writeCount--;});
    this.tail=operation;return operation;
  }
  async readSerial() {
    const reader=this.reader,decoder=new TextDecoder();
    try {
      while(this.reader===reader&&this.phase!=='idle') {
        const {value,done}=await reader.read();if(done)break;
        for(const char of decoder.decode(value,{stream:true})) {
          if(char==='\n'){
            if(!this.discard)this.receiveSerial(this.buffer);
            this.buffer='';this.discard=false;
          }else if(!this.discard){this.buffer+=char;if(this.buffer.length>4096){this.buffer='';this.discard=true;}}
        }
      }
    } catch(error) {if(this.phase!=='stopping')void this.stop('USB 읽기 오류 · '+error.message);}
    finally {try{reader.releaseLock();}catch{}if(this.reader===reader)this.reader=null;}
    if(this.active)void this.stop('USB 연결 종료');
  }
  receiveSerial(line) {
    if(line.includes('# CAVE_INTEGRATED_READY:')){
      if(this.phase==='resetting')this.resolveReady?.();
      else if(this.active)void this.stop('보드가 재시작됐습니다 · 수동으로 다시 시작해 주세요.');
      return;
    }
    if(!['running','stopping'].includes(this.phase))return;
    const pose=parsePose(line),hw=pose?null:parseHardwareStatus(line);const p=pose??hw;
    if(!p)return;
    const session=pose?p.session:p.deviceSession;
    if(this.deviceSession&&session!==this.deviceSession){void this.stop('보드 세션이 바뀌었습니다');return;}
    this.deviceSession=session;
    if(pose){if(p.sequence<=this.poseSequence)return;this.poseSequence=p.sequence;this.pendingPose=p;}
    else{
      if(p.sequence<=this.hwSequence)return;this.hwSequence=p.sequence;this.pendingStatus=p;
      if(p.state==='stopped'||p.state==='error'){this.terminalStatus=p;this.allOffConfirmed=p.allOffVerified===true;}
    }
    this.lastRx=performance.now();
    const clean=JSON.stringify(p)+'\n';this.serialLog.push(clean);this.logSize+=clean.length;
    while(this.logSize>8000000||this.serialLog.length>6500)this.logSize-=this.serialLog.shift().length;
    if((p.state==='stopped'||p.state==='error')&&this.active)void this.stop(p.state==='error'?'보드 오류 · '+(p.reason??''):'보드 세션 종료');
  }
  receiveCommand(payload) {
    if(!this.active)return;
    let p;try{p=JSON.parse(payload);}catch{return;}
    if(!validHardwareCommand(p,this.deviceSession))return;
    const key=p.session,previous=this.commandSequences.get(key)??-1;
    if(p.sequence<=previous)return;
    if(!this.commandSequences.has(key)&&this.commandSequences.size>=16)return;
    this.commandSequences.set(key,p.sequence);
    if(p.action==='TARGET'){this.latestTarget=p;return;}
    if(p.action==='DISARM'){this.controls=[];this.latestTarget=null;}
    if(this.controls.length<8)this.controls.push(p);
  }
  publishPending(force=false) {
    const now=performance.now();
    if(!this.gateway?.connected||now<this.nextPublish)return;
    let p,topic;
    if(this.pendingStatus&&(force||now>=this.nextStatus)){
      p=this.pendingStatus;this.pendingStatus=null;topic=hardwareStatusTopic;this.nextStatus=now+1000;
    }else if(this.pendingPose&&(force||now>=this.nextPose)){
      p=this.pendingPose;this.pendingPose=null;topic=poseTopic;this.nextPose=now+250;
    }else return;
    this.nextPublish=now+125;
    this.gateway.publish(topic,JSON.stringify(p),{qos:0,retain:false},error=>{if(error&&this.active)void this.stop('MQTT 발행 실패');});
  }
  tick() {
    if(!this.active)return;
    const now=performance.now();
    if(now-this.startedAt>=300000){void this.stop('5분 제한 도달');return;}
    if(!this.gateway?.connected||!this.options.uiReady()){void this.stop('MQTT 연결 종료');return;}
    if(now-this.lastRx>=5000){void this.stop('5초간 ESP32 응답 없음');return;}
    if(now-this.lastPing>=800){this.lastPing=now;void this.send('PING\n').catch(e=>this.stop(e.message));}
    for(let i=0;i<2;i++){
      const p=this.controls.shift();if(!p)break;
      void this.send('HW '+JSON.stringify(p)+'\n',p).catch(e=>this.stop(e.message));
    }
    const target=this.latestTarget;this.latestTarget=null;
    if(target)void this.send('HW '+JSON.stringify(target)+'\n',target).catch(e=>this.stop(e.message));
    this.publishPending();
    this.options.onTime?.(Math.max(0,Math.ceil((300000-(now-this.startedAt))/1000)));
  }
  stop(reason='사용자 전체 정지') {
    if(this.stopTask)return this.stopTask;
    if(this.phase==='idle'){this.notify(reason);return Promise.resolve();}
    this.phase='stopping';clearInterval(this.timer);this.timer=null;this.notify(reason+' · USB 정리 중');
    this.stopTask=this.shutdown(reason).finally(()=>{this.phase='idle';this.stopTask=null;this.notify(reason+(this.didStart?(this.allOffConfirmed?' · PCA OFF 확인':' · OFF 응답 미확인, 외부 5V를 확인해 주세요.') :''));});
    return this.stopTask;
  }
  async shutdown(reason) {
    this.options.onStopping?.(reason);
    this.controls=[];this.latestTarget=null;
    if(this.writer){
      try {
        await this.send('STOP\n',null,true);
        const deadline=performance.now()+1200;
        while(!this.terminalStatus&&performance.now()<deadline)await delay(20);
        if(!this.terminalStatus)await this.send('\x03\x03\x02',null,true);
        const flush=performance.now()+350;
        while((this.pendingPose||this.pendingStatus)&&this.gateway?.connected&&performance.now()<flush){this.publishPending(true);await delay(20);}
      }catch{}
    }
    if(this.reader){try{await bounded(this.reader.cancel(),700,'USB 읽기 취소 시간 초과');}catch{}}
    if(this.readTask){try{await bounded(this.readTask,700,'USB 읽기 종료 시간 초과');}catch{}this.readTask=null;}
    if(this.writer){try{await bounded(this.writer.abort(),700,'USB 쓰기 종료 시간 초과');}catch{}try{this.writer.releaseLock();}catch{}this.writer=null;}
    if(this.port){try{await bounded(this.port.close(),1000,'USB 닫기 시간 초과');}catch{}this.port=null;}
    this.gateway?.end(true);this.gateway=null;this.options.onStopped?.(reason);
  }
  exportLog(){return this.serialLog.join('');}
}
