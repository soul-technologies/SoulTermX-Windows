'use strict';
/**
 * The in-app updater.
 *
 * The build is a portable folder, so an update is: fetch the newest release of the feed repository,
 * download its zip, unpack it beside the running copy, and swap the two folders while the app is
 * closed. No installer, no admin rights, and his models and settings live outside the app folder so
 * they are never touched.
 *
 * A private feed needs a read token; the app asks for one only when GitHub answers 404 or 401, and
 * never writes it into a log.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { httpsGet, download, sha256File } = require('./llama');

const API = 'https://api.github.com';

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

async function apiGet(urlPath, token) {
  const headers = { 'User-Agent': 'SoulTermX-Windows', Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await httpsGet(API + urlPath, { headers });
  let raw = '';
  await new Promise((resolve) => {
    res.on('data', (d) => { raw += d; });
    res.on('end', resolve);
  });
  if (res.statusCode === 401 || res.statusCode === 404) {
    const err = new Error(res.statusCode === 404
      ? 'the update feed was not found (a private feed needs a read token)'
      : 'GitHub refused the update token');
    err.status = res.statusCode;
    throw err;
  }
  if (res.statusCode >= 400) throw new Error('GitHub answered ' + res.statusCode);
  return JSON.parse(raw);
}

async function apiGetJson(url, token) {
  const headers = { 'User-Agent': 'SoulTermX-Windows', Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await httpsGet(url, { headers });
  let raw = '';
  await new Promise((resolve) => {
    res.on('data', (d) => { raw += d; });
    res.on('end', resolve);
  });
  if (res.statusCode >= 400) throw new Error('manifest answered ' + res.statusCode);
  return JSON.parse(raw);
}

class Updater {
  constructor(opts) {
    this.version = opts.version;
    this.store = opts.store;
    this.dataDir = opts.dataDir;
    this.appDir = opts.appDir;
    this.onProgress = opts.onProgress || (() => {});
  }

  repo() {
    return this.store.get('updateRepo', 'soul-technologies/SoulTermX-Windows-Releases');
  }

  async check() {
    const repo = this.repo();
    const token = this.store.get('updateToken', '');
    let rel;
    try {
      rel = await apiGet('/repos/' + repo + '/releases/latest', token);
    } catch (e) {
      // A feed with nothing published yet is not an error: it is simply no update.
      if (e && e.status === 404 && !token) {
        this.store.set('lastUpdateCheck', new Date().toISOString());
        return {
          repo, current: this.version, latest: this.version, newer: false, empty: true,
          notes: '', asset: null, page: 'https://github.com/' + repo + '/releases',
          checkedAt: new Date().toISOString(),
        };
      }
      throw e;
    }
    const tag = rel.tag_name || rel.name || '';
    const asset = (rel.assets || []).find((a) => /\.zip$/i.test(a.name)) || (rel.assets || [])[0];
    const manifestAsset = (rel.assets || []).find((a) => /^version\.json$/i.test(a.name));
    let manifest = null;
    if (manifestAsset) {
      try { manifest = await apiGetJson(manifestAsset.browser_download_url || manifestAsset.url, token); } catch (_) { manifest = null; }
    }
    const result = {
      repo,
      current: this.version,
      manifest,
      latest: tag.replace(/^v/i, ''),
      newer: cmpVersion(tag, this.version) > 0,
      notes: (rel.body || '').slice(0, 2000),
      asset: asset ? { name: asset.name, size: asset.size, url: asset.url, browser: asset.browser_download_url } : null,
      page: rel.html_url,
      checkedAt: new Date().toISOString(),
    };
    this.store.set('lastUpdateCheck', result.checkedAt);
    return result;
  }

  async downloadLatest(info) {
    if (!info.asset) throw new Error('the release has no file to download');
    const token = this.store.get('updateToken', '');
    const dir = path.join(this.dataDir, 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, info.asset.name);
    // Release assets need the API URL and the octet-stream accept header, not the browser URL.
    const headers = { Accept: 'application/octet-stream', 'User-Agent': 'SoulTermX-Windows' };
    if (token) headers.Authorization = 'Bearer ' + token;
    // A private asset only comes down through the API URL with a token; a public one comes down
    // through the browser URL with no credential at all.
    const url = token ? info.asset.url : info.asset.browser;
    await download(url, target, {
      expectBytes: info.asset.size,
      onProgress: (p) => this.onProgress({ phase: 'update-download', got: p.got, total: p.total }),
    });
    // A manifest with a sha256 is the only way to be sure the file is the one that was published.
    const want = info && info.manifest && info.manifest.sha256 ? String(info.manifest.sha256).toLowerCase() : '';
    if (want) {
      const got = await sha256File(target);
      if (got.toLowerCase() !== want) {
        try { fs.rmSync(target, { force: true }); } catch (_) { /* ignore */ }
        throw new Error('the downloaded update did not match its checksum, so it was deleted');
      }
    }
    return target;
  }

  /**
   * Unpack beside the running copy and hand the swap to a small script that runs after this process
   * exits. The script waits, moves the old folder aside, moves the new one in, deletes the leftover
   * and starts the app again.
   */
  apply(zipPath, version) {
    const root = path.dirname(this.appDir);
    const staging = path.join(root, 'update-' + version);
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
    const un = spawn(process.platform === 'win32' ? 'tar.exe' : 'unzip',
      process.platform === 'win32' ? ['-xf', zipPath, '-C', staging] : ['-o', zipPath, '-d', staging]);
    return new Promise((resolve, reject) => {
      un.on('error', reject);
      un.on('close', (code) => {
        if (code !== 0) return reject(new Error('unpack failed, exit ' + code));
        // The zip holds one top folder; that folder is the new app.
        const entries = fs.readdirSync(staging, { withFileTypes: true }).filter((d) => d.isDirectory());
        const newApp = entries.length === 1 ? path.join(staging, entries[0].name) : staging;
        if (process.platform !== 'win32') return resolve({ staged: newApp, script: null });
        const script = path.join(root, 'apply-update.cmd');
        const exe = path.basename(process.execPath);
        const body = [
          '@echo off',
          'timeout /t 2 /nobreak >nul',
          'rmdir /s /q "' + path.join(root, 'old-' + version) + '" 2>nul',
          'move "' + this.appDir + '" "' + path.join(root, 'old-' + version) + '" >nul',
          'move "' + newApp + '" "' + this.appDir + '" >nul',
          'start "" "' + path.join(this.appDir, exe) + '"',
          'rmdir /s /q "' + path.join(root, 'old-' + version) + '" 2>nul',
          'del "%~f0"',
        ].join('\r\n');
        fs.writeFileSync(script, body, 'utf8');
        resolve({ staged: newApp, script });
      });
    });
  }
}

module.exports = { Updater, cmpVersion };
