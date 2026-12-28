<div align="center">

<img src="./docs/assets/banner.jpg" alt="Buz IDE — سرعة Rust الأصلية. ذكاء اصطناعي محلي أولاً. بلا ثقل Electron." width="100%" />

<br />

[![الإصدار](https://img.shields.io/badge/Version-v0.1.0%20Beta-2563EB?style=flat-square)](https://github.com/omaraldhafeeri/buz-ide/releases)
[![الرخصة: MIT](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)](./LICENSE)
[![البنية](https://img.shields.io/badge/Core-Tauri%20v2%20%2B%20Rust%20%2B%20CodeMirror%206-F59E0B?style=flat-square)](#البنية-والتقنيات)
[![الأنظمة](https://img.shields.io/badge/OS-Windows%20%7C%20Linux%20%7C%20macOS-71717A?style=flat-square)](#الأنظمة-المدعومة)
[![الأمان](https://img.shields.io/badge/Security-Policy-6366F1?style=flat-square)](./SECURITY.md)

**بيئة تطوير سطح مكتب سريعة وخفيفة مدعومة بالذكاء الاصطناعي، مبنية بـ Rust وTauri v2 وCodeMirror 6.**
<br />
صُمّمت للمطورين الذين يريدون أداءً أصلياً، خصوصية الذكاء الاصطناعي المحلي، قياساً دقيقاً للسياق، وأدوات مرنة — بدون استهلاك الذاكرة الضخم في Electron.

[الموقع الرسمي](https://buz.omaraldhafeeri.workers.dev/) · [تنزيل أحدث إصدار](https://github.com/omaraldhafeeri/buz-ide/releases) · [لماذا Buz IDE؟](#لماذا-buz-ide) · [الأنظمة المدعومة](#الأنظمة-المدعومة) · [دليل SmartScreen](#تنبيه-windows-smartscreen) · [حساب X (@justiosa)](https://x.com/justiosa)

**اللغات:** [English](./README.md) · العربية

</div>

<div dir="rtl">

## لماذا Buz IDE؟

معظم محررات الكود الحديثة المدعومة بالذكاء الاصطناعي تعتمد على Electron وChromium، فتستهلك مئات الميجابايت من الذاكرة قبل أن تفتح ملفاً واحداً. **Buz IDE** يسلك طريقاً مختلفاً:

- **سرعة Rust الأصلية بلا ثقل Electron** — مبني بـ **Tauri v2 + Rust** في الخلفية (`104` أوامر IPC أصلية) و**React + CodeMirror 6 + xterm.js** في الواجهة لإقلاع فوري وبصمة ذاكرة خفيفة.
- **ذكاء اصطناعي محلي ومتعدد المزوّدين** — تكامل أصلي مع **Ollama** (مع قراءة فورية لسعة السياق من VRAM عبر `/api/ps` وعدّ دقيق عبر `prompt_eval_count`) إلى جانب **OpenRouter وOpenAI وAnthropic وGemini وGroq وDeepSeek وأي خادم متوافق مع OpenAI**. تُحفظ مفاتيح API داخل **سلسلة مفاتيح النظام (OS Keychain)** فقط.
- **قياس دقيق للسياق وضغط ذكي للجلسة** — عدّاد سياق حي يعرض عدد الرموز الفعلي الراجع من المزوّد (مع تتبّع التخزين المؤقت)، بالإضافة إلى ضغط منظّم للجلسة بضغطة واحدة مع إمكانية إضافة ملاحظة تركيز والتراجع الفوري (Undo).
- **بيئة تطوير متكاملة مدمجة** — ذكاء كود عبر **LSP**، تصحيح عبر **DAP** (بما فيه ربط GDB لـ C/C++)، عميل أدوات **MCP**، محرر مقسّم، طرفية مدمجة، لوحة فروق وتجهيز Git، ومعاينة فورية.
- **إضافات معزولة بنظام Zero-Trust** — ثبّت حزم لغات معزولة (Python، Rust، Go، Java، Node.js، C/C++)، ثيمات، وكلاء AI، وحزم MCP من [`buz-extensions`](https://github.com/omaraldhafeeri/buz-extensions) — كل تنزيل يُفحص ببصمة **SHA-256** بلا أي سكربتات تثبيت.
- **دعم أصيل للعربية والإنجليزية** — لوحات محادثة الذكاء الاصطناعي والمهام وعدّاد السياق ثنائية اللغة مع **طبقة RTL مدمجة للطرفية** تجعل النصوص العربية تظهر بشكل سليم ومتصل.

</div>

<div align="center">
<img src="./docs/assets/buz-ide-preview.png" alt="معاينة مساحة عمل Buz IDE" width="100%" />
</div>

<div dir="rtl">

## الأنظمة المدعومة

نحرص على الشفافية الكاملة بين ما تم اختباره فعلياً على أجهزة حقيقية وما يُبنى تلقائياً عبر CI:

| النظام | المعمارية | صيغ التثبيت | الحالة | ملاحظات |
| --- | --- | --- | --- | --- |
| **Windows 11 / 10** | `x64` | `.exe` (NSIS)، `.msi` | **مختبَر يومياً وموثّق** | بيئة التطوير والاختبار الأساسية (WebView2). |
| **Linux** | `x64` | `.AppImage`، `.deb`، `.rpm` | **مختبَر عبر CI** | مختبَر على Ubuntu (`ubuntu-22.04`) واختبارات E2E. |
| **macOS** | Apple Silicon (`arm64`) وIntel (`x64`) | `.dmg`، `.app` | **مبني عبر CI (نرحب بتجربة المجتمع)** | تُبنى النسخ الأصلية تلقائياً على GitHub Actions (`macos-latest`) ولم تُختبَر بعد على جهاز Mac فعلي. نرحب جداً بملاحظات مستخدمي macOS! |

## التثبيت

### الخيار 1: أمر واحد من الطرفية (الأسرع)

**Windows (PowerShell):**

</div>

```powershell
irm https://raw.githubusercontent.com/omaraldhafeeri/buz-ide/main/install.ps1 | iex
```

<div dir="rtl">

**macOS وLinux (cURL):**

</div>

```bash
curl -fsSL https://raw.githubusercontent.com/omaraldhafeeri/buz-ide/main/install.sh | bash
```

<div dir="rtl">

### الخيار 2: تنزيل المثبّت الجاهز

1. افتح صفحة **[إصدارات GitHub (Releases)](https://github.com/omaraldhafeeri/buz-ide/releases)**.
2. وسّع قسم **Assets** تحت أحدث إصدار ونزّل الملف المناسب لنظامك:
   - **Windows:** ملف `Buz.IDE_0.1.0_x64-setup.exe` (مُوصى به) أو `Buz.IDE_0.1.0_x64_en-US.msi`
   - **macOS:** ملف `Buz.IDE_0.1.0_aarch64.dmg` (Apple Silicon) أو `Buz.IDE_0.1.0_x64.dmg` (Intel)
   - **Linux:** ملف `Buz.IDE_0.1.0_amd64.AppImage` أو `.deb` أو `.rpm`
3. شغّل المثبّت وافتح **Buz IDE**.

### تنبيه Windows SmartScreen

لأن Buz IDE مشروع مفتوح المصدر مستقل في مرحلته التجريبية (`v0.1.0`) ولا يملك شهادة Windows Authenticode EV مدفوعة بعد، سيعرض **Microsoft Defender SmartScreen** نافذة *"Windows protected your PC"* عند تشغيل المثبّت لأول مرة.

#### Windows 11

</div>

| الخطوة 1 — اضغط **`More info`** | الخطوة 2 — اضغط **`Run anyway`** |
| :---: | :---: |
| <img src="./docs/assets/smartscreen-win11-step1.png" alt="Windows 11 SmartScreen الخطوة 1: اضغط More info" width="380" /> | <img src="./docs/assets/smartscreen-win11-step2.png" alt="Windows 11 SmartScreen الخطوة 2: اضغط Run anyway" width="380" /> |

<div dir="rtl">

#### Windows 10

</div>

| الخطوة 1 — اضغط **`More info`** | الخطوة 2 — اضغط **`Run anyway`** |
| :---: | :---: |
| <img src="./docs/assets/smartscreen-win10-step1.png" alt="Windows 10 SmartScreen الخطوة 1: اضغط More info" width="380" /> | <img src="./docs/assets/smartscreen-win10-step2.png" alt="Windows 10 SmartScreen الخطوة 2: اضغط Run anyway" width="380" /> |

<div dir="rtl">

**تحقق قبل التشغيل:** كل مثبّت رسمي يُبنى تلقائياً عبر **GitHub Actions** من هذا المستودع العام مباشرة. يمكنك التحقق من بصمة SHA-256 في PowerShell قبل التشغيل:

</div>

```powershell
Get-FileHash .\Buz.IDE_0.1.0_x64-setup.exe -Algorithm SHA256
```

<div dir="rtl">

ويمكنك أيضاً مراجعة الكود بالكامل أو بناء النسخة محلياً على جهازك خلال دقائق باتباع الخطوات التالية.

## التطوير والبناء من المصدر

### المتطلبات

- **Node.js** إصدار `>= 20` مع `npm`
- **Rust** النسخة المستقرة (`rustup`, `cargo`)
- **متطلبات WebView حسب النظام:**
  - **Windows:** Microsoft Edge WebView2 (مثبّت مسبقاً على Windows 11) + Visual Studio C++ Build Tools
  - **Linux (Ubuntu/Debian):** `sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf`
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)

### 1. استنساخ المستودع وتثبيت الحزم

</div>

```bash
git clone https://github.com/omaraldhafeeri/buz-ide.git
cd buz-ide/development
npm install
```

<div dir="rtl">

### 2. التشغيل في وضع التطوير

</div>

```bash
# تشغيل تطبيق سطح المكتب الأصلي بالكامل (Tauri + Vite HMR)
npm run tauri dev

# أو تشغيل واجهة المستخدم فقط في المتصفح للمعاينة
npm run dev
```

<div dir="rtl">

### 3. تشغيل الاختبارات وفحص الأنواع

</div>

```bash
# فحص أنواع TypeScript
npm run typecheck

# اختبارات الواجهة (Vitest)
npm test

# اختبارات خلفية Rust (بدون تعديل Cargo.lock)
cd src-tauri
cargo test --locked
```

<div dir="rtl">

### 4. بناء مثبّت الإنتاج

</div>

```bash
# من داخل مجلد buz-ide/development:

# مثبّت Windows NSIS (.exe)
npm run tauri build -- --bundles nsis

# الحزم الافتراضية للنظام (Windows .exe/.msi, Linux .AppImage/.deb, macOS .dmg/.app)
npm run tauri build
```

<div dir="rtl">

تُحفظ المثبّتات الناتجة داخل `development/src-tauri/target/release/bundle/`.

## البنية والتقنيات

| الطبقة | التقنية |
| --- | --- |
| **نواة سطح المكتب والخلفية** | Rust · Tauri v2 (`26` وحدة، `104` أوامر IPC) |
| **المحرر والطرفية** | CodeMirror 6 · xterm.js (`portable-pty`) |
| **الواجهة وإدارة الحالة** | React 18 · TypeScript · Tailwind CSS · Radix UI · Zustand |
| **البروتوكولات** | LSP (خادم اللغة) · DAP (مصحّح الأخطاء) · MCP (بروتوكول سياق النماذج) |
| **مزوّدو الذكاء الاصطناعي** | Ollama (محلي) · OpenRouter · OpenAI · Anthropic · Gemini · Groq · DeepSeek · مخصّص |

## منظومة Buz

| المستودع | الدور |
| --- | --- |
| **[`buz-ide`](https://github.com/omaraldhafeeri/buz-ide)** | بيئة التطوير الأساسية وسكربتات التثبيت عبر الطرفية (هذا المستودع) |
| **[`buz-extensions`](https://github.com/omaraldhafeeri/buz-extensions)** | السجل الرسمي للإضافات بنظام Zero-Trust SHA-256 (حزم اللغات، الثيمات، الوكلاء، وأدوات MCP) |
| **[الموقع الرسمي](https://buz.omaraldhafeeri.workers.dev/)** | الموقع الرسمي، التنزيل المباشر من GitHub Releases، معاينة الثيمات، الوثائق، ودليل الإضافات |

## التحديثات والأمان والترخيص

- **التحديثات على X:** تابع [@justiosa](https://x.com/justiosa) لآخر الإصدارات والتحديثات.
- **الأمان:** إذا اكتشفت ثغرة أمنية، يرجى الإبلاغ عنها بشكل خاص عبر [SECURITY.md](./SECURITY.md).
- **الترخيص:** منشور تحت **[رخصة MIT](./LICENSE)**.

## اللغات

- **[English (الإنجليزية)](./README.md)**
- **العربية** (الحالية)

</div>
