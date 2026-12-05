(() => {
  'use strict';
  window.SugarI18n?.add({
    '个性装扮':['Personalize','着せ替え'],
    '界面效果':['Interface effects','画面効果'],
    '主题、图标与启动画面':['Themes, icons and startup screens','テーマ・アイコン・起動画面'],
    '图片与视频、画面布局和加载文字':['Images, videos, layout and loading text','画像・動画、レイアウトと読み込みテキスト'],
    '当前装扮':['Current look','現在の装い'],
    '查看效果':['Preview','プレビュー'],
    '主题套装':['Themes','テーマセット'],
    '单项搭配':['Individual items','アイテム別'],
    '轻盈时光':['Airy moments','軽やかな時間'],
    '经典陪伴':['Classic companion','いつもの小糖'],
    '我的混搭':['My mix','自分の組み合わせ'],
    '手机操作图标':['Phone control icon','スマホ操作アイコン'],
    '弹窗插画':['Popup illustration','ポップアップのイラスト'],
    '顶部挂件':['Top decoration','上部の飾り'],
    '装扮预览':['Look preview','着せ替えプレビュー'],
    '预览场景':['Preview scene','プレビューの場面'],
    '左右滑动切换预览':['Swipe left or right to switch previews','左右にスワイプしてプレビューを切り替え'],
    '预览暂不可用':['Preview unavailable','プレビューを表示できません'],
    '操作':['Operating','操作'],
    '接管':['Take over','引き継ぐ'],
    '启动':['Startup','起動'],
    '5 项装扮':['5 items','5 アイテム'],
    '查看套装':['Explore theme','セットを見る'],
    '选择要换的装扮':['Choose what to change','変更するアイテム'],
    '取消全选':['Deselect all','すべて解除'],
    '全选':['Select all','すべて選択'],
    '未勾选的项目保留当前装扮。':['Unchecked items keep their current look.','未選択のアイテムは現在の装いを保ちます。'],
    '仅更换外观素材':['Changes artwork only','見た目の素材だけ変更'],
    '一键装扮':['Apply theme','セットを適用'],
    '应用选中项目':['Apply selected items','選んだアイテムを適用'],
    '使用此装扮':['Use this look','この装いを使う'],
    '其余装扮保持不变。':['Other items keep their current look.','ほかのアイテムは変更しません。'],
    '逐项调整':['Adjust each item','アイテムごとに変更'],
    '正在读取装扮…':['Loading looks…','装いを読み込み中…'],
    '正在应用…':['Applying…','適用中…'],
    '正在撤销…':['Undoing…','元に戻しています…'],
    '装扮已更新':['Look updated','装いを更新しました'],
    '已恢复之前的装扮':['Previous look restored','前の装いに戻しました'],
    '撤销上次装扮':['Undo last change','前の装いに戻す'],
    '装扮未能更新，请重试。':['Could not update the look. Try again.','装いを更新できませんでした。もう一度お試しください。'],
    '暂时无法读取装扮':['Could not load looks.','装いを読み込めませんでした。'],
    '连接已中断，重新连接后刷新。':['Disconnected. Looks will refresh after reconnecting.','接続が切れました。再接続後に更新します。'],
    '暂未收到确认，请重新读取当前装扮。':['No confirmation yet. Reload the current look.','確認が届いていません。現在の装いを再読み込みしてください。'],
    '自选图片':['Custom image','選んだ画像'],
    '自选视频':['Custom video','選んだ動画'],
    '将替换自选启动素材':['Replaces your custom startup media','選んだ起動メディアを置き換えます'],
    '查看启动预览':['Preview startup screen','起動画面をプレビュー'],
    '正在查看屏幕':['Viewing the screen','画面を確認中'],
    '操作进行中':['Task in progress','操作中'],
    '你在操作':['You are in control','あなたが操作中'],
    '当前应用':['Current app','現在のアプリ'],
    '归还':['Return control','操作を返す'],
    '计算器':['Calculator','電卓'],
    '正在准备你的工作台…':['Preparing your workspace…','ワークスペースを準備中…']
  });
  const slots = [['icon','应用图标'],['splash','启动画面'],['badge','手机操作图标'],['panel','弹窗插画'],['peek','顶部挂件']];
  const scenes = [['phone','操作'],['takeover','接管'],['splash','启动']];
  const routes = ['appearance','appearance-current','appearance-joy','appearance-classic','appearance-badge','appearance-panel','appearance-peek'];
  const controls = Object.fromEntries(routes.map(route => [route,'<div class="dress-view" data-dress-view="' + route + '"></div>']));
  const t = value => window.SugarI18n?.text(value) ?? value;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const tr = value => esc(t(value));
  const isPage = route => routes.includes(route);
  function mount(main, initial, post, connected, navigate) {
    let state = initial || null, ready = Boolean(initial), loading = false, pending = null, visible = null;
    let category = 'themes', scene = 'phone', message = '', failed = false, timer, sequence = 0, disposed = false;
    let gesture = null, suppressClick = null;
    const checked = {joy:new Set(slots.map(([key])=>key)),classic:new Set(slots.map(([key])=>key))};
    const candidates = {}, rendered = new Set();
    const views = new Map(routes.map(route=>[route,main.querySelector('[data-dress-view="' + route + '"]')]));
    const themes = () => Array.isArray(state?.themes) ? state.themes : [];
    const options = slot => Array.isArray(state?.options?.[slot]) ? state.options[slot] : [];
    const choice = (slot,id) => options(slot).find(option=>option.id===id);
    const theme = id => themes().find(item=>item.id===id);
    const themeName = id => theme(id)?.name || (id==='classic'?'经典陪伴':'轻盈时光');
    const asset = (slot,id) => choice(slot,id)?.image || '/assets/sugar/appearance/' + (id==='classic'?'classic':'joy') + '/' + slot;
    const picture = (src,alt,cls='') => '<img src="' + esc(src) + '" alt="' + tr(alt) + '" class="' + cls + '" draggable="false">';
    const arrow = '<svg class="dress-arrow" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="m6 3.5 4.5 4.5-4.5 4.5"/></svg>';
    const mark = '<span class="dress-check" aria-hidden="true">✓</span>';
    const current = () => state?.current || {};
    const customName = () => state?.customSplash?.name || '';
    const customKind = () => state?.customSplash?.mediaKind === 'video' ? '自选视频' : '自选图片';
    const label = (slot,id) => id==='custom' ? t(customKind()) + (customName()?' · ' + customName():'') : t(choice(slot,id)?.name || themeName(id));
    function lookName() {
      const match=themes().find(item=>slots.every(([key])=>current()[key]===item.selection?.[key]));
      return match ? t(match.name) : t('我的混搭');
    }
    function disabled() { return !connected || !ready || Boolean(pending); }
    function art(slot,id) {
      if (slot==='splash' && id==='custom') {
        const source=state.customSplash?.previewImage;
        if(source) return '<span class="dress-custom-thumb" aria-label="' + tr(customKind()) + '">' +
          picture(source,customKind(),'dress-custom-media') + '<small class="dress-custom-unavailable" hidden>' + tr('预览暂不可用') + '</small>' +
          (state.customSplash.mediaKind==='video'?'<span class="dress-video-mark" aria-hidden="true">▷</span>':'') + '</span>';
        return '<span class="dress-custom-art" aria-label="' + tr(customKind()) + '"><small>' + tr(customKind()) + '</small></span>';
      }
      return picture(asset(slot,id),slots.find(([key])=>key===slot)[1]);
    }
    function routeFor(slot) { return slot==='icon'?'icons':slot==='splash'?'splash':'appearance-' + slot; }
    function itemGrid(selection, selectableTheme) {
      return '<div class="dress-items">' + slots.map(([slot,name])=>{
        const isCheck=Boolean(selectableTheme), on=isCheck&&checked[selectableTheme].has(slot);
        return '<' + (isCheck?'label':'button type="button"') + ' class="dress-item" data-slot="' + slot + '"' +
          (isCheck?'':' data-dress-action="item" data-id="' + slot + '"') + '><span class="dress-item-art">' +
          art(slot,selection[slot]) + (isCheck?mark:'') + '</span>' +
          (isCheck?'<input type="checkbox" data-dress-check="' + slot + '" data-theme="' + selectableTheme + '"' + (on?' checked':'') +
            (disabled()?' disabled':'') + ' aria-label="' + tr(name) + '">':'') +
          '<strong>' + tr(name) + '</strong>' + (isCheck?'':'<small>' + esc(label(slot,selection[slot])) + '</small>') +
          '</' + (isCheck?'label':'button') + '>';
      }).join('') + '</div>';
    }
    function sceneTabs() {
      return '<div class="dress-scenes" role="group" aria-label="' + tr('预览场景') + '">' +
        scenes.map(([id,name])=>'<button type="button" data-dress-action="scene" data-id="' +
          id + '" aria-pressed="' + (scene===id) + '" tabindex="' + (scene===id?'0':'-1') + '">' + tr(name) + '</button>').join('') + '</div>';
    }
    function previewScene(selection,sceneId) {
      if(sceneId==='splash') {
        return '<div class="dress-live dress-startup">' + art('splash',selection.splash) + '<div><strong>DSH Sugar</strong><p>' +
          tr(selection.splash==='custom'?customKind():'正在准备你的工作台…') + '</p>' +
          (selection.splash==='custom'?'<small>' + esc(customName()) + '</small><button type="button" class="dress-text" data-go="splash-preview">' + tr('查看启动预览') + arrow + '</button>':'') +
          '</div></div>';
      }
      const peek=picture(asset('peek',selection.peek),'顶部挂件','dress-peek');
      const badge=picture(asset('badge',selection.badge),'手机操作图标');
      return '<div class="dress-live"><div class="dress-popup">' + peek +
        (sceneId==='takeover'?'<div class="dress-take-title"><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="2" width="26" height="28" rx="6" fill="var(--tray)"/><rect x="8" y="7" width="16" height="6" rx="2" fill="var(--dim)"/><path d="M9 18h3m8 0h3M9 24h3m8-3v6" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linecap="round"/></svg><div>' + tr('计算器') + '<small>' + tr('你在操作') +
          '</small></div><span class="dress-collapse" aria-hidden="true">−</span></div><div class="dress-take-actions"><span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M10 17h4"/></svg>' + tr('当前应用') + '</span><span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 11h8m-3-3 3 3-3 3"/></svg>' + tr('归还') + '</span></div>':
          '<div class="dress-popup-title">' + badge + '<span>' + tr('手机操作') + '</span><span aria-hidden="true">−</span></div>' +
          '<div class="dress-popup-body">' + picture(asset('panel',selection.panel),'弹窗插画') + '<div><p>' +
          tr('正在查看屏幕') + '</p><small>' + tr('操作进行中') + '</small><span class="dress-demo-action">' + tr('接管') + '</span></div></div>') +
        '</div></div>';
    }
    function preview(selection) {
      const index=scenes.findIndex(([id])=>id===scene);
      return '<div class="dress-carousel" tabindex="0" role="region" aria-roledescription="carousel" aria-label="' + tr('装扮预览') +
        '" aria-description="' + tr('左右滑动切换预览') + '"><div class="dress-scene-track" style="transform:translate3d(-' + index * 100 + '%,0,0)">' +
        scenes.map(([id,name])=>'<div class="dress-scene" data-dress-scene="' + id + '" role="group" aria-label="' + tr(name) +
          '" aria-hidden="' + (scene!==id) + '"' + (scene!==id?' inert':'') + '>' + previewScene(selection,id) + '</div>').join('') +
        '</div><span class="dress-scene-announcement" aria-live="polite">' + tr(scenes[index][1]) + ' · ' + (index+1) + ' / 3</span></div>';
    }
    function banner(item,hero=false) {
      return '<' + (hero?'div':'button type="button" data-dress-action="theme" data-id="' + esc(item.id) + '"') +
        ' class="dress-banner ' + (item.id==='classic'?'dress-classic':'dress-joy') + (hero?' dress-hero':'') + '">' +
        picture(item.cover || '/assets/sugar/appearance/' + item.id + '/cover',item.name,'dress-cover') +
        '<div class="dress-banner-title"><small>DSH SUGAR</small><strong>' + tr(item.name) + '</strong></div>' +
        '<div class="dress-banner-bottom"><span>' + tr('5 项装扮') + '</span>' +
        (hero?'':'<span>' + tr(slots.every(([key])=>current()[key]===item.selection?.[key])?'正在使用':'查看套装') + arrow + '</span>') +
        '</div></' + (hero?'div':'button') + '>';
    }
    function themeBackdrop(view,item) {
      const layout=view.closest('[data-pane]')?.querySelector('.settings-layout');
      if(!layout)return;
      let backdrop=layout.querySelector('.dress-theme-backdrop');
      if(!item) { backdrop?.remove();return; }
      if(!backdrop) {
        backdrop=document.createElement('div');backdrop.className='dress-theme-backdrop';
        backdrop.setAttribute('aria-hidden','true');
        const image=document.createElement('img');image.alt='';image.draggable=false;
        backdrop.append(image);layout.prepend(backdrop);
      }
      const source=item.cover || '/assets/sugar/appearance/' + item.id + '/cover';
      if(backdrop.firstElementChild.getAttribute('src')!==source)backdrop.firstElementChild.src=source;
    }
    function home() {
      return '<div class="dress-current">' + art('icon',current().icon) + '<div><small>' + tr('当前装扮') +
        '</small><strong data-dress-current-name>' + esc(lookName()) + '</strong></div><button type="button" class="dress-text" data-dress-action="current">' +
        tr('查看效果') + arrow + '</button></div><div class="dress-tabs" role="tablist" aria-label="' + tr('个性装扮') + '">' +
        [['themes','主题套装'],['parts','单项搭配']].map(([id,name])=>'<button type="button" role="tab" data-dress-action="tab" data-id="' + id +
          '" aria-selected="' + (category===id) + '">' + tr(name) + '</button>').join('') + '</div>' +
        (category==='themes'?'<div class="dress-themes">' + themes().map(item=>banner(item)).join('') + '</div>':itemGrid(current())) +
        '<button type="button" class="dress-effects row" data-go="splash"><span>' + tr('启动画面') + '<small>' + tr('图片与视频、画面布局和加载文字') + '</small></span>' + arrow + '</button>';
    }
    function currentPage() {
      return '<div class="dress-section"><h2>' + esc(lookName()) + '</h2>' + sceneTabs() + '</div>' + preview(current()) +
        '<h2 class="dress-section-label">' + tr('逐项调整') + '</h2>' + itemGrid(current());
    }
    function selectedFor(id) {
      const result={...current()}, selection=theme(id)?.selection || {};
      for(const slot of checked[id]) if(selection[slot]) result[slot]=selection[slot];
      return result;
    }
    function footer(text,kind,changed) {
      return '<div class="dress-apply-row"><small>' + tr('仅更换外观素材') + '</small><button type="button" class="dress-primary" data-dress-action="' +
        kind + '"' + (disabled() || !changed?' disabled':'') + '>' + tr(pending?'正在应用…':text) + '</button></div>';
    }
    function detail(id) {
      const item=theme(id);if(!item)return '';
      const n=checked[id].size, selected=selectedFor(id);
      const changed=n>0&&slots.some(([slot])=>checked[id].has(slot)&&selected[slot]!==current()[slot]);
      const replacing=checked[id].has('splash')&&current().splash==='custom';
      return banner(item,true) + '<div class="dress-section"><h2>' + tr('装扮预览') + '</h2>' + sceneTabs() + '</div>' + preview(selected) +
        (replacing?'<p class="dress-replace" data-dress-custom-replace>' + tr('将替换自选启动素材') + ' · ' + esc(label('splash','custom')) + '</p>':'') +
        '<div class="dress-section"><h2>' + tr('选择要换的装扮') + '</h2><button type="button" class="dress-text" data-dress-action="all"' +
          (disabled()?' disabled':'') + '>' + tr(n===slots.length?'取消全选':'全选') + '</button></div>' + itemGrid(item.selection,id) +
        '<p class="dress-note">' + tr('未勾选的项目保留当前装扮。') + '</p>' +
        '<p class="dress-count" data-dress-count>' + n + ' / 5</p>' + footer(n===5?'一键装扮':'应用选中项目','apply-theme',changed);
    }
    function single(slot) {
      const selected=options(slot).some(item=>item.id===candidates[slot])?candidates[slot]:current()[slot];
      candidates[slot]=selected;
      return '<div class="dress-single-preview" data-slot="' + slot + '">' + art(slot,selected) + '</div>' +
        '<p class="dress-single-name">' + esc(label(slot,selected)) + '</p><div class="dress-options">' +
        options(slot).map(item=>'<button type="button" data-dress-action="candidate" data-id="' + esc(item.id) + '" aria-pressed="' +
          (item.id===selected) + '"' + (disabled()?' disabled':'') + '><span class="dress-option-art">' + art(slot,item.id) +
          (item.id===selected?mark:'') + '</span><strong>' + tr(item.name) + '</strong><small>' +
          (current()[slot]===item.id?tr('正在使用'):'') + '</small></button>').join('') + '</div><p class="dress-note">' +
          tr('其余装扮保持不变。') + '</p>' + footer(selected===current()[slot]?'正在使用':'使用此装扮','apply-part',selected!==current()[slot]);
    }
    function render(route=visible) {
      if(!isPage(route))return;
      const view=views.get(route); if(!view)return;
      if(gesture?.route===route)finishGesture(false);
      rendered.add(route);
      if(['appearance-joy','appearance-classic'].includes(route))themeBackdrop(view,theme(route.slice(11)));
      const focused=main.getRootNode().activeElement, focusKey=view.contains(focused)?focused?.getAttribute('data-dress-check'):null;
      let html='';
      if(!state)html='<p class="dress-note">' + tr(loading?'正在读取装扮…':connected?'暂时无法读取装扮':'连接已中断，重新连接后刷新。') + '</p>';
      else if(route==='appearance')html=home();
      else if(route==='appearance-current')html=currentPage();
      else if(['appearance-joy','appearance-classic'].includes(route))html=detail(route.slice(11));
      else html=single(route.slice(11));
      const feedback=pending?t(pending.kind==='undo'?'正在撤销…':'正在应用…'):message || (!connected?t('连接已中断，重新连接后刷新。'):'');
      html+='<div class="dress-feedback"><p class="dress-status" role="status" aria-live="polite"' + (failed?' data-error':'') + '>' + esc(feedback) +
        '</p><button type="button" class="dress-text" data-dress-action="reload"' + (connected&&!loading&&!ready&&!pending?'':' hidden') + '>' +
        tr('重新读取') + '</button><button type="button" class="dress-text" data-dress-action="undo"' + (state?.canUndo?'':' hidden') +
        (disabled()?' disabled':'') + '>' + tr('撤销上次装扮') + '</button></div>';
      if(!state)html+='<button type="button" class="row" data-go="splash"><span>' + tr('启动画面') + '</span>' + arrow + '</button>';
      view.innerHTML=html;
      if(focusKey)view.querySelector('[data-dress-check="' + focusKey + '"]')?.focus({preventScroll:true});
    }
    function renderVisited() { for(const route of rendered)render(route); }
    function setScene(id) {
      const index=scenes.findIndex(([key])=>key===id),view=views.get(visible);
      if(index<0||!view)return;
      scene=id;
      for(const button of view.querySelectorAll('[data-dress-action=scene]')) {
        const active=button.dataset.id===id;
        button.setAttribute('aria-pressed',String(active));button.tabIndex=active?0:-1;
      }
      for(const panel of view.querySelectorAll('[data-dress-scene]')) {
        const active=panel.dataset.dressScene===id;
        panel.setAttribute('aria-hidden',String(!active));panel.inert=!active;
      }
      const track=view.querySelector('.dress-scene-track');
      if(track)track.style.transform='translate3d(-' + index * 100 + '%,0,0)';
      const announcement=view.querySelector('.dress-scene-announcement');
      if(announcement)announcement.textContent=t(scenes[index][1]) + ' · ' + (index+1) + ' / 3';
    }
    function finishGesture(commit) {
      const drag=gesture;gesture=null;
      if(!drag)return false;
      drag.carousel.removeAttribute('data-dragging');
      if(drag.carousel.hasPointerCapture?.(drag.id))drag.carousel.releasePointerCapture(drag.id);
      let index=drag.index;
      if(commit&&drag.horizontal&&Math.abs(drag.dx)>=Math.max(30,drag.width*.16)) {
        index=Math.max(0,Math.min(scenes.length-1,index+(drag.dx<0?1:-1)));
      }
      if(drag.route===visible)setScene(scenes[index][0]);
      if(drag.horizontal)suppressClick={carousel:drag.carousel,until:performance.now()+350};
      return drag.horizontal;
    }
    function pointerDown(event) {
      if(gesture)finishGesture(false);
      const carousel=event.target.closest('.dress-carousel');
      if(!carousel||!main.contains(carousel)||!event.isPrimary||event.button!==0||
          carousel.closest('[data-dress-view]')?.dataset.dressView!==visible||
          event.target.closest('button,a,input')||event.clientX<=36||event.clientX>=innerWidth-36)return;
      gesture={id:event.pointerId,carousel,track:carousel.querySelector('.dress-scene-track'),route:visible,
        index:scenes.findIndex(([id])=>id===scene),width:carousel.clientWidth,x:event.clientX,y:event.clientY,dx:0,horizontal:false};
    }
    function pointerMove(event) {
      const drag=gesture;if(!drag||event.pointerId!==drag.id)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.horizontal) {
        if(Math.abs(dy)>7&&Math.abs(dy)>=Math.abs(dx)) { finishGesture(false);return; }
        if(Math.abs(dx)<8||Math.abs(dx)<Math.abs(dy)*1.4)return;
        drag.horizontal=true;drag.carousel.setAttribute('data-dragging','');
        drag.carousel.setPointerCapture(event.pointerId);
      }
      drag.dx=dx;
      const atEnd=drag.index===0&&dx>0||drag.index===scenes.length-1&&dx<0;
      drag.track.style.transform='translate3d(calc(-' + drag.index * 100 + '% + ' + (atEnd?dx*.18:dx) + 'px),0,0)';
      if(event.cancelable)event.preventDefault();event.stopPropagation();
    }
    function pointerUp(event) {
      if(!gesture||gesture.id!==event.pointerId)return;
      gesture.dx=event.clientX-gesture.x;
      if(finishGesture(true)) { if(event.cancelable)event.preventDefault();event.stopPropagation(); }
    }
    function pointerCancel(event) {
      // Touch capture first moves from the tapped child to the carousel.
      if(gesture?.id===event.pointerId&&(event.type!=='lostpointercapture'||event.target===gesture.carousel))finishGesture(false);
    }
    function keyDown(event) {
      const view=event.target.closest('[data-dress-view]');
      if(view?.dataset.dressView!==visible||!event.target.closest('.dress-carousel,.dress-scenes')||
          !['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const index=scenes.findIndex(([id])=>id===scene);
      const next=event.key==='Home'?0:event.key==='End'?scenes.length-1:
        Math.max(0,Math.min(scenes.length-1,index+(event.key==='ArrowRight'?1:-1)));
      finishGesture(false);setScene(scenes[next][0]);
      if(event.target.closest('.dress-scenes'))view.querySelector('[data-dress-action=scene][data-id=' + scene + ']')?.focus({preventScroll:true});
      event.preventDefault();event.stopPropagation();
    }
    function imageError(event) {
      if(!event.target.matches?.('.dress-custom-media'))return;
      event.target.hidden=true;
      const fallback=event.target.parentElement.querySelector('.dress-custom-unavailable');
      if(fallback)fallback.hidden=false;
    }
    function request() {
      if(!connected||loading||pending||ready||!isPage(visible))return;
      loading=true;failed=false;message='';render();
      clearTimeout(timer);timer=setTimeout(()=>{loading=false;message=t('暂时无法读取装扮');failed=true;render();},15000);
      try { post({type:'appearanceGet'}); } catch { disconnect(); }
    }
    function send(kind,selection) {
      if(disabled())return;
      const requestId='appearance-' + Date.now().toString(36) + '-' + (++sequence);
      pending={id:requestId,kind,selection};message='';failed=false;renderVisited();
      clearTimeout(timer);timer=setTimeout(()=>{pending=null;ready=false;failed=true;message=t('暂未收到确认，请重新读取当前装扮。');renderVisited();},15000);
      try { post(kind==='undo'?{type:'appearanceUndo',requestId}:{type:'appearanceApply',selection,requestId}); } catch { disconnect(); }
    }
    function click(event) {
      if(suppressClick&&performance.now()<suppressClick.until&&suppressClick.carousel.contains(event.target)) {
        event.preventDefault();event.stopImmediatePropagation();return;
      }
      const button=event.target.closest('button[data-dress-action]');
      if(!button||!main.contains(button)||button.disabled)return;
      const action=button.dataset.dressAction,id=button.dataset.id;
      if(action==='reload'){request();return;}
      if(action==='undo'){send('undo');return;}
      if(action==='current'){navigate('appearance-current');return;}
      if(action==='theme'&&theme(id)){navigate('appearance-' + id);return;}
      if(action==='item'){navigate(routeFor(id));return;}
      if(action==='tab'){category=id;}
      if(action==='scene'){finishGesture(false);setScene(id);return;}
      const themeId=visible?.slice(11);
      if(action==='all'&&checked[themeId])checked[themeId]=checked[themeId].size===5?new Set():new Set(slots.map(([slot])=>slot));
      if(action==='candidate'&&options(themeId).some(item=>item.id===id))candidates[themeId]=id;
      if(action==='apply-theme'&&theme(themeId)) {
        const selection={};for(const slot of checked[themeId])selection[slot]=theme(themeId).selection[slot];
        if(Object.keys(selection).length)send('apply',selection);return;
      }
      if(action==='apply-part'&&options(themeId).some(item=>item.id===candidates[themeId])){send('apply',{[themeId]:candidates[themeId]});return;}
      render();
    }
    function change(event) {
      const input=event.target;
      if(!input.matches('[data-dress-check]')||input.disabled||disabled())return;
      const set=checked[input.dataset.theme],slot=input.dataset.dressCheck;
      if(!set||!slots.some(([key])=>key===slot))return;
      if(input.checked)set.add(slot);else set.delete(slot);
      render();
    }
    function disconnect() {
      connected=false;ready=false;loading=false;pending=null;clearTimeout(timer);
      message=t('连接已中断，重新连接后刷新。');failed=true;renderVisited();
    }
    const onLanguage=()=>renderVisited();
    main.addEventListener('click',click);main.addEventListener('change',change);
    main.addEventListener('pointerdown',pointerDown);main.addEventListener('pointermove',pointerMove);
    main.addEventListener('pointerup',pointerUp);main.addEventListener('pointercancel',pointerCancel);
    main.addEventListener('lostpointercapture',pointerCancel);main.addEventListener('keydown',keyDown);
    main.addEventListener('error',imageError,true);
    window.addEventListener('sugar-language-changed',onLanguage);
    return {
      show(route) {
        const changed=route!==visible;if(changed)finishGesture(false);visible=isPage(route)?route:null;
        if(visible&&(changed||!rendered.has(visible)))render();
        queueMicrotask(request);
      },
      connect() { connected=true;ready=false;loading=false;pending=null;clearTimeout(timer);renderVisited();queueMicrotask(request); },
      disconnect,
      invalidate() { ready=false;if(isPage(visible))request(); },
      receive(reply) {
        if(!reply||disposed)return;
        const matches=pending&&reply.requestId===pending.id;
        if(!reply.appearance) {
          if(!reply.error || pending&&!matches)return;
          clearTimeout(timer);pending=null;loading=false;ready=false;
          failed=true;message=t(reply.error);renderVisited();return;
        }
        state=reply.appearance;ready=true;loading=false;
        if(!pending||matches)clearTimeout(timer);
        if(matches) {
          const accepted=!reply.error&&(!pending.selection||Object.entries(pending.selection).every(([slot,id])=>state.current?.[slot]===id));
          message=t(accepted?(pending.kind==='undo'?'已恢复之前的装扮':'装扮已更新'):(reply.error||'装扮未能更新，请重试。'));
          failed=!accepted;pending=null;
        } else if(!pending) { message=reply.error?t(reply.error):'';failed=Boolean(reply.error); }
        renderVisited();
      },
      dispose() {
        disposed=true;finishGesture(false);clearTimeout(timer);main.removeEventListener('click',click);main.removeEventListener('change',change);
        main.removeEventListener('pointerdown',pointerDown);main.removeEventListener('pointermove',pointerMove);
        main.removeEventListener('pointerup',pointerUp);main.removeEventListener('pointercancel',pointerCancel);
        main.removeEventListener('lostpointercapture',pointerCancel);main.removeEventListener('keydown',keyDown);
        main.removeEventListener('error',imageError,true);
        window.removeEventListener('sugar-language-changed',onLanguage);
        main.querySelectorAll('.dress-theme-backdrop').forEach(backdrop=>backdrop.remove());
      }
    };
  }
  window.SugarAppearanceSettings={controls,mount,isPage};
})();
