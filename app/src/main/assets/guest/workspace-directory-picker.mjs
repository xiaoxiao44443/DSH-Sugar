// DSH's auto picker now owns both the Host service and the browser slots.
// Only supply the default directory for an omitted browse path.
export const inject = ['directoryPicker'];

export function apply(ctx) {
  const browse = ctx.directoryPicker.capability();
  if (browse.kind !== 'browse') return;
  ctx.effect(() => {
    const original = browse.list;
    const list = (path = '/workspace', signal) => original.call(browse, path, signal);
    browse.list = list;
    return () => { if (browse.list === list) browse.list = original; };
  }, 'Sugar workspace picker default');
}
