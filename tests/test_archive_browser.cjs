const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert');
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.CAVE_NODE_MODULES,'playwright')));}
const root=path.resolve(__dirname,'..'),prefix='/copied-project/';fs.mkdirSync(path.join(root,'.test-results'),{recursive:true});
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.glb':'model/gltf-binary'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');let name=decodeURIComponent(url.pathname);
 if(!name.startsWith(prefix)){res.writeHead(404).end();return;}
 name=name.slice(prefix.length)||'index.html';const target=path.resolve(root,name);
 if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 fs.readFile(target,(error,data)=>{if(error){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream'});res.end(data);});
});
const position=page=>page.locator('#avatar-pos').textContent().then(t=>t.match(/-?\d+\.\d+/g).map(Number));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
async function capture(page,name){const cdp=await page.context().newCDPSession(page);const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(root,'.test-results',name+'.png'),Buffer.from(shot.data,'base64'));await cdp.detach();}
async function monitorImage(page){const rect=await page.locator('[data-view="monitor"]').boundingBox(),cdp=await page.context().newCDPSession(page);const shot=await cdp.send('Page.captureScreenshot',{format:'png',clip:{x:rect.x,y:rect.y,width:rect.width,height:rect.height,scale:1}});await cdp.detach();return shot.data;}
const sceneRotation=page=>page.evaluate(()=>{const gl=document.getElementById('renderer').getContext('webgl2'),p=gl.getParameter(gl.CURRENT_PROGRAM);return Array.from(gl.getUniform(p,gl.getUniformLocation(p,'sceneRotation')));});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const base=`http://127.0.0.1:${server.address().port}${prefix}`,errors=[],cases=[];
 try{
  for(const entry of ['index.html','web/index.html']){
   const page=await browser.newPage({viewport:{width:1600,height:1100}});page.on('pageerror',e=>errors.push(e.message));await page.clock.install();
   await page.addInitScript(()=>{
    window.__portRequests=0;window.__webSockets=0;window.__worldVertices=[];
    Object.defineProperty(navigator,'serial',{configurable:true,value:{addEventListener(){},requestPort(){window.__portRequests++;throw Error('No USB in archive test');}}});
    window.WebSocket=class {constructor(){window.__webSockets++;throw Error('No broker in archive test');}};
    const upload=WebGL2RenderingContext.prototype.bufferData;
    WebGL2RenderingContext.prototype.bufferData=function(target,data,...rest){
     if(this.canvas.id==='renderer'&&data instanceof Float32Array&&data.length>=window.__worldVertices.length)window.__worldVertices=Array.from(data);
     return upload.call(this,target,data,...rest);
    };
   });
   await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
   await page.goto(base+entry);await page.clock.runFor(100);
   assert(!(await page.locator('#error').isVisible()),errors.join('\n'));
   assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).backgroundColor),'rgb(255, 255, 255)');
   assert.equal(await page.locator('[data-camera="overview"]').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(190, 196, 232)');
   assert.equal(await page.locator('#views > .view').count(),4);
   assert.deepEqual(await page.locator('#views > .view h2').allTextContents(),['가상 공간','하드웨어 모니터 2×2','고해상도 CAVE 30×30','머리 자세 IMU']);
   assert.equal(await page.locator('#archive-start,#archive-stop,[data-preset],[data-scene="cubes"],[data-face-view="side"]').count(),0);
   assert.equal(await page.locator('[data-scene]').count(),2);assert(!(await page.locator('[data-scene="digital-twin"]').isDisabled()));
   assert.equal(await page.locator('[data-face-view="front"]').getAttribute('aria-pressed'),'true');
   for(const id of ['pose-calibration','sensor-age','sensor-remaining','pose-device','pose-invalid'])assert.equal(await page.locator('#'+id).evaluate(e=>!!e.closest('.browser-setup')),true);
   for(const id of ['head-yaw','head-pitch','head-roll','eye-x','eye-y','eye-z'])assert.equal(await page.locator('#'+id).evaluate(e=>!!e.closest('.face-card')),true);
   assert(await page.locator('#hardware-arm').isDisabled());assert(!(await page.locator('#pose-raw').isVisible()));
   const neutral=await page.locator('#face-renderer').getAttribute('data-quaternion');await page.clock.runFor(1100);
   assert.equal(await page.locator('#face-renderer').getAttribute('data-quaternion'),neutral);
   await page.locator('#head-pitch').evaluate(e=>{e.value='15';e.dispatchEvent(new Event('input',{bubbles:true}));});await page.clock.runFor(100);
   assert((await page.locator('#pose-pitch').textContent()).includes('-15.0'));
   await page.locator('#sensor-neutral').click({force:true});await page.clock.runFor(100);
   await page.locator('.pose-options').evaluate(e=>e.open=true);await page.clock.runFor(100);
   assert(await page.locator('#sensor-soften').evaluate(e=>e.getBoundingClientRect().bottom<=e.closest('.face-card').getBoundingClientRect().bottom));
   await page.locator('.pose-options').evaluate(e=>e.open=false);
   const before=await position(page),channels=await page.locator('.channel').allTextContents();
   await page.locator('[data-move="1,0"]').click({force:true});await page.clock.runFor(100);const after=await position(page);
   assert(dot(after.map((v,i)=>v-before[i]),[Math.cos(.62),-Math.sin(.62)])>.12);
   assert.equal(await page.locator('.channel').count(),4);
   await page.locator('[data-move="-1,0"]').click({force:true});await page.clock.runFor(100);
   await page.keyboard.down('KeyD');await page.clock.runFor(250);await page.keyboard.up('KeyD');await page.clock.runFor(50);
   const right=await position(page);assert(dot(right.map((v,i)=>v-before[i]),[Math.cos(.62),-Math.sin(.62)])>.15);
   await page.locator('#reset').click({force:true});await page.clock.runFor(100);
   const initialMonitor=await monitorImage(page);
   const surface=page.locator('[data-view="world"]');await surface.click({force:true,position:{x:60,y:60}});await page.clock.runFor(100);
   assert.equal(await page.evaluate(()=>document.pointerLockElement?.dataset.view),'world');
   await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:-200,movementY:0})));await page.clock.runFor(100);
   const facing=await page.evaluate(()=>{
    const v=window.__worldVertices,points=[],guide=[];let lineVertices=0;
    for(let i=0;i<v.length;i+=7){
     const matches=(rgb)=>[.82,.65,.72,.75,1,.49].some(s=>rgb.every((c,j)=>Math.abs(v[i+3+j]-c*s)<1e-5));
     if(matches([.92,.77,.58]))points.push([v[i],v[i+2]]);
     if(matches([.43,.49,.76])){lineVertices++;guide.push([v[i],v[i+2]]);}
    }
    return {nose:points.reduce((a,p)=>a.map((v,j)=>v+p[j]/points.length),[0,0]),guide:guide.reduce((a,p)=>a.map((v,j)=>v+p[j]/guide.length),[0,0]),count:points.length,lineVertices};
   });
   assert(facing.count>0);const avatar=await position(page),forward=facing.nose.map((v,i)=>v-avatar[i]);
   assert(dot(forward,[-Math.sin(1.12),-Math.cos(1.12)])/Math.hypot(...forward)>.99,'Player must face away from the world camera');
   assert.equal(facing.lineVertices,36,'Only one sampling wall guide');
   assert(Math.hypot(facing.guide[0]-avatar[0]+Math.sin(1.12)*.96,facing.guide[1]-avatar[1]+Math.cos(1.12)*.96)<.02,'Guide follows view direction');
   const rotation=await sceneRotation(page),expected=[Math.cos(1.12),0,-Math.sin(1.12),0,1,0,Math.sin(1.12),0,Math.cos(1.12)];
   assert(rotation.every((v,i)=>Math.abs(v-expected[i])<1e-5),'Projected panel image uses the same rotated frame');
   assert.notEqual(await monitorImage(page),initialMonitor,'Monitor must update when camera turns without player movement');
   if(entry==='index.html'){
    await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:-350,movementY:0})));await page.clock.runFor(100);
    await capture(page,'view-ramp-follow');
    await page.evaluate(()=>{for(let i=0;i<7;i++)document.querySelector('[data-move="0,-1"]').click();});await page.clock.runFor(100);
    assert((await page.locator('.channel').allTextContents()).some(t=>Number(t.match(/[\d.]+/)[0])>0),'Approaching the viewed ramp must create panel displacement');
    await capture(page,'view-ramp-near');
   }
   await page.keyboard.press('Escape');await page.clock.runFor(100);assert.equal(await page.evaluate(()=>document.pointerLockElement),null);
   await page.locator('[data-camera="eye"]').click({force:true});await page.clock.runFor(100);
   assert((await sceneRotation(page)).every((v,i)=>Math.abs(v-[1,0,0,0,1,0,0,0,1][i])<1e-5));
   await page.locator('#head-yaw').evaluate(e=>{e.value='20';e.dispatchEvent(new Event('input',{bubbles:true}));});await page.clock.runFor(100);
   assert(Math.abs((await sceneRotation(page))[6]-Math.sin(20*Math.PI/180))<1e-5,'IMU/manual head yaw also updates the scene frame');
   await page.locator('#sensor-neutral').click({force:true});await page.clock.runFor(100);
   const eyeBefore=await position(page);await page.locator('[data-move="1,0"]').click({force:true});await page.clock.runFor(100);const eyeAfter=await position(page);assert(eyeAfter[0]>eyeBefore[0]);
   await page.locator('#reset').click({force:true});await page.clock.runFor(100);
   await page.evaluate(()=>{for(let i=0;i<30;i++)document.querySelector('[data-move="1,0"]').click();});await page.clock.runFor(100);
   assert((await position(page))[0]>3.7,'Old invisible map boundary must be gone');
   assert.equal(await page.evaluate(()=>window.__portRequests),0);assert.equal(await page.evaluate(()=>window.__webSockets),0);
   await page.locator('#reset').click({force:true});await page.clock.runFor(100);
   if(entry==='index.html'){
    await capture(page,'workspace-desktop');await page.setViewportSize({width:390,height:844});await page.clock.runFor(100);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await capture(page,'workspace-mobile');
   }
   await page.addScriptTag({url:new URL('./assets/vendor/mqtt-5.16.0.min.js',base+entry).href});assert.equal(await page.evaluate(()=>typeof mqtt.connect),'function');
   cases.push({entry,fourViews:true,manualDefault:true,noAutoRotation:true,headControlsInCard:true,connectionMonitoringTogether:true,movementSigns:true,playerFacesAwayFromCamera:true,singleWallGuide:true,noInvisibleBoundary:true,guideFollowsCamera:true,projectedImageFollowsCamera:true,headYawUpdatesSceneFrame:true,whiteAndBEC4E8:true});await page.close();
  }
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(root,'.test-results/archive-browser.json'),JSON.stringify({external_network_blocked:true,cases,USB_requests:0,broker_connections:0,pageErrors:errors},null,2));
  console.log('Standalone and modular four-view UI passed: manual offline mode, layout, signed controls, movement, player rotation, one wall guide, no invisible boundary and relative assets.');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
