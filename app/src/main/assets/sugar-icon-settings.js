(() => {
  'use strict';
  window.SugarI18n?.add({
    '应用图标': ['App icon', 'アプリアイコン'],
    '抱抱糖': ['Sugar Hug', 'ハグシュガー'],
    '经典糖': ['Classic Sugar', 'クラシックシュガー'],
    '图标预览': ['Icon preview', 'アイコンのプレビュー'],
    '选择图标': ['Choose an icon', 'アイコンを選択'],
    '正在使用': ['In use', '使用中'],
    '默认': ['Default', 'デフォルト'],
    '使用此图标': ['Use this icon', 'このアイコンを使う'],
    '正在更换…': ['Changing…', '変更中…'],
    '图标已更换': ['Icon changed', 'アイコンを変更しました'],
    '更换图标失败，请重试。': ['Could not change the icon. Try again.', 'アイコンを変更できませんでした。もう一度お試しください。'],
    '选择后预览，应用后更换桌面图标。': ['Preview your choice, then apply it to the home screen.', '選択したアイコンを確認してから、ホーム画面に適用できます。'],
    '桌面可能需要一点时间刷新。': ['Your launcher may take a moment to refresh.', 'ホーム画面への反映には少し時間がかかる場合があります。']
  });
  const t = value => window.SugarI18n?.text(value) ?? value;
  const controls = `<style>
    .app-icon-controls { border:0; margin:0; padding:0; min-width:0 }
    .app-icon-intro,.app-icon-hint { margin:0; color:var(--dim); font-size:13px; line-height:1.6 }
    .app-icon-preview { display:flex; align-items:center; gap:22px; margin:20px 0 26px;
      padding:22px; border:1px solid var(--line); border-radius:20px; background:var(--tray) }
    .app-icon-preview img { width:104px; height:104px; object-fit:contain; flex:none }
    .app-icon-preview small { display:block; color:var(--dim); font-size:12px; margin-bottom:6px }
    .app-icon-preview strong { display:block; font-size:21px; font-weight:600; overflow-wrap:anywhere }
    .app-icon-current { display:block; min-height:20px; margin-top:5px; color:var(--dim); font-size:12px }
    .app-icon-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; margin:0 0 22px }
    .app-icon-option { position:relative; display:flex; flex-direction:column; align-items:center;
      gap:9px; min-width:0; padding:15px 5px 12px; border:1px solid var(--line); border-radius:16px;
      background:var(--paper); color:var(--ink); text-align:center; font-size:13px }
    .app-icon-option[aria-pressed=true] { border:2px solid var(--ink); padding:14px 4px 11px; background:var(--tray) }
    .app-icon-option[aria-pressed=true]::after { content:'✓'; position:absolute; right:7px; top:7px;
      display:grid; place-items:center; width:19px; height:19px; border-radius:50%;
      background:var(--ink); color:var(--paper); font-size:12px; line-height:1 }
    .app-icon-option img { width:clamp(42px,15vw,72px); height:clamp(42px,15vw,72px); object-fit:contain }
    .app-icon-option strong { font:inherit; font-weight:550; overflow-wrap:anywhere }
    .app-icon-option small { min-height:16px; color:var(--dim); font-size:11px }
    .app-icon-apply { width:100%; min-height:48px; padding:10px 16px; border-radius:14px;
      color:var(--paper); background:var(--ink); font-weight:600 }
    .app-icon-apply:disabled { opacity:.45; cursor:default }
    .app-icon-hint { margin-top:12px; text-align:center }
    .app-icon-status { min-height:21px; margin:10px 0 0; font-size:13px; text-align:center; overflow-wrap:anywhere }
    .app-icon-status[data-error] { color:var(--ink); font-weight:550 }
    @media(max-width:350px) { .app-icon-preview { gap:14px; padding:16px }
      .app-icon-preview img { width:80px; height:80px } .app-icon-grid { gap:7px } }
  </style><fieldset class="app-icon-controls" disabled aria-label="应用图标">
    <p class="app-icon-intro">选择后预览，应用后更换桌面图标。</p>
    <div class="app-icon-preview"><img data-icon-preview alt="" hidden>
      <div><small>图标预览</small><strong data-icon-name></strong><span class="app-icon-current" data-icon-current></span></div>
    </div>
    <h2>选择图标</h2><div class="app-icon-grid" role="group" aria-label="选择图标"></div>
    <button type="button" class="app-icon-apply">使用此图标</button>
    <p class="app-icon-hint">桌面可能需要一点时间刷新。</p>
    <p class="app-icon-status" role="status" aria-live="polite"></p>
  </fieldset>`;

  function mount(pane, initial, post, connected) {
    const find = selector => pane.querySelector(selector);
    const fields = find('.app-icon-controls'), gallery = find('.app-icon-grid');
    const preview = find('[data-icon-preview]'), name = find('[data-icon-name]');
    const current = find('[data-icon-current]'), apply = find('.app-icon-apply'), status = find('.app-icon-status');
    const cards = new Map();
    let state = initial, candidate = initial?.selected, pending = null, message = '', failed = false;
    function options() { return Array.isArray(state?.options) ? state.options : []; }
    function render() {
      const choices = options();
      if (!choices.some(option => option.id === candidate)) candidate = state?.selected;
      const selected = choices.find(option => option.id === candidate);
      fields.disabled = !connected || !selected || pending !== null;
      for (const [id, card] of cards) if (!choices.some(option => option.id === id)) {
        card.remove(); cards.delete(id);
      }
      for (const option of choices) {
        let button = cards.get(option.id);
        if (!button) {
          button = document.createElement('button'); button.type = 'button';
          button.className = 'app-icon-option'; button.dataset.appIcon = option.id;
          const img = document.createElement('img'); img.alt = ''; img.draggable = false;
          button.append(img, document.createElement('strong'), document.createElement('small'));
          gallery.append(button); cards.set(option.id, button);
        }
        button.querySelector('img').src = option.icon;
        button.querySelector('strong').textContent = t(option.name);
        button.querySelector('small').textContent = option.id === state.selected ? t('正在使用') :
          option.id === 'default' ? t('默认') : '';
        button.setAttribute('aria-pressed', String(option.id === candidate));
        button.setAttribute('aria-label', t(option.name) + (option.id === state.selected ? ' · ' + t('正在使用') : ''));
      }
      preview.hidden = !selected;
      if (selected) preview.src = selected.icon;
      name.textContent = selected ? t(selected.name) : '';
      current.textContent = selected && candidate === state.selected ? t('正在使用') : '';
      apply.disabled = !connected || !selected || pending !== null || candidate === state.selected;
      apply.textContent = t(pending !== null ? '正在更换…' : candidate === state?.selected ? '正在使用' : '使用此图标');
      status.textContent = t(message);
      status.toggleAttribute('data-error', failed);
    }
    function click(event) {
      const button = event.target.closest('button');
      if (!button || fields.disabled) return;
      if (button.dataset.appIcon && options().some(option => option.id === button.dataset.appIcon)) {
        candidate = button.dataset.appIcon;
        message = ''; failed = false;
        render();
      } else if (button === apply && !apply.disabled) {
        pending = candidate;
        message = ''; failed = false;
        render();
        post({type:'appIconSelect',id:candidate});
      }
    }
    pane.addEventListener('click', click);
    window.addEventListener('sugar-language-changed', render);
    render();
    return {
      connect() { connected = true; render(); },
      receive(reply) {
        if (!reply?.appIcons) return;
        const requested = pending;
        state = reply.appIcons;
        pending = null;
        failed = Boolean(reply.error) || requested !== null && state.selected !== requested;
        message = failed ? reply.error || '更换图标失败，请重试。' : requested !== null ? '图标已更换' : '';
        if (!failed && requested !== null) candidate = state.selected;
        render();
      },
      dispose() {
        pane.removeEventListener('click', click);
        window.removeEventListener('sugar-language-changed', render);
      }
    };
  }
  window.SugarIconSettings = {controls,mount};
})();
