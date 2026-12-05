const assert = require('node:assert/strict');
const {readFileSync, mkdirSync, writeFileSync} = require('node:fs');
const {join, resolve} = require('node:path');

module.exports = async function checkAppearance({assets,evaluate,click,waitPage,paint,screen,send}) {
  const resource=join(assets,'../res/drawable-nodpi');
  const image=path=>'data:image/' + (path.endsWith('.webp')?'webp':'png') + ';base64,' + readFileSync(path).toString('base64');
  const slots=['icon','splash','badge','panel','peek'];
  const art={joy:{
    cover:image(join(assets,'sugar-appearance/joy-cover.webp')),icon:image(join(resource,'sugar_hug_icon.png')),
    splash:image(join(assets,'sugar-splash/joy-loop.webp')),badge:image(join(resource,'mobile_mascot_joy_badge.webp')),
    panel:image(join(resource,'mobile_mascot_joy_phone.webp')),peek:image(join(resource,'mobile_mascot_joy_peek.webp'))
  },classic:{
    cover:image(join(assets,'sugar-appearance/classic-cover.webp')),icon:image(join(resource,'sugar_portrait.png')),
    splash:image(join(assets,'sugar-splash/default.png')),badge:image(join(resource,'mobile_mascot_badge.webp')),
    panel:image(join(resource,'mobile_mascot_phone.webp')),peek:image(join(resource,'mobile_mascot_peek.webp'))
  }};
  const appearance={current:Object.fromEntries(slots.map(slot=>[slot,'joy'])),
    themes:['joy','classic'].map(id=>({id,name:id==='joy'?'轻盈时光':'经典陪伴',cover:art[id].cover,selection:Object.fromEntries(slots.map(slot=>[slot,id]))})),
    options:Object.fromEntries(slots.map(slot=>[slot,['joy','classic'].map(id=>({id,name:slot==='icon'?(id==='joy'?'抱抱糖':'经典糖'):(id==='joy'?'轻盈时光':'经典'),image:art[id][slot]}))])),
    revision:'test-1',canUndo:false,customSplash:null};
  await evaluate('window.testAppearance=' + JSON.stringify(appearance));
  const result=await evaluate('(' + (async function() {
    const host=document.createElement('div');document.body.append(host);
    const root=host.attachShadow({mode:'open'}),main=document.createElement('main');root.append(main);
    for(const [route,html] of Object.entries(SugarAppearanceSettings.controls)) {
      const pane=document.createElement('section');pane.dataset.pane=route;pane.innerHTML=html;main.append(pane);
    }
    const tick=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    let route='appearance',writes=[],controller;
    const go=id=>{route=id;controller.show(id);};
    const view=()=>main.querySelector('[data-dress-view="'+route+'"]');
    const button=(action,id)=>view().querySelector('[data-dress-action="'+action+'"]'+(id?'[data-id="'+id+'"]':''));
    const press=(action,id)=>button(action,id).click();
    const checks={};
    controller=SugarAppearanceSettings.mount(main,null,message=>writes.push(message),true,go);
    try {
      await tick();checks.lazy=writes.length===0;
      controller.show('general');await tick();checks.unrelated=writes.length===0;
      go('appearance');await tick();checks.firstGet=writes.length===1&&writes[0].type==='appearanceGet';
      controller.receive({type:'appearanceState',appearance:structuredClone(testAppearance)});
      checks.twoThemes=view().querySelectorAll('[data-dress-action=theme]').length===2;
      press('theme','classic');await tick();
      checks.previewOnly=writes.length===1;
      checks.fiveSlots=view().querySelectorAll('[data-dress-check]').length===5;
      press('all');
      for(const slot of ['icon','panel']) {
        const input=view().querySelector('[data-dress-check="'+slot+'"]');input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));
      }
      press('apply-theme');press('apply-theme');await tick();
      const request=writes.at(-1);checks.partial=JSON.stringify(request.selection)===JSON.stringify({icon:'classic',panel:'classic'});
      checks.singlePending=writes.length===2&&button('apply-theme').disabled&&!view().textContent.includes('装扮已更新');
      controller.receive({type:'appearanceState',appearance:structuredClone(testAppearance),requestId:'unrelated'});
      checks.unmatchedAck=button('apply-theme').disabled;
      controller.receive({type:'appearanceState',appearance:structuredClone(testAppearance),requestId:request.requestId,error:'装扮未能更新，请重试。'});
      checks.failedAck=!button('apply-theme').disabled&&view().querySelector('.dress-status').textContent==='装扮未能更新，请重试。';
      press('apply-theme');const retry=writes.at(-1);
      const mixed=structuredClone(testAppearance);Object.assign(mixed.current,retry.selection);mixed.revision='test-2';mixed.canUndo=true;
      controller.receive({type:'appearanceState',appearance:mixed,requestId:retry.requestId});
      checks.success=view().querySelector('.dress-status').textContent==='装扮已更新'&&button('apply-theme').disabled;
      go('appearance');checks.mixed=view().querySelector('[data-dress-current-name]').textContent==='我的混搭';
      press('undo');const undo=writes.at(-1);checks.undoPending=undo.type==='appearanceUndo'&&button('undo').disabled;
      controller.receive({type:'appearanceState',appearance:structuredClone(testAppearance),requestId:undo.requestId});
      checks.undoAck=view().querySelector('[data-dress-current-name]').textContent==='轻盈时光'&&button('undo').hidden;
      const custom=structuredClone(testAppearance);custom.current.splash='custom';custom.customSplash={name:'海边 <video>.mp4',mediaKind:'video',previewImage:testAppearance.options.splash[0].image};custom.revision='custom-1';
      controller.receive({type:'appearanceState',appearance:custom});
      press('tab','parts');
      const customArt=()=>view().querySelector('[data-slot=splash] .dress-custom-media');
      checks.customThumbnail=customArt()?.getAttribute('src')===custom.customSplash.previewImage&&Boolean(view().querySelector('.dress-video-mark'))&&!view().querySelector('video,audio');
      custom.customSplash.previewImage=testAppearance.options.splash[1].image;custom.revision='custom-2';
      controller.receive({type:'appearanceState',appearance:custom});
      checks.customThumbnailRefresh=customArt()?.getAttribute('src')===custom.customSplash.previewImage;
      customArt().dispatchEvent(new Event('error'));
      checks.customThumbnailFailure=customArt().hidden&&!view().querySelector('.dress-custom-unavailable').hidden;
      press('tab','themes');
      press('theme','joy');
      checks.replaceWarning=view().querySelector('[data-dress-custom-replace]').textContent.includes('海边 <video>.mp4')&&view().querySelector('[data-dress-custom-replace]').children.length===0;
      const splash=view().querySelector('[data-dress-check=splash]');splash.checked=false;splash.dispatchEvent(new Event('change',{bubbles:true}));
      press('scene','splash');
      checks.customPreview=view().querySelector('.dress-startup').textContent.includes('海边 <video>.mp4')&&!view().querySelector('[data-dress-custom-replace]')&&
        view().querySelector('.dress-startup .dress-custom-media')?.getAttribute('src')===custom.customSplash.previewImage&&!view().querySelector('video,audio');
      press('scene','takeover');checks.takeoverUsesAppIcon=view().querySelector('.dress-take-title>svg')!==null&&!view().querySelector('.dress-take-title>img');
      go('appearance-badge');press('candidate','classic');const before=writes.length;
      checks.singlePreview=writes.length===before&&button('apply-part').disabled===false;
      press('apply-part');const lost=writes.at(-1);checks.singleSlot=Object.keys(lost.selection).join(',')==='badge';
      controller.disconnect();checks.offline=button('apply-part').disabled&&view().textContent.includes('连接已中断');
      controller.connect();await tick();checks.reconnectGet=writes.at(-1).type==='appearanceGet'&&writes.filter(message=>message.type==='appearanceApply').length===3;
      controller.receive({type:'appearanceState',appearance:custom});checks.reconnectAuthoritative=!button('apply-part').disabled&&!view().textContent.includes('装扮已更新');
      press('apply-part');const broken=writes.at(-1);
      controller.receive({type:'appearanceState',requestId:broken.requestId,error:'装扮未能更新，请重试。'});
      checks.errorOnlyAck=button('apply-part').disabled&&!button('reload').hidden&&view().querySelector('.dress-status').textContent==='装扮未能更新，请重试。';
      press('reload');checks.errorOnlyRetry=writes.at(-1).type==='appearanceGet';
      controller.receive({type:'appearanceState',error:'暂时无法读取装扮'});
      checks.errorOnlyGet=!button('reload').hidden&&view().querySelector('.dress-status').textContent==='暂时无法读取装扮';
      press('reload');controller.receive({type:'appearanceState',appearance:custom});
      const calls=writes.length;controller.show('appearance-badge');controller.show('appearance');await tick();checks.cached=writes.length===calls;
      checks.onlyArtFields=writes.filter(message=>message.type==='appearanceApply').every(message=>Object.keys(message).sort().join(',')==='requestId,selection,type'&&Object.keys(message.selection).every(slot=>['icon','splash','badge','panel','peek'].includes(slot)));
      return checks;
    } finally {controller.dispose();host.remove();}
  }).toString() + ')()');
  for(const [key,value] of Object.entries(result))assert.equal(value,true,'appearance '+key);

  await evaluate('(' + (async function() {
    window.appearanceHost={state:structuredClone(testAppearance),gets:0};
    window.connectAppearanceHost=()=>new Promise(resolve=>{
      const link=new MessageChannel();palettePort.close();window.palettePort=link.port1;
      palettePort.onmessage=({data})=>{
        const message=JSON.parse(data);
        if(message.type==='state')resolve();
        if(message.type==='appearanceGet') {
          appearanceHost.gets++;
          palettePort.postMessage(JSON.stringify({type:'appearanceState',appearance:appearanceHost.state}));
        }
      };
      window.postMessage('dsh-sugar/edge-shell','*',[link.port2]);
    });
    await connectAppearanceHost();
  }).toString() + ')()');
  assert.equal(await evaluate('appearanceHost.gets'),0,'connecting outside personalization does not load its catalog');
  await click('settings','overview');
  assert.deepEqual(await evaluate("['appearance','splash','icons'].map(route=>paneRoot().querySelectorAll('[data-pane=overview] [data-go='+route+']').length)"),[1,0,0]);
  assert.equal(await evaluate("paneRoot().querySelectorAll('[data-pane=general] [data-go=icons]').length"),0);
  await click('appearance','appearance');
  await evaluate("new Promise((resolve,reject)=>{const until=performance.now()+3000;function check(){if(paneRoot().querySelector('[data-pane=appearance] [data-dress-action=theme]'))return resolve();if(performance.now()>until)return reject(Error('Appearance Get did not return'));setTimeout(check,10)}check()})");
  assert.equal(await evaluate('appearanceHost.gets'),1,'first visible appearance page loads through the native message channel');
  await evaluate('connectAppearanceHost()');await paint();
  assert.equal(await evaluate('appearanceHost.gets'),2,'replacing the native connection refreshes the visible authoritative catalog');
  await evaluate("paneRoot().querySelector('[data-pane=appearance] [data-dress-action=theme][data-id=classic]').click()");
  await waitPage('appearance-classic');
  const detail="paneRoot().querySelector('[data-pane=appearance-classic]')";
  const selectedScene=()=>evaluate(detail+".querySelector('[data-dress-action=scene][aria-pressed=true]').dataset.id");
  async function settleScene() {
    await evaluate("Promise.all(paneRoot().getAnimations().map(animation=>animation.finished.catch(()=>{})))");await paint();
  }
  async function gesture(x,y,dx,dy=0) {
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    for(let step=1;step<=8;step++) {
      await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*step/8,y:y+dy*step/8}]});
      await paint();
    }
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settleScene();
  }
  for(const [width,height] of [[320,780],[390,844],[736,390]]) {
    await screen(width,height);await paint();
    const poses=[];
    for(const scene of ['phone','takeover','splash']) {
      await evaluate(detail+".querySelector('[data-dress-action=scene][data-id="+scene+"]').click()");await settleScene();
      poses.push(await evaluate('('+function() {
        const pane=paneRoot().querySelector('[data-pane=appearance-classic]'),scroll=pane.querySelector('[data-pane-scroll]');
        const carousel=pane.querySelector('.dress-carousel'),active=pane.querySelector('[data-dress-scene][aria-hidden=false]');
        const r=carousel.getBoundingClientRect(),items=pane.querySelector('.dress-items').getBoundingClientRect();
        return {height:r.height,itemsTop:items.top+scroll.scrollTop,
          activeInside:Math.abs(active.getBoundingClientRect().left-r.left)<1,
          inactiveInert:[...pane.querySelectorAll('[data-dress-scene][aria-hidden=true]')].every(panel=>panel.inert),
          fits:scroll.scrollWidth<=scroll.clientWidth+1};
      }.toString()+')()'));
    }
    assert(poses.every(pose=>pose.height===poses[0].height&&Math.abs(pose.itemsTop-poses[0].itemsTop)<1),width+'px scene changes leave the item grid in place');
    assert(poses.every(pose=>pose.activeInside&&pose.inactiveInert&&pose.fits),'active scene fits and inactive scenes are inaccessible');
  }
  await screen(390,844);
  await evaluate(detail+".querySelector('[data-dress-action=scene][data-id=phone]').click();"+detail+".querySelector('.dress-carousel').scrollIntoView({block:'center'})");await settleScene();
  const center=await evaluate('('+function() {
    const r=paneRoot().querySelector('[data-pane=appearance-classic] .dress-carousel').getBoundingClientRect();
    return {x:r.left+r.width*.8,y:r.top+r.height*.6,dx:-r.width*.6};
  }.toString()+')()');
  await gesture(center.x,center.y,center.dx);
  assert.equal(await selectedScene(),'takeover','a horizontal touch swipe advances the scene');
  assert.equal(await evaluate('pageNow()'),'appearance-classic','center swipe stays on the current settings page');
  await gesture(center.x+center.dx,center.y,-center.dx);
  assert.equal(await selectedScene(),'phone','reverse swipe restores the previous scene');
  await gesture(center.x,center.y,-12);
  assert.equal(await selectedScene(),'phone','a short drag snaps back to the selected scene');
  const scrollBefore=await evaluate(detail+".querySelector('[data-pane-scroll]').scrollTop");
  await gesture(center.x,center.y,0,-65);
  assert.equal(await selectedScene(),'phone','vertical dragging preserves the scene');
  assert(await evaluate(detail+".querySelector('[data-pane-scroll]').scrollTop")>scrollBefore+10,'vertical dragging scrolls the settings page');
  await evaluate(detail+".querySelector('[data-dress-action=scene][data-id=phone]').focus({preventScroll:true})");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight'});await settleScene();
  assert.equal(await selectedScene(),'takeover','arrow keys switch the focused scene tab');
  assert.equal(await evaluate('paneRoot().activeElement.dataset.id'),'takeover','keyboard focus follows the selected tab');
  await evaluate(detail+".querySelector('.dress-carousel').focus({preventScroll:true})");
  for(const [key,expected] of [['End','splash'],['Home','phone']]) {
    await send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key});await settleScene();
    assert.equal(await selectedScene(),expected,'carousel supports '+key);
  }
  const appReduced=await evaluate("paneRoot().host.hasAttribute('data-reduced')");
  await evaluate("paneRoot().host.setAttribute('data-reduced','')");
  assert.equal(await evaluate("getComputedStyle("+detail+".querySelector('.dress-scene-track')).transitionDuration"),'0s','app reduced motion disables scene animation');
  await evaluate("paneRoot().host.removeAttribute('data-reduced')");
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal(await evaluate("getComputedStyle("+detail+".querySelector('.dress-scene-track')).transitionDuration"),'0s','system reduced motion disables scene animation');
  await send('Emulation.setEmulatedMedia',{features:[]});await evaluate("paneRoot().host.toggleAttribute('data-reduced',"+appReduced+")");
  const edge=await evaluate("railRoot.host.dataset.side==='right'?{x:382,dx:-259}:{x:8,dx:259}");
  await gesture(edge.x,111,edge.dx);await waitPage('appearance');
  assert.equal(await selectedScene(),'phone','page edge navigation does not change the preview scene');
  await click('forward','appearance-classic');
  await click('back','appearance');await click('forward','appearance-classic');await click('back','appearance');
  await evaluate("paneRoot().querySelector('[data-pane=appearance] [data-dress-action=current]').click()");await waitPage('appearance-current');
  await evaluate("paneRoot().querySelector('[data-pane=appearance-current] [data-dress-action=item][data-id=panel]').click()");await waitPage('appearance-panel');
  await click('back','appearance-current');await click('back','appearance');
  if(process.env.SUGAR_APPEARANCE_REVIEW==='1') {
    const directory=resolve(assets,'../../../../.build/appearance-review');mkdirSync(directory,{recursive:true});
    await screen(320,780);
    for(const dark of [false,true]) {
      await evaluate("paneRoot().querySelector('[data-pane=appearance] [data-dress-action=tab][data-id=themes]').click()");
      await evaluate("document.body.setAttribute('data-ds-dark-theme',"+JSON.stringify(String(dark))+");window.dispatchEvent(new Event('resize'))");await paint();
      for(const page of ['home','joy','panel']) {
        if(page!=='home') {
          await evaluate(page==='joy'?"paneRoot().querySelector('[data-pane=appearance] [data-dress-action=theme][data-id=joy]').click()":
            "paneRoot().querySelector('[data-pane=appearance] [data-dress-action=tab][data-id=parts]').click();paneRoot().querySelector('[data-pane=appearance] [data-dress-action=item][data-id=panel]').click()");
          await waitPage('appearance-'+page);
        }
        await evaluate("Promise.all([...paneRoot().querySelectorAll('[data-pane]:not([hidden]) img')].map(img=>img.decode()))");
        await evaluate("Promise.all(paneRoot().getAnimations().map(animation=>animation.finished.catch(()=>{})))");await paint();
        const fit=await evaluate("(()=>{const pane=paneRoot().querySelector('[data-pane]:not([hidden])');return pane.scrollWidth<=pane.clientWidth+1&&[...pane.querySelectorAll('img')].every(img=>img.naturalWidth>0)})()");
        assert.equal(fit,true,'320px real appearance page fits and all local artwork loads');
        const shot=await send('Page.captureScreenshot',{format:'png'});
        writeFileSync(join(directory,page+'-320-'+(dark?'dark':'light')+'.png'),Buffer.from(shot.data,'base64'));
        if(page!=='home')await click('back','appearance');
      }
    }
    await screen(390,844);await evaluate("document.body.removeAttribute('data-ds-dark-theme');window.dispatchEvent(new Event('resize'))");await paint();
    console.log('Appearance review screenshots: '+directory);
  }
  await click('back','overview');await click('back','dsh/home');
  // Keep the read-only host listener for the existing icon/splash page navigation tests.
  console.log('PASS personalization: lazy catalog, partial apply, authoritative acknowledgments, failure/retry, undo, custom media, reconnect and page history');
};
