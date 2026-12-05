'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {AsyncLocalStorage}=require('node:async_hooks'),{Worker}=require('node:worker_threads'),{once}=require('node:events');
const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS||path.resolve(__dirname,'../app/src/main/assets/guest');
(async()=>{
  // Windows CI TEMP can be an 8.3 name or junction. Internal fixture links
  // must use the same native realpath as the backend's workspace root.
  const base=await fs.promises.realpath(os.tmpdir());
  const root=await fs.promises.realpath(fs.mkdtempSync(path.join(base,'sugar-plugin-copy-')));
  const workspace=path.join(root,'workspace'),host=path.join(root,'host'),native=path.join(root,'native');
  for(const name of [workspace,host,native])fs.mkdirSync(name);
  const scope=new AsyncLocalStorage(),ep={id:'a',envId:'a',writable:true,token:'fixture'};
  const server=new Worker(path.join(__dirname,'plugin-file-server-fixture.cjs'),{workerData:{root:workspace,assets,forbidNativeCopy:true}});
  const [url]=await once(server,'message');ep.url=url;
  const transport=require(path.join(assets,'plugin-file-transport.cjs')).create();
  const requests=[];
  const view=require(path.join(assets,'plugin-files.cjs')).create({current:()=>scope.getStore(),...transport,
    request:(ep,operation,options)=>{
      requests.push(operation.method);
      if(operation.method==='chmod')assert.equal(operation.args[1]&~0o7777,0,'chmod must receive permission bits without a file type');
      return transport.request(ep,operation,options);
    }});
  const files=directory=>fs.readdirSync(directory,{recursive:true}).filter(name=>fs.statSync(path.join(directory,name)).isFile()).sort();
  try{
    fs.mkdirSync(path.join(host,'tree','nested'),{recursive:true});
    fs.writeFileSync(path.join(host,'tree','a.txt'),'alpha');fs.writeFileSync(path.join(host,'tree','nested','b.txt'),'beta');
    fs.writeFileSync(path.join(host,'tree','nested','skip.txt'),'skip');
    await scope.run(ep,async()=>{
      let calls=0;
      await view.promises.cp(path.join(host,'tree'),'/workspace/copied',{recursive:true,filter:async(src,dst)=>{calls++;assert(dst.startsWith('/workspace'));await Promise.resolve();return !src.endsWith('skip.txt');}});
      assert(calls>=4);assert.deepEqual(files(path.join(workspace,'copied')),['a.txt',path.join('nested','b.txt')]);
      const out=path.join(root,'out');view.cpSync('/workspace/copied',out,{recursive:true});
      assert.equal(fs.readFileSync(path.join(out,'nested','b.txt'),'utf8'),'beta');
      await new Promise((resolve,reject)=>view.cp('/workspace/copied','/workspace/again',{recursive:true,filter:src=>!src.endsWith('a.txt')},error=>error?reject(error):resolve()));
      assert.deepEqual(files(path.join(workspace,'again')),[path.join('nested','b.txt')]);
      console.log('PASS Promise/callback/sync recursive copies across the workspace boundary and local filters');
      const payload=Buffer.alloc(1024*1024+19,23),localSource=path.join(workspace,'scalar-source.bin');
      fs.writeFileSync(localSource,payload);requests.length=0;
      await view.promises.copyFile('/workspace/scalar-source.bin','/workspace/scalar-target.bin');
      assert.deepEqual(requests,['copyFile']);assert.deepEqual(fs.readFileSync(path.join(workspace,'scalar-target.bin')),payload);
      view.copyFileSync('/workspace/scalar-source.bin','/workspace/scalar-sync.bin');
      assert.deepEqual(fs.readFileSync(path.join(workspace,'scalar-sync.bin')),payload);
      await view.promises.copyFile('/workspace/scalar-source.bin','/workspace/scalar-source.bin');
      fs.linkSync(localSource,path.join(workspace,'scalar-alias.bin'));
      view.copyFileSync('/workspace/scalar-source.bin','/workspace/scalar-alias.bin');assert.deepEqual(fs.readFileSync(localSource),payload);
      await assert.rejects(view.promises.copyFile('/workspace/scalar-source.bin','/workspace/scalar-alias.bin',fs.constants.COPYFILE_EXCL),{code:'EEXIST'});
      await assert.rejects(view.promises.copyFile('/workspace/scalar-source.bin','/workspace/scalar-target.bin',fs.constants.COPYFILE_EXCL),{code:'EEXIST'});
      await assert.rejects(view.promises.copyFile('/workspace/scalar-source.bin','/workspace/forced-clone.bin',fs.constants.COPYFILE_FICLONE_FORCE),{code:'ENOTSUP'});
      assert.equal(fs.existsSync(path.join(workspace,'forced-clone.bin')),false);
      for(const synchronous of [false,true]){
        const options={mode:fs.constants.COPYFILE_FICLONE_FORCE};
        if(synchronous)assert.throws(()=>view.cpSync('/workspace/scalar-source.bin','/workspace/scalar-target.bin',options),{code:'ENOTSUP'});
        else await assert.rejects(view.promises.cp('/workspace/scalar-source.bin','/workspace/scalar-target.bin',options),{code:'ENOTSUP'});
        assert.deepEqual(fs.readFileSync(path.join(workspace,'scalar-target.bin')),payload);
      }
      await assert.rejects(view.promises.copyFile('/workspace/missing-source','/workspace/missing-output'),{code:'ENOENT'});
      assert.equal(fs.existsSync(path.join(workspace,'missing-output')),false);
      console.log('PASS scalar same-workspace copy stays one RPC, supports sync/async, same inode no-op and exclusive/clone errors');

      const source=path.join(host,'tree','a.txt');
      for(const opts of [{force:false},{force:false,errorOnExist:true},{force:true},{preserveTimestamps:true}]){
        const name='case-'+Object.keys(opts).join('-');fs.writeFileSync(path.join(native,name),'old');fs.writeFileSync(path.join(workspace,name),'old');
        // Assert Node's copy contract directly: the guest's native fs.cp itself
        // passes file-type bits to chmod and is not a usable success oracle.
        const expectedError=opts.force===false&&opts.errorOnExist?'ERR_FS_CP_EEXIST':undefined;
        let viewError;
        try{await view.promises.cp(source,'/workspace/'+name,opts);}catch(error){viewError=error.code;}
        assert.equal(viewError,expectedError);assert.equal(fs.readFileSync(path.join(workspace,name),'utf8'),opts.force===false?'old':'alpha');
        if(opts.preserveTimestamps)assert(Math.abs(fs.statSync(path.join(workspace,name)).mtimeMs-fs.statSync(source).mtimeMs)<=1,'Date-based timestamp preservation stays within one millisecond');
      }
      await assert.rejects(view.promises.cp('/workspace/copied','/workspace/copied/child',{recursive:true}),{code:'ERR_FS_CP_EINVAL'});
      await assert.rejects(view.promises.cp('/workspace/copied/a.txt','/workspace/copied/a.txt'),{code:'ERR_FS_CP_EINVAL'});
      await assert.rejects(view.promises.cp('/workspace/copied','/workspace/no-recursive'),{code:'ERR_FS_EISDIR'});
      assert.throws(()=>view.cpSync('/workspace/copied','/workspace/async-filter',{recursive:true,filter:async()=>true}),{code:'ERR_INVALID_RETURN_VALUE'});
      console.log('PASS overwrite, timestamps, permission-only modes and recursive/error semantics');
      for(const synchronous of [false,true])for(const existingFile of [false,true]){
        const destination='/workspace/existing-directory-'+synchronous+'-'+existingFile;
        const physical=path.join(workspace,path.basename(destination));fs.mkdirSync(physical);
        if(existingFile)fs.writeFileSync(path.join(physical,'a.txt'),'original');
        const opts={recursive:true,force:false,errorOnExist:true};
        if(!synchronous)await assert.rejects(view.promises.cp('/workspace/copied',destination,opts),{code:'ERR_FS_CP_EEXIST'});
        else if(existingFile)assert.throws(()=>view.cpSync('/workspace/copied',destination,opts),{code:'ERR_FS_CP_EEXIST'});
        else{view.cpSync('/workspace/copied',destination,opts);assert.equal(fs.readFileSync(path.join(physical,'a.txt'),'utf8'),'alpha');}
        if(existingFile)assert.equal(fs.readFileSync(path.join(physical,'a.txt'),'utf8'),'original');
      }
      console.log('PASS existing-directory errorOnExist matches Node async rejection and sync merge without overwriting existing files');

      await scope.run({...ep,writable:false},()=>assert.rejects(view.promises.cp(source,'/workspace/readonly'),{code:'EACCES'}));
      assert.equal(fs.existsSync(path.join(workspace,'readonly')),false);
      await assert.rejects(view.promises.rename('/workspace/copied/a.txt',path.join(host,'renamed')),{code:'EXDEV'});
      await assert.rejects(view.promises.link('/workspace/copied/a.txt',path.join(host,'linked')),{code:'EXDEV'});
      await assert.rejects(view.promises.cp(source,'/workspace/rejected',{filter:()=>{throw Object.assign(Error('stop'),{code:'TEST_FILTER'});}}),{code:'TEST_FILTER'});
      assert.equal(fs.existsSync(path.join(workspace,'rejected')),false);
      console.log('PASS read-only policy, filter rejection and real EXDEV for rename/hard links');

      const outside=path.join(root,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'private'),'outside');
      fs.symlinkSync(outside,path.join(workspace,'outside-link'),process.platform==='win32'?'junction':'dir');
      await assert.rejects(view.promises.cp('/workspace/outside-link','/workspace/escape-copy',{recursive:true,dereference:true}),{code:'EACCES'});
      assert.equal(fs.existsSync(path.join(workspace,'escape-copy')),false);
      fs.symlinkSync(path.join(workspace,'copied'),path.join(workspace,'alias'),process.platform==='win32'?'junction':'dir');
      await assert.rejects(view.promises.cp('/workspace/copied','/workspace/alias/self',{recursive:true}),{code:'ERR_FS_CP_EINVAL'});
      assert.equal(fs.existsSync(path.join(workspace,'copied','self')),false);
      console.log('PASS symlink containment and destination-alias cycle rejection before mutation');
      for(const [sourceTarget,destinationTarget] of [['tree','tree/nested'],['tree/nested','tree']]){
        const sourceLink=path.join(host,'source-link'),destinationLink=path.join(host,'destination-link');
        fs.symlinkSync(path.join(host,sourceTarget),sourceLink,process.platform==='win32'?'junction':'dir');
        fs.symlinkSync(path.join(host,destinationTarget),destinationLink,process.platform==='win32'?'junction':'dir');
        const original=fs.readlinkSync(destinationLink);let expected;
        try{await fs.promises.cp(sourceLink,destinationLink);}catch(error){expected=error.code;}
        assert(expected);await assert.rejects(view.promises.cp(sourceLink,destinationLink),{code:expected});
        assert.equal(fs.readlinkSync(destinationLink),original);fs.unlinkSync(sourceLink);fs.unlinkSync(destinationLink);
      }
      console.log('PASS symbolic-link target hierarchy matches native errors without removing the destination');
      let reads=0,closed=0;
      const scalar=require(path.join(assets,'plugin-copy.cjs')).createFileCopier({constants:fs.constants,io:{
        open:(...args)=>fs.promises.open(...args),fstat:file=>file.stat({bigint:true}),
        truncate:(file,length)=>file.truncate(length),chmod:(file,mode)=>file.chmod(mode),
        read:async(file,buffer)=>{if(++reads===2)throw Object.assign(Error('injected read failure'),{code:'TEST_READ'});return(await file.read(buffer,0,buffer.length,null)).bytesRead;},
        write:async(file,buffer)=>(await file.write(buffer,0,Math.min(buffer.length,32768),null)).bytesWritten,
        close:async file=>{await file.close();closed++;},stat:name=>fs.promises.stat(name,{bigint:true}),unlink:name=>fs.promises.unlink(name)
      }});
      for(const existing of [false,true]){
        const destination=path.join(host,'partial-'+existing);if(existing)fs.writeFileSync(destination,'original');reads=0;closed=0;
        await assert.rejects(scalar.copyFile(localSource,destination),{code:'TEST_READ'});
        assert.equal(closed,2);assert.equal(fs.existsSync(destination),existing);
        if(existing)assert.equal(fs.statSync(destination).size,1024*1024);
      }
      console.log('PASS short-write copying closes both descriptors on errors and removes only a newly created destination');
    });
  }finally{
    await view[Symbol.asyncDispose]();await transport.close();server.postMessage('close');await once(server,'exit');
    assert.equal(path.dirname(path.resolve(root)),base);assert(path.basename(root).startsWith('sugar-plugin-copy-'));fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
