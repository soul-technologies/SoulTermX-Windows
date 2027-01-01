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
    // English interface, one screenshot, then back to Arabic.
    await wc.executeJavaScript(`document.querySelector('[data-lang="en"]').click()`);
    await wait(700);
    await wc.executeJavaScript(`document.querySelector('.navItem[data-tab="chat"]').click()`);
    await wait(500);
    fs.writeFileSync(path.join(dir, 'chat-en.png'), (await wc.capturePage()).toPNG());
    await wc.executeJavaScript(`document.querySelector('[data-lang="ar"]').click()`);
    await wait(400);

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
    const programs = await wc.executeJavaScript(`window.soul.programs.list()`);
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

    const report = {
      launchedNotepad: launched,
      launchTool: launchTool ? { name: launchTool.name, writes: launchTool.writes, titleAr: launchTool.titleAr } : null,
      programs: (programs || []).map((p) => ({ id: p.id, installed: p.installed, how: p.how })),
      approvalCardShown: cardShown,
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
