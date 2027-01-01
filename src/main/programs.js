'use strict';
/**
 * The graphical programs he actually uses, found on this machine and launched without a terminal.
 *
 * Detection is honest: a program is only "installed" when its file is really there (or, for the Linux
 * side, when WSL answers with a path). Anything else is greyed out with the reason, never a button
 * that fails when he taps it.
 *
 * Nothing here ever asks for administrator rights. If a program needs elevation to start, it will
 * prompt on its own; the app does not pre-elevate anything.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';

function expand(p) {
  return String(p || '')
    .replace(/%([^%]+)%/g, (_, name) => process.env[name] || '')
    .replace(/^~/, os.homedir());
}

/** The three he asked for, each with the places Windows actually puts it. */
const CURATED = [
  {
    id: 'wireshark',
    name: 'Wireshark',
    nameAr: 'وايرشارك',
    whatAr: 'تحليل الباكيتات على الشبكة.',
    whatEn: 'Packet capture and analysis.',
    paths: [
      'C:\\Program Files\\Wireshark\\Wireshark.exe',
      'C:\\Program Files (x86)\\Wireshark\\Wireshark.exe',
    ],
    where: 'Wireshark.exe',
    download: 'https://www.wireshark.org/download.html',
  },
  {
    id: 'burp',
    name: 'Burp Suite',
    nameAr: 'بيرب سويت',
    whatAr: 'اختبار تطبيقات الويب واعتراض الطلبات.',
    whatEn: 'Web app testing and request interception.',
    paths: [
      'C:\\Program Files\\BurpSuiteCommunity\\BurpSuiteCommunity.exe',
      'C:\\Program Files\\BurpSuiteProfessional\\BurpSuiteProfessional.exe',
      '%LOCALAPPDATA%\\Programs\\BurpSuiteCommunity\\BurpSuiteCommunity.exe',
      '%LOCALAPPDATA%\\Programs\\BurpSuiteProfessional\\BurpSuiteProfessional.exe',
      '%LOCALAPPDATA%\\BurpSuite\\BurpSuiteCommunity.exe',
    ],
    where: 'BurpSuiteCommunity.exe',
    download: 'https://portswigger.net/burp/communitydownload',
  },
  {
    id: 'nmap',
    name: 'Nmap',
    nameAr: 'إن ماب',
    whatAr: 'فحص الشبكة والمنافذ من جوه ديبيان.',
    whatEn: 'Network and port scanning, through Debian.',
    paths: ['C:\\Program Files (x86)\\Nmap\\nmap.exe', 'C:\\Program Files\\Nmap\\nmap.exe'],
    where: 'nmap.exe',
    wsl: 'nmap',
    download: 'https://nmap.org/download',
  },
];

function whereIs(exe) {
  return new Promise((resolve) => {
    if (!IS_WIN) return resolve('');
    execFile('where.exe', [exe], { timeout: 5000 }, (err, stdout) => {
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

async function resolveEntry(entry) {
  for (const raw of entry.paths || []) {
    const p = expand(raw);
    if (p && fs.existsSync(p)) return { how: 'path', target: p };
  }
  if (entry.where) {
    const found = await whereIs(entry.where);
    if (found) return { how: 'path', target: found };
  }
  if (entry.wsl) {
    const found = await wslWhich(entry.wsl);
    if (found) return { how: 'wsl', target: entry.wsl, where: found };
  }
  return null;
}

class Programs {
  constructor(opts) {
    this.store = opts.store;
    this.onLog = opts.onLog || (() => {});
  }

  /** Curated entries plus whatever he added himself, each with a real installed/missing answer. */
  async list() {
    const now = Date.now();
    if (this._cache && now - this._cacheAt < 30000) return this._cache;
    const fresh = await this.detect();
    this._cache = fresh;
    this._cacheAt = now;
    return fresh;
  }

  async detect() {
    const out = [];
    for (const entry of CURATED) {
      const found = await resolveEntry(entry);
      out.push({
        id: entry.id,
        name: entry.name,
        nameAr: entry.nameAr,
        whatAr: entry.whatAr,
        whatEn: entry.whatEn,
        download: entry.download,
        curated: true,
        installed: !!found,
        target: found ? found.target : '',
        how: found ? found.how : '',
        note: found ? '' : (entry.wsl ? 'not-installed' : 'not-installed'),
      });
    }
    const custom = this.store.get('programs', []) || [];
    for (const c of custom) {
      const exists = !!(c.path && fs.existsSync(expand(c.path)));
      out.push({
        id: c.id,
        name: c.name,
        nameAr: c.name,
        whatAr: 'برنامج ضفته إنت.',
        whatEn: 'A program you added.',
        curated: false,
        installed: exists,
        target: c.path,
        how: exists ? 'path' : '',
        note: exists ? '' : 'missing-path',
      });
    }
    return out;
  }

  addProgram(name, programPath) {
    const p = String(programPath || '').trim();
    const n = String(name || '').trim() || path.basename(p, path.extname(p));
    if (!p) throw new Error('no path given');
    const custom = (this.store.get('programs', []) || []).slice();
    const id = 'custom-' + Date.now().toString(36);
    custom.push({ id, name: n, path: p });
    this.store.set('programs', custom);
    this._cache = null;
    return { id, name: n, path: p };
  }

  removeProgram(id) {
    const custom = (this.store.get('programs', []) || []).filter((c) => c.id !== id);
    this.store.set('programs', custom);
    this._cache = null;
    return true;
  }

  /** Launch by id (curated or custom), by absolute path, or open a URL. Never elevates. */
  async launch(target) {
    const t = String(target || '').trim();
    if (!t) throw new Error('nothing to launch');

    if (/^https?:\/\//i.test(t)) {
      return this.openUrl(t);
    }

    const all = await this.list();
    const byId = all.find((p) => p.id === t);
    const byName = all.find((p) => p.name.toLowerCase() === t.toLowerCase());
    const entry = byId || byName;

    if (entry) {
      if (!entry.installed) throw new Error(entry.name + ' is not installed on this machine');
      if (entry.how === 'wsl') return this.launchWsl(entry.target);
      return this.spawnPath(entry.target, entry.name);
    }

    const asPath = expand(t);
    if (fs.existsSync(asPath)) return this.spawnPath(asPath, path.basename(asPath));
    throw new Error('no program at that path, and no known program with that name: ' + t);
  }

  spawnPath(file, label) {
    return new Promise((resolve, reject) => {
      try {
        const child = spawn(file, [], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
          shell: false,
        });
        child.on('error', (e) => reject(new Error('could not start ' + label + ': ' + e.message)));
        child.unref();
        // Give the OS a moment to fail loudly if the binary is not runnable.
        setTimeout(() => {
          this.onLog({ tool: 'launch_program', ok: true, note: 'started ' + label + ' (' + file + ')' });
          resolve({ ok: true, text: 'started ' + label, pid: child.pid || 0 });
        }, 400);
      } catch (e) {
        reject(e);
      }
    });
  }

  launchWsl(command) {
    return new Promise((resolve, reject) => {
      // A graphical Linux program needs its display; in WSL that is WSLg or an X server.
      const child = spawn(IS_WIN ? 'wsl.exe' : '/bin/bash', IS_WIN ? ['-e', 'bash', '-lc', command] : ['-lc', command], {
        detached: true,
        stdio: 'ignore',
      });
      child.on('error', (e) => reject(new Error('could not start ' + command + ' in Debian: ' + e.message)));
      child.unref();
      setTimeout(() => {
        this.onLog({ tool: 'launch_program', ok: true, note: 'started ' + command + ' in Debian' });
        resolve({ ok: true, text: 'started ' + command + ' inside Debian (WSL)' });
      }, 400);
    });
  }

  openUrl(url) {
    return new Promise((resolve, reject) => {
      const file = IS_WIN ? 'cmd.exe' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
      const args = IS_WIN ? ['/d', '/s', '/c', 'start', '""', url] : [url];
      const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', (e) => reject(new Error('could not open the link: ' + e.message)));
      child.unref();
      setTimeout(() => {
        this.onLog({ tool: 'launch_program', ok: true, note: 'opened ' + url });
        resolve({ ok: true, text: 'opened ' + url + ' in the default browser' });
      }, 400);
    });
  }
}

module.exports = { Programs, CURATED, expand };
