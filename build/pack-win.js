'use strict';
/**
 * Package the portable Windows build.
 *
 * No installer and no wine: @electron/packager assembles the win32-x64 app folder (it edits the exe's
 * resources with resedit, which is pure JavaScript), then the folder is zipped. His models and
 * settings live in %APPDATA%\SoulTerm X, so unzipping a new build over an old one never touches them.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { packager } = require('@electron/packager');
const { pngToIco } = require('./png-to-ico');

const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const out = path.join(root, 'dist');

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

function prepareVendor() {
  const vendor = path.join(root, 'src', 'renderer', 'vendor');
  fs.rmSync(vendor, { recursive: true, force: true });
  fs.mkdirSync(vendor, { recursive: true });
  const copies = [
    ['node_modules/@xterm/xterm/lib/xterm.js', 'xterm.js'],
    ['node_modules/@xterm/xterm/css/xterm.css', 'xterm.css'],
    ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'addon-fit.js'],
  ];
  for (const [from, to] of copies) {
    const p = path.join(root, from);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(vendor, to));
    else console.warn('missing for vendor: ' + from);
  }
}

async function main() {
  const version = pkg.version;
  const iconPng = path.join(root, 'build', 'icon.png');
  const iconIco = path.join(root, 'build', 'icon.ico');
  if (fs.existsSync(iconPng)) pngToIco(iconPng, iconIco);
  prepareVendor();

  const appPaths = await packager({
    dir: root,
    out: path.join(out, 'packed'),
    name: 'SoulTerm X',
    executableName: 'SoulTermX',
    appVersion: version,
    buildVersion: version,
    platform: 'win32',
    arch: 'x64',
    icon: fs.existsSync(iconIco) ? iconIco : undefined,
    asar: false,
    overwrite: true,
    prune: true,
    ignore: [
      /^\/dist($|\/)/,
      /^\/smoke($|\/)/,
      /^\/\.git($|\/)/,
      /^\/PLAN\.md$/,
      /^\/eval($|\/)/,
    ],
    win32metadata: {
      CompanyName: 'Soul Technologies',
      FileDescription: 'SoulTerm X - on-device agent for Windows',
      ProductName: 'SoulTerm X',
      InternalName: 'SoulTermX',
      OriginalFilename: 'SoulTermX.exe',
      LegalCopyright: 'AHMED ADEL - Soul Technologies',
    },
  });

  const appDir = appPaths[0];
  console.log('packaged: ' + appDir);

  // Prove the exe and the app files are where they should be.
  const exe = path.join(appDir, 'SoulTermX.exe');
  if (!fs.existsSync(exe)) throw new Error('the packaged app has no SoulTermX.exe');
  const size = fs.statSync(exe).size;
  console.log('exe: ' + exe + ' (' + Math.round(size / 1024) + ' KB)');

  const zipName = 'SoulTermX-Windows-' + version + '-portable.zip';
  const zipPath = path.join(out, zipName);
  fs.rmSync(zipPath, { force: true });
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      'Compress-Archive -Path "' + appDir + '\\*" -DestinationPath "' + zipPath + '" -Force'], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-q', '-r', zipPath, '.'], { cwd: appDir, stdio: 'inherit' });
  }
  const mb = (fs.statSync(zipPath).size / 1e6).toFixed(1);
  console.log('zip: ' + zipPath + ' (' + mb + ' MB)');

  fs.writeFileSync(path.join(out, 'build-info.json'), JSON.stringify({
    version,
    zip: zipName,
    zipBytes: fs.statSync(zipPath).size,
    exeBytes: size,
    builtAt: new Date().toISOString(),
    platform: process.platform,
  }, null, 2));
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
