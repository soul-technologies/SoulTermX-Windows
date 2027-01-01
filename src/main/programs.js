'use strict';
/**
 * The programs on this machine and the ones he can install from inside the app.
 *
 * One list drives everything: the screen, the search box, and the installer. A program is only
 * "installed" when it is really there - its file found, or winget listing its id. Anything else is
 * shown with the reason, never a button that fails when he taps it.
 *
 * Installing is winget's own work, run as him. Windows decides whether an installer needs
 * elevation: if it does, the UAC prompt appears and he answers it there. The app never elevates
 * itself, and it never pretends an install succeeded.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { CATALOG, GROUPS, DEBIAN_TOOLS, find } = require('./catalog');

const IS_WIN = process.platform === 'win32';
const INSTALL_TIMEOUT_MS = 20 * 60 * 1000;

function expand(p) {
  return String(p || '')
    .replace(/%([^%]+)%/g, (_, name) => process.env[name] || '')
    .replace(/^~/, os.homedir());
}

function whereIs(exe) {
  return new Promise((resolve) => {
    if (!IS_WIN) return resolve('');
    execFile('where.exe', [exe], { timeout: 6000 }, (err, stdout) => {
      if (err) return resolve('');
      const first = String(stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
      resolve(first || '');
    });
  });
}

function wslWhich(cmd) {
  return new Promise((resolve) => {
    if (!IS_WIN) {
      execFile('/bin/bash', ['-lc', 'command -v ' + cmd], { timeout: 5000 }, (err, stdout) => {
        resolve(err ? '' : String(stdout).trim());
      });
      return;
    }
    execFile('wsl.exe', ['-e', 'bash', '-lc', 'command -v ' + cmd], { timeout: 8000 }, (err, stdout) => {
      resolve(err ? '' : String(stdout).replace(/\0/g, '').trim());
    });
  });
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true, cwd: opts.cwd || os.homedir() });
    let out = '';
    let done = false;
    const finish = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out }); };
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } finish(124); }, opts.timeout || 20000);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (e) => { out += String(e.message); finish(127); });
    child.on('close', (code) => finish(code == null ? 0 : code));
  });
}

/** winget's own export is the reliable list of package ids on this machine. */
async function wingetInstalledIds() {
  if (!IS_WIN) return { available: false, ids: [] };
  const ver = await run('winget.exe', ['--version'], { timeout: 15000 });
  if (ver.code !== 0) return { available: false, ids: [], why: 'winget is not on this machine' };
  const out = path.join(os.tmpdir(), 'soultermx-winget-' + Date.now() + '.json');
  const exp = await run('winget.exe', ['export', '-o', out, '--accept-source-agreements'], { timeout: 60000 });
  let ids = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(out, 'utf8'));
    ids = (parsed.Sources || []).reduce((acc, s) => acc.concat((s.Packages || []).map((p) => String(p.PackageIdentifier || '').toLowerCase())), []);
  } catch (_) { /* an empty or missing export just means no ids */ }
  try { fs.rmSync(out, { force: true }); } catch (_) { /* ignore */ }
  return { available: true, ids, version: (ver.out || '').trim(), exportCode: exp.code };
}

class Programs {
  constructor(opts) {
    this.store = opts.store;
    this.onLog = opts.onLog || (() => {});
    this.onProgress = opts.onProgress || (() => {});
    this.wingetCache = null;
    this.wingetAt = 0;
    this.installing = null;
  }

  custom() {
    const list = this.store.get('customPrograms', []);
    return Array.isArray(list) ? list : [];
  }

  /** Everything on the screen: the catalogue with a real installed answer, plus his own entries. */
  async list(opts = {}) {
    if (opts && opts.debian) this.debianState = opts.debian;
    const fresh = opts.refresh === true || !this.wingetCache || (Date.now() - this.wingetAt > 5 * 60 * 1000);
    if (fresh) {
      this.wingetCache = await wingetInstalledIds();
      this.wingetAt = Date.now();
    }
    const installedIds = new Set(this.wingetCache.ids || []);
    const rows = [];
    for (const entry of CATALOG) {
      let found = '';
      if (entry.exe) found = await whereIs(entry.exe);
      if (!found && entry.wsl && IS_WIN) {
        const w = await wslWhich(entry.wsl);
        if (w) found = 'wsl:' + entry.wsl;
      }
      const byWinget = installedIds.has(entry.id.toLowerCase());
      rows.push({
        id: entry.id,
        wingetId: entry.id,
        name: entry.name,
        nameAr: entry.nameAr,
        whatAr: entry.whatAr,
        whatEn: entry.whatEn,
        group: entry.group,
        groupAr: GROUPS[entry.group].ar,
        groupEn: GROUPS[entry.group].en,
        installed: !!(found || byWinget),
        how: found ? (found.startsWith('wsl:') ? 'wsl' : 'path') : (byWinget ? 'winget' : ''),
        target: found && !found.startsWith('wsl:') ? found : (found || ''),
        admin: entry.admin || 'maybe',
        sizeMb: entry.sizeMb || 0,
        curated: true,
        canInstall: !!this.wingetCache.available,
      });
    }
    // The tools that live inside Debian, checked there rather than on Windows.
    const debianReady = (this.debianState || {}).debian === true;
    // WSL1 is a translation layer: some of these tools cannot work there at all, and installing one
    // that cannot run is worse than saying so.
    const onWsl1 = (this.debianState || {}).wsl1 === true;
    for (const t of DEBIAN_TOOLS) {
      let there = false;
      if (debianReady) {
        const r = await run('wsl.exe', ['-d', 'Debian', '-u', 'root', '-e', 'bash', '-lc', 'command -v ' + t.check], { timeout: 25000 });
        there = r.code === 0 && String(r.out).trim().length > 0;
      }
      rows.push({
        id: t.id,
        wingetId: '',
        name: t.name,
        nameAr: t.nameAr,
        whatAr: t.whatAr,
        whatEn: t.whatEn,
        group: 'debian',
        groupAr: 'جوه ديبيان',
        groupEn: 'Inside Debian',
        installed: there,
        how: there ? 'debian' : '',
        target: there ? 'wsl:' + t.check : '',
        admin: 'no',
        sizeMb: t.sizeMb,
        minutes: t.minutes,
        needsX: !!t.needsX,
        curated: true,
        canInstall: debianReady && !(onWsl1 && t.wsl1 === 'blocked'),
        debian: true,
        debianMissing: !debianReady,
        wsl1: t.wsl1 || '',
        wsl1Ar: t.wsl1Ar || '',
        wsl1En: t.wsl1En || '',
        wsl1Blocked: !!(onWsl1 && t.wsl1 === 'blocked'),
        onWsl1,
      });
    }
    for (const p of this.custom()) {
      const exists = p.path && fs.existsSync(expand(p.path));
      rows.push({
        id: p.id,
        wingetId: '',
        name: p.name,
        nameAr: p.name,
        whatAr: '',
        whatEn: '',
        group: 'custom',
        groupAr: 'برامجك',
        groupEn: 'Yours',
        installed: !!exists,
        how: exists ? 'path' : '',
        target: expand(p.path || ''),
        admin: 'maybe',
        sizeMb: 0,
        curated: false,
        canInstall: false,
        note: exists ? '' : 'missing-path',
      });
    }
    return {
      rows,
      winget: { available: !!this.wingetCache.available, version: this.wingetCache.version || '', why: this.wingetCache.why || '' },
      installing: this.installing,
    };
  }

  async install(id) {
    const entry = find(id);
    if (!entry) throw new Error('that program is not in the catalogue');
    if (!this.wingetCache || !this.wingetCache.available) {
      const w = await wingetInstalledIds();
      this.wingetCache = w;
      this.wingetAt = Date.now();
      if (!w.available) throw new Error('winget is not on this machine, so nothing can be installed from here');
    }
    if (this.installing) throw new Error('an install is already running: ' + this.installing);
    const args = [
      'install', '--id', entry.id, '-e',
      '--silent',
      '--accept-package-agreements',
      '--accept-source-agreements',
      '--disable-interactivity',
    ];
    this.installing = entry.id;
    this.onProgress({ phase: 'install-start', id: entry.id, name: entry.name });
    const started = Date.now();
    const result = await new Promise((resolve) => {
      const child = spawn('winget.exe', args, { windowsHide: true, cwd: os.homedir() });
      let out = '';
      let done = false;
      const finish = (code, extra) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ code, out: out + (extra || ''), ms: Date.now() - started });
      };
      const timer = setTimeout(() => {
        try { child.kill(); } catch (_) { /* gone */ }
        finish(124, '\n[stopped after 20 minutes]');
      }, INSTALL_TIMEOUT_MS);
      const keep = (d) => {
        const text = d.toString();
        out += text;
        if (out.length > 20000) out = out.slice(-20000);
        this.onProgress({ phase: 'install-output', id: entry.id, line: text.slice(-400) });
      };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      child.on('error', (e) => finish(127, String(e.message)));
      child.on('close', (code) => finish(code == null ? 0 : code));
    });
    this.installing = null;
    this.wingetAt = 0;
    const ok = result.code === 0;
    this.onProgress({ phase: ok ? 'install-done' : 'install-failed', id: entry.id, name: entry.name, code: result.code });
    this.onLog({ tool: 'install_program', args: { id: entry.id }, ok, note: result.out.slice(-400) });
    return {
      ok,
      code: result.code,
      ms: result.ms,
      name: entry.name,
      nameAr: entry.nameAr,
      admin: entry.admin || 'maybe',
      text: result.out.slice(-1500),
    };
  }

  addProgram(name, programPath) {
    const list = this.custom().slice();
    list.push({ id: 'p' + Date.now().toString(36), name: String(name || '').slice(0, 60), path: String(programPath || '') });
    this.store.set('customPrograms', list);
    return true;
  }

  removeProgram(id) {
    this.store.set('customPrograms', this.custom().filter((p) => p.id !== id));
    return true;
  }

  /** Start a program that is already on this machine: by catalogue id, by name, by path or a URL. */
  async launch(target) {
    const raw = String(target || '').trim();
    if (!raw) throw new Error('nothing to start');
    if (!IS_WIN) return { started: true, target: raw };
    if (/^https?:\/\//i.test(raw)) {
      spawn('cmd.exe', ['/c', 'start', '', raw], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { started: true, target: raw };
    }
    const entry = find(raw) || CATALOG.find((e) => e.name.toLowerCase() === raw.toLowerCase());
    let cmd = raw;
    if (entry) {
      const found = entry.exe ? await whereIs(entry.exe) : '';
      if (found) cmd = found;
      else if (entry.wsl) {
        spawn('wsl.exe', ['-e', 'bash', '-lc', entry.wsl], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
        return { started: true, target: 'wsl:' + entry.wsl };
      } else {
        throw new Error(entry.name + ' is not installed on this machine yet');
      }
    } else if (!fs.existsSync(expand(cmd))) {
      throw new Error('that path does not exist: ' + cmd);
    }
    spawn(cmd, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    return { started: true, target: cmd };
  }
}

module.exports = { Programs, wingetInstalledIds, run };
