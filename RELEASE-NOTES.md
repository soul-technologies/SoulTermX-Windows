# SoulTerm X for Windows 1.0.1

Portable build: unzip the folder anywhere and run `SoulTermX.exe`. Nothing is installed and no admin
rights are needed.

New in this version:
- **Programs screen.** One tap opens Wireshark, Burp Suite or Nmap (through Debian), and any other
  program you add by its path. Whatever is not installed on this machine shows as closed with the
  reason and a link to its own download page, instead of a button that fails.
- **A launch tool for the mind.** It can open an installed program or a URL for you, and it stops at
  the approval card like every other action that changes the machine. It never asks for administrator
  rights.

Everything from 1.0.0 stays: the terminal (PowerShell, cmd, Debian), the 22 command and file tools,
the model manager with downloads and checksums, Arabic and English, the action log, and the updater.

- The app ships without a model. Open **Models**, pick a mind, download it once; it then runs offline.
- Your models and settings live in `%APPDATA%\SoulTerm X`, so unzipping a newer build over an older one
  keeps both.
- Windows may say "unknown publisher" the first time. That is because the build is not code-signed:
  choose **More info**, then **Run anyway** once.
- Debian runs through WSL. If WSL or a distribution is missing, the app says so instead of failing.
