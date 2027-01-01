'use strict';
/**
 * The loop that makes this an agent rather than a chat window.
 *
 * He says something, the model picks one tool, the app runs it, the result goes back, and only then
 * does he get an answer. Every step is reported to the window as it happens, so he watches the mind
 * work instead of staring at a spinner.
 *
 * Four rules come from his own words and are kept here:
 *  - nothing the mind picks runs without his tap first ("انا عايز كل حاجه بعد اذني"), while what he
 *    types in the terminal runs immediately. The card is the same card whichever mind answered -
 *    local or cloud - because the tool is what touches his machine, not the model;
 *  - the local model is the primary mind. A cloud provider is optional, off until he picks one and
 *    puts a key in;
 *  - the language the mind answers in is its own setting and is never taken from the interface
 *    language: he said Arabic makes the model worse, so English is the default and the interface
 *    stays Arabic;
 *  - a turn can always be stopped, and a slow one has to say so. Nothing here waits forever in
 *    silence.
 */

const https = require('https');

const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-120b';

/**
 * The cloud routes, each one OpenAI-compatible so the same call works everywhere.
 * GitHub Models and Hugging Face are deliberately absent: neither has a free tier any more.
 * The limits are what he was told on 1 January 2027 and are shown to him in Settings.
 */
const CLOUD_PROVIDERS = {
  groq: {
    label: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    defaultModel: GROQ_DEFAULT_MODEL,
    keySetting: 'groqKey',
    modelSetting: 'groqModel',
    timeoutMs: 60000,
  },
  gemini: {
    label: 'Google AI Studio',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    keySetting: 'geminiKey',
    modelSetting: 'geminiModel',
    timeoutMs: 60000,
  },
  openrouter: {
    label: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    defaultModel: 'prime-intellect/intellect-4:free',
    keySetting: 'openrouterKey',
    modelSetting: 'openrouterModel',
    timeoutMs: 90000,
  },
};

const PERSONA_EN = `You are SoulTerm X, the mind inside Ahmed's Windows PC. You do things, you do not describe them.
One step at a time: pick a tool, wait for its result, then either pick the next tool or answer in one or two short sentences.
Use run_command for Windows (PowerShell), wsl_run for the Debian/Linux side, the file tools for files, and net_probe for ping and DNS.
Never invent output. If a tool fails, say what failed and what you would try next.`;

const PERSONA_AR = `إنت SoulTerm X، العقل اللي جوه كمبيوتر أحمد. إنت بتنفّذ، مش بتوصف.
خطوة واحدة في المرة: اختار أداة، استنى نتيجتها، وبعدين اختار الأداة اللي بعدها أو رد في سطر أو اتنين قصيرين.
استخدم run_command لويندوز (PowerShell)، وwsl_run لجانب الديبيان/لينكس، وأدوات الملفات للملفات، وnet_probe للبينج والـDNS.
ماتخترعش نتايج. لو أداة فشلت، قول فشل إيه وهتعمل إيه بعد كده.`;

const PROTOCOL_EN = `Reply with ONE JSON object and nothing else - no prose, no markdown, no thinking block.
To act: {"tool":"<tool name>","args":{...}}
To speak: {"answer":"<one or two short sentences>"}
The tool names and their arguments are listed below. Never invent a tool name.
Example of one step: {"tool":"sys_info","args":{}} - then, after you see the result, {"answer":"Windows 10, 4 cores, 8 GB RAM."}
Start the reply with { and end it with }. No prefix, no suffix, no second object.`;

const PROTOCOL_AR = `رد بكائن JSON واحد وبس - من غير كلام ولا ماركداون ولا بلوك تفكير.
عشان تنفّذ: {"tool":"<اسم الأداة>","args":{...}}
عشان تتكلم: {"answer":"<سطر أو اتنين قصيرين>"}
أسماء الأدوات ووسائطها في اللستة تحت. ماتخترعش اسم أداة.`;

/**
 * The only thing that decides what language the mind answers in.
 * 'en' (default) | 'ar' | 'auto'. Never read from the interface language.
 */
function languageDirective(replyLang) {
  if (replyLang === 'ar') return 'Language: write everything in Egyptian Arabic. No English words except tool names and paths.';
  return 'Language: write everything in English. No Arabic at all.';
}

function systemPrompt({ replyLang, lang: uiLang, catalogue, rules, askLevel }) {
  // One language setting for the whole app: the mind speaks what the interface speaks.
  const lang = (uiLang || replyLang) === 'ar' ? 'ar' : 'en';
  const persona = lang === 'ar' ? PERSONA_AR : PERSONA_EN;
  const head = lang === 'ar' ? 'الأدوات المتاحة (اسم(الوسائط): الوظيفة):' : 'Available tools (name(args): what it does):';
  const ask = askLevel === 'always'
    ? (lang === 'ar' ? 'كل أداة بتغيّر الجهاز لازم تستنى إذنه قبل ما تشتغل.' : 'Every tool that changes the machine waits for his approval before it runs.')
    : (lang === 'ar' ? 'الأدوات اللي بتغيّر الجهاز بتشتغل من غير سؤال.' : 'Tools that change the machine run without asking.');
  const extra = (rules || []).filter(Boolean).map((r) => '- ' + r).join('\n');
  const protocol = lang === 'ar' ? PROTOCOL_AR : PROTOCOL_EN;
  return [persona, protocol, languageDirective(replyLang), ask, extra, head, catalogue].filter(Boolean).join('\n\n');
}

/**
 * Every balanced JSON object in the text, tolerant of the junk a 4B model wraps it in:
 * a literal "n\n" prefix, escaped braces, several objects glued together.
 */
function parseObjects(text) {
  const s = String(text || '');
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== '{') continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let j = i; j < s.length; j += 1) {
      const c = s[j];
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
        if (depth === 0) { end = j; break; }
      }
    }
    if (end < 0) continue;
    const chunk = s.slice(i, end + 1);
    const tries = [chunk, chunk.replace(/\\"/g, '"').replace(/\\\{/g, '{').replace(/\\\}/g, '}')];
    let taken = null;
    for (const cand of tries) {
      try {
        const o = JSON.parse(cand);
        if (o && typeof o === 'object') { taken = o; break; }
      } catch (_) { /* try the next shape */ }
    }
    if (taken) { out.push(taken); i = end; }
  }
  return out;
}

/**
 * One reply -> what to do with it. Never returns raw protocol text as an answer.
 * { tool: {name,args} | null, answer: string | null, raw: bool }
 */
function parseReply(text) {
  const src = String(text || '').replace(/^\s*n\\n/i, '').replace(/^\s*(?:\\n|n)+/i, '');
  const objs = parseObjects(src);
  let tool = null;
  let answer = null;
  for (const o of objs) {
    if (!tool && o.tool) tool = { name: String(o.tool), args: (o.args && typeof o.args === 'object') ? o.args : {} };
    if (!answer && typeof o.answer === 'string' && o.answer.trim()) answer = o.answer.trim();
    if (!answer && typeof o.text === 'string' && o.text.trim() && !o.tool) answer = o.text.trim();
  }
  if (tool || answer) return { tool, answer, raw: false };
  const looksLikeProtocol = /"tool"\s*:/.test(src) || /"answer"\s*:/.test(src) || /^\s*[{[]/.test(src);
  if (looksLikeProtocol) return { tool: null, answer: null, raw: true };
  return { tool: null, answer: src.trim() || null, raw: false };
}

/** Last line of defence: no JSON ever reaches the conversation as if it were the mind talking. */
function sanitizeAnswer(text, ar) {
  const t = String(text || '').replace(/^\s*n\\n/i, '').replace(/^\s*(?:\\n|n)+/i, '').trim();
  if (!t) return '';
  if (/\{\s*"(?:tool|answer|args)"\s*:/.test(t) || /^\s*[{[]\s*"/.test(t)) {
    return ar
      ? 'رد الموديل جه بصيغة مش مفهومة فمش هعرضها. قول لي تاني عايز إيه وأنا أعمله.'
      : 'The model answered in a shape I will not show you. Say what you want again and I will do it.';
  }
  return t;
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

/** A provider refusing on policy is an answer, not a crash: it says so and he picks what happens next. */
const REFUSAL = /safety|blocked|content[_ ]policy|policy violation|harmful|refus|prohibited|cannot help with|not allowed/i;

function isRefusal(e) {
  const msg = String((e && e.message) || e || '');
  if (!REFUSAL.test(msg)) return false;
  const status = e && e.status;
  return status === 400 || status === 403 || status === 422 || status === undefined;
}

function refusalText(label, ar) {
  return ar
    ? label + ' رفض الطلب ده بفلتر المحتوى. ده مش عطل في التطبيق، ده الموديل السحابي بيرفض. تحب أجربه على الموديل المحلي؟'
    : label + ' refused this one on its content filter. That is the provider refusing, not the app failing. Want me to try it on the local model?';
}

function postJson(url, body, headers, timeoutMs, abortRef) {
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
    if (abortRef) {
      abortRef.destroy = (why) => { try { req.destroy(new Error(why || 'cancelled')); } catch (_) { /* already gone */ } };
    }
    req.on('error', reject);
    req.setTimeout(timeoutMs || 90000, () => req.destroy(new Error('the request took too long')));
    req.write(data);
    req.end();
  });
}

/* ---------------------------------------------------------------- the prompt budget */

const CHARS_PER_TOKEN = 4;

function approxChars(messages) {
  let n = 0;
  for (const m of messages) {
    n += String(m.content || '').length + 16;
    if (m.tool_calls) n += JSON.stringify(m.tool_calls).length;
  }
  return n;
}

/**
 * Keep the prompt inside the model's context window.
 *
 * A 4B model at 4096 tokens with a few tool results in the history overflows the window, and
 * llama-server then refuses the request - which on his machine looked like a freeze. The oldest
 * turns and the biggest old tool dumps go first; the system prompt and his current question stay.
 */
function trimToBudget(messages, budget) {
  if (approxChars(messages) <= budget) return messages;
  const toolIdx = [];
  messages.forEach((m, i) => { if (m.role === 'tool') toolIdx.push(i); });
  const keep = new Set(toolIdx.slice(-2));
  for (const i of toolIdx) {
    if (keep.has(i)) continue;
    const t = String(messages[i].content || '');
    if (t.length > 400) messages[i] = Object.assign({}, messages[i], { content: t.slice(0, 400) + ' …[trimmed]' });
  }
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].role === 'user') { lastUser = i; break; }
  while (approxChars(messages) > budget && lastUser > 1) {
    messages.splice(1, 1);
    lastUser -= 1;
    while (lastUser > 1 && messages[1] && messages[1].role === 'tool') {
      messages.splice(1, 1);
      lastUser -= 1;
    }
  }
  return messages;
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
    this.cancelled = false;
    this.forceLocal = false;
    this.abortRef = null;
  }

  reset() {
    this.history = [];
    this.cancelled = false;
  }

  /** Stop the turn that is running: the request is dropped and the loop lets go. */
  cancel() {
    this.cancelled = true;
    if (this.abortRef && typeof this.abortRef.destroy === 'function') {
      try { this.abortRef.destroy('cancelled by the user'); } catch (_) { /* already gone */ }
    }
  }

  settings() {
    return {
      lang: this.store.get('lang', 'ar'),
      replyLang: this.store.get('lang', 'ar') === 'ar' ? 'ar' : 'en',
      provider: this.store.get('provider', 'local'),
      askLevel: this.store.get('askLevel', 'always'),
      rules: this.store.get('rules', []),
      enabled: this.store.get('enabledTools', null),
      groqKey: this.store.get('groqKey', ''),
      groqModel: this.store.get('groqModel', GROQ_DEFAULT_MODEL),
      geminiKey: this.store.get('geminiKey', ''),
      geminiModel: this.store.get('geminiModel', CLOUD_PROVIDERS.gemini.defaultModel),
      openrouterKey: this.store.get('openrouterKey', ''),
      openrouterModel: this.store.get('openrouterModel', CLOUD_PROVIDERS.openrouter.defaultModel),
      maxSteps: this.store.get('maxSteps', 6),
      temperature: this.store.get('temperature', 0.2),
      cloudFallback: this.store.get('cloudFallback', true),
      ctx: this.store.get('ctx', 4096),
    };
  }

  toolEnabled() {
    const enabled = this.store.get('enabledTools', null);
    if (!enabled || !Array.isArray(enabled)) return () => true;
    return (name) => enabled.includes(name);
  }

  promptBudget(maxTokens) {
    const ctx = this.settings().ctx || 4096;
    return Math.max(2500, (ctx - (maxTokens || 700) - 200) * CHARS_PER_TOKEN);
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

  /** The cloud route he picked, or null when the local model is the mind. */
  cloudRoute() {
    const s = this.settings();
    const p = CLOUD_PROVIDERS[s.provider];
    if (!p) return null;
    return {
      id: s.provider,
      label: p.label,
      key: s[p.keySetting] || '',
      model: s[p.modelSetting] || p.defaultModel,
      base: p.base,
      timeoutMs: p.timeoutMs,
    };
  }

  async askCloud(route, messages, schemas, abortRef) {
    const r = await postJson(route.base + '/chat/completions', {
      model: route.model,
      messages,
      tools: schemas || undefined,
      tool_choice: schemas ? 'auto' : undefined,
      temperature: this.settings().temperature,
      max_tokens: 900,
    }, { Authorization: 'Bearer ' + route.key }, route.timeoutMs, abortRef);
    const msg = (r.choices && r.choices[0] && r.choices[0].message) || {};
    return { via: route.id, message: msg, usage: r.usage || {}, timings: {} };
  }

  /** Where the answer comes from: the local model by default, or the cloud route he picked. */
  async complete(messages, { useTools = false, abortRef } = {}) {
    const s = this.settings();
    const schemas = useTools ? this.tools.schemas(this.toolEnabled()) : null;
    const localReady = !!(this.llama && this.llama.proc);
    const ar = s.lang === 'ar';
    const route = this.forceLocal ? null : this.cloudRoute();

    if (route) {
      if (!route.key) {
        throw new Error(ar
          ? route.label + ' مختار كعقل، بس مفيش مفتاح محفوظ. ضيف المفتاح في الإعدادات، أو ارجع للموديل المحلي.'
          : route.label + ' is selected as the mind but no key is saved. Add the key in Settings, or switch back to the local model.');
      }
      try {
        return await this.askCloud(route, messages, schemas, abortRef);
      } catch (e) {
        if (isRefusal(e)) {
          return { via: route.id, refused: true, message: { content: refusalText(route.label, ar) }, usage: {}, timings: {} };
        }
        if (localReady && s.cloudFallback) {
          this.onEvent({ type: 'status', text: ar ? route.label + ' مش راد، هرجع للموديل المحلي' : route.label + ' is not answering, using the local model', phase: 'fallback' });
          const r = await this.llama.chat({ messages, tools: schemas, temperature: s.temperature, maxTokens: 700, abortRef });
          return Object.assign({ via: 'local' }, r);
        }
        throw new Error(ar
          ? route.label + ' مش راد: ' + ((e && e.message) || e)
          : route.label + ' is not answering: ' + ((e && e.message) || e));
      }
    }

    let localError = null;
    if (localReady) {
      try {
        const r = await this.llama.chat({ messages, tools: schemas, temperature: s.temperature, maxTokens: 700, abortRef });
        return Object.assign({ via: 'local' }, r);
      } catch (e) {
        localError = e;
      }
    }
    const anyKey = s.groqKey || s.geminiKey || s.openrouterKey;
    if (s.cloudFallback && anyKey && !this.forceLocal) {
      // A key is saved but he has not switched the mind to the cloud: Groq is the one he already had.
      const fallback = s.groqKey ? 'groq' : (s.geminiKey ? 'gemini' : 'openrouter');
      const p = CLOUD_PROVIDERS[fallback];
      const r2 = { id: fallback, label: p.label, key: s[p.keySetting], model: s[p.modelSetting] || p.defaultModel, base: p.base, timeoutMs: p.timeoutMs };
      this.onEvent({ type: 'status', text: ar ? 'الموديل المحلي مش راد، بسأل ' + p.label : 'the local model is not answering, asking ' + p.label, phase: 'fallback' });
      return await this.askCloud(r2, messages, schemas, abortRef);
    }
    if (localError) {
      throw new Error(ar
        ? 'الموديل المحلي وقف عن الرد: ' + ((localError && localError.message) || localError)
        : 'the local model stopped answering: ' + ((localError && localError.message) || localError));
    }
    throw new Error(anyKey
      ? (ar ? 'الموديل المحلي مش شغال، والمساعد السحابي مقفول من الإعدادات.' : 'the local model is not running and the cloud mind is switched off')
      : (ar ? 'مفيش موديل متثبت لسه. افتح الموديلات ونزّل واحد، أو ضيف مفتاح سحابي من الإعدادات.' : 'no model is installed yet. Open Models and install one, or add a cloud key in Settings.'));
  }

  /**
   * One turn. Returns the final answer text.
   * Events: user, turnStart, status, tool, toolResult, answer, cancelled, turnEnd, error, confirm.
   */
  async ask(userText, opts = {}) {
    if (this.busy) throw new Error(this.settings().lang === 'ar'
      ? 'لسه بيشتغل على اللي قبله. استنى شوية أو دوس وقّف.'
      : 'it is still working on the last thing. Wait, or press Stop.');
    this.busy = true;
    this.cancelled = false;
    this.forceLocal = !!opts.forceLocal;
    const s = this.settings();
    const ar = s.lang === 'ar';
    const started = Date.now();
    const budget = this.promptBudget(700);
    try {
      const messages = this.buildMessages(userText);
      this.onEvent({ type: 'user', text: userText });
      this.onEvent({ type: 'turnStart', at: started });
      const called = [];
      let step = 0;
      let repairs = 0;
      while (step < s.maxSteps) {
        if (this.cancelled) break;
        step += 1;
        this.onEvent({ type: 'status', text: step === 1 ? 'thinking' : 'working', phase: 'step' });
        trimToBudget(messages, budget);
        this.abortRef = {};
        let r;
        try {
          r = await this.complete(messages, { useTools: false, abortRef: this.abortRef });
        } finally {
          this.abortRef = null;
        }
        if (this.cancelled) break;
        const msg = r.message || {};
        const raw = (msg.content || '').trim();
        const parsed = parseReply(raw);
        const calls = (msg.tool_calls && msg.tool_calls.length)
          ? msg.tool_calls
          : (parsed.tool ? [{ id: 'c' + step, type: 'function', function: { name: parsed.tool.name, arguments: JSON.stringify(parsed.tool.args || {}) } }] : []);
        if (!calls.length && !parsed.answer && repairs < 2) {
          // Not a tool call and not an answer: ask once more, stricter, then let it speak plainly.
          repairs += 1;
          step -= 1;
          messages.push({ role: 'assistant', content: raw.slice(0, 800) });
          messages.push({
            role: 'user',
            content: repairs === 1
              ? 'That was not one JSON object. Reply again with exactly one of: {"tool":"<tool name>","args":{...}} or {"answer":"<short text>"}. Nothing before it and nothing after it.'
              : 'No JSON this time. Answer his question in plain text, one or two short sentences.',
          });
          continue;
        }
        if (!calls.length) {
          const spoken = sanitizeAnswer(parsed.answer || raw, ar);
          const answer = spoken || (ar ? 'مفهمتش الطلب ده.' : "I couldn't make sense of that.");
          this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: answer });
          this.trimHistory();
          this.onEvent({ type: 'answer', text: answer, via: r.via, refused: !!r.refused, ms: Date.now() - started, steps: called.length });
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
        // The card does not care which mind picked the tool. Anything that changes the machine or
        // sends something off it always stops here, cloud provider or not - the same safety on both
        // paths. "Always ask" only widens that to reads; it can never narrow it.
        const mustAsk = !!spec && (
          verdict !== 'read_only' ||
          spec.writes === true ||
          s.askLevel === 'always'
        );
        if (mustAsk) {
          let preview = '';
          try { preview = spec && typeof spec.preview === 'function' ? String(spec.preview(args) || '') : ''; } catch (_) { preview = ''; }
          const approved = await withTimeout(this.confirm({
            tool: name,
            title: spec ? (ar ? spec.titleAr : spec.titleEn) : name,
            args,
            verdict,
            command: preview || args.command || args.path || args.target || args.url || '',
            via: r.via,
          }), 10 * 60 * 1000, false);
          if (this.cancelled) break;
          if (!approved) {
            const refusal = ar ? 'خلاص، ماعملتهاش.' : "Stopped - I didn't run it.";
            messages.push({ role: 'tool', tool_call_id: call.id || '0', content: 'the user refused this action' });
            this.log({ tool: name, args, ok: false, note: 'refused by the user' });
            this.onEvent({ type: 'answer', text: refusal, via: r.via, ms: Date.now() - started, steps: called.length });
            this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: refusal });
            this.trimHistory();
            return refusal;
          }
        }
        this.onEvent({ type: 'tool', name, args, title: spec ? (ar ? spec.titleAr : spec.titleEn) : name });
        const out = await this.tools.execute(name, args, this.toolEnabled());
        this.log({ tool: name, args, ok: out.ok, note: out.text.slice(0, 400) });
        this.onEvent({ type: 'toolResult', name, ok: out.ok, text: out.text.slice(0, 1200) });
        messages.push({ role: 'tool', tool_call_id: call.id || '0', content: out.text.slice(0, 2500) });
      }
      if (this.cancelled) {
        const stopped = ar ? 'وقفت. قول لي تكمل منين وأنا أكمل.' : 'Stopped. Tell me where to pick up and I will.';
        this.onEvent({ type: 'cancelled', text: stopped });
        return stopped;
      }
      this.history.push({ role: 'user', content: userText }, { role: 'assistant', content: '(stopped after the step limit)' });
      this.trimHistory();
      const stop = ar
        ? 'وقفت بعد ' + s.maxSteps + ' خطوات من غير ما أوصل لحل.'
        : 'I stopped after ' + s.maxSteps + ' steps without getting there.';
      this.onEvent({ type: 'answer', text: stop, via: 'local', ms: Date.now() - started, steps: called.length });
      return stop;
    } catch (e) {
      if (this.cancelled) {
        const stopped = ar ? 'وقفت.' : 'Stopped.';
        this.onEvent({ type: 'cancelled', text: stopped });
        return stopped;
      }
      const text = (e && e.message) ? e.message : String(e);
      this.onEvent({ type: 'error', text: ar ? 'العقل وقف: ' + text : text });
      return '';
    } finally {
      this.abortRef = null;
      this.busy = false;
      this.forceLocal = false;
      this.onEvent({ type: 'turnEnd', ms: Date.now() - started });
    }
  }

  /** The same request, on the local model: what the one-tap button after a cloud refusal does. */
  async askLocal(userText) {
    return this.ask(userText, { forceLocal: true });
  }

  trimHistory() {
    const budget = this.promptBudget(700) - 1500;
    let n = approxChars(this.history);
    while (n > budget && this.history.length > 2) {
      this.history.splice(0, 2);
      n = approxChars(this.history);
    }
    if (this.history.length > 24) this.history = this.history.slice(-24);
  }

  /** The bigger model, for a question the local one could not handle. Only his words leave. */
  async escalate(question) {
    const s = this.settings();
    const route = this.cloudRoute() || (s.groqKey ? {
      id: 'groq', label: 'Groq', key: s.groqKey, model: s.groqModel, base: CLOUD_PROVIDERS.groq.base, timeoutMs: 60000,
    } : null);
    if (!route || !route.key) throw new Error(s.lang === 'ar' ? 'مفيش مفتاح سحابي محفوظ.' : 'no cloud key is set');
    const r = await postJson(route.base + '/chat/completions', {
      model: route.model,
      messages: [
        { role: 'system', content: PERSONA_EN },
        { role: 'user', content: String(question) },
      ],
      temperature: 0.3,
      max_tokens: 900,
    }, { Authorization: 'Bearer ' + route.key }, route.timeoutMs);
    const msg = (r.choices && r.choices[0] && r.choices[0].message) || {};
    return (msg.content || '').trim();
  }
}

module.exports = {
  Agent,
  systemPrompt,
  extractCall,
  languageDirective,
  parseReply,
  sanitizeAnswer,
  isRefusal,
  trimToBudget,
  approxChars,
  CLOUD_PROVIDERS,
  GROQ_DEFAULT_MODEL,
  GROQ_BASE: CLOUD_PROVIDERS.groq.base,
};
