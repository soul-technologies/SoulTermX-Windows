# SoulTerm X for Windows - release notes

## 1.0.3 - the four things he sent

### 1. The conversation scrolls
The chat column was a flex child without `min-height: 0`, inside a window that never scrolls
(`body { overflow: hidden }`). So the thread grew past the bottom of the window instead of
scrolling: new lines were drawn off-screen and the box he types in was pushed off too. Now the
thread scrolls, follows the newest line, and stops following while he is reading back up.

### 2. A stall can no longer be silent
Three separate faults could look like a freeze, and all three are fixed:
- nothing was drawn between "thinking" and the answer, and the local request died at 180 s with
  its error line appended off-screen. Every turn now shows a running clock and a **Stop** button;
  Stop drops the request and lets go of the turn.
- the prompt grew with every tool result into a 4096-token context; a couple of steps overflowed
  it and llama-server refused the request. The prompt is now trimmed to a budget: old tool dumps
  shrink first, then the oldest turns go, and his current question always stays.
- the approval card could hold a turn for ten minutes with nothing said. Stop now also answers
  the card with No, and every failure comes back as a line in the conversation.

### 3. The mind's language is its own setting
The prompt was built from the interface language, so the Arabic interface meant an Arabic persona
and Arabic replies even to English. Now: **Settings > لغة رد العقل** with English (default),
العربية, and زي ما كتبت. The interface stays Arabic and is no longer involved.

### 4. A cloud mind, optional
The local model stays the primary and works exactly as before. Settings now offers, next to it:
- **Groq** - free: 10 requests a minute, 100 a day per model, 8K tokens a minute, 200K a day, no
  card, and it does not train on your prompts.
- **Google AI Studio** - free tier without a billing account, but Google uses free-tier content to
  improve its products.
- **OpenRouter** - `:free` models: 20 requests a minute, 50 a day until the account has bought 10
  credits.

Every reply says where it came from (`من Groq` / `من الموديل المحلي`). No cloud model is
uncensored and the screen says so plainly. If a provider refuses on policy, the refusal is shown
as the answer with one tap: **جرّب على الموديل المحلي**, which sends the same request to his own
model. GitHub Models and Hugging Face are not offered: neither has a free tier any more.

Tool calls keep the same approval card on both paths. The card belongs to the tool, not the
model, so a cloud reply can never run something his local model would have had to ask about.

## 1.0.2
- Installing a model is judged by the file's GGUF header, not by a byte count. The 1.0.1 build
  deleted a finished download because the catalogue sizes were rounded.
- A finished download is never deleted; the app records its real size and adopts it.
- `اختار ملف موديل موجود` picks up a GGUF file he already has.
- A failed download shows a clear Arabic line saying it failed and why.

## 1.0.1
- Programs screen and `launch_program`.
- Review fixes across the tools and the window.

## 1.0.0
- First Windows build: terminal (PowerShell, cmd, Debian via WSL), 23 tools, local model on
  demand, Arabic and English, updater, portable zip.
