'use strict';
/**
 * Smoke test: boot the real app, walk every tab, take screenshots, run real tool calls, and fail
 * loudly if any of it did not happen. Runs the same way on Windows and on Linux (CI uses both).
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'smoke');
const electron = require('electron');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const env = Object.assign({}, process.env, {
  SOUL_SMOKE: '1',
  SOUL_SMOKE_DIR: outDir,
  ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
});

const args = ['.'];
if (process.platform === 'linux') args.push('--no-sandbox');
if (process.platform === 'linux') {
  // Headless Linux needs a display; CI installs xvfb and runs this through xvfb-run.
  if (!process.env.DISPLAY) console.warn('warning: no DISPLAY set; run under xvfb-run on Linux');
}

const child = spawn(electron, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
child.stdout.on('data', (d) => { stdout += d.toString(); });
child.stderr.on('data', (d) => { stderr += d.toString(); });

const timer = setTimeout(() => {
  console.error('smoke test timed out after 120s');
  try { child.kill(); } catch (_) { /* gone */ }
  process.exit(1);
}, 120000);

child.on('close', (code) => {
  clearTimeout(timer);
  const reportPath = path.join(outDir, 'report.json');
  const hasReport = fs.existsSync(reportPath);
  const report = hasReport ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : null;
  const problems = [];
  if (code !== 0) problems.push('the app exited with code ' + code);
  if (!hasReport) problems.push('no report.json was written');
  if (report) {
    if (!report.shots || report.shots.length < 6) problems.push('fewer than six screenshots');
    if (!report.tools || report.tools < 20) problems.push('tools did not load (' + report.tools + ')');
    if (!report.calc || report.calc !== '391') problems.push('the calculator tool returned ' + JSON.stringify(report.calc));
    if (!report.sysInfo || !/OS:/.test(report.sysInfo)) problems.push('sys_info returned nothing usable');
    if (!report.models || !report.models.models || report.models.models.length < 3) problems.push('the model catalogue did not load');
    if (!report.resultKeys || report.resultKeys.missing.length) problems.push('a setup result has no sentence: ' + JSON.stringify(report.resultKeys && report.resultKeys.missing));
    if (!report.pressCheck) problems.push('the setup press was not checked');
    else if (report.pressCheck.skipped) { /* Windows: the press would really install Debian */ }
    else {
      if (!report.pressCheck.note) problems.push('pressing "set up Debian" left no message on screen');
      if (report.pressCheck.busy) problems.push('the setup press left the button stuck busy');
      if (!report.pressCheck.btnEnabled) problems.push('the setup button stayed disabled after the press');
      if (report.pressCheck.toastShown) problems.push('the setup result is drawn as a floating toast over the program list');
    }
    const wt = report.wslTextCheck;
    if (!wt) problems.push('the WSL state line was not checked');
    else {
      if (!wt.clean) problems.push('the WSL state line still contains raw command text');
      if (!wt.hasArabic) problems.push('the WSL state line lost its Arabic sentences');
      if (!wt.namesIncomplete) problems.push('Debian tool names are not shown in Arabic');
      if (!wt.his) problems.push('his machine state was not checked');
      else {
        if (!wt.his.noDisabled) problems.push('WSL on with no distribution still shows a disabled line');
        if (!wt.his.singleTruth) problems.push('the card shows two verdict lines that can read as opposites');
        if (!wt.his.onButEmpty) problems.push('WSL on with no distribution does not say so');
        if (!wt.his.nextStep) problems.push('the next step (set up Debian) is missing from the line');
        if (!wt.his.noReason) problems.push('a reason line is shown when nothing failed');
        if (!wt.his.version) problems.push('the default WSL version is missing from the line');
      }
    }
  }
  console.log(stdout.trim());
  // The WSL verdict is the thing he reported broken twice: prove the rules against his machine's real
  // answers (feature on, no distribution, exit code 1) and against the machine running this test.
  // The failure rules are pure, so they are checked on every platform with his exact error text.
  {
    const w = require(path.join(root, 'src', 'main', 'wslparse.js'));
    const his = 'Installing: Debian GNU/Linux\nWSL2 is unable to start since virtualization is not enabled on this machine.\nError code: Wsl/InstallDistro/Service/RegisterDistro/CreateVm/HCS/HCS_E_HYPERV_NOT_INSTALLED';
    if (w.classifyFailure(his) !== 'virtualization') problems.push('his virtualization error was not recognised');
    if (w.parseVmPlatform('2') !== false || w.parseVmPlatform('1') !== true) problems.push('the Virtual Machine Platform state was misread');
    if (w.parseVt('True') !== true || w.parseVt('False') !== false) problems.push('the firmware virtualization flag was misread');
    if (w.deriveBlocker({ vmPlatform: false, vtEnabled: true, failure: his }) !== 'vm-platform') problems.push('component-off was not chosen first');
    if (w.deriveBlocker({ vmPlatform: true, vtEnabled: false, failure: his }) !== 'virtualization') problems.push('bios-off was not recognised');
    if (w.deriveBlocker({ vmPlatform: false, vtEnabled: false, failure: his }) !== 'both') problems.push('both-off was not recognised');
    if (w.deriveBlocker({ vmPlatform: true, vtEnabled: true, hypervisor: true, failure: his }) !== 'unknown') problems.push('an unexplained failure was given a guess');
    if (w.deriveBlocker({ vmPlatform: true, vtEnabled: true, hypervisor: false, failure: his }) !== 'virtualization') problems.push('a hypervisor that is not running was not recognised');
    if (w.deriveBlocker({ vmPlatform: null, vtEnabled: null, failure: his }) !== 'virtualization') problems.push('with unreadable flags the error text was ignored');
    const bc = report.blockerCheck;
    if (!bc) problems.push('the blocked-Debian card was not checked');
    else {
      if (!bc.vm.says || !bc.vm.fix || !bc.vm.notReady || !bc.vm.clean) problems.push('component-off card is wrong: ' + JSON.stringify(bc.vm));
      if (!bc.vt.says || !bc.vt.fix || !bc.vt.notReady) problems.push('bios-off card is wrong: ' + JSON.stringify(bc.vt));
      if (!bc.both.says || !bc.both.fix) problems.push('both-off card is wrong');
      if (!bc.ready.says || !bc.ready.noBlocker) problems.push('a working Debian is not reported ready');
      if (!bc.unknown.says) problems.push('an unconfirmed Debian is not reported honestly');
    }
    const w1 = report.wsl1Check;
    if (!w1) problems.push('the WSL1 card was not checked');
    else {
      if (!w1.saysWsl1) problems.push('a WSL1 distro is not named in the card');
      if (!w1.note) problems.push('the WSL1 card does not say what WSL1 cannot do');
      if (!w1.stillReady) problems.push('a running WSL1 distro is not reported ready');
      if (!w1.offer || !w1.caveat) problems.push('the WSL1 fallback is not offered with its caveat');
      if (!w1.later) problems.push('the card does not say the switch to WSL2 keeps the distro');
    }
    const badges = report.rowBadges || [];
    const byId = {};
    badges.forEach((b) => { byId[b.id] = b; });
    if (badges.length !== 5) problems.push('the Debian rows are missing (' + badges.length + ')');
    ['debian:sqlmap', 'debian:john', 'debian:hashcat', 'debian:metasploit', 'debian:ghidra'].forEach((id) => {
      if (!byId[id] || !byId[id].badge) problems.push('no WSL1 badge on ' + id);
    });
    if (byId['debian:hashcat'] && byId['debian:hashcat'].wsl1 !== 'blocked') problems.push('hashcat is not marked as needing WSL2');
    const cr = report.cmdRowCheck;
    if (!cr || !cr.visible || cr.text !== 'wsl.exe --install --no-distribution' || !cr.copyBtn) problems.push('the command is not on its own line with a copy button: ' + JSON.stringify(cr));
  }
  if (process.platform === 'win32') {
    const { interpretWsl } = require(path.join(root, 'src', 'main', 'wslparse.js'));
    const hisStatus = 'Default Version: 2\r\n\r\nWindows Subsystem for Linux has no installed distributions.\r\nDistributions can be installed by visiting the Microsoft Store:\r\nhttps://aka.ms/wslstore\r\n';
    const his = interpretWsl({ statusCode: 1, statusOut: hisStatus, listCode: 1, listOut: hisStatus });
    if (!his.enabled) problems.push('WSL: a working install with no distribution was read as "not enabled"');
    if (his.defaultVersion !== 2) problems.push('WSL: default version 2 was not read (got ' + his.defaultVersion + ')');
    if (his.error) problems.push('WSL: a working install with no distribution was reported as an error (' + his.error + ')');
    const off = interpretWsl({
      statusCode: 1,
      statusOut: 'The Windows Subsystem for Linux optional component is not enabled. Please enable it and try again.\r\nSee https://aka.ms/wslinstall for details.',
      listCode: 1,
      listOut: '',
    });
    if (off.enabled || off.error !== 'wsl-not-enabled') problems.push('WSL: the feature-off answer was not read as not enabled (got ' + off.error + ')');
    const withDistro = interpretWsl({
      statusCode: 0,
      statusOut: 'Default Version: 2\r\n\r\nDefault Distribution: Ubuntu\r\n',
      listCode: 0,
      listOut: '  NAME      STATE           VERSION\r\n* Ubuntu    Running         2\r\n',
    });
    if (!withDistro.enabled || withDistro.distros.length !== 1 || withDistro.distros[0].name !== 'Ubuntu') problems.push('WSL: a real distribution list was not parsed');

    // And what this machine actually answers, read through the same rules.
    const run = (cmd, args) => {
      const r = require('child_process').spawnSync(cmd, args, { encoding: 'utf8', timeout: 60000 });
      return { code: typeof r.status === 'number' ? r.status : -1, out: String(r.stdout || '') + String(r.stderr || '') };
    };
    const st = run('wsl.exe', ['--status']);
    const ls = run('wsl.exe', ['-l', '-v']);
    const real = interpretWsl({ statusCode: st.code, statusOut: st.out, listCode: ls.code, listOut: ls.out });
    console.log('WSL on this runner: status exit ' + st.code + ', list exit ' + ls.code + ', verdict ' + JSON.stringify({ enabled: real.enabled, version: real.defaultVersion, distros: real.distros.map((d) => d.name), error: real.error }));
    if (/Default Version|Default Distribution/i.test(st.out) && !real.enabled) problems.push('WSL: this machine printed a status block and was read as not enabled');
    if (/NAME\s+STATE\s+VERSION/i.test(ls.out) && real.distros.length === 0) problems.push('WSL: this machine listed distributions and none were parsed');
  }
  // Every catalogue id must exist in winget before a build ships: a guessed id would fail in front
  // of him, or install the wrong thing.
  if (process.platform === 'win32' && !problems.length) {
    const idCheck = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'winget-ids.js'), '--json', path.join(outDir, 'winget-ids.json')], { encoding: 'utf8', timeout: 15 * 60 * 1000 });
    console.log(String(idCheck.stdout || '').slice(-4000));
    if (idCheck.status !== 0) problems.push('the winget catalogue check failed (see winget-ids.json)');
  }
  if (stderr.trim()) console.error(stderr.trim().slice(-3000));
  if (problems.length) {
    console.error('\nSMOKE FAILED:\n- ' + problems.join('\n- '));
    process.exit(1);
  }
  console.log('\nSMOKE PASSED: ' + report.shots.length + ' screenshots, ' + report.tools + ' tools, real tool calls verified.');
  console.log('screenshots: ' + outDir);
});
