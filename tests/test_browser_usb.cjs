const fs=require('fs'),path=require('path'),assert=require('assert'),{pathToFileURL}=require('url');
const root=path.resolve(__dirname,'..'),project=root;
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.CAVE_NODE_MODULES,'playwright')));}
fs.mkdirSync(path.join(root,'.test-results'),{recursive:true});
async function setup(page){
 await page.clock.install();
 await page.addInitScript(()=>{
  window.__writes=[];window.__published=[];window.__clients=[];window.__usbRequests=0;window.__closed=false;window.__cancelled=false;
  const listeners={};
  const board=window.__board={active:false,armed:false,pulses:[null,null,null,null],session:'',seq:0,hwseq:0,resets:0,mute:false,commands:[],timer:null};
  const emitLine=line=>{
   if(!board.controller||board.mute)return;
   const bytes=new TextEncoder().encode(line+'\n');const split=Math.min(17,bytes.length);
   try{board.controller.enqueue(bytes.slice(0,split));board.controller.enqueue(bytes.slice(split));}catch{}
  };
  board.emit=(terminal=false)=>{
   const elapsed=Math.round(performance.now()-board.started),state=terminal?'stopped':elapsed<100?'calibrating':'tracking';
   if(!board.armed)board.pulses=[null,null,null,null];
   if(board.armed&&performance.now()-board.lastCommand>=1500){board.armed=false;board.pulses=[null,null,null,null];}
   emitLine(JSON.stringify({schema:'ipc.cave.pose.v1',deviceId:'browser-usb-test',session:board.session,sequence:board.seq++,sampleMs:elapsed+13000,
    elapsedMs:elapsed+13000,state,orientation:state==='tracking'?{quaternion:[0,Math.sin(.1),0,Math.cos(.1)]}:null,position:null,
    calibration:{phase:state==='tracking'?'complete':'preparing',progress:state==='tracking'?1:0,remainingMs:0}}));
   emitLine(JSON.stringify({schema:'ipc.cave.hardware.status.v1',deviceSession:board.session,sequence:board.hwseq++,elapsedMs:elapsed+13000,
    state,pcaOk:true,armed:board.armed,armId:board.armId??'',channelsUs:board.pulses,allOffVerified:!board.armed}));
  };
  board.stop=()=>{board.active=false;board.armed=false;board.pulses=[null,null,null,null];clearInterval(board.timer);board.emit(true);};
  const port=window.__port={
   async open(options){if(window.__busyPort)throw new Error('COM6 in use');window.__openOptions=options;window.__closed=false;window.__cancelled=false;
    this.readable=new ReadableStream({start(controller){board.controller=controller;},cancel(){window.__cancelled=true;board.controller=null;}});
    this.writable=new WritableStream({write(data){
     const text=new TextDecoder().decode(data);window.__writes.push(text);
     if(text==='\x04'){board.resets++;emitLine('# CAVE_INTEGRATED_READY: mock board ready');}
     if(text==='START\n'){
      board.session='browser-board-'+board.resets;board.seq=0;board.hwseq=0;board.started=performance.now();board.active=true;board.armed=false;
      board.armId='';board.pulses=[null,null,null,null];board.mute=false;board.emit();board.timer=setInterval(()=>{if(board.active)board.emit();},50);
     }
     if(text==='STOP\n'&&board.active)board.stop();
     if(text.startsWith('HW ')){
      const p=JSON.parse(text.slice(3));board.commands.push(p);
      if(p.deviceSession!==board.session)return;
      if(p.action==='DISARM'){board.armed=false;board.pulses=[null,null,null,null];}
      else if(p.action==='ARM'||board.armed&&p.armId===board.armId){board.armed=true;board.armId=p.armId;board.lastCommand=performance.now();board.pulses=p.channels.map(c=>c.pulseUs);}
      board.emit();
     }
    },abort(){window.__aborted=true;}});
   },
   async setSignals(signals){window.__signals=signals;},async close(){window.__closed=true;},getInfo(){return {usbVendorId:0x303a,usbProductId:0x4001};}
  };
  Object.defineProperty(navigator,'serial',{configurable:true,value:{async requestPort(){window.__usbRequests++;if(window.__cancelUSB)throw Object.assign(new Error('cancel'),{name:'NotFoundError'});return port;},addEventListener(n,fn){listeners[n]=fn;}}});
  window.__unplug=()=>listeners.disconnect?.({target:port});
  window.__brokerEmit=(topic,payload,retain=false)=>{
   const value=typeof payload==='string'?payload:JSON.stringify(payload);
   for(const client of window.__clients)if(client.connected&&client.topics?.includes(topic))queueMicrotask(()=>client.handlers.message?.(topic,{length:value.length,toString:()=>value},{retain}));
  };
  window.mqtt={connect(url,options){
   const client={id:window.__clients.length,connected:true,handlers:{},url,options,
    on(n,fn){this.handlers[n]=fn;},subscribe(topics,opts,cb){this.topics=topics;cb(null,topics.map(topic=>({topic,qos:0})));},
    publish(topic,payload,opts,cb){window.__published.push({client:this.id,time:performance.now(),topic,p:JSON.parse(payload),opts});window.__brokerEmit(topic,payload);cb?.();},
    end(){if(!this.connected)return;this.connected=false;this.handlers.close?.();}};
   window.__clients.push(client);setTimeout(()=>client.handlers.connect?.(),10);return client;
  }};
 });
 await page.goto(pathToFileURL(path.join(project,'index.html')).href);
 await page.clock.runFor(100);
 await page.locator('#mqtt-user').fill('mock-client');await page.locator('#mqtt-password').fill('mock-hidden');
 await page.locator('#sensor-broker-connect').click({force:true});await page.clock.runFor(50);
 assert.equal(await page.locator('#browser-usb-start').isDisabled(),false);
}
async function start(page){
 await page.locator('#browser-usb-start').click({force:true});await page.clock.runFor(1700);
 assert((await page.locator('#browser-bridge-status').textContent()).includes('연결 완료'));
 assert.equal(await page.locator('#hardware-arm').isDisabled(),false);
}
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const reports=[],errors=[];
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1200}});page.on('pageerror',e=>errors.push(e.message));
  await setup(page);assert.equal(await page.evaluate(()=>window.__usbRequests),0);await start(page);
  assert.equal(await page.evaluate(()=>window.__clients.length),2);
  assert.deepEqual(await page.evaluate(()=>window.__clients[1].topics),['ipc/cave/v1/hardware/command']);
  assert.deepEqual(await page.evaluate(()=>window.__signals),{dataTerminalReady:true,requestToSend:false});
  assert.deepEqual(await page.evaluate(()=>window.__openOptions),{baudRate:115200});
  assert.equal(await page.evaluate(()=>window.__board.commands.length),0);
  assert((await page.locator('#pose-device').textContent()).includes('browser-usb-test'));
  assert((await page.locator('#pose-yaw').textContent()).includes('11.'));
  assert(await page.locator('#sensor-usb').isDisabled());

  await page.locator('#hardware-arm').click({force:true});await page.clock.runFor(650);
  assert(await page.evaluate(()=>window.__board.armed));
  const commands=await page.evaluate(()=>window.__board.commands);
  assert(commands.some(p=>p.action==='ARM')&&commands.some(p=>p.action==='TARGET'));
  assert(commands.every(p=>p.channels.every((ch,i)=>ch.channel===i&&ch.pulseUs===Math.round(600+1550*ch.targetMm/30))));
  await page.locator('#hardware-stop').click({force:true});await page.clock.runFor(250);
  assert.equal(await page.evaluate(()=>window.__board.armed),false);assert.equal(await page.locator('#browser-usb-stop').isDisabled(),false);
  const count=await page.evaluate(()=>window.__board.commands.length);
  await page.evaluate(()=>{
   const p=structuredClone(window.__board.commands.find(p=>p.action==='ARM'));p.sequence+=1000;
   window.__brokerEmit('ipc/cave/v1/hardware/command',p,true);
   p.sentAtMs=Date.now()-2000;p.expiresAtMs=Date.now()-1000;window.__brokerEmit('ipc/cave/v1/hardware/command',p);
   p.sentAtMs=Date.now();p.expiresAtMs=Date.now()+750;p.deviceSession='wrong-board';window.__brokerEmit('ipc/cave/v1/hardware/command',p);
  });
  await page.clock.runFor(200);assert.equal(await page.evaluate(()=>window.__board.commands.length),count);
  await page.locator('#browser-usb-stop').click({force:true});await page.clock.runFor(2100);
  assert(await page.evaluate(()=>window.__closed&&window.__cancelled));
  assert((await page.locator('#browser-bridge-status').textContent()).includes('PCA OFF 확인'));
  assert.equal(await page.locator('#browser-usb-start').isDisabled(),false);
  assert.equal(await page.evaluate(()=>window.__clients[1].connected),false);
  assert.equal(await page.evaluate(()=>window.__clients[0].connected),true);
  const publications=await page.evaluate(()=>window.__published);
  for(const id of [0,1])for(const {time} of publications.filter(p=>p.client===id))assert(publications.filter(p=>p.client===id&&p.time>=time&&p.time<time+1000).length<=8);
  await page.locator('.settings').filter({has:page.locator('#browser-log')}).evaluate(e=>e.open=true);await page.clock.runFor(50);
  const downloadPromise=page.waitForEvent('download');await page.locator('#browser-log').click({force:true});const download=await downloadPromise;
  const log=fs.readFileSync(await download.path(),'utf8');assert(log.includes('ipc.cave.pose.v1')&&!log.includes('mock-hidden')&&!log.includes('mock-client'));
  assert.equal(await page.evaluate(()=>localStorage.length),0);
  await start(page);assert.equal(await page.evaluate(()=>window.__usbRequests),2);
  await page.locator('#hardware-arm').click({force:true});await page.clock.runFor(300);
  await page.evaluate(()=>window.__clients[0].end(true));await page.clock.runFor(2300);
  assert(await page.evaluate(()=>window.__closed&&!window.__board.armed));
  reports.push({case:'roundtrip_restart_MQTT_loss',passed:true});console.log('Roundtrip/restart/MQTT-loss passed.');await page.close();

  for(const mode of ['five_minutes','no_USB_data','USB_unplug','page_hidden']){
   const p=await browser.newPage({viewport:{width:1600,height:1000}});p.on('pageerror',e=>errors.push(e.message));
   await setup(p);await start(p);
   if(mode==='five_minutes')await p.clock.fastForward(301000);
   if(mode==='no_USB_data'){await p.evaluate(()=>{window.__board.mute=true;});await p.clock.runFor(5500);}
   if(mode==='USB_unplug')await p.evaluate(()=>window.__unplug());
   if(mode==='page_hidden')await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
   await p.clock.runFor(2600);
   assert(await p.evaluate(()=>window.__closed),mode);
   assert.equal(await p.locator('#browser-usb-stop').isDisabled(),true,mode);
   assert((await p.evaluate(()=>window.__writes)).includes('STOP\n'),mode);
   if(mode==='no_USB_data')assert((await p.locator('#browser-bridge-status').textContent()).includes('OFF 응답 미확인'));
   if(mode==='five_minutes')assert((await p.locator('#browser-bridge-status').textContent()).includes('5분 제한'));
   reports.push({case:mode,passed:true});console.log(mode+' passed.');await p.close();
  }
  for(const mode of ['cancel_USB','COM6_busy']){
   const p=await browser.newPage({viewport:{width:1600,height:1000}});p.on('pageerror',e=>errors.push(e.message));await setup(p);
   await p.evaluate(mode=>{window.__cancelUSB=mode==='cancel_USB';window.__busyPort=mode==='COM6_busy';},mode);
   await p.locator('#browser-usb-start').click({force:true});await p.clock.runFor(2000);
   assert.equal(await p.locator('#browser-usb-start').isDisabled(),false,mode);
   assert.equal(await p.locator('#sensor-manual').isDisabled(),false,mode);
   assert.equal(await p.evaluate(()=>window.__writes.includes('START\n')),false,mode);
   reports.push({case:mode,passed:true});console.log(mode+' passed.');await p.close();
  }
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'.test-results/browser-usb.json'),JSON.stringify({mockUSB:true,mockEMQX:true,actualBrowserAndStreams:true,
   noPowerShell:true,USB_picker_only_after_click:true,two_clients_for_rate_limits:true,pose_and_hardware_MQTT_roundtrip:true,
   ARM_TARGET_DISARM_forwarded:true,retained_expired_foreign_rejected:true,serial_fragments:true,STOP_and_port_release:true,
   no_credentials_in_log_or_storage:true,per_client_publish_ceiling:8,cases:reports,pageErrors:errors},null,2));
  console.log('Browser-only USB/MQTT roundtrip, restart, full300s deadline, MQTT/USB loss, hidden page and cleanup passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
