'use strict';
// Build a named test-APK bundle after prepareProjectProcessAssets has extracted
// the pinned DSH packages. No source download or production asset is modified.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const output=path.join(root,'app/build/generated/pluginIpcProbe'),files=[];
function add(name,bytes){
  if(path.posix.isAbsolute(name)||name.includes('\\')||name.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('Unsafe bundle path');
  const target=path.join(output,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
  files.push({path:name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
}
add('check-plugin-process-ipc-runtime.cjs',fs.readFileSync(path.join(__dirname,'check-plugin-process-ipc-runtime.cjs')));
add('entry.cjs',Buffer.from("process.env.SUGAR_PLUGIN_TEST_ASSETS=__dirname+'/assets';require('./check-plugin-process-ipc-runtime.cjs');\n"));
for(const name of ['plugin-process.cjs','plugin-child.cjs','plugin-process-wire.cjs','plugin-ipc-probe.cjs','project-process-worker.cjs']){
  add('assets/'+name,fs.readFileSync(path.join(root,'app/src/main/assets/guest',name)));
}
const packages=path.join(root,'app/build/generated/projectProcessAssets/project/process-packages');
if(!fs.existsSync(packages))throw Error('Build Sugar or run :app:prepareProjectProcessAssets before preparing the IPC probe');
add('assets/project-runner.cjs',fs.readFileSync(path.resolve(packages,'../../guest/project-runner.cjs')));
for(const entry of fs.readdirSync(packages,{withFileTypes:true})){
  if(!entry.isDirectory())continue;
  const directory=path.join(packages,entry.name),pkg=JSON.parse(fs.readFileSync(path.join(directory,'package.json'),'utf8'));
  for(const file of fs.readdirSync(directory,{recursive:true,withFileTypes:true})){
    if(file.isSymbolicLink())throw Error('Unexpected dependency symlink');
    if(!file.isFile())continue;
    const source=path.join(file.parentPath,file.name),relative=path.relative(directory,source).replaceAll('\\','/');
    add('assets/node_modules/'+pkg.name+'/'+relative,fs.readFileSync(source));
  }
}
const bytes=files.reduce((total,file)=>total+file.bytes,0);
if(files.length>256||bytes>32*1024*1024)throw Error('IPC probe exceeds the test importer limits');
fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify({schema_version:1,entry:'entry.cjs',files},null,2)+'\n');
console.log(JSON.stringify({directory:output,files:files.length,bytes}));
