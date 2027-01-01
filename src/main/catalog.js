'use strict';
/**
 * The programs he can install from inside the app.
 *
 * One list, one place: the Programs screen, the search box and the install tool all read it. Every
 * entry carries the winget package id, because that id is the only thing the installer runs - the
 * mind can pick an id from here, never invent one.
 *
 * An id that does not exist in the winget repository fails honestly ("مفيش باكدج بالاسم ده") and
 * installs nothing. `tests/winget-ids.js` checks every id on a Windows runner so a wrong one is
 * caught before a build ships, not after.
 */

const GROUPS = {
  network: { en: 'Network', ar: 'الشبكة' },
  dev: { en: 'Developer tools', ar: 'أدوات المطورين' },
  archive: { en: 'Archivers', ar: 'الضغط وفك الضغط' },
  media: { en: 'Media', ar: 'الوسائط' },
  monitor: { en: 'System monitoring', ar: 'مراقبة النظام' },
  database: { en: 'Databases', ar: 'قواعد البيانات' },
  editor: { en: 'Editors', ar: 'المحررات' },
  security: { en: 'Security', ar: 'الأمان' },
};

const CATALOG = [
  /* ---------------------------------------------------------------- network */
  { id: 'WiresharkFoundation.Wireshark', group: 'network', name: 'Wireshark', nameAr: 'وايرشارك', whatEn: 'Packet capture and analysis.', whatAr: 'تحليل الباكيتات على الشبكة.', exe: 'Wireshark.exe' },
  { id: 'Insecure.Nmap', group: 'network', name: 'Nmap', nameAr: 'إن ماب', whatEn: 'Network and port scanning.', whatAr: 'فحص الشبكة والمنافذ.', exe: 'nmap.exe', wsl: 'nmap' },
  { id: 'PortSwigger.BurpSuite.Community', group: 'network', name: 'Burp Suite Community', nameAr: 'بيرب سويت', whatEn: 'Web app testing and request interception.', whatAr: 'اختبار تطبيقات الويب واعتراض الطلبات.', exe: 'BurpSuiteCommunity.exe' },
  { id: 'PuTTY.PuTTY', group: 'network', name: 'PuTTY', nameAr: 'بوتي', whatEn: 'SSH and telnet client.', whatAr: 'عميل SSH وتلنت.', exe: 'putty.exe' },
  { id: 'WinSCP.WinSCP', group: 'network', name: 'WinSCP', nameAr: 'وين إس سي بي', whatEn: 'SFTP and FTP client.', whatAr: 'نقل ملفات SFTP وFTP.', exe: 'WinSCP.exe' },
  { id: 'WireGuard.WireGuard', group: 'network', name: 'WireGuard', nameAr: 'واير جارد', whatEn: 'VPN tunnel.', whatAr: 'نفق VPN.', exe: 'wireguard.exe' },
  { id: 'Tailscale.Tailscale', group: 'network', name: 'Tailscale', nameAr: 'تيل سكيل', whatEn: 'Private mesh network.', whatAr: 'شبكة خاصة بين أجهزتك.', exe: 'tailscale-ipn.exe' },
  { id: 'OpenVPNTechnologies.OpenVPN', group: 'network', name: 'OpenVPN', nameAr: 'أوبن VPN', whatEn: 'VPN client.', whatAr: 'عميل VPN.', exe: 'openvpn-gui.exe' },
  { id: 'Cloudflare.cloudflared', group: 'network', name: 'cloudflared', nameAr: 'كلاودفلير تانل', whatEn: 'Cloudflare tunnel client.', whatAr: 'نفق كلاودفلير.', exe: 'cloudflared.exe' },
  { id: 'Postman.Postman', group: 'network', name: 'Postman', nameAr: 'بوستمان', whatEn: 'API testing.', whatAr: 'اختبار الـAPI.', exe: 'Postman.exe' },
  { id: 'cURL.cURL', group: 'network', name: 'curl', nameAr: 'كيرل', whatEn: 'Command-line HTTP client.', whatAr: 'عميل HTTP من التيرمنال.', exe: 'curl.exe' },
  { id: 'mRemoteNG.mRemoteNG', group: 'network', name: 'mRemoteNG', nameAr: 'إم ريموت', whatEn: 'All your remote sessions in one window.', whatAr: 'كل جلسات الريموت في شباك واحد.', exe: 'mRemoteNG.exe' },
  { id: 'Bruno.Bruno', group: 'network', name: 'Bruno', nameAr: 'برونو', whatEn: 'Offline API client.', whatAr: 'عميل API شغال أوفلاين.', exe: 'bruno.exe' },

  /* ---------------------------------------------------------------- dev */
  { id: 'Git.Git', group: 'dev', name: 'Git', nameAr: 'جيت', whatEn: 'Version control.', whatAr: 'إدارة نسخ الكود.', exe: 'git.exe' },
  { id: 'Microsoft.VisualStudioCode', group: 'dev', name: 'Visual Studio Code', nameAr: 'فيجوال ستوديو كود', whatEn: 'Code editor.', whatAr: 'محرر كود.', exe: 'Code.exe' },
  { id: 'Microsoft.WindowsTerminal', group: 'dev', name: 'Windows Terminal', nameAr: 'ويندوز تيرمنال', whatEn: 'Tabs for PowerShell and WSL.', whatAr: 'تيرمنال بتبويبات لـPowerShell وWSL.', exe: 'WindowsTerminal.exe' },
  { id: 'Microsoft.PowerShell', group: 'dev', name: 'PowerShell 7', nameAr: 'باور شل ٧', whatEn: 'The newer PowerShell.', whatAr: 'نسخة باور شل الأحدث.', exe: 'pwsh.exe' },
  { id: 'Microsoft.PowerToys', group: 'dev', name: 'PowerToys', nameAr: 'باور تويز', whatEn: 'Windows utilities from Microsoft.', whatAr: 'أدوات ويندوز من مايكروسوفت.', exe: 'PowerToys.exe' },
  { id: 'OpenJS.NodeJS.LTS', group: 'dev', name: 'Node.js LTS', nameAr: 'نود جي إس', whatEn: 'JavaScript runtime.', whatAr: 'بيئة تشغيل جافاسكريبت.', exe: 'node.exe' },
  { id: 'Python.Python.3.12', group: 'dev', name: 'Python 3.12', nameAr: 'بايثون ٣.١٢', whatEn: 'Python runtime.', whatAr: 'بيئة تشغيل بايثون.', exe: 'python.exe' },
  { id: 'GoLang.Go', group: 'dev', name: 'Go', nameAr: 'جو', whatEn: 'Go toolchain.', whatAr: 'أدوات لغة جو.', exe: 'go.exe' },
  { id: 'Rustlang.Rustup', group: 'dev', name: 'Rust', nameAr: 'رست', whatEn: 'Rust toolchain.', whatAr: 'أدوات لغة رست.', exe: 'rustup.exe' },
  { id: 'Docker.DockerDesktop', group: 'dev', name: 'Docker Desktop', nameAr: 'دوكر', whatEn: 'Containers on Windows.', whatAr: 'حاويات على ويندوز.', exe: 'Docker Desktop.exe' },
  { id: 'Microsoft.VisualStudio.2022.Community', group: 'dev', name: 'Visual Studio 2022', nameAr: 'فيجوال ستوديو ٢٠٢٢', whatEn: 'Full IDE.', whatAr: 'بيئة تطوير كاملة.', exe: 'devenv.exe' },
  { id: 'Google.AndroidStudio', group: 'dev', name: 'Android Studio', nameAr: 'أندرويد ستوديو', whatEn: 'Android development.', whatAr: 'تطوير أندرويد.', exe: 'studio64.exe' },

  /* ---------------------------------------------------------------- archive */
  { id: '7zip.7zip', group: 'archive', name: '7-Zip', nameAr: '٧ زيب', whatEn: 'Archiver.', whatAr: 'ضغط وفك ضغط.', exe: '7zFM.exe' },
  { id: 'RARLab.WinRAR', group: 'archive', name: 'WinRAR', nameAr: 'وين رار', whatEn: 'Archiver.', whatAr: 'ضغط وفك ضغط.', exe: 'WinRAR.exe' },

  /* ---------------------------------------------------------------- media */
  { id: 'VideoLAN.VLC', group: 'media', name: 'VLC', nameAr: 'في إل سي', whatEn: 'Plays almost anything.', whatAr: 'بيشغل أي صيغة تقريبًا.', exe: 'vlc.exe' },
  { id: 'HandBrake.HandBrake', group: 'media', name: 'HandBrake', nameAr: 'هاند بريك', whatEn: 'Video conversion.', whatAr: 'تحويل الفيديو.', exe: 'HandBrake.exe' },
  { id: 'OBSProject.OBSStudio', group: 'media', name: 'OBS Studio', nameAr: 'أو بي إس', whatEn: 'Recording and streaming.', whatAr: 'تسجيل وبث.', exe: 'obs64.exe' },
  { id: 'Audacity.Audacity', group: 'media', name: 'Audacity', nameAr: 'أوداسيتي', whatEn: 'Audio editor.', whatAr: 'تحرير الصوت.', exe: 'Audacity.exe' },
  { id: 'GIMP.GIMP', group: 'media', name: 'GIMP', nameAr: 'جيمب', whatEn: 'Image editor.', whatAr: 'تحرير الصور.', exe: 'gimp-2.10.exe' },
  { id: 'Inkscape.Inkscape', group: 'media', name: 'Inkscape', nameAr: 'إنك سكيب', whatEn: 'Vector drawing.', whatAr: 'رسم فيكتور.', exe: 'inkscape.exe' },
  { id: 'KDE.Krita', group: 'media', name: 'Krita', nameAr: 'كريتا', whatEn: 'Digital painting.', whatAr: 'رسم رقمي.', exe: 'krita.exe' },
  { id: 'BlenderFoundation.Blender', group: 'media', name: 'Blender', nameAr: 'بلندر', whatEn: '3D modelling and animation.', whatAr: 'نمذجة وأنيميشن ثلاثي الأبعاد.', exe: 'blender.exe' },
  { id: 'Gyan.FFmpeg', group: 'media', name: 'FFmpeg', nameAr: 'إف إف إمبيج', whatEn: 'Convert anything from the command line.', whatAr: 'تحويل أي صيغة من التيرمنال.', exe: 'ffmpeg.exe' },
  { id: 'Meltytech.Shotcut', group: 'media', name: 'Shotcut', nameAr: 'شوت كت', whatEn: 'Video editor.', whatAr: 'محرر فيديو.', exe: 'shotcut.exe' },
  { id: 'Spotify.Spotify', group: 'media', name: 'Spotify', nameAr: 'سبوتيفاي', whatEn: 'Music streaming.', whatAr: 'موسيقى.', exe: 'Spotify.exe' },

  /* ---------------------------------------------------------------- monitor */
  { id: 'Microsoft.Sysinternals.Suite', group: 'monitor', name: 'Sysinternals Suite', nameAr: 'سيس إنترنالز', whatEn: 'Process Explorer, Autoruns and the rest.', whatAr: 'بروسيس إكسبلورر وأدوات النظام.', exe: 'procexp64.exe' },
  { id: 'REALiX.HWiNFO', group: 'monitor', name: 'HWiNFO', nameAr: 'إتش دبليو إنفو', whatEn: 'Sensors and hardware details.', whatAr: 'حساسات وتفاصيل العتاد.', exe: 'HWiNFO64.exe' },
  { id: 'CPUID.HWMonitor', group: 'monitor', name: 'HWMonitor', nameAr: 'إتش دبليو مونيتور', whatEn: 'Temperatures and voltages.', whatAr: 'الحرارة والفولت.', exe: 'HWMonitor.exe' },
  { id: 'TechPowerUp.GPU-Z', group: 'monitor', name: 'GPU-Z', nameAr: 'جي بي يو-زد', whatEn: 'Graphics card details.', whatAr: 'تفاصيل كارت الشاشة.', exe: 'GPU-Z.exe' },
  { id: 'CrystalDewWorld.CrystalDiskInfo', group: 'monitor', name: 'CrystalDiskInfo', nameAr: 'كريستال ديسك إنفو', whatEn: 'Disk health.', whatAr: 'صحة الهارد.', exe: 'DiskInfo64.exe' },
  { id: 'CPUID.CPU-Z', group: 'monitor', name: 'CPU-Z', nameAr: 'سي بي يو-زد', whatEn: 'Processor and memory details.', whatAr: 'تفاصيل المعالج والرام.', exe: 'cpuz.exe' },
  { id: 'Microsoft.Sysinternals.ProcessExplorer', group: 'monitor', name: 'Process Explorer', nameAr: 'بروسيس إكسبلورر', whatEn: 'See every process and its handles.', whatAr: 'كل بروسيس ومقابضه.', exe: 'procexp64.exe' },
  { id: 'Rufus.Rufus', group: 'monitor', name: 'Rufus', nameAr: 'روفوس', whatEn: 'Bootable USB writer.', whatAr: 'عمل فلاشة إقلاع.', exe: 'rufus.exe' },
  { id: 'Ventoy.Ventoy', group: 'monitor', name: 'Ventoy', nameAr: 'فينتوي', whatEn: 'Many ISOs on one USB.', whatAr: 'كذا ISO على فلاشة واحدة.', exe: 'Ventoy2Disk.exe' },
  { id: 'ShareX.ShareX', group: 'monitor', name: 'ShareX', nameAr: 'شير إكس', whatEn: 'Screenshots and screen recording.', whatAr: 'سكرين شوت وتسجيل شاشة.', exe: 'ShareX.exe' },
  { id: 'voidtools.Everything', group: 'monitor', name: 'Everything', nameAr: 'إفري ثينج', whatEn: 'Instant file search.', whatAr: 'بحث فوري في الملفات.', exe: 'Everything.exe' },

  /* ---------------------------------------------------------------- database */
  { id: 'PostgreSQL.PostgreSQL.16', group: 'database', name: 'PostgreSQL 16', nameAr: 'بوستجريس ١٦', whatEn: 'Relational database.', whatAr: 'قاعدة بيانات علائقية.', exe: 'psql.exe' },
  { id: 'MongoDB.Server', group: 'database', name: 'MongoDB Server', nameAr: 'مونجو دي بي', whatEn: 'Document database.', whatAr: 'قاعدة بيانات مستندات.', exe: 'mongod.exe' },
  { id: 'SQLite.SQLite', group: 'database', name: 'SQLite', nameAr: 'إس كيو لايت', whatEn: 'File database and shell.', whatAr: 'قاعدة بيانات ملف واحد.', exe: 'sqlite3.exe' },
  { id: 'DBeaver.DBeaver.Community', group: 'database', name: 'DBeaver', nameAr: 'دي بيفر', whatEn: 'Database client for everything.', whatAr: 'عميل قواعد بيانات شامل.', exe: 'dbeaver.exe' },
  { id: 'HeidiSQL.HeidiSQL', group: 'database', name: 'HeidiSQL', nameAr: 'هايدي إس كيو إل', whatEn: 'MySQL and Postgres client.', whatAr: 'عميل ماي إس كيو إل وبوستجريس.', exe: 'heidisql.exe' },
  { id: 'Oracle.MySQLWorkbench', group: 'database', name: 'MySQL Workbench', nameAr: 'ماي إس كيو إل وركبينش', whatEn: 'MySQL design and admin.', whatAr: 'تصفح وإدارة ماي إس كيو إل.', exe: 'MySQLWorkbench.exe' },

  /* ---------------------------------------------------------------- editor */
  { id: 'Notepad++.Notepad++', group: 'editor', name: 'Notepad++', nameAr: 'نوتباد بلس بلس', whatEn: 'Light text editor.', whatAr: 'محرر نصوص خفيف.', exe: 'notepad++.exe' },
  { id: 'vim.vim', group: 'editor', name: 'Vim', nameAr: 'فيم', whatEn: 'Terminal editor.', whatAr: 'محرر في التيرمنال.', exe: 'vim.exe' },
  { id: 'Neovim.Neovim', group: 'editor', name: 'Neovim', nameAr: 'نيو فيم', whatEn: 'Modern Vim.', whatAr: 'نسخة حديثة من فيم.', exe: 'nvim.exe' },
  { id: 'SublimeHQ.SublimeText.4', group: 'editor', name: 'Sublime Text', nameAr: 'سابلایم تيكست', whatEn: 'Fast text editor.', whatAr: 'محرر سريع.', exe: 'sublime_text.exe' },
  { id: 'Obsidian.Obsidian', group: 'editor', name: 'Obsidian', nameAr: 'أوبسيديان', whatEn: 'Notes from markdown files.', whatAr: 'ملاحظات من ملفات ماركداون.', exe: 'Obsidian.exe' },

  /* ---------------------------------------------------------------- security */
  { id: 'IDRIX.VeraCrypt', group: 'security', name: 'VeraCrypt', nameAr: 'فيرا كريبت', whatEn: 'Encrypted volumes.', whatAr: 'أقراص مشفرة.', exe: 'VeraCrypt.exe' },
  { id: 'x64dbg.x64dbg', group: 'security', name: 'x64dbg', nameAr: 'إكس ٦٤ دي باج', whatEn: 'Debugger for Windows binaries.', whatAr: 'ديباجر لملفات ويندوز.', exe: 'x64dbg.exe' },
];


/**
 * The pentest tools winget does not carry. They live inside Debian, installed as root with apt and
 * the vendors' own repositories, and every one of them is shown with its real size and time first.
 */
const DEBIAN_TOOLS = [
  {
    id: 'debian:sqlmap',
    tool: 'sqlmap',
    check: 'sqlmap',
    name: 'sqlmap',
    nameAr: 'سيكول ماب',
    whatEn: 'SQL injection testing.',
    whatAr: 'اختبار حقن SQL.',
    sizeMb: 6,
    minutes: 1,
    needsX: false,
        wsl1: 'works',
    wsl1Ar: 'شغال على WSL1 وWSL2.',
    wsl1En: 'Works on WSL1 and WSL2.',
steps: [
      'apt-get update -y',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y sqlmap',
    ],
  },
  {
    id: 'debian:john',
    tool: 'john',
    check: 'john',
    name: 'John the Ripper',
    nameAr: 'جون ذا ريبر',
    whatEn: 'Password hash recovery (jumbo build).',
    whatAr: 'استرجاع كلمات السر من الهاش (نسخة jumbo).',
    sizeMb: 12,
    minutes: 1,
    needsX: false,
        wsl1: 'works',
    wsl1Ar: 'شغال على WSL1 وWSL2 - على المعالج بس.',
    wsl1En: 'Works on WSL1 and WSL2 - CPU only.',
steps: [
      'apt-get update -y',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y john',
    ],
  },
  {
    id: 'debian:hashcat',
    tool: 'hashcat',
    check: 'hashcat',
    name: 'hashcat',
    nameAr: 'هاش كات',
    whatEn: 'Hash cracking on the CPU. The GPU is not passed into WSL, so it is slow.',
    whatAr: 'كسر الهاش على المعالج. كارت الشاشة مش متاح جوه WSL، فالسرعة أقل.',
    sizeMb: 15,
    minutes: 1,
    needsX: false,
        wsl1: 'blocked',
    wsl1Ar: 'محتاج WSL2. على WSL1 مفيش OpenCL فمش هيلاقي جهاز يشتغل عليه.',
    wsl1En: 'Needs WSL2. On WSL1 there is no OpenCL, so it finds no device to run on.',
steps: [
      'apt-get update -y',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y hashcat',
    ],
  },
  {
    id: 'debian:metasploit',
    tool: 'msfconsole',
    check: 'msfconsole',
    name: 'Metasploit Framework',
    nameAr: 'ميتاسبلويت',
    whatEn: 'Exploitation framework, from Rapid7 own repository. About 1.5 GB with its Ruby and database.',
    whatAr: 'إطار اختبار الثغرات، من ريبو Rapid7 نفسه. حوالي ١.٥ جيجا مع روبي وقاعدة البيانات.',
    sizeMb: 1500,
    minutes: 20,
    needsX: false,
        wsl1: 'limited',
    wsl1Ar: 'شغال على WSL1 وWSL2، بس أدوات الشبكة اللي محتاجة iptables أو التقاط باكيتات محتاجة WSL2. قاعدة البيانات بتتشغل بإيد التطبيق.',
    wsl1En: 'Works on WSL1 and WSL2, but modules that need iptables or packet capture need WSL2. The app starts the database itself.',
steps: [
      'apt-get update -y',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y curl gnupg',
      'curl -fsSL https://apt.metasploit.com/metasploit-framework.gpg.key | gpg --dearmor -o /usr/share/keyrings/metasploit.gpg',
      "echo 'deb [signed-by=/usr/share/keyrings/metasploit.gpg] https://apt.metasploit.com/ lucid main' > /etc/apt/sources.list.d/metasploit.list",
      'apt-get update -y',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y metasploit-framework',
    ],
  },
  {
    id: 'debian:ghidra',
    tool: 'ghidra',
    check: 'ghidraRun',
    name: 'Ghidra',
    nameAr: 'جيدرا',
    whatEn: 'Reverse engineering suite. Its window needs an X server, and Windows 10 has none built in - headless analysis works without one.',
    whatAr: 'أدوات هندسة عكسية. شاشته محتاجة X server، وويندوز ١٠ مفيهوش واحد جاهز - التحليل من غير واجهة بيشتغل عادي.',
    sizeMb: 1400,
    minutes: 20,
    needsX: true,
        wsl1: 'limited',
    wsl1Ar: 'التحليل من غير واجهة شغال على WSL1 وWSL2. الواجهة محتاجة X server.',
    wsl1En: 'Headless analysis works on WSL1 and WSL2. The window needs an X server.',
steps: [
      'apt-get update -y',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y openjdk-17-jdk-headless unzip curl',
      "curl -sS https://api.github.com/repos/NationalSecurityAgency/ghidra/releases/latest | grep -o 'https://[^\"]*_PUBLIC_[0-9]*\.zip' | head -1 > /tmp/ghidra.url",
      'test -s /tmp/ghidra.url && curl -fL -o /tmp/ghidra.zip "$(cat /tmp/ghidra.url)"',
      'mkdir -p /opt && unzip -q -o /tmp/ghidra.zip -d /opt && rm -f /tmp/ghidra.zip',
      'ln -sf /opt/ghidra_*/ghidraRun /usr/local/bin/ghidraRun',
    ],
  },
];

function debianFind(id) {
  return DEBIAN_TOOLS.find((t) => t.id.toLowerCase() === String(id || '').toLowerCase()) || null;
}

function debianCommand(id) {
  const t = debianFind(id);
  if (!t) return '';
  return t.steps.join(' && ');
}

function byGroup() {
  const out = {};
  for (const entry of CATALOG) {
    (out[entry.group] = out[entry.group] || []).push(entry);
  }
  return out;
}

function find(id) {
  return CATALOG.find((e) => e.id.toLowerCase() === String(id || '').toLowerCase()) || null;
}

module.exports = { CATALOG, GROUPS, DEBIAN_TOOLS, byGroup, find, debianFind, debianCommand };
