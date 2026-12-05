'use strict';

// An on-demand, bounded capability check. Some Linux compatibility runtimes
// provide socketpair/read but cannot receive Node's recvmsg IPC frames.
const {fork}=require('node:child_process');
const marker='SUGAR_PLUGIN_IPC_OK';
if(process.argv[2]==='--child'){
  const deadline=setTimeout(()=>process.exit(2),2000);
  process.on('message',value=>{
    if(value!==marker)return;
    process.send(value,()=>{clearTimeout(deadline);process.disconnect();});
  });
}else{
  let finished=false,child;
  const deadline=setTimeout(()=>finish(false),2500);
  function finish(ok){
    if(finished)return;finished=true;clearTimeout(deadline);
    if(child&&child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    if(ok)process.stdout.write(marker,()=>process.exit(0));else process.exit(1);
  }
  try{
    child=fork(__filename,['--child'],{silent:true,execArgv:[]});
    child.stdout.resume();child.stderr.resume();
    child.once('error',()=>finish(false));
    child.once('exit',()=>finish(false));
    child.once('message',value=>finish(value===marker));
    child.send(marker,failure=>{if(failure)finish(false);});
  }catch{finish(false);}
}
