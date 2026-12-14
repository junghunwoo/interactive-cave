const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert'),crypto=require('crypto');
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.CAVE_NODE_MODULES,'playwright')));}
const root=path.resolve(__dirname,'..'),prefix='/expanded-copy/';
const routes=JSON.parse(fs.readFileSync(path.join(root,'.test-results/sasaek-expansion.json')));
const server=http.createServer((req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 if(!pathname.startsWith(prefix)){res.writeHead(404).end();return;}
 const file=path.resolve(root,pathname.slice(prefix.length)||'index.html');
 if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 fs.readFile(file,(error,data)=>{if(error){res.writeHead(404).end();return;}
 const type={'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.json':'application/json','.js':'text/javascript','.css':'text/css'}[path.extname(file)]||'application/octet-stream';
 res.writeHead(200,{'Content-Type':type});res.end(data);});
});
async function capture(page,name){const cdp=await page.context().newCDPSession(page);const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(root,'.test-results',name+'.png'),Buffer.from(shot.data,'base64'));await cdp.detach();}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1500,height:1100}});page.setDefaultTimeout(60000);
 const errors=[],assets=[],cases=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.url().includes('/assets/sasaek/'))assets.push({file:new URL(r.url()).pathname.split('/').pop(),status:r.status()});});
 await page.addInitScript(()=>{window.__USB=0;window.__WS=0;Object.defineProperty(navigator,'serial',{configurable:true,value:{addEventListener(){},requestPort(){window.__USB++;throw Error('No hardware in region test');}}});window.WebSocket=class{constructor(){window.__WS++;throw Error('No broker in region test');}};});
 try{
  const response=await page.goto(process.env.CAVE_LIVE_URL||`http://127.0.0.1:${server.address().port}${prefix}`,{waitUntil:'domcontentloaded'});
  console.log('Expanded page loaded.');
  assert.equal(response.status(),200);assert.equal(await page.locator('meta[name="cave-build"]').getAttribute('content'),'20261215-sasaek-expanded-v7');
  const localHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'index.html'))).digest('hex');
  const publicHash=crypto.createHash('sha256').update(await response.body()).digest('hex');assert.equal(publicHash,localHash);
  await page.locator('[data-camera="eye"]').click({force:true});
  if(process.env.CAVE_LIVE_SMOKE){
   await page.locator('[data-scene="digital-twin"]').click({force:true});
   await page.waitForFunction(()=>document.getElementById('renderer').dataset.splats==='600000',null,{timeout:90000});
   const glError=await page.evaluate(()=>document.getElementById('renderer').getContext('webgl2').getError());assert.equal(glError,0);
   await capture(page,'sasaek-expanded-start-live');
   assert.deepEqual(errors,[]);assert(assets.every(a=>a.status===200));assert.equal(await page.evaluate(()=>window.__USB+window.__WS),0);
   const report={build:'20261215-sasaek-expanded-v7',live:true,indexSHA256:publicHash,points:600000,assets,pageErrors:errors,glError,USBRequests:0,MQTTConnections:0};
   fs.writeFileSync(path.join(root,'.test-results/sasaek-expanded-live.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return;
  }
  await page.exposeFunction('routeProgress',(name,index)=>console.log(name+' route step '+index));
  for(const [name,route] of Object.entries(routes.paths)){
   const began=Date.now();await page.locator('[data-scene="digital-twin"]').click({force:true});
   await page.waitForFunction(()=>document.getElementById('renderer').dataset.splats==='600000',null,{timeout:90000});
   console.log(name+' scan ready.');
   // Align camera with north so button moves match the collision route grid.
   await page.locator('[data-view="world"]').click({force:true,position:{x:55,y:55}});
   await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:-(Math.PI+Math.PI/2)/.0025,movementY:0})));
   await page.keyboard.press('Escape');
   const commands=route.path.slice(1).map((p,i)=>[Math.round((p[0]-route.path[i][0])/.16),Math.round((p[1]-route.path[i][1])/.16)]);
   const history=await page.evaluate(async ({commands,name})=>{
    const history=[];
    for(let i=0;i<commands.length;i++){
     document.querySelector(`[data-move="${commands[i]}"]`).click();
     const targets=[...document.querySelectorAll('.channel')].map(e=>Number(e.textContent.match(/[\d.]+/)[0]));
     history.push({position:document.getElementById('avatar-pos').textContent,targets});
     if(i%12===0){await window.routeProgress(name,i);await new Promise(requestAnimationFrame);}
    }
    return history;
   },{commands,name});
   const position=(await page.locator('#avatar-pos').textContent()).match(/-?\d+\.\d+/g).map(Number),expected=route.path.at(-1);
   // MouseEvent movement is integer-valued: cardinal heading can differ by a
   // fraction of a degree. A final collision can stop one .16-unit step early.
   assert(position.every((v,i)=>Math.abs(v-expected[i])<.20),`${name} route blocked early: ${position} vs ${expected}`);
   assert(name==='left'?position[0]< -6:position[0]>3.5,'Must reach beyond the old travel range on both sides');
   assert(history.every(h=>h.targets.every(v=>Number.isFinite(v)&&v>=0&&v<=30)));
   await page.locator('[data-view="world"]').click({force:true,position:{x:55,y:55}});
   await page.evaluate(yaw=>document.dispatchEvent(new MouseEvent('mousemove',{movementX:-(yaw-Math.PI)/.0025,movementY:0})),route.facing);
   await page.keyboard.press('Escape');
   await page.waitForFunction(()=>[...document.querySelectorAll('.channel')].some(e=>Number(e.textContent.match(/[\d.]+/)[0])>0),null,{timeout:15000});
   await capture(page,'sasaek-expanded-'+name+(process.env.CAVE_LIVE_URL?'-live':''));
   const glError=await page.evaluate(()=>document.getElementById('renderer').getContext('webgl2').getError());assert.equal(glError,0);
   cases.push({side:name,end:position,closestBodyDistance:route.closestBodyDistance,steps:commands.length,elapsedMs:Date.now()-began,glError});
  }
  assert.deepEqual(errors,[]);assert(assets.every(a=>a.status===200));assert.equal(await page.evaluate(()=>window.__USB+window.__WS),0);
  assert(await page.locator('#hardware-arm').isDisabled());
  const report={build:'20261215-sasaek-expanded-v7',live:!!process.env.CAVE_LIVE_URL,indexSHA256:publicHash,assets,cases,pageErrors:errors,USBRequests:0,MQTTConnections:0};
  fs.writeFileSync(path.join(root,'.test-results/sasaek-expanded-'+(process.env.CAVE_LIVE_URL?'live':'browser')+'.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
