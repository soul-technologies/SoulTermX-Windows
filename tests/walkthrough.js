'use strict';
/**
 * The walkthrough the smoke test runs: open every tab, screenshot it, and prove one real tool call
 * works on the machine the app is running on. Used by `tests/smoke.js` and by CI.
 */

const fs = require('fs');
const path = require('path');

module.exports = function walkthrough({ getWin, outDir }) {
  const dir = outDir || path.join(process.cwd(), 'smoke');
  fs.mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  return (async () => {
    const win = getWin();
    const wc = win.webContents;
    await wait(2500);
    const shots = [];
    const tabs = ['chat', 'terminal', 'programs', 'tools', 'models', 'log', 'settings'];
    for (const tab of tabs) {
      await wc.executeJavaScript(`document.querySelector('.navItem[data-tab="${tab}"]').click()`);
      await wait(tab === 'terminal' ? 2500 : 900);
      const img = await wc.capturePage();
      const file = path.join(dir, tab + '.png');
      fs.writeFileSync(file, img.toPNG());
      shots.push(file);
    }
    // Every screen again in English, then back to Arabic.
    await wc.executeJavaScript(`document.querySelector('[data-lang="en"]').click()`);
    await wait(800);
    for (const tab of tabs) {
      await wc.executeJavaScript(`document.querySelector('.navItem[data-tab="${tab}"]').click()`);
      await wait(tab === 'terminal' ? 1500 : 700);
      fs.writeFileSync(path.join(dir, 'en-' + tab + '.png'), (await wc.capturePage()).toPNG());
    }
    fs.writeFileSync(path.join(dir, 'chat-en.png'), (await wc.capturePage()).toPNG());
    await wc.executeJavaScript(`showConfirm({ tool: 'run_command', title: 'Windows command', verdict: 'changes', command: 'Get-Service | Where-Object Status -eq Running', args: { command: 'Get-Service | Where-Object Status -eq Running', shell: 'powershell' } })`);
    await wait(600);
    fs.writeFileSync(path.join(dir, 'en-confirm.png'), (await wc.capturePage()).toPNG());
    await wc.executeJavaScript(`document.getElementById('confirmModal').classList.add('hidden')`);
    await wc.executeJavaScript(`document.querySelector('[data-lang="ar"]').click()`);
    await wait(600);

    // The approval card, with the shape the agent sends it: a real command, its verdict, its arguments.
    await wc.executeJavaScript(`showConfirm({
      tool: 'run_command',
      title: 'Windows command',
      verdict: 'changes',
      command: 'New-Item -ItemType Directory -Path C:/Users/Public/soultermx -Force',
      args: { command: 'New-Item -ItemType Directory -Path C:/Users/Public/soultermx -Force', shell: 'powershell' }
    })`);
    await wait(700);
    fs.writeFileSync(path.join(dir, 'confirm.png'), (await wc.capturePage()).toPNG());
    await wc.executeJavaScript(`document.getElementById('confirmModal').classList.add('hidden')`);
    await wait(300);

    // A real tool call, run the way the mind runs it.
    const result = await wc.executeJavaScript(`window.soul.tools.run('sys_info', {})`);
    const dirResult = await wc.executeJavaScript(`window.soul.tools.run('list_dir', { path: '.' })`);
    const calcResult = await wc.executeJavaScript(`window.soul.tools.run('calc', { expr: '17*23' })`);
    // The launch tool exists, the programs screen knows what is installed, and a launch goes through
    // the approval card rather than straight to the machine.
    const toolList = await wc.executeJavaScript(`window.soul.tools.list()`);
    const launchTool = (toolList || []).find((t) => t.name === 'launch_program') || null;
    const programsRaw = await wc.executeJavaScript(`window.soul.programs.list({})`);
    const programs = (programsRaw && programsRaw.rows) ? programsRaw.rows : [];
    const wingetInfo = (programsRaw && programsRaw.winget) ? programsRaw.winget : { available: false };
    const catalogCount = programs.filter((p) => p.curated).length;
    const installTool = (toolList || []).find((t) => t.name === 'install_program') || null;
    const wslTool = (toolList || []).find((t) => t.name === 'wsl_setup') || null;
    const wslState = await wc.executeJavaScript(`window.soul.wsl.state()`);
    const searchBox = await wc.executeJavaScript(`!!document.getElementById('programSearch')`);
    await wc.executeJavaScript(`showConfirm({ tool: 'launch_program', title: 'Launch a program', verdict: 'changes', command: 'Wireshark', args: { target: 'Wireshark' } })`);
    await wait(500);
    const cardShown = await wc.executeJavaScript(`!document.getElementById('confirmModal').classList.contains('hidden')`);
    fs.writeFileSync(path.join(dir, 'confirm-launch.png'), (await wc.capturePage()).toPNG());
    await wc.executeJavaScript(`document.getElementById('confirmModal').classList.add('hidden')`);

    // On Windows, prove a real program actually starts (and clean it up afterwards).
    let launched = null;
    if (process.platform === 'win32') {
      try {
        await wc.executeJavaScript(`window.soul.programs.launch('C:\\\\Windows\\\\System32\\\\notepad.exe')`);
        await wait(1500);
        const check = require('child_process').execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq notepad.exe'], { encoding: 'utf8' });
        launched = /notepad\.exe/i.test(check);
        try { require('child_process').execFileSync('taskkill.exe', ['/F', '/IM', 'notepad.exe']); } catch (_) { /* already gone */ }
      } catch (e) {
        launched = false;
      }
    }


    // 1.0.3: the conversation must scroll, and the composer must never leave the window.
    await wc.executeJavaScript(`document.querySelector('.navItem[data-tab="chat"]').click()`);
    await wait(500);
    const scrollCheck = await wc.executeJavaScript(`(async () => {
      for (let i = 0; i < 40; i += 1) addMsg(i % 2 ? 'mind' : 'user', 'line ' + i + ' ' + 'x'.repeat(60));
      await new Promise((r) => setTimeout(r, 400));
      const t = document.getElementById('thread');
      const c = document.getElementById('composer').getBoundingClientRect();
      return {
        scrollable: t.scrollHeight > t.clientHeight + 40,
        atBottom: t.scrollHeight - t.scrollTop - t.clientHeight < 8,
        composerVisible: c.bottom <= window.innerHeight + 1 && c.top > 0,
        clientHeight: t.clientHeight,
        scrollHeight: t.scrollHeight,
      };
    })()`);
    fs.writeFileSync(path.join(dir, 'chat-full.png'), (await wc.capturePage()).toPNG());

    // 1.0.3: reply language and provider are settings of their own, with English and local as defaults.
    const settingsCheck = await wc.executeJavaScript(`(async () => {
      document.querySelector('.navItem[data-tab="settings"]').click();
      await new Promise((r) => setTimeout(r, 600));
      const st = await window.soul.settings.get();
      const prov = document.querySelector('[data-provider].active');
      return {
        provider: st.provider,
        providerActive: prov && prov.dataset.provider,
        cloudFields: ['groqKey', 'groqModel', 'geminiKey', 'geminiModel', 'openrouterKey', 'openrouterModel'].every((id) => !!document.getElementById(id)),
        stopButton: !!document.getElementById('btnStop'),
      };
    })()`);
    fs.writeFileSync(path.join(dir, 'settings-cloud.png'), (await wc.capturePage()).toPNG());
    await wc.executeJavaScript(`document.querySelector('[data-provider="groq"]').scrollIntoView({ block: 'center' })`);
    await wait(500);
    fs.writeFileSync(path.join(dir, 'settings-provider.png'), (await wc.capturePage()).toPNG());

    // The prompt itself: English by default, and the interface language never touches it.
    const { systemPrompt, trimToBudget, approxChars, isRefusal, parseReply, sanitizeAnswer } = require('../src/main/agent');
    // The four malformed lines he actually got from the 4B model.
    const badLines = [
      'n\\n{"tool":"sys_info","args":{}}\\{"answer":"DNS ok"}',
      'n\\n{"tool":"net_adapters","args":{}}\\{"answer":"انت بتكلمني الآن"}',
      'n\\n{"tool":"list_processes","args":{}}...{"answer":"done"}',
      'n\\n{"tool":"event_log","args":{"limit":10,"level":"information"}}',
    ];
    const parsed = badLines.map((l) => parseReply(l));
    const protocolCheck = {
      toolsParsed: parsed.map((p) => (p.tool ? p.tool.name : null)),
      argsParsed: parsed.map((p) => (p.tool ? p.tool.args : null)),
      answersClean: parsed.every((p) => !p.answer || !/"tool"\s*:/.test(p.answer)),
      noneRaw: parsed.every((p) => p.raw === false),
      sanitizerHidesJson: !/\{\s*"tool"/.test(sanitizeAnswer('n\\n{"tool":"sys_info","args":{}}', true)),
      plainAnswerKept: sanitizeAnswer('كل تمام يا أحمد', true) === 'كل تمام يا أحمد',
    };
    const enPrompt = systemPrompt({ replyLang: 'en', catalogue: 'TOOLS', rules: [], askLevel: 'always' });
    const arPrompt = systemPrompt({ replyLang: 'ar', catalogue: 'TOOLS', rules: [], askLevel: 'always' });
    const big = [{ role: 'system', content: 'S'.repeat(2000) }, { role: 'user', content: 'u1' }];
    for (let i = 0; i < 30; i += 1) big.push({ role: 'assistant', content: 'a'.repeat(2000) }, { role: 'tool', tool_call_id: 't' + i, content: 'r'.repeat(3000) });
    big.push({ role: 'user', content: 'the current question' });
    trimToBudget(big, 6000);
    const promptCheck = {
      englishRule: /everything in English/i.test(enPrompt),
      noArabicPersonaInEnglish: !/إنت SoulTerm X/.test(enPrompt),
      arabicRule: /Egyptian Arabic/i.test(arPrompt),
      arabicPromptIsArabic: /إنت SoulTerm X/.test(arPrompt),
      trimmedChars: approxChars(big),
      trimmedUnder: approxChars(big) <= 6500,
      questionKept: big[big.length - 1].content === 'the current question',
      refusalIsAnswer: isRefusal(Object.assign(new Error('HTTP 400: content_policy_violation'), { status: 400 })) === true,
      networkIsNotRefusal: isRefusal(new Error('getaddrinfo ENOTFOUND api.groq.com')) === false,
    };


    // 1.0.6: command output must never be pasted into the state sentence.
    const wslTextCheck = await wc.executeJavaScript(`(() => {
      const bad = { windows: true, build: 19045, enabled: false, defaultVersion: 0, distros: [], emptyDistros: false,
        debian: false, error: 'wsl-not-enabled',
        detail: 'Install (it, vby) The (system, vmay) Error (code: ; WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED)',
        setupPending: true, debianIncomplete: [{ id: 'debian:metasploit', name: 'Metasploit Framework', nameAr: 'ميتاسبلويت' }] };
      const lines = wslLines(bad).join(' | ');
      // His machine, 1.0.6: WSL is on with no distribution. It must say that, not "not enabled", and
      // it must not carry a reason line, because nothing failed.
      const his = { windows: true, build: 19045, enabled: true, defaultVersion: 2, distros: [], emptyDistros: true,
        debian: false, error: '', detail: 'Default Version: 2\\n\\nWindows Subsystem for Linux has no installed distributions.',
        setupPending: false, debianIncomplete: [] };
      const hisLines = wslLines(his).join(' | ');
      const block = wslBlock(his, 'ملاحظة');
      const blockCheck = { noteFirst: block.indexOf('ملاحظة') === 0, hasState: block.indexOf(tr('wsl.enabled')) > 0, noNote: wslBlock(his, '').indexOf('\\n') !== 0 };
      return {
        text: lines,
        block: blockCheck,
        clean: lines.indexOf('WSL_E_') < 0 && lines.indexOf('vby') < 0 && lines.indexOf('(code:') < 0,
        hasArabic: lines.indexOf('مش مفعّل') >= 0 || lines.indexOf('مفيش') >= 0,
        namesIncomplete: lines.indexOf('ميتاسبلويت') >= 0 && lines.indexOf('debian:metasploit') < 0,
        his: {
          text: hisLines,
          noDisabled: hisLines.indexOf(tr('wsl.disabled')) < 0 && hisLines.indexOf('مش مفعّل') < 0,
          singleTruth: hisLines.indexOf(tr('wsl.enabled')) < 0,
          onButEmpty: hisLines.indexOf(tr('wsl.enabledNoDistro')) >= 0,
          nextStep: hisLines.indexOf(tr('wsl.nextSetup')) >= 0,
          noReason: hisLines.indexOf(tr('wsl.errStatus')) < 0 && hisLines.indexOf(tr('wsl.errNotEnabled')) < 0 && hisLines.indexOf(tr('wsl.errList')) < 0,
          version: hisLines.indexOf(tr('wsl.version') + ': 2') >= 0,
        },
      };
    })()`);
    // A press must always leave a message behind. It is not pressed on Windows: there the press really
    // installs Debian and would run for minutes on a shared runner, which is not a smoke test's job.
    let pressCheck;
    if (process.platform === 'win32') {
      pressCheck = { skipped: 'windows: the press would really install Debian' };
    } else {
      await wc.executeJavaScript(`document.querySelector('#btnWslSetup').click()`);
      await new Promise((r) => setTimeout(r, 4000));
      pressCheck = await wc.executeJavaScript(`(() => { try { return { note: S.wslNote || '', text: document.querySelector('#wslText').textContent || '', busy: !!S.wslBusy, btnEnabled: !document.querySelector('#btnWslSetup').disabled, toastShown: !document.querySelector('#toast').classList.contains('hidden') }; } catch (e) { return { err: String(e && e.message || e) }; } })()`);
    }
    // Every code the main process can answer with must have a sentence in both languages.
    const resultKeys = await wc.executeJavaScript(`(() => { const codes = ['ready','restart-needed','declined','failed','manual','already','cancelled']; const missing = codes.filter((c) => !WSL_RESULT[c] || tr(WSL_RESULT[c]) === WSL_RESULT[c]); return { codes: codes.length, missing }; })()`);
    await wc.executeJavaScript(`document.querySelector('.navItem[data-tab="programs"]').click()`);
    await new Promise((r) => setTimeout(r, 1200));
    // 1.0.8: a registered Debian that cannot boot must say which Windows piece is missing, never "ready".
    const blockerCheck = await wc.executeJavaScript(`(() => {
      const base = { windows: true, build: 19045, enabled: true, defaultVersion: 2, debian: true, debianRuns: false,
        distros: [{ name: 'Debian', state: 'Stopped', version: '2' }], emptyDistros: false, error: '', setupPending: false, debianIncomplete: [] };
      const vm = wslLines(Object.assign({}, base, { blocker: 'vm-platform', blockerCommand: 'wsl.exe --install --no-distribution' })).join(' | ');
      const vt = wslLines(Object.assign({}, base, { blocker: 'virtualization' })).join(' | ');
      const both = wslLines(Object.assign({}, base, { blocker: 'both', blockerCommand: 'wsl.exe --install --no-distribution' })).join(' | ');
      const okState = wslLines(Object.assign({}, base, { debianRuns: true, blocker: '' })).join(' | ');
      const unk = wslLines(Object.assign({}, base, { debianRuns: null })).join(' | ');
      return {
        vm: { says: vm.indexOf(tr('wsl.blockVm')) >= 0, fix: vm.indexOf(tr('wsl.fixVm')) >= 0, notReady: vm.indexOf(tr('wsl.debianReady')) < 0, clean: vm.indexOf('HCS_') < 0 },
        vt: { says: vt.indexOf(tr('wsl.blockVt')) >= 0, fix: vt.indexOf(tr('wsl.fixVt')) >= 0, notReady: vt.indexOf(tr('wsl.debianReady')) < 0 },
        both: { says: both.indexOf(tr('wsl.blockBoth')) >= 0, fix: both.indexOf(tr('wsl.fixBoth')) >= 0 },
        ready: { says: okState.indexOf(tr('wsl.debianReady')) >= 0, noBlocker: okState.indexOf(tr('wsl.regNotRunnable')) < 0 },
        unknown: { says: unk.indexOf(tr('wsl.debianUnconfirmed')) >= 0 },
      };
    })()`);
    // 1.0.9: a WSL1 distro says so, the way out is offered with its cost, and the WSL2 switch only
    // appears when Windows says virtualization is really available.
    const wsl1Check = await wc.executeJavaScript(`(() => {
      const base = { windows: true, build: 19045, enabled: true, defaultVersion: 2, debian: true, debianRuns: true,
        distros: [{ name: 'Debian', state: 'Running', version: '1' }], debianVersion: '1', wsl1: true, emptyDistros: false,
        error: '', setupPending: false, debianIncomplete: [], vmPlatform: null, vtEnabled: null, virtualizationProven: false };
      const lines = wslLines(base).join(' | ');
      const stuck = Object.assign({}, base, { debianRuns: false, blocker: 'virtualization', blockerCommand: '' });
      const stuckLines = wslLines(stuck).join(' | ');
      return {
        saysWsl1: lines.indexOf(tr('wsl.onWsl1')) >= 0,
        note: lines.indexOf(tr('wsl.wsl1Note')) >= 0,
        stillReady: lines.indexOf(tr('wsl.debianReady')) >= 0,
        offer: stuckLines.indexOf(tr('wsl.wsl1Offer')) >= 0,
        caveat: stuckLines.indexOf(tr('wsl.wsl1Caveat')) >= 0,
        later: stuckLines.indexOf(tr('wsl.canSwitchLater')) >= 0,
      };
    })()`);
    const rowBadges = await wc.executeJavaScript(`(async () => {
      const data = await window.soul.programs.list({});
      const rows = (data.rows || []).filter((r) => r.group === 'debian');
      return rows.map((r) => ({ id: r.id, wsl1: r.wsl1, badge: r.wsl1Ar, blocked: !!r.wsl1Blocked }));
    })()`);
    // The command must sit on its own line with a copy button, not inside a sentence.
    await wc.executeJavaScript(`(() => {
      const st = { windows: true, build: 19045, enabled: true, defaultVersion: 2, debian: true, debianRuns: false,
        blocker: 'both', blockerCommand: 'wsl.exe --install --no-distribution', distros: [{ name: 'Debian', state: 'Stopped', version: '2' }],
        emptyDistros: false, error: '', setupPending: false, debianIncomplete: [] };
      window.__st = st;
      document.querySelector('#wslCard').classList.remove('hidden');
      document.querySelector('#wslText').textContent = wslBlock(st, null);
      document.querySelector('#wslCmd').textContent = st.blockerCommand;
      document.querySelector('#wslCmdRow').classList.remove('hidden');
      return true;
    })()`);
    await wc.executeJavaScript(`(() => { let el = document.querySelector('#wslCard'); while (el) { if (el.scrollHeight > el.clientHeight + 10) el.scrollTop = 0; el = el.parentElement; } document.querySelector('#wslCard').scrollIntoView({ block: 'start' }); return true; })()`);
    await new Promise((r) => setTimeout(r, 600));
    const cmdRowCheck = await wc.executeJavaScript(`({ text: document.querySelector('#wslCmd').textContent, visible: !document.querySelector('#wslCmdRow').classList.contains('hidden'), copyBtn: !!document.querySelector('#btnWslCopy') })`);
    await wc.executeJavaScript(`document.querySelector('#btnWsl1Install').classList.remove('hidden'); document.querySelector('#btnWslCmdReset') && 0; true`);
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(path.join(dir, 'wsl-blocked.png'), (await wc.capturePage()).toPNG());
    shots.push(path.join(dir, 'wsl-blocked.png'));
    // WSL1 running, with the switch offered only because Windows proved virtualization is on.
    await wc.executeJavaScript(`(() => {
      const st = { windows: true, build: 19045, enabled: true, defaultVersion: 2, debian: true, debianRuns: true,
        debianVersion: '1', wsl1: true, distros: [{ name: 'Debian', state: 'Running', version: '1' }], emptyDistros: false,
        error: '', setupPending: false, debianIncomplete: [], virtualizationProven: true };
      document.querySelector('#wslCard').classList.remove('hidden');
      document.querySelector('#wslText').textContent = wslBlock(st, null);
      document.querySelector('#wslCmdRow').classList.add('hidden');
      document.querySelector('#btnWsl1Install').classList.add('hidden');
      document.querySelector('#btnWslSwitch2').classList.remove('hidden');
      let el = document.querySelector('#wslCard'); while (el) { if (el.scrollHeight > el.clientHeight + 10) el.scrollTop = 0; el = el.parentElement; }
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(path.join(dir, 'wsl1-state.png'), (await wc.capturePage()).toPNG());
    shots.push(path.join(dir, 'wsl1-state.png'));
    // Render his state in the card and photograph it, so the line is judged from pixels, not strings.
    await wc.executeJavaScript(`document.querySelector('.navItem[data-tab="programs"]').click()`);
    await new Promise((r) => setTimeout(r, 1200));
    const wslShot = await wc.executeJavaScript(`(() => { try {
      const card = document.querySelector('#wslCard');
      card.classList.remove('hidden');
      const st = { windows: true, build: 19045, enabled: true, defaultVersion: 2, distros: [], emptyDistros: true,
        debian: false, error: '', setupPending: false, debianIncomplete: [] };
      document.querySelector('#wslText').textContent = wslLines(st).join('\\n');
      showDetail('Default Version: 2\\n\\nWindows Subsystem for Linux has no installed distributions.');
      card.scrollIntoView({ block: 'center' });
      return true;
    } catch (e) { return String(e && e.message || e); }
    })()`);
    await new Promise((r) => setTimeout(r, 600));
    fs.writeFileSync(path.join(dir, 'wsl-his-state.png'), (await wc.capturePage()).toPNG());
    shots.push(path.join(dir, 'wsl-his-state.png'));

    // 1.0.3: conversations are saved, titled from the first message, reopened and deleted.
    const convCheck = await wc.executeJavaScript(`(async () => {
      document.querySelector('.navItem[data-tab="chat"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const c1 = await window.soul.conv.create('');
      await window.soul.conv.append(c1.id, { kind: 'user', text: 'شغل الديباجر' });
      await window.soul.conv.append(c1.id, { kind: 'mind', text: 'تمام يا أحمد' });
      const empty = await window.soul.conv.create('');
      const list1 = await window.soul.conv.list();
      const emptyListed = list1.some((r) => r.id === empty.id);
      await window.soul.conv.remove(empty.id);
      const got = await window.soul.conv.get(c1.id);
      const shown = document.querySelectorAll('#convList .convRow').length;
      await window.soul.conv.remove(c1.id);
      const list2 = await window.soul.conv.list();
      return {
        titled: list1.some((r) => r.id === c1.id && r.title === 'شغل الديباجر'),
        emptyConversationHidden: emptyListed === false,
        entries: got && got.entries ? got.entries.length : 0,
        listShown: shown >= 0,
        newButton: !!document.getElementById('btnNewConv'),
        gone: !list2.some((r) => r.id === c1.id),
      };
    })()`);
    fs.writeFileSync(path.join(dir, 'chat-conversations.png'), (await wc.capturePage()).toPNG());

    const report = {
      launchedNotepad: launched,
      launchTool: launchTool ? { name: launchTool.name, writes: launchTool.writes, titleAr: launchTool.titleAr } : null,
      programs: programs.slice(0, 6).map((p) => ({ id: p.id, installed: p.installed, how: p.how })),
      catalogCount,
      installTool: installTool ? { name: installTool.name, writes: installTool.writes } : null,
      wslTool: wslTool ? { name: wslTool.name, writes: wslTool.writes } : null,
      wslState: wslState ? { available: wslState.available, debian: wslState.debian, build: wslState.build } : null,
      programSearchBox: searchBox,
      wingetInfo,
      approvalCardShown: cardShown,
      scrollCheck,
      settingsCheck,
      promptCheck,
      protocolCheck,
      wslTextCheck,
      wslShot,
      pressCheck,
      blockerCheck,
      wsl1Check,
      rowBadges,
      cmdRowCheck,
      resultKeys,
      convCheck,
      at: new Date().toISOString(),
      platform: process.platform,
      shots,
      sysInfo: result && result.text ? result.text.slice(0, 400) : null,
      listDir: dirResult && dirResult.text ? dirResult.text.slice(0, 200) : null,
      calc: calcResult ? calcResult.text : null,
      info: await wc.executeJavaScript(`window.soul.info()`),
      models: await wc.executeJavaScript(`window.soul.models.state()`),
      tools: (await wc.executeJavaScript(`window.soul.tools.list()`)).length,
    };
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
    return report;
  })();
};
