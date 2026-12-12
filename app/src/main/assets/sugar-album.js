(() => {
  'use strict';
  window.SugarI18n.add({'相册': ['Album', 'アルバム']});
  const available = target => !!(target?.card?.isConnected && target.gate.current.canAcceptDrop);
  function open(current) {
    const target = current();
    if (!available(target)) return;
    // This private input only transports the user's confirmed content URIs. No library
    // metadata, paths or image bytes are exposed to the page while browsing.
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = target.imagesOnly ? 'application/x-sugar-photos' : 'application/x-sugar-album';
    input.onchange = () => {
      const files = Array.from(input.files || []);
      input.value = '';
      if (files.length && current() === target && available(target)) target.gate.current.intakeFiles(files);
    };
    document.activeElement?.blur?.();
    input.click();
  }
  function icon(React, size) {
    const h = React.createElement;
    return h('svg', {width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
      strokeWidth:1.8, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true},
      h('rect', {x:2.5, y:3, width:19, height:18, rx:4}),
      h('circle', {cx:15.8, cy:8.5, r:1.65}),
      h('path', {d:'m3 16 4.8-5a1.5 1.5 0 0 1 2.2 0l5 5 1.8-1.8a1.5 1.5 0 0 1 2.2 0l2.5 2.5'}));
  }
  window.SugarAlbum = {label: () => window.SugarI18n.text('相册'), icon, available, open};
})();
