(() => {
  'use strict';
  window.SugarI18n?.add({
    '背景缩放':['Background zoom','背景の拡大率'],
    '素材大小':['Media size','メディアのサイズ'],
    '恢复大小':['Reset size','サイズをリセット'],
    '恢复裁切':['Reset crop','切り抜きをリセット'],
    '拖动素材自由摆放，双指缩放，超出屏幕的部分会裁切。加载文字可单独移动。':['Drag the media to position it and pinch to resize. Parts outside the screen are cropped. Move loading text separately.','素材を自由に配置し、2本指で拡大・縮小できます。画面外の部分は切り取られます。読み込みテキストは個別に移動できます。'],
    '拖动背景调整裁切，双指或滑块缩放。加载文字可单独移动。':['Drag the background to crop it; pinch or use the slider to zoom. Move loading text separately.','背景をドラッグして切り抜き、2本指またはスライダーで拡大できます。読み込みテキストは個別に移動できます。']
  });
  const controls = `<div class="preview-layout">
    <style>
      .preview-crop {display:grid;grid-template-columns:1fr auto;gap:8px 14px;align-items:center}
      .preview-crop[hidden] {display:none}
      .preview-crop label {display:flex;justify-content:space-between;gap:12px;font-size:13px}
      .preview-crop output {font-variant-numeric:tabular-nums;color:var(--dim)}
      .preview-crop input {grid-column:1;min-width:0;width:100%;touch-action:pan-y;accent-color:var(--accent)}
      .preview-crop button {grid-column:2;grid-row:1/3;min-height:40px;font-size:13px}
    </style>
    <div class="row"><div class="choices" role="group" aria-label="预览方向">
      <button type="button" data-preview-orientation="portrait">竖屏</button>
      <button type="button" data-preview-orientation="landscape">横屏</button>
    </div><button type="button" class="preview-reset">恢复自动布局</button></div>
    <div data-preview-stage><div class="preview-glass"></div>
      <small class="preview-error" role="status" hidden>启动页预览暂时不可用</small></div>
    <div class="preview-crop" hidden>
      <label for="sugar-preview-zoom"><span data-preview-scale-label>素材大小</span><output for="sugar-preview-zoom">65%</output></label>
      <input id="sugar-preview-zoom" type="range" min="1" max="4" step=".01">
      <button type="button" class="preview-crop-reset">恢复裁切</button>
    </div>
    <small class="preview-help">拖动图片或加载文字调整位置，松手自动保存。进度条随文字移动。</small>
  </div>`;
  function mount(pane, previewUrl, commit) {
    const stage=pane.querySelector('[data-preview-stage]');
    const glass=stage.querySelector('.preview-glass'),error=stage.querySelector('.preview-error');
    const reset=pane.querySelector('.preview-reset'),cropControls=pane.querySelector('.preview-crop');
    const zoom=pane.querySelector('#sugar-preview-zoom'),zoomValue=pane.querySelector('output[for=sugar-preview-zoom]');
    const zoomLabel=pane.querySelector('[data-preview-scale-label]');
    const cropReset=pane.querySelector('.preview-crop-reset'),help=pane.querySelector('.preview-help');
    const buttons=[...pane.querySelectorAll('[data-preview-orientation]')];
    const shell=pane.getRootNode().host;
    const safeByOrientation=new Map();
    let orientation=matchMedia('(orientation:landscape)').matches?'landscape':'portrait';
    let frame,ready=false,updatedImage=0,state,channelOrigin,timeout,draft,lastMedia,configurationId=0,configurationKey,paintedImage;
    let hostPaused=Boolean(window.__sugarHostPaused);
    const t=value=>window.SugarI18n?.text(value)??value;
    const background=()=>state?.[orientation+'Layout']==='background';
    const previewState=()=>draft?{...state,...draft.patch}:state;
    const crop=()=>({x:50,y:50,zoom:1,...previewState()?.[orientation+'Crop']});
    const defaultPercent=()=>orientation==='portrait'?65:55;
    const scaleContext=value=>JSON.stringify([orientation,value?.[orientation+'Layout'],value?.mediaKind,value?.mediaRevision,
      value?.presetId,value?.imageName,value?.[orientation+'Percent'],value?.[orientation+'ImagePosition'],value?.[orientation+'Crop']]);
    const validCenter=value=>value?.space==='canvas'&&[value.x,value.y].every(n=>Number.isFinite(n)&&n>=-200&&n<=300);
    function active() {return !hostPaused&&!document.hidden&&!pane.hidden&&shell?.isConnected&&!shell.hidden;}
    function post(message) {if(frame&&ready)frame.contentWindow.postMessage(message,channelOrigin);}
    function syncActive() {post({type:'sugar-preview-active',active:Boolean(active())});}
    function geometry() {
      const wide=innerWidth>innerHeight,actual=wide?'landscape':'portrait';
      const long=Math.max(innerWidth,innerHeight),short=Math.min(innerWidth,innerHeight);
      const width=orientation==='portrait'?short:long,height=orientation==='portrait'?long:short;
      const vars=getComputedStyle(document.documentElement);
      const insets=['top','right','bottom','left'].map(key=>parseFloat(vars.getPropertyValue('--sugar-safe-'+key))||0);
      safeByOrientation.set(actual,insets);
      const safe=safeByOrientation.get(orientation)||(wide?[Math.max(insets[0],insets[1],insets[3]),0,insets[2],0]:
        [insets[0],0,insets[2],insets[0]]);
      return {width,height,safe};
    }
    function renderControls() {
      const imageKey=orientation+'ImagePosition',textKey=orientation+'TextPosition';
      for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.previewOrientation===orientation));
      reset.disabled=!state||(!state[imageKey]&&!state[textKey]);
      const full=background(),current=crop(),percent=previewState()?.[orientation+'Percent']??defaultPercent();
      cropControls.hidden=!state;
      zoomLabel.textContent=t(full?'背景缩放':'素材大小');
      zoom.min=full?'1':'10';zoom.max=full?'4':'300';zoom.step=full?'.01':'1';
      zoom.value=String(full?current.zoom:percent);
      zoomValue.value=full?Number(current.zoom).toFixed(2)+'×':percent+'%';
      zoom.setAttribute('aria-valuetext',zoomValue.value);
      zoom.disabled=!state||(!full&&!draft&&paintedImage?.configurationId!==configurationId);
      cropReset.textContent=t(full?'恢复裁切':'恢复大小');
      cropReset.disabled=zoom.disabled||(full?current.x===50&&current.y===50&&current.zoom===1:percent===defaultPercent());
      help.textContent=t(background()?'拖动背景调整裁切，双指或滑块缩放。加载文字可单独移动。':
        '拖动素材自由摆放，双指缩放，超出屏幕的部分会裁切。加载文字可单独移动。');
    }
    function redraw() {
      if(!frame||!state||!stage.clientWidth||!stage.clientHeight){renderControls();syncActive();return;}
      const language=window.SugarI18n?.language??'zh';
      frame.title=t('可拖动的启动页预览');
      const {width,height,safe}=geometry(),scale=Math.min(stage.clientWidth/width,stage.clientHeight/height);
      Object.assign(glass.style,{width:width*scale+'px',height:height*scale+'px',backgroundColor:state.backgroundColor});
      // Do not stretch the previous orientation while the child awaits its message.
      if(frame.style.width!==width+'px'||frame.style.height!==height+'px')frame.style.visibility='hidden';
      Object.assign(frame.style,{width:width+'px',height:height+'px',transform:'scale('+scale+')'});
      const next=previewState();
      const configuration={orientation,viewport:{width,height},state:{...next,language,reducedMotion:shell?.hasAttribute('data-reduced')},safe,
        imageRevision:updatedImage,mediaRevision:state.mediaRevision??updatedImage,mediaKind:state.mediaKind??'image'};
      const key=JSON.stringify(configuration);
      if(key!==configurationKey){configurationKey=key;configurationId++;}
      renderControls();
      post({type:'sugar-preview-configure',...configuration,configurationId});
      syncActive();
    }
    function validCrop(value) {
      return [value.x,value.y].every(n=>Number.isFinite(n)&&n>=0&&n<=100)&&Number.isFinite(value.zoom)&&value.zoom>=1&&value.zoom<=4;
    }
    function saveCrop(value) {
      if(!background()||!validCrop(value))return;
      draft=null;
      commit({[orientation+'Crop']:{x:value.x,y:value.y,zoom:value.zoom}});
      redraw();
    }
    function previewScale(value) {
      if(!state)return;
      let patch;
      if(background())patch={[orientation+'Crop']:{...crop(),zoom:Math.max(1,Math.min(4,value))}};
      else {
        const center=draft?.patch[orientation+'ImagePosition']||
          (paintedImage?.configurationId===configurationId?paintedImage.position:null);
        if(!validCenter(center))return;
        patch={[orientation+'ImagePosition']:{...center},[orientation+'Percent']:Math.round(Math.max(10,Math.min(300,value)))};
      }
      draft={basis:draft?.basis??scaleContext(state),patch};redraw();
    }
    function saveScale() {
      if(!draft)return;
      const patch=draft.patch;draft=null;commit(patch);redraw();
    }
    function cancelScale() {if(draft){draft=null;redraw();}}
    function receive(event) {
      if(!frame||event.source!==frame.contentWindow||event.origin!==channelOrigin)return;
      const m=event.data;
      if(m?.type==='sugar-preview-ready'){
        clearTimeout(timeout);ready=true;error.hidden=true;redraw();
      } else if(m?.type==='sugar-preview-rendered'&&m.configurationId===configurationId){
        frame.style.visibility='';
        paintedImage=validCenter(m.imagePosition)?{configurationId,position:m.imagePosition}:null;
        renderControls();
      } else if(m?.type==='sugar-preview-transform'&&m.configurationId===configurationId&&m.orientation===orientation){
        if(!active()||background()||m.space!=='canvas'||!Number.isInteger(m.percent)||m.percent<10||m.percent>300||
          ![m.x,m.y].every(n=>Number.isFinite(n)&&n>=-200&&n<=300))return;
        draft=null;
        commit({[orientation+'ImagePosition']:{x:m.x,y:m.y,space:'canvas'},[orientation+'Percent']:m.percent});
      } else if(m?.type==='sugar-preview-position'&&m.orientation===orientation){
        if(m.configurationId!==configurationId)return;
        if(!active()||!['image','text'].includes(m.part)||![m.x,m.y].every(n=>Number.isFinite(n)&&n>=0&&n<=100))return;
        if(m.part==='image'&&background())return;
        const key=orientation+(m.part==='image'?'ImagePosition':'TextPosition');
        if(m.space!=='viewport')return;
        commit({[key]:{x:m.x,y:m.y,space:'viewport'}});
      } else if(m?.type==='sugar-preview-crop'&&m.configurationId===configurationId&&m.orientation===orientation&&active())saveCrop(m);
    }
    function removeFrame() {
      post({type:'sugar-preview-active',active:false});
      clearTimeout(timeout);ready=false;paintedImage=null;frame?.remove();frame=null;
    }
    function updateVisibility() {
      const onScreen=shell?.isConnected&&!shell.hidden&&(!pane.hidden||pane.matches('[data-deck-layer],[data-slide-under]'));
      if(!onScreen){draft=null;removeFrame();return;}
      if(!previewUrl){error.hidden=false;return;}
      if(!frame){
        const url=new URL(previewUrl);
        channelOrigin=url.origin;
        frame=document.createElement('iframe');
        frame.style.visibility='hidden';
        frame.setAttribute('sandbox','allow-scripts allow-same-origin');
        frame.setAttribute('allow','autoplay');
        frame.referrerPolicy='no-referrer';
        frame.src=url.href;
        glass.append(frame);
        error.hidden=true;
        timeout=setTimeout(()=>{if(!ready)error.hidden=false;},6000);
      }
      redraw();
    }
    function setOrientation(side) {
      if(!['portrait','landscape'].includes(side))return;
      orientation=side;draft=null;redraw();
    }
    for(const button of buttons)button.addEventListener('click',()=>setOrientation(button.dataset.previewOrientation));
    reset.addEventListener('click',()=>{draft=null;commit({[orientation+'ImagePosition']:null,[orientation+'TextPosition']:null});redraw();});
    zoom.addEventListener('input',()=>previewScale(Number(zoom.value)));
    zoom.addEventListener('change',saveScale);
    zoom.addEventListener('pointercancel',cancelScale);
    zoom.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();cancelScale();}});
    cropReset.addEventListener('click',()=>{
      if(background())saveCrop({x:50,y:50,zoom:1});else{previewScale(defaultPercent());saveScale();}
    });
    const resize=new ResizeObserver(redraw);
    resize.observe(stage);
    const visibility=new MutationObserver(updateVisibility);
    visibility.observe(pane,{attributes:true,attributeFilter:['hidden','data-deck-layer','data-slide-under']});
    if(shell)visibility.observe(shell,{attributes:true,attributeFilter:['hidden','data-reduced']});
    const safeChange=new MutationObserver(()=>{if(frame)redraw();});
    safeChange.observe(document.documentElement,{attributes:true,attributeFilter:['style']});
    const paused=()=>{hostPaused=true;syncActive();},resumed=()=>{hostPaused=false;syncActive();};
    const pageVisibility=()=>syncActive();
    window.addEventListener('message',receive);
    window.addEventListener('resize',redraw);
    window.addEventListener('sugar-host-paused',paused);
    window.addEventListener('sugar-host-resumed',resumed);
    document.addEventListener('visibilitychange',pageVisibility);
    updateVisibility();
    return {
      configure(next) {
        if(draft&&scaleContext(next)!==draft.basis)draft=null;
        state=next;
        const key=next?(next.mediaKind??'image')+':'+(next.mediaRevision??'legacy'):null;
        if(lastMedia!==undefined&&key!==lastMedia){updatedImage++;draft=null;}
        lastMedia=key;
        redraw();
      },
      setOrientation,
      imageChanged() {updatedImage++;draft=null;},
      dispose() {
        resize.disconnect();visibility.disconnect();safeChange.disconnect();removeFrame();
        window.removeEventListener('message',receive);window.removeEventListener('resize',redraw);
        window.removeEventListener('sugar-host-paused',paused);window.removeEventListener('sugar-host-resumed',resumed);
        document.removeEventListener('visibilitychange',pageVisibility);
      }
    };
  }
  window.SugarSplashPreview={controls,mount};
})();
