'use strict';

const path = require('node:path');
const { execFile, spawn, fork } = require('node:child_process');
const wire = require('./plugin-process-wire.cjs');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const library = process.argv.includes('--sugar-plugin-global')
  ? '/opt/dsh/node_modules/@deepseek-ai/dsh-subprocess-local/lib'
  : path.join(__dirname, 'node_modules/@deepseek-ai/dsh-subprocess-local/lib');
let runner;
function launchProcess(spec, internals) {
  runner ??= require('./project-runner.cjs')(library);
  return runner.spawnSubprocess(spec, internals);
}
function create({launch = launchProcess, sandboxLauncher = process.argv[2]} = {}) {
const live = new Map();
// EOF may arrive after the exit/range response on another HTTP connection.
// Retain only owned pipe names briefly; no process, stream or capability survives.
const closedInputs = new Map();
const CLOSED_INPUT_TTL_MS = 30_000, MAX_CLOSED_INPUTS = 128;
function rememberClosedInputs(id, session) {
  if (!session.inputs.size) return;
  const now = performance.now();
  for (const [key, value] of closedInputs) if (value.expires <= now) closedInputs.delete(key);
  closedInputs.set(id, { expires: now + CLOSED_INPUT_TTL_MS, names: new Set(session.inputs.keys()) });
  while (closedInputs.size > MAX_CLOSED_INPUTS) closedInputs.delete(closedInputs.keys().next().value);
}
function acceptsClosedEnd(id, name) {
  const entry = closedInputs.get(id);
  if (!entry) return false;
  if (entry.expires <= performance.now()) { closedInputs.delete(id); return false; }
  return entry.names.has(name);
}
const terminalRuntime = { internals: {}, terminals: new Set(), selectContainmentMode: () => 'fallback' };

// The manager supplies the same pinned launcher image to this worker and its children.
// Probe once, even with concurrent first commands. On an unknown result the launcher
// keeps its normal diagnostics. The emulated ABI is fixed for the worker's lifetime.
let probeResult;
function probeEnforcement() {
  return new Promise(resolve => {
    execFile(sandboxLauncher, ['--probe'], { timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 4096 },
      (error, stdout) => {
        const status = stdout.trim();
        const partial = !error && status === 'landlock: partially enforced (older ABI)';
        if (partial || (!error && status === 'landlock: fully enforced')) {
          process.stderr.write('[Sugar] ' + status + '\n');
        }
        resolve(partial);
      });
  });
}

async function start(req, res, request) {
  const { id, spec, terminal } = request;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || live.has(id)) throw Error('Invalid or reused process ID');
  if (!Array.isArray(spec?.argv) || !spec.argv.length || !spec.argv.every(a => typeof a === 'string') ||
      typeof spec.cwd !== 'string' || !spec.cwd.startsWith('/')) throw Error('Invalid project process specification');
  closedInputs.delete(id); // A newly accepted use must never inherit an older command's EOF permissions.
  const session = { terminal, handle: null, child: null, stopping: false, inputs: new Map() };
  live.set(id, session);
  let finished = false;
  const stop = () => {
    if (!finished && session.handle) { session.stopping = true; session.handle.terminateForHostExit(); }
  };
  res.once('close', stop);
  try {
    const end = spec.argv[0] === sandboxLauncher ? spec.argv.indexOf('--') : -1;
    if (end > 0) {
      // Only the launcher's grants describe the sandbox. Arguments after -- belong to the command.
      if (spec.argv.some((arg, i) => i < end - 1 && arg === '--rw' && spec.argv[i + 1] === '/tmp')) {
        // This project's /tmp is writable even when HOME is not. Keep HOME and user config intact.
        (spec.env ??= {}).SUGAR_PACKAGE_HOME = '/tmp/sugar-packages';
      }
      probeResult ??= probeEnforcement();
      if (await probeResult) spec.argv.splice(1, 0, '--sugar-reported-partial');
      if (res.destroyed) return;
    }
    let childClosed;
    const bridge = spec.bridge;
    session.serialization = bridge?.serialization;
    if (bridge) {
      if (terminal) throw wire.unsupported('terminal IPC/extra stdio');
      const checked = wire.descriptors(bridge.stdio);
      if (!['json','advanced'].includes(bridge.serialization)) throw Error('Invalid IPC serialization');
      if (bridge.nodeFork && (checked.ipc < 0 || typeof bridge.nodeFork.modulePath !== 'string' ||
          typeof bridge.nodeFork.execPath !== 'string' || !Array.isArray(bridge.nodeFork.args) ||
          !Array.isArray(bridge.nodeFork.execArgv) || ![...bridge.nodeFork.args,...bridge.nodeFork.execArgv].every(x=>typeof x==='string'))) {
        throw Error('Invalid fork specification');
      }
    }
    const handle = terminal
      ? await require(path.join(library, 'index.js')).LocalSubprocessRuntime.prototype.spawnTerminal.call(terminalRuntime, spec)
      : launch(spec, bridge ? {spawn(program, args, options) {
          const configured = {...options, stdio: bridge.stdio, serialization: bridge.serialization};
          const child = bridge.nodeFork
            ? fork(bridge.nodeFork.modulePath, bridge.nodeFork.args,
                {...configured, execPath: bridge.nodeFork.execPath, execArgv: bridge.nodeFork.execArgv})
            : spawn(program, args, configured);
          session.child = child;
          childClosed = Promise.all([
            new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);}),
            ...child.stdio.slice(1).filter(Boolean).map(stream=>new Promise(resolve=>{stream.once('end',resolve);stream.once('close',resolve);}))
          ]);
          // Unix socketpairs support a write half-close while output still drains.
          // Windows named pipes do not; they are output-only in this sync bridge.
          if(bridge.sync&&process.platform!=='win32')for(let fd=3;fd<bridge.stdio.length;fd++)if(bridge.stdio[fd]==='pipe')child.stdio[fd].end();
          return child;
        }} : undefined);
    session.handle = handle;
    if (!terminal) {
      if (spec.stdio.stdin !== 'ignore' && handle.stdin) session.inputs.set('stdin', handle.stdin);
      if (handle.control) session.inputs.set('control', handle.control);
      if (bridge) for (let fd=3;fd<bridge.stdio.length;fd++) {
        if (bridge.stdio[fd]==='pipe' && session.child.stdio[fd]) session.inputs.set('fd:'+fd, session.child.stdio[fd]);
      }
    }
    if (res.destroyed) { stop(); return; }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
    const frame = event => res.write(JSON.stringify(event) + '\n');
    frame({ type: 'start', pid: handle.pid });
    if (session.child?.send) {
      let ipcFailed = false;
      session.child.on('message', (value, transferredHandle) => {
        if (ipcFailed) return;
        try {
          if (transferredHandle) {
            transferredHandle.close?.(); transferredHandle.destroy?.();
            throw wire.unsupported('IPC sendHandle');
          }
          if (!res.destroyed) {
            const packet=JSON.stringify({type:'message',data:wire.encode(value,bridge.serialization)})+'\n';
            if(res.writableLength+Buffer.byteLength(packet)>wire.MAX_QUEUED_BYTES)throw wire.error('ERR_IPC_MESSAGE_TOO_LARGE','Plugin IPC receive queue exceeds 16 MiB');
            res.write(packet);
          }
        } catch (error) {
          ipcFailed = true;
          if (!res.destroyed) frame({type:'error', error:wire.packError(error)});
          stop();
        }
      });
      session.child.once('disconnect', ()=>{if(!res.destroyed)frame({type:'disconnect'});});
    }
    const output = terminal ? ['output'] : ['stdout', 'stderr', 'control'];
    // Respect socket backpressure independently for each readable pipe. The default pipe
    // buffer remains bounded even while a client is suspended by Android.
    if (bridge) for (let fd=3;fd<bridge.stdio.length;fd++) if (bridge.stdio[fd]==='pipe') output.push('fd:'+fd);
    for (const name of output) {
      const stream = name.startsWith('fd:') ? session.child.stdio[Number(name.slice(3))] : handle[name];
      if (!stream) continue;
      stream.on('data', chunk => {
        if (res.destroyed || res.writableEnded) return;
        if (!frame({ type: 'data', name, data: Buffer.from(chunk).toString('base64') })) {
          stream.pause();
          res.once('drain', () => stream.resume());
        }
      });
      let ended = false;
      const end = () => {
        if (!ended && !res.destroyed && !res.writableEnded) frame({ type: 'end', name });
        ended = true;
      };
      stream.once('end', end);
      stream.once('close', end);
      stream.on('error', end);
    }
    const outcome = await handle.done;
    if (!res.destroyed) frame({ type: 'exit', outcome });
    // Extra pipes and IPC belong to the real child. Drain them before closing HTTP.
    if (childClosed) await childClosed;
    // An interactive shell may exit with background children still doing project work.
    if (terminal && spec.shellActivity) {
      while (!res.destroyed && (await handle.inspectActivity()).state !== 'idle') await delay(500);
    }
    if (terminal) await handle.terminate();
    else if (session.stopping) await handle.waitForExit();
    else {
      // The shell has exited. Its surviving jobs now belong to this project,
      // and may outlive the HTTP exchange (including the initiating chat).
      for (const stream of [handle.stdin, handle.stdout, handle.stderr, handle.control]) stream?.destroy();
    }
    finished = true;
    if (!res.destroyed) res.end(JSON.stringify({ type: 'range' }) + '\n');
  } catch (error) {
    stop();
    if (!res.headersSent) throw error;
    if (!res.destroyed) res.end(JSON.stringify({ type: 'error', error: wire.packError(error), message: error.message, code: error.code }) + '\n');
  } finally {
    res.off('close', stop);
    if (finished && !session.stopping) rememberClosedInputs(id, session);
    live.delete(id);
  }
}

async function operation({ id, op, name, data, args = [] }) {
  const entry = live.get(id);
  if (!entry?.handle) {
    if (!entry && op === 'end' && acceptsClosedEnd(id, name)) return;
    throw Error('Project process has exited');
  }
  const h = entry.handle;
  if (op === 'send') {
    if (!entry.child?.connected) throw wire.error('ERR_IPC_CHANNEL_CLOSED','Plugin IPC channel closed');
    const message=wire.decode(data,entry.serialization??'json');
    return new Promise((resolve,reject)=>entry.child.send(message,error=>error?reject(error):resolve()));
  }
  if (op === 'disconnect') {
    if (entry.child?.connected) entry.child.disconnect();
    return;
  }
  if (op === 'terminate' || op === 'kill') entry.stopping = true;
  if (op === 'terminate') return h.terminate();
  if (op === 'kill') return h.terminateForHostExit();
  if (entry.terminal) {
    if (op === 'inspectActivity' || op === 'inspectForeground') return h[op]();
    if (op === 'write' && typeof args[0] === 'string') return h.write(args[0]);
    if (op === 'resize' && args.length === 2 && args.every(i => Number.isInteger(i) && i > 0)) return h.resize(...args);
    if (op === 'signalForeground' && ['SIGINT', 'SIGTSTP', 'SIGHUP', 'SIGTERM', 'SIGKILL'].includes(args[0])) return h.signalForeground(args[0]);
  } else if ((op === 'data' || op === 'end') && (name === 'stdin' || name === 'control' || /^fd:(?:[3-9]|[12][0-9]|3[01])$/.test(name))) {
    const stream = entry.inputs.get(name);
    if (!stream) throw Error('Project pipe is closed');
    // Repeating EOF is harmless after either peer has completed this owned pipe.
    // DATA retains the strict closed-pipe failure below.
    if (op === 'end') { if (!stream.destroyed && !stream.writableEnded) stream.end(); return; }
    if (stream.destroyed || stream.writableEnded) throw Error('Project pipe is closed');
    if (!stream.write(Buffer.from(data, 'base64'))) await once(stream, 'drain');
    return;
  }
  throw Error('Unsupported project process operation');
}

const hasActive = () => live.size > 0;
const handle = async (req, res, pathname) => {
  if (req.method !== 'POST' || !['/process/start', '/process/op'].includes(pathname)) { res.writeHead(404).end(); return; }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) { res.writeHead(413).end(); return; }
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (pathname === '/process/start') return start(req, res, body);
  const result = await operation(body);
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({result}));
};
return {hasActive,handle};
}
module.exports={...create(),create};
