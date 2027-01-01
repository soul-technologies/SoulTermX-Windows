'use strict';
/** The only bridge between the window and the machine. Nothing else is exposed. */

const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r) return null;
  if (!r.ok) throw new Error(r.error || 'unknown error');
  return r.value;
}

contextBridge.exposeInMainWorld('soul', {
  info: () => call('app:info'),
  settings: {
    get: () => call('settings:get'),
    set: (patch) => call('settings:set', patch),
  },
  tools: {
    list: () => call('tools:list'),
    run: (name, args) => call('tools:run', name, args),
  },
  models: {
    state: () => call('models:state'),
    download: (id) => call('models:download', id),
    remove: (id) => call('models:remove', id),
    select: (id) => call('models:select', id),
    import: (id) => call('models:import', id),
  },
  llama: {
    status: () => call('llama:status'),
    start: (opts) => call('llama:start', opts),
    stop: () => call('llama:stop'),
    installRuntime: () => call('llama:installRuntime'),
  },
  agent: {
    ask: (text) => call('agent:ask', text),
    cancel: () => call('agent:cancel'),
    askLocal: (text) => call('agent:askLocal', text),
    confirm: (approved) => call('agent:confirm', approved),
    reset: () => call('agent:reset'),
    load: (history) => call('agent:load', history),
    escalate: (q) => call('agent:escalate', q),
  },
  conv: {
    list: () => call('conv:list'),
    get: (id) => call('conv:get', id),
    create: (title) => call('conv:create', title),
    append: (id, entry) => call('conv:append', id, entry),
    remove: (id) => call('conv:remove', id),
  },
  term: {
    start: (kind, cols, rows) => call('terminal:start', kind, cols, rows),
    write: (d) => call('terminal:write', d),
    resize: (c, r) => call('terminal:resize', c, r),
    status: () => call('terminal:status'),
  },
  programs: {
    list: () => call('programs:list'),
    launch: (target) => call('programs:launch', target),
    install: (id) => call('programs:install', id),
    add: (name, path) => call('programs:add', name, path),
    remove: (id) => call('programs:remove', id),
  },
  wsl: {
    state: () => call('wsl:state'),
    setup: () => call('wsl:setup'),
    cancel: () => call('wsl:cancel'),
    installWsl1: () => call('wsl:installWsl1'),
    switchTo2: () => call('wsl:switchTo2'),
  },
  debian: {
    installed: (id) => call('debian:installed', id),
    install: (id) => call('debian:install', id),
    cancel: () => call('debian:cancel'),
  },
  log: {
    list: (n) => call('log:list', n),
    clear: () => call('log:clear'),
  },
  updater: {
    check: () => call('updater:check'),
    download: (info) => call('updater:download', info),
    apply: (zip, version) => call('updater:apply', zip, version),
  },
  app: {
    openExternal: (u) => call('app:openExternal', u),
    openPath: (p) => call('app:openPath', p),
    chooseFolder: () => call('app:chooseFolder'),
    chooseFile: () => call('app:chooseFile'),
    quit: () => call('app:quit'),
    restart: () => call('app:restart'),
    restartWindows: (seconds) => call('app:restartWindows', seconds),
    cancelRestart: () => call('app:cancelRestart'),
  },
  onEvent: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('mind:event', listener);
    return () => ipcRenderer.removeListener('mind:event', listener);
  },
});
