'use strict';

// Targeted supplement to check-plugin-files-worker.cjs. Reuse its temporary
// workspace; load the production source unchanged only to count/inject encoding.
module.exports = async function checkResponseEncoding({ root, filename }) {
  const assert = require('node:assert/strict');
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const v8 = require('node:v8'), {PassThrough} = require('node:stream');
  const {EventEmitter} = require('node:events');
  const source = await fs.promises.readFile(filename, 'utf8');
  const payload = Buffer.from([0, 128, 255, 13, 10]);
  await fs.promises.writeFile(path.join(root, 'response-encoding.bin'), payload);
  await fs.promises.writeFile(path.join(root, 'response-first-read.bin'), Buffer.alloc(1024*1024+1,7));
  await fs.promises.mkdir(path.join(root, 'response-encoding-dir'), {recursive:true});
  const checks = [];
  async function fixture(run) {
    const state = {encoded:[], closes:[], openFiles:0, fault:null, failClose:false, result:null};
    const sentinel = Object.assign(Error('injected encoding failure'), {code:'TEST_ENCODE'});
    const promises = {...fs.promises};
    for (const name of ['open','opendir']) promises[name] = async (...args) => {
      const file = await fs.promises[name](...args); state.openFiles++;
      return new Proxy(file, {get(target,key) {
        if (key === 'close') return () => {
          const task = target.close().then(() => {state.openFiles--; if (state.failClose) throw Error('injected close rejection');});
          state.closes.push(task); return task;
        };
        const value = Reflect.get(target,key,target);
        return typeof value === 'function' ? value.bind(target) : value;
      }});
    };
    promises.readdir = (...args) => state.result === null ? fs.promises.readdir(...args) : Promise.resolve(state.result);
    promises.writeFile = async () => {}; // Boundary requests must not create 32 MiB fixture files.
    const exports = {};
    vm.compileFunction(source, ['require','exports'], {filename})(name => {
      if (name === 'node:fs') return {...fs,promises};
      if (name !== 'node:v8') return require(name);
      return {...v8,serialize(value) {
        if (Object.hasOwn(value,'result')) {
          if (state.fault === 'throw') throw sentinel;
          if (state.fault === 'oversize') return Buffer.allocUnsafe(exports.MAX_BYTES + 1);
          const bytes = v8.serialize(value); state.encoded.push(bytes); return bytes;
        }
        return v8.serialize(value);
      }};
    }, exports);
    const backend = exports.createBackend({root});
    async function http(request, mode = 'success') {
      const req = new PassThrough(); req.method = 'POST'; req.url = '/plugin-fs';
      const res = new EventEmitter(); res.destroyed = mode === 'already-closed';
      let bytes, status, delivery = Promise.resolve();
      res.writeHead = code => {status=code; return res;};
      res.end = (data, done) => {
        bytes=data;
        // Exercise asynchronous write completion. A successful completion owns
        // the published handle; a subsequent response close must not reclaim it.
        delivery = new Promise(resolve => setImmediate(() => {
          if (mode === 'close-before-callback') {res.destroyed=true; res.emit('close');}
          done?.(mode === 'write-error' || mode === 'close-before-callback' ? Error('injected write failure') : undefined);
          if (mode === 'success') res.emit('close');
          resolve();
        }));
        return res;
      };
      const task=backend.handle(req,res); req.end(v8.serialize(request)); await task;
      await delivery; await Promise.allSettled(state.closes);
      return {bytes,status,envelope:bytes && v8.deserialize(bytes)};
    }
    try {await run({backend,state,http,sentinel,MAX_BYTES:exports.MAX_BYTES});}
    finally {state.fault=null; state.failClose=false; await backend.close(); await Promise.allSettled(state.closes); assert.equal(state.openFiles,0);}
  }
  await fixture(async ({backend,state,http}) => {
    const request={method:'readFile',args:['/workspace/response-encoding.bin']};
    const [one,two]=await Promise.all([http(request),http(request)]);
    assert.equal(state.encoded.length,2,'one result encoding per HTTP request');
    assert.notStrictEqual(one.bytes,two.bytes,'responses must not share an encoding buffer');
    for (const result of [one,two]) {
      assert(state.encoded.includes(result.bytes),'HTTP must send the exact checked buffer');
      assert.deepEqual(result.bytes,v8.serialize({result:payload}));
    }
    assert.deepEqual(await backend.execute(request),payload);
  });
  checks.push('one owned result encoding per HTTP response');

  function exact(build, measure, target) {
    let length=target-measure(build(Buffer.alloc(0)));
    for (let attempt=0;attempt<6;attempt++) {
      const value=build(Buffer.alloc(length)), size=measure(value);
      if (size===target) return value;
      length+=target-size;
    }
    throw Error('Could not construct encoded boundary');
  }
  await fixture(async ({backend,state,http,MAX_BYTES}) => {
    const size=value=>v8.serialize(value).length;
    const normalized=value=>size(v8.deserialize(v8.serialize(value)));
    const build=buffer=>({method:'writeFile',args:['/workspace/encoding-boundary.bin',buffer],writable:true});
    const direct=exact(build,size,MAX_BYTES); await backend.execute(direct);
    await assert.rejects(backend.execute(build(Buffer.alloc(direct.args[1].length+1))),{code:'EFBIG'});
    // Do not assume serialized bytes are stable after deserialize: request arrays
    // on Node 24.18 gain 4 bytes. Both original bounds must continue to apply.
    const wire=exact(build,value=>Math.max(size(value),normalized(value)),MAX_BYTES);
    assert.equal((await http(wire)).status,200);
    assert.equal((await http(build(Buffer.alloc(wire.args[1].length+1)))).envelope.error.code,'EFBIG');
    const result=exact(buffer=>({result:[buffer]}),size,MAX_BYTES).result;
    state.result=result; const request={method:'readdir',args:['/workspace',{encoding:'buffer'}]};
    assert.deepEqual(await backend.execute(request),result);
    assert.equal((await http(request)).bytes.length,MAX_BYTES);
    state.result=[Buffer.alloc(result[0].length+1)];
    await assert.rejects(backend.execute(request),{code:'EFBIG'});
    const rejected=await http(request); assert.equal(rejected.status,413); assert.equal(rejected.envelope.error.code,'EFBIG');
  });
  checks.push('encoded request/result boundaries, including request re-serialization');

  for (const method of ['open','opendir','readFileStart']) {
    const request={method,args:[method==='open'?'/workspace/response-encoding.bin':method==='readFileStart'?'/workspace/response-first-read.bin':'/workspace/response-encoding-dir']};
    for (const entry of ['direct','http']) for (const fault of ['throw','oversize']) await fixture(async ({backend,state,http,sentinel}) => {
      state.fault=fault; state.failClose=true;
      if (entry==='direct') {
        await assert.rejects(backend.execute(request),error=>fault==='throw'?error===sentinel:error.code==='EFBIG');
      } else {
        const result=await http(request); assert.equal(result.envelope.error.code,fault==='throw'?'TEST_ENCODE':'EFBIG');
      }
      assert.equal(backend.handleCount,0); assert.equal(state.openFiles,0); assert.equal(state.closes.length,1);
    });
    await fixture(async ({backend,state,http}) => {
      const opened=await http(request); assert.equal(backend.handleCount,1,'successful delivery retains its handle after response close');
      state.fault='throw';
      const followup={method:method==='opendir'?'readDir':'stat',args:[],handle:opened.envelope.result.handle};
      await assert.rejects(backend.execute(followup),{code:'TEST_ENCODE'});
      assert.equal(backend.handleCount,1); assert.equal(state.openFiles,1);
      state.fault=null;
    });
    for (const mode of ['already-closed','write-error','close-before-callback']) await fixture(async ({backend,state,http}) => {
      await http(request,mode); assert.equal(backend.handleCount,0); assert.equal(state.openFiles,0); assert.equal(state.closes.length,1);
    });
  }
  checks.push('new handle cleanup preserves encoding errors and existing handles');
  checks.push('asynchronous response completion, cancellation and idempotent cleanup');
  return checks;
};
