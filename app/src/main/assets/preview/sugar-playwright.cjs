'use strict';

const { once } = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const { chromium } = require('playwright-core');
const { ws: WebSocket } = require('playwright-core/lib/utilsBundle');

// The project command channel already authenticates this shell. Its lifetime owns the display.
async function requestPreview(lease, online) {
  lease.setTimeout(15000, () => lease.destroy(Error('Preview startup timeout')));
  lease.write(JSON.stringify({ op: 'preview', online, token: process.env.SUGAR_ADB_TOKEN }) + '\n');
  let bytes = Buffer.alloc(0);
  for await (const chunk of lease.iterator({ destroyOnReturn: false })) {
    bytes = Buffer.concat([bytes, chunk]);
    if (bytes.length < 5) continue;
    const size = bytes.readUInt32BE(1);
    if (size > 4096) throw Error('Invalid preview response');
    if (bytes.length < 5 + size) continue;
    const data = bytes.toString('utf8', 5, 5 + size);
    if (bytes[0] !== 1) throw Error(data.trim() || 'Cannot create a preview');
    lease.setTimeout(0);
    return JSON.parse(data);
  }
  throw Error('The preview closed during startup');
}

// The project lease sends its exit frame only after the preview data has been cleared.
async function waitForExit(lease) {
  let bytes = Buffer.alloc(0);
  for await (const chunk of lease) {
    bytes = Buffer.concat([bytes, chunk]);
    if (bytes.length < 5) continue;
    const size = bytes.readUInt32BE(1);
    if (size > 4096) throw Error('Invalid preview exit response');
    if (bytes.length < 5 + size) continue;
    if (bytes[0] === 3 && size === 4 && bytes.readInt32BE(5) === 0) return;
    if (bytes[0] === 2) throw Error(bytes.toString('utf8', 5, 5 + size).trim());
    break;
  }
  throw Error('Preview ended without confirming cleanup');
}

async function connect({ files = [], online = false } = {}) {
  const port = Number(process.env.SUGAR_ADB_PORT);
  if (!Number.isInteger(port) || !process.env.SUGAR_ADB_TOKEN) throw Error('Run in a Sugar project terminal.');
  const lease = net.createConnection({ host: '127.0.0.1', port });
  try {
    const { url, key } = await requestPreview(lease, online);
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser$/.test(url) || !key) throw Error('Invalid preview endpoint');
    const finished = waitForExit(lease).catch(error => error);
    const browser = await attach(new URL(url), { 'X-Sugar-Preview': key }, files);
    return { browser, async close() {
      const timer = setTimeout(() => lease.destroy(Error('Preview cleanup timeout')), 15000);
      try {
        await browser.close();
        const failure = await finished;
        if (failure) throw failure;
      } finally { clearTimeout(timer); lease.destroy(); }
    } };
  } catch (error) {
    lease.destroy();
    throw error;
  }
}

// Playwright's ConnectOverCDPTransport keeps locator actions, waits and screenshot
// preparation in Playwright. Only the final pixel read needs an Android implementation.
async function attach(endpoint, headers, files) {
  const socket = new WebSocket(endpoint, { headers, handshakeTimeout: 5000, perMessageDeflate: false });
  await once(socket, 'open');
  const capture = new URL('/frame', endpoint);
  capture.protocol = 'http:';
  const transport = {
    send(message) {
      if (message.method !== 'Page.captureScreenshot') return socket.send(JSON.stringify(message));
      const { id, sessionId, params } = message;
      frame(params).then(
        data => transport.onmessage?.({ id, sessionId, result: { data } }),
        error => transport.onmessage?.({ id, sessionId, error: { code: -32000, message: error.message } })
      );
    },
    close() { socket.close(); }
  };
  async function frame(params) {
    const response = await fetch(capture, {
      headers: { ...headers, 'X-Sugar-Frame': JSON.stringify(params) },
      signal: AbortSignal.timeout(7000), redirect: 'error'
    });
    if (!response.ok) throw Error('Android preview supports visible viewport screenshots only.');
    return Buffer.from(await response.arrayBuffer()).toString('base64');
  }
  socket.on('message', data => transport.onmessage?.(JSON.parse(data.toString())));
  socket.on('close', () => transport.onclose?.());
  socket.on('error', () => socket.terminate());
  try {
    const browser = await chromium.connectOverCDP(transport, { noDefaults: true, timeout: 12000 });
    for (const name of files) {
      if (name.split('/').some(x => !x || x === '.' || x === '..')) throw Error('Use relative preview paths.');
      const stat = await fs.stat(name);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error('Preview needs regular files up to 8 MiB.');
      const response = await fetch(new URL('/asset', capture), {
        headers: { ...headers, 'X-Sugar-Path': encodeURIComponent(name) }, method: 'PUT',
        body: await fs.readFile(name), signal: AbortSignal.timeout(8000), redirect: 'error'
      });
      if (!response.ok) throw Error('Failed to load ' + name);
    }
    return browser;
  } catch (error) {
    socket.terminate();
    throw error;
  }
}

module.exports = { connect };
