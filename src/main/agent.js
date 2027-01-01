'use strict';
/**
 * The loop that makes this an agent rather than a chat window.
 *
 * He says something, the model picks one tool, the app runs it, the result goes back, and only then
 * does he get an answer. Every step is reported to the window as it happens, so he watches the mind
 * work instead of staring at a spinner.
 *
 * Two rules come from his own words on the phone app and are kept here:
 *  - nothing the mind picks runs without his tap first ("انا عايز كل حاجه بعد اذني"), while what he
 *    types in the terminal runs immediately;
 *  - when the local model is stuck, a bigger model may be asked - but only his question leaves the
 *    machine, never the tool results, the history or the system prompt.
 */

const https = require('https');

const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GROQ_DEFAULT_MODEL = 'llama-3.3-70b-versatile';

const PERSONA_EN = `You are SoulTerm X, the mind inside Ahmed's Windows PC. You do things, you do not describe them.
One step at a time: pick a tool, wait for its result, then either pick the next tool or answer in one or two short sentences.
Use run_command for Windows (PowerShell), wsl_run for the Debian/Linux side, the file tools for files, and net_probe for ping and DNS.
Never invent output. If a tool fails, say what failed and what you would try next.
Answer in the language he wrote in: Egyptian Arabic if he wrote Arabic, English if he wrote English.`;

const PERSONA_AR = `إنت SoulTerm X، العقل اللي جوه كمبيوتر أحمد. إنت بتنفّذ، مش بتوصف.
خطوة واحدة في المرة: اختار أداة، استنى نتيجتها، وبعدين اختار الأداة اللي بعدها أو رد في سطر أو اتنين قصيرين.
استخدم run_command لويندوز (PowerShell)، وwsl_run لجانب الديبيان/لينكس، وأدوات الملفات للملفات، وnet_probe للبينج والـDNS.
ماتخترعش نتايج. لو أداة فشلت، قول فشل إيه وهتعمل إيه بعد كده.
رد بلغة اللي كتب بيها: مصري لو كتب عربي، وإنجليزي لو كتب إنجليزي.`;

const PROTOCOL_EN = `Reply with ONE JSON object and nothing else - no prose, no markdown, no thinking block.
To act: {"tool":"<tool name>","args":{...}}
To speak: {"answer":"<one or two short sentences>"}
The tool names and their arguments are listed below. Never invent a tool name.`;

const PROTOCOL_AR = `رد بكائن JSON واحد وبس - من غير كلام ولا ماركداون ولا بلوك تفكير.
عشان تنفّذ: {"tool":"<اسم الأداة>","args":{...}}
عشان تتكلم: {"answer":"<سطر أو اتنين قصيرين>"}
أسماء الأدوات ووسائطها في اللستة تحت. ماتخترعش اسم أداة.`;

function systemPrompt({ lang, catalogue, rules, askLevel }) {
  const persona = lang === 'ar' ? PERSONA_AR : PERSONA_EN;
  const head = lang === 'ar' ? 'الأدوات المتاحة (اسم(الوسائط): الوظيفة):' : 'Available tools (name(args): what it does):';
  const ask = askLevel === 'always'
    ? (lang === 'ar' ? 'كل أداة بتغيّر الجهاز لازم تستنى إذنه قبل ما تشتغل.' : 'Every tool that changes the machine waits for his approval before it runs.')
    : (lang === 'ar' ? 'الأدوات اللي بتغيّر الجهاز بتشتغل من غير سؤال.' : 'Tools that change the machine run without asking.');
  const extra = (rules || []).filter(Boolean).map((r) => '- ' + r).join('\n');
  const protocol = lang === 'ar' ? PROTOCOL_AR : PROTOCOL_EN;
  return [persona, protocol, ask, extra, head, catalogue].filter(Boolean).join('\n\n');
}

/** Pull one JSON object out of whatever the model wrapped it in. */
function extractCall(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = t.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i += 1) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(t.slice(start, i + 1)); } catch (_) { return null; }
      }
    }
  }
  return null;
}

function withTimeout(promise, ms, fallback) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

function postJson(url, body, headers, timeoutMs) {
  const data = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': data.length }, headers || {}),
    }, (res) => {
      let raw = '';
      res.on('data', (d) => { raw += d; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch (_) { /* not json */ }
        if (res.statusCode >= 400) {
          const msg = (parsed && parsed.error && (parsed.error.message || parsed.error.code)) || raw.slice(0, 200);
          const err = new Error('HTTP ' + res.statusCode + ': ' + msg);
          err.status = res.statusCode;
          return reject(err);
        }
        resolve(parsed || {});
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs || 90000, () => req.destroy(new Error('the request took too long')));
    req.write(data);
    req.end();
  });
}

class Agent {
  constructor(opts) {
    this.llama = opts.llama;
    this.tools = opts.tools;
    this.store = opts.store;
    this.models = opts.models;
    this.log = opts.log;                 // (entry) => void  action log
    this.onEvent = opts.onEvent;         // (event) => void  live steps to the window
    this.confirm = opts.confirm;         // (req) => Promise<boolean>
    this.history = [];
    this.busy = false;
  }

  reset() {
    this.history = [];
  }

  settings() {
    return {
      lang: this.store.get('lang', 'ar'),
      askLevel: this.store.get('askLevel', 'always'),
      rules: this.store.get('rules', []),
      enabled: this.store.get('enabledTools', null),
      groqKey: this.store.get('groqKey', ''),
      groqModel: this.store.get('groqModel', GROQ_DEFAULT_MODEL),
      maxSteps: this.store.get('maxSteps', 6),
      temperature: this.store.get('temperature', 0.2),
      cloudFallback: this.store.get('cloudFallback', true),
    };
  }

  toolEnabled() {
    const enabled = this.store.get('enabledTools', null);
    if (!enabled || !Array.isArray(enabled)) return () => true;
    return (name) => enabled.includes(name);
  }

  buildMessages(userText) {
    const s = this.settings();
    const system = systemPrompt({
      lang: s.lang,
      catalogue: this.tools.catalogue(this.toolEnabled()),
      rules: s.rules,
      askLevel: s.askLevel,
    });
    const past = this.history.slice(-8);
    return [{ role: 'system', content: system }].concat(past, [{ role: 'user', content: userText }]);
  }

  /** Where the answer comes from: the local model, or Groq when the local one cannot do it. */
  async complete(messages, { useTools = false } = {}) {
    const s = this.settings();
    const schemas = useTools ? this.tools.schemas(this.toolEnabled()) : null;
    const localReady = !!(this.llama && this.llama.proc);
    let localError = null;
    if (localReady) {
      try {
        const r = await this.llama.chat({
          messages,
          tools: schemas,
          temperature: s.temperature,
          maxTokens: 700,
        });
        return Object.assign({ via: 'local' }, r);
      } catch (e) {
        localError = e;
      }
    }
    if (s.cloudFallback && s.groqKey) {
      this.onEvent({ type: 'status', text: 'local model unavailable, asking Groq' });
      const r = await postJson(GROQ_BASE + '/chat/completions', {
        model: s.groqModel,
        messages,
        tools: schemas || undefined,
        tool_choice: schemas ? 'auto' : undefined,
        temperature: s.temperature,
        max_tokens: 700,
      }, { Authorization: 'Bearer ' + s.groqKey }, 90000);
      const msg = (r.choices && r.choices[0] && r.choices[0].message) || {};
      return { via: 'groq', message: msg, usage: r.usage || {}, timings: {} };
    }
    if (localError) throw localError;
    const ar = s.lang === 'ar';
    throw new Error(s.groqKey
      ? (ar ? 'الموديل المحلي مش شغال، وGroq مقفول من الإعدادات.' : 'the local model is not running and Groq is switched off')
      : (ar ? 'مفيش موديل متثبت لسه. افتح الموديلات ونزّل واحد، أو ضيف مفتاح Groq من الإعدادات.' : 'no model is installed yet. Open Models and install one, or add a Groq key in Settings.'));
  }

  /**
   * One turn. Returns the final answer text.
   * Events: status, step, tool, answer, error, confirm.
   */
  async ask(userText) {
    if (this.busy) throw new Error('the mind is still working on the last thing');
    this.busy = true;
    const s = this.settings();
    const started = Date.now();
    try {
      const messages = this.buildMessages(userText);
      this.onEvent({ type: 'user', text: userText });
      const called = [];
      for (let step = 0; step < s.maxSteps; step += 1) {
        this.onEvent({ type: 'status', text: step === 0 ? 'thinking' : 'working' });
        const r = await this.complete(messages, { useTools: false });
        const msg = r.message || {};
        const text = (msg.content || '').trim();
        const parsed = extractCall(text);
        const calls = (msg.tool_calls && msg.tool_calls.length)
          ? msg.tool_calls
          : (parsed && parsed.tool ? [{ id: 'c' + step, type: 'function', function: { name: String(parsed.tool), arguments: JSON.stringify(parsed.args || {}) } }] : []);
        if (!calls.length) {
          const spoken = parsed && parsed.answer ? String(parsed.answer) : text;
          const answer = spoken || (s.lang === 'ar' ? 'مفهمتش الطلب ده.' : "I couldn't make sense of that.");
          this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: answer });
          if (this.history.length > 40) this.history = this.history.slice(-40);
          this.onEvent({ type: 'answer', text: answer, via: r.via, ms: Date.now() - started, steps: called.length });
          return answer;
        }
        // One tool per step: the phone app does the same, and it keeps the card honest.
        const call = calls[0];
        const fn = call.function || {};
        const name = fn.name || '';
        let args = {};
        try {
          args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : (fn.arguments || {});
        } catch (_) {
          args = {};
        }
        called.push(name);
        messages.push({ role: 'assistant', content: text, tool_calls: [call] });
        const spec = this.tools.spec(name);
        const verdict = this.tools.verdictFor(name, args);
        // Anything that changes the machine or sends something off it always stops at the card.
        // "Always ask" only widens that to reads; it can never narrow it.
        const mustAsk = !!spec && (
          verdict !== 'read_only' ||
          spec.writes === true ||
          s.askLevel === 'always'
        );
        if (mustAsk) {
          const approved = await withTimeout(this.confirm({
            tool: name,
            title: spec ? spec.titleEn : name,
            args,
            verdict,
            command: args.command || args.path || args.target || args.url || '',
          }), 10 * 60 * 1000, false);
          if (!approved) {
            const refusal = s.lang === 'ar' ? 'خلاص، ماعملتهاش.' : "Stopped - I didn't run it.";
            messages.push({ role: 'tool', tool_call_id: call.id || '0', content: 'the user refused this action' });
            this.log({ tool: name, args, ok: false, note: 'refused by the user' });
            this.onEvent({ type: 'answer', text: refusal, via: r.via, ms: Date.now() - started, steps: called.length });
            this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: refusal });
            return refusal;
          }
        }
        this.onEvent({ type: 'tool', name, args, title: spec ? spec.titleEn : name });
        const out = await this.tools.execute(name, args, this.toolEnabled());
        this.log({ tool: name, args, ok: out.ok, note: out.text.slice(0, 400) });
        this.onEvent({ type: 'toolResult', name, ok: out.ok, text: out.text.slice(0, 1200) });
        messages.push({ role: 'tool', tool_call_id: call.id || '0', content: out.text.slice(0, 3000) });
      }
      this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: '(stopped after the step limit)' });
      const stop = s.lang === 'ar'
        ? 'وقفت بعد ' + s.maxSteps + ' خطوات من غير ما أوصل لحل.'
        : 'I stopped after ' + s.maxSteps + ' steps without getting there.';
      this.onEvent({ type: 'answer', text: stop, via: 'local', ms: Date.now() - started, steps: called.length });
      return stop;
    } catch (e) {
      const text = (e && e.message) ? e.message : String(e);
      this.onEvent({ type: 'error', text });
      return '';
    } finally {
      this.busy = false;
    }
  }

  /** The bigger model, for a question the local one could not handle. Only his words leave. */
  async escalate(question) {
    const s = this.settings();
    if (!s.groqKey) throw new Error('no Groq key is set');
    const r = await postJson(GROQ_BASE + '/chat/completions', {
      model: s.groqModel,
      messages: [
        { role: 'system', content: PERSONA_EN },
        { role: 'user', content: String(question) },
      ],
      temperature: 0.3,
      max_tokens: 900,
    }, { Authorization: 'Bearer ' + s.groqKey }, 90000);
    const msg = (r.choices && r.choices[0] && r.choices[0].message) || {};
    return (msg.content || '').trim();
  }
}

module.exports = { Agent, systemPrompt, extractCall, GROQ_DEFAULT_MODEL, GROQ_BASE };
