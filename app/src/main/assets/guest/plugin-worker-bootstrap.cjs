'use strict';
const threads=require('node:worker_threads');
const setup=threads.workerData;
// Native I/O threads spawned by Sugar are not user Workers and carry no setup.
if(setup?.sugarPluginWorker===1 && setup.port instanceof threads.MessagePort){
  const {registerHooks,syncBuiltinESMExports}=require('node:module');
  const channel=require('./plugin-worker-channel.cjs').create(setup.port);
  threads.workerData=setup.data;syncBuiltinESMExports();
  setup.port.unref();
  const transport={
    request:(ep,op,options={})=>channel.asyncCall('request',[ep,op,{passive:options.passive,ref:options.ref}],options),
    requestSync:(ep,op)=>channel.sync('request',ep,op,{}),
    close:async()=>{}
  };
  const modules=require('./plugin-module-view.cjs').create({current:()=>channel.sync('current'),transport,
    globalEndpoint:()=>channel.sync('global'),home:setup.home,pluginRoots:setup.pluginRoots,workerRealm:true});
  registerHooks({resolve:modules.resolve,load:modules.load});
}
