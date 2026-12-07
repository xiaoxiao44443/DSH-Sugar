const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const assert = require('node:assert/strict');

// Capture only the waiting bar. A painted but motionless native indeterminate control can
// expose the correct accessibility state and still look frozen throughout a long startup.
async function checkProgress({send,evaluate,assetsFor,prefs}) {
  await evaluate(assetsFor('sugar-splash-layout.js').toString());
  const clip = await evaluate(`(() => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.append(host);
    const layout = SugarSplashLayout.create(host), options = ${JSON.stringify(prefs)};
    const bar = host.shadowRoot.querySelector('[part=progress]'), fill = bar.firstElementChild;
    layout.configure(options);
    layout.setStage('正在启动 DSH WebUI');
    window.testProgress = {layout,bar,fill,options,
      value: () => [bar.getAttribute('aria-valuenow'),fill.getBoundingClientRect().width / bar.getBoundingClientRect().width],
      dispose: () => {layout.dispose();host.remove();delete window.testProgress;}
    };
    const r = bar.getBoundingClientRect();
    return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)+1,scale:1};
  })()`);
  const frames = new Set();
  for (let i=0;i<5;i++) {
    await new Promise(resolve=>setTimeout(resolve,115));
    frames.add((await send('Page.captureScreenshot',{clip})).data);
  }
  assert(frames.size > 1,'the waiting indicator must move between stage updates');
  for (const n of [0,37,100]) {
    const [value,fraction] = await evaluate(`testProgress.layout.setStage('准备',${n});testProgress.value()`);
    assert.equal(value,String(n));
    assert(Math.abs(fraction-n/100) < .002, 'actual progress fills the matching track fraction');
  }
  assert(await evaluate(`testProgress.layout.setStage('正在连接 DSH');
    testProgress.value()[0]===null && testProgress.fill.getAnimations().length===1`));
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal(await evaluate('testProgress.fill.getAnimations().length'),0,'system reduced motion');
  await send('Emulation.setEmulatedMedia',{features:[]});
  assert.equal(await evaluate(`testProgress.layout.configure({...testProgress.options,reducedMotion:true});
    testProgress.fill.getAnimations().length`),0,'app reduced motion');
  assert.equal(await evaluate(`testProgress.layout.configure({...testProgress.options,showProgress:false});
    testProgress.bar.getBoundingClientRect().height`),0,'progress can be hidden');
  await evaluate('testProgress.dispose()');
}


// Illustration scaling always preserves the source, including old stored fit settings.
async function checkIllustrationSizing({evaluate,prefs,wait}) {
  await evaluate(`(()=>{
    const host=document.createElement('div');host.style.cssText='position:fixed;inset:0;width:390px;height:844px';document.body.append(host);
    host.style.setProperty('--safe','25px 0px 21px 0px');
    const layout=SugarSplashLayout.create(host),options={...${JSON.stringify(prefs)},portraitLayout:'illustration',portraitFit:'cover',portraitPercent:42,portraitImagePosition:{x:50,y:50,space:'canvas'}};
    layout.configure(options,'portrait');layout.setMedia('data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="purple"/></svg>'));
    window.testSizing={host,layout,options,read(){const a=layout.art.getBoundingClientRect(),i=layout.image.getBoundingClientRect();return {width:a.width,height:a.height,cx:a.x+a.width/2,cy:a.y+a.height/2,left:a.x,right:a.right,ix:i.x-a.x,iy:i.y-a.y,iw:i.width,ih:i.height};}};
  })()`);
  await wait(()=>evaluate('testSizing.layout.isReady()'));
  const read=()=>evaluate('testSizing.read()');
  try {
    const small=await read();
    assert(Math.abs(small.width-163.8)<.1&&Math.abs(small.height-small.width)<.1,'42% scales the complete square source, ignoring the obsolete fit flag');
    assert(small.left>0&&small.right<390&&small.ix===0&&small.iy===0&&Math.abs(small.iw-small.width)<.1&&Math.abs(small.ih-small.height)<.1,'when media fits, every edge is inside the viewport and no inner clip discards pixels');
    await evaluate('testSizing.layout.configure({...testSizing.options,portraitPercent:300},"portrait")');
    const large=await read();
    assert(Math.abs(large.width-1170)<.1&&Math.abs(large.width-large.height)<.1&&Math.abs(large.cx-195)<.1,'300% keeps source aspect and centers overflow at the actual screen edges');
    await evaluate('testSizing.layout.move("image",0,50)');
    assert(Math.abs((await read()).cx)<.1,'the image center can reach the screen edge while the other half is clipped');
    await evaluate('testSizing.layout.move("image",100,50)');
    assert(Math.abs((await read()).cx-390)<.1,'the image moves freely beyond the right screen edge');
    await evaluate('testSizing.layout.moveImage({x:150,y:50},300)');
    assert(Math.abs((await read()).left)<.1,'even enlarged artwork can expose its original left edge');
    await evaluate('testSizing.layout.configure(testSizing.options,"portrait")');
    assert(Math.abs((await read()).cx-195)<.1,'shrinking uses the original center anchor');
  } finally {await evaluate('testSizing.layout.dispose();testSizing.host.remove();delete window.testSizing');}
}

// Exercise a real APNG and a decoded static poster, including app and system motion preferences.
async function checkAnimatedPoster({send,evaluate,assetsFor,prefs,wait}) {
  const animation='data:image/png;base64,'+assetsFor('sugar-splash/default.png').toString('base64');
  await evaluate(`(async()=>{
    const host=document.createElement('div');host.style.cssText='position:fixed;inset:0';document.body.append(host);
    const layout=SugarSplashLayout.create(host),options={...${JSON.stringify(prefs)},showProgress:false,loadingText:'',reducedMotion:false,animation:'none'};
    const original=${JSON.stringify(animation)},first=new Image();first.src=original;await first.decode();
    const canvas=document.createElement('canvas');canvas.width=first.naturalWidth;canvas.height=first.naturalHeight;
    canvas.getContext('2d').drawImage(first,0,0);const poster=canvas.toDataURL('image/png');
    layout.configure(options);layout.setMedia(original,'image',poster);
    window.testAnimatedPoster={host,layout,options,original,poster,read(){const r=layout.art.getBoundingClientRect();return {width:r.width,height:r.height,src:layout.image.getAttribute('src'),loaded:layout.image.complete&&layout.image.naturalWidth>0&&layout.image.currentSrc===layout.image.src};}};
  })()`);
  const read=()=>evaluate('testAnimatedPoster.read()');
  await wait(async()=>(await read()).loaded);
  const initial=await read();
  async function stable(command,poster){
    await evaluate(command);
    await wait(async()=>{const s=await read();return s.loaded&&s.src===await evaluate(poster?'testAnimatedPoster.poster':'testAnimatedPoster.original');});
    const state=await read();
    assert(Math.abs(state.width-initial.width)<1&&Math.abs(state.height-initial.height)<1,'poster and animation keep the same layout dimensions');
  }
  await stable('testAnimatedPoster.layout.setActive(false)',true);
  const clip=await evaluate('(()=>{const r=testAnimatedPoster.layout.art.getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.right)-Math.floor(r.x),height:Math.ceil(r.bottom)-Math.floor(r.y),scale:1};})()');
  const paused=[];
  for(let n=0;n<3;n++){await new Promise(r=>setTimeout(r,90));paused.push((await send('Page.captureScreenshot',{clip})).data);}
  assert.equal(new Set(paused).size,1,'inactive animated media is an actually motionless poster');
  await stable('testAnimatedPoster.layout.setActive(true)',false);
  const playing=new Set();
  for(let n=0;n<6;n++){await new Promise(r=>setTimeout(r,220));playing.add((await send('Page.captureScreenshot',{clip})).data);}
  assert(playing.size>1,'active APNG paints its actual animation frames');
  await stable('testAnimatedPoster.layout.configure({...testAnimatedPoster.options,reducedMotion:true})',true);
  await stable('testAnimatedPoster.layout.configure(testAnimatedPoster.options)',false);
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await stable('',true);
  await send('Emulation.setEmulatedMedia',{features:[]});
  await stable('',false);
  await evaluate('testAnimatedPoster.layout.dispose()');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal((await read()).src,null,'disposed media is not resurrected by a motion preference change');
  await send('Emulation.setEmulatedMedia',{features:[]});
  await evaluate('testAnimatedPoster.host.remove();delete window.testAnimatedPoster');
}

// Exercise real pointer streams and a real decoded WebM, not a mocked layout/media API.
async function checkCropAndMedia({send,evaluate,child,touch,paint,wait,serveVideo}) {
  const imageGeometry = () => child("(()=>{const r=document.querySelector('#preview-page').shadowRoot,a=r.querySelector('[part=image]').getBoundingClientRect(),i=r.querySelector('img').getBoundingClientRect();return {x:i.x-a.x,y:i.y-a.y,width:i.width,height:i.height,areaWidth:a.width,areaHeight:a.height};})()");
  const mediaState = () => child("(()=>{const r=document.querySelector('#preview-page').shadowRoot,v=r.querySelector('video'),i=r.querySelector('img');return {paused:v.paused,muted:v.muted,volume:v.volume,ready:v.readyState,videoHidden:v.hidden,imageHidden:i.hidden,src:v.getAttribute('src'),poster:i.getAttribute('src'),scenePaused:r.querySelector('.scene').hasAttribute('data-paused')};})()");
  async function point() {
    const frame=await evaluate("(()=>{const f=testPreview.iframe(),r=f.getBoundingClientRect();return {left:r.left,top:r.top,scale:r.width/f.clientWidth};})()");
    const dims=await child('[innerWidth,innerHeight]');
    return {x:frame.left+dims[0]*.5*frame.scale,y:frame.top+dims[1]*.3*frame.scale,scale:frame.scale};
  }
  async function pan(dx,dy,cancel=false,mouse=false) {
    const p=await point();
    if(mouse) {
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+dx*p.scale,y:p.y+dy*p.scale,button:'none',buttons:1});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+dx*p.scale,y:p.y+dy*p.scale,button:'left',buttons:0,clickCount:1});
    } else {
      await touch('touchStart',p.x,p.y);
      await touch('touchMove',p.x+dx*p.scale,p.y+dy*p.scale);
      await touch(cancel?'touchCancel':'touchEnd');
    }
    await paint();
  }
  async function pinch(start,end) {
    const p=await point();
    const points=distance=>[{id:0,x:p.x-distance,y:p.y},{id:1,x:p.x+distance,y:p.y}];
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(start)});
    await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(end)});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await paint();
  }
  await evaluate("Object.assign(testPreview.state,{portraitLayout:'background',landscapeLayout:'background',portraitCrop:{x:50,y:50,zoom:2},landscapeCrop:{x:25,y:75,zoom:1.5}});testPreview.ui.configure(testPreview.state);testPreview.ui.setOrientation('portrait')");
  await wait(async()=>await child('innerWidth')===390);
  await paint();
  assert.equal(await evaluate("testPreview.pane.querySelector('.preview-crop').hidden"),false);
  const before=await imageGeometry();
  await pan(80,55);
  const panned=await evaluate('testPreview.state.portraitCrop');
  assert(panned.x<50&&panned.y<50,'dragging a background moves the media with the pointer');
  const after=await imageGeometry();
  assert(Math.abs(after.x-before.x-80)<1&&Math.abs(after.y-before.y-55)<1,'scaled preview panning uses unscaled media pixels');
  const writeCount=await evaluate('testPreview.writes.length');
  await pan(-80,-55,true);
  assert.equal(await evaluate('testPreview.writes.length'),writeCount,'cancelled background gestures never save');
  const cancelled=await imageGeometry();
  assert(Math.abs(cancelled.x-after.x)<.1&&Math.abs(cancelled.y-after.y)<.1,'cancel restores crop geometry');
  await pan(-30,-20,false,true);
  assert((await evaluate('testPreview.state.portraitCrop.x'))>panned.x,'mouse dragging also pans background crops');
  await pinch(14,48);
  assert.equal(await evaluate('testPreview.state.portraitCrop.zoom'),4,'pinch zoom is capped at four');
  await pinch(48,10);
  assert.equal(await evaluate('testPreview.state.portraitCrop.zoom'),1,'pinch zoom cannot expose background below cover size');
  const priorSlider=await evaluate('testPreview.writes.length');
  await evaluate("(()=>{const z=testPreview.pane.querySelector('#sugar-preview-zoom');z.value='2.25';z.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await paint();
  assert.equal(await evaluate('testPreview.writes.length'),priorSlider,'slider input previews before release');
  await evaluate("testPreview.pane.querySelector('#sugar-preview-zoom').dispatchEvent(new Event('change',{bubbles:true}))");
  assert.equal(await evaluate('testPreview.state.portraitCrop.zoom'),2.25);
  const portraitCrop=await evaluate('testPreview.state.portraitCrop');
  await evaluate("testPreview.ui.setOrientation('landscape')");
  await wait(async()=>await child('innerWidth')===844);
  await paint();
  assert.equal(await evaluate("testPreview.pane.querySelector('#sugar-preview-zoom').value"),'1.5');
  await evaluate("testPreview.pane.querySelector('.preview-crop-reset').click()");
  assert.deepEqual(await evaluate('testPreview.state.landscapeCrop'),{x:50,y:50,zoom:1});
  assert.deepEqual(await evaluate('testPreview.state.portraitCrop'),portraitCrop,'reset only changes the selected orientation');
  const coverage=await imageGeometry();
  assert(coverage.x<=.01&&coverage.y<=.01&&coverage.x+coverage.width>=coverage.areaWidth-.01&&coverage.y+coverage.height>=coverage.areaHeight-.01,'background still covers the full landscape viewport');

  // Fixed VP8 frames avoid headless CanvasCapture producing a header-only WebM
  // when the parent document is covered by the preview iframe.
  // Synthetic fixture: ffmpeg -f lavfi -i testsrc2=size=64x48:rate=12 -t 2 -an -c:v libvpx -b:v 32k splash-preview.webm
  serveVideo(readFileSync(join(__dirname,'fixtures/splash-preview.webm')));
  // child() reads an isolated CDP world; install the gate in the actual page realm.
  const inPage=source=>child(`(()=>{const script=document.createElement('script');script.textContent=${JSON.stringify(source)};document.head.append(script);script.remove();})()`);
  await inPage(`window.originalVideoPlay=HTMLMediaElement.prototype.play;window.pendingVideoPlays=[];
    HTMLMediaElement.prototype.play=function(){const video=this;return new Promise((resolve,reject)=>
      pendingVideoPlays.push(()=>originalVideoPlay.call(video).then(resolve,reject)));};`);
  await evaluate("Object.assign(testPreview.state,{mediaKind:'video',mediaRevision:'fixture-video-v1',videoMuted:true,videoVolume:27});testPreview.ui.configure(testPreview.state)");
  await wait(async()=>{const s=await mediaState();return s.src&&s.videoHidden&&!s.imageHidden&&s.ready<2;});
  await wait(async()=>(await mediaState()).ready>=2);
  assert.deepEqual(await child(`(()=>{const r=document.querySelector('#preview-page').shadowRoot,v=r.querySelector('video'),i=r.querySelector('img');
    return {videoHidden:v.hidden,imageHidden:i.hidden,poster:v.getAttribute('poster'),image:i.getAttribute('src')};})()`),
    {videoHidden:true,imageHidden:false,poster:(await mediaState()).poster,image:(await mediaState()).poster},
    'decoded but not yet playing video keeps the imported still and never exposes a default play poster');
  await inPage('HTMLMediaElement.prototype.play=originalVideoPlay;pendingVideoPlays.splice(0).forEach(start=>start())');
  await wait(async()=>{const s=await mediaState();return s.ready>=2&&!s.videoHidden&&!s.paused;});
  let playback=await mediaState();
  assert.equal(playback.imageHidden,true,'decoded video replaces the poster');
  assert.equal(playback.muted,true);
  assert.equal(playback.volume,.27);
  assert.match(playback.src,/^\.\/image\?v=\d+$/,'opaque media revisions use the numeric preview transport token');
  assert.match(playback.poster,/^\.\/poster\?v=\d+$/);
  assert.equal(await evaluate("testPreview.iframe().getAttribute('allow')"),'autoplay');
  const firstSource=playback.src;
  await evaluate("Object.assign(testPreview.state,{mediaRevision:'fixture-video-v2',videoMuted:false,videoVolume:63});testPreview.ui.configure(testPreview.state)");
  await wait(async()=>{const s=await mediaState();return s.src!==firstSource&&s.ready>=2;});
  playback=await mediaState();
  assert.equal(playback.muted,false);
  assert.equal(playback.volume,.63);
  await evaluate("dispatchEvent(new Event('sugar-host-paused'))");
  await wait(async()=>{const s=await mediaState();return s.paused&&s.scenePaused;});
  await evaluate("Object.assign(testPreview.state,{videoMuted:true});testPreview.ui.configure(testPreview.state);dispatchEvent(new Event('sugar-host-resumed'))");
  await wait(async()=>{const s=await mediaState();return !s.paused&&!s.scenePaused;});
  await evaluate("testPreview.pane.setAttribute('data-deck-layer','');testPreview.pane.hidden=true");
  await wait(async()=>{const s=await mediaState();return s.paused&&s.scenePaused;});
  assert.equal(await evaluate('Boolean(testPreview.iframe())'),true,'deck transition can retain a paused iframe');
  await evaluate("testPreview.pane.hidden=false;testPreview.pane.removeAttribute('data-deck-layer')");
  await wait(async()=>!(await mediaState()).paused);
}

// Center coordinates stay stable through zoom and allow moving small art beyond the screen.
async function checkIllustrationPlacement({send,evaluate,child,touch,paint,wait}) {
  await evaluate("Object.assign(testPreview.state,{portraitPercent:100,portraitFit:'contain',portraitLayout:'illustration',portraitImagePosition:null});testPreview.ui.configure(testPreview.state);testPreview.ui.setOrientation('portrait')");
  await wait(async()=>await child('innerWidth')===390);await paint();
  // A portrait image fitting the height leaves less than one CSS pixel of horizontal travel.
  await child(`(()=>{const r=document.querySelector('#preview-page').shadowRoot,safe=getComputedStyle(r.querySelector('.scene')).getPropertyValue('--safe').trim().split(' ').map(parseFloat),h=innerHeight-safe[0]-safe[2]-r.querySelector('[part=text]').offsetHeight-14+.5;r.querySelector('img').src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="390" height="'+h+'"><rect width="390" height="'+h+'" fill="purple"/></svg>');})()`);
  await wait(async()=>await child("document.querySelector('#preview-page').shadowRoot.querySelector('img').naturalWidth")===390);await paint();
  const box=()=>child("(()=>{const a=document.querySelector('#preview-page').shadowRoot.querySelector('[part=image]').getBoundingClientRect();return {left:a.left,top:a.top,width:a.width,height:a.height,cx:a.left+a.width/2,cy:a.top+a.height/2};})()");
  const frame=()=>evaluate("(()=>{const f=testPreview.iframe(),r=f.getBoundingClientRect();return {x:r.left,y:r.top,scale:r.width/f.clientWidth};})()");
  async function move(dx,dy){
    const a=await box(),f=await frame(),x=f.x+a.cx*f.scale,y=f.y+a.cy*f.scale;
    if(Math.abs(dy)>900){
      dy=(dy<0?5:839)-a.cy;
      await touch('touchStart',x,y);await touch('touchMove',x,y+dy*f.scale);await touch('touchEnd');await paint();return;
    }
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+dx*f.scale,y:y+dy*f.scale,button:'none',buttons:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+dx*f.scale,y:y+dy*f.scale,button:'left',buttons:0,clickCount:1});
    await paint();
  }
  const original=await box();
  await move(.25,80);
  const saved=await evaluate('testPreview.state.portraitImagePosition');
  assert(Math.abs(saved.x*390/100-original.cx)<1,'vertical dragging at full width preserves the horizontal center despite subpixel jitter');
  await evaluate("testPreview.state.portraitPercent=65;testPreview.ui.configure(testPreview.state)");await paint();
  assert(Math.abs((await box()).cx-195)<1,'shrinking after a full-width vertical drag remains centered');
  assert.equal(saved.space,'canvas','new placement stores the source center independently of size');
  const landscape=await evaluate('testPreview.state.landscapeImagePosition');
  await move(0,-1000);
  assert((await box()).top<0,'manual artwork can move beyond the top screen edge and be cropped');
  await move(0,1000);
  const bottom=await box();
  assert(bottom.top+bottom.height>844,'manual artwork can move beyond the bottom screen edge and be cropped');
  assert.deepEqual(await evaluate('testPreview.state.landscapeImagePosition'),landscape,'portrait placement does not modify landscape');
  // Stored positions without a space field retain their original safe-area meaning.
  await evaluate("Object.assign(testPreview.state,{portraitImagePosition:{x:50,y:0}});testPreview.ui.configure(testPreview.state)");await paint();
  assert(Math.abs((await box()).top-25)<1,'legacy position 0 stays below the stored safe top');
  await evaluate("testPreview.state.portraitImagePosition={x:50,y:0,space:'viewport'};testPreview.ui.configure(testPreview.state)");await paint();
  assert((await box()).top<1,'the same new position reaches the physical screen top');
  // A legacy safe-area position converts to its actual center, even with an asymmetric cutout.
  await evaluate("Object.assign(testPreview.state,{landscapePercent:100,landscapeFit:'cover',landscapeLayout:'illustration',landscapeImagePosition:null});testPreview.ui.configure(testPreview.state);testPreview.ui.setOrientation('landscape')");
  await wait(async()=>await child('innerWidth')===844);await paint();
  const a=await box(),f=await frame(),x=f.x+a.cx*f.scale,y=f.y+a.cy*f.scale;
  await touch('touchStart',x,y);await touch('touchMove',x+.25*f.scale,y+20*f.scale);await touch('touchEnd');await paint();
  assert(Math.abs((await evaluate('testPreview.state.landscapeImagePosition')).x*844/100-a.cx)<1,'asymmetric safe insets preserve the actual horizontal center');
  await evaluate("testPreview.state.landscapePercent=65;testPreview.ui.configure(testPreview.state)");await paint();
  assert(Math.abs((await box()).cx-a.cx)<1,'landscape keeps the chosen center after shrinking');

}

// Run with node scripts/check-edge-nav.cjs --splash-preview. CDP reads each frame independently;
// the application page receives only normalized drag coordinates from the cross-origin child.
module.exports = async function checkPreview({assets,send,evaluate,touch,paint}) {
  const assetsFor = name => readFileSync(join(assets,name));
  const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body>';
  const host = createServer((_req,res) => res.end(html));
  let videoBytes;
  const preview = createServer((req,res) => {
    if(req.url.split('?')[0]==='/media/image'&&videoBytes){setTimeout(()=>res.writeHead(200,{'Content-Type':'video/webm'}).end(videoBytes),180);return;}
    const routes = {'/doc/index.html':['text/html','sugar-splash/preview.html'],
      '/media/layout.js':['application/javascript','sugar-splash-layout.js'],'/media/image':['image/png','sugar-splash/default.png'],'/media/poster':['image/png','sugar-splash/default.png']};
    const asset = routes[req.url.split('?')[0]];
    if (!asset) {res.writeHead(404).end(); return;}
    const content=assetsFor(asset[1]);
    res.writeHead(200,{'Content-Type':asset[0]});
    res.end(asset[0]==='text/html' ? content.toString().replace('<head>','<head><base href="/media/">') : content);
  });
  const open = server => new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const close = server => new Promise(ok=>{server.close(ok);server.closeAllConnections();});
  const url = server => 'http://127.0.0.1:'+server.address().port;
  const prefs = {portraitPercent:65,landscapePercent:55,portraitFit:'contain',landscapeFit:'contain',
    showProgress:true,loadingText:'加载动画',backgroundColor:'#274957',durationMs:0,randomExit:false,imageName:null};
  async function wait(fn) {
    for(let i=0;i<100;i++){if(await fn())return; await new Promise(done=>setTimeout(done,35));}
    throw Error('Timed out waiting for splash preview');
  }
  await Promise.all([open(host),open(preview)]);
  try {
    const origin = url(host), frameUrl = url(preview)+'/doc/index.html';
    await send('Page.navigate',{url:origin});
    await wait(()=>evaluate('location.origin==='+JSON.stringify(origin)+' && document.readyState==="complete"'));
    await checkProgress({send,evaluate,assetsFor,prefs});
    await checkIllustrationSizing({evaluate,prefs,wait});
    await checkAnimatedPoster({send,evaluate,assetsFor,prefs,wait});
    await evaluate(assetsFor('sugar-i18n.js').toString());
    await evaluate(assetsFor('sugar-splash-preview.js').toString());
    await evaluate(`document.documentElement.style.setProperty('--sugar-safe-top','25px');
      const h=document.body.appendChild(document.createElement('div')),root=h.attachShadow({mode:'open'});
      root.innerHTML='<style>'+ ${JSON.stringify(assetsFor('sugar-settings.css').toString())}+'</style><section></section>';
      const pane=root.querySelector('section');pane.innerHTML=SugarSplashPreview.controls;window.__sugarHostPaused=true;
      const state=${JSON.stringify(prefs)}, writes=[];
      const ui=SugarSplashPreview.mount(pane,${JSON.stringify(frameUrl)},patch=>{writes.push(patch);Object.assign(state,patch);ui.configure(state);});
      ui.configure(state);
      window.testPreview={pane,state,writes,ui,iframe:()=>pane.querySelector('iframe')};`);
    let contextId;
    async function child(expression) {
      const reply=await send('Runtime.evaluate',{contextId,expression,returnByValue:true});
      if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description||'Child evaluation failed');
      return reply.result.value;
    }
    await wait(async()=>{
      const {frameTree}=await send('Page.getFrameTree');
      const frame=frameTree.childFrames?.find(x=>x.frame.url===frameUrl)?.frame;
      if(!frame)return false;
      contextId=(await send('Page.createIsolatedWorld',{frameId:frame.id,worldName:'sugar-layout-regression'})).executionContextId;
      return child("document.querySelector('#preview-page')?.shadowRoot?.querySelector('img')?.naturalWidth > 0");
    });
    const read = part => child(`(()=>{
      const root=document.querySelector('#preview-page').shadowRoot;
      const a=root.querySelector('[part=area]').getBoundingClientRect(), r=root.querySelector('[part=${part}]').getBoundingClientRect();
      return {cx:r.x+r.width/2,cy:r.y+r.height/2,spanX:a.width-r.width,spanY:a.height-r.height,
        x:(r.x-a.x)/(a.width-r.width)*100,y:(r.y-a.y)/(a.height-r.height)*100};
    })()`);
    async function drag(part, dx, dy, cancel) {
      const body=await read(part);
      const frame=await evaluate(`(()=>{const f=testPreview.iframe(),r=f.getBoundingClientRect();
        return {left:r.left,top:r.top,scale:r.width/f.clientWidth};})()`);
      const x=frame.left+body.cx*frame.scale,y=frame.top+body.cy*frame.scale;
      await touch('touchStart',x,y);
      await touch('touchMove',x+body.spanX*dx*frame.scale,y+body.spanY*dy*frame.scale);
      await touch(cancel?'touchCancel':'touchEnd');
      await paint();
      return body;
    }
    assert.equal(await child("document.querySelector('#preview-page').shadowRoot.querySelector('.scene').hasAttribute('data-paused')"),true,'a preview mounted while the host is paused stays inactive');
    await evaluate("window.__sugarHostPaused=false;dispatchEvent(new Event('sugar-host-resumed'))");
    await wait(async()=>!(await child("document.querySelector('#preview-page').shadowRoot.querySelector('.scene').hasAttribute('data-paused')")));
    assert.deepEqual(await child('[innerWidth,innerHeight]'),[390,844]);
    assert.equal(await evaluate('testPreview.iframe().contentDocument === null'),true);
    for (const [language,expected] of [['ja','DSH WebUI を起動中'],['en','Starting DSH WebUI'],['zh','正在启动 DSH WebUI']]) {
      await evaluate(`SugarI18n.setLanguage('${language}');testPreview.ui.configure(testPreview.state)`);
      await wait(async()=>(await child("document.querySelector('#preview-page').lang"))===language);
      const [stage, caption, label] = await child(`(() => {
        const root=document.querySelector('#preview-page').shadowRoot;
        return [root.querySelector('[part=stage]').textContent, root.querySelector('[part=caption]').textContent,
          root.querySelector('[part=image]').getAttribute('aria-label')];})()`);
      assert.equal(stage,expected,'the cross-origin preview changes its loading status');
      assert.equal(caption,prefs.loadingText,'user-authored text remains verbatim');
      assert.match(label,language==='ja' ? /矢印キー/ : language==='en' ? /arrow keys/ : /方向键/);
    }
    const img=await drag('image',-.22,-.16,false);
    const stored=await evaluate('testPreview.state.portraitImagePosition');
    assert(stored?.space==='canvas'&&Math.abs(stored.x-(img.cx-img.spanX*.22)/390*100)<1&&Math.abs(stored.y-(img.cy-img.spanY*.16)/844*100)<1,'scaled pointer movement persists the image center in full viewport coordinates');
    const copy=await read('text');
    await drag('text',.15,-.09,true);
    assert.equal(await evaluate('testPreview.writes.length'),1,'cancel does not write');
    assert(Math.abs((await read('text')).y-copy.y)<.1,'cancel restores the previous position');
    await evaluate("testPreview.pane.querySelector('[data-preview-orientation=landscape]').click()");
    await wait(async()=>(await child('innerWidth'))===844); await paint();
    const wide=await drag('text',.2,-.15,false);
    const text=await evaluate('testPreview.state.landscapeTextPosition');
    assert(text && Math.abs(text.x-(wide.x+20))<2 && Math.abs(text.y-(wide.y-15))<2);
    await evaluate("testPreview.pane.querySelector('.preview-reset').click()");
    assert.deepEqual(await evaluate('testPreview.writes.at(-1)'),{landscapeImagePosition:null,landscapeTextPosition:null});
    assert.deepEqual(await evaluate('testPreview.state.portraitImagePosition'),stored);
    await checkIllustrationPlacement({send,evaluate,child,touch,paint,wait});
    await checkCropAndMedia({send,evaluate,child,touch,paint,wait,serveVideo:bytes=>{videoBytes=bytes;}});
    await require('./check-splash-preview-state.cjs')({assets,send,evaluate,child,paint,wait});

    await evaluate('testPreview.pane.hidden=true'); await paint();
    assert.equal(await evaluate('testPreview.iframe()'),null,'leaving unloads the animated frame');
    await evaluate('testPreview.ui.dispose()');
  } finally { await Promise.all([close(host),close(preview)]); }
};
