import { readFileSync } from 'node:fs';

// Only Sugar's authenticated browser index receives this private UI preference snapshot.
// No Node/DSH module is replaced, and no request body or credentials are transported.
export const inject = ['webServer'];
export function apply(ctx) {
  let script;
  try {
    const bytes = readFileSync('/opt/sugar/page-restore.js');
    if (bytes.length === 0 || bytes.length > 65536) return;
    script = bytes.toString('utf8');
    if (!script.startsWith('/* Sugar-owned narrow UI restoration.') || /<\/script/i.test(script)) return;
  } catch { return; } // A missing optional snapshot keeps the ordinary page unchanged.
  ctx.on('webserver/index-inject', (rows, peer) => {
    const connection = ctx.get('connection');
    if (!Array.isArray(rows) || !connection?.browserPeer || peer !== connection.browserPeer) return;
    rows.push({kind:'script', placement:'head', text:script});
  });
}
