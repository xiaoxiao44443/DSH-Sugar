/* Design source only; never loaded by the app.
 * node generate-joy-loop.cjs INPUT_PNG OUTPUT_DIRECTORY
 * The illustration is never warped, repainted, retouched, or moved. Canvas only
 * scales the approved static source once for packaging, then draws vector z/Z.
 * The accompanying encode-and-verify.py only encodes and validates these PNGs.
 */
const {spawn}=require('node:child_process');
const {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,existsSync}=require('node:fs');
const {resolve,join,dirname,basename}=require('node:path');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const input=process.argv[2],destination=process.argv[3];
if(!input||!destination)throw Error('Usage: node generate-joy-loop.cjs INPUT_PNG OUTPUT_DIRECTORY');
const out=resolve(destination);mkdirSync(join(out,'frames'),{recursive:true});
const chrome=[process.env.CHROME_BIN,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
if(!chrome)throw Error('Set CHROME_BIN to a Chromium executable.');
const profile=mkdtempSync(join(tmpdir(),'sugar-zz-render-'));
const browser=spawn(chrome,['--headless','--remote-debugging-pipe','--no-first-run',
  '--disable-background-networking','--disable-extensions','--user-data-dir='+profile],
  {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
const closed=once(browser,'exit');let id=0,buffer='';const waiting=new Map();
browser.stdio[4].setEncoding('utf8');browser.stdio[4].on('data',chunk=>{
  buffer+=chunk;let end;while((end=buffer.indexOf('\0'))>=0){const v=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
    const p=waiting.get(v.id);if(p){waiting.delete(v.id);v.error?p.reject(v.error):p.resolve(v.result);}}
});
browser.on('exit',()=>{for(const p of waiting.values())p.reject(Error('Chromium exited'));waiting.clear();});
const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const n=++id;waiting.set(n,{resolve,reject});
  browser.stdio[3].write(JSON.stringify({id:n,method,params,sessionId})+'\0');});
const configuration={width:768,height:768,frames:72,fps:24,durationMs:3000,phaseOffsetMs:150,
  fill:'#B286DE',outline:'#FCF9FF',allowedAnimationBounds:[540,125,692,300],
  glyphs:[
    {name:'z',startMs:0,lifeMs:2300,x:553,y:267,dx:26,dy:-77,scaleStart:.68,scaleEnd:1.10,opacity:.88,
      path:'M 5 8 Q 13 6 23 8 L 7 23 Q 16 21 27 22'},
    {name:'Z',startMs:650,lifeMs:2350,x:590,y:238,dx:41,dy:-90,scaleStart:.85,scaleEnd:1.30,opacity:.84,
      path:'M 5 5 Q 16 3 29 5 L 7 29 Q 19 27 32 28'}
  ]};
async function setup(dataUrl,config){
  const image=new Image();image.src=dataUrl;await image.decode();
  const base=document.createElement('canvas');base.width=config.width;base.height=config.height;
  const baseContext=base.getContext('2d',{willReadFrequently:true});
  baseContext.imageSmoothingEnabled=true;baseContext.imageSmoothingQuality='high';
  baseContext.drawImage(image,0,0,base.width,base.height);
  const canvas=document.createElement('canvas');canvas.width=base.width;canvas.height=base.height;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  const paths=config.glyphs.map(g=>new Path2D(g.path));
  const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
  window.staticImage=()=>base.toDataURL('image/png');
  window.renderFrame=index=>{
    const timeMs=index*config.durationMs/config.frames;
    const phase=(timeMs+config.phaseOffsetMs)%config.durationMs;
    context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(base,0,0);
    const poses=[];
    config.glyphs.forEach((g,n)=>{
      const age=(phase-g.startMs+config.durationMs)%config.durationMs;
      if(age>=g.lifeMs){poses.push({name:g.name,visible:false});return;}
      const p=age/g.lifeMs,opacity=g.opacity*smooth(0,.20,p)*(1-smooth(.62,1,p));
      const x=g.x+g.dx*p,y=g.y+g.dy*p,scale=g.scaleStart+(g.scaleEnd-g.scaleStart)*p;
      context.save();context.globalAlpha=opacity;context.translate(x,y);context.rotate(-7*Math.PI/180);context.scale(scale,scale);
      context.lineCap='round';context.lineJoin='round';context.strokeStyle=config.outline;context.lineWidth=9;context.stroke(paths[n]);
      context.strokeStyle=config.fill;context.lineWidth=5.3;context.stroke(paths[n]);context.restore();
      poses.push({name:g.name,visible:opacity>0,x,y,scale,opacity});
    });
    return {png:canvas.toDataURL('image/png'),timeMs,poses};
  };
  return {sourceWidth:image.naturalWidth,sourceHeight:image.naturalHeight};
}
(async()=>{try{
  const {targetId}=await call('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  const dataUrl='data:image/png;base64,'+readFileSync(input).toString('base64');
  const source=await evaluate('('+setup.toString()+')('+JSON.stringify(dataUrl)+','+JSON.stringify(configuration)+')');
  const save=(name,url)=>writeFileSync(join(out,name),Buffer.from(url.slice(url.indexOf(',')+1),'base64'));
  save('static-render.png',await evaluate('staticImage()'));
  const samples=[];
  for(let i=0;i<configuration.frames;i++){
    const result=await evaluate('renderFrame('+i+')');save('frames/frame-'+String(i).padStart(3,'0')+'.png',result.png);
    samples.push({frame:i,timeMs:result.timeMs,durationMs:Math.round((i+1)*3000/72)-Math.round(i*3000/72),poses:result.poses});
  }
  writeFileSync(join(out,'timeline.json'),JSON.stringify({...configuration,source,input:resolve(input),
    note:'Fixed approved illustration. Only independent vector z/Z are rendered per frame; no CSS, optical flow, image morph, or retouching.',samples},null,2));
  console.log(JSON.stringify({renderedFrames:samples.length,width:configuration.width,height:configuration.height,
    durationMs:samples.reduce((n,f)=>n+f.durationMs,0),source},null,2));
}finally{
  await call('Browser.close').catch(()=>browser.kill());await closed;
  const cleanupPath=resolve(profile),temporaryRoot=resolve(tmpdir());
  if(dirname(cleanupPath).toLowerCase()!==temporaryRoot.toLowerCase()||!basename(cleanupPath).startsWith('sugar-zz-render-')){
    throw Error('Refusing to remove an unexpected render profile path: '+cleanupPath);
  }
  rmSync(cleanupPath,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}})().catch(error=>{console.error(error);process.exitCode=1;});
