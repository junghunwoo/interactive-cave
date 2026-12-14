import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { makeLayout, sampleLayout, presets } from '../web/model.mjs';
import { normalizedChannels, pulseForTarget } from '../web/hardware.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
assert.deepEqual([0,15,30].map(pulseForTarget),[600,1375,2150]);
const channels=normalizedChannels(sampleLayout(makeLayout(2,['A']),presets.cylinder));
assert.deepEqual(channels.map(c=>c.id),['A-R2-C1','A-R2-C2','A-R1-C1','A-R1-C2']);
assert.equal((read('README.md').match(/^## [1-6]\. /gm)||[]).length,6);
for(const file of ['main.py','cave_integrated.py','cave_imu.py','cave_imu_config.py','cave_imu_fusion.py','cave_pca.py','cave_final_protocol.py'])assert(fs.existsSync(path.join(root,'firmware',file)),file);
assert(!fs.existsSync(path.join(root,'secrets.py'))&&!fs.existsSync(path.join(root,'firmware/secrets.py')));
function exactCase(relative){
 let folder=root;
 for(const name of relative.split('/')){
  assert(fs.readdirSync(folder).includes(name),'Missing/case mismatch: '+relative);
  folder=path.join(folder,name);
 }
}
for(const match of read('README.md').matchAll(/\]\(([^)]+)\)/g)){
 const target=match[1].split('#')[0];if(target&&!/^[a-z]+:/i.test(target))exactCase(target);
}
const provenance=JSON.parse(read('assets/vendor/MQTT-SOURCE.json'));
assert.equal(provenance.version,'5.16.0');
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'assets/vendor/mqtt-5.16.0.min.js'))).digest('hex'),provenance.bundle_sha256);
const before=fs.readFileSync(path.join(root,'index.html'));
execFileSync(process.execPath,['tools/build-standalone.mjs'],{cwd:root,stdio:'pipe'});
assert(before.equals(fs.readFileSync(path.join(root,'index.html'))),'Generated HTML differs from source');
let total=0,largest=0,count=0;
function walk(folder){for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
 if(['.git','node_modules','.test-results','__pycache__'].includes(entry.name))continue;
 const target=path.join(folder,entry.name);if(entry.isDirectory())walk(target);else{const n=fs.statSync(target).size;total+=n;largest=Math.max(largest,n);count++;assert(n<100_000_000,target);}
}}
walk(root);assert(total<100_000_000);
console.log(JSON.stringify({six_README_sections:true,ESP32_source_complete:true,relative_links_and_case:true,pinned_local_MQTT:true,
 source_build_identical:true,normalization_and_channel_order:true,files:count,total_bytes:total,largest_file_bytes:largest}));
