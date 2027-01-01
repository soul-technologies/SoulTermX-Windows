'use strict';
/**
 * Every catalogue id is checked against winget itself, on Windows, before a build can ship.
 *
 * A guessed id would either fail in front of him or - worse - install something else, so the build
 * fails here instead. Run: node tests/winget-ids.js [--json out.json]
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { CATALOG } = require('../src/main/catalog');

const IS_WIN = process.platform === 'win32';

function search(term) {
  return new Promise((resolve) => {
    execFile('winget.exe', ['search', '--name', term, '--source', 'winget', '--accept-source-agreements', '--disable-interactivity'],
      { timeout: 90000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        const out = String(stdout || '');
        const ids = [];
        out.split(/\r?\n/).forEach((line) => {
          const m = /^\s*(\S+)\s+(\S+\.\S+)\s+/.exec(line);
          if (m && /[a-z0-9]\.[a-z0-9]/i.test(m[2])) ids.push(m[2]);
        });
        resolve({ ok: !err, ids: [...new Set(ids)].slice(0, 4), out: out.slice(0, 600) });
      });
  });
}

function show(id) {
  return new Promise((resolve) => {
    execFile('winget.exe', ['show', '--id', id, '-e', '--accept-source-agreements', '--disable-interactivity'],
      { timeout: 90000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        const out = String(stdout || '') + String(stderr || '');
        if (err) return resolve({ ok: false, code: err.code, out });
        resolve({ ok: true, out });
      });
  });
}

function scopeOf(out) {
  const m = /Scope:\s*(machine|user)/i.exec(out);
  if (m) return m[1].toLowerCase();
  if (/Installer Type:\s*(msi|wix|exe)/i.test(out) && /Elevation|requires elevation/i.test(out)) return 'machine';
  return 'unknown';
}

function sizeOf(out) {
  const m = /Installer Size:\s*([\d.]+)\s*(MB|GB|KB)/i.exec(out);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  if (unit === 'GB') return Math.round(n * 1024);
  if (unit === 'KB') return Math.max(1, Math.round(n / 1024));
  return Math.round(n);
}

async function main() {
  const outArg = process.argv.indexOf('--json');
  const outFile = outArg > 0 ? process.argv[outArg + 1] : path.join(__dirname, '..', 'smoke', 'winget-ids.json');
  if (!IS_WIN) {
    console.log('winget-ids: skipped, this is not Windows');
    return 0;
  }
  const ok = [];
  const missing = [];
  const meta = {};
  const candidates = {};
  for (const entry of CATALOG) {
    const r = await show(entry.id);
    if (r.ok && !/No package found/i.test(r.out)) {
      ok.push(entry.id);
      meta[entry.id] = { scope: scopeOf(r.out), sizeMb: sizeOf(r.out) };
      console.log('ok      ' + entry.id + '  scope=' + meta[entry.id].scope + '  size=' + meta[entry.id].sizeMb + 'MB');
    } else {
      missing.push(entry.id);
      const guess = entry.id.split('.').pop();
      const s = await search(guess);
      candidates[entry.id] = s.ids;
      console.log('MISSING ' + entry.id + '   candidates: ' + (s.ids.join(', ') || 'none'));
    }
  }
  try {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify({ checkedAt: new Date().toISOString(), ok, missing, meta, candidates }, null, 2));
  } catch (_) { /* the report is a convenience */ }
  // One compact block at the end, so the tail of the log always carries the whole answer.
  console.log('\n---- CATALOGUE CHECK ----');
  console.log('ok: ' + ok.length + ', missing: ' + missing.length);
  for (const id of missing) console.log('MISSING ' + id + ' -> ' + ((candidates[id] || []).join(', ') || 'none'));
  console.log('---- END CATALOGUE CHECK ----');
  if (missing.length) {
    console.log('not carried by winget: ' + missing.join(', '));
    return 1;
  }
  return 0;
}

main().then((code) => process.exit(code)).catch((e) => {
  console.error('winget-ids failed: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
