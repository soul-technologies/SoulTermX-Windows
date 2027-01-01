'use strict';
/* SoulTerm X for Windows - the window. It asks, the main process decides. */

const S = {
  lang: 'ar',
  settings: {},
  info: {},
  tools: [],
  models: null,
  term: null,
  termStarted: false,
  busy: false,
  debianBusy: null,
  lastUserText: '',
  status: null,
  statusLabel: '',
  convId: null,
};

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const tr = (key) => window.I18N.t(S.lang, key);

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
  }
  (children || []).forEach((c) => node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
  return node;
}

function toast(text, ms) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), ms || 2600);
}

/* ------------------------------------------------------------ language */

function applyLang() {
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
  $$('[data-i18n]').forEach((n) => { n.textContent = tr(n.dataset.i18n); });
  $$('[data-i18n-ph]').forEach((n) => { n.placeholder = tr(n.dataset.i18nPh); });
  $$('[data-lang]').forEach((b) => b.classList.toggle('active', b.dataset.lang === S.lang));
  $$('[data-ask]').forEach((b) => b.classList.toggle('active', b.dataset.ask === S.settings.askLevel));
  $$('[data-provider]').forEach((b) => b.classList.toggle('active', b.dataset.provider === (S.settings.provider || 'local')));
  renderModels();
  renderTools();
  renderPrograms();
  renderLog();
  updateMindState();
}

/* ------------------------------------------------------------ tabs */

function showTab(name) {
  $$('.navItem').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + name));
  if (name === 'terminal') ensureTerminal();
  if (name === 'models') refreshModels();
  if (name === 'programs') { renderPrograms(); refreshWsl(); }
  if (name === 'log') renderLog();
}

$$('.navItem').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.goto)));

/* ------------------------------------------------------------ chat */

function nearBottom() {
  const t = $('#thread');
  return t.scrollHeight - t.scrollTop - t.clientHeight < 120;
}

/** Follow the newest line, but never yank the thread while he is reading back. */
function scrollToEnd() {
  const t = $('#thread');
  if (!t) return;
  t.scrollTop = t.scrollHeight;
}

function addMsg(kind, text, cls) {
  const stick = nearBottom();
  const node = el('div', { class: 'msg ' + kind + (cls ? ' ' + cls : ''), text });
  $('#thread').appendChild(node);
  if (stick || kind === 'user') scrollToEnd();
  return node;
}

function addStep(html) {
  const stick = nearBottom();
  const node = el('div', { class: 'step', html });
  $('#thread').appendChild(node);
  if (stick) scrollToEnd();
  return node;
}

/** One status line per turn, updated in place. Never a stack of "thinking" rows. */
function startStatus(label) {
  if (S.status) { setStatus(label); return S.status; }
  const node = addStep('<span class="typing"><span></span><span></span><span></span></span><span class="statusText"></span>');
  node.dataset.status = '1';
  S.status = node;
  S.statusLabel = label;
  const t = node.querySelector('.statusText');
  if (t) t.textContent = label;
  return node;
}

function setStatus(label) {
  S.statusLabel = label;
  if (!S.status) { startStatus(label); return; }
  const t = S.status.querySelector('.statusText');
  if (t) t.textContent = label;
}

function endStatus() {
  if (S.status) { S.status.remove(); }
  S.status = null;
}

let turnTimer = null;
let turnStarted = 0;

/** A turn is never silent: the clock runs and Stop is always there. */
function startTurnClock() {
  turnStarted = Date.now();
  const chip = $('#chatTimer');
  const stop = $('#btnStop');
  if (chip) chip.classList.remove('hidden');
  if (stop) stop.classList.remove('hidden');
  clearInterval(turnTimer);
  const tick = () => {
    const s = Math.round((Date.now() - turnStarted) / 1000);
    const c = $('#chatTimer');
    if (c) c.textContent = tr('chat.elapsed') + ' ' + s + tr('unit.sec');
    if (S.status) {
      const label = S.status.querySelector('.statusText');
      if (label) label.textContent = (S.statusLabel || tr('chat.thinking')) + ' · ' + s + tr('unit.sec');
    }
  };
  tick();
  turnTimer = setInterval(tick, 1000);
}

function endTurnClock() {
  clearInterval(turnTimer);
  turnTimer = null;
  const chip = $('#chatTimer');
  const stop = $('#btnStop');
  if (chip) { chip.classList.add('hidden'); chip.textContent = ''; }
  if (stop) stop.classList.add('hidden');
}

async function runTurn(call, text) {
  if (S.busy) return;
  S.busy = true;
  $('#send').disabled = true;
  startStatus(tr('chat.thinking'));
  startTurnClock();
  try {
    await call(text);
  } catch (e) {
    addMsg('mind', String(e.message || e), 'small');
  } finally {
    endStatus();
    endTurnClock();
    S.busy = false;
    $('#send').disabled = false;
    scrollToEnd();
  }
}

async function sendMessage(text) {
  const value = String(text || '').trim();
  if (!value) return;
  S.lastUserText = value;
  await runTurn((v) => window.soul.agent.ask(v), value);
}

/** After a cloud refusal: the same request, on his own model. */
async function retryLocal() {
  if (!S.lastUserText) return;
  await runTurn((v) => window.soul.agent.askLocal(v), S.lastUserText);
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#input');
  const v = input.value;
  input.value = '';
  input.style.height = 'auto';
  sendMessage(v);
});
$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#composer').dispatchEvent(new Event('submit'));
  }
});
$('#input').addEventListener('input', (e) => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(160, e.target.scrollHeight) + 'px';
});
$('#btnStop').addEventListener('click', async () => {
  try { await window.soul.agent.cancel(); } catch (e) { toast(String(e.message || e)); }
});
$('#btnReset').addEventListener('click', async () => {
  await window.soul.agent.reset();
  await newConv();
});
$('#btnNewConv').addEventListener('click', async () => {
  await window.soul.agent.reset();
  await newConv();
});
$('#btnEscalate').addEventListener('click', async () => {
  const last = $$('.msg.user').pop();
  if (!last) return toast(tr('toast.error'));
  try {
    const answer = await window.soul.agent.escalate(last.textContent);
    addMsg('mind', answer, 'small');
  } catch (e) {
    toast(String(e.message || e));
  }
});

/* ------------------------------------------------------------ conversations */

async function refreshConvList() {
  const host = $('#convList');
  if (!host) return;
  let rows = [];
  try { rows = await window.soul.conv.list(); } catch (e) { rows = []; }
  host.innerHTML = '';
  if (!rows.length) { host.appendChild(el('p', { class: 'hint', text: tr('conv.empty') })); return; }
  rows.forEach((r) => {
    const row = el('div', { class: 'convRow' + (r.id === S.convId ? ' active' : '') });
    const open = el('button', { class: 'convOpen', text: r.title || tr('conv.untitled'), title: r.title || tr('conv.untitled') });
    open.addEventListener('click', () => openConv(r.id));
    const del = el('button', { class: 'convDel', text: '×', title: tr('conv.delete') });
    del.addEventListener('click', async () => {
      if (!window.confirm(tr('conv.confirmDelete'))) return;
      try {
        await window.soul.conv.remove(r.id);
        if (r.id === S.convId) {
          const left = await window.soul.conv.list();
          if (left.length) await openConv(left[0].id);
          else await newConv();
        } else {
          await refreshConvList();
        }
      } catch (e) { toast(String(e.message || e)); }
    });
    row.appendChild(open);
    row.appendChild(del);
    host.appendChild(row);
  });
}

async function newConv() {
  // Nothing is written to disk until he actually says something, so an empty conversation never
  // shows up in the list beside the chat.
  S.convId = null;
  S.lastUserText = '';
  $('#thread').innerHTML = '';
  try { await window.soul.agent.load([]); } catch (e) { /* the chat still works */ }
  await refreshConvList();
}

async function openConv(id) {
  try {
    const c = await window.soul.conv.get(id);
    if (!c) return;
    S.convId = c.id;
    const t = $('#thread');
    t.innerHTML = '';
    (c.entries || []).forEach((e) => {
      if (e.kind === 'toolOut') { t.appendChild(el('div', { class: 'toolOut' + (e.ok === false ? ' fail' : ''), text: e.text })); return; }
      if (e.kind === 'step') { t.appendChild(el('div', { class: 'step', text: e.text })); return; }
      if (e.kind === 'small') { t.appendChild(el('div', { class: 'msg mind small', text: e.text })); return; }
      t.appendChild(el('div', { class: 'msg ' + (e.kind === 'user' ? 'user' : 'mind'), text: e.text }));
    });
    const hist = [];
    (c.entries || []).forEach((e) => {
      if (e.kind === 'user') hist.push({ role: 'user', content: e.text });
      else if (e.kind === 'mind') hist.push({ role: 'assistant', content: e.text });
    });
    await window.soul.agent.load(hist.slice(-12));
    const lastUser = (c.entries || []).filter((e) => e.kind === 'user').pop();
    S.lastUserText = lastUser ? lastUser.text : '';
    scrollToEnd();
    await refreshConvList();
  } catch (e) { toast(String(e.message || e)); }
}

function saveEntry(entry) {
  const write = async () => {
    if (!S.convId) {
      const c = await window.soul.conv.create('');
      S.convId = c.id;
    }
    await window.soul.conv.append(S.convId, entry);
    await refreshConvList();
  };
  write().catch(() => {});
}

/* events from the main process */
window.soul.onEvent((ev) => {
  if (!ev || !ev.type) return;
  if (ev.type === 'user') { addMsg('user', ev.text); saveEntry({ kind: 'user', text: ev.text }); return; }
  if (ev.type === 'status') {
    if (ev.phase === 'ready') { updateMindState(); return; }
    if (ev.phase) updateMindState();
    return;
  }
  if (ev.type === 'tool') {
    setStatus(tr('chat.working') + ' ' + ev.name);
    const args = ev.args || {};
    const preview = args.command || args.path || args.url || args.host || JSON.stringify(args).slice(0, 80);
    addStep('<span class="pill">' + ev.name + '</span><span>' + String(preview).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) + '</span>');
    return;
  }
  if (ev.type === 'toolResult') {
    const out = el('div', { class: 'toolOut' + (ev.ok ? '' : ' fail'), text: ev.text });
    const stick = nearBottom();
    $('#thread').appendChild(out);
    if (stick) scrollToEnd();
    saveEntry({ kind: 'toolOut', text: ev.text, ok: ev.ok });
    return;
  }
  if (ev.type === 'answer') {
    endStatus();
    endTurnClock();
    addMsg('mind', ev.text);
    const meta = [];
    if (ev.steps) meta.push(ev.steps + ' ' + tr('chat.tools'));
    if (ev.ms) meta.push((ev.ms / 1000).toFixed(1) + 's');
    if (ev.via) meta.push(tr('chat.via.' + ev.via));
    if (meta.length) { addMsg('mind', meta.join(' · '), 'small'); saveEntry({ kind: 'small', text: meta.join(' · ') }); }
    saveEntry({ kind: 'mind', text: ev.text, via: ev.via || '' });
    if (ev.refused) {
      const row = el('div', { class: 'step' }, []);
      const b = el('button', { class: 'ghost', text: tr('chat.tryLocal') });
      b.addEventListener('click', () => retryLocal());
      row.appendChild(b);
      $('#thread').appendChild(row);
      scrollToEnd();
    }
    return;
  }
  if (ev.type === 'cancelled') {
    endStatus();
    endTurnClock();
    addMsg('mind', String(ev.text || tr('chat.cancelled')), 'small');
    saveEntry({ kind: 'small', text: String(ev.text || tr('chat.cancelled')) });
    return;
  }
  if (ev.type === 'turnStart') { startTurnClock(); return; }
  if (ev.type === 'turnEnd') { endStatus(); endTurnClock(); return; }
  if (ev.type === 'error') {
    endStatus();
    addMsg('mind', String(ev.text || ''), 'small');
    saveEntry({ kind: 'small', text: String(ev.text || '') });
    toast(String(ev.text || tr('toast.error')));
    return;
  }
  if (ev.type === 'confirm') showConfirm(ev.request);
  if (ev.type === 'modelProgress') onModelProgress(ev.progress);
  if (ev.type === 'terminal') writeTerm(ev.data);
  if (ev.type === 'terminalExit') { toast(tr('term.ended') + ' (' + (ev.info && ev.info.code) + ')'); S.termStarted = false; }
  if (ev.type === 'updateProgress') onUpdateProgress(ev.progress);
  if (ev.type === 'debianProgress') {
    const p = ev.progress || {};
    if (p.phase === 'step') toast(tr('wsl.step') + ' ' + p.step + '/' + p.steps, 4000);
    if (p.phase === 'cancelled') toast(tr('wsl.installCancelled'), 6000);
    return;
  }
  if (ev.type === 'installProgress') {
    const p = ev.progress || {};
    if (p.phase === 'install-output' && p.line) return;
    if (p.phase === 'install-start') toast(tr('programs.installing') + ' ' + (p.name || p.id), 3000);
    return;
  }
});

function showConfirm(req) {
  const body = $('#confirmBody');
  const verdict = tr('confirm.verdict.' + (req.verdict || 'unknown'));
  const lines = [];
  lines.push(req.title + '  (' + verdict + ')');
  if (req.command) lines.push('');
  if (req.command) lines.push(String(req.command));
  const rest = Object.assign({}, req.args || {});
  delete rest.command;
  const extra = Object.keys(rest);
  if (extra.length) {
    lines.push('');
    extra.forEach((k) => lines.push(k + ': ' + String(rest[k]).slice(0, 300)));
  }
  body.textContent = lines.join('\n');
  $('#confirmModal').classList.remove('hidden');
}
$('#confirmYes').addEventListener('click', async () => {
  $('#confirmModal').classList.add('hidden');
  await window.soul.agent.confirm(true);
});
$('#confirmNo').addEventListener('click', async () => {
  $('#confirmModal').classList.add('hidden');
  await window.soul.agent.confirm(false);
});

/* ------------------------------------------------------------ terminal */

function loadCss(href) {
  return new Promise((resolve) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    l.onload = resolve;
    l.onerror = resolve;
    document.head.appendChild(l);
  });
}
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('could not load ' + src));
    document.head.appendChild(s);
  });
}

async function ensureTerminal() {
  if (S.termStarted) return;
  S.termStarted = true;
  const host = $('#termHost');
  host.innerHTML = '';
  const kind = $('#termKind').value;
  try {
    if (!window.Terminal) {
      const vendor = (name) => 'vendor/' + name;
      const nodePath = (p) => '../../node_modules/' + p;
      try {
        await loadCss(vendor('xterm.css'));
        await loadScript(vendor('xterm.js'));
        await loadScript(vendor('addon-fit.js'));
      } catch (_) {
        await loadCss(nodePath('@xterm/xterm/css/xterm.css'));
        await loadScript(nodePath('@xterm/xterm/lib/xterm.js'));
        await loadScript(nodePath('@xterm/addon-fit/lib/addon-fit.js'));
      }
    }
    const term = new window.Terminal({
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      theme: { background: '#05090d', foreground: '#d7e5f2', cursor: '#3ddc97', selectionBackground: '#1c3b4a' },
      cursorBlink: true,
      convertEol: true,
      scrollback: 4000,
    });
    const fit = window.FitAddon ? new window.FitAddon.FitAddon() : null;
    if (fit) term.loadAddon(fit);
    term.open(host);
    if (fit) { try { fit.fit(); } catch (_) { /* ignore */ } }
    S.term = term;
    term.onData((d) => window.soul.term.write(d));
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && e.ctrlKey && e.key.toLowerCase() === 'v') {
        navigator.clipboard.readText().then((txt) => window.soul.term.write(txt)).catch(() => {});
        return false;
      }
      return true;
    });
    window.addEventListener('resize', () => { if (fit) { try { fit.fit(); } catch (_) { /* ignore */ } } });
    const st = await window.soul.term.start(kind, term.cols, term.rows);
    $('#termMode').textContent = st.mode === 'pty' ? 'pty · ' + st.label : 'pipe · ' + st.label;
    $('#termMode').className = 'chip ' + (st.mode === 'pty' ? 'ok' : 'warn');
  } catch (e) {
    // No xterm: still give him a working shell, printed as text.
    const pre = el('pre', { class: 'toolOut', text: '' });
    pre.style.height = '100%';
    pre.style.maxHeight = 'none';
    host.appendChild(pre);
    const st = await window.soul.term.start(kind, 100, 30);
    $('#termMode').textContent = 'text · ' + st.label;
    $('#termMode').className = 'chip warn';
    S.fallbackPre = pre;
    const input = el('input', { class: 'filter', placeholder: 'command…' });
    host.appendChild(input);
    input.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        await window.soul.term.write(input.value + '\r');
        input.value = '';
      }
    });
  }
}

function writeTerm(data) {
  if (S.term) S.term.write(data);
  else if (S.fallbackPre) {
    S.fallbackPre.textContent += data;
    S.fallbackPre.scrollTop = S.fallbackPre.scrollHeight;
  }
}

$('#termRestart').addEventListener('click', async () => {
  S.termStarted = false;
  if (S.term) { try { S.term.dispose(); } catch (_) { /* ignore */ } S.term = null; }
  await window.soul.term.start($('#termKind').value, 100, 30);
  ensureTerminal();
});
$('#termKind').addEventListener('change', async () => {
  S.termStarted = false;
  if (S.term) { try { S.term.dispose(); } catch (_) { /* ignore */ } S.term = null; }
  ensureTerminal();
});

/* ------------------------------------------------------------ programs */

let programData = { rows: [], winget: { available: false }, installing: null };

async function renderPrograms(opts) {
  const host = $('#programList');
  if (!host) return;
  let data;
  try {
    data = await window.soul.programs.list(opts || {});
  } catch (e) { toast(String(e.message || e)); return; }
  programData = data;
  const w = $('#wingetState');
  if (w) {
    w.textContent = data.winget.available ? 'winget ' + (data.winget.version || '') : tr('programs.noWinget');
    w.className = 'chip ' + (data.winget.available ? 'ok' : 'warn');
  }
  const q = ($('#programSearch') && $('#programSearch').value || '').trim().toLowerCase();
  host.innerHTML = '';
  const rows = (data.rows || []).filter((r) => {
    if (!q) return true;
    return (r.name + ' ' + (r.nameAr || '') + ' ' + (r.whatAr || '') + ' ' + (r.whatEn || '')).toLowerCase().includes(q);
  });
  const groups = {};
  rows.forEach((r) => { (groups[r.group] = groups[r.group] || []).push(r); });
  const order = Object.keys(groups);
  order.forEach((g) => {
    const sample = groups[g][0];
    const title = S.lang === 'ar' ? sample.groupAr : sample.groupEn;
    host.appendChild(el('h2', { class: 'hint', text: title + ' · ' + groups[g].length }));
    groups[g].forEach((r) => {
      const title2 = S.lang === 'ar' ? (r.nameAr || r.name) : r.name;
      const what = S.lang === 'ar' ? (r.whatAr || r.whatEn || '') : (r.whatEn || r.whatAr || '');
      const tags = el('div', { class: 'toolMeta' }, [
        el('span', { class: 'tag' + (r.installed ? '' : ' writes'), text: r.installed ? tr('programs.installed') : tr('programs.notInstalled') }),
        el('span', { class: 'tag', text: r.admin === 'yes' ? tr('programs.adminYes') : (r.admin === 'no' ? tr('programs.adminNo') : tr('programs.adminMaybe')) }),
        el('span', { class: 'tag', text: r.sizeMb ? '~' + (r.sizeMb >= 1024 ? (r.sizeMb / 1024).toFixed(1) + ' ' + tr('unit.gb') : r.sizeMb + ' ' + tr('unit.mb')) : tr('programs.sizeUnknown') }),
        r.minutes ? el('span', { class: 'tag', text: tr('programs.minutes') + ' ~' + r.minutes }) : el('span', {}),
        r.needsX ? el('span', { class: 'tag writes', text: tr('programs.needsX') }) : el('span', {}),
        r.wsl1Ar ? el('span', { class: 'tag' + (r.wsl1Blocked ? ' writes' : ''), text: S.lang === 'ar' ? (r.wsl1Ar || '') : (r.wsl1En || '') }) : el('span', {}),
        el('span', { class: 'tag', text: r.wingetId || tr('programs.custom') }),
      ]);
      const actions = el('div', { class: 'modelActions' });
      if (r.installed && r.target) {
        actions.appendChild(el('button', {
          class: 'primary', text: tr('programs.launch'),
          onclick: async () => {
            try { await window.soul.programs.launch(r.id); toast(tr('programs.opened') + ' · ' + title2); }
            catch (e) { toast(String(e.message || e)); }
          },
        }));
      }
      if (!r.installed && r.debian && r.canInstall) {
        actions.appendChild(el('button', {
          class: 'primary', text: tr('programs.install'),
          onclick: () => installDebian(r),
        }));
      }
      if (!r.installed && r.debian && r.wsl1Blocked) {
        actions.appendChild(el('span', { class: 'hint', text: tr('programs.needsWsl2') }));
      } else if (!r.installed && r.debian && !r.canInstall) {
        actions.appendChild(el('span', { class: 'hint', text: tr('programs.needsDebian') }));
      }
      if (!r.installed && r.wingetId && r.canInstall) {
        actions.appendChild(el('button', {
          class: 'primary', text: tr('programs.install'),
          onclick: () => installProgram(r),
        }));
      }
      if (!r.installed && r.wingetId && !r.canInstall) {
        actions.appendChild(el('span', { class: 'hint', text: tr('programs.noWinget') }));
      }
      if (!r.curated) {
        actions.appendChild(el('button', {
          class: 'ghost', text: tr('programs.remove'),
          onclick: async () => { await window.soul.programs.remove(r.id); renderPrograms(); },
        }));
      }
      host.appendChild(el('div', { class: 'modelCard' + (r.installed ? ' sel' : '') }, [
        el('div', {}, [el('h3', { text: title2 }), el('p', { text: what }), tags]),
        actions,
      ]));
    });
  });
  if (!host.children.length) host.appendChild(el('p', { class: 'hint', text: tr('programs.none') }));
}

async function installProgram(row) {
  if (S.installing) { toast(tr('programs.busy')); return; }
  S.installing = row.id;
  toast(tr('programs.installing') + ' ' + (S.lang === 'ar' ? row.nameAr : row.name), 4000);
  try {
    const r = await window.soul.programs.install(row.id);
    if (r && r.ok) toast(tr('programs.installedOk') + ' ' + (S.lang === 'ar' ? row.nameAr : row.name), 5000);
    else { toast(tr('programs.installedFail') + ' · ' + (S.lang === 'ar' ? row.nameAr : row.name), 8000); showDetail(r ? r.text : ''); }
  } catch (e) {
    toast(tr('programs.installedFail') + ': ' + String(e.message || e), 8000);
  } finally {
    S.installing = null;
    renderPrograms({ refresh: true });
  }
}

/** Command output is never a sentence: strip the control codes before anything reaches the window. */
function cleanText(t) {
  return String(t || '')
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\r/g, '')
    .trim();
}

function showDetail(text) {
  const box = $('#wslDetails');
  const pre = $('#wslDetail');
  if (!box || !pre) return;
  const clean = cleanText(text);
  if (!clean) { box.classList.add('hidden'); pre.textContent = ''; return; }
  pre.textContent = clean.slice(-1500);
  box.classList.remove('hidden');
}

/** The WSL state in plain words: what is on, what is missing, and why if a command failed. */
const WSL_BLOCK = {
  'vm-platform': ['wsl.blockVm', 'wsl.fixVm'],
  virtualization: ['wsl.blockVt', 'wsl.fixVt'],
  both: ['wsl.blockBoth', 'wsl.fixBoth'],
  'wsl-not-enabled': ['wsl.blockVm', 'wsl.fixVm'],
  unknown: ['wsl.blockUnknown', 'wsl.fixBoth'],
};

/** Why a registered Debian cannot run, and the one step that unblocks it. */
function wslBlockerLines(st) {
  const pair = WSL_BLOCK[(st && st.blocker) || 'unknown'] || WSL_BLOCK.unknown;
  const lines = [tr('wsl.regNotRunnable') + ' ' + tr(pair[0]), tr(pair[1])];
  if (st && (st.blocker === 'virtualization' || st.blocker === 'both')) {
    // The way out today, with what it costs, before he presses anything.
    lines.push(tr('wsl.wsl1Offer'));
    lines.push(tr('wsl.wsl1Caveat'));
    lines.push(tr('wsl.canSwitchLater'));
  }
  lines.push(tr('wsl.recheck'));
  return lines;
}

const WSL_RESULT = {
  ready: 'wsl.resReady',
  blocked: 'wsl.resBlocked',
  'restart-needed': 'wsl.resRestart',
  declined: 'wsl.resDeclined',
  failed: 'wsl.resFailed',
  manual: 'wsl.resManual',
  already: 'wsl.resAlready',
  cancelled: 'wsl.resCancelled',
};

/** The press's answer first, then the state: the screen never looks untouched after a press. */
function wslBlock(st, note) {
  return (note ? [note, ''] : []).concat(wslLines(st)).join('\n');
}

function wslLines(st) {
  const lines = [];
  if (!st) { lines.push(tr('wsl.stateUnknown')); return lines; }
  if (st.build) lines.push(tr('wsl.build') + ': ' + st.build);
  const hasDistros = !!(st.distros && st.distros.length);
  // One truth per card. When WSL is on but empty, that single sentence carries both facts; there is no
  // separate "enabled" line to be read against it.
  if (!st.enabled) {
    lines.push(tr('wsl.disabled'));
  } else if (!hasDistros) {
    lines.push(tr('wsl.enabledNoDistro'));
  } else {
    lines.push(tr('wsl.enabled'));
    lines.push(tr('wsl.distros') + ': ' + st.distros.map((d) => d.name + (d.state ? ' (' + d.state + (d.version ? ', v' + d.version : '') + ')' : '')).join(' · '));
  }
  if (st.defaultVersion) lines.push(tr('wsl.version') + ': ' + st.defaultVersion);
  // When the verdict line already said Debian is missing, it is not repeated.
  const alreadySaid = st.enabled && !hasDistros && !st.debian;
  if (st.wsl1) {
    lines.push(tr('wsl.onWsl1'));
    lines.push(tr('wsl.wsl1Note'));
  }
  if (st.debian && st.debianRuns === false) {
    // Installed is not the same as working: say which Windows piece is missing.
    lines.push(...wslBlockerLines(st));
  } else if (st.debian && st.debianRuns === null) {
    lines.push(tr('wsl.debianUnconfirmed'));
  } else if (st.debian) {
    lines.push(tr('wsl.debianReady'));
  } else if (!alreadySaid) {
    lines.push(tr('wsl.debianMissing'));
  }
  if (!st.debian) lines.push(tr('wsl.nextSetup'));
  if (st.setupPending) lines.push(tr('wsl.restartStillPending'));
  if (st.debianIncomplete && st.debianIncomplete.length) {
    lines.push(tr('wsl.incomplete') + ': ' + st.debianIncomplete.map((x) => (S.lang === 'ar' ? (x.nameAr || x.name || x.id) : (x.name || x.id))).join(', '));
  }
  if (st.error) {
    if (st.error === 'wsl-not-enabled') lines.push(tr('wsl.errNotEnabled'));
    else if (st.error === 'wsl-status-failed') lines.push(tr('wsl.errStatus'));
    else if (st.error === 'wsl-list-failed') lines.push(tr('wsl.errList'));
  }
  return lines;
}

async function installDebian(row) {
  if (S.debianBusy) { toast(tr('programs.busy')); return; }
  S.debianBusy = row.id;
  const btn = $('#btnDebianStop');
  if (btn) btn.classList.remove('hidden');
  toast(tr('programs.installing') + ' ' + (S.lang === 'ar' ? row.nameAr : row.name) + ' · ~' + row.minutes + tr('programs.minuteUnit'), 6000);
  try {
    const r = await window.soul.debian.install(row.id);
    if (r && r.ok) toast(tr('programs.installedOk') + ' ' + (S.lang === 'ar' ? row.nameAr : row.name), 6000);
    else { toast(tr('programs.installedFail') + ' · ' + (S.lang === 'ar' ? row.nameAr : row.name), 9000); showDetail(r ? r.text : ''); }
  } catch (e) {
    toast(tr('programs.installedFail'), 9000);
    showDetail(String(e.message || e));
  } finally {
    S.debianBusy = null;
    if (btn) btn.classList.add('hidden');
    refreshWsl();
    renderPrograms({ refresh: true });
  }
}

async function refreshWsl() {
  const card = $('#wslCard');
  const text = $('#wslText');
  if (!card || !text) return Promise.resolve(null);
  return (async () => {
    let st = null;
    try { st = await window.soul.wsl.state(); } catch (e) { st = null; }
    if (!st || st.windows === false || st.error === 'not-windows') { card.classList.add('hidden'); return null; }
    card.classList.remove('hidden');
    // The answer to the last press stays on screen above the state: a press that silently turns back
    // into the same picture is the exact complaint this fixes.
    text.textContent = wslBlock(st, S.wslNote);
    // The command lives on its own line with a copy button: it is meant to be run, not retyped.
    const cmd = st.blockerCommand || '';
    const row = $('#wslCmdRow');
    if (row) {
      $('#wslCmd').textContent = cmd;
      row.classList.toggle('hidden', !cmd);
    }
    // The detail of the last press wins over the state's own detail, so an error stays readable.
    if (!S.wslNote) showDetail(st.detail || '');
    if (st.debian) $('#btnWslSetup').classList.add('hidden');
    else $('#btnWslSetup').classList.remove('hidden');
    const stuck = st.debian && st.debianRuns === false && (st.blocker === 'virtualization' || st.blocker === 'both');
    $('#btnWsl1Install').classList.toggle('hidden', !stuck);
    $('#btnWslSwitch2').classList.toggle('hidden', !(st.wsl1 && st.virtualizationProven === true));
    if (st.needsRestart || st.setupPending) $('#btnWslRestart').classList.remove('hidden');
    window.__wslState = st;
    return st;
  })();
}

$('#btnWslSetup').addEventListener('click', async () => {
  const text = $('#wslText');
  const btn = $('#btnWslSetup');
  if (S.wslBusy) return;
  S.wslBusy = true;
  btn.disabled = true;
  $('#btnWslStop').classList.remove('hidden');
  S.wslNote = tr('wsl.working');
  text.textContent = S.wslNote;
  try {
    const r = await window.soul.wsl.setup();
    const code = (r && r.code) || 'failed';
    const key = WSL_RESULT[code] || 'wsl.resFailed';
    S.wslNote = code === 'blocked' ? wslBlockerLines(r).join('\n') : tr(key);
    if (r && r.command) S.wslNote += '\n' + tr('wsl.runManual') + '\n' + r.command;
    if (r && r.detail) showDetail(r.detail);
    if (r && r.restart) $('#btnWslRestart').classList.remove('hidden');
  } catch (e) {
    S.wslNote = tr('wsl.resFailed') + '\n' + cleanText(String(e.message || e));
  } finally {
    S.wslBusy = false;
    btn.disabled = false;
    $('#btnWslStop').classList.add('hidden');
  }
  refreshWsl();
});
$('#btnWslCopy').addEventListener('click', async () => {
  const cmd = ($('#wslCmd').textContent || '').trim();
  if (!cmd) return;
  try { await navigator.clipboard.writeText(cmd); toast(tr('wsl.copied'), 2500); }
  catch (e) { toast(tr('wsl.copyFailed'), 4000); }
});
async function wslRun(fn, busyText) {
  const text = $('#wslText');
  const btn = $('#btnWslSetup');
  if (S.wslBusy) return;
  S.wslBusy = true;
  if (btn) btn.disabled = true;
  $('#btnWslStop').classList.remove('hidden');
  S.wslNote = tr(busyText);
  text.textContent = S.wslNote;
  try {
    const r = await fn();
    const code = (r && r.code) || 'failed';
    S.wslNote = code === 'blocked' ? wslBlockerLines(r).join('\n') : tr(WSL_RESULT[code] || 'wsl.resFailed');
    if (r && r.command) S.wslNote += '\n' + tr('wsl.runManual') + '\n' + r.command;
    if (r && r.detail) showDetail(r.detail);
  } catch (e) {
    S.wslNote = tr('wsl.resFailed') + '\n' + cleanText(String(e.message || e));
  } finally {
    S.wslBusy = false;
    if (btn) btn.disabled = false;
    $('#btnWslStop').classList.add('hidden');
  }
  refreshWsl();
}
$('#btnWsl1Install').addEventListener('click', () => wslRun(() => window.soul.wsl.installWsl1(), 'wsl.workingWsl1'));
$('#btnWslSwitch2').addEventListener('click', () => wslRun(() => window.soul.wsl.switchTo2(), 'wsl.workingSwitch2'));
$('#btnWslStop').addEventListener('click', async () => {
  S.wslNote = tr('wsl.resCancelled');
  try { await window.soul.wsl.cancel(); } catch (e) { /* nothing running */ }
  refreshWsl();
});
$('#btnWslCheck').addEventListener('click', () => refreshWsl());
$('#btnDebianStop').addEventListener('click', async () => {
  try {
    await window.soul.debian.cancel();
    toast(tr('wsl.installCancelled'), 6000);
    setTimeout(() => refreshWsl(), 1500);
  } catch (e) { toast(String(e.message || e), 6000); }
});
$('#btnWslRestart').addEventListener('click', async () => {
  if (!window.confirm(tr('wsl.restartConfirm'))) return;
  try {
    const r = await window.soul.app.restartWindows(60);
    if (r && r.ok) {
      $('#btnWslRestart').classList.add('hidden');
      $('#btnWslCancelRestart').classList.remove('hidden');
      toast(tr('wsl.restartPending'), 9000);
    } else {
      toast(tr('wsl.failed'), 6000);
    }
  } catch (e) { toast(String(e.message || e), 7000); }
});
$('#btnWslCancelRestart').addEventListener('click', async () => {
  try {
    await window.soul.app.cancelRestart();
    $('#btnWslCancelRestart').classList.add('hidden');
    $('#btnWslRestart').classList.remove('hidden');
    toast(tr('wsl.restartCancelled'), 5000);
  } catch (e) { toast(String(e.message || e), 6000); }
});
if ($('#programSearch')) $('#programSearch').addEventListener('input', () => renderPrograms());

$('#btnAddProgram').addEventListener('click', () => $('#addProgramForm').classList.toggle('hidden'));
$('#progBrowse').addEventListener('click', async () => {
  const chosen = await window.soul.app.chooseFile();
  if (chosen) $('#progPath').value = chosen;
});
$('#progSave').addEventListener('click', async () => {
  try {
    await window.soul.programs.add($('#progName').value, $('#progPath').value);
    $('#progName').value = '';
    $('#progPath').value = '';
    $('#addProgramForm').classList.add('hidden');
    toast(tr('toast.saved'));
    renderPrograms();
  } catch (e) { toast(String(e.message || e)); }
});

/* ------------------------------------------------------------ tools */

function renderTools() {
  const host = $('#toolList');
  if (!host) return;
  const filter = ($('#toolFilter') && $('#toolFilter').value || '').toLowerCase();
  host.innerHTML = '';
  const groups = {};
  S.tools.forEach((t) => {
    if (filter && !(t.name + ' ' + t.titleEn + ' ' + t.titleAr + ' ' + t.desc).toLowerCase().includes(filter)) return;
    (groups[t.category] = groups[t.category] || []).push(t);
  });
  Object.keys(groups).forEach((cat) => {
    const sample = groups[cat][0];
    host.appendChild(el('h2', { class: 'hint', text: S.lang === 'ar' ? sample.categoryAr : sample.categoryEn }));
    groups[cat].forEach((t) => {
      const sw = el('button', { class: 'switch' + (t.enabled ? ' on' : ''), title: t.enabled ? tr('tools.on') : tr('tools.off') });
      sw.addEventListener('click', async () => {
        const off = S.settings.enabledTools;
        const all = S.tools.map((x) => x.name);
        let list = Array.isArray(off) ? off.slice() : all.slice();
        if (list.includes(t.name)) list = list.filter((n) => n !== t.name);
        else list.push(t.name);
        S.settings.enabledTools = list.length === all.length ? null : list;
        await window.soul.settings.set({ enabledTools: S.settings.enabledTools });
        S.tools.forEach((x) => { if (x.name === t.name) x.enabled = list.includes(t.name); });
        renderTools();
      });
      const tags = el('div', { class: 'toolMeta' }, [
        el('span', { class: 'tag', text: t.name }),
        el('span', { class: 'tag' + (t.writes ? ' writes' : ''), text: t.writes ? tr('tools.writes') : 'read' }),
      ]);
      if (t.params && t.params.length) tags.appendChild(el('span', { class: 'tag', text: t.params.map((p) => p.name + (p.required ? '!' : '')).join(', ') }));
      if (t.needs) tags.appendChild(el('span', { class: 'tag', text: t.needs }));
      host.appendChild(el('div', { class: 'toolCard' }, [
        el('div', {}, [
          el('h3', { text: S.lang === 'ar' ? t.titleAr : t.titleEn }),
          el('p', { text: t.desc }),
          tags,
        ]),
        sw,
      ]));
    });
  });
  if (!host.children.length) host.appendChild(el('p', { class: 'hint', text: '—' }));
}
$('#toolFilter').addEventListener('input', renderTools);

/* ------------------------------------------------------------ models */

function fmtGB(n) { return (n / 1e9).toFixed(2) + ' ' + tr('unit.gb'); }

async function refreshModels() {
  try {
    S.models = await window.soul.models.state();
    renderModels();
    const st = await window.soul.llama.status();
    $('#runtimeState').textContent = st.installed ? (st.running ? tr('models.runtimeRunning') : tr('models.runtimeReady')) : tr('models.noRuntime');
    $('#runtimeState').className = 'chip ' + (st.running ? 'ok' : (st.installed ? '' : 'warn'));
  } catch (e) {
    toast(String(e.message || e));
  }
}

function renderModels() {
  const host = $('#modelList');
  if (!host || !S.models) return;
  host.innerHTML = '';
  S.models.models.forEach((m) => {
    const title = S.lang === 'ar' ? m.nameAr : m.name;
    const about = S.lang === 'ar' ? m.aboutAr : m.about;
    const state = m.installed ? tr('models.installed') : (m.partial ? tr('models.downloading') : tr('models.notInstalled'));
    const actions = el('div', { class: 'modelActions' });
    if (!m.installed) {
      actions.appendChild(el('button', {
        class: 'primary',
        text: m.partial ? tr('models.install') + ' (' + fmtGB(m.bytesOnDisk) + ')' : tr('models.install'),
        onclick: async () => {
          try {
            await window.soul.models.download(m.id);
            await refreshModels();
            toast(tr('toast.saved'));
          } catch (e) {
            $('#modelProgress').classList.add('hidden');
            await refreshModels();
            showModelError(tr('models.failed') + ': ' + String(e.message || e));
            toast(String(e.message || e), 6000);
          }
        },
      }));
    } else {
      if (m.selected) actions.appendChild(el('span', { class: 'chip ok', text: tr('models.selected') }));
      else actions.appendChild(el('button', {
        class: 'ghost', text: tr('models.select'), onclick: async () => { await window.soul.models.select(m.id); await refreshModels(); },
      }));
      actions.appendChild(el('button', {
        class: 'ghost', text: tr('models.remove'), onclick: async () => { await window.soul.models.remove(m.id); await refreshModels(); },
      }));
    }
    actions.appendChild(el('button', {
      class: 'ghost',
      text: tr('models.pick'),
      onclick: async () => {
        try {
          const r = await window.soul.models.import(m.id);
          if (r && r.canceled) return;
          showModelError('');
          await refreshModels();
          toast(tr('models.picked'));
        } catch (e) {
          showModelError(tr('models.failed') + ': ' + String(e.message || e));
        }
      },
    }));
    host.appendChild(el('div', { class: 'modelCard' + (m.selected ? ' sel' : '') }, [
      el('div', {}, [
        el('h3', { text: title + ' · ' + m.quant }),
        el('p', { text: about }),
        el('div', { class: 'toolMeta' }, [
          el('span', { class: 'tag', text: m.params }),
          el('span', { class: 'tag', text: fmtGB(m.bytes) }),
          el('span', { class: 'tag', text: '~' + m.ramGb + ' ' + tr('unit.gbRam') }),
          el('span', { class: 'tag', text: state }),
        ]),
      ]),
      actions,
    ]));
  });
  const startBtn = el('div', { class: 'modelActions' }, [
    el('button', {
      class: 'primary',
      text: tr('models.start'),
      onclick: async () => {
        try {
          await window.soul.llama.start({});
          await refreshModels();
          updateMindState();
        } catch (e) { toast(tr('models.startFailed'), 7000); showDetail(String(e.message || e)); }
      },
    }),
    el('button', {
      class: 'ghost', text: tr('models.stop'), onclick: async () => { await window.soul.llama.stop(); await refreshModels(); updateMindState(); },
    }),
  ]);
  host.appendChild(startBtn);
}

let progressTimer = null;
function onModelProgress(p) {
  if (!p) return;
  const box = $('#modelProgress');
  box.classList.remove('hidden');
  const pct = p.total ? Math.min(100, Math.round((p.got / p.total) * 100)) : 0;
  box.querySelector('.bar span').style.width = pct + '%';
  const label = p.phase === 'verify' ? tr('models.verifying') : tr('models.downloading');
  box.querySelector('small').textContent = label + ' ' + pct + '% · ' + fmtGB(p.got) + (p.total ? ' / ' + fmtGB(p.total) : '');
  clearTimeout(progressTimer);
  if (p.phase === 'done') {
    progressTimer = setTimeout(() => { box.classList.add('hidden'); refreshModels(); }, 900);
  }
}

function showModelError(text) {
  const box = $('#modelError');
  if (!box) return;
  if (!text) { box.classList.add('hidden'); box.textContent = ''; return; }
  box.textContent = text;
  box.classList.remove('hidden');
}

function updateMindState() {
  const ready = S.models && S.models.ready;
  $('#mindDot').className = 'dot ' + (ready ? 'on' : 'off');
  $('#mindState').textContent = ready ? tr('mind.ready') : tr('mind.none');
  $('#noModelBanner').classList.toggle('hidden', !!ready);
}

/* ------------------------------------------------------------ log */

async function renderLog() {
  const host = $('#logList');
  if (!host) return;
  const rows = await window.soul.log.list(200);
  host.innerHTML = '';
  if (!rows.length) { host.appendChild(el('p', { class: 'hint', text: tr('log.empty') })); return; }
  rows.forEach((r) => {
    const time = el('time', { text: new Date(r.at).toLocaleTimeString() });
    const ok = el('span', { class: r.ok ? 'ok' : 'fail', text: r.ok ? tr('log.ok') : tr('log.fail') });
    host.appendChild(el('div', { class: 'logRow' }, [
      time,
      el('strong', { text: r.tool || '?' }),
      ok,
      el('span', { text: String(r.note || '').slice(0, 240) }),
    ]));
  });
}
$('#btnClearLog').addEventListener('click', async () => { await window.soul.log.clear(); renderLog(); });

/* ------------------------------------------------------------ settings */

function fillSettings() {
  $('#rules').value = (S.settings.rules || []).join('\n');
  $('#maxSteps').value = S.settings.maxSteps;
  $('#temperature').value = S.settings.temperature;
  $('#threads').value = S.settings.threads;
  $('#groqKey').value = S.settings.groqKey || '';
  $('#groqModel').value = S.settings.groqModel || '';
  $('#geminiKey').value = S.settings.geminiKey || '';
  $('#geminiModel').value = S.settings.geminiModel || '';
  $('#openrouterKey').value = S.settings.openrouterKey || '';
  $('#openrouterModel').value = S.settings.openrouterModel || '';
  $('#cloudFallback').checked = !!S.settings.cloudFallback;
  $('#updateRepo').value = S.settings.updateRepo || '';
  $('#updateToken').value = S.settings.updateToken || '';
}

$$('[data-lang]').forEach((b) => b.addEventListener('click', async () => {
  S.lang = b.dataset.lang;
  S.settings.lang = S.lang;
  await window.soul.settings.set({ lang: S.lang });
  applyLang();
}));
$$('[data-ask]').forEach((b) => b.addEventListener('click', async () => {
  S.settings.askLevel = b.dataset.ask;
  await window.soul.settings.set({ askLevel: b.dataset.ask });
  applyLang();
}));
$$('[data-provider]').forEach((b) => b.addEventListener('click', async () => {
  S.settings.provider = b.dataset.provider;
  await window.soul.settings.set({ provider: b.dataset.provider });
  applyLang();
  toast(tr('toast.saved'));
}));
$('#btnSaveRules').addEventListener('click', async () => {
  const rules = $('#rules').value.split('\n').map((s) => s.trim()).filter(Boolean);
  await window.soul.settings.set({
    rules,
    maxSteps: parseInt($('#maxSteps').value, 10) || 6,
    temperature: parseFloat($('#temperature').value) || 0.2,
    threads: parseInt($('#threads').value, 10) || 0,
    groqKey: $('#groqKey').value.trim(),
    groqModel: $('#groqModel').value.trim(),
    geminiKey: $('#geminiKey').value.trim(),
    geminiModel: $('#geminiModel').value.trim(),
    openrouterKey: $('#openrouterKey').value.trim(),
    openrouterModel: $('#openrouterModel').value.trim(),
    cloudFallback: $('#cloudFallback').checked,
    updateRepo: $('#updateRepo').value.trim(),
    updateToken: $('#updateToken').value.trim(),
  });
  S.settings = await window.soul.settings.get();
  toast(tr('toast.saved'));
});

$('#btnRuntime').addEventListener('click', async () => {
  try {
    await window.soul.llama.installRuntime();
    toast(tr('toast.saved'));
    refreshModels();
  } catch (e) { toast(String(e.message || e)); }
});

let lastUpdate = null;
$('#btnCheckUpdates').addEventListener('click', async () => {
  const box = $('#updateBox');
  box.textContent = tr('updates.checking');
  try {
    const info = await window.soul.updater.check();
    lastUpdate = info;
    if (!info.newer) { box.textContent = tr('updates.none') + ' (' + info.latest + ')'; return; }
    box.innerHTML = '';
    box.appendChild(el('div', { text: tr('updates.available') + ': ' + info.latest }));
    if (info.notes) box.appendChild(el('pre', { class: 'toolOut', text: info.notes }));
    const btn = el('button', { class: 'primary', text: tr('updates.download') });
    btn.addEventListener('click', async () => {
      try {
        const zip = await window.soul.updater.download(info);
        const applied = await window.soul.updater.apply(zip, info.latest);
        box.appendChild(el('div', { class: 'hint', text: tr('updates.done') }));
        if (applied && applied.script) {
          box.appendChild(el('div', { class: 'hint', text: applied.script }));
        }
      } catch (e) { toast(String(e.message || e)); }
    });
    box.appendChild(btn);
  } catch (e) {
    const msg = String(e.message || e);
    box.textContent = /not found|refused|token/i.test(msg) ? tr('updates.private') : msg;
  }
});

function onUpdateProgress(p) {
  if (!p) return;
  const pct = p.total ? Math.round((p.got / p.total) * 100) : 0;
  const box = $('#updateBox');
  if (box) box.textContent = tr('updates.download') + ' ' + pct + '%';
}

/* ------------------------------------------------------------ boot */

async function boot() {
  S.settings = await window.soul.settings.get();
  S.lang = S.settings.lang || 'ar';
  S.info = await window.soul.info();
  S.tools = await window.soul.tools.list();
  $('#version').textContent = 'v' + S.info.version;
  $('#aboutLine').textContent = 'v' + S.info.version + ' · ' + S.info.platform + ' ' + S.info.arch +
    ' · ' + S.info.cpus + ' cores · ' + S.info.ramGb + ' GB RAM' +
    (S.info.wsl && S.info.wsl.available ? ' · WSL: ' + (S.info.wsl.distros || []).join(', ') : ' · WSL: not found');
  fillSettings();
  await refreshModels();
  applyLang();
  updateMindState();
  try {
    const rows = await window.soul.conv.list();
    if (rows.length) await openConv(rows[0].id);
    else await newConv();
  } catch (e) { /* the chat still works without a saved list */ }
  if (!S.settings.onboardingDone) {
    addMsg('mind', S.lang === 'ar'
      ? 'أهلاً يا أحمد. أنا SoulTerm X على الكمبيوتر. ثبّت موديل من تبويب الموديلات وأنا أبدأ أنفّذ.'
      : 'Welcome, Ahmed. This is SoulTerm X on the PC. Install a model from the Models tab and I start doing the work.');
    await window.soul.settings.set({ onboardingDone: true });
  }
  // Start the mind by itself if a model is already installed.
  if (S.models && S.models.ready) {
    window.soul.llama.start({}).then(() => { updateMindState(); refreshModels(); }).catch(() => {});
  }
}

boot().catch((e) => {
  document.body.appendChild(el('pre', { text: tr('app.bootFailed') + ': ' + (e && e.message ? e.message : e) }));
});
