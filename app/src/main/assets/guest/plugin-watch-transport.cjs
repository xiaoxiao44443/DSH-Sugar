'use strict';

// Only explicit watch subscriptions use this path. Unlike fetch's shared pool,
// the owned request socket can follow FSWatcher.ref()/unref() while in flight.
const http = require('node:http');
const abortError = signal => Object.assign(new Error('The operation was aborted', {cause:signal?.reason}),
  {name:'AbortError',code:'ABORT_ERR'});

exports.request = ({url,headers,body,signal,limit,ref=true,onResource}) => new Promise((resolve,reject) => {
  if (signal?.aborted) {reject(abortError(signal));return;}
  let socket, settled=false, referenced=ref!==false;
  const resource={ref(){referenced=true;socket?.ref();},unref(){referenced=false;socket?.unref();}};
  const done=(error,result)=>{
    if(settled)return;settled=true;signal?.removeEventListener('abort',abort);
    if(error)reject(error);else resolve(result);
  };
  const req=http.request(url,{method:'POST',headers,agent:false},res=>{
    let size=0;const chunks=[];
    res.on('data',chunk=>{
      size+=chunk.length;
      if(size>limit){const error=Object.assign(Error('Plugin watch response is too large'),{code:'EFBIG'});res.destroy(error);req.destroy(error);done(error);}
      else chunks.push(chunk);
    });
    res.once('error',error=>done(error));
    res.once('aborted',()=>done(Object.assign(Error('Plugin watch response was interrupted'),{code:'ECONNRESET'})));
    res.once('end',()=>done(null,{status:res.statusCode,body:Buffer.concat(chunks,size)}));
  });
  const abort=()=>req.destroy(abortError(signal));
  req.once('socket',value=>{socket=value;if(!referenced)socket.unref();});
  req.once('error',error=>done(error));
  req.setTimeout(30000,()=>req.destroy(Object.assign(Error('Plugin watch request timed out'),{code:'ETIMEDOUT'})));
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
  try{onResource?.(resource);req.end(body);}catch(error){req.destroy(error);done(error);}
});
