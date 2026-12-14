const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert');
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.CAVE_NODE_MODULES,'playwright')));}
const root=path.resolve(__dirname,'..'),prefix='/copied-hmd/';
fs.mkdirSync(path.join(root,'.test-results'),{recursive:true});
const server=http.createServer((req,res)=>{
 const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 if(!name.startsWith(prefix)){res.writeHead(404).end();return;}
 const file=path.resolve(root,name.slice(prefix.length)||'index.html');
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end();return;}
 const ext=path.extname(file),type={'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css'}[ext]||'application/octet-stream';
 res.writeHead(200,{'Content-Type':type});res.end(data);});
});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const frame=page=>page.locator('#renderer').getAttribute('data-view-frame').then(JSON.parse);
async function slider(page,axis,value){const before=await frame(page);await page.locator('#head-'+axis).evaluate((e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));},String(value));await page.waitForFunction(previous=>document.getElementById('renderer').dataset.viewFrame!==previous,JSON.stringify(before),{timeout:15000});}
const position=page=>page.locator('#avatar-pos').textContent().then(t=>t.match(/-?\d+\.\d+/g).map(Number));
async function screenshot(page,name){const cdp=await page.context().newCDPSession(page);const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(root,'.test-results',name+'.png'),Buffer.from(shot.data,'base64'));await cdp.detach();}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:1100}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addInitScript(()=>{window.__USB=0;window.__WS=0;Object.defineProperty(navigator,'serial',{configurable:true,value:{addEventListener(){},requestPort(){window.__USB++;throw Error('No board test');}}});window.WebSocket=class{constructor(){window.__WS++;throw Error('No broker test');}};});
 try{
  await page.goto(`http://127.0.0.1:${server.address().port}${prefix}${process.env.CAVE_ENTRY||''}`);await page.waitForFunction(()=>document.getElementById('renderer').dataset.viewFrame);
  assert(!(await page.locator('#error').isVisible()),errors.join('\n'));
  await page.locator('[data-camera="eye"]').click({force:true});await page.waitForFunction(()=>JSON.parse(document.getElementById('renderer').dataset.viewFrame)[0]>.99999);
  const neutral=await frame(page),cases=[];
  for(const axis of (process.env.CAVE_SKIP_AXES?[]:['yaw','pitch','roll'])){
   await slider(page,axis,25);const positive=await frame(page);
   assert(positive.some((v,i)=>Math.abs(v-neutral[i])>.15),axis+' must reach the scene frame');
   for(let c=0;c<3;c++){const column=positive.slice(c*3,c*3+3);assert(Math.abs(Math.hypot(...column)-1)<1e-6);}
   await screenshot(page,'hmd-'+axis);await slider(page,axis,-25);const negative=await frame(page);
   assert(negative.some((v,i)=>Math.abs(v-positive[i])>.3),axis+' negative response');await slider(page,axis,0);cases.push(axis);
  }
  if(process.env.CAVE_TEST_BAD_ASSET){
   await page.route('**/assets/sasaek/sasaek-pilot.gsbin*',route=>route.fulfill({status:200,body:Buffer.from('bad')}));
   await page.locator('[data-scene="digital-twin"]').click({force:true});
   await page.waitForFunction(()=>document.getElementById('scene-status').textContent.includes('파일 크기'));
   assert.equal(await page.locator('#renderer').getAttribute('data-active-scene'),'original');
   await page.unroute('**/assets/sasaek/sasaek-pilot.gsbin*');
  }
  await page.locator('[data-scene="digital-twin"]').click({force:true});
  await page.waitForFunction(()=>document.getElementById('renderer').dataset.activeScene==='digital-twin',{},{timeout:90000});
  await pause(500);assert.equal(await page.locator('#renderer').getAttribute('data-splats'),'600000');
  assert(await page.locator('#hardware-arm').isDisabled());await screenshot(page,'sasaek-start');
  if(process.env.CAVE_SMOKE_ONLY){assert.deepEqual(errors,[]);console.log('Modular/standalone Gaussian loading and three-axis smoke passed.');return;}
  const start=await position(page);
  // Turn from fountain toward the nearby arcade. Then approach until collision.
  await page.locator('[data-view="world"]').click({force:true,position:{x:50,y:50}});
  await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:-Math.PI/.0025,movementY:0})));
  await page.keyboard.press('Escape');await pause(100);
  const history=[];
  for(let i=0;i<34;i++){
   await page.locator('[data-move="0,-1"]').click({force:true});await pause(90);
   const values=(await page.locator('.channel').allTextContents()).map(t=>Number(t.match(/[\d.]+/)[0]));
   assert(values.every(v=>Number.isFinite(v)&&v>=0&&v<=30));history.push({position:await position(page),values});
  }
  await pause(600);await screenshot(page,'sasaek-near');
  const end=await position(page);assert(end[0]>start[0]+.5,'Can move on the paving');
  assert(end[0]<=5.25,'Must not walk into an obstacle or beyond the pilot');
  for(const axis of ['yaw','pitch','roll']){await slider(page,axis,20);await slider(page,axis,-20);await slider(page,axis,0);}
  assert(!(await page.locator('#error').isVisible()));assert.equal(await page.evaluate(()=>window.__USB+window.__WS),0);
  await page.locator('[data-scene="original"]').click({force:true});await page.waitForFunction(()=>document.getElementById('renderer').dataset.activeScene==='original');
  assert.equal(await page.locator('#renderer').getAttribute('data-active-scene'),'original');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(root,'.test-results/hmd-splat-browser.json'),JSON.stringify({axes:cases,sourceRegion:'fountain-adjacent paving',start,end,history,pageErrors:errors,noUSB:true,noMQTT:true,hardwareLockedInPilot:true},null,2));
  console.log('HMD yaw/pitch/roll, local Gaussian loading, bounded near-object movement and original scene return passed.');
 }finally{console.log(JSON.stringify({errors,sceneStatus:await page.locator('#scene-status').textContent()}));await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
