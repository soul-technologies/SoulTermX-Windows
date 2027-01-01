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
const { spawn } = require('child_process');

const { Store } = require('./store');
const tools = require('./tools');
const { interpretWsl, parseVmPlatform, parseVt, deriveBlocker } = require('./wslparse');
const { Llama } = require('./llama');
const { Models } = require('./models');
const { Agent } = require('./agent');
const { Terminal } = require('./terminal');
const { Updater } = require('./updater');
const { Programs } = require('./programs');
const { DEBIAN_TOOLS, debianFind } = require('./catalog');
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
let debianChild = null;
let debianRunning = null;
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
  tools.setDebianInstaller((id) => debianInstall(id));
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
    // In smoke mode the renderer's own errors are printed: a silent renderer failure is what a smoke
    // test must never hide.
    win.webContents.on('console-message', (e, level, message) => {
      const msg = (e && e.message) || message;
      if (msg) console.log('RENDERER ' + msg);
    });
    const walk = require('../../tests/walkthrough');
    win.webContents.once('did-finish-load', () => {
      walk({ getWin: () => win, outDir: process.env.SOUL_SMOKE_DIR })
        .then((r) => {
          // Stop the pty and the model before exiting: leaving them to the process teardown made the
          // smoke run die on a native error after it had already passed.
          try { if (terminal) terminal.stop(); } catch (_) { /* already gone */ }
          try { if (llama) llama.stop(); } catch (_) { /* already gone */ }
          console.log('SMOKE_OK ' + JSON.stringify({ shots: r.shots.length, tools: r.tools, calc: r.calc }));
          setTimeout(() => app.exit(0), 300);
        })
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

/** Command output is evidence, never a sentence: strip the control codes and keep it for the detail box. */
function cleanOut(text, max) {
  return String(text || '')
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\r/g, '')
    .split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim()).join('\n')
    .trim()
    .slice(-(max || 900));
}

/** What Windows says a virtual machine needs. Reads without administrator rights; null = unreadable. */
async function readVirtualization(base) {
  if (base.vmPlatform !== null && base.vtEnabled !== null) return;
  const vmp = await tools.runShell("Get-CimInstance Win32_OptionalFeature -Filter \"Name='VirtualMachinePlatform'\" | Select-Object -ExpandProperty InstallState", { shell: 'powershell', timeout: 20000 });
  base.vmPlatform = parseVmPlatform(vmp.out);
  const vt = await tools.runShell('(Get-CimInstance Win32_Processor | Select-Object -First 1).VirtualizationFirmwareEnabled', { shell: 'powershell', timeout: 20000 });
  base.vtEnabled = parseVt(vt.out);
  const hv = await tools.runShell('(Get-CimInstance Win32_ComputerSystem).HypervisorPresent', { shell: 'powershell', timeout: 20000 });
  base.hypervisor = parseVt(hv.out);
}

async function wslState() {
  const base = {
    windows: process.platform === 'win32',
    build: 0,
    enabled: false,
    needsRestart: false,
    defaultVersion: 0,
    distros: [],
    debian: false,
    emptyDistros: false,
    debianRuns: null,
    blocker: '',
    blockerCommand: '',
    vmPlatform: null,
    vtEnabled: null,
    hypervisor: null,
    debianVersion: '',
    wsl1: false,
    virtualizationProven: false,
    error: '',
    detail: '',
    setupPending: !!store.get('wslRestartPending', false),
    debianIncomplete: (store.get('debianIncomplete', []) || []).map((id) => {
      const t = debianFind(id);
      return { id, name: t ? t.name : id, nameAr: t ? t.nameAr : id };
    }),
  };
  if (!base.windows) { base.error = 'not-windows'; return base; }
  const b = await tools.runShell('[System.Environment]::OSVersion.Version.Build', { shell: 'powershell', timeout: 20000 });
  base.build = parseInt(String(b.out).replace(/\D+/g, ''), 10) || 0;

  const status = await tools.runShell('wsl.exe --status', { shell: 'powershell', timeout: 25000 });
  const sOut = cleanOut(status.out, 800);
  const list = await tools.runShell('wsl.exe -l -v', { shell: 'powershell', timeout: 25000 });
  const lOut = cleanOut(list.out, 800);
  // What WSL answered decides the verdict, not its exit code: see wslparse.js.
  const read = interpretWsl({ statusCode: status.code, statusOut: sOut, listCode: list.code, listOut: lOut });
  base.enabled = read.enabled;
  base.defaultVersion = read.defaultVersion;
  base.distros = read.distros;
  base.emptyDistros = read.enabled && read.distros.length === 0;
  base.error = read.error;
  const hasTable = /NAME\s+STATE\s+VERSION/i.test(lOut);
  const debianDistro = base.distros.find((d) => /debian/i.test(d.name)) || null;
  base.debian = !!debianDistro;
  base.debianVersion = debianDistro ? String(debianDistro.version || '') : '';
  base.wsl1 = base.debian && base.debianVersion === '1';
  if (base.debian && base.setupPending) { store.set('wslRestartPending', false); base.setupPending = false; }
  // A registered distribution is not a working one: on this machine Debian installed and then failed to
  // boot because Windows had no virtual machine to give it. Only a real run answers that.
  if (base.debian) {
    const distro = (base.distros.find((d) => /debian/i.test(d.name)) || {}).name;
    const probe = await runWslCommand(['-d', distro, '-e', '/bin/echo', 'ok'], 60000);
    if (probe.code === 0) {
      base.debianRuns = true;
    } else if (probe.code === 124) {
      base.debianRuns = null;
      base.probeDetail = probe.out;
    } else {
      base.debianRuns = false;
      base.probeDetail = probe.out;
      await readVirtualization(base);
      base.blocker = deriveBlocker({ vmPlatform: base.vmPlatform, vtEnabled: base.vtEnabled, hypervisor: base.hypervisor, failure: probe.out });
      base.blockerCommand = base.blocker === 'vm-platform' || base.blocker === 'both' ? 'wsl.exe --install --no-distribution' : '';
    }
    // On WSL1 the flags decide whether the switch to WSL2 can be offered at all, so they are read there
    // too, not only when something already failed.
    if (base.wsl1) await readVirtualization(base);
  }
  // The detail box keeps both real answers, whatever their exit codes: that is the evidence behind the line.
  // Only claim virtualization is available when Windows says both pieces are on.
  base.virtualizationProven = base.vmPlatform === true && base.vtEnabled === true;
  base.detail = cleanOut([sOut, hasTable ? '' : lOut, base.probeDetail || ''].filter(Boolean).join('\n'), 1200);
  return base;
}

let wslProc = null;

/** Run wsl.exe directly (no shell in the way) so the child can be stopped and its exit code is real. */
function runWslCommand(args, timeout) {
  return new Promise((resolve) => {
    const child = spawn('wsl.exe', args, { windowsHide: true });
    wslProc = child;
    let out = '';
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (wslProc === child) wslProc = null;
      resolve({ code, out: cleanOut(out, 1200) });
    };
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } finish(124); }, timeout);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (e) => { out += String(e && e.message ? e.message : e); finish(127); });
    child.on('close', (c) => finish(c == null ? 0 : c));
  });
}

/**
 * Turn on WSL and install Debian. Windows requires administrator rights and one restart; the app
 * asks Windows for the elevation, waits, and then tells him the truth about the restart. It never
 * restarts the machine itself.
 */
async function wslSetupRun() {
  const before = await wslState();
  if (before.debian) {
    // Installing again would download the same distribution and fail the same way: the blocker is in
    // Windows, not in the download.
    if (before.debianRuns === false) {
      return { ok: false, code: 'blocked', blocker: before.blocker, restart: false, state: before, detail: before.detail, command: before.blockerCommand };
    }
    return { ok: true, code: 'already', restart: false, state: before, detail: '' };
  }
  let detail = '';

  // WSL is already on: installing a distribution needs no administrator rights, so there is no UAC
  // prompt to miss and nothing to enable. This is his machine's state, and it is the path that must work.
  if (before.enabled) {
    const first = await runWslCommand(['--install', '-d', 'Debian', '--no-launch'], 25 * 60 * 1000);
    detail = first.out;
    let after = await wslState();
    if (after.debian && after.debianRuns !== false) return { ok: true, code: 'ready', restart: false, state: after, detail };
    if (after.debian && after.debianRuns === false) {
      return { ok: false, code: 'blocked', blocker: after.blocker, restart: false, state: after, detail: cleanOut(detail + '\n' + (after.probeDetail || ''), 1200), command: after.blockerCommand };
    }
    if (first.code === 124) return { ok: false, code: 'cancelled', restart: false, state: after, detail };
    // Older inbox wsl.exe has no --no-launch: ask again the plain way rather than stopping.
    if (/unknown|unrecognized|invalid|not a valid|Invalid command line option|--no-launch/i.test(detail)) {
      const second = await runWslCommand(['--install', '-d', 'Debian'], 25 * 60 * 1000);
      detail = cleanOut(detail + '\n' + second.out, 1200);
      after = await wslState();
      if (after.debian && after.debianRuns !== false) return { ok: true, code: 'ready', restart: false, state: after, detail };
      if (after.debian && after.debianRuns === false) {
        return { ok: false, code: 'blocked', blocker: after.blocker, restart: false, state: after, detail: cleanOut(detail + '\n' + (after.probeDetail || ''), 1200), command: after.blockerCommand };
      }
      if (second.code === 124) return { ok: false, code: 'cancelled', restart: false, state: after, detail };
    }
    if (/restart|reboot/i.test(detail)) {
      store.set('wslRestartPending', true);
      return { ok: true, code: 'restart-needed', restart: true, state: after, detail };
    }
    return { ok: false, code: 'failed', restart: false, state: after, detail, command: 'wsl --install -d Debian' };
  }

  // WSL is off: this genuinely needs administrator rights, so Windows must ask.
  const elevate = before.build && before.build >= 19041
    ? "Start-Process -FilePath wsl.exe -ArgumentList '--install','-d','Debian','--no-launch' -Verb RunAs -Wait -PassThru | Select-Object -ExpandProperty ExitCode"
    : "Start-Process -FilePath dism.exe -ArgumentList '/online','/enable-feature','/featurename:Microsoft-Windows-Subsystem-Linux','/all','/norestart' -Verb RunAs -Wait -PassThru | Select-Object -ExpandProperty ExitCode";
  const r = await tools.runShell(elevate, { shell: 'powershell', timeout: 20 * 60 * 1000 });
  const out = String(r.out || '');
  detail = cleanOut(out, 1200);
  store.set('wslSetupAt', new Date().toISOString());
  const state = await wslState();
  if (/canceled by the user|cancelled by the user|operation was canceled|The operation was canceled|Access is denied/i.test(out)) {
    return { ok: false, code: 'declined', restart: false, state, detail };
  }
  if (r.code !== 0) {
    // The launch itself usually fails here (no prompt, policy, no interactive desktop). Say so and hand
    // him the exact command instead of redrawing the state as if nothing had happened.
    return { ok: false, code: 'manual', restart: false, state, detail, command: 'wsl --install -d Debian' };
  }
  store.set('wslRestartPending', true);
  if (state.debian) return { ok: true, code: 'ready', restart: true, state, detail };
  return { ok: true, code: 'restart-needed', restart: true, state, detail };
}

/* ---------------------------------------------------------------- Debian-side tools */

function wslRoot(command, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('wsl.exe', ['-d', 'Debian', '-u', 'root', '-e', 'bash', '-lc', command], { windowsHide: true });
    debianChild = child;
    let out = '';
    let done = false;
    const finish = (code, extra) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      debianChild = null;
      resolve({ code, out: out + (extra || '') });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* gone */ }
      finish(124, '\n[stopped after ' + Math.round(timeoutMs / 60000) + ' minutes]');
    }, timeoutMs);
    const keep = (d) => {
      const text = d.toString().replace(/\0/g, '');
      out += text;
      if (out.length > 30000) out = out.slice(-30000);
      send({ type: 'debianProgress', progress: { phase: 'output', line: text.slice(-400) } });
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (e) => finish(127, String(e.message)));
    child.on('close', (code) => finish(code == null ? 0 : code));
  });
}

async function debianInstalled(id) {
  const t = debianFind(id);
  if (!t) return false;
  const r = await tools.runShell('wsl.exe -d Debian -u root -e bash -lc "command -v ' + t.check + '"', { shell: 'powershell', timeout: 25000 });
  return r.code === 0 && String(r.out).trim().length > 0;
}

async function debianInstall(id) {
  const t = debianFind(id);
  if (!t) throw new Error('that tool is not in the Debian list');
  if (debianRunning) throw new Error('another Debian install is running: ' + debianRunning);
  const st = await wslState();
  if (!st.debian) throw new Error('Debian is not installed yet, so there is nowhere to install this');
  debianRunning = id;
  const started = Date.now();
  send({ type: 'debianProgress', progress: { phase: 'start', id, name: t.name } });
  let out = '';
  let ok = true;
  for (let i = 0; i < t.steps.length; i += 1) {
    send({ type: 'debianProgress', progress: { phase: 'step', id, step: i + 1, steps: t.steps.length, command: t.steps[i] } });
    const r = await wslRoot(t.steps[i], 30 * 60 * 1000);
    out += '\n$ ' + t.steps[i] + '\n' + r.out;
    if (r.code !== 0) { ok = false; break; }
  }
  debianRunning = null;
  const ms = Date.now() - started;
  const done = ok ? await debianInstalled(id) : false;
  if (!done) {
    const list = store.get('debianIncomplete', []);
    const next = Array.isArray(list) ? list.filter((x) => x !== id) : [];
    next.push(id);
    store.set('debianIncomplete', next);
  } else {
    const list = store.get('debianIncomplete', []);
    store.set('debianIncomplete', Array.isArray(list) ? list.filter((x) => x !== id) : []);
  }
  send({ type: 'debianProgress', progress: { phase: done ? 'done' : 'failed', id, name: t.name, ms } });
  logEntry({ tool: 'debian_install', args: { id }, ok: done, note: out.slice(-400) });
  return { ok: done, code: ok ? 0 : 1, ms, name: t.name, nameAr: t.nameAr, text: out.slice(-1500) };
}

function debianCancel() {
  if (debianChild) {
    try { debianChild.kill(); } catch (_) { /* gone */ }
  }
  if (debianRunning) {
    const list = store.get('debianIncomplete', []);
    const next = Array.isArray(list) ? list.slice() : [];
    if (!next.includes(debianRunning)) next.push(debianRunning);
    store.set('debianIncomplete', next);
    send({ type: 'debianProgress', progress: { phase: 'cancelled', id: debianRunning } });
    debianRunning = null;
  }
  return true;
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

handle('programs:list', async (opts) => programs.list(Object.assign({}, opts || {}, { debian: await wslState() })));
handle('programs:launch', async (target) => {
  const r = await programs.launch(target);
  return r;
});
handle('programs:install', async (id) => programs.install(String(id || '')));
handle('wsl:state', async () => wslState());
handle('wsl:setup', async () => wslSetupRun());
handle('wsl:installWsl1', async () => {
  // The way in on a machine where WSL2 cannot start: no virtual machine, no GPU, no iptables.
  const setDefault = await runWslCommand(['--set-default-version', '1'], 120000);
  const install = await runWslCommand(['--install', '-d', 'Debian'], 25 * 60 * 1000);
  const state = await wslState();
  const detail = cleanOut((setDefault.out || '') + '\n' + (install.out || '') + '\n' + (state.probeDetail || ''), 1200);
  if (state.debian && state.debianRuns === true) return { ok: true, code: 'ready', restart: false, state, detail };
  if (state.debian) return { ok: false, code: 'blocked', blocker: state.blocker || 'unknown', restart: false, state, detail, command: state.blockerCommand };
  return { ok: false, code: 'failed', restart: false, state, detail, command: 'wsl --set-default-version 1 && wsl --install -d Debian' };
});
handle('wsl:switchTo2', async () => {
  const before = await wslState();
  if (!before.virtualizationProven) {
    return { ok: false, code: 'manual', restart: false, state: before, detail: '', command: 'wsl --set-version Debian 2' };
  }
  const r = await runWslCommand(['--set-version', 'Debian', '2'], 30 * 60 * 1000);
  const state = await wslState();
  const detail = cleanOut((r.out || '') + '\n' + (state.probeDetail || ''), 1200);
  if (state.debian && state.wsl1 === false && state.debianRuns === true) return { ok: true, code: 'ready', restart: false, state, detail };
  if (state.debian && state.debianRuns === false) return { ok: false, code: 'blocked', blocker: state.blocker || 'unknown', restart: false, state, detail, command: state.blockerCommand };
  return { ok: false, code: 'failed', restart: false, state, detail, command: 'wsl --set-version Debian 2' };
});
handle('wsl:cancel', async () => {
  if (!wslProc) return false;
  try { wslProc.kill(); } catch (_) { /* gone */ }
  return true;
});
handle('debian:installed', async (id) => debianInstalled(String(id || '')));
handle('debian:install', async (id) => debianInstall(String(id || '')));
handle('debian:cancel', async () => debianCancel());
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
