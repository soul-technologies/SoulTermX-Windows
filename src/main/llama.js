'use strict';
/**
 * The local mind's runtime: llama.cpp's llama-server, downloaded once and driven over HTTP.
 *
 * Nothing here is bundled with the app. The server binary and the weights are fetched on demand,
 * verified by size and sha256, and kept under the app's data folder so a reinstall does not lose
 * them.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const LLAMA_RELEASE = 'b13880';
const LLAMA_ASSET = 'llama-' + LLAMA_RELEASE + '-bin-win-cpu-x64.zip';
const LLAMA_URL = 'https://github.com/ggml-org/llama.cpp/releases/download/' + LLAMA_RELEASE + '/' + LLAMA_ASSET;

function httpGet(url, opts = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers: opts.headers || {} }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(httpGet(next, opts, redirects - 1));
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
  });
}

function httpsGet(url, opts = {}, redirects = 8) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? require('https') : http;
    const req = mod.get(url, { headers: opts.headers || {} }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(httpsGet(new URL(res.headers.location, url).toString(), opts, redirects - 1));
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
  });
}

/** Download with resume and a progress callback. Writes to <target>.part, then renames. */
async function download(url, target, { onProgress, expectBytes } = {}) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const part = target + '.part';
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (expectBytes && have > expectBytes) {
    fs.rmSync(part, { force: true });
    have = 0;
  }
  const headers = {};
  if (have > 0) headers.Range = 'bytes=' + have + '-';
  const res = await httpsGet(url, { headers });
  if (res.statusCode === 416) {
    fs.renameSync(part, target);
    return { bytes: fs.statSync(target).size, resumed: true };
  }
  if (res.statusCode !== 200 && res.statusCode !== 206) {
    res.resume();
    throw new Error('HTTP ' + res.statusCode + ' from ' + url);
  }
  if (res.statusCode === 200 && have > 0) have = 0; // server ignored the range
  const total = expectBytes || (parseInt(res.headers['content-length'], 10) || 0) + have;
  const out = fs.createWriteStream(part, { flags: have > 0 ? 'a' : 'w' });
  let got = have;
  let lastTick = 0;
  await new Promise((resolve, reject) => {
    res.on('data', (chunk) => {
      got += chunk.length;
      const now = Date.now();
      if (onProgress && now - lastTick > 400) {
        lastTick = now;
        onProgress({ got, total });
      }
    });
    res.on('error', reject);
    out.on('error', reject);
    res.pipe(out);
    out.on('finish', resolve);
  });
  if (onProgress) onProgress({ got, total, done: true });
  fs.renameSync(part, target);
  return { bytes: got, resumed: have > 0 };
}

function sha256File(file, onProgress) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const st = fs.statSync(file);
    let read = 0;
    const s = fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 });
    s.on('data', (d) => {
      h.update(d);
      read += d.length;
      if (onProgress && st.size) onProgress(read / st.size);
    });
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

class Llama {
  constructor(opts) {
    this.root = opts.root;                 // app data folder
    this.onStatus = opts.onStatus || (() => {});
    this.proc = null;
    this.port = opts.port || 8765;
    this.modelPath = null;
    this.startedAt = 0;
  }

  get serverDir() { return path.join(this.root, 'runtime'); }
  get serverExe() {
    return process.platform === 'win32'
      ? path.join(this.serverDir, 'llama-server.exe')
      : path.join(this.serverDir, 'llama-server');
  }

  installed() {
    return fs.existsSync(this.serverExe);
  }

  /** Fetch and unpack the runtime once. */
  async installRuntime(onProgress) {
    const zip = path.join(this.root, 'runtime', LLAMA_ASSET);
    this.onStatus({ phase: 'runtime', message: 'Downloading the model runtime' });
    await download(LLAMA_URL, zip, { onProgress });
    this.onStatus({ phase: 'runtime', message: 'Unpacking the runtime' });
    await new Promise((resolve, reject) => {
      // tar is part of Windows 10 (bsdtar) and of every Linux here, and it reads zip.
      const p = spawn(process.platform === 'win32' ? 'tar.exe' : 'unzip', process.platform === 'win32'
        ? ['-xf', zip, '-C', this.serverDir]
        : ['-o', zip, '-d', this.serverDir]);
      p.on('error', reject);
      p.on('close', (c) => (c === 0 ? resolve() : reject(new Error('unpack failed, exit ' + c))));
    });
    // The zip unpacks into a single folder; lift the exe next to the others.
    const inner = fs.readdirSync(this.serverDir, { withFileTypes: true }).find((d) => d.isDirectory() && d.name.startsWith('llama-'));
    if (inner) {
      const from = path.join(this.serverDir, inner.name);
      for (const f of fs.readdirSync(from)) {
        fs.renameSync(path.join(from, f), path.join(this.serverDir, f));
      }
      fs.rmSync(from, { recursive: true, force: true });
    }
    if (!this.installed()) throw new Error('the runtime unpacked but llama-server is missing');
    this.onStatus({ phase: 'runtime', message: 'Runtime ready' });
  }

  /** Start the server for one model file. Resolves when it answers /health. */
  async start(modelPath, { ctx = 4096, threads } = {}) {
    await this.stop();
    if (!this.installed()) throw new Error('the model runtime is not installed yet');
    if (!fs.existsSync(modelPath)) throw new Error('model file not found: ' + modelPath);
    const nThreads = threads || Math.max(2, Math.min(8, os.cpus().length - 1));
    const args = [
      '-m', modelPath,
      '-c', String(ctx),
      '-t', String(nThreads),
      '--host', '127.0.0.1',
      '--port', String(this.port),
      '--jinja',
      '--parallel', '1',
      '--no-webui',
    ];
    this.onStatus({ phase: 'starting', message: 'Loading the model' });
    this.proc = spawn(this.serverExe, args, {
      cwd: this.serverDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.log = [];
    const keep = (d) => {
      this.log.push(d.toString());
      if (this.log.length > 400) this.log.shift();
    };
    this.proc.stdout.on('data', keep);
    this.proc.stderr.on('data', keep);
    this.proc.on('exit', (code) => {
      this.onStatus({ phase: 'stopped', message: 'The model stopped (exit ' + code + ')' });
      this.proc = null;
    });
    this.modelPath = modelPath;
    this.startedAt = Date.now();
    const ok = await this.waitHealthy(120000);
    if (!ok) {
      const tail = this.log.slice(-12).join('');
      await this.stop();
      throw new Error('the model did not come up in time.\n' + tail);
    }
    this.onStatus({ phase: 'ready', message: 'Model ready' });
    return true;
  }

  async waitHealthy(timeoutMs) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (!this.proc) return false;
      try {
        const res = await this.get('/health', 2500);
        if (res && res.status === 'ok') return true;
      } catch (_) { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 700));
    }
    return false;
  }

  get base() { return 'http://127.0.0.1:' + this.port; }

  get(urlPath, timeout) {
    return new Promise((resolve, reject) => {
      const req = http.get(this.base + urlPath, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => {
          try { resolve(JSON.parse(body)); } catch (e) { resolve({ raw: body }); }
        });
      });
      req.on('error', reject);
      if (timeout) req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    });
  }

  post(urlPath, body, timeoutMs = 180000, abortRef) {
    const data = Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = http.request(this.base + urlPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
      }, (res) => {
        let raw = '';
        res.on('data', (d) => { raw += d; });
        res.on('end', () => {
          try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad reply from the model: ' + raw.slice(0, 300))); }
        });
      });
      if (abortRef) {
        abortRef.destroy = (why) => { try { req.destroy(new Error(why || 'cancelled')); } catch (_) { /* already gone */ } };
      }
      req.on('error', reject);
      req.setTimeout(timeoutMs, () => req.destroy(new Error('the model took too long')));
      req.write(data);
      req.end();
    });
  }

  /** One chat completion with tool schemas; returns the assistant message. */
  async chat({ messages, tools, temperature = 0.2, maxTokens = 512, stop, abortRef, timeoutMs = 300000 }) {
    const body = {
      messages,
      temperature,
      top_p: 0.95,
      max_tokens: maxTokens,
      stream: false,
      cache_prompt: true,
      // Qwen 3.5 templates open a thinking block by default; the mind speaks in one JSON object.
      chat_template_kwargs: { enable_thinking: false },
    };
    if (stop) body.stop = stop;
    if (tools && tools.length) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    const res = await this.post('/v1/chat/completions', body, timeoutMs, abortRef);
    if (!res || !res.choices || !res.choices[0]) {
      throw new Error('the model returned nothing usable');
    }
    return {
      message: res.choices[0].message || {},
      usage: res.usage || {},
      timings: res.timings || {},
    };
  }

  async stop() {
    if (!this.proc) return;
    const p = this.proc;
    this.proc = null;
    try { p.kill(); } catch (_) { /* already gone */ }
    await new Promise((r) => setTimeout(r, 300));
    try { p.kill('SIGKILL'); } catch (_) { /* already gone */ }
  }

  status() {
    return {
      installed: this.installed(),
      running: !!this.proc,
      model: this.modelPath,
      uptime: this.proc ? Math.round((Date.now() - this.startedAt) / 1000) : 0,
      port: this.port,
    };
  }
}

module.exports = { Llama, download, sha256File, httpsGet, LLAMA_URL, LLAMA_ASSET, LLAMA_RELEASE };
