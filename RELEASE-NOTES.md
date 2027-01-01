# SoulTerm X for Windows

Portable build: unzip the folder anywhere and run `SoulTermX.exe`. Nothing is installed and no admin
rights are needed.

- The app ships without a model. Open **Models**, pick a mind, download it once; it then runs offline.
- Your models and settings live in `%APPDATA%\SoulTerm X`, so unzipping a newer build over an older one
  keeps both.
- Windows may say "unknown publisher" the first time. That is because the build is not code-signed:
  choose **More info**, then **Run anyway** once.
- Debian runs through WSL. If WSL or a distribution is missing, the app says so instead of failing.
