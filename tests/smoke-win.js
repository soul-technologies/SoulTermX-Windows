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
  }
  console.log(stdout.trim());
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
