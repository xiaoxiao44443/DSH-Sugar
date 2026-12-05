'use strict';
const path=require('node:path'),{parentPort,workerData}=require('node:worker_threads');
if(workerData.forbidNativeCopy)require('node:fs').promises.copyFile=async()=>{throw Object.assign(Error('Native copyfile must not be used by the plugin backend'),{code:'EINVAL'});};
const backend=require(path.join(workerData.assets,'plugin-files-worker.cjs')).createBackend({root:workerData.root});
const server=require('node:http').createServer((req,res)=>backend.handle(req,res));
server.listen(0,'127.0.0.1',()=>parentPort.postMessage('http://127.0.0.1:'+server.address().port));
parentPort.once('message',async()=>{server.close();server.closeAllConnections();await backend.close();parentPort.close();});
