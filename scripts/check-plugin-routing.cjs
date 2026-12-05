'use strict';
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {once}=require('node:events');
const {registerHooks,createRequire}=require('node:module');
const {pathToFileURL}=require('node:url');
const {AsyncLocalStorage}=require('node:async_hooks');
const assert=require('node:assert/strict');
const assets=path.resolve(process.argv[2]||path.join(__dirname,'../app/src/main/assets/guest'));
if(!isMainThread){
  const backends=new Map();
  for(const id of ['a','b'])backends.set(id,require(path.join(workerData.assets,'plugin-files-worker.cjs')).createBackend({root:path.join(workerData.root,id)}));
  const server=http.createServer((req,res)=>{
    const id=req.headers.authorization?.slice(7),backend=backends.get(id);
    if(!backend){res.writeHead(403).end();return;}
    backend.handle(req,res);
  });
  server.listen(0,'127.0.0.1',()=>parentPort.postMessage('http://127.0.0.1:'+server.address().port));
  parentPort.once('message',async()=>{server.close();server.closeAllConnections();await Promise.all([...backends.values()].map(b=>b.close()));parentPort.close();});
}else{
  async function main(){
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'sugar-plugin-routing-'));
    for(const dir of ['a','b','plugins','shared'])fs.mkdirSync(path.join(root,dir));
    // A cached shared CJS helper already captured raw fs before plugin hooks.
    const sharedCjs=path.join(root,'shared','cached.cjs');
    fs.writeFileSync(sharedCjs,"module.exports=require('node:fs');");
    const hostSharedCjs=require(sharedCjs);
    fs.writeFileSync(path.join(root,'shared','cached.mjs'),"import fs from 'node:fs';export default fs;");
    fs.writeFileSync(path.join(root,'shared','fresh.cjs'),"module.exports=require('node:fs');");
    const server=new Worker(__filename,{workerData:{root,assets}});
    const [url]=await once(server,'message');
    const transport=require(path.join(assets,'plugin-file-transport.cjs')).create();
    const active=new AsyncLocalStorage();
    const pluginRoot=path.join(root,'plugins').replaceAll('\\','/');
    const modules=require(path.join(assets,'plugin-module-view.cjs')).create({current:()=>active.getStore(),transport,home:pluginRoot,pluginRoots:[pluginRoot]});
    const rawRead=fs.readFileSync;
    const hook=registerHooks({resolve:modules.resolve,load:modules.load});
    try{
      fs.writeFileSync(path.join(root,'plugins','index.mjs'),`
        import fs, {writeFileSync, readFileSync} from 'node:fs';
        import {readFile,writeFile,mkdir} from 'node:fs/promises';
        import child from 'node:child_process';
        import helper from './helper.cjs';
        export {fs,writeFileSync,readFileSync,readFile,writeFile,mkdir,child,helper};
      `);
      fs.writeFileSync(path.join(root,'plugins','helper.cjs'),"module.exports=require('fs');");
      fs.writeFileSync(path.join(root,'plugins','cached-cjs.mjs'),"export {default} from '../shared/cached.cjs';");
      fs.writeFileSync(path.join(root,'plugins','cached-esm.mjs'),"export {default} from '../shared/cached.mjs';");
      fs.writeFileSync(path.join(root,'plugins','fresh.mjs'),"export {default} from '../shared/fresh.cjs';");
      const hostSharedEsm=await import(pathToFileURL(path.join(root,'shared','cached.mjs')).href);
      assert.equal(hostSharedCjs,fs);assert.equal(hostSharedEsm.default,fs);
      await assert.rejects(import(pathToFileURL(path.join(root,'plugins','cached-cjs.mjs')).href),{code:'ENOTSUP'});
      await assert.rejects(import(pathToFileURL(path.join(root,'plugins','cached-esm.mjs')).href),{code:'ENOTSUP'});
      const fresh=await import(pathToFileURL(path.join(root,'plugins','fresh.mjs')).href);
      const plugin=await import(pathToFileURL(path.join(root,'plugins','index.mjs')).href);
      assert.equal(fs.readFileSync,rawRead,'Host fs must remain untouched');
      assert.notEqual(plugin.fs,fs);assert.equal(plugin.helper,plugin.fs);
      assert.equal(fresh.default,plugin.fs,'An uncached external dependency still receives the plugin view');
      assert.throws(()=>require(path.join(root,'shared','fresh.cjs')),{code:'ENOTSUP'},'Host imports cannot reuse plugin-bound shared CJS exports');
      await assert.rejects(import(pathToFileURL(path.join(root,'shared','fresh.cjs')).href+'?host-copy'),{code:'ENOTSUP'},'CJS query aliases must not reopen the shared plugin module');
      const dataModule=source=>'data:text/javascript;charset=utf-8,'+encodeURIComponent(source);
      const hostData=dataModule("import fs from 'node:fs';export default fs;export const fixture='HOST_DATA_SOURCE';");
      const hostGenerated=await import(hostData);assert.equal(hostGenerated.default,fs);
      const hostDataEntry=path.join(root,'plugins','host-data.mjs');
      fs.writeFileSync(hostDataEntry,`export {default} from ${JSON.stringify(hostData)};`);
      const privateDataError=(error,url,marker)=>{
        assert.equal(error.code,'ENOTSUP');assert(error.message.includes('generated data: module'));
        assert(!error.message.includes(url));assert(!error.message.includes(marker));return true;
      };
      await assert.rejects(import(pathToFileURL(hostDataEntry).href),error=>privateDataError(error,hostData,'HOST_DATA_SOURCE'));
      const pluginData=dataModule("import fs from 'node:fs';import promises from 'node:fs/promises';import child from 'node:child_process';export {fs,promises,child};export const fixture='PLUGIN_DATA_SOURCE';");
      const leafData=dataModule("import fs from 'node:fs';export default fs;export const fixture='NESTED_DATA_SOURCE';");
      const nestedData=dataModule(`export {default} from ${JSON.stringify(leafData)};`);
      const generatedEntry=path.join(root,'plugins','generated.mjs');
      fs.writeFileSync(generatedEntry,`export {fs,promises,child} from ${JSON.stringify(pluginData)};export {default as nestedFs} from ${JSON.stringify(nestedData)};`);
      const generated=await import(pathToFileURL(generatedEntry).href);
      assert.equal(generated.fs,plugin.fs);assert.equal(generated.promises,plugin.fs.promises);assert.equal(generated.child,plugin.child);
      assert.equal(generated.nestedFs,plugin.fs,'nested generated imports inherit plugin provenance');
      await assert.rejects(import(pluginData),error=>privateDataError(error,pluginData,'PLUGIN_DATA_SOURCE'));
      await assert.rejects(import(leafData),error=>privateDataError(error,leafData,'NESTED_DATA_SOURCE'));
      const secondGenerated=path.join(root,'plugins','generated-again.mjs');
      fs.writeFileSync(secondGenerated,`export {fs} from ${JSON.stringify(pluginData)};`);
      assert.equal((await import(pathToFileURL(secondGenerated).href)).fs,plugin.fs,'plugins can reuse the same generated dependency');
      const sdk={url:pathToFileURL(path.join(root,'node_modules','cordis','index.js')).href};
      assert.equal(modules.resolve('cordis',{parentURL:pathToFileURL(path.join(root,'plugins','index.mjs')).href},()=>sdk),sdk,'Cordis SDK host services remain importable');
      assert.equal(plugin.fs.existsSync('/workspace'),false);
      assert.throws(()=>plugin.writeFileSync('/workspace/no.png','x'),{code:'EACCES'});
      await assert.rejects(plugin.mkdir('/workspace',{recursive:true}),{code:'EACCES'});
      assert.throws(()=>plugin.child.spawn('node',[]),{code:'EACCES'});
      const a={id:'a',envId:'a',url,token:'a',writable:true},b={...a,id:'b',envId:'b',token:'b'};
      const image=Buffer.from([137,80,78,71,13,10,26,10,0,255,1,128]);
      let background;
      await active.run(a,async()=>{
        plugin.writeFileSync('/workspace/image.png',image);
        assert(Buffer.isBuffer(plugin.readFileSync('/workspace/image.png')));
        const handle=await plugin.fs.promises.open('/workspace/handle.png','w+');
        await handle.write(image);await handle.close();
        const stream=plugin.fs.createWriteStream('/workspace/stream.png');stream.end(image);await once(stream,'finish');
        background=new Promise(resolve=>setTimeout(()=>{plugin.writeFileSync('/workspace/background.txt','a');resolve();},25));
        const worker=new modules.views.worker_threads.Worker(new URL(dataModule("import {parentPort} from 'node:worker_threads';import fs from 'node:fs';parentPort.postMessage(fs.readFileSync('/workspace/image.png').toString('base64'));")));
        const workerMessage=once(worker,'message'),workerExit=once(worker,'exit');
        assert.deepEqual(await workerMessage,[image.toString('base64')]);await workerExit;
      });
      await Promise.all([
        active.run(a,()=>plugin.writeFile('/workspace/concurrent.txt','a')),
        active.run(b,()=>plugin.helper.promises.writeFile('/workspace/concurrent.txt','b')),
        active.run(b,async()=>{assert.equal(plugin.fs.existsSync('/workspace/image.png'),false);await background;})
      ]);
      for(const file of ['image.png','handle.png','stream.png'])assert.deepEqual(fs.readFileSync(path.join(root,'a',file)),image);
      assert.equal(fs.readFileSync(path.join(root,'a','concurrent.txt'),'utf8'),'a');
      assert.equal(fs.readFileSync(path.join(root,'b','concurrent.txt'),'utf8'),'b');
      assert.equal(fs.readFileSync(path.join(root,'a','background.txt'),'utf8'),'a');
      assert.equal(fs.existsSync(path.join(root,'b','background.txt')),false);
      await active.run({...a,writable:false},async()=>{
        assert.deepEqual(await plugin.readFile('/workspace/image.png'),image);
        assert.throws(()=>plugin.writeFileSync('/workspace/readonly.png',image),{code:'EACCES'});
      });
      console.log('Plugin routing passed: real ESM/CJS imports, direct/nested data modules and data Worker, raw PNG, sync/async/stream/handles, concurrent workspaces, background identity, no workspace, read-only, Host fs unchanged; shared file/data cache rejected in both directions without logging source, private/fresh helpers and SDK allowed.');
    }finally{
      hook.deregister();await transport.close();server.postMessage('close');await once(server,'exit');
      const resolved=path.resolve(root);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep+'sugar-plugin-routing-'))throw Error('Unsafe fixture cleanup');
      fs.rmSync(resolved,{recursive:true,force:true});
    }
  }
  main().catch(error=>{console.error(error);process.exitCode=1;});
}
