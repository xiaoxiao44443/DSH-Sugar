'use strict';
// With a fresh debug diagnostic session open on the device, run this once per diagnostic mode.
// Node 22+, adb on PATH (or ADB), ANDROID_SERIAL optional.
const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const {once} = require('node:events');
const {promisify} = require('node:util');
const exec = promisify(execFile);
const device = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : ['-d'];
async function adb(...args) {
  return (await exec(process.env.ADB || 'adb', [...device, ...args], {windowsHide:true})).stdout.trim();
}

// Runs as a separate Node process in the diagnostic guest, reading only the new QA session.
// Node's synchronous Zstd decoder returns one frame at a time for this concatenated log.
function inspectDisk(sessionId, turnCount) {
  const fs = require('node:fs'), zlib = require('node:zlib');
  const root = '/tmp/recovery-home/.dsh';
  const leaf = fs.readdirSync(root, {recursive:true})
    .find(p => p.endsWith('/'+sessionId+'/session.v4.jsonl.zstd'));
  if (!leaf) throw Error('QA snapshot is missing');
  const log = fs.readFileSync(root+'/'+leaf), chunks = [];
  let offset = 0;
  while (offset < log.length) {
    const frame = zlib.zstdDecompressSync(log.subarray(offset), {info:true});
    if (!frame.engine.bytesWritten) throw Error('invalid QA frame');
    chunks.push(frame.buffer);
    offset += frame.engine.bytesWritten;
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  for (let n = 1; n <= turnCount; n++) {
    if (!raw.includes('SUGAR_DIAG_QA_'+n) || !raw.includes('SUGAR_DIAG_REPLY_'+n)) throw Error('QA transcript incomplete on disk');
  }
  console.log('SUGAR_QA_SNAPSHOT_BYTES='+log.length);
}

// This code runs inside DSH's real authenticated WebView. The existing client
// services perform the same calls as the chat UI and terminal panel.
async function roundTrip(remote, sessions, {port, diskSource}) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function eventually(check, description) {
    for (let n = 0; n < 100; n++) {
      const value = await check();
      if (value) return value;
      await sleep(250);
    }
    throw Error(description);
  }
  function ok(response, action) {
    if (!response.ok) throw Error(action+' '+response.error.code);
    return response.value;
  }
  const presets = ok(await remote.agentPresets.list(),'verify diagnostic preset').presets;
  await sessions.refresh();
  const existing = Object.values(sessions.list.getSnapshot().byId);
  const drafts = [...document.querySelectorAll('textarea,[contenteditable=true]')];
  if (presets.length !== 1 || presets[0].id !== 'sugar-recovery'
      || existing.some(s => !s.blank)
      || drafts.some(e => (e.value ?? e.innerText ?? '').trim())) {
    throw Error('open a fresh, empty diagnostic session before this test');
  }
  const baseURL = 'http://127.0.0.1:'+port;
  const ref = 'SUGAR_DIAG_QA_TEST_KEY';
  ok(await remote.settings.mutate('llm-deepseek', [
    {op:'set',path:['baseURL'],value:baseURL}, {op:'set',path:['apiKeyEnv'],value:ref},
  ], undefined), 'set temporary model endpoint');
  ok(await remote.credentials.set(ref, 'sugar-local-qa'), 'set dummy credential');
  const catalog = ok(await remote.models.catalog(), 'temporary model catalog');
  if (catalog.default.provider !== 'deepseek-official' ||
      !catalog.groups.some(g => g.id === 'deepseek-official')) throw Error('temporary model route unavailable');
  const workspace = ok(await remote.workspace.initializeDefault(), 'default workspace').workspace;
  const {sessionId} = ok(await remote.session.create({workspaceId:workspace.workspaceId}), 'create QA chat');
  async function verifyFile(turnCount) {
    const id = 'sugar-qa-'+crypto.randomUUID();
    const source = '('+diskSource+')('+JSON.stringify(sessionId)+','+turnCount+')';
    const command = 'node -e "eval(Buffer.from(\''+btoa(source)+'\',\'base64\').toString())"';
    ok(await remote.terminal.create(sessionId,{id,cols:100,rows:24}), 'start diagnostic PTY');
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(),20000);
    try {
      const pipe = remote.terminal.attach(sessionId,id,control.signal);
      let sent = false, tail = '';
      for await (const frame of pipe) {
        if (!sent && (frame.type==='snapshot' || frame.type==='state') && frame.writable) {
          pipe.send({type:'write',sequence:1,data:command+'\r'});
          sent = true;
        }
        if (frame.type==='output') {
          tail = (tail+frame.data).slice(-500);
          const found = /SUGAR_QA_SNAPSHOT_BYTES=(\d+)/.exec(tail);
          if (found) return Number(found[1]);
        }
      }
      throw Error('guest failed to read persisted QA transcript');
    } finally {
      clearTimeout(timer);
      control.abort();
      await remote.terminal.close(sessionId,id);
    }
  }

  const sizes = [];
  for (let n = 1; n <= 2; n++) {
    const text = 'SUGAR_DIAG_QA_'+n, reply = 'SUGAR_DIAG_REPLY_'+n;
    ok(await remote.session.prompt({requestId:crypto.randomUUID(),sessionId,mode:'queue',content:[{type:'text',text}]}), 'send turn '+n);
    await eventually(async () => {
      const {records} = ok(await remote.session.events({address:{kind:'session',sessionId}}), 'read QA chat');
      const events = records.map(r => r.event).filter(Boolean);
      if (/EACCES|EPERM/.test(JSON.stringify(events))) throw Error('permission error in QA transcript');
      return events.some(e => e.type.includes('assistant') && JSON.stringify(e.data).includes(reply))
          && events.filter(e => e.type==='turn/end').length >= n;
    }, 'missing assistant reply '+n);
    sizes.push(await verifyFile(n));
  }

  async function open() {
    await sessions.refresh();
    await eventually(() => window.SugarNavigation.openConversation(sessionId),'open the new QA chat');
    await eventually(() => window.SugarNavigation.state().routeKey.includes(sessionId)
      && [1,2].every(n=>document.body.innerText.includes('SUGAR_DIAG_QA_'+n) && document.body.innerText.includes('SUGAR_DIAG_REPLY_'+n)),
    'reopen the two-turn conversation in the chat UI');
  }
  await open();
  await eventually(() => window.SugarNavigation.action('home'), 'leave chat');
  await eventually(() => window.SugarNavigation.state().isHome, 'reach workspace home');
  await open();
  return {sizes,sessionId};
}

async function exercise(port) {
  const pid = await adb('shell','pidof','-s','app.dsh.sugar:recovery');
  assert.match(pid,/^\d+$/,'open a temporary diagnostic session first');
  const forward = await adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
  let socket;
  try {
    const pages = await (await fetch('http://127.0.0.1:'+forward+'/json/list')).json();
    const page = pages.find(p=>p.type==='page' && /^http:\/\/127\.0\.0\.1:\d+\//.test(p.url));
    assert(page,'local diagnostic DSH page');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await once(socket,'open',{signal:AbortSignal.timeout(5000)});
    let serial = 0;
    async function call(method,params) {
      const id = ++serial;
      const pending = once(socket,'message',{signal:AbortSignal.timeout(150000)});
      socket.send(JSON.stringify({id,method,params}));
      const answer = JSON.parse((await pending)[0].data);
      assert.equal(answer.id,id);
      if (answer.error) throw Error(answer.error.message);
      if (answer.result.exceptionDetails) throw Error(answer.result.exceptionDetails.exception?.description || 'diagnostic script failed');
      return answer.result;
    }
    const props = objectId => call('Runtime.getProperties',{objectId,ownProperties:true});
    // The debug target exposes the existing navigation plugin's lexical scope.
    // No app test endpoint, authentication token or permanent JS global is needed.
    const fn = (await call('Runtime.evaluate',{expression:'window.SugarNavigation?.action'})).result.objectId;
    assert(fn,'wait for the diagnostic DSH UI to load');
    const scopeList = (await props(fn)).internalProperties.find(p=>p.name==='[[Scopes]]').value.objectId;
    let sessionStore;
    for (const scope of (await props(scopeList)).result) {
      if (!scope.value?.description?.startsWith('Closure')) continue;
      sessionStore = (await props(scope.value.objectId)).result.find(v=>v.name==='sessions')?.value?.objectId;
      if (sessionStore) break;
    }
    assert(sessionStore,'DSH session store unavailable');
    const result = await call('Runtime.callFunctionOn',{
      objectId:sessionStore,returnByValue:true,awaitPromise:true,
      arguments:[{value:{port,diskSource:inspectDisk.toString()}}],
      functionDeclaration:`async function(spec) {
        const run = ${roundTrip.toString()};
        return await new Promise((resolve,reject)=>{
          const timeout = setTimeout(()=>reject(Error('diagnostic DSH services unavailable')),10000);
          const scope = this.rootCtx.inject(['remote.models','remote.settings','remote.credentials','remote.session','remote.workspace','remote.terminal','remote.agentPresets'],ctx=>{
            clearTimeout(timeout);
            Promise.resolve().then(()=>run(ctx.remote,this,spec)).then(resolve,reject).finally(()=>scope.dispose());
          });
        });
      }`,
    });
    const {sizes,sessionId} = result.result.value;
    const evaluate = async expression =>
      (await call('Runtime.evaluate',{expression,returnByValue:true})).result.value;
    const oldDocument = await evaluate('performance.timeOrigin');
    await evaluate('setTimeout(()=>location.reload(),0);true');
    const reopened = `performance.timeOrigin !== ${oldDocument} && (()=>{
      const nav=window.SugarNavigation, id=${JSON.stringify(sessionId)};
      if(!nav)return false;
      if(!nav.state().routeKey.includes(id)){nav.openConversation(id);return false}
      return [1,2].every(n=>document.body.innerText.includes('SUGAR_DIAG_QA_'+n) &&
        document.body.innerText.includes('SUGAR_DIAG_REPLY_'+n));
    })()`;
    for (let attempt=0; attempt<110; attempt++) {
      try { if (await evaluate(reopened)) return sizes; }
      catch(error) { if(!/context|navigation/i.test(error.message)) throw error; }
      await new Promise(resolve => setTimeout(resolve,250));
    }
    throw Error('reloaded WebView did not reopen both persisted turns');
  } finally {
    socket?.close();
    await adb('forward','--remove','tcp:'+forward);
  }
}

async function main() {
  const model = await require('./recovery-test-model.cjs').start();
  try {
    const endpoint = 'tcp:'+model.port;
    await adb('reverse','--no-rebind',endpoint,endpoint);
    try {
      const sizes = await exercise(model.port);
      assert(sizes[0]>0 && sizes[1]>sizes[0],'both turns persisted in the same diagnostic chat');
      console.log('Two diagnostic turns saved and reopened after WebView reload. Verified Zstd transcript sizes:', ...sizes);
    } finally {
      await adb('reverse','--remove',endpoint);
    }
  } finally {
    await model.close();
  }
}
module.exports = {exercise};
if (require.main === module) main().catch(e => {console.error(e.message);process.exitCode=1;});
