'use strict';

// Capabilities travel only in the stdin bootstrap, never argv, environment or IPC.
const http=require('node:http'),net=require('node:net');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const wire=require('./plugin-process-wire.cjs');
async function main(){
  let accept,early=[],parentDisconnected=false;
  if(process.send){
    process.on('message',frame=>accept?accept(frame):early.push(frame));
    process.once('disconnect',()=>{parentDisconnected=true;accept?.({type:'disconnect'});});
  }
  const input=process.stdin[Symbol.asyncIterator]();let prefix=Buffer.alloc(0),size;
  while(size===undefined||prefix.length<size+4){
    const next=await input.next();if(next.done)throw Error('Missing plugin process bootstrap');
    prefix=Buffer.concat([prefix,next.value]);if(prefix.length>=4)size=prefix.readUInt32BE(0);
    if(size>1024*1024)throw Error('Plugin process bootstrap is too large');
  }
  const {endpoint,spec}=JSON.parse(prefix.subarray(4,size+4)),initial=prefix.subarray(size+4),id=randomUUID();
  const url=new URL(endpoint.url);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password)throw Error('Invalid project endpoint');
  function post(path,body){
    const data=Buffer.from(JSON.stringify(body));
    return new Promise((resolve,reject)=>{
      const req=http.request(new URL(path,url),{method:'POST',headers:{Authorization:'Bearer '+endpoint.token,
        'Content-Type':'application/json','Content-Length':data.length}},async res=>{
        req.setTimeout(0);
        if(res.statusCode===200){resolve(res);return;}
        try{
          let text='';for await(const bytes of res){text+=bytes;if(text.length>8192)break;}
          let failure;try{failure=JSON.parse(text).error;}catch{}
          reject(failure?wire.unpackError(failure):Error('Project process request failed ('+res.statusCode+')'));
        }catch(failure){reject(failure);}
      });
      req.setTimeout(15000,()=>req.destroy(Error('Project process request timed out')));
      req.once('error',reject);req.end(data);
    });
  }
  async function op(body){const res=await post('/process/op',{id,...body});for await(const ignored of res){} }
  function notify(frame){
    return new Promise((resolve,reject)=>{
      if(!process.connected){resolve();return;}
      process.send(frame,failure=>failure?reject(failure):resolve());
    });
  }
  const output=await post('/process/start',{id,spec,terminal:false});
  let started=false,exited=false,code=1,stopping=false,ipcClosed=false,ipcQueue=Promise.resolve();
  const extra=new Map();
  function stop(){
    if(stopping)return;stopping=true;
    setTimeout(()=>{output.destroy();process.exit(143);},1500).unref();
    if(started&&!exited)op({op:'terminate'}).catch(()=>output.destroy());else output.destroy();
  }
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
  async function send(bytes,name){
    for(let i=0;i<bytes.length;i+=65536)await op({op:'data',name,data:bytes.subarray(i,i+65536).toString('base64')});
  }
  async function pump(iterator,name,head){
    try{
      if(head?.length)await send(head,name);
      for(;;){const next=await iterator.next();if(next.done)break;await send(next.value,name);}
      if(!exited)await op({op:'end',name});
    }catch(failure){if(!exited)output.destroy(failure);}
  }
  function startIPC(){
    accept=frame=>{
      ipcQueue=ipcQueue.then(async()=>{
        if(frame.type==='disconnect'){
          if(!ipcClosed){ipcClosed=true;await op({op:'disconnect'});}return;
        }
        if(frame.type!=='message')throw Error('Invalid plugin IPC frame');
        try{
          if(ipcClosed)throw wire.error('ERR_IPC_CHANNEL_CLOSED','Plugin IPC channel closed');
          await op({op:'send',data:frame.data});await notify({type:'ack',id:frame.id});
        }catch(failure){await notify({type:'ack',id:frame.id,error:wire.packError(failure)});}
      }).catch(failure=>{if(!exited)output.destroy(failure);});
    };
    for(const frame of early)accept(frame);early=[];
    if(parentDisconnected)accept({type:'disconnect'});
  }
  function finish(){
    process.stdin.destroy();for(const stream of extra.values())stream.destroy();
    if(process.connected)process.disconnect();process.exitCode=code;
  }
  let text='';
  for await(const bytes of output){
    text+=bytes.toString('utf8');if(text.length>2*1024*1024)throw Error('Project process frame is too large');
    for(let end;(end=text.indexOf('\n'))>=0;){
      const frame=JSON.parse(text.slice(0,end));text=text.slice(end+1);
      if(frame.type==='start'){
        started=true;if(spec.stdio.stdin!=='ignore')void pump(input,'stdin',initial);
        for(let fd=3;fd<(spec.bridge?.stdio.length??0);fd++)if(spec.bridge.stdio[fd]==='pipe'){
          const stream=new net.Socket({fd,readable:!spec.bridge.sync,writable:true,allowHalfOpen:true});
          extra.set('fd:'+fd,stream);
          if(!spec.bridge.sync)void pump(stream[Symbol.asyncIterator](),'fd:'+fd);
        }
        if(process.send)startIPC();
      }else if(frame.type==='data'){
        const dest=frame.name==='stdout'?process.stdout:frame.name==='stderr'?process.stderr:extra.get(frame.name);
        if(dest&&!dest.write(Buffer.from(frame.data,'base64')))await once(dest,'drain');
      }else if(frame.type==='end'){extra.get(frame.name)?.end();}
      else if(frame.type==='message')await notify(frame);
      else if(frame.type==='disconnect'){ipcClosed=true;if(process.connected)process.disconnect();}
      else if(frame.type==='exit'){exited=true;code=frame.outcome.exitCode??1;}
      else if(frame.type==='error')throw wire.unpackError(frame.error??frame);
      else if(frame.type==='range'){finish();return;}
    }
  }
  if(!exited)throw Error('Project process connection closed before exit');finish();
}
main().catch(failure=>{
  const finish=()=>{process.stderr.write('Sugar plugin process: '+failure.message+'\n');process.stdin.destroy();if(process.connected)process.disconnect();process.exitCode=1;};
  if(process.connected)process.send({type:'error',error:wire.packError(failure)},finish);else finish();
});
