// Playback policy regression using the real launch document script and a recording media surface.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname,'../app/src/main/assets/sugar-splash/index.html'),'utf8');
const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const listeners = new Map();
const page = {style:{},getAnimations:()=>[]};
let active,disposed=false,dismissals=0,finish;
const surface = {
  art:{addEventListener(){}},image:{naturalWidth:2},configure(){},setMedia(){},setImage(){},setStage(){},
  setActive(value){ active=value; },dispose(){ disposed=true;active=false; }
};
const context = vm.createContext({
  document:{hidden:false,getElementById:()=>page},SugarSplashLayout:{create:()=>surface},
  SugarLaunch:{painted(){},dismissed(){dismissals++;}},
  SugarPageMotion:{play(options){finish=options.onFinish;return true;}},
  addEventListener:(name,callback)=>listeners.set(name,callback),Boolean
});
context.window=context;
vm.runInContext(source,context);
const run=code=>vm.runInContext(code,context);
const visible=value=>{context.document.hidden=!value;listeners.get('visibilitychange')();};
run("configure({mediaKind:'video',mediaRevision:'selected-video'})");
assert.equal(active,false,'preloading must not start a hidden video');
visible(true);
assert.equal(active,false,'browser visibility alone cannot authorize playback before native handoff');
run('setSplashActive(true)');
assert.equal(active,true,'native handoff authorizes playback');
visible(false);
assert.equal(active,false,'document visibility loss pauses media');
visible(true);
assert.equal(active,true,'a still-active visible cover resumes');
run('setSplashActive(false)');
visible(true);
assert.equal(active,false,'background host state survives a visibility event');
run('setSplashActive(true);exitSplash()');
assert.equal(active,false,'exit pauses audio before the animation completes');
visible(false);visible(true);run('setSplashActive(true)');
assert.equal(active,false,'exit cannot be undone by host or document resume');
finish();run('exitSplash()');
assert.equal(dismissals,1,'exit completion is delivered once');
run("configure({mediaKind:'video',mediaRevision:'next-video'})");
assert.equal(active,false,'new configuration needs another explicit native handoff');
run('setSplashActive(true)');
listeners.get('pagehide')();visible(true);run('setSplashActive(true)');
assert.equal(disposed,true);
assert.equal(active,false,'a disposed launch document cannot restart audio');
console.log('Splash media lifecycle checks passed');
