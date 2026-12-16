'use strict';

const http = require('node:http');
const net = require('node:net');
const {createHmac, randomBytes, timingSafeEqual} = require('node:crypto');
const capability = () => randomBytes(32).toString('base64url');

// Only the DSH control process holds the callback credential and conversation objects.
// Project children receive one bearer for the lifetime of their Bash or PTY.
module.exports.create = function create(management, authorizeOwner, authorizeRoot) {
  const tickets = new Map();
  let service, starting, retryAfter = 0;

  async function listen() {
    const key = capability();
    const mac = text => createHmac('sha256',key).update(text).digest('hex');
    const server = http.createServer({requestTimeout:5000, headersTimeout:4000, maxHeaderSize:4096}, async (req, res) => {
      const reply = (code, body, nonce) => {
        const text = JSON.stringify(body);
        const headers = {'Content-Type':'application/json', 'Cache-Control':'no-store', Connection:'close'};
        if (nonce) headers['X-Sugar-Validator-Proof'] = mac('response\n' + nonce + '\n' + text);
        res.writeHead(code, headers);
        res.end(text);
      };
      const auth = req.headers.authorization || '';
      if (req.method !== 'POST' || req.url !== '/authorize' || req.headers.origin !== undefined ||
          !/^Sugar-HMAC [0-9a-f]{64}$/.test(auth)) {
        return reply(403,{ok:false});
      }
      const size = Number(req.headers['content-length']);
      if (!Number.isInteger(size) || size < 1 || size > 65536 || req.headers['transfer-encoding'] ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(400,{ok:false});
      let nonce;
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const text = Buffer.concat(chunks).toString('utf8');
        if (!timingSafeEqual(Buffer.from(auth.slice(11)), Buffer.from(mac('request\n' + text)))) return reply(403,{ok:false});
        const request = JSON.parse(text);
        if (typeof request.nonce !== 'string' ||
            !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request.nonce)) return reply(400,{ok:false});
        nonce = request.nonce;
        const {token, needGuide} = request;
        const ticket = tickets.get(token);
        if (!ticket || typeof needGuide !== 'boolean') throw Error('本次终端的 ADB 凭据已失效。');
        const ui = request.ui === true;
        ticket.used = true;
        const route = authorizeOwner(ticket.owner, ticket.project, needGuide, ui);
        if (request.rootCommand !== undefined) {
          if (typeof request.rootCommand !== 'string' || !request.rootCommand.trim() ||
              request.rootCommand.includes('\0') || Buffer.byteLength(request.rootCommand) > 16384)
            throw Error('Root 脚本无效或超过 16 KiB。');
          if (!authorizeRoot) throw Error('Root 会话权限服务未就绪。');
          const pending = new AbortController();
          const disconnected = () => pending.abort(Error('Root 请求已取消。'));
          ticket.rootRequests.add(pending);
          res.once('close', disconnected);
          // A human approval may take longer than the header deadline.
          req.socket.setTimeout(0);
          try {
            await authorizeRoot(ticket.owner, ticket.project, request.rootCommand, pending.signal);
            pending.signal.throwIfAborted();
            if (tickets.get(token) !== ticket) throw Error('本次终端凭据已失效。');
            authorizeOwner(ticket.owner, ticket.project, false, false);
          } finally {
            ticket.rootRequests.delete(pending);
            res.off('close', disconnected);
          }
        }
        const result = {id:ticket.project.id,root:ticket.project.root};
        if (ui) result.route = route;
        if (request.mobile === true || ui) {
          result.conversation = ticket.owner.agent.id;
          result.manual = ticket.owner.manual === true;
          result.taskId = ticket.taskId;
        }
        reply(200,{ok:true,result},nonce);
      } catch (error) {
        reply(200,{ok:false,error:{message:String(error.message).slice(0,200)}},nonce);
      }
    });
    server.maxConnections = 32;
    server.setTimeout(5000);
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen(0,'127.0.0.1',() => { server.off('error',reject); resolve(); });
    });
    try {
      const {port} = await management({op:'adbCliReady',port:server.address().port,token:key}, AbortSignal.timeout(5000));
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid ADB broker port');
      server.unref();
      service = {server,port};
    } catch (error) { server.close(); throw error; }
  }
  function start() {
    if (service || Date.now() < retryAfter) return Promise.resolve();
    if (!starting) starting = listen().catch(() => {
      retryAfter = Date.now() + 5000;
      console.warn('DSH Sugar: cannot register the ADB CLI session verifier');
    }).finally(() => { starting = undefined; });
    return starting;
  }
  function issue(owner, project, taskId = '') {
    if (!service || !owner || tickets.size >= 2048) return undefined;
    const token = capability();
    const ticket = {owner,project,taskId,used:false,rootRequests:new Set()};
    ticket.revoke = () => {
      if (!tickets.delete(token)) return;
      for (const request of ticket.rootRequests) request.abort(Error('本次终端凭据已失效。'));
      if (!ticket.used) return;
      // Unused leases never reached an Android stream. A used lease can have
      // an in-flight transfer even when the native client closes abruptly.
      const notify = () => management({op:'adbCliRevoke',token}, AbortSignal.timeout(3000));
      notify().catch(() => notify().catch(() => {}));
    };
    tickets.set(token,ticket);
    return {env:{SUGAR_ADB_PORT:String(service.port), SUGAR_ADB_TOKEN:token}, revoke:ticket.revoke};
  }
  function revokeProject(id) {
    for (const ticket of tickets.values()) if (ticket.project.id === id) ticket.revoke();
  }
  function revokeRootSession(session) {
    for (const [token,ticket] of tickets) {
      if (session && ticket.owner.agent.session !== session) continue;
      if (session && ticket.owner.manual) continue;
      for (const request of ticket.rootRequests) request.abort(Error('会话结束或权限改变，Root 操作已取消。'));
      if (ticket.used) {
        const notify = () => management({op:'adbCliRevoke',token,rootOnly:true}, AbortSignal.timeout(3000));
        notify().catch(() => notify().catch(() => {}));
      }
    }
  }
  return {start, issue, mobile, revokeProject, revokeRootSession};
};

// ProjectAdbCli frames are channel + big-endian length + body. The client
// keeps its write half open until exit. Disconnecting cancels the native call.
async function mobile(lease, method, sessionId, args, signal) {
  const {SUGAR_ADB_PORT:port, SUGAR_ADB_TOKEN:token} = lease.env;
  const request = JSON.stringify({op:'mobileUse', token, method, sessionId, args}) + '\n';
  if (Buffer.byteLength(request) > 65536) throw Error('Oversized phone command.');
  signal.throwIfAborted();
  const socket = net.createConnection({host:'127.0.0.1', port:Number(port),
    signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
  try {
    const out = [], err = [];
    let data = Buffer.alloc(0), total = 0;
    socket.write(request);
    for await (const part of socket) {
      total += part.length;
      if (total > 64*1024*1024) throw Error('Oversized phone response.');
      data = data.length ? Buffer.concat([data, part]) : part;
      while (data.length >= 5) {
        const channel = data[0], size = data.readUInt32BE(1);
        if (size > 65536) throw Error('Invalid phone frame size.');
        if (data.length < 5 + size) break;
        const body = data.subarray(5, 5 + size);
        data = data.subarray(5 + size);
        if (channel === 1) out.push(body);
        else if (channel === 2) err.push(body);
        else if (channel === 3 && size === 4) {
          if (body.readInt32BE()) throw Error(Buffer.concat(err).toString().slice(0,240) || 'Phone bridge error.');
          const reply = JSON.parse(Buffer.concat(out).toString());
          if (reply?.ok !== true) throw Error(reply?.error?.message || 'Phone command failed.');
          return reply;
        } else throw Error('Invalid phone response frame.');
      }
    }
    throw Error('Phone connection ended before the action was confirmed.');
  } finally { socket.destroy(); }
}
