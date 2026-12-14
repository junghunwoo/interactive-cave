const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert');
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.CAVE_NODE_MODULES,'playwright')));}
const root=path.resolve(__dirname,'..'),prefix='/copied-project/';
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.glb':'model/gltf-binary'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');let name=decodeURIComponent(url.pathname);
 if(!name.startsWith(prefix)){res.writeHead(404).end();return;}
 name=name.slice(prefix.length)||'index.html';const target=path.resolve(root,name);
 if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 fs.readFile(target,(error,data)=>{if(error){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream'});res.end(data);});
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const base=`http://127.0.0.1:${server.address().port}${prefix}`,errors=[],cases=[];
 try{
  for(const entry of ['index.html','web/index.html']){
   const page=await browser.newPage({viewport:{width:1920,height:1250}});page.on('pageerror',e=>errors.push(e.message));
   await page.clock.install();
   await page.addInitScript(()=>{
    window.__portRequests=0;window.__webSockets=0;
    Object.defineProperty(navigator,'serial',{configurable:true,value:{addEventListener(){},requestPort(){window.__portRequests++;throw Error('No USB in archive test');}}});
    window.WebSocket=class {constructor(){window.__webSockets++;throw Error('No broker in archive test');}};
   });
   await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
   await page.goto(base+entry);await page.clock.runFor(100);
   assert(!(await page.locator('#error').isVisible()));
   await page.locator('#archive-start').click({force:true});await page.clock.runFor(1100);
   assert.equal(await page.locator('#archive-stop').isDisabled(),false);
   assert.equal(await page.locator('#hardware-arm').isDisabled(),true);
   assert((await page.locator('#live-badge').textContent()).includes('시뮬레이션'));
   assert.notEqual(await page.locator('#pose-yaw').textContent(),'0.0°');
   const before=await page.locator('.channel').allTextContents();
   await page.locator('[data-move="0,-1"]').click({force:true});await page.clock.runFor(100);
   assert.notDeepEqual(await page.locator('.channel').allTextContents(),before);
   assert.equal(await page.evaluate(()=>window.__portRequests),0);assert.equal(await page.evaluate(()=>window.__webSockets),0);
   assert.equal(await page.evaluate(()=>typeof window.mqtt),'undefined');
   if(entry==='index.html'){
    const cdp=await page.context().newCDPSession(page);
    const shot=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
    fs.writeFileSync(path.join(root,'assets/project-overview.png'),Buffer.from(shot.data,'base64'));await cdp.detach();
   }
   await page.locator('#archive-stop').click({force:true});await page.clock.runFor(100);
   assert.equal(await page.locator('#archive-start').isDisabled(),false);
   await page.addScriptTag({url:new URL('./assets/vendor/mqtt-5.16.0.min.js',base+entry).href});
   assert.equal(await page.evaluate(()=>typeof mqtt.connect),'function');assert.equal(await page.evaluate(()=>window.__webSockets),0);
   cases.push({entry,works_without_board_or_broker:true,relative_vendor_loaded:true});await page.close();
  }
  assert.deepEqual(errors,[]);fs.mkdirSync(path.join(root,'.test-results'),{recursive:true});
  fs.writeFileSync(path.join(root,'.test-results/archive-browser.json'),JSON.stringify({actualChromeWebGL:true,external_network_blocked:true,
   relocation_prefix:prefix,cases,USB_requests:0,broker_connections:0,pageErrors:errors},null,2));
  console.log('Standalone and modular archive pages passed with external network blocked, no USB/broker, interactive panel response and local MQTT library.');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
