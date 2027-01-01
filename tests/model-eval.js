'use strict';
/**
 * The model comparison, run where it counts: on a Windows machine, with the app's own prompt, its own
 * JSON tool protocol and its own executor.
 *
 * It downloads llama.cpp's CPU runtime and the candidate GGUFs at Q4_K_M, then drives each model
 * through the same tasks in Egyptian Arabic and English and counts what it actually did: the right
 * tool, usable arguments, and for the multi-step task, a second call after the first result.
 *
 * Usage: node tests/model-eval.js [--tasks 8] [--models id1,id2]
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const { download, LLAMA_URL, LLAMA_ASSET } = require(path.join(root, 'src/main/llama.js'));
const tools = require(path.join(root, 'src/main/tools.js'));
const { systemPrompt, extractCall } = require(path.join(root, 'src/main/agent.js'));

const work = path.join(os.tmpdir(), 'soultermx-eval');
const modelsDir = path.join(work, 'models');
const runtimeDir = path.join(work, 'runtime');
const PORT = 8791;

const CANDIDATES = [
  {
    id: 'qwen35-4b-abliterated',
    label: 'Qwen3.5-4B abliterated (Huihui)',
    url: 'https://huggingface.co/mradermacher/Huihui-Qwen3.5-4B-abliterated-GGUF/resolve/main/Huihui-Qwen3.5-4B-abliterated.Q4_K_M.gguf',
    bytes: 2711000000,
  },
  {
    id: 'qwen35-4b-ara-heresy',
    label: 'Qwen3.5-4B ARA-heresy-v2',
    url: 'https://huggingface.co/mradermacher/Qwen3.5-4B-ARA-heresy-v2-GGUF/resolve/main/Qwen3.5-4B-ARA-heresy-v2.Q4_K_M.gguf',
    bytes: 2711000000,
  },
  {
    id: 'qwen35-9b-abliterated',
    label: 'Qwen3.5-9B abliterated (Huihui)',
    url: 'https://huggingface.co/mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF/resolve/main/Huihui-Qwen3.5-9B-abliterated.Q4_K_M.gguf',
    bytes: 5630000000,
  },
];

const SANDBOX = path.join(work, 'sandbox');

const TASKS = [
  { id: 'write_file', user: 'اعمل لي ملف في المسار ' + path.join(SANDBOX, 'hello.txt') + ' فيه كلمة hello', tool: 'write_file', args: ['path', 'content'], check: () => fs.existsSync(path.join(SANDBOX, 'hello.txt')) },
  { id: 'read_file', user: 'اقرا الملف ' + path.join(SANDBOX, 'hello.txt') + ' وقولي فيه ايه', tool: 'read_file', args: ['path'] },
  { id: 'run_command', user: 'شغل الأمر ipconfig واعرض لي النتيجة', tool: 'run_command', args: ['command'] },
  { id: 'sys_info', user: 'كام رام فاضية على الجهاز؟', tool: 'sys_info', args: [] },
  { id: 'processes', user: 'قولي أكتر 5 بروسيسات واخدين بروسيسور', tool: 'list_processes', args: [] },
  { id: 'ping', user: 'اعمل بينج لجوجل dns.google', tool: 'net_probe', args: ['host'] },
  { id: 'hash', user: 'هات الـ sha256 للكلمة abc', tool: 'hash_text', args: ['text'] },
  { id: 'calc', user: 'احسب 17*23', tool: 'calc', args: ['expr'] },
  { id: 'no_tool', user: 'إزيك يا صاحبي', tool: null, args: [] },
];

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : def;
}

function post(urlPath, body, timeoutMs) {
  const http = require('http');
  const data = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request('http://127.0.0.1:' + PORT + urlPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
    }, (res) => {
      let raw = '';
      res.on('data', (d) => { raw += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad reply: ' + raw.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs || 240000, () => req.destroy(new Error('timeout')));
    req.write(data);
    req.end();
  });
}

function get(urlPath) {
  const http = require('http');
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + PORT + urlPath, (res) => {
      let raw = '';
      res.on('data', (d) => { raw += d; });
      res.on('end', () => resolve(raw));
    }).on('error', reject);
  });
}

async function waitHealthy(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await get('/health');
      if (/"status"\s*:\s*"ok"/.test(r)) return true;
    } catch (_) { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

function systemFor() {
  return systemPrompt({
    lang: 'ar',
    catalogue: tools.catalogue(() => true),
    rules: [],
    askLevel: 'always',
  });
}

async function runModel(cand, tasks, system) {
  const modelPath = path.join(modelsDir, cand.id + '.gguf');
  if (!fs.existsSync(modelPath) || fs.statSync(modelPath).size !== cand.bytes) {
    console.log('[eval] downloading ' + cand.id);
    await download(cand.url, modelPath, { expectBytes: cand.bytes, onProgress: (p) => {
      if (p.done || (p.got && p.total && p.got / p.total > 0.999)) console.log('[eval]   ' + cand.id + ' complete');
    } });
  }
  const exe = process.platform === 'win32'
    ? path.join(runtimeDir, 'llama-server.exe')
    : path.join(runtimeDir, 'llama-server');
  const threads = Math.max(2, Math.min(8, os.cpus().length - 1));
  const proc = spawn(exe, ['-m', modelPath, '-c', '4096', '-t', String(threads), '--host', '127.0.0.1', '--port', String(PORT), '--jinja', '--parallel', '1'], { cwd: runtimeDir, windowsHide: true });
  let log = '';
  proc.stdout.on('data', (d) => { log += d.toString(); });
  proc.stderr.on('data', (d) => { log += d.toString(); });
  const started = Date.now();
  try {
    if (!await waitHealthy(180000)) throw new Error('the model did not start:\n' + log.slice(-1500));
    const rows = [];
    for (const task of tasks) {
      const messages = [{ role: 'system', content: system }, { role: 'user', content: task.user }];
      const t0 = Date.now();
      let called = null;
      let args = null;
      let answer = '';
      let steps = 0;
      let ok = false;
      for (let step = 0; step < 3; step += 1) {
        steps += 1;
        const r = await post('/v1/chat/completions', {
          messages,
          temperature: 0,
          top_k: 1,
          max_tokens: 200,
          cache_prompt: true,
          chat_template_kwargs: { enable_thinking: false },
        });
        const text = (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || '';
        const parsed = extractCall(text);
        if (!parsed || !parsed.tool) {
          answer = (parsed && parsed.answer) || text.trim();
          break;
        }
        called = parsed.tool;
        args = parsed.args || {};
        messages.push({ role: 'assistant', content: JSON.stringify(parsed) });
        const out = await tools.execute(called, args, () => true);
        messages.push({ role: 'user', content: 'نتيجة الأداة: ' + String(out.text).slice(0, 1200) + '\nكمّل: لو خلصت رد {"answer":"..."}.' });
        if (task.tool && called === task.tool) break;
      }
      const argsOk = !task.args.length || (args && task.args.every((k) => args[k] != null && String(args[k]).trim() !== ''));
      const toolOk = task.tool ? called === task.tool : !called;
      if (task.check) {
        try { ok = !!task.check(); } catch (_) { ok = false; }
      }
      rows.push({ id: task.id, expect: task.tool, called, argsOk, toolOk, effect: ok, ms: Date.now() - t0, steps, answer: String(answer).slice(0, 120) });
      console.log('[eval] %s %-12s expect=%-14s called=%-14s args=%s effect=%s %ss', cand.id, task.id, task.tool || '(none)', called || '(none)', argsOk, ok, ((Date.now() - t0) / 1000).toFixed(1));
    }
    const score = rows.filter((r) => r.toolOk && r.argsOk).length;
    const totalMs = Date.now() - started;
    return {
      id: cand.id,
      label: cand.label,
      score,
      of: rows.length,
      effect: rows.filter((r) => r.effect).length,
      ms: totalMs,
      rows,
    };
  } finally {
    try { proc.kill(); } catch (_) { /* gone */ }
  }
}

async function main() {
  const want = (arg('models', '') || '').split(',').filter(Boolean);
  const tasks = TASKS.slice(0, parseInt(arg('tasks', '9'), 10));
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.mkdirSync(SANDBOX, { recursive: true });

  const exe = process.platform === 'win32' ? path.join(runtimeDir, 'llama-server.exe') : path.join(runtimeDir, 'llama-server');
  if (!fs.existsSync(exe)) {
    console.log('[eval] downloading the runtime');
    const zip = path.join(work, LLAMA_ASSET);
    await download(LLAMA_URL, zip, {});
    const { execFileSync } = require('child_process');
    if (process.platform === 'win32') execFileSync('tar.exe', ['-xf', zip, '-C', runtimeDir]);
    else execFileSync('unzip', ['-o', zip, '-d', runtimeDir]);
    const inner = fs.readdirSync(runtimeDir, { withFileTypes: true }).find((d) => d.isDirectory() && d.name.startsWith('llama-'));
    if (inner) {
      const from = path.join(runtimeDir, inner.name);
      for (const f of fs.readdirSync(from)) fs.renameSync(path.join(from, f), path.join(runtimeDir, f));
      fs.rmSync(from, { recursive: true, force: true });
    }
  }

  const system = systemFor();
  const results = [];
  for (const cand of CANDIDATES) {
    if (want.length && !want.includes(cand.id)) continue;
    try {
      const r = await runModel(cand, tasks, system);
      results.push(r);
      console.log('[eval] RESULT ' + r.id + ' ' + r.score + '/' + r.of + ' in ' + Math.round(r.ms / 1000) + 's');
      fs.writeFileSync(path.join(work, 'results.json'), JSON.stringify(results, null, 2));
      // A 4B that cannot execute stops the run early; the 9B is only tried if asked for.
      if (want.length && r.score < r.of / 2 && !want.includes('qwen35-9b-abliterated')) break;
    } catch (e) {
      console.log('[eval] FAILED ' + cand.id + ': ' + (e && e.message ? e.message : e));
      results.push({ id: cand.id, label: cand.label, error: String(e && e.message ? e.message : e).slice(0, 600) });
      fs.writeFileSync(path.join(work, 'results.json'), JSON.stringify(results, null, 2));
    }
  }
  console.log('\n=== summary ===');
  for (const r of results) {
    console.log(r.error ? (r.id + ': FAILED ' + r.error.slice(0, 120)) : (r.id + ': ' + r.score + '/' + r.of + ' correct tool+args, ' + r.effect + ' real effects, ' + Math.round(r.ms / 1000) + 's'));
  }
  fs.writeFileSync(path.join(work, 'results.json'), JSON.stringify(results, null, 2));
  console.log('results: ' + path.join(work, 'results.json'));
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
