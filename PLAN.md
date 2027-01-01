# SoulTerm X for Windows — build plan and state

Owner of the outcome: main (agent-01M7SD9X1A497W21SFQKA53JQT). Build agent: this task agent.
Last updated: 2027-01-01 ~12:30 EET.

## What is being built

One complete, working Windows desktop app for Ahmed: SoulTerm X for Windows.
Reference for behaviour: the Android app in `soul-technologies/SoulTermX` (private; readable through the
connected GitHub account with `tools github get-file-content`). Do not port blindly — the phone-only
surfaces (radio, APK manager, proot Debian) are dropped and replaced by Windows equivalents.

Carried over from the phone app (grounded in its sources):
- The loop: he says something -> the model emits one tool call -> the app runs it -> the result goes back ->
  the model answers. `mind/Mind.kt`, `tools/Tools.kt`.
- One machine-readable tool manifest that generates the prompt, the model-facing catalogue, the control
  screen and the reference page (`tools/ToolManifest.kt`). Keep that single-source idea.
- Constrained output so a call is always well-formed (the phone app uses a GBNF grammar in `Prompt.kt`).
- Ask-before-act card with a verdict on what the command does (`tools/CommandSafety.kt`): read-only /
  changes / sends / unknown. His standing rule: everything the mind picks asks first, his own typing does not.
- Action log of every call, its arguments and result (`ui/LogScreen.kt`).
- Control screen: system prompt, enabled tools, limits, model — all editable and saved.
- Model manager: catalogue with size + sha256, download with resume, verify, delete, switch, and a clear
  "no model yet" state (`mind/Models.kt`). Nothing baked into the installer.
- Optional cloud fallback for heavy tasks (`mind/Escalate.kt`) -> here: his free Groq key, not NVIDIA.

Windows replacements:
- `shell_run` -> PowerShell/cmd (the app's own terminal too).
- `debian_run` -> WSL (`wsl.exe -e bash -lc`), detected at startup, honest when WSL/Debian is absent.
- No radio, no APK manager, no device sensors. Add Windows-native tools: services, event log, disks,
  processes, network adapters, firewall state, scheduled tasks, clipboard, screenshot.

## Decisions already taken

- Electron (verified working in this sandbox under Xvfb, screenshots through `capturePage`).
- Terminal: xterm.js in the renderer, sessions in the main process.
- Model runtime: llama.cpp `llama-server.exe` (win-cpu-x64 build) downloaded on first run together with the
  chosen GGUF. App ships with no weights. OpenAI-compatible API on localhost.
- Model choice: measured, not assumed. Harness in `/workspace/eval` (llama-server + real agent loop, 11 tasks
  in Egyptian Arabic and English, tools really executed, scored on tool name + usable arguments).
  Candidates at Q4_K_M: mradermacher/Huihui-Qwen3.5-4B-abliterated, mradermacher/Qwen3.5-4B-ARA-heresy-v2,
  mradermacher/Qwen3.5-4B-SOMPOA-heresy-v2, mradermacher/DeepSeek-V4-Pro-Qwen3.5-4B-UNCENSORED-heretic,
  InterpreticAI/Qwen3.5-4B-Uncensored-v2, QbitRaw/Qwen3.5-4B-uncensored.
  Escalation if 4B cannot execute: mradermacher/Huihui-Qwen3.5-9B-abliterated Q4_K_M (~5.4 GB).
  hletrd has no 4B model (30B+ only) — that name does not apply.
- Delivery: portable folder + zip (no NSIS: no wine here). Unsigned exe; SmartScreen note in the handover and
  on the app's first-run screen. Main approved.
- Update feed: private repo `soul-technologies/SoulTermX-Windows`, Releases carry builds, app checks them.
  Main approved creating it. **Blocker: no repo-create or push capability in my tool surface** (see below).
- CI/verification: windows-latest runner in that repo — build + smoke test with screenshots (WSL detection,
  portable start, updater against the feed, agent loop running a real Windows command).

## Sandbox facts (this environment)

- Workspace box: Ubuntu 22.04, 1 CPU (AMD EPYC 9755), ~2 GB RAM, fast network, 7z/zip/git/node 22/npm 10.
- Electron 45.8.3 unpacks and runs under `xvfb-run`; `capturePage` screenshots work (see /workspace/feas/shot.png).
- `@electron/packager` 20.3.1 + `resedit` (pure JS) are installed in /workspace/feas — cross-packaging win32
  from Linux needs no wine.
- llama.cpp build b13880 at /workspace/tools-llama/llama-b13880 (ubuntu-x64), win-cpu-x64 zip URL known.
- Model eval is slow here: ~43 s prefill per request on 1 core with a 1.1k-token prompt. Mitigations for the
  next run: compact tool schema (~250 tokens), warm the prefix once, `--parallel 1 --cache-reuse 256`,
  run 3-4 tasks per bash call (120 s cap) with incremental results in `/workspace/eval/results-*.json`.
- Every bash call is capped at 120 s; the whole agent run is capped at 35 min. Work must be resumable.

## Blocker to resolve before the repo/CI step

My GitHub tool surface can read (`get-repo`, `get-file-content`, `search-code`, `list-repos`) and open issues,
but it cannot create a repository or push code. Routes:
1. Parent gives a fine-grained token (repo create + contents write on `soul-technologies`), then `git push`
   from the workspace box works and CI starts.
2. Use the cloud browser on his signed-in GitHub to create the repo and a token (the Dec 20 pattern for
   SoulMind X), then push from here.
3. He creates the empty private repo himself; I still need a push credential.

## Progress log

- 12:20 Read the phone app's sources and docs. Feature map settled.
- 12:22 Electron + packager verified; model candidates located on Hugging Face.
- 12:23 Eval harness written (`/workspace/eval/eval.py`, `tools_spec.py`); first 4B model downloaded.
- 12:27 Reported plan + three decisions to main; main answered (portable, create repo, use windows-latest).
- Next: model verdict with numbers, then the app build, then packaging, then CI smoke test.

## File map (to be built)

```
/workspace/soultermx-win/
  package.json
  src/main/main.js          app bootstrap, window, IPC, single instance
  src/main/store.js         settings JSON in userData
  src/main/i18n.js          ar/en strings (UI)
  src/main/tools.js         tool manifest + executor (Windows)
  src/main/agent.js         the loop: model -> tool -> result -> answer
  src/main/llama.js         llama-server download, verify, start, stop, health
  src/main/models.js        model catalogue, download with resume + sha256
  src/main/terminal.js      shell sessions (PowerShell / cmd / WSL)
  src/main/updater.js       GitHub releases feed check + download
  src/preload.js            contextBridge API
  src/renderer/index.html   tabs: Chat, Terminal, Tools, Models, Settings, Log
  src/renderer/app.js
  src/renderer/i18n.js
  src/renderer/style.css
  build/icon.ico            Soul Technologies mark
  tests/smoke.js            headless run + capturePage screenshots
  .github/workflows/build.yml  windows-latest: build, package, smoke test, release
```

## RESUME HERE (state at end of run 1, 12:31 EET)

Runs are capped at 35 minutes and each bash call at 120 s, so this file is the handover.

### Written and syntax-checked
- `package.json` — Electron 45.8.3, `@xterm/xterm` + `@xterm/addon-fit`, `@electron/packager`, `resedit`.
- `src/main/tools.js` — 22 Windows tools, one manifest: run_command (PowerShell/cmd), wsl_run, sys_info,
  list_processes, list_services, event_log, net_adapters, read_file, write_file, list_dir, find_files,
  search_text, make_dir, delete_path, net_probe (ping/dns/port), http_get, whois_lookup, calc, hash_text,
  clipboard_read, clipboard_write, open_path. Exports `catalogue()` (model-facing lines), `schemas()`
  (OpenAI function schemas), `execute()`, `classify()` (read_only/changes/sends/unknown), `runShell`,
  `runWsl`, `wslAvailable`. Tested on the Linux box: calc/hash/write/read/list/sys_info/run_command all pass.
- `src/main/llama.js` — llama-server runtime: download with resume + progress, unpack via `tar.exe` on
  Windows, start/stop/health, `/v1/chat/completions` with tools, sha256 helper. Release pinned b13880,
  asset `llama-b13880-bin-win-cpu-x64.zip` (27.8 MB).

### Still to write (in this order)
1. `src/main/models.js` — catalogue + download/resume/verify/delete/switch, "no model yet" state.
2. `src/main/agent.js` — the loop (model -> one tool call -> ask gate -> execute -> result -> answer),
   Groq fallback for heavy tasks, history, action log.
3. `src/main/store.js`, `src/main/i18n.js`, `src/main/terminal.js`, `src/main/updater.js`,
   `src/main/main.js`, `src/preload.js`.
4. `src/renderer/*` — tabs Chat / Terminal / Tools / Models / Settings / Log, Arabic + English, RTL,
   AHMED ADEL + Soul Technologies credit, first-run SmartScreen note, no-model state.
5. `tests/smoke.js` — boot under Xvfb, walk every tab, `capturePage` screenshots, run one real tool call.
6. `build/pack-win.js` — @electron/packager win32-x64 + resedit icon/version, then zip.
7. `.github/workflows/build.yml` — windows-latest: install, smoke, package, upload, release.

### Model catalogue facts (verified through the HF API, 2026-01-01)
Q4_K_M sizes: Huihui-Qwen3.5-4B-abliterated 2.71 GB · Qwen3.5-4B-ARA-heresy-v2 2.71 GB ·
Qwen3.5-4B-SOMPOA-heresy-v2 2.71 GB · DeepSeek-V4-Pro-Qwen3.5-4B-UNCENSORED-heretic 2.78 GB ·
InterpreticAI/Qwen3.5-4B-Uncensored-v2 2.78 GB · QbitRaw/Qwen3.5-4B-uncensored 2.74 GB ·
Huihui-Qwen3.5-9B-abliterated 5.63 GB (the escalation).
sha256: the HF API's `lfs.oid` came back empty; take the checksum from the `X-Linked-Etag` header on a HEAD
of the `/resolve/main/<file>` URL (the HEAD loop timed out at 90 s — do one URL per call, 20 s timeout).
llama.cpp runtime URL: https://github.com/ggml-org/llama.cpp/releases/download/b13880/llama-b13880-bin-win-cpu-x64.zip

### Evaluation status
- Harness ready: `/workspace/eval/eval.py` + `tools_spec.py`, 11 tasks (Egyptian Arabic + English), tools
  really executed, results appended to `/workspace/eval/results-<tag>-<mode>.json` so a run can be resumed.
- Blocked by speed, not by design: 1 core + 2 GB RAM gives ~43 s prefill for a 1.1k-token prompt.
  Fix before the next attempt: shorten the tool schema to ~250 tokens, warm the prefix once with the system
  prompt, `--parallel 1 --cache-reuse 256`, run 3-4 tasks per bash call, `python3 -u` and tee to a file
  (a piped `tail` swallows the output when the call is killed).
- Model weights for testing are at `/tmp/models/huihui4b-q2k.gguf` (Q2_K, 1.8 GB) — /workspace is on a
  1 GB budget, keep big files in /tmp.

### Blockers / open decisions
- **Push access.** My GitHub surface can read, open issues and open PRs, but cannot create a repo or push.
  Main approved creating `soul-technologies/SoulTermX-Windows` (private) for the update feed and CI.
  Route: cloud browser on his signed-in GitHub (config-h is signed in) to create the repo, then a
  fine-grained token limited to that repo for `git push`, deleted after the push — the Dec 20 pattern.
  Tell main before creating a credential; do not leave a token behind.
- Code signing: none. Portable build, SmartScreen note in the handover and on the first-run screen.
- Verification limits: everything except WSL detection, the portable start on real Windows and the updater
  against the real feed must be proven on the windows-latest runner; say what is still unproven at handover.

## Run 2 (12:33 EET) — the app boots and runs

Written since the last note: `src/main/models.js` (catalogue of 4 models with real sizes, resume download,
size + sha256 verify, delete, switch, no-model state), `src/main/agent.js` (the loop, ask card, Groq
fallback and escalation), `src/main/store.js`, `src/main/terminal.js` (node-pty ConPTY, pipe fallback),
`src/main/updater.js` (GitHub releases feed, download, folder swap script), `src/main/main.js` (all IPC),
`src/preload.js`, `src/renderer/{index.html,style.css,i18n.js,app.js}` (six tabs, Arabic + English, RTL),
`tests/walkthrough.js`, `build/icon.png`.

Smoke test (Xvfb, real Electron 45.8.3): `SMOKE_OK {"shots":6,"tools":22,"calc":"391"}` — every tab renders,
terminal starts in `pty` mode, and real tool calls return real output. Screenshots in `/workspace/smoke/`
(chat, terminal, tools, models, log, settings, chat-en) plus `report.json`.

To run it again:
```
cd /workspace/soultermx-win && SOUL_SMOKE=1 SOUL_SMOKE_DIR=/workspace/smoke \
  timeout 100 xvfb-run -a ./node_modules/electron/dist/electron --no-sandbox .
```

### Next steps, in order
1. Model eval: finish the comparison and set the default in `models.js` (currently four candidates, none
   marked as the measured winner). Harness notes above.
2. `build/pack-win.js`: @electron/packager win32-x64 + resedit (icon, version info, AHMED ADEL / Soul
   Technologies), copy xterm into `renderer/vendor/`, zip the portable folder.
3. Create `soul-technologies/SoulTermX-Windows` (private) through the cloud browser on his signed-in
   GitHub, mint the one-repo fine-grained token (Contents R/W, 1 day), push, delete the token, confirm.
4. `.github/workflows/build.yml` on windows-latest: npm ci, smoke with screenshots, package, upload the
   zip as a release asset.
5. Fix what the Windows runner finds; repeat until clean; then hand over with the plain statement of what
   was proven on Windows and what still needs his PC.
