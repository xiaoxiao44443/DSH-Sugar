// Called by check-dsh-upgrade.py with the exact command and composer bundles from the APK.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {join} = require('node:path');
const vm = require('node:vm');
const assets = join(__dirname, '../app/src/main/assets');
const hooks = require(join(assets, 'guest/project-hooks.json'));
const sources = JSON.parse(readFileSync(0, 'utf8'));
function patched(name) {
  const recipe = hooks['dsh-client-ui-' + name + '/lib/client.js'];
  let source = sources[name];
  assert.equal(createHash('sha256').update(source).digest('hex'), recipe.hash);
  for (const [before, after] of recipe.edits) {
    assert.equal(source.split(before).length, 2);
    source = source.replace(before, () => after);
  }
  new vm.Script(source);
  return source;
}
const commands = patched('commands');
const section = commands.match(/const SECTION_ROWS=.+?;/)[0];
const sort = commands.slice(commands.indexOf('function sectionRows('), commands.indexOf('function claimToken('));
const ordered = vm.runInNewContext(section + sort + 'sectionRows(rows, k => k)', {
  rows: ['feedback','album','model','file'].map(name => ({name}))
});
assert.deepEqual(Array.from(ordered, row => row.name), ['file','album','feedback','model']);
assert.equal(ordered[1].section, 'section.add');

const composer = patched('conversation');
const incoming = [];
const keyboard = {};
const card = {isConnected:true};
const gate = {current:{canAcceptDrop:true, intakeFiles:files => incoming.push(...files)}};
let bound = true, action, unmount, input;
const page = vm.createContext({
  window:{}, document:{createElement(tag) {
    assert.equal(tag, 'input');
    return {click() { input = this; }};
  }},
  gate, cardRef:{current:card}, keyboard, continuable:false,
  sessions:{binding:() => bound}, inputHub:{shell:() => keyboard},
  react:{useEffect:fn => { unmount = fn(); }},
  scope:{effect:fn => fn()}, commands:{register:command => { action = command; }}
});
for (const asset of ['sugar-i18n.js','sugar-album.js'])
  vm.runInContext(readFileSync(join(assets,asset), 'utf8'), page);
const mount = composer.match(/\(0,react\.useEffect\)\(\(\) => \{\s+if \(!keyboard\) return;[^]*?\[keyboard, continuable\]\);/)[0];
const register = composer.slice(composer.indexOf('const albumFor ='), composer.indexOf("'Sugar: Album action')") + "'Sugar: Album action')".length);
vm.runInContext('const sugarAlbums = new WeakMap();' + mount + register, page);
const session = {sessionId:'demo'};
assert.equal(action.name,'album');
assert.equal(action.label(),'相册');
assert.equal(action.available(session),true);
action.ui.run(session);
assert.equal(input.accept,'application/x-sugar-album');
assert.equal(input.multiple,true);
input.files = ['movie.mp4','photo.jpg'];
input.onchange();
assert.deepEqual(incoming, input.files);
action.ui.run(session);
input.files = ['stale.jpg'];
gate.current.canAcceptDrop = false;
assert.equal(action.available(session), false);
input.onchange();
gate.current.canAcceptDrop = true;
bound = false;
input.onchange();
bound = true;
unmount();
page.continuable = true;
vm.runInContext(mount,page);
input.onchange();
assert.equal(incoming.length,2);
action.ui.run(session);
assert.equal(input.accept,'application/x-sugar-photos');
card.isConnected = false;
assert.equal(action.available(session),false);
console.log('Album OK: menu order, original draft, image-only mode and stale results');
