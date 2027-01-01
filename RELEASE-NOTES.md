# SoulTerm X for Windows - release notes

## 1.0.9

### بالعربي

**WSL1 بقى معروف ومفهوم.** لو ديبيان شغالة على WSL1، الكارت بيقول كده في سطر، وبعده سطر واحد يعني إيه: مفيش GPU ولا iptables ولا systemd، وأدوات زي هاش كات وأجزاء من ميتاسبلويت محتاجة WSL2.

**طريق بديل جاهز لما الـ virtualization تكون مقفولة.** في الحالة اللي إنت فيها، الكارت بيعرض "سطّب ديبيان على WSL1" مع التكلفة مكتوبة قبل ما تدوس، وسطر بيقول إنك تقدر تحوّل لـ WSL2 بعدين من غير ما تفقد ديبيان ولا أي حاجة مسطبة جواها.

**كل أداة ديبيان بتقول بتشتغل فين.** كل صف فيه شارة بالعربي: سيكول ماب وجون شغالين على WSL1 وWSL2، ميتاسبلويت شغال بس أدوات الشبكة اللي محتاجة iptables أو التقاط باكيتات محتاجة WSL2، جيدرا شغال من غير واجهة، وهاش كات محتاج WSL2 - وعلى WSL1 الصف بيتقفل بسبب مكتوب بدل ما يتسطّب ويطلع "No devices found".

**زرار التحويل لـ WSL2 بيظهر بس لما يكون متاح فعلاً.** التطبيق بيقرأ من ويندوز إن مكوّن Virtual Machine Platform شغال والـ virtualization في المعالج مفعّلة، وبعد كده بس يعرض الزرار.

### English

**WSL1 is recognised and explained.** When Debian runs on WSL1 the card says so on one line, followed by one line on what that costs: no GPU, no iptables, no systemd, and tools like hashcat and parts of Metasploit need WSL2.

**A working way out when virtualization is off.** In his state the card offers "Install Debian on WSL1" with the cost written before he presses, and a line saying he can switch to WSL2 later without losing Debian or anything installed in it.

**Every Debian tool says where it works.** Each row carries an Arabic badge: sqlmap and John work on both, Metasploit works but its network modules that need iptables or packet capture need WSL2, Ghidra works headless, and hashcat needs WSL2 - on WSL1 the row is disabled with the reason instead of installing something that answers "No devices found".

**The WSL2 switch only appears when it can actually work.** The app reads from Windows that the Virtual Machine Platform component is on and the processor's virtualization is enabled, and only then offers the button.

## 1.0.8

### بالعربي

**ديبيان اتسطبت بس مش قادرة تشتغل - والتطبيق بقى يقول السبب.** على جهازك ديبيان بتنزل وتتسجل، وبعدها ويندوز بيرفض يشغّلها لأن مكوّن Virtual Machine Platform مقفول والـ virtualization في البايوس. الكارت بقى بيقول ده بالعربي، والأمر اللي تشغّله في سطر لوحده بزر "انسخ".

**السبب بيتحدد من ويندوز نفسه، مش بالتخمين.** التطبيق بيسأل ويندوز عن مكوّن Virtual Machine Platform وعن الـ virtualization في المعالج، وبيجرّب يشغّل ديبيان فعلاً. لو الاتنين شغالين وديبيان برضه مش بتقوم، بيقول إنه مش عارف السبب بدل ما يخمّن.

**زرار التجهيز مابيعيدش التنزيل.** لو ديبيان متسطبة ومش قادرة تشتغل، الزرار بيقول الخطوة الناقصة على طول.

### English

**Debian installs but cannot start - and the app now says why.** On his machine the distribution downloads and registers, then Windows refuses to boot it because the Virtual Machine Platform component is off and firmware virtualization is off. The card says that in Arabic, with the command to run on its own line and a Copy button.

**The cause comes from Windows, not a guess.** The app reads the Virtual Machine Platform state and the processor's virtualization flag, and it really tries to run Debian. If Windows reports both on and Debian still will not start, it says the cause is unclear instead of picking one.

**The setup button does not re-download.** When Debian is registered but cannot run, the button reports the missing step straight away.

## 1.0.7

### بالعربي

**سطر حالة WSL بقى يقول الحقيقة الصح.** كان بيحكم على WSL من كود خروج الأمر، و`wsl --status` بيرجع كود خطأ حتى وهو شغال عادي لو مفيش توزيعة متسطبة. فالسطر كان بيقول "WSL مش مفعّل" وفي نفس الوقت يقول "إصدار WSL الافتراضي: 2" - تناقض. دلوقتي الحكم من كلام WSL نفسه: لو ردّ بحالة حقيقية يبقى WSL شغال. وفي حالتك بالتحديد السطر بقى بيقول: WSL شغال، بس مفيش أي توزيعة جواه، والخطوة الجاية دوس "جهّز ديبيان".

**"مفيش توزيعات" مش خطأ.** الرد ده بقى حالة عادية، فسطر "السبب" مش بيظهر لما مفيش فشل فعلي.

**التوزيعة الافتراضية كانت بتختفي من القايمة.** علامة النجمة (*) اللي WSL بيحطها جنب التوزيعة الافتراضية كانت بتخلي الاسم يتشال بالكامل، فديبيان كانت هتختفي من السطر بعد ما تتسطّب. اتصلحت.

**كل سطر في مكانه.** حالة WSL بقت سطور منفصلة تحت بعض بدل ما تتلزق في سطر واحد طويل.

**حكم واحد للكارت.** لما WSL شغال ومفيش توزيعة، الكارت بيقولها في جملة واحدة بس - مفيش سطر تاني ممكن يتقري عكسه.

**رسالة التجهيز مابقتش تطلع فوق قايمة البرامج.** نتيجة الضغط على "جهّز ديبيان" بقت تظهر جوه كارت ديبيان نفسه، مش كتنبيه عايم فوق صف برنامج تاني.

### English

**The WSL state line tells the truth now.** It judged WSL from the command's exit code, and `wsl --status` returns an error code even on a healthy install that simply has no distribution yet. So the line said "WSL is not enabled" while the same line said "Default WSL version: 2" - a contradiction. The verdict now comes from what WSL itself answers: a real status block means WSL is on. On his machine the line now reads: WSL is on, nothing is installed inside it, and the next step is to press "Set up Debian".

**"No distributions" is not a failure.** That answer is now an ordinary state, so the reason line only appears when something actually failed.

**The default distribution was dropping out of the list.** The asterisk WSL puts next to the default distribution made the whole name get thrown away, so Debian would have vanished from the line once installed. Fixed.

**Each fact on its own line.** The WSL state is now separate lines instead of one long wrapped paragraph.

**One verdict per card.** When WSL is on with no distribution, one sentence says exactly that - there is no second line that can be read as its opposite.

**The setup result no longer floats over the program list.** Pressing "Set up Debian" answers inside the Debian card itself, not as a toast drawn on top of another program's row.

## 1.0.6

### بالعربي

**سطر حالة WSL بقى كلام نظيف.** كان بيحط نص خطأ ويندوز الخام جوه الجملة، فيطلع كلام مكسّر. دلوقتي السطر جمل عربية بس: إصدار ويندوز، WSL مفعّل ولا لأ، محتاج إعادة تشغيل ولا لأ، التوزيعات، وديبيان جاهزة ولا لأ. والنص التقني اتنقل تحت "التفاصيل" في بلوك منفصل. نفس المعالجة اتطبقت على رسايل تثبيت البرامج وأدوات ديبيان وبدء العقل: جملة عربية واحدة، والتفاصيل لو حبيت تشوفها.

**تجهيز ديبيان بقى بيقول كل خطوة.** لو ويندوز محتاج إعادة تشغيل بعد ما تفعّل WSL، التطبيق بيقول كده بصراحة ويوريك زر إعادة التشغيل، وبعد ما ترجع يقولك دوس زر التجهيز تاني علشان تكمّل تنزيل ديبيان، وبعدها بيوريك ديبيان جاهزة.

### English

**The WSL state line is clean prose now.** It used to drop Windows' raw error text into the sentence, which came out as broken fragments. The line is Arabic sentences only: the Windows build, whether WSL is enabled, whether a restart is pending, the distributions, and whether Debian is ready. The technical text moved into a Details block below it. The same treatment went to the program-install, Debian-tool and mind-start messages: one clean sentence, with the detail behind Details.

**Setting up Debian now says every step.** If Windows needs a restart after enabling WSL, the app says so plainly, shows the restart button, and when he comes back it tells him to press the setup button once more to finish installing Debian - then shows Debian ready.

## 1.0.5

### بالعربي

**صفحة البرامج بقت بتعمل سكرول.** كانت القايمة مش داخلة في قاعدة السكرول اللي بستخدمها تبويب الأدوات والموديلات والسجل، فكانت بتكبر بره الشاشة. اتصلحت، وكل قايمة طويلة اتشيك عليها بنفس الطريقة.

**حالة WSL بقت بتظهر بالكلام.** زرار "شوف الحالة" بيقول: WSL مفعّل ولا لأ، محتاج إعادة تشغيل ولا لأ، إصدار WSL، التوزيعات المتسطبة وإصداراتها، وديبيان موجودة وجاهزة ولا لأ - أو سبب فشل الأمر بالعربي.

**أدوات الاختبار اللي winget مش بيجيبه.** بقت بتتثبت جوه ديبيان من التطبيق: sqlmap، John the Ripper، hashcat، Metasploit Framework، وGhidra. كل واحدة بحجمها ووقتها قبل ما تدوس، وكارت الموافقة بيوريك الأمر بالحرف. التثبيت بيوري كل خطوة، وفيه زر وقّف، ولو وقفت الحالة بتقول بصراحة إن التثبيت مكملش. ملاحظة Ghidra: شاشته محتاجة X server، وويندوز ١٠ مفيهوش واحد جاهز - التحليل من غير واجهة بيشتغل عادي.

### English

**The Programs page scrolls.** Its list was never added to the scrolling rule that Tools, Models and the Action log use, so it grew past the window. Fixed, and every long list was checked the same way.

**The WSL state speaks.** "Check the state" now says whether WSL is enabled, whether a restart is still needed, the WSL version, the installed distributions with their versions, and whether Debian is there and ready - or the reason the command failed, in Arabic.

**The testing tools winget does not carry** now install inside Debian from the app: sqlmap, John the Ripper, hashcat, Metasploit Framework and Ghidra. Each row shows its size and rough time before he taps, the approval card shows the exact command, every step is visible, and a Stop button ends it - after which the state says plainly that the install did not finish. Ghidra note: its window needs an X server and Windows 10 has none built in; headless analysis works without one.

## 1.0.4

### بالعربي

**مكتبة برامج حقيقية.** تبويب البرامج بقى فيه 76 برنامج في مجموعات: الشبكة، أدوات المطورين، الضغط، الوسائط، مراقبة النظام، قواعد البيانات، المحررات، والأمان. كل صف بيقول: متثبت ولا لأ، الحجم، ومحتاج صلاحية مدير ولا لأ. وفيه خانة بحث بالاسم.

**التثبيت من جوه التطبيق.** زرار واحد بيثبّت البرنامج بـwinget، وكارت الموافقة بيوريك الأمر بالحرف قبل ما يشتغل. لو المثبّت محتاج صلاحية مدير، ويندوز هو اللي بيسأل، وانت اللي بترد. لو لغيت، بيقولك بالعربي إن التثبيت مكملش وليه. ولو البرنامج مش موجود في winget، بيقولك كده بصراحة بدل ما يفتح لك موقع.

**ديبيان (WSL) من الإعدادات.** زرار بيجهّز WSL ويسطّب ديبيان، من خلال طلب صلاحية ويندوز نفسه. بعدها ويندوز محتاج إعادة تشغيل، والتطبيق بيقولك كده، وفيه زرار لإعادة التشغيل بتأكيد بيوضح إن كل حاجة مفتوحة هتقفل، و٦٠ ثانية تقدر تلغي فيها. التطبيق نفسه مش بيعيد التشغيل من غير موافقتك.

**التحديثات بقت من جوه التطبيق.** التطبيق بيقرأ التحديث من ريبو عام فيه نسخ البناء بس، من غير ما تحتاج توكن. وبيتحقق من الـsha256 قبل ما يركّب أي حاجة، فلو التنزيل باظ مش هيركّب حاجة غلط.

**إصلاحات صغيرة:** المحادثة الفاضية مابقتش تظهر في اللستة، وقائمة المحادثات والمحرر والصفحات كلها بنفس المقاس المقروء.

### English

**A real program library.** The Programs tab now carries 76 entries in groups: network, developer tools, archivers, media, system monitoring, databases, editors and security. Every row says installed or not, its size, and whether it needs administrator rights. There is a search box by name.

**Installing from inside the app.** One button installs through winget, and the approval card shows the exact command first. If the installer needs administrator rights, Windows asks and he answers there. If he declines, the app says so in Arabic and says why. A program winget does not carry says so plainly instead of opening a browser.

**Debian (WSL) from the app.** A button sets up WSL and installs Debian through Windows' own permission prompt. Windows then needs a restart, the app says so, and there is a restart button with a confirmation that names what will close and gives 60 seconds to cancel. The app never restarts the machine without that confirmation.

**Updates come from inside the app.** The updater reads a public releases-only repository, so it needs no token, and it verifies the sha256 before installing anything.

**Smaller fixes:** an empty conversation is no longer listed, and the conversation list, editor and screens all use the readable sizes.

## Unreleased - for the next version, not in 1.0.3

- An empty conversation is no longer listed beside the chat: nothing is written to disk until the
  first message, and a conversation with no entries never reaches the list. (In 1.0.3 the very
  first run shows one "Untitled conversation" row until he types.)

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
