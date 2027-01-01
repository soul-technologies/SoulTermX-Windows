'use strict';
/**
 * SoulTerm X for Windows - the main process.
 *
 * Everything that touches the machine lives here: the terminal, the tools, the model runtime and the
 * updater. The window is only a view: it asks, this side decides.
 */

const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Store } = require('./store');
const tools = require('./tools');
const { Llama } = require('./llama');
const { Models } = require('./models');
const { Agent } = require('./agent');
const { Terminal } = require('./terminal');
const { Updater } = require('./updater');
const { Programs } = require('./programs');
const { Conversations } = require('./conversations');

const VERSION = require('../../package.json').version;
const dataDir = app.getPath('userData');
const modelsDir = path.join(dataDir, 'models');

let win = null;
let store = null;
let llama = null;
let models = null;
let agent = null;
let terminal = null;
let updater = null;
let programs = null;
let convs = null;
let pendingConfirm = null;
const actionLog = [];

function logEntry(entry) {
  const row = Object.assign({ at: new Date().toISOString() }, entry);
  actionLog.push(row);
  if (actionLog.length > 500) actionLog.shift();
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.appendFileSync(path.join(dataDir, 'actions.jsonl'), JSON.stringify(row) + '\n');
  } catch (_) { /* logging must never break the app */ }
}

function send(event) {
  if (win && !win.isDestroyed()) win.webContents.send('mind:event', event);
}

function boot() {
  store = new Store(dataDir);
  llama = new Llama({ root: dataDir, onStatus: (s) => send({ type: 'status', text: s.message, phase: s.phase }) });
  models = new Models({
    dir: modelsDir,
    store,
    onProgress: (p) => send({ type: 'modelProgress', progress: p }),
  });
  agent = new Agent({
    llama,
    tools,
    store,
    models,
    log: logEntry,
    onEvent: send,
    confirm: (req) => new Promise((resolve) => {
      pendingConfirm = { req, resolve };
      send({ type: 'confirm', request: req });
    }),
  });
  convs = new Conversations(path.join(dataDir, 'conversations'));
  programs = new Programs({
    store,
    onLog: logEntry,
    onProgress: (p) => send({ type: 'installProgress', progress: p }),
  });
  tools.setLauncher((target) => programs.launch(target));
  tools.setInstaller((id) => programs.install(id));
  tools.setWslSetup(() => wslSetupRun());
  terminal = new Terminal({
    onData: (d) => send({ type: 'terminal', data: d }),
    onExit: (e) => send({ type: 'terminalExit', info: e }),
  });
  updater = new Updater({
    version: VERSION,
    store,
    dataDir,
    appDir: path.dirname(app.getPath('exe')),
    onProgress: (p) => send({ type: 'updateProgress', progress: p }),
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0b0f14',
    show: false,
    title: 'SoulTerm X',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  if (process.env.SOUL_SMOKE) {
    const walk = require('../../tests/walkthrough');
    win.webContents.once('did-finish-load', () => {
      walk({ getWin: () => win, outDir: process.env.SOUL_SMOKE_DIR })
        .then((r) => { console.log('SMOKE_OK ' + JSON.stringify({ shots: r.shots.length, tools: r.tools, calc: r.calc })); app.exit(0); })
        .catch((e) => { console.error('SMOKE_FAIL ' + (e && e.stack ? e.stack : e)); app.exit(2); });
    });
  }
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  boot();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  try { if (terminal) terminal.stop(); } catch (_) { /* already gone */ }
  try { if (llama) llama.stop(); } catch (_) { /* already gone */ }
});

app.on('window-all-closed', () => {
  if (terminal) terminal.stop();
  if (llama) llama.stop();
  if (process.platform !== 'darwin') app.quit();
});

/* ---------------------------------------------------------------- WSL */

async function wslState() {
  if (process.platform !== 'win32') return { available: false, distros: [], debian: false, build: 0, reason: 'not-windows' };
  const b = await tools.runShell('[System.Environment]::OSVersion.Version.Build', { shell: 'powershell', timeout: 20000 });
  const build = parseInt(String(b.out).replace(/\D+/g, ''), 10) || 0;
  const r = await tools.runShell('wsl.exe -l -v', { shell: 'powershell', timeout: 20000 });
  const lines = String(r.out).replace(/\0/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const distros = lines.slice(1).map((l) => l.split(/\s+/)[0]).filter((d) => d && !/^(name|state|version)$/i.test(d));
  const listed = lines.join(' ');
  return {
    available: r.code === 0,
    distros,
    debian: distros.some((d) => /debian/i.test(d)) || /debian/i.test(listed),
    build,
    needsInstall: build > 0 && build < 19041,
    raw: String(r.out).slice(0, 400),
  };
}

/**
 * Turn on WSL and install Debian. Windows requires administrator rights and one restart; the app
 * asks Windows for the elevation, waits, and then tells him the truth about the restart. It never
 * restarts the machine itself.
 */
async function wslSetupRun() {
  const before = await wslState();
  if (before.debian) {
    return { ok: true, text: 'Debian is already installed on this machine', state: before, restart: false };
  }
  let command;
  if (before.build && before.build >= 19041) {
    command = "Start-Process -FilePath wsl.exe -ArgumentList '--install','-d','Debian','--no-launch' -Verb RunAs -Wait -PassThru | Select-Object -ExpandProperty ExitCode";
  } else {
    command = "Start-Process -FilePath dism.exe -ArgumentList '/online','/enable-feature','/featurename:Microsoft-Windows-Subsystem-Linux','/all','/norestart' -Verb RunAs -Wait -PassThru | Select-Object -ExpandProperty ExitCode";
  }
  const r = await tools.runShell(command, { shell: 'powershell', timeout: 20 * 60 * 1000 });
  const out = String(r.out || '');
  const declined = /canceled by the user|cancelled by the user|operation was canceled|Access is denied|The operation was canceled/i.test(out);
  store.set('wslSetupAt', new Date().toISOString());
  const state = await wslState();
  if (declined) {
    return { ok: false, declined: true, restart: false, state, text: 'Windows asked for administrator rights and the answer was no, so nothing was changed.' };
  }
  if (r.code !== 0) {
    return { ok: false, restart: false, state, text: 'Windows answered with an error: ' + out.slice(-400) };
  }
  store.set('wslRestartPending', true);
  return {
    ok: true,
    restart: true,
    state,
    text: 'WSL and Debian are set up. Windows needs one restart before Debian can start: restart Windows yourself, then open this app again and the Debian state will be here.',
  };
}

/* ---------------------------------------------------------------- IPC */

const handle = (channel, fn) => ipcMain.handle(channel, async (_e, ...args) => {
  try {
    return { ok: true, value: await fn(...args) };
  } catch (e) {
    return { ok: false, error: (e && e.message) ? e.message : String(e) };
  }
});

handle('app:info', async () => ({
  version: VERSION,
  platform: process.platform,
  arch: process.arch,
  electron: process.versions.electron,
  node: process.versions.node,
  dataDir,
  modelsDir,
  hostname: os.hostname(),
  cpus: os.cpus().length,
  ramGb: Math.round(os.totalmem() / 1e9 * 10) / 10,
  freeRamGb: Math.round(os.freemem() / 1e9 * 10) / 10,
  wsl: await tools.wslAvailable(),
  terminalMode: terminal.mode,
  user: os.userInfo().username,
}));

handle('settings:get', async () => store.get());
handle('settings:set', async (patch) => {
  store.set(patch);
  return store.get();
});

handle('tools:list', async () => tools.TOOLS.map((t) => ({
  name: t.name,
  category: t.category,
  categoryEn: tools.CATEGORIES[t.category].en,
  categoryAr: tools.CATEGORIES[t.category].ar,
  titleEn: t.titleEn,
  titleAr: t.titleAr,
  desc: t.desc,
  params: t.params,
  writes: !!t.writes,
  danger: t.danger || '',
  example: t.example || {},
  needs: t.needs || '',
  enabled: agent.toolEnabled()(t.name),
})));

handle('tools:run', async (name, args) => {
  const verdict = tools.verdictFor(name, args || {});
  // This path exists for the app's own tests. Outside a test run it may only read: anything that
  // changes the machine or leaves it goes through the agent and its approval card.
  const testMode = !!process.env.SOUL_SMOKE;
  if (!testMode && verdict !== 'read_only') {
    throw new Error('this tool changes the machine, so it only runs through the mind and its approval card');
  }
  const out = await tools.execute(name, args || {}, agent.toolEnabled());
  logEntry({ tool: name, args, ok: out.ok, note: out.text.slice(0, 400), verdict, manual: true });
  return out;
});

handle('models:state', async () => models.state());
handle('models:download', async (id) => {
  try {
    return await models.download(id);
  } catch (e) {
    const ar = store.get('lang', 'ar') === 'ar';
    const msg = String(e && e.message ? e.message : e);
    if (/not a GGUF|not a model/i.test(msg) && ar) throw new Error('الملف اللي نزل مش موديل GGUF، فاتمسح. جرّب تاني.');
    if (/not enough space/i.test(msg) && ar) throw new Error(msg.replace('not enough space: this model needs', 'مفيش مساحة كفاية: الموديل محتاج').replace('GB free, and there are', 'جيجا فاضية، والموجود').replace('GB', 'جيجا'));
    throw new Error(msg);
  }
});
handle('models:remove', async (id) => models.remove(id));
handle('models:import', async (id) => {
  const r = await dialog.showOpenDialog(win, {
    title: store.get('lang', 'ar') === 'ar' ? 'اختار ملف موديل GGUF' : 'Choose a GGUF model file',
    properties: ['openFile'],
    filters: [{ name: 'GGUF', extensions: ['gguf'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  return models.importFile(id, r.filePaths[0]);
});

handle('models:select', async (id) => {
  models.select(id);
  return models.state();
});

handle('llama:status', async () => llama.status());
handle('llama:start', async (opts) => {
  const m = models.selectedModel();
  if (!m) {
    throw new Error(store.get('lang', 'ar') === 'ar'
      ? 'مفيش موديل متثبت لسه. افتح الموديلات ونزّل واحد الأول.'
      : 'no model is installed yet. Open Models and install one first.');
  }
  if (!llama.installed()) await llama.installRuntime();
  await llama.start(models.pathOf(m), {
    ctx: (opts && opts.ctx) || store.get('ctx', 4096),
    threads: store.get('threads', 0) || undefined,
  });
  return llama.status();
});
handle('llama:stop', async () => {
  await llama.stop();
  return llama.status();
});
handle('llama:installRuntime', async () => {
  await llama.installRuntime();
  return llama.status();
});

handle('agent:ask', async (text) => agent.ask(String(text || '')));
handle('agent:load', async (history) => {
  agent.history = Array.isArray(history)
    ? history.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').slice(-12)
    : [];
  return true;
});
handle('conv:list', async () => convs.list());
handle('conv:get', async (id) => convs.read(String(id || '')));
handle('conv:create', async (title) => convs.create(title));
handle('conv:append', async (id, entry) => convs.append(String(id || ''), entry || {}));
handle('conv:remove', async (id) => convs.remove(String(id || '')));
handle('agent:askLocal', async (text) => agent.ask(String(text || ''), { forceLocal: true }));
handle('agent:cancel', async () => {
  agent.cancel();
  if (pendingConfirm) {
    const { resolve } = pendingConfirm;
    pendingConfirm = null;
    resolve(false);
  }
  return true;
});
handle('agent:confirm', async (approved) => {
  if (pendingConfirm) {
    const { resolve } = pendingConfirm;
    pendingConfirm = null;
    resolve(!!approved);
  }
  return true;
});
handle('agent:reset', async () => {
  agent.reset();
  return true;
});
handle('agent:escalate', async (question) => agent.escalate(question));

handle('terminal:start', async (kind, cols, rows) => terminal.start(kind, cols, rows));
handle('terminal:write', async (data) => terminal.write(data));
handle('terminal:resize', async (cols, rows) => { terminal.resize(cols, rows); return true; });
handle('terminal:status', async () => terminal.status());

handle('programs:list', async (opts) => programs.list(opts || {}));
handle('programs:launch', async (target) => {
  const r = await programs.launch(target);
  return r;
});
handle('programs:install', async (id) => programs.install(String(id || '')));
handle('wsl:state', async () => wslState());
handle('wsl:setup', async () => wslSetupRun());
handle('programs:add', async (name, programPath) => programs.addProgram(name, programPath));
handle('programs:remove', async (id) => programs.removeProgram(id));

handle('log:list', async (limit) => actionLog.slice(-(limit || 200)).reverse());
handle('log:clear', async () => { actionLog.length = 0; return true; });

handle('updater:check', async () => updater.check());
handle('updater:download', async (info) => updater.downloadLatest(info));
handle('updater:apply', async (zip, version) => updater.apply(zip, version));
handle('app:openExternal', async (url) => { await shell.openExternal(String(url)); return true; });
handle('app:openPath', async (p) => { shell.showItemInFolder(String(p)); return true; });
handle('app:chooseFile', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Programs', extensions: ['exe', 'bat', 'cmd', 'lnk'] }] });
  return r.canceled ? '' : r.filePaths[0];
});
handle('app:chooseFolder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? '' : r.filePaths[0];
});
handle('app:quit', async () => { app.quit(); return true; });
handle('app:restart', async () => { app.relaunch(); app.exit(0); return true; });
handle('app:restartWindows', async (seconds) => {
  if (process.platform !== 'win32') throw new Error('this machine is not Windows');
  const wait = Math.max(30, Math.min(300, parseInt(seconds, 10) || 60));
  const r = await tools.runShell('shutdown.exe /r /t ' + wait + ' /c "SoulTerm X: restart to finish the Debian setup"', { shell: 'cmd', timeout: 20000 });
  return { ok: r.code === 0, seconds: wait, out: String(r.out).slice(0, 300) };
});
handle('app:cancelRestart', async () => {
  if (process.platform !== 'win32') throw new Error('this machine is not Windows');
  const r = await tools.runShell('shutdown.exe /a', { shell: 'cmd', timeout: 20000 });
  return { ok: r.code === 0, out: String(r.out).slice(0, 300) };
});
