/* Offline articulated sprite composition: painted imagegen layers only.
   Usage: node generate-joy-character-motion.cjs keys|all ART_DIR [FRAMES] [DURATION_MS]
   Optional ART_DIR/motion-config.json overrides the geometry below. */
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{once}=require('node:events');
const root=path.resolve(process.argv[3]||__dirname),mode=process.argv[2]||'keys';
if(!['keys','all'].includes(mode))throw Error('Mode must be keys or all');
const defaults={
  frameCount:96,durationMs:3000,sourceSize:1254,renderSize:768,inset:14,
  layers:{
    backplate:{x:0,y:0,scale:1},fixed:{x:0,y:0,scale:1},
    hair:{x:0,y:0,scale:1,pivot:[610,650]},
    bust:{x:0,y:0,scale:1,pivot:[600,875]},
    shark:{x:0,y:0,scale:1},
    // Constant 0.9 registration about the gripping hand at (940,760), never animated scaling.
    forearm:{x:94,y:76,scale:.9,pivot:[595,875]}
  },
  bodyPivot:[650,1225],
  motion:{bodyDegrees:.9,chestDegrees:.4,chestRise:6,chestSway:.5,armDegrees:1.6,armFollow:.24,
    sharkX:2.5,sharkY:3,hairDegrees:.3,hairRise:.75},
  glyphs:[
    {start:0,life:2300,x:573,y:292,dx:26,dy:-77,s0:.68,s1:1.10,opacity:.88,
      path:'M 5 8 Q 13 6 23 8 L 7 23 Q 16 21 27 22'},
    {start:650,life:2350,x:604,y:259,dx:41,dy:-90,s0:.85,s1:1.3,opacity:.84,
      path:'M 5 5 Q 16 3 29 5 L 7 29 Q 19 27 32 28'}
  ]
};
const configPath=path.join(root,'motion-config.json');
const override=fs.existsSync(configPath)?JSON.parse(fs.readFileSync(configPath,'utf8')):{};
const config={...defaults,...override,layers:{...defaults.layers,...override.layers},motion:{...defaults.motion,...override.motion}};
if(process.argv[4])config.frameCount=Number(process.argv[4]);
if(process.argv[5])config.durationMs=Number(process.argv[5]);
if(!Number.isInteger(config.frameCount)||config.frameCount<4||config.frameCount>240)throw Error('Invalid frameCount');
if(!Number.isInteger(config.durationMs)||config.durationMs<config.frameCount||config.durationMs>60000)throw Error('Invalid durationMs');
for(const name of ['frames','body-frames'])fs.mkdirSync(path.join(root,name),{recursive:true});
const names=['backplate','fixed','hair','bust','shark','forearm'];
const data={};
for(const name of names)data[name]='data:image/png;base64,'+fs.readFileSync(path.join(root,'layers',name+'.png')).toString('base64');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'sugar-body-render-'));
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--disable-extensions','--user-data-dir='+profile],
  {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
const closed=once(browser,'exit');let id=0,buffer='',browserExited=false;const pending=new Map();
browser.on('exit',(code,signal)=>{
  browserExited=true;
  for(const item of pending.values())item.reject(Error('Headless Chrome exited before replying: '+code+' / '+signal));
  pending.clear();
});
browser.stdio[4].setEncoding('utf8');
browser.stdio[4].on('data',chunk=>{
  buffer+=chunk;let end;
  while((end=buffer.indexOf('\0'))>=0){
    const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
    const item=pending.get(message.id);
    if(item){pending.delete(message.id);message.error?item.reject(message.error):item.resolve(message.result);}
  }
});
const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
  const requestId=++id;pending.set(requestId,{resolve,reject});
  browser.stdio[3].write(JSON.stringify({id:requestId,method,params,sessionId})+'\0');
});
async function setup(data,config){
  const images={};
  for(const[name,url]of Object.entries(data)){
    const image=new Image();image.src=url;await image.decode();
    if(image.width!==config.sourceSize||image.height!==config.sourceSize)
      throw Error(name+' must match the registered '+config.sourceSize+' square source canvas');
    images[name]=image;
  }
  const canvas=document.createElement('canvas');canvas.width=canvas.height=config.renderSize;
  const c=canvas.getContext('2d',{willReadFrequently:true}),m=config.motion;
  const smooth=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);};
  const glyphs=config.glyphs.map(g=>({...g,shape:new Path2D(g.path)}));
  function layer(name){
    const registration=config.layers[name];
    c.drawImage(images[name],registration.x,registration.y,
      config.sourceSize*registration.scale,config.sourceSize*registration.scale);
  }
  function joint(pivot,degrees,dx,dy,draw){
    c.save();c.translate(pivot[0]+dx,pivot[1]+dy);c.rotate(degrees*Math.PI/180);
    c.translate(-pivot[0],-pivot[1]);draw();c.restore();
  }
  window.render=(index,zz=false)=>{
    const phase=index/config.frameCount*Math.PI*2,b=(1-Math.cos(phase))/2;
    const pose={breathe:b,bodyDeg:m.bodyDegrees*b,chestDeg:m.chestDegrees*b,chestY:-m.chestRise*b,
      chestX:m.chestSway*Math.sin(phase),armDeg:-m.armDegrees*b+m.armFollow*Math.sin(phase),
      sharkX:-m.sharkX*b,sharkY:-m.sharkY*b,
      hairDeg:m.hairDegrees*(Math.sin(phase-.4)+Math.sin(.4)),hairY:-m.hairRise*b};
    c.clearRect(0,0,canvas.width,canvas.height);c.save();
    c.scale(config.renderSize/config.sourceSize,config.renderSize/config.sourceSize);
    c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
    c.translate(config.inset,config.inset);
    c.scale((config.sourceSize-2*config.inset)/config.sourceSize,(config.sourceSize-2*config.inset)/config.sourceSize);
    // Title/ornaments stay outside the character's shared foot-contact transform.
    layer('backplate');
    joint(config.bodyPivot,pose.bodyDeg,0,0,()=>{
      joint(config.layers.hair.pivot,pose.hairDeg,0,pose.hairY,()=>layer('hair'));
      // The historically named fixed layer is now the following skirt/legs.
      layer('fixed');
      joint(config.layers.bust.pivot,pose.chestDeg,pose.chestX,pose.chestY,()=>{
        layer('bust');
        c.save();c.translate(pose.sharkX,pose.sharkY);layer('shark');c.restore();
        joint(config.layers.forearm.pivot,pose.armDeg,0,0,()=>layer('forearm'));
      });
    });
    c.restore();
    if(zz){
      const phaseMs=(index*config.durationMs/config.frameCount+150)%config.durationMs;
      for(const g of glyphs){
        const age=(phaseMs-g.start+config.durationMs)%config.durationMs;
        if(age>=g.life)continue;
        const p=age/g.life,a=g.opacity*smooth(0,.2,p)*(1-smooth(.62,1,p)),s=g.s0+(g.s1-g.s0)*p;
        c.save();c.globalAlpha=a;c.translate(g.x+g.dx*p,g.y+g.dy*p);
        c.rotate(-7*Math.PI/180);c.scale(s,s);c.lineCap='round';c.lineJoin='round';
        c.strokeStyle='#FCF9FF';c.lineWidth=9;c.stroke(g.shape);
        c.strokeStyle='#B286DE';c.lineWidth=5.3;c.stroke(g.shape);c.restore();
      }
    }
    return{png:canvas.toDataURL('image/png'),pose};
  };
}
(async()=>{try{
  const{targetId}=await call('Target.createTarget',{url:'about:blank'});
  const{sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
  const evaluate=async expression=>{
    const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);
    if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await evaluate('('+setup.toString()+')('+JSON.stringify(data)+','+JSON.stringify(config)+')');
  const indices=mode==='all'?Array.from({length:config.frameCount},(_,i)=>i):
    [...new Set([0,Math.round(config.frameCount/4),Math.round(config.frameCount/2),Math.round(config.frameCount*3/4),config.frameCount-1])];
  const timeline=[];
  for(const i of indices)for(const zz of [false,true]){
    const result=await evaluate('render('+i+','+zz+')');
    fs.writeFileSync(path.join(root,zz?'frames':'body-frames','frame-'+String(i).padStart(3,'0')+'.png'),
      Buffer.from(result.png.split(',')[1],'base64'));
    if(zz)timeline.push({frame:i,
      durationMs:Math.round((i+1)*config.durationMs/config.frameCount)-Math.round(i*config.durationMs/config.frameCount),
      pose:result.pose});
  }
  const metadata={width:config.renderSize,height:config.renderSize,fps:config.frameCount*1000/config.durationMs,
    frames:config.frameCount,durationMs:config.durationMs,mode,config,timeline};
  fs.writeFileSync(path.join(root,'timeline.json'),JSON.stringify(metadata,null,2));
  console.log(JSON.stringify({mode,frames:indices.length,totalFrames:config.frameCount,durationMs:config.durationMs}));
}finally{
  if(!browserExited)await call('Browser.close').catch(()=>browser.kill());await closed;
  const resolvedProfile=path.resolve(profile),resolvedTemp=path.resolve(os.tmpdir());
  if(path.dirname(resolvedProfile)!==resolvedTemp||!path.basename(resolvedProfile).startsWith('sugar-body-render-'))
    throw Error('Refusing to remove unexpected Chrome profile path');
  fs.rmSync(resolvedProfile,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}})().catch(error=>{console.error(error);process.exitCode=1;});
