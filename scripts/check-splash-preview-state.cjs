const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

// Called by the real cross-origin preview regression. Keep delayed media and
// queued messages under test control instead of guessing network/frame delays.
module.exports = async function checkPreviewState({assets,send,evaluate,child,paint,wait}) {
  await child(`window.previewConfigurations=[];window.recordPreviewConfiguration=event=>{
    if(event.source===parent&&event.data?.type==='sugar-preview-configure')previewConfigurations.push(event.data);
  };addEventListener('message',recordPreviewConfiguration);`);
  await evaluate("testPreview.state.loadingText='Current preview';testPreview.ui.configure(testPreview.state)");
  await wait(async()=>await child('previewConfigurations.length')>0);
  const old=await child('previewConfigurations.at(-1)');
  const writes=await evaluate('testPreview.writes.length');
  await evaluate("testPreview.state.loadingText='New preview';testPreview.ui.configure(testPreview.state)");
  await wait(async()=>await child('previewConfigurations.at(-1).configurationId')>old.configurationId);
  const latest=await child('previewConfigurations.at(-1)');
  await child(`parent.postMessage({type:'sugar-preview-position',configurationId:${old.configurationId},orientation:${JSON.stringify(old.orientation)},part:'text',x:0,y:0,space:'viewport'},location.ancestorOrigins[0]);`);
  await paint();
  assert.equal(await evaluate('testPreview.writes.length'),writes,'an old drag cannot restore coordinates after a newer configuration');
  await evaluate(`testPreview.iframe().contentWindow.postMessage(${JSON.stringify(old)},new URL(testPreview.iframe().src).origin)`);
  await paint();
  assert.equal(await child("document.querySelector('#preview-page').shadowRoot.querySelector('[part=caption]').textContent"),'New preview','an older configure message cannot redraw the previous state');
  await child(`parent.postMessage({type:'sugar-preview-position',configurationId:${latest.configurationId},orientation:${JSON.stringify(latest.orientation)},part:'text',x:35,y:25,space:'viewport'},location.ancestorOrigins[0]);`);
  await wait(async()=>await evaluate('testPreview.writes.length')===writes+1);
  // An orientation change must not expose the previous frame stretched into its new size.
  const next=latest.orientation==='portrait'?'landscape':'portrait';
  assert.equal(await evaluate(`testPreview.ui.setOrientation('${next}');getComputedStyle(testPreview.iframe()).visibility`),'hidden');
  await wait(async()=>await evaluate("getComputedStyle(testPreview.iframe()).visibility")==='visible');
  assert.deepEqual(await child('[innerWidth,innerHeight]'),next==='portrait'?[390,844]:[844,390]);
  assert.equal(await child('previewConfigurations.at(-1).orientation'),next);
  await child("removeEventListener('message',recordPreviewConfiguration);delete window.recordPreviewConfiguration;delete window.previewConfigurations");

  const scaleRead=()=>evaluate("(()=>{const z=testPreview.pane.querySelector('#sugar-preview-zoom');return {min:z.min,max:z.max,step:z.step,value:z.value,disabled:z.disabled,label:testPreview.pane.querySelector('[data-preview-scale-label]').textContent,hidden:testPreview.pane.querySelector('.preview-crop').hidden};})()");
  const scaleInput=value=>evaluate("(()=>{const z=testPreview.pane.querySelector('#sugar-preview-zoom');z.value="+JSON.stringify(String(value))+";z.dispatchEvent(new Event('input',{bubbles:true}));})()");
  const scaleEvent=type=>evaluate("testPreview.pane.querySelector('#sugar-preview-zoom').dispatchEvent(new Event("+JSON.stringify(type)+",{bubbles:true}))");
  const imageBox=()=>child("(()=>{const r=document.querySelector('#preview-page').shadowRoot.querySelector('[part=image]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,width:r.width,height:r.height};})()");
  // First slider use preserves the displayed center for automatic, old safe-area
  // and old viewport positions, then persists the explicit canvas center.
  for(const position of [null,{x:20,y:75},{x:80,y:20,space:'viewport'}]) {
    await evaluate(`Object.assign(testPreview.state,{portraitLayout:'illustration',portraitPercent:100,portraitImagePosition:${JSON.stringify(position)}});testPreview.ui.configure(testPreview.state);testPreview.ui.setOrientation('portrait')`);
    await wait(async()=>await child('innerWidth')===390&&!(await scaleRead()).disabled);await paint();
    const initial=await imageBox(),count=await evaluate('testPreview.writes.length');
    assert.deepEqual(await scaleRead(),{min:'10',max:'300',step:'1',value:'100',disabled:false,label:'素材大小',hidden:false});
    await scaleInput(130);await scaleInput(150);await paint();
    const draft=await imageBox();
    assert(Math.abs(draft.width/initial.width-1.5)<.01&&Math.abs(draft.x-initial.x)<.1&&Math.abs(draft.y-initial.y)<.1,'slider previews around the actual current center');
    assert.equal(await evaluate('testPreview.writes.length'),count,'continuous size input does not write settings');
    assert.equal(await evaluate('testPreview.state.portraitPercent'),100);
    await scaleEvent('pointercancel');await paint();
    assert(Math.abs((await imageBox()).width-initial.width)<.1,'cancelling restores saved geometry');
    assert.equal((await scaleRead()).value,'100');
    await scaleInput(140);
    await evaluate("testPreview.pane.querySelector('#sugar-preview-zoom').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await paint();
    assert.equal((await scaleRead()).value,'100','Escape restores the slider value');
    await scaleInput(175);await scaleEvent('change');await paint();
    assert.equal(await evaluate('testPreview.writes.length'),count+1,'release saves exactly one size/center change');
    const saved=await evaluate('testPreview.writes.at(-1)');
    assert.equal(saved.portraitPercent,175);assert.equal(saved.portraitImagePosition.space,'canvas');
    assert(Math.abs(saved.portraitImagePosition.x*3.9-initial.x)<.1&&Math.abs(saved.portraitImagePosition.y*8.44-initial.y)<.1,'the saved center matches the original displayed center');
  }
  await evaluate("Object.assign(testPreview.state,{landscapeLayout:'illustration',landscapePercent:55});testPreview.ui.configure(testPreview.state);testPreview.ui.setOrientation('landscape')");
  await wait(async()=>await child('innerWidth')===844&&!(await scaleRead()).disabled);
  assert.equal((await scaleRead()).value,'55');await scaleInput(80);await scaleEvent('change');await paint();
  assert.deepEqual(await evaluate('[testPreview.state.portraitPercent,testPreview.state.landscapePercent]'),[175,80],'sizes save independently per orientation');
  await evaluate("testPreview.ui.setOrientation('portrait')");await wait(async()=>!(await scaleRead()).disabled);
  assert.equal((await scaleRead()).value,'175');
  await evaluate("Object.assign(testPreview.state,{portraitLayout:'background',portraitCrop:{x:50,y:50,zoom:1.5}});testPreview.ui.configure(testPreview.state)");await paint();
  assert.deepEqual(await scaleRead(),{min:'1',max:'4',step:'.01',value:'1.5',disabled:false,label:'背景缩放',hidden:false});
  const beforeModeChange=await evaluate('testPreview.writes.length');await scaleInput(2.4);await paint();
  assert.equal(await evaluate('testPreview.state.portraitCrop.zoom'),1.5,'background input stays a draft');
  await evaluate("testPreview.state.portraitLayout='illustration';testPreview.ui.configure(testPreview.state)");await wait(async()=>!(await scaleRead()).disabled);
  await scaleEvent('change');
  assert.equal(await evaluate('testPreview.writes.length'),beforeModeChange,'a stale draft is discarded when the layout changes');
  assert.equal((await scaleRead()).value,'175');

  await evaluate("Object.assign(testPreview.state,{portraitLayout:'illustration',portraitPercent:100,portraitImagePosition:{x:50,y:45,space:'canvas'}});testPreview.ui.configure(testPreview.state);testPreview.ui.setOrientation('portrait')");
  await wait(async()=>await child('innerWidth')===390&&!(await scaleRead()).disabled&&await evaluate("getComputedStyle(testPreview.iframe()).visibility")==='visible');
  const coordinates=()=>evaluate("(()=>{const f=testPreview.iframe(),r=f.getBoundingClientRect();return {left:r.left,top:r.top,scale:r.width/f.clientWidth};})()");
  async function pinch(start,end,cancel=false) {
    const f=await coordinates(),center=await child("(()=>{const r=document.querySelector('#preview-page').shadowRoot.querySelector('[part=image]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
    const points=span=>[{id:0,x:f.left+center.x*f.scale-span,y:f.top+center.y*f.scale},{id:1,x:f.left+center.x*f.scale+span,y:f.top+center.y*f.scale}];
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(start)});
    await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(end)});
    await send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});await paint();
  }
  await scaleInput(100);await paint();
  const beforePinch=await evaluate('testPreview.writes.length');
  await pinch(15,30);
  await wait(()=>evaluate('testPreview.state.portraitPercent===200'));
  const transformed=await evaluate('testPreview.writes.at(-1)');
  assert.deepEqual(Object.keys(transformed).sort(),['portraitImagePosition','portraitPercent'],'pinching saves scale and position together');
  assert.equal(transformed.portraitImagePosition.space,'canvas');
  assert(Math.abs(transformed.portraitImagePosition.x-50)<.1&&Math.abs(transformed.portraitImagePosition.y-45)<.1,'centered pinching preserves the image center');
  assert.equal(await evaluate('testPreview.writes.length'),beforePinch+1,'a two-finger gesture commits once');
  assert.equal((await scaleRead()).value,'200','the common slider follows a completed pinch');
  await scaleEvent('change');
  assert.equal(await evaluate('testPreview.writes.length'),beforePinch+1,'an old slider draft cannot overwrite a completed pinch');
  await pinch(15,22,true);
  assert.equal(await evaluate('testPreview.writes.length'),beforePinch+1,'cancelling a pinch restores the prior transform without saving');
  const f=await coordinates();
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:f.left+370*f.scale,y:f.top+360*f.scale,button:'left',buttons:1,clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:f.left+10*f.scale,y:f.top+360*f.scale,button:'none',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:f.left+10*f.scale,y:f.top+360*f.scale,button:'left',buttons:0,clickCount:1});await paint();
  assert((await evaluate('testPreview.state.portraitImagePosition.x'))<0,'free placement can move the image center outside the screen');
  assert.equal(await evaluate('testPreview.state.portraitPercent'),200,'panning keeps the zoom');

  const pending=new Map();
  const svg=(width,color)=>'<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="64"><rect width="100%" height="100%" fill="'+color+'"/></svg>';
  const server=createServer((req,res)=>{
    if(req.url.startsWith('/slow')||req.url.startsWith('/video')){pending.set(req.url,res);return;}
    res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'}).end(svg(req.url==='/first'?64:128,req.url==='/first'?'red':'blue'));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const animation=readFileSync(join(assets,'sugar-splash/default.png'));
  try {
    await evaluate(`(async()=>{
      const host=document.body.appendChild(document.createElement('div'));host.style.cssText='position:fixed;inset:0;z-index:2147483647';
      const layout=SugarSplashLayout.create(host);layout.configure({...testPreview.state,portraitLayout:'illustration',portraitFit:'contain',
        portraitPercent:65,portraitImagePosition:{x:50,y:40,space:'canvas'},showProgress:false,loadingText:'',reducedMotion:false},'portrait');
      window.delayedPreview={host,layout,ready:0,errors:0};
      layout.art.addEventListener('mediaready',()=>delayedPreview.ready++);layout.art.addEventListener('mediaerror',()=>delayedPreview.errors++);
      const first=new Image();first.src=${JSON.stringify('data:image/png;base64,'+animation.toString('base64'))};await first.decode();
      const canvas=document.createElement('canvas');canvas.width=first.naturalWidth;canvas.height=first.naturalHeight;
      canvas.getContext('2d').drawImage(first,0,0);
      delayedPreview.poster=canvas.toDataURL('image/png');
      layout.setActive(false);layout.setMedia(${JSON.stringify(origin+'/slow-animation')},'image',delayedPreview.poster);
    })()`);
    await wait(()=>evaluate('delayedPreview.layout.isReady()'));
    const poster=await evaluate("(()=>{const l=delayedPreview.layout,r=l.art.getBoundingClientRect();return {naturalWidth:l.image.naturalWidth,clip:{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.right)-Math.floor(r.x),height:Math.ceil(r.bottom)-Math.floor(r.y),scale:1}};})()");
    const before=(await send('Page.captureScreenshot',{clip:poster.clip})).data;
    await evaluate('delayedPreview.posterNode=delayedPreview.layout.image;delayedPreview.layout.setActive(true)');await wait(()=>pending.has('/slow-animation'));await paint();
    assert.deepEqual(await evaluate("[getComputedStyle(delayedPreview.layout.image).visibility,delayedPreview.layout.image.naturalWidth]"),['visible',poster.naturalWidth],'starting the same animation keeps its decoded poster and dimensions visible');
    assert.equal((await send('Page.captureScreenshot',{clip:poster.clip})).data===before,true,'the actual poster pixels stay painted while the animation request is delayed');
    pending.get('/slow-animation').writeHead(200,{'Content-Type':'image/png'}).end(animation);
    await wait(()=>evaluate('delayedPreview.layout.image.complete&&delayedPreview.ready>=2'));
    assert.equal(await evaluate('delayedPreview.layout.image.naturalWidth'),poster.naturalWidth,'the decoded animation takes over at the same size');
    assert.equal(await evaluate('delayedPreview.layout.image!==delayedPreview.posterNode&&delayedPreview.layout.image.isConnected'),true,'the public image follows the decoded replacement');
    const afterSwap=await evaluate('[delayedPreview.ready,delayedPreview.errors]');
    await evaluate("delayedPreview.posterNode.dispatchEvent(new Event('load'));delayedPreview.posterNode.dispatchEvent(new Event('error'))");
    assert.deepEqual(await evaluate('[delayedPreview.ready,delayedPreview.errors]'),afterSwap,'detached image events cannot change the current state');
    // Hold a real successful decode just before the replacement is committed.
    // Both pause (same generation) and source changes must invalidate that commit.
    for(const action of ['pause','replace']) {
      const url=origin+'/slow-decode-'+action;
      await evaluate(`delayedPreview.layout.setActive(false);delayedPreview.layout.setMedia(${JSON.stringify(url)},'image',delayedPreview.poster)`);
      await wait(()=>evaluate('delayedPreview.layout.isReady()'));
      await evaluate(`(()=>{const q=delayedPreview;q.decode=HTMLImageElement.prototype.decode;
        HTMLImageElement.prototype.decode=function(...args){const decoded=q.decode.apply(this,args);
          return this.src===${JSON.stringify(url)}?decoded.then(()=>new Promise(resolve=>{q.finishDecode=resolve;})):decoded;};
        q.layout.setActive(true);
      })()`);
      await wait(()=>pending.has('/slow-decode-'+action));
      pending.get('/slow-decode-'+action).writeHead(200,{'Content-Type':'image/png'}).end(animation);
      await wait(()=>evaluate("typeof delayedPreview.finishDecode==='function'"));
      if(action==='pause')await evaluate('delayedPreview.layout.setActive(false)');
      else {
        await evaluate(`delayedPreview.layout.setMedia(${JSON.stringify(origin+'/third')})`);
        await wait(()=>evaluate('delayedPreview.layout.image.naturalWidth===128&&delayedPreview.layout.isReady()'));
      }
      const kept=await evaluate('[delayedPreview.ready,delayedPreview.errors,delayedPreview.layout.image.src,delayedPreview.layout.image.naturalWidth]');
      await evaluate('HTMLImageElement.prototype.decode=delayedPreview.decode;delete delayedPreview.decode;delayedPreview.finishDecode();delete delayedPreview.finishDecode');
      await paint();
      assert.deepEqual(await evaluate('[delayedPreview.ready,delayedPreview.errors,delayedPreview.layout.image.src,delayedPreview.layout.image.naturalWidth]'),kept,'a late decoded replacement cannot undo '+action);
    }
    await evaluate(`delayedPreview.layout.setMedia(${JSON.stringify(origin+'/slow-second')});delayedPreview.ready=0;delayedPreview.errors=0;`);
    await wait(()=>pending.has('/slow-second'));
    assert.equal(await evaluate("getComputedStyle(delayedPreview.layout.image).visibility"),'hidden','loading a new source never paints old pixels');
    await evaluate("delayedPreview.layout.image.dispatchEvent(new Event('load'));delayedPreview.layout.image.dispatchEvent(new Event('error'))");
    assert.deepEqual(await evaluate('[delayedPreview.ready,delayedPreview.errors]'),[0,0],'queued previous-source events do not complete a pending image');
    await evaluate(`delayedPreview.layout.setMedia(${JSON.stringify(origin+'/third')})`);
    await wait(()=>evaluate('delayedPreview.layout.image.naturalWidth===128&&delayedPreview.layout.isReady()'));
    pending.get('/slow-second').writeHead(200,{'Content-Type':'image/svg+xml'}).end(svg(256,'green'));
    await paint();
    assert.deepEqual(await evaluate("[delayedPreview.layout.image.naturalWidth,getComputedStyle(delayedPreview.layout.image).visibility]"),[128,'visible'],'late media keeps the latest source and geometry');
    const playback=await evaluate(`(async()=>{
      const q=delayedPreview,l=q.layout,v=l.video,attempts=[];let pauses=0,blocked=0;
      const pause=v.pause.bind(v);v.pause=()=>{pauses++;pause();};v.play=()=>new Promise((resolve,reject)=>attempts.push({resolve,reject}));
      l.art.addEventListener('playblocked',()=>blocked++);
      l.setMedia(${JSON.stringify(origin+'/video-first')},'video',${JSON.stringify(origin+'/third')});l.setActive(true);
      l.setMedia(${JSON.stringify(origin+'/video-second')},'video',${JSON.stringify(origin+'/third')});l.setActive(true);
      const before=pauses;attempts[0].reject(new DOMException('Superseded','AbortError'));await Promise.resolve();
      const stale={pauses:pauses-before,blocked};attempts[1].reject(new DOMException('Blocked','NotAllowedError'));await Promise.resolve();
      return {stale,current:{pauses:pauses-before,blocked}};
    })()`);
    assert.deepEqual(playback,{stale:{pauses:0,blocked:0},current:{pauses:1,blocked:1}},'a superseded play promise cannot pause the new media; a current failure still reports');
  } finally {
    await evaluate('if(delayedPreview.decode)HTMLImageElement.prototype.decode=delayedPreview.decode;delayedPreview.layout.dispose();delayedPreview.host.remove();delete window.delayedPreview');
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  }
};
