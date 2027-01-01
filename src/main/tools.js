'use strict';
/**
 * The tool catalogue and the executor.
 *
 * One list is the only place a tool is described. The model-facing catalogue, the prompt, the
 * control screen and the reference page are all generated from it, so a tool can never exist in
 * one place and be missing in another. This is the same single-source idea as the Android app's
 * ToolManifest.kt, rewritten for Windows.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';

/** Set by the main process: launching needs the programs registry, which lives there. */
let launcher = null;
function setLauncher(fn) { launcher = fn; }
/** Set by the main process: installing and the WSL setup need the programs registry and Windows. */
let installer = null;
let wslSetup = null;
let debianInstaller = null;
function setDebianInstaller(fn) { debianInstaller = fn; }
function setInstaller(fn) { installer = fn; }
function setWslSetup(fn) { wslSetup = fn; }
const MAX_OUT = 4000;
const DEFAULT_TIMEOUT = 60000;

const CATEGORIES = {
  SYSTEM: { en: 'System', ar: 'النظام' },
  FILES: { en: 'Files', ar: 'الملفات' },
  NETWORK: { en: 'Network', ar: 'الشبكة' },
  SELF: { en: 'The mind itself', ar: 'العقل نفسه' },
};

/** Programs that only read: nothing is written and nothing leaves the machine. */
const READ_ONLY = new Set([
  'dir', 'ls', 'cat', 'type', 'more', 'find', 'findstr', 'where', 'which', 'whoami', 'hostname',
  'systeminfo', 'ver', 'date', 'time', 'ipconfig', 'ifconfig', 'ping', 'tracert', 'nslookup', 'arp',
  'netstat', 'route', 'getmac', 'tasklist', 'driverquery', 'wmic', 'echo', 'set', 'cd', 'pwd',
  'tree', 'fc', 'certutil', 'git', 'node', 'python', 'python3', 'wsl', 'uname', 'df', 'free', 'ps',
  'uptime', 'lsblk', 'lscpu', 'cat', 'head', 'tail', 'grep', 'sed', 'awk', 'jq', 'sha256sum', 'md5sum',
  'nvidia-smi', 'powershell', 'pwsh', 'cmd', 'bash', 'sh',
]);

/** Programs that write, delete, install or otherwise change the machine. */
const CHANGES = new Set([
  'del', 'erase', 'rm', 'rmdir', 'rd', 'move', 'mv', 'copy', 'cp', 'mkdir', 'md', 'ren', 'rename',
  'attrib', 'icacls', 'takeown', 'format', 'diskpart', 'reg', 'regedit', 'sc', 'net', 'schtasks',
  'powershell', 'pwsh', 'npm', 'pip', 'pip3', 'winget', 'choco', 'apt', 'apt-get', 'dpkg', 'tar',
  'unzip', 'zip', 'expand', 'compact', 'shutdown', 'restart', 'taskkill', 'kill', 'setx', 'tee',
  'out-file', 'new-item', 'remove-item', 'set-content', 'add-content', 'start-process', 'invoke-expression',
]);

/** Programs whose whole point is to send something off the machine. */
const SENDS = new Set([
  'curl', 'wget', 'ssh', 'scp', 'sftp', 'ftp', 'telnet', 'nc', 'ncat', 'netcat', 'invoke-webrequest',
  'invoke-restmethod', 'git', 'gh', 'mail', 'sendmail', 'msg', 'mstsc', 'pscp',
]);

/**
 * What a command would do, so the card can say it before it runs. Unknown programs are reported
 * as unknown rather than guessed at, exactly like the phone app: the model can emit any string.
 */
function classify(command) {
  const text = String(command || '').trim();
  if (!text) return 'read_only';
  const first = text.split(/\s|;|\||&&|\|\|/).filter(Boolean)[0] || '';
  const prog = path.basename(first).toLowerCase().replace(/\.exe$/, '');
  let verdict = 'unknown';
  if (READ_ONLY.has(prog)) verdict = 'read_only';
  else if (CHANGES.has(prog)) verdict = 'changes';
  else if (SENDS.has(prog)) verdict = 'sends';
  // A redirection writes a file whatever the program is.
  if (/(?<![0-9])>{1,2}\s*[^&]/.test(text)) verdict = 'changes';
  // Anything that pipes into a known changer is a change.
  for (const seg of text.split(/;|\||&&|\|\|/)) {
    const p = path.basename((seg.trim().split(/\s+/)[0] || '')).toLowerCase().replace(/\.exe$/, '');
    if (CHANGES.has(p) && verdict === 'read_only') verdict = 'changes';
    if (SENDS.has(p) && verdict !== 'changes') verdict = 'sends';
  }
  return verdict;
}

/** The verdict the card shows, from the tool's own nature first and the command second. */
function verdictFor(name, args) {
  const t = spec(name);
  const a = args || {};
  if (name === 'run_command' || name === 'wsl_run') return classify(a.command);
  if (t && t.danger) return t.danger;
  if (t && t.writes) return 'changes';
  return 'read_only';
}

/** A string that will be embedded in a PowerShell command must not be able to end it. */
function safeArg(value, { allowSpaces = true } = {}) {
  const s = String(value == null ? '' : value);
  if (/[`"';|&$<>\r\n]/.test(s)) throw new Error('that value has characters a command cannot take: ' + s.slice(0, 60));
  if (!allowSpaces && /\s/.test(s)) throw new Error('no spaces allowed here');
  return s;
}

function clip(s) {
  const t = String(s == null ? '' : s);
  return t.length > MAX_OUT ? t.slice(0, MAX_OUT) + '\n... (' + (t.length - MAX_OUT) + ' more characters)' : t;
}

function runShell(command, opts = {}) {
  return new Promise((resolve) => {
    const timeout = opts.timeout || DEFAULT_TIMEOUT;
    const cwd = opts.cwd || os.homedir();
    let child;
    if (IS_WIN) {
      const shell = opts.shell === 'cmd' ? 'cmd.exe' : 'powershell.exe';
      const args = opts.shell === 'cmd'
        ? ['/d', '/s', '/c', command]
        : ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command];
      child = spawn(shell, args, { cwd, windowsHide: true });
    } else {
      child = spawn('/bin/bash', ['-lc', command], { cwd });
    }
    let out = '';
    let done = false;
    const finish = (code, extra) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: code, out: clip(out + (extra || '')) });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* already gone */ }
      finish(124, '\n[timed out after ' + Math.round(timeout / 1000) + 's]');
    }, timeout);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (e) => finish(127, String(e.message)));
    child.on('close', (code) => finish(code == null ? 0 : code));
  });
}

function wslAvailable() {
  return new Promise((resolve) => {
    if (!IS_WIN) return resolve({ available: false, reason: 'not-windows' });
    execFile('wsl.exe', ['-l', '-q'], { timeout: 8000 }, (err, stdout) => {
      if (err) return resolve({ available: false, reason: 'wsl-missing' });
      const distros = stdout.split(/\r?\n/).map((s) => s.replace(/\0/g, '').trim()).filter(Boolean);
      resolve({ available: distros.length > 0, distros: distros, reason: distros.length ? '' : 'no-distro' });
    });
  });
}

function runWsl(command, opts = {}) {
  return new Promise((resolve) => {
    if (!IS_WIN) {
      // On the Linux dev/smoke box the "Debian" side is just the local shell.
      return runShell(command, opts).then(resolve);
    }
    const timeout = opts.timeout || DEFAULT_TIMEOUT;
    const child = spawn('wsl.exe', ['-e', 'bash', '-lc', command], { windowsHide: true });
    let out = '';
    let done = false;
    const finish = (code, extra) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: code, out: clip(out + (extra || '')) });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* already gone */ }
      finish(124, '\n[timed out after ' + Math.round(timeout / 1000) + 's]');
    }, timeout);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (e) => finish(127, String(e.message)));
    child.on('close', (code) => finish(code == null ? 0 : code));
  });
}

function fmtBytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = Number(n) || 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return v.toFixed(v >= 10 || i === 0 ? 0 : 1) + ' ' + u[i];
}

function safeCalc(expr) {
  const src = String(expr || '').trim().replace(/\^/g, '**').replace(/,/g, '');
  if (!src) throw new Error('empty expression');
  if (!/^[0-9+\-*/(). %eE]+$/.test(src)) throw new Error('only arithmetic is allowed');
  // eslint-disable-next-line no-new-func
  const v = Function('"use strict";return (' + src + ')')();
  if (typeof v !== 'number' || !isFinite(v)) throw new Error('not a number');
  return v;
}

/**
 * The catalogue. `writes` marks a tool that changes the machine; the ask-before-act setting uses
 * it, and the model is told so in the catalogue line it reads.
 */
const TOOLS = [
  {
    name: 'run_command',
    category: 'SYSTEM',
    titleEn: 'Windows command',
    titleAr: 'أمر ويندوز',
    desc: 'Run a command on this Windows PC in PowerShell (or cmd when shell is "cmd") and return its exit code and output. Use it for anything Windows: ipconfig, tasklist, dir, Get-Service, systeminfo.',
    params: [
      { name: 'command', type: 'string', desc: 'the command line to run', required: true },
      { name: 'shell', type: 'string', desc: 'powershell (default) or cmd', enum: ['powershell', 'cmd'] },
    ],
    writes: true,
    example: { command: 'ipconfig' },
    run: async (a) => {
      const r = await runShell(a.command, { shell: a.shell === 'cmd' ? 'cmd' : 'powershell' });
      return { ok: r.code === 0, text: 'exit ' + r.code + '\n' + r.out, data: { code: r.code } };
    },
  },
  {
    name: 'wsl_run',
    category: 'SYSTEM',
    titleEn: 'Debian (WSL)',
    titleAr: 'ديبيان (WSL)',
    desc: 'Run a command inside the Debian/Linux environment through WSL: bash, apt, python3, nmap, curl, git. Use this one when he says Debian or Linux, or names a Linux tool.',
    params: [{ name: 'command', type: 'string', desc: 'the command to run inside Linux', required: true }],
    writes: true,
    needs: 'Debian installed as a WSL distribution',
    example: { command: 'uname -a' },
    run: async (a) => {
      const r = await runWsl(a.command);
      return { ok: r.code === 0, text: 'exit ' + r.code + '\n' + r.out, data: { code: r.code } };
    },
  },
  {
    name: 'install_program',
    category: 'SYSTEM',
    titleEn: 'Install a program',
    titleAr: 'ثبّت برنامج',
    desc: 'Install a program from the app catalogue with winget, by its catalogue id. Only ids from the catalogue are accepted, so nothing outside the list can be installed. If the installer needs administrator rights, Windows shows its own prompt and the user answers it there.',
    params: [
      { name: 'id', type: 'string', desc: 'catalogue id, for example 7zip.7zip or VideoLAN.VLC', required: true },
    ],
    writes: true,
    danger: 'changes',
    example: { id: '7zip.7zip' },
    run: async (a) => {
      if (!installer) return { ok: false, text: 'installing is not available in this session' };
      const r = await installer(String(a.id || ''));
      const head = r.ok ? 'installed ' : 'the install did not finish: ';
      const tail = String(r.text || '').slice(-1200);
      return { ok: !!r.ok, text: head + r.name + ' (winget exit ' + r.code + ', ' + Math.round(r.ms / 1000) + 's) ' + tail, data: r };
    },
  },
  {
    name: 'debian_install',
    category: 'SYSTEM',
    titleEn: 'Install a tool inside Debian',
    titleAr: 'ثبّت أداة جوه ديبيان',
    desc: 'Install a pentest or security tool inside the Debian distribution with apt, as root inside that distro. Only the tools in the app list are accepted. Metasploit and Ghidra are large downloads that take many minutes; Ghidra window needs an X server on Windows 10.',
    params: [
      { name: 'id', type: 'string', desc: 'debian:sqlmap, debian:john, debian:hashcat, debian:metasploit or debian:ghidra', required: true },
    ],
    writes: true,
    danger: 'changes',
    example: { id: 'debian:sqlmap' },
    preview: (a) => require('./catalog').debianCommand(a && a.id),
    run: async (a) => {
      if (!debianInstaller) return { ok: false, text: 'installing inside Debian is not available in this session' };
      const r = await debianInstaller(String(a.id || ''));
      return { ok: !!r.ok, text: (r.ok ? 'installed ' : 'the install did not finish: ') + (r.name || a.id) + '\n' + String(r.text || '').slice(-1200), data: r };
    },
  },
  {
    name: 'wsl_setup',
    category: 'SYSTEM',
    titleEn: 'Set up Debian (WSL)',
    titleAr: 'جهّز ديبيان (WSL)',
    desc: 'Turn on the Windows Subsystem for Linux and install Debian. Windows requires administrator rights for this and shows its own prompt, and it requires one restart afterwards. The app cannot restart the machine.',
    params: [],
    writes: true,
    danger: 'changes',
    example: {},
    run: async () => {
      if (!wslSetup) return { ok: false, text: 'the WSL setup is not available in this session' };
      const r = await wslSetup();
      return { ok: !!r.ok, text: r.text || '', data: r };
    },
  },
  {
    name: 'launch_program',
    category: 'SYSTEM',
    titleEn: 'Launch a program',
    titleAr: 'شغّل برنامج',
    desc: 'Open an installed Windows program by full path or by a known name (Wireshark, Burp Suite, Nmap), or open a URL in the default browser. It never asks for administrator rights.',
    params: [
      { name: 'target', type: 'string', desc: 'program path, known program name, or a URL', required: true },
    ],
    writes: true,
    danger: 'changes',
    example: { target: 'Wireshark' },
    run: async (a) => {
      if (!launcher) return { ok: false, text: 'launching is not available in this session' };
      try {
        const r = await launcher(String(a.target || ''));
        return { ok: true, text: r.text || 'started' };
      } catch (e) {
        return { ok: false, text: String(e.message || e) };
      }
    },
  },
  {
    name: 'sys_info',
    category: 'SYSTEM',
    titleEn: 'Machine info',
    titleAr: 'معلومات الجهاز',
    desc: 'Report the machine: Windows version, CPU, total and free RAM, free space on each disk, uptime.',
    params: [],
    example: {},
    run: async () => {
      const cpus = os.cpus();
      const mem = { total: os.totalmem(), free: os.freemem() };
      const lines = [];
      lines.push('OS: ' + os.type() + ' ' + os.release() + ' (' + process.arch + ')');
      lines.push('Host: ' + os.hostname());
      lines.push('CPU: ' + (cpus[0] ? cpus[0].model.trim() : 'unknown') + ' x' + cpus.length);
      lines.push('RAM: ' + fmtBytes(mem.free) + ' free of ' + fmtBytes(mem.total));
      lines.push('Uptime: ' + (os.uptime() / 3600).toFixed(1) + ' h');
      if (IS_WIN) {
        const r = await runShell('Get-PSDrive -PSProvider FileSystem | Select-Object Name,@{n="FreeGB";e={[math]::Round($_.Free/1GB,1)}},@{n="UsedGB";e={[math]::Round($_.Used/1GB,1)}} | Format-Table -AutoSize | Out-String');
        lines.push('Disks:\n' + r.out.trim());
      } else {
        const r = await runShell('df -h / | tail -1');
        lines.push('Disks: ' + r.out.trim());
      }
      return { ok: true, text: lines.join('\n') };
    },
  },
  {
    name: 'list_processes',
    category: 'SYSTEM',
    titleEn: 'Processes',
    titleAr: 'البروسيسات',
    desc: 'List the running processes with their CPU and memory use, heaviest first.',
    params: [{ name: 'limit', type: 'integer', desc: 'how many to return, default 10' }],
    example: { limit: 10 },
    run: async (a) => {
      const n = Math.max(1, Math.min(50, parseInt(a.limit, 10) || 10));
      const cmd = IS_WIN
        ? 'Get-Process | Sort-Object CPU -Descending | Select-Object -First ' + n + ' Name,Id,@{n="CPU";e={[math]::Round($_.CPU,1)}},@{n="MemMB";e={[math]::Round($_.WorkingSet64/1MB,0)}} | Format-Table -AutoSize | Out-String'
        : 'ps -eo pid,pcpu,pmem,comm --sort=-pcpu | head -' + (n + 1);
      const r = await runShell(cmd);
      return { ok: true, text: r.out.trim() };
    },
  },
  {
    name: 'list_services',
    category: 'SYSTEM',
    titleEn: 'Services',
    titleAr: 'الخدمات',
    desc: 'List Windows services, optionally filtered by name, and say whether each is running.',
    params: [{ name: 'filter', type: 'string', desc: 'text to filter service names by' }],
    example: { filter: 'wuauserv' },
    run: async (a) => {
      let f = '';
      try { f = safeArg(String(a.filter || '')); } catch (e) { return { ok: false, text: String(e.message) }; }
      const cmd = IS_WIN
        ? 'Get-Service' + (f ? ' -Name "*' + f + '*"' : '') + ' | Select-Object Status,Name,DisplayName | Format-Table -AutoSize | Out-String'
        : 'systemctl list-units --type=service --no-pager | head -20';
      const r = await runShell(cmd);
      return { ok: r.code === 0, text: r.out.trim() };
    },
  },
  {
    name: 'event_log',
    category: 'SYSTEM',
    titleEn: 'Event log',
    titleAr: 'سجل الأحداث',
    desc: 'Show the newest Windows event log entries, with level (Error, Warning, Information) and source.',
    params: [
      { name: 'limit', type: 'integer', desc: 'how many entries, default 10' },
      { name: 'level', type: 'string', desc: 'Error, Warning, Information or any', enum: ['Error', 'Warning', 'Information', 'any'] },
    ],
    example: { limit: 10, level: 'Error' },
    run: async (a) => {
      const n = Math.max(1, Math.min(50, parseInt(a.limit, 10) || 10));
      const lvl = ['Error', 'Warning', 'Information'].includes(a.level) ? a.level : '';
      const cmd = IS_WIN
        ? 'Get-WinEvent -LogName System' + (lvl ? ' -MaxEvents 200 | Where-Object LevelDisplayName -eq "' + lvl + '"' : ' -MaxEvents ' + n) +
          ' | Select-Object -First ' + n + ' TimeCreated,LevelDisplayName,ProviderName,Id | Format-Table -AutoSize | Out-String'
        : 'journalctl -n ' + n + ' --no-pager';
      const r = await runShell(cmd, { timeout: 45000 });
      return { ok: r.code === 0, text: r.out.trim() };
    },
  },
  {
    name: 'net_adapters',
    category: 'NETWORK',
    titleEn: 'Network adapters',
    titleAr: 'كروت الشبكة',
    desc: 'List the network adapters with their IP addresses, gateway and DNS servers.',
    params: [],
    example: {},
    run: async () => {
      const cmd = IS_WIN
        ? 'Get-NetIPConfiguration | ForEach-Object { "{0} | {1} | IPv4 {2} | GW {3} | DNS {4}" -f $_.InterfaceAlias,$_.InterfaceDescription,($_.IPv4Address.IPAddress -join ","),$_.IPv4DefaultGateway.NextHop,($_.DNSServer.ServerAddresses -join ",") } | Out-String'
        : 'ip -o addr show | awk \'{print $2, $3, $4}\'';
      const r = await runShell(cmd, { timeout: 30000 });
      return { ok: true, text: r.out.trim() };
    },
  },
  {
    name: 'read_file',
    category: 'FILES',
    titleEn: 'Read a file',
    titleAr: 'قراءة ملف',
    desc: 'Read a text file and return its contents.',
    params: [{ name: 'path', type: 'string', desc: 'the file path', required: true }],
    example: { path: 'C:\\\\Users\\\\Public\\\\notes.txt' },
    run: async (a) => {
      const p = String(a.path || '').trim();
      if (!p) return { ok: false, text: 'no path given' };
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (!st) return { ok: false, text: 'no such file: ' + p };
      if (st.isDirectory()) return { ok: false, text: p + ' is a folder, use list_dir' };
      if (st.size > 2 * 1024 * 1024) return { ok: false, text: 'file is ' + fmtBytes(st.size) + ', too big to read whole; use run_command with Get-Content -TotalCount' };
      const text = fs.readFileSync(p, 'utf8');
      return { ok: true, text: clip(text) };
    },
  },
  {
    name: 'write_file',
    category: 'FILES',
    titleEn: 'Write a file',
    titleAr: 'كتابة ملف',
    desc: 'Create or overwrite a text file with the given content. Folders on the way are created.',
    params: [
      { name: 'path', type: 'string', desc: 'the file path', required: true },
      { name: 'content', type: 'string', desc: 'the text to write', required: true },
    ],
    writes: true,
    example: { path: 'C:\\\\Users\\\\Public\\\\hello.txt', content: 'hello' },
    run: async (a) => {
      const p = String(a.path || '').trim();
      if (!p) return { ok: false, text: 'no path given' };
      fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
      fs.writeFileSync(p, String(a.content == null ? '' : a.content), 'utf8');
      return { ok: true, text: 'wrote ' + Buffer.byteLength(String(a.content || '')) + ' bytes to ' + p };
    },
  },
  {
    name: 'list_dir',
    category: 'FILES',
    titleEn: 'List a folder',
    titleAr: 'محتويات فولدر',
    desc: 'List the files and folders inside a folder, with sizes.',
    params: [{ name: 'path', type: 'string', desc: 'the folder path', required: true }],
    example: { path: 'C:\\\\Users\\\\Public' },
    run: async (a) => {
      const p = String(a.path || '.').trim();
      const rows = fs.readdirSync(p, { withFileTypes: true }).slice(0, 300).map((d) => {
        let size = '';
        try { if (d.isFile()) size = fmtBytes(fs.statSync(path.join(p, d.name)).size); } catch (_) { /* gone */ }
        return (d.isDirectory() ? '[dir]  ' : '       ') + d.name + (size ? '  ' + size : '');
      });
      return { ok: true, text: rows.join('\n') || '(empty)' };
    },
  },
  {
    name: 'find_files',
    category: 'FILES',
    titleEn: 'Find files',
    titleAr: 'بحث عن ملفات',
    desc: 'Find files by name pattern under a folder.',
    params: [
      { name: 'path', type: 'string', desc: 'where to start searching', required: true },
      { name: 'pattern', type: 'string', desc: 'wildcard such as *.log or report*', required: true },
    ],
    example: { path: 'C:\\\\Users\\\\Public', pattern: '*.txt' },
    run: async (a) => {
      const root = String(a.path || '').trim();
      let pat = '*';
      try { pat = safeArg(String(a.pattern || '*').trim()); } catch (e) { return { ok: false, text: String(e.message) }; }
      const cmd = IS_WIN
        ? 'Get-ChildItem -Path "' + root + '" -Filter "' + pat + '" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 60 FullName,@{n="KB";e={[math]::Round($_.Length/1KB,1)}} | Format-Table -AutoSize | Out-String'
        : 'find "' + root + '" -name "' + pat + '" 2>/dev/null | head -60';
      const r = await runShell(cmd, { timeout: 45000 });
      return { ok: true, text: r.out.trim() || 'nothing found' };
    },
  },
  {
    name: 'search_text',
    category: 'FILES',
    titleEn: 'Search inside files',
    titleAr: 'بحث جوه الملفات',
    desc: 'Search for a piece of text inside the files of a folder and return the matching lines.',
    params: [
      { name: 'path', type: 'string', desc: 'folder to search', required: true },
      { name: 'text', type: 'string', desc: 'the text to look for', required: true },
    ],
    example: { path: 'C:\\\\Users\\\\Public', text: 'error' },
    run: async (a) => {
      const root = String(a.path || '').trim();
      let needle = '';
      try { needle = safeArg(String(a.text || '')); } catch (e) { return { ok: false, text: String(e.message) }; }
      if (!needle) return { ok: false, text: 'no text given' };
      const cmd = IS_WIN
        ? 'Get-ChildItem -Path "' + root + '" -Recurse -File -ErrorAction SilentlyContinue | Select-String -Pattern "' + needle + '" -SimpleMatch -List | Select-Object -First 40 Path,LineNumber,Line | Format-List | Out-String'
        : 'grep -rIl --exclude-dir=.git "' + needle + '" "' + root + '" 2>/dev/null | head -40';
      const r = await runShell(cmd, { timeout: 60000 });
      return { ok: true, text: r.out.trim() || 'nothing found' };
    },
  },
  {
    name: 'make_dir',
    category: 'FILES',
    titleEn: 'New folder',
    titleAr: 'فولدر جديد',
    desc: 'Create a folder, including any missing parent folders.',
    params: [{ name: 'path', type: 'string', desc: 'the folder path', required: true }],
    writes: true,
    example: { path: 'C:\\\\Users\\\\Public\\\\project' },
    run: async (a) => {
      const p = String(a.path || '').trim();
      if (!p) return { ok: false, text: 'no path given' };
      fs.mkdirSync(p, { recursive: true });
      return { ok: true, text: 'created ' + p };
    },
  },
  {
    name: 'delete_path',
    category: 'FILES',
    titleEn: 'Delete',
    titleAr: 'حذف',
    desc: 'Delete a file, or a folder with everything inside it. This cannot be undone.',
    params: [{ name: 'path', type: 'string', desc: 'the file or folder path', required: true }],
    writes: true,
    danger: 'changes',
    example: { path: 'C:\\\\Users\\\\Public\\\\old.txt' },
    run: async (a) => {
      const p = String(a.path || '').trim();
      if (!p) return { ok: false, text: 'no path given' };
      fs.rmSync(p, { recursive: true, force: true });
      return { ok: true, text: 'deleted ' + p };
    },
  },
  {
    name: 'net_probe',
    category: 'NETWORK',
    titleEn: 'Ping and DNS',
    titleAr: 'بينج ودي إن إس',
    desc: 'Ping a host, resolve a name with DNS, or test whether one TCP port answers.',
    params: [
      { name: 'host', type: 'string', desc: 'host name or IP address', required: true },
      { name: 'mode', type: 'string', desc: 'ping (default), dns, or port', enum: ['ping', 'dns', 'port'] },
      { name: 'port', type: 'integer', desc: 'the port for mode=port, default 443' },
    ],
    example: { host: 'google.com', mode: 'ping' },
    run: async (a) => {
      const host = String(a.host || '').trim().replace(/[^A-Za-z0-9.:\-_]/g, '');
      if (!host) return { ok: false, text: 'no host given' };
      if (!host) return { ok: false, text: 'no host given' };
      const mode = a.mode || 'ping';
      if (mode === 'dns') {
        const cmd = IS_WIN ? 'Resolve-DnsName -Name "' + host + '" -ErrorAction Stop | Select-Object -First 6 Name,Type,IPAddress | Format-Table -AutoSize | Out-String' : 'getent hosts ' + host;
        const r = await runShell(cmd, { timeout: 20000 });
        return { ok: r.code === 0, text: r.out.trim() || 'no answer' };
      }
      if (mode === 'port') {
        const port = parseInt(a.port, 10) || 443;
        const cmd = IS_WIN ? 'Test-NetConnection -ComputerName "' + host + '" -Port ' + port + ' -InformationLevel Quiet' : 'timeout 3 bash -c "</dev/tcp/' + host + '/' + port + '" && echo open || echo closed';
        const r = await runShell(cmd, { timeout: 25000 });
        return { ok: true, text: host + ':' + port + ' -> ' + r.out.trim() };
      }
      const cmd = IS_WIN ? 'Test-Connection -ComputerName "' + host + '" -Count 3 | Select-Object Address,ResponseTime | Format-Table -AutoSize | Out-String' : 'ping -c 3 -W 2 ' + host;
      const r = await runShell(cmd, { timeout: 25000 });
      return { ok: r.code === 0, text: r.out.trim() };
    },
  },
  {
    name: 'http_get',
    category: 'NETWORK',
    titleEn: 'Fetch a page',
    titleAr: 'جلب صفحة',
    desc: 'Fetch a URL and return the first part of the response body.',
    params: [{ name: 'url', type: 'string', desc: 'the full URL', required: true }],
    writes: false,
    danger: 'sends',
    example: { url: 'https://example.com' },
    run: async (a) => {
      const url = String(a.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return { ok: false, text: 'only http and https URLs' };
      try { safeArg(url); } catch (e) { return { ok: false, text: String(e.message) }; }
      const cmd = IS_WIN
        ? '(Invoke-WebRequest -Uri "' + url + '" -UseBasicParsing -TimeoutSec 25).Content'
        : 'curl -sS -L --max-time 25 "' + url + '"';
      const r = await runShell(cmd, { timeout: 35000 });
      return { ok: r.code === 0, text: clip(r.out) };
    },
  },
  {
    name: 'whois_lookup',
    category: 'NETWORK',
    titleEn: 'Whois',
    titleAr: 'هويس',
    desc: 'Look up the registration of a domain: registrar, creation date, name servers.',
    params: [{ name: 'domain', type: 'string', desc: 'the domain name', required: true }],
    danger: 'sends',
    example: { domain: 'example.com' },
    run: async (a) => {
      const d = String(a.domain || '').trim().replace(/[^A-Za-z0-9.\-]/g, '');
      if (!d) return { ok: false, text: 'no domain given' };
      const r = await runWsl('whois ' + d + ' 2>&1 | head -40');
      return { ok: r.code === 0, text: r.out.trim() || 'no answer' };
    },
  },
  {
    name: 'calc',
    category: 'SELF',
    titleEn: 'Calculator',
    titleAr: 'آلة حاسبة',
    desc: 'Evaluate an arithmetic expression and return the number.',
    params: [{ name: 'expr', type: 'string', desc: 'expression such as 17*23 or (1200/7)*3', required: true }],
    example: { expr: '17*23' },
    run: async (a) => {
      try {
        const v = safeCalc(a.expr);
        return { ok: true, text: String(v) };
      } catch (e) {
        return { ok: false, text: String(e.message) };
      }
    },
  },
  {
    name: 'hash_text',
    category: 'SELF',
    titleEn: 'Hash',
    titleAr: 'هاش',
    desc: 'Hash a piece of text with md5, sha1 or sha256.',
    params: [
      { name: 'text', type: 'string', desc: 'the text to hash', required: true },
      { name: 'alg', type: 'string', desc: 'md5, sha1 (default) or sha256', enum: ['md5', 'sha1', 'sha256'] },
    ],
    example: { text: 'abc', alg: 'sha256' },
    run: async (a) => {
      const alg = ['md5', 'sha1', 'sha256'].includes(a.alg) ? a.alg : 'sha256';
      const h = crypto.createHash(alg).update(String(a.text || '')).digest('hex');
      return { ok: true, text: alg + ': ' + h };
    },
  },
  {
    name: 'clipboard_read',
    category: 'SELF',
    titleEn: 'Read the clipboard',
    titleAr: 'اقرا الكليبورد',
    desc: 'Return what is currently on the clipboard.',
    params: [],
    example: {},
    run: async () => {
      const cmd = IS_WIN ? 'Get-Clipboard -Raw' : 'xclip -o -selection clipboard 2>/dev/null || true';
      const r = await runShell(cmd, { timeout: 10000 });
      return { ok: true, text: r.out.trim() || '(empty)' };
    },
  },
  {
    name: 'clipboard_write',
    category: 'SELF',
    titleEn: 'Write to the clipboard',
    titleAr: 'اكتب في الكليبورد',
    desc: 'Put a piece of text on the clipboard.',
    params: [{ name: 'text', type: 'string', desc: 'the text to copy', required: true }],
    writes: true,
    example: { text: 'hello' },
    run: async (a) => {
      const t = String(a.text || '');
      const cmd = IS_WIN ? 'Set-Clipboard -Value "' + t.replace(/"/g, '`"') + '"' : 'printf %s ' + JSON.stringify(t) + ' | xclip -selection clipboard 2>/dev/null || true';
      const r = await runShell(cmd, { timeout: 10000 });
      return { ok: r.code === 0, text: 'copied ' + t.length + ' characters' };
    },
  },
  {
    name: 'open_path',
    category: 'SYSTEM',
    titleEn: 'Open a file or folder',
    titleAr: 'افتح ملف أو فولدر',
    desc: 'Open a file or folder in its normal Windows application, or open a URL in the browser.',
    params: [{ name: 'path', type: 'string', desc: 'file, folder or URL to open', required: true }],
    writes: false,
    danger: 'changes',
    example: { path: 'C:\\\\Users\\\\Public' },
    run: async (a) => {
      const p = String(a.path || '').trim();
      if (!p) return { ok: false, text: 'no path given' };
      if (/["`;|&$<>\r\n]/.test(p)) return { ok: false, text: 'that path has characters this tool will not pass to a shell' };
      const cmd = IS_WIN ? 'Start-Process "' + p + '"' : 'xdg-open "' + p + '" >/dev/null 2>&1 &';
      const r = await runShell(cmd, { timeout: 10000 });
      return { ok: r.code === 0, text: 'opened ' + p };
    },
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

function spec(name) {
  return BY_NAME.get(name) || null;
}

/** The list the model is offered: only the tools that are switched on. */
function enabledTools(enabledFn) {
  return TOOLS.filter((t) => (typeof enabledFn === 'function' ? enabledFn(t.name) : true));
}

/** One JSON line per tool, the way the phone app hands its catalogue to the model. */
function catalogue(enabledFn) {
  return enabledTools(enabledFn)
    .map((t) => {
      const args = t.params.map((p) => p.name + ':' + p.type + (p.required ? '!' : '') + (p.enum ? '=' + p.enum.join('|') : '')).join(', ');
      return '- ' + t.name + '(' + args + '): ' + t.desc + (t.writes ? ' [changes the machine]' : '');
    })
    .join('\n');
}

/** OpenAI-style function schemas for llama-server's native tool calling. */
function schemas(enabledFn) {
  return enabledTools(enabledFn).map((t) => {
    const props = {};
    const required = [];
    for (const p of t.params) {
      const prop = { type: p.type === 'integer' ? 'integer' : 'string', description: p.desc };
      if (p.enum) prop.enum = p.enum;
      props[p.name] = prop;
      if (p.required) required.push(p.name);
    }
    return {
      type: 'function',
      function: {
        name: t.name,
        description: t.desc,
        parameters: { type: 'object', properties: props, required: required },
      },
    };
  });
}

/**
 * Run one tool. Every call returns {ok, text}; the caller logs it.
 * A tool that is switched off, unknown, or missing its required arguments is refused here, not by
 * the model, so the refusal is the same sentence every time.
 */
async function execute(name, args, enabledFn) {
  const t = spec(name);
  if (!t) return { ok: false, text: 'There is no tool called "' + name + '".', tool: name };
  if (typeof enabledFn === 'function' && !enabledFn(name)) {
    return { ok: false, text: 'The tool "' + t.titleEn + '" is switched off in the current profile.', tool: name };
  }
  const a = args && typeof args === 'object' ? args : {};
  for (const p of t.params) {
    if (p.required && (a[p.name] == null || String(a[p.name]).trim() === '')) {
      return { ok: false, text: 'The tool "' + name + '" needs "' + p.name + '".', tool: name };
    }
  }
  try {
    const out = await t.run(a);
    return { ok: out.ok !== false, text: out.text || '', data: out.data || {}, tool: name };
  } catch (e) {
    return { ok: false, text: 'error: ' + (e && e.message ? e.message : String(e)), tool: name };
  }
}

module.exports = {
  TOOLS, CATEGORIES, spec, catalogue, schemas, execute, enabledTools, classify, verdictFor,
  runShell, runWsl, wslAvailable, fmtBytes, setLauncher, setInstaller, setWslSetup, setDebianInstaller, IS_WIN,
};
