#!/usr/bin/node
// Limit the XDG defaults to pnpm. Keep the real HOME for .npmrc and other user settings.
const home = process.env.SUGAR_PACKAGE_HOME;
if (home) {
  process.env.XDG_CACHE_HOME ||= home + '/.cache';
  process.env.XDG_DATA_HOME ||= home + '/.local/share';
  process.env.XDG_STATE_HOME ||= home + '/.local/state';
}
process.env.npm_config_update_notifier ??= process.env.NPM_CONFIG_UPDATE_NOTIFIER ?? 'false';
require('@PNPM_ROOT@/bin/pnpm.cjs');
