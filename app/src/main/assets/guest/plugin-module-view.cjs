'use strict';
const {fileURLToPath}=require('node:url');
// Upgrade fixtures inspect Linux guest URLs on Windows. Keep real Windows
// drive/UNC paths native for require.cache, but parse guest URLs as POSIX paths.
function modulePath(url){
  const value=new URL(url);
  const windows=process.platform==='win32' && (value.hostname!==''||/^\/[a-z]:\//i.test(value.pathname));
  return fileURLToPath(value,{windows});
}

// A compatibility view for installed Host plugin code. DSH internals keep their
// original builtins: their registry and picker intentionally use the control fs.
// This is not a hostile-code boundary (native syscalls are outside Node's fs API).
exports.create=({current,transport,globalEndpoint,home='/home/sugar/.dsh',pluginRoots=[],workerRealm=false})=>{
  const files=require('./plugin-files.cjs').create({current,...transport});
  const children=require('./plugin-process.cjs').create({current,globalEndpoint});
  const imported=new Set();
  const pluginLoaded=new Set();
  const hostLoaded=new Set();
  const key=Symbol.for('dsh.sugar.pluginBuiltins');
  const workers=require('./plugin-worker.cjs').create({current,transport,globalEndpoint,home,pluginRoots,resolveEntry:entry=>files.realpathSync(entry)});
  const views={fs:files,promises:files.promises,child_process:children,worker_threads:workers.view};
  Object.defineProperty(globalThis,key,{value:views,configurable:true});
  function privateModule(url){
    if(!url?.startsWith('file:'))return false;
    const file=modulePath(url).replaceAll('\\','/');
    return file.startsWith(home+'/')||pluginRoots.some(root=>file.startsWith(root+'/'));
  }
  const adapterRoot=require('node:url').pathToFileURL(__dirname+require('node:path').sep).href;
  function external(url){return privateModule(url)||imported.has(url)||workerRealm&&!!url&&!url.startsWith(adapterRoot)&&!url.startsWith('node:');}
  const moduleUrl=url=>url.startsWith('file:')||url.startsWith('data:');
  // Data modules have no require.cache path. Their complete URL is the ESM
  // cache identity, but may contain source text and must stay out of errors.
  const identity=url=>url.startsWith('file:')?modulePath(url).replaceAll('\\','/'):url;
  const label=url=>url.startsWith('data:')?'generated data: module':identity(url);
  function sharedDependencyError(url){
    return Object.assign(Error('This dependency is already loaded by the DSH host and cannot inherit a plugin workspace. Install a private copy inside the plugin package: '+label(url)),{code:'ENOTSUP'});
  }
  function hostDependency(url){
    if(url.startsWith('data:'))return false;
    if(!url.startsWith('file:'))return true;
    const file=modulePath(url).replaceAll('\\','/');
    return file.startsWith('/opt/sugar/')||file.startsWith('/opt/dsh/node_modules/@deepseek-ai/')||
      /\/node_modules\/(?:cordis|cordis-plugin-[^/]+|@cordisjs\/[^/]+)(?:\/|$)/.test(file);
  }
  const names=new Map([['fs','fs'],['fs/promises','promises'],['child_process','child_process'],['worker_threads','worker_threads']]);
  return {
    views,
    async close(){await workers.close();await files[Symbol.asyncDispose]?.();await transport.close?.();},
    resolve(specifier,context,next){
      if(external(context.parentURL)){
        const name=names.get(specifier.replace(/^node:/,''));
        if(name)return {url:'sugar-plugin:'+name,shortCircuit:true};
        const result=next(specifier,context);
        if(result.url.startsWith('file:')&&/^\/workspace(?:\/|$)/.test(modulePath(result.url)))
          throw Object.assign(Error('Remote workspace modules need a project subprocess; the host workspace is not a plugin module source'),{code:'ENOTSUP'});
        if(!hostDependency(result.url)){
          // CJS ignores an ESM URL query for its require.cache identity. Merely
          // marking a cached dependency cannot replace its captured host fs.
          // Private package modules are classified from their path from the start;
          // SDK modules deliberately remain host services. Only shared external
          // dependencies need this fail-closed check.
          if(!privateModule(result.url)&&!imported.has(result.url)&&
              (hostLoaded.has(identity(result.url))||result.url.startsWith('file:')&&require.cache[modulePath(result.url)]))throw sharedDependencyError(result.url);
          imported.add(result.url);
          pluginLoaded.add(identity(result.url));
        }
        return result;
      }
      const result=next(specifier,context);
      if(moduleUrl(result.url)&&!privateModule(result.url)&&!hostDependency(result.url)&&pluginLoaded.has(identity(result.url)))
        throw Object.assign(Error('This dependency was already loaded through a plugin file view and cannot be reused as a DSH host dependency: '+label(result.url)),{code:'ENOTSUP'});
      return result;
    },
    load(url,context,next){
      if(!url.startsWith('sugar-plugin:')){
        if(moduleUrl(url)&&!external(url)&&!hostDependency(url))hostLoaded.add(identity(url));
        return next(url,context);
      }
      const name=url.slice('sugar-plugin:'.length),value=views[name];
      if(!value)throw Error('Unknown plugin builtin');
      const exports=Object.keys(value).filter(key=>/^[A-Za-z_$][\w$]*$/.test(key)&&key!=='default');
      const source=`const value=globalThis[Symbol.for('dsh.sugar.pluginBuiltins')][${JSON.stringify(name)}];\n`+
        exports.map(key=>`export const ${key}=value[${JSON.stringify(key)}];`).join('\n')+
        '\nexport default value; export {value as "module.exports"};';
      return {format:'module',source,shortCircuit:true};
    }
  };
};
