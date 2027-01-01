# SoulTerm X for Windows 1.0.2

Portable build: unzip the folder anywhere and run `SoulTermX.exe`. Nothing is installed and no admin
rights are needed.

This build fixes the blocker in 1.0.1, where a model downloaded to 100% and then was never seen as
installed:

- **A model counts as installed when the file is really a model** (its GGUF header), not when it has
  one exact byte length. The old check threw away good downloads over a few bytes.
- **A finished download is never deleted again** for a size mismatch; its real size is recorded.
- **Any complete model already on your disk is adopted at startup**, so a file you already have is not
  downloaded twice.
- **"Use a model file I already have"** on every model card: point the app at a `.gguf` anywhere on the
  machine. Nothing is copied or moved, and deleting the model later forgets the registration without
  touching your file.
- **A failed download now says so in Arabic**, on the screen and not only in a passing toast, with the
  reason. Before, it dropped back to "no model" and looked like nothing happened.
- Every error that can reach you is in Arabic when the interface is Arabic.

Everything from 1.0.1 stays: the terminal (PowerShell, cmd, Debian), the 23 tools including launching a
program, the Programs screen with Wireshark, Burp Suite and Nmap detection, Arabic and English, the
action log, the approval card, and the updater.

- The app ships without a model. Open **Models**, pick a mind, download it once; it then runs offline.
- Your models and settings live in `%APPDATA%\SoulTerm X`, so unzipping a newer build over an older one
  keeps both.
- Windows may say "unknown publisher" the first time. That is because the build is not code-signed:
  choose **More info**, then **Run anyway** once.
- Debian runs through WSL. If WSL or a distribution is missing, the app says so instead of failing.
