// DSH paints its plugin loader before the workspace, so first-contentful-paint
// alone would also release the cover while React is hydrating the boot screen.
(() => {
  const root = document.getElementById('root');
  if (!root) return document.readyState !== 'loading' && !!document.body;
  // On failure DSH keeps the boot container but replaces the spinner with the error.
  if (root.querySelector(':scope > [data-dsh-boot] [data-dsh-boot-spinner]')) return false;
  // Sugar's mobile shell can wrap the whole app in a display:contents element.
  // Measure the rendered contents, not the box of that transparent wrapper.
  const content = document.createRange();
  content.selectNodeContents(root);
  return content.getBoundingClientRect().height > 0;
})()
