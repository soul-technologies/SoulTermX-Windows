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
    const tabs = ['chat', 'terminal', 'tools', 'models', 'log', 'settings'];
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

    // A real tool call, run the way the mind runs it.
    const result = await wc.executeJavaScript(`window.soul.tools.run('sys_info', {})`);
    const dirResult = await wc.executeJavaScript(`window.soul.tools.run('list_dir', { path: '.' })`);
    const calcResult = await wc.executeJavaScript(`window.soul.tools.run('calc', { expr: '17*23' })`);
    const report = {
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
