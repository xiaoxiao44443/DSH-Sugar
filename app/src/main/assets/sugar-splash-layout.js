// The launch cover and editor share media geometry, contrast and playback behavior.
(() => {
  'use strict';
  const clamp = (n, low=0, high=100) => Math.min(high,Math.max(low,Number.isFinite(n)?n:low));
  // Size the complete source before the viewport clips it. An illustration's
  // size control must never shrink an already-cropped rectangular thumbnail.
  const fitBox = (width,height,mw,mh) => {
    if (!(mw>0 && mh>0)) return {x:0,y:0,width,height};
    const scale=Math.min(width/mw,height/mh);
    return {x:0,y:0,width:mw*scale,height:mh*scale};
  };
  const cropBox = (width,height,mw,mh,crop={}) => {
    if (!(mw>0 && mh>0)) return {x:0,y:0,width,height};
    const scale=Math.max(width/mw,height/mh)*clamp(crop.zoom??1,1,4);
    const w=mw*scale,h=mh*scale;
    return {x:(width-w)*clamp(crop.x??50)/100,y:(height-h)*clamp(crop.y??50)/100,width:w,height:h};
  };
  function foreground(rgb) {
    const c=rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
    return .2126*c[0]+.7152*c[1]+.0722*c[2]>.179?'#000000':'#FFFFFF';
  }
  const colors = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const labels={
    zh:{progress:'加载进度',stage:'正在启动 DSH WebUI',image:'启动素材，可用方向键调整位置',text:'加载文字和进度，可用方向键调整位置'},
    en:{progress:'Loading progress',stage:'Starting DSH WebUI',image:'Startup media. Use the arrow keys to move it.',text:'Loading text and progress. Use the arrow keys to move them.'},
    ja:{progress:'読み込み状況',stage:'DSH WebUI を起動中',image:'起動メディア。矢印キーで移動できます。',text:'読み込みテキストと進捗バー。矢印キーで移動できます。'}
  };
  const markup=`<style>
    :host{display:block} *{box-sizing:border-box}
    .scene{position:relative;width:100%;height:100%;background:var(--paper);color:var(--ink);font:500 16px/1.45 system-ui,sans-serif;text-align:center;overflow:hidden}
    main{position:relative;width:100%;height:100%;overflow:hidden}
    .art,.copy{position:absolute;user-select:none}.art{overflow:hidden;isolation:isolate}
    img,video{position:absolute;display:block;max-width:none;-webkit-user-drag:none;pointer-events:none;transform-origin:50% 60%}
    .copy{width:max-content;max-width:92%;max-height:100%;overflow:hidden;display:flex;flex-direction:column;align-items:center}
    .caption,.stage{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}
    .caption:empty,.stage:empty,[hidden]{display:none!important}
    .status{display:flex;flex-direction:column;align-items:center;max-width:100%}
    .stage{font-weight:400;font-size:13px;opacity:.82}
    .caption:not(:empty)+.status .stage:not(:empty){margin-top:5px}
    [part=progress]{position:relative;width:100px;max-width:100%;height:4px;margin:12px 0 3px;overflow:hidden;border-radius:2px}
    [part=progress]::before{content:'';position:absolute;inset:0;background:currentColor;opacity:.2}
    .fill{display:block;width:100%;height:100%;border-radius:inherit;background:currentColor;transform-origin:left center;transform:scaleX(var(--fraction,1))}
    [part=progress]:not([aria-valuenow]) .fill{animation:sugar-wait 900ms ease-in-out infinite alternate}
    @keyframes sugar-wait{from{transform:translateX(0) scaleX(.34)}to{transform:translateX(66%) scaleX(.34)}}
    .scene[data-background]{padding:0}.scene[data-background] .copy{text-shadow:var(--copy-shadow)}
    [data-paused] .fill{animation-play-state:paused!important}
    [data-reduced] [part=progress]:not([aria-valuenow]) .fill{animation:none;transform:translateX(33%) scaleX(.34)}
    @media(prefers-reduced-motion:reduce){[part=progress]:not([aria-valuenow]) .fill{animation:none;transform:translateX(33%) scaleX(.34)}}
  </style><div class="scene"><main part="area"><div class="art" part="image"><img alt="" draggable="false"><video playsinline loop preload="auto" hidden></video></div><div class="copy" part="text"><div class="caption" part="caption"></div><div class="status" part="status"><div class="stage" part="stage" aria-live="polite"></div><div part="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span class="fill"></span></div></div></div></main></div>`;
  function create(host){
    const root=host.attachShadow({mode:'open'});root.innerHTML=markup;
    const find=s=>root.querySelector(s),scene=find('.scene'),area=find('main'),art=find('.art'),video=find('video'),text=find('.copy');
    const caption=find('.caption'),status=find('.status'),stage=find('.stage'),progress=find('[part=progress]');
    let image=find('img'),pendingImage,settings,forcedSide,kind='image',mediaUrl='',posterUrl='',active=true,disposed=false,geometry,inkKey='',ready=false,posterCanvas,mediaGeneration=0,playAttempt=0;
    const motionQuery=matchMedia('(prefers-reduced-motion: reduce)');
    function cancelImage(){
      if(!pendingImage)return;
      const node=pendingImage.node;pendingImage=null;node.onload=null;node.onerror=null;node.removeAttribute('src');
    }
    function syncImage(){
      if(disposed||!mediaUrl)return;
      const still=kind==='video'||!active||settings?.reducedMotion||motionQuery.matches;
      const url=still&&posterUrl?posterUrl:mediaUrl;
      if(image.getAttribute('src')===url){cancelImage();return;}
      if(pendingImage?.url===url)return;
      cancelImage();
      if(!image.hasAttribute('src')||!image.complete||!image.naturalWidth){image.src=url;return;}
      // Changing a displayed img.src can clear its decoded pixels and dimensions.
      // Keep that node painted until its same-media replacement is decoded.
      const node=new Image(),request={node,url,generation:mediaGeneration};pendingImage=request;
      const current=()=>!disposed&&pendingImage===request&&request.generation===mediaGeneration;
      const failed=()=>{if(!current())return;cancelImage();if(kind==='image')art.dispatchEvent(new Event('mediaerror'));};
      node.alt='';node.draggable=false;
      node.onerror=failed;
      node.onload=()=>node.decode().then(()=>{
        if(!current())return;
        node.onload=null;node.onerror=null;pendingImage=null;
        node.style.cssText=image.style.cssText;node.hidden=image.hidden;
        const previous=image;image=node;bindImage(node);previous.replaceWith(node);previous.removeAttribute('src');imageLoaded(node);
      },failed);
      node.src=url;
    }
    motionQuery.addEventListener('change',syncImage);
    const side=()=>forcedSide||(host.clientWidth>host.clientHeight?'landscape':'portrait');
    const key=part=>side()+(part==='image'?'ImagePosition':'TextPosition');
    const background=()=>settings?.[side()+'Layout']==='background';
    function safe(){const s=getComputedStyle(scene).getPropertyValue('--safe').trim().split(/\s+/).map(v=>parseFloat(v)||0);return [s[0]||0,s[1]??s[0]??0,s[2]??s[0]??0,s[3]??s[1]??s[0]??0];}
    // Sizing and automatic/legacy placement retain the system-safe content box.
    // Explicit new positions use the entire viewport, so artwork can reach its edges.
    function bounds(){return {x:0,y:0,width:area.clientWidth,height:area.clientHeight};}
    function safeBounds(){const [top,right,bottom,left]=safe();return {x:left,y:top,width:Math.max(0,area.clientWidth-left-right),height:Math.max(0,area.clientHeight-top-bottom)};}
    function placementBounds(part,pos){return pos?.space==='viewport'||(background()&&part==='image')?bounds():safeBounds();}
    function place(node,part,pos,x,y,w,h){
      if(pos?.space==='canvas'){
        const b=bounds();node.style.left=(b.width*clamp(pos.x,-200,300)/100-w/2)+'px';node.style.top=(b.height*clamp(pos.y,-200,300)/100-h/2)+'px';return;
      }
      const b=placementBounds(part,pos);node.style.left=(b.x+(pos?(b.width-w)*clamp(pos.x)/100:x))+'px';node.style.top=(b.y+(pos?(b.height-h)*clamp(pos.y)/100:y))+'px';
    }
    function contrast(){
      if(!settings)return;
      let ink=settings.textColorMode==='custom'?settings.textColor:null;
      const base=colors(settings.backgroundColor||'#FFFFFF');
      if(!ink){
        let rgb=base;
        if(background()&&posterCanvas&&geometry){
          try{
            // Sample the stable poster, never each video/animation frame: no flashing text.
            const a=art.getBoundingClientRect(),t=text.getBoundingClientRect(),g=geometry;
            const cache=[mediaUrl,t.x,t.y,t.width,t.height,g.x,g.y,g.width,g.height,base.join()].join(':');
            if(inkKey===cache)return;
            inkKey=cache;
            const c=document.createElement('canvas');c.width=12;c.height=6;const ctx=c.getContext('2d',{willReadFrequently:true});
            ctx.fillStyle=settings.backgroundColor;ctx.fillRect(0,0,12,6);
            ctx.drawImage(posterCanvas,(t.x-a.x-g.x)/g.width*posterCanvas.width,(t.y-a.y-g.y)/g.height*posterCanvas.height,
              Math.max(1,t.width/g.width*posterCanvas.width),Math.max(1,t.height/g.height*posterCanvas.height),0,0,12,6);
            const d=ctx.getImageData(0,0,12,6).data;rgb=[0,0,0];for(let i=0;i<d.length;i+=4)for(let k=0;k<3;k++)rgb[k]+=d[i+k]/72;
          }catch(_){/* A corrupt poster must never hide the startup status. */}
        }
        ink=foreground(rgb);
      }else inkKey='';
      scene.style.setProperty('--ink',ink);
      scene.style.setProperty('--copy-shadow',ink.toUpperCase()==='#000000'?'0 1px 3px #ffffff88':'0 1px 3px #00000066');
    }
    function layout(){
      if(!settings||!area.clientWidth||!area.clientHeight)return;
      const full=background(),orientation=side();scene.toggleAttribute('data-background',full);
      const ab=full?bounds():safeBounds(),width=ab.width,height=ab.height,tb=safeBounds();
      text.style.maxWidth=(tb.width*.92)+'px';text.style.maxHeight=tb.height+'px';
      const tw=text.offsetWidth,th=text.offsetHeight,gap=th?(caption.textContent?14:5):0,ratio=clamp(settings[orientation+'Percent']??65,10,300)/100;
      let w=width,h=full?height:Math.max(0,height-th-gap);
      const mw=kind==='video'?(video.videoWidth||image.naturalWidth):image.naturalWidth,mh=kind==='video'?(video.videoHeight||image.naturalHeight):image.naturalHeight;
      if(!full){const sized=fitBox(w,h,mw,mh);w=sized.width*ratio;h=sized.height*ratio;}
      art.style.width=w+'px';art.style.height=h+'px';
      geometry=full?cropBox(w,h,mw,mh,settings[orientation+'Crop']):{x:0,y:0,width:w,height:h};
      for(const el of [image,video])Object.assign(el.style,{left:geometry.x+'px',top:geometry.y+'px',width:geometry.width+'px',height:geometry.height+'px',objectFit:'fill'});
      const top=(height-h-gap-th)/2;
      place(art,'image',full?null:settings[key('image')],full?0:(width-w)/2,full?0:top,w,h);
      place(text,'text',settings[key('text')],(tb.width-tw)/2,full?Math.max(0,tb.height-th-28):Math.max(0,Math.min(tb.height-th,top+h+gap)),tw,th);
      contrast();
    }
    function configure(next,orientation){
      settings={...next};forcedSide=orientation;
      const language=Object.hasOwn(labels,next.language)?next.language:'zh',copy=labels[language];host.lang=language;
      progress.setAttribute('aria-label',copy.progress);
      art.setAttribute('aria-label',copy.image);text.setAttribute('aria-label',copy.text);
      if(orientation)stage.textContent=copy.stage;
      scene.style.setProperty('--paper',next.backgroundColor||'#FFFFFF');scene.toggleAttribute('data-reduced',Boolean(next.reducedMotion));
      scene.toggleAttribute('data-background',background());caption.textContent=next.loadingText||'';status.hidden=!next.showProgress;
      video.muted=next.videoMuted!==false;video.volume=clamp(next.videoVolume??50)/100;inkKey='';syncImage();layout();
    }
    function reportReady(){if(disposed)return;ready=true;layout();art.dispatchEvent(new Event('mediaready'));}
    function imageLoaded(node){
      // A queued event from the previous request cannot reveal a still-loading source.
      if(disposed||node!==image||!node.complete||!node.naturalWidth)return;
      const scale=Math.min(1,1024/Math.max(image.naturalWidth,image.naturalHeight));
      posterCanvas=document.createElement('canvas');posterCanvas.width=Math.max(1,Math.round(image.naturalWidth*scale));posterCanvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      posterCanvas.getContext('2d').drawImage(image,0,0,posterCanvas.width,posterCanvas.height);inkKey='';image.style.visibility='';reportReady();
    }
    function bindImage(node){
      node.addEventListener('load',()=>imageLoaded(node));
      node.addEventListener('error',()=>{if(!disposed&&node===image&&kind==='image'&&node.complete&&!node.naturalWidth)art.dispatchEvent(new Event('mediaerror'));});
    }
    bindImage(image);
    video.addEventListener('loadeddata',()=>{if(disposed||kind!=='video'||video.readyState<2)return;layout();if(active)play();});
    video.addEventListener('error',()=>{if(disposed||kind!=='video'||!video.error)return;playAttempt++;video.hidden=true;image.hidden=false;art.dispatchEvent(new Event('mediaerror'));});
    function play(){if(active&&kind==='video'&&!disposed){
      const generation=mediaGeneration,attempt=++playAttempt;
      const current=()=>!disposed&&generation===mediaGeneration&&attempt===playAttempt&&active;
      // Decoded data alone does not mean playback has started. Keep our still
      // visible until play() succeeds, so Android cannot paint its default play poster.
      video.play().then(()=>{
        if(!current()||video.paused||video.readyState<2)return;
        video.hidden=false;image.hidden=true;if(!ready)reportReady();
      },()=>{
        if(!current())return;
        video.pause();video.hidden=true;image.hidden=false;art.dispatchEvent(new Event('playblocked'));
      });
    }}
    function setMedia(url,type='image',poster){
      if(mediaUrl===url&&kind===type&&posterUrl===(poster||''))return;
      mediaGeneration++;playAttempt++;cancelImage();
      video.pause();video.removeAttribute('src');video.load();image.removeAttribute('src');image.style.visibility='hidden';
      mediaUrl=url;posterUrl=poster||'';kind=type;ready=false;inkKey='';posterCanvas=null;art.hidden=false;image.hidden=false;video.hidden=true;
      syncImage();
      // The video element also needs an explicit poster during native compositing.
      if(type==='video'&&posterUrl)video.poster=posterUrl;else video.removeAttribute('poster');
      if(type==='video'){video.src=url;video.load();}
    }
    function setActive(value){active=value;scene.toggleAttribute('data-paused',!value);syncImage();if(value)play();else{playAttempt++;video.pause();}}
    function setStage(message,percent=null){stage.textContent=message;if(Number.isFinite(percent)){const value=clamp(percent);progress.setAttribute('aria-valuenow',String(value));progress.style.setProperty('--fraction',String(value/100));}else{progress.removeAttribute('aria-valuenow');progress.style.removeProperty('--fraction');}layout();}
    function position(part){
      if(part==='image'&&!background()){
        const el=art.getBoundingClientRect(),a=area.getBoundingClientRect();
        return {x:clamp((el.left-a.left+el.width/2)/a.width*100,-200,300),y:clamp((el.top-a.top+el.height/2)/a.height*100,-200,300),space:'canvas'};
      }
      const saved=settings?.[key(part)];if(saved?.space==='viewport')return {...saved};
      const el=part==='image'?art:text,a=area.getBoundingClientRect(),b=el.getBoundingClientRect(),r=bounds(),legacy=safeBounds();
      // A subpixel travel span cannot express a meaningful placement. Preserve an
      // existing anchor, or the automatic center, rather than amplifying rounding.
      return {x:Math.abs(legacy.width-b.width)>=1&&Math.abs(r.width-b.width)>=1?clamp((b.left-a.left)/(r.width-b.width)*100):(saved?.x??50),
        y:Math.abs(legacy.height-b.height)>=1&&Math.abs(r.height-b.height)>=1?clamp((b.top-a.top)/(r.height-b.height)*100):(saved?.y??50),space:'viewport'};
    }
    function move(part,x,y){if(!settings||!Number.isFinite(x)||!Number.isFinite(y))return;settings[key(part)]=part==='image'&&!background()?{x:clamp(x,-200,300),y:clamp(y,-200,300),space:'canvas'}:{x:clamp(x),y:clamp(y),space:'viewport'};layout();}
    function imageScale(){return clamp(settings?.[side()+'Percent']??65,10,300);}
    function moveImage(pos,percent){if(!settings||![pos?.x,pos?.y,percent].every(Number.isFinite))return;settings[side()+'Percent']=clamp(percent,10,300);move('image',pos.x,pos.y);}
    function crop(){return {x:50,y:50,zoom:1,...settings?.[side()+'Crop']};}
    function moveCrop(value){if(!settings)return;settings[side()+'Crop']={x:clamp(value.x),y:clamp(value.y),zoom:clamp(value.zoom,1,4)};layout();}
    const observer=new ResizeObserver(layout);observer.observe(host);observer.observe(area);observer.observe(text);
    function dispose(){disposed=true;mediaGeneration++;cancelImage();observer.disconnect();motionQuery.removeEventListener('change',syncImage);setActive(false);video.removeAttribute('src');video.load();image.removeAttribute('src');}
    return {area,art,text,get image(){return image;},video,configure,setImage:url=>setMedia(url),setMedia,setStage,position,move,crop,moveCrop,bounds,background,
      cropGeometry:()=>geometry,imageScale,moveImage,setActive,dispose,isReady:()=>ready};
  }
  window.SugarSplashGeometry={cropBox,fitBox};window.SugarSplashLayout={create};
})();
