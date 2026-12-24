# Proxima

**One calm chat. Decks, study kits, 3D parts, research, Python, and website rewrites — made real.**

Proxima is a self-hosted productivity engine with two clear modes:

- **Web mode (LAN-hosted PWA)** — a free-tier-first **Playwright browser worker pool**. Web requests try **ChatGPT**, **Microsoft Copilot**, and **Perplexity** as guest workers first, then **Gemini**, **Claude**, and **GitHub Copilot** when a saved browser session exists on the backend. Login walls, CAPTCHAs, and free-tier rate limits fail over to the next worker automatically; **local Ollama** answers as the final fallback. `AGENTS.md`, the matching `.agents/skills/<skill>/SKILL.md` playbook, the MCP server list from `.agents/mcp.json`, and `MEMORY.md` are injected into every prompt.
- **Desktop mode** — **strict category router + local workers + mandatory Ollama QA**. The Tauri v2 app has a 3-step first-launch onboarding wizard, a unified single chat, a native-file **Website rewriter** tab, cloud providers (Gemini, OpenAI / ChatGPT, Claude, Perplexity, Grok, GitHub Copilot) in **Settings → Providers / Setup**, and an editable category routing table in **Settings → Routing**. Each assistant message shows its chosen route as a monospace badge (for example `CODE · COPILOT`, `CAD · OPENSCAD`, `RESEARCH · PERPLEXITY`).

The web app keeps the v1.1 single-chat UI: one thread, one composer, slash commands, background jobs, matte dark/light design tokens, terracotta accent `#D97757`, the Three.js welcome state, and copyable/runnable code blocks. The backend and web app stay at `1.1.0`; the Desktop app is `1.3.0` and adds local zero-install `.stl` and `.pptx` exports, standalone `LOCAL ONLY` polish, and signed in-app updates.

---

## What is new

- **Quick-Launch Floating Input Bar (Desktop)** — a system-wide shortcut opens a tiny frameless, always-on-top translucent input bar centered on the active monitor. The shortcut defaults to **`Alt+Space`** on Windows and Linux, is registered with **`tauri-plugin-global-shortcut`**, and is configurable in **Settings → Desktop → Quick-Launch** with **Save shortcut**, **Reset**, and **Open now**. Registration is duplicate-safe and persists to `<AppData>/proxima/quick-launch.json`. Type a question and press **Enter** to route it to the active model, watch a **live streaming compact answer** fed by the new SSE endpoint (`GET /api/chat/{job_id}/stream`), then press **Tab** (or **Open chat**) to expand the conversation into the main Proxima window. **Esc** or clicking away hides the bar instantly and keeps the draft in `proxima.desktop.quickDraft`; the hidden window keeps its state for the next open. The Quick-Launch window uses the matte `#090b0e` / `#11151b` surfaces and `#ff6a3d` accent, with reduced-motion support, a 16 s stream idle watchdog with polling fallback, and full capability permissions scoped to `main` and `quick-launch` only.
- **Mandatory website creative & motion stack** — every website, landing page, portfolio, web UI, or single-file HTML page Proxima generates automatically uses all five parts with pinned versions and one owner per job: **p5.js 2.4.0** for generative 2D canvas backgrounds and interactive sketches, **Three.js r188+ (`WebGPURenderer` with explicit WebGL 2 fallback)** for the 3D hero or spatial depth layer, **GSAP 3.15.1+ with `ScrollTrigger` and `SplitText`** for scroll-linked choreography and hero timelines, **Magic UI (`magicui.design`) patterns** (real components via the shadcn registry for React/Next.js + Tailwind, lightweight CSS/JS equivalents for single-file HTML), and **Motion v15+** for spring hover/tap states, layout transitions, and mount/unmount animations. The website-generation system prompt in `backend/ai_context.py` / `backend/web_stack.py`, the default **`web-design`** skill, and the built-in **Build Website** prompt template all enforce the stack, `prefers-reduced-motion` guards, `Math.min(window.devicePixelRatio, 2)` caps, `IntersectionObserver` offscreen pausing, GSAP/Motion conflict separation, and verified jsDelivr CDN URLs (`p5@2.4.0`, `three@0.188.0`, `gsap@3.15.1`, `motion@15.0.3`).
- **Rich STEM & Technical Document Renderer (Web)** — web chat replies, research briefs, study summaries, flashcard answers, and artifact Markdown previews render **LaTeX math** with locally bundled **KaTeX 0.19.1** (inline `$...$` and display `$$...$$`), **Mermaid diagrams** with locally bundled **Mermaid 13.0.0** (flowcharts, sequence diagrams, ER diagrams, timelines, and more) inline with a zoom modal plus **Copy SVG** and **Download PNG**, and structured **chart JSON** fences (`chart`, `chartjs`, `chart.js`, or chart-shaped `json`) with locally bundled **Chart.js 4.6.3** as responsive bar, line, area, and pie charts with hover tooltips and **Export CSV**. Invalid TeX, diagram/chart syntax errors, unsupported chart types, or failed library loads fall back to readable raw source. The three libraries load lazily only when a reply needs them and are cached by the service worker for offline use. See [STEM block quick reference](#stem-block-quick-reference-web) for the input formats.
- **Website Builder studio — Template Gallery, Performance & Motion Inspector, and local exports (Web + Desktop)** — the web composer and the desktop chat composer each gain a **Template Gallery** with five starters: **Portfolio**, **SaaS Landing Page**, **Interactive Resume**, **3D Product Showcase**, and **Event Microsite**. Each opens the shared `web/js/site-studio.js` studio on the current machine, with zero backend calls: a sandboxed live preview on the full pinned Proxima stack (p5.js 2.4.0, Three.js r188 WebGPURenderer with WebGL 2 fallback and CSS fallback, GSAP 3.15.1 with ScrollTrigger + SplitText, Magic UI patterns, Motion v15), a preview bar with exact **Mobile 375px**, **Tablet 768px**, and **Desktop 1440px** live breakpoints, and a **Performance & Motion Inspector** toggle that shows active canvas FPS, canvas count, DPR cap, the live preview inner width, and a **Reduced-motion preview** switch that reloads the frame with `prefers-reduced-motion` active. **Export as Single `.html`** saves one self-contained file; **Export as Project `.zip`** splits `index.html`, `styles.css`, `app.js`, and a ready-to-run `README.md` using a dependency-free store-method ZIP writer. The same inspector and both one-click exports are wired into the web HTML artifact workbench, which can also hand the current draft to the full studio. The modules are in the `proxima-v9` service-worker shell and the CI syntax check.
- **100% local `.stl` compilation with OpenSCAD WASM (Desktop v1.3)** — the `/cad` workflow and `.scad` chat cards compile real binary `.stl` files directly inside Proxima with `@loumalouomega/openscad-wasm` (Manifold backend). Every compile runs in a fresh dedicated Web Worker with a 60-second hard timeout, a **Cancel compile** button, and clean worker disposal, so the UI never freezes and `callMain` static state never leaks between renders. The **3D part** tab adds an editable OpenSCAD source editor, **Preview 3D** (Three.js orbit viewer with wireframe and camera reset), and **Compile & Download `.stl`**. Offline prompt mode builds local parametric templates (stand, box, ring, hook) without any backend. The host `/api/model` OpenSCAD route stays available only as an optional fallback when connected to a host with native OpenSCAD installed.
- **Interactive 3D Viewer & 3D Printing Checker (Web + Desktop)** — every compiled binary `.stl` on a local `/cad` card, and every `.stl` artifact opened in the web artifact panel, gets an inline Three.js viewer with orbit, zoom, and pan (right-drag, touch drag, or arrow keys), a wireframe toggle, a grid floor, and a **Material** switcher that cycles Clay, Metal, and Matte lighting presets. A shared pure module, `web/js/stl-inspector.js`, parses binary and ASCII STL files and computes real bounding-box dimensions in **mm**, estimated volume in **cm³**, triangle count, a sampled wall-thickness estimate (shown as **Not estimated** when no opposing wall is hit, so dense meshes never get a false pass), shell count, boundary/non-manifold edges, and printability warnings for **thin walls**, **ungrounded floating parts**, **open or non-manifold meshes**, and parts that do not sit on the build plate. One-click **Export `.stl`** writes a binary STL with the current transform, **Center on Build Plate** moves the model to X/Y zero with its bottom at Z zero, and **Scale Model** accepts a percentage (1–1000%) or a target **mm height** (0.01×–100× the original height; the input limits follow the model's base height). The viewer caps `devicePixelRatio` at 2, pauses its animation loop when the tab is hidden or the viewer is offscreen, and disposes renderer resources when the card or preview closes; the checker still renders stats, scaling, and export controls when WebGL is unavailable on the desktop **3D part** tab, local chat cards, and web cards. The desktop **3D part** tab and local `.scad` and `.stl` chat cards use the same checker and viewer controls with saves to Downloads or the native save dialog.
- **Interactive Slide Preview & Theme Builder with PptxGenJS (Desktop + Web v1.3)** — `web/js/local-pptx.js` (`deckBuilder`) transforms structured slide JSON or Markdown from `/pptx` into standards-compliant 16:9 `.pptx` files with title slides, section headers, bullets, two-column comparisons, tables, timelines, stat slides, summary cards, and speaker notes, with zero Python or LibreOffice dependencies. Before any download, the shared `web/js/pptx-studio.js` studio on the **PowerPoint** tab, local desktop chat cards, and web `/pptx` cards shows a thumbnail strip of every generated slide, a scaled 16:9 live preview, and inline fields for **Title**, **Bullets** (rows, steps, takeaways, or table rows depending on the slide layout), **Speaker notes**, and layout-specific extras such as subtitles, column headers, and stat captions. Drag any thumbnail (or use **Move earlier** / **Move later**, or `Alt+ArrowLeft` / `Alt+ArrowRight`) to reorder slides, add or delete slides, and switch live between six curated visual themes: **Minimal Dark**, **Academic Light**, **Editorial Warm**, **Tech Indigo**, **Forest Clean**, and **High-Contrast Pitch**. Legacy keys (`proxima`, `editorial_light`, `midnight_tech`, `warm_academic`, `minimal_bold`) still resolve for old decks and host outlines. **Export .pptx locally**, **Download .pptx**, **Save to Downloads** (via the narrow Tauri command with the **Saved to Downloads · Open File** toast), and **Save .pptx…** rebuild the exact edited slides, order, speaker notes, and theme through PptxGenJS in memory, with no backend or Python/LibreOffice install needed. Connected hosts can optionally supply a richer outline through `POST /api/pptx/outline`, then the `.pptx` is still rendered and edited locally.
- **System Diagnostics & Health Check (Desktop)** — **Settings → System** shows live indicators for the app version and update check, local `AppData` disk usage (total plus cache, sessions, and skills), OpenSCAD WASM engine readiness, `PptxGenJS` readiness, the active backend connection (`HOME LAN` / `TAILSCALE` / `LOCAL ONLY` / `OFFLINE`) with latency in ms, and local AI session status per provider. The panel refreshes every 5 seconds while open and has a manual **Refresh** button. One-click maintenance actions: **Clear Cache** (cached chat, session data, site caches, and the `AppData/proxima/cache` folder only — keys, provider sessions, private skills, onboarding, and backend URLs stay), **Reset Failed Connection** (clears failed route state and re-probes primary then fallback), **Open AppData Folder** (native file manager via `explorer` / `open` / `xdg-open`), and **Copy Redacted Debug Report** (strips keys, tokens, cookies, URLs, IP addresses, email addresses, and personal paths before copying; the button shows **Copied!**). Rust commands `desktop_appdata_usage`, `desktop_open_appdata_folder`, and `desktop_clear_cache` back the panel; `desktop/src/diagnostics.js` holds the pure redaction and report builder.
- **Standalone `LOCAL ONLY` UX (Desktop v1.3)** — a fresh install with no backend configured settles into a calm monospace `LOCAL ONLY` header badge after the localhost probe fails: no red error banners, no repeated network prompts. Local AI account sign-ins (Tauri v2 child webviews stored under `AppData/proxima`), private Skills and MCP plugins in `AppData`, local `.stl`/`.pptx` tools, and Desktop's cached chat thread all work offline; the web PWA keeps multi-chat history, pinning, and instant search in `localStorage` for offline use. **Host Library (Optional)** stays read-only and explains that it needs a host; unreachable saved LAN/Tailscale URLs keep the existing calm `OFFLINE`/`HOME LAN`/`TAILSCALE` failover flow.
- **Tray mode, native notifications, clipboard quick-ask, and LAN/Tailscale failover (v1.2)** — the Desktop app gains a system tray (**Open Proxima**, **New Chat**, live **Connection: Connected / Offline** status, **Quit Proxima**), **Settings → Desktop → Minimize to tray on close** (on by default), and native OS notifications when `/pptx`, `/study`, `/cad`, or `/research` finishes while the window is hidden or unfocused (clicking the notification brings Proxima forward). The composer gets a **Paste Clipboard** button, `Ctrl+Shift+V`, and a paste listener that turns screenshots into removable thumbnail chips and drops long text or tracebacks into the prompt with clear permission-denied messaging. **Settings → Backend URL** now takes a **Primary URL (Home LAN)** and a **Fallback URL (Away / Tailscale)**: startup and reconnect try the Primary with a 2.5 s timeout, then fall back to Tailscale and show a monospace **HOME LAN** / **TAILSCALE** / **OFFLINE** badge. When both hosts are unreachable, a calm **Offline · Host unreachable** banner offers **Retry** and **Work Locally**, keeping cached chats, local templates, and desktop local skills usable. Configure the same Primary/Fallback pair in the web app under **Settings → General → Backend URL**.

- **Signed in-app updates (Desktop v1.2)** — the Tauri v2 desktop app uses `tauri-plugin-updater` and `tauri-plugin-process` against the GitHub Releases `latest.json` feed. On startup it checks for an update without blocking or showing errors when offline or rate-limited. When a newer release exists, a matte `#161616` toast with a hairline border and `#D97757` accent shows the current version → new version, release notes, **Update & Restart** (with download progress, install, and app relaunch), and **Later**. **Settings → System** shows the current version and a **Check for Updates** button. Updates are signed; the app refuses unsigned or mismatched artifacts.
- **Cross-device history sync, pinning & instant search** — chat history stays instant in browser `localStorage`, then syncs in the background (400 ms debounce, silent retry, persistent outbox) to a local SQLite database at `backend/proxima_history.db` (git-ignored). First launch migrates existing local chats through `POST /api/conversations/sync`, pulls newer conversations from other LAN devices, and the sidebar gains a debounced search above **History**, `PINNED` / `RECENT` date groups, a `···` row menu (Pin/Unpin, Rename, Add Tag, inline Delete confirm), a monospace `SYNCED` / `LOCAL ONLY` footer indicator, and pinned-first Command Palette results.
- **LAN hosting by default (no Tailscale assumption)** — the backend binds `0.0.0.0:8000` and the web app works at `http://<LAN-IP>:8000` from any phone, tablet, or laptop on the same Wi-Fi. Status badges and Settings show `LAN`, and every frontend API call is relative, so it follows whatever host opened the page.
- **Free-tier Playwright worker pool** — `backend/playwright_pool.py` asks browser chat UIs in this order:
  1. **Guest workers:** `chatgpt`, `ms_copilot` (Microsoft Copilot), `perplexity`.
  2. **Saved-session workers:** `gemini`, `claude`, `github_copilot` (skipped until a localhost sign-in on the host saves a browser profile).
  3. **Final fallback:** local Ollama.
  Each worker detects login walls, CAPTCHAs, rate limits, and page outages (`detect_blocker`), then fails over without crashing the request. `GET /api/workers` shows the order, saved-session flags, and fallback.
- **Automatic context injection** — `ai_context.py` builds the system prompt from core `AGENTS.md` rules (without the long skills index), the best matching skill playbook, enabled MCP servers, and `backend/MEMORY.md`. Disabled skills and disabled MCP plugins stay out of prompts.
- **Local-only AI account logins (desktop)** — **Sign In on This Device** opens a dedicated local Tauri child webview window per provider (Gemini, Claude, ChatGPT, GitHub Copilot, Perplexity, Grok) on the user's own computer. Each provider gets its own webview data directory under `<AppData>/proxima/sessions/<provider>/webview`, and status markers live in `<AppData>/proxima/sessions/<provider>/session.json` without cookie values. Remote LAN clients never open a browser on the host: `POST /api/providers/{provider}/login` (and the legacy worker login route) returns `403` unless the caller is localhost. Badges show `Not connected`, `Signing in locally…`, `Connected`, and `Session expired`; **Done**, **Close**, **Test**, and **Sign Out** act only on that local session. API keys are tucked inside a collapsed **Advanced: Use API Key instead** accordion.
- **Hybrid private Skills & MCP (desktop)** — **My Skills** and **My MCP** live only on the user's device at `<AppData>/proxima/skills/<name>/SKILL.md` and `<AppData>/proxima/mcp.json`, with on/off toggles, edit, and remove. Enabled local skills ride along with each `/api/chat` request as `local_skills` context, so they work offline and never change the host. **Host Library (Optional)** is a read-only shelf from `GET /api/skills/library` and `GET /api/mcp/library` (secret env vars, headers, URL credentials, and key-like args redacted); **Import** copies one item into local AppData. Remote LAN clients cannot write or delete host `.agents/` files.
- **Add Skill and Add MCP Plugin modals** — Add Skill accepts a direct HTTPS `SKILL.md` link or a GitHub blob/repo link converted safely to raw.githubusercontent.com (HTTPS only, 512 KB cap, sanitized names, strict path-traversal checks), plus **Upload `SKILL.md`** and **Paste Markdown** tabs. Add MCP Plugin accepts a remote MCP server URL or a GitHub/npm package link, an optional name, custom headers/args, an enabled toggle, and **Test Connection**.
- **Inline backend URL fix** — when the backend is unreachable, Step 3 of the wizard and Settings show an inline **Backend URL** field with **Save & Retry**, so a client on `http://localhost:8000` can switch to `http://<LAN-IP>:8000` without leaving setup. My Skills and My MCP keep working offline while Host Library needs the backend.
- **Desktop first-launch onboarding wizard** — a Claude-style 3-step modal appears once and can be reopened from **Settings → Setup wizard**. Answers save in app local storage (the host profile endpoint is localhost-only), so each LAN user keeps a private profile:
  1. **Personalize** — "What can I call you?", name, optional tone and role. Greets you by name in the empty chat state.
  2. **Connect your AI accounts** — cards for Gemini, Claude, ChatGPT, GitHub Copilot, Perplexity, and Grok with **Sign In on This Device**, local status badges, **Done** / **Close**, **Test**, **Sign Out**, and the collapsed **Advanced: Use API Key instead** accordion; **Skip for now** moves on.
  3. **Skills & MCP plugins** — **My Skills**, **My MCP**, and **Host Library (Optional)** tabs, Add Skill / Add MCP Plugin modals, and the inline backend URL banner; **Finish Setup** opens the single chat.
- **Desktop Providers / Setup tab** — the same local on-device sign-in controls, status badges, and Advanced API key accordion per provider, plus enable toggle, model field, local CLI mode for Copilot, and backend **Test connection**.
- **Strict desktop category routing + editable table** — slash commands and keyword rules classify first; ambiguous prompts ask the lightweight local Ollama classifier, then fall back to `general` if Ollama is unavailable. Categories dispatch directly to a worker:
  - **`cad`** (3D models, OpenSCAD, STL, printable parts) → local OpenSCAD worker using `.agents/skills/openscad-cad/SKILL.md`, then local Ollama. Never Gemini or another cloud provider.
  - **`code`** (coding, debugging, scripts, refactoring, terminal errors) → GitHub Copilot, fallback Claude → Ollama.
  - **`research`** (web lookup, comparisons, fact-checking, latest news) → Perplexity, fallback ChatGPT → Gemini → Ollama.
  - **`study`** (study guides, flashcards, quizzes, exam prep) → local `/api/study` builder using `.agents/skills/school-study-prep/SKILL.md` and local Ollama.
  - **`pptx`** (slides, presentations, PowerPoint decks) → local `/api/pptx` builder using `.agents/skills/powerpoint-designer/SKILL.md` and local Ollama. The deck engine selects one of four art-directed themes (`editorial_light`, `midnight_tech`, `warm_academic`, `minimal_bold`) from the topic or an explicit `theme` parameter, varies layouts (`hero_title`, `stat`, `split`, `timeline`, `comparison`, `summary`) with no repeated back-to-back layout, adds generated charts/process diagrams/vector graphics in aspect-locked frames, injects native `fade`/`push` slide transitions, and fills speaker notes on every slide.
  - **`general`** (writing, brainstorming, everyday chat) → balanced across enabled Claude / Gemini / ChatGPT (least used first), then Ollama.
  Cloud drafts still get the mandatory local Ollama QA pass. The routing table is exposed in **Settings → Routing** (`GET /api/routing`, `PUT /api/routing/{category}`, `PUT /api/routing`, `POST /api/routing/reset`) and saved in `~/.proxima/settings.json`; swap the primary worker or fallback chain for any category at any time. CAD/study/PPTX accept only local targets and reject cloud providers with `422`.
- **Route badges on assistant messages** — Desktop chat shows a clean monospace route badge such as `CODE · COPILOT`, `CAD · OPENSCAD`, `RESEARCH · PERPLEXITY`, `STUDY · LOCAL`, `PPTX · LOCAL`, `GENERAL · CLAUDE`, `GENERAL · GEMINI`, or `GENERAL · CHATGPT`. Fallbacks update the badge to the worker that answered (for example `CODE · CLAUDE`, `CODE · OLLAMA`, `RESEARCH · GEMINI`). API payloads include `category`, `target`, and `route_badge`; `badge` keeps the provider + Ollama QA summary for backwards compatibility.
- **Safe local storage** — desktop provider sessions stay in `<AppData>/proxima/sessions/<provider>/` (webview data plus a marker with no cookie values); private desktop skills and MCP config stay in `<AppData>/proxima/skills/` and `<AppData>/proxima/mcp.json`. On the backend host, provider keys stay in `~/.proxima/providers.json` (`0600`, never returned to the app), onboarding answers, routing table, and host skill toggles in `~/.proxima/settings.json` (`0600`), browser sessions in `browser_profile/<worker>/` (git-ignored), and host MCP plugins in `.agents/mcp.json` (`0600`). Setup and routing endpoints require desktop mode; remote LAN clients cannot write host skills, MCP config, or onboarding.
- **Website rewriter (desktop)** — pick a local file or the top-level website files in a folder (up to 30 supported files) with the native dialogs, edit the source and instructions, and preview the rewritten code before any write. **Rewrite with Proxima** calls `POST /api/rewrite`, which requires desktop mode and runs the strict `code` route (GitHub Copilot → Claude → local Ollama, with the mandatory Ollama QA pass on cloud drafts). Files are capped at 60,000 characters and instructions at 2,000 characters (the desktop app checks the same code limit before sending), extra request fields are rejected, and responses strip one outer Markdown code fence. Only **Save rewritten…** and **Back up original…** write files through native save dialogs: save over the source path to overwrite it, or choose another path to keep the original. The backend returns a sanitized basename in its response.
- **Security hardening** — all mutating `/api/` endpoints are covered by per-IP sliding-window rate limits (`429` plus `Retry-After` and `X-RateLimit-*` headers), JSON request bodies are capped at 1 MiB, and attachment uploads are capped at 15 MiB (both declared `Content-Length` and streamed chunked bodies return `413`). Static files and vendor scripts are resolved under the web root with containment checks, artifact and attachment downloads use sanitized basenames in `Content-Disposition`, and attachment/request fields have explicit length caps. A production-source scan test fails on hardcoded secrets or unapproved hostnames.
- **Keyboard, focus, and responsive polish** — visible `:focus-visible` rings on inputs, menus, chat-menu items, mode options, flashcards, cards, and desktop fields; `Escape` closes menus, dialogs, the mobile sidebar, and the desktop wizard/settings panel with focus restored; `Enter` sends and `Shift+Enter` adds a newline; zero duplicate DOM IDs, zero console errors, and zero horizontal overflow at `320px`, `375px`, `768px`, `1280px`, and `1440px`. Desktop panels also support `Escape` to close.
- **Global command palette** — press `Ctrl+K` (Windows/Linux) or `Cmd+K` (macOS), or click the search trigger in the sidebar header, to search actions (new chat, theme toggle, Settings, Memory, System Telemetry, Markdown/HTML export, auto-title & tag, new folder), slash commands/routes, and Knowledge Base chats. Chat search uses SQLite **FTS5** with highlighted title, tag, message, and artifact-name snippets (and a local client fallback when the server is unavailable), with a visible field label such as `MATCH` or `FILE`; `ArrowUp`/`ArrowDown` wrap, `Enter` runs the active row, typing stays inside the composer or fields without shortcut conflicts, focus is trapped inside the dialog and restored on close, and `prefers-reduced-motion` removes the transform/opacity transition.
- **Knowledge Base history (Web)** — sidebar history becomes a folder-based Knowledge Base with default workspaces **School**, **Coding**, **3D Printing**, and **Personal** plus **Unfiled**. Create, rename, recolor (swatches or custom hex), and re-icon folders from the folder dialog; drag chats onto a folder or right-click a chat for **MOVE TO FOLDER**, **Auto-title & tag**, **Pin / Unpin**, **Rename**, **Add Tag**, and **Delete**. Folder sections collapse, show chat counts, and persist locally (`proxima-folders-v1`, `proxima-folder-collapsed-v1`) with dirty/delete outbox sync to parameterized `GET/POST /api/folders` and `PUT/PATCH/DELETE /api/folders/{folder_id}`. Sidebar search queries `GET /api/conversations?q=...` (SQLite FTS5, `unicode61 remove_diacritics 2`) and shows highlighted snippets across titles, tags, messages, assistant tool outputs (study kits, Python output, decks, models, and artifacts), and artifact names with an `FTS5` / `LOCAL FALLBACK` status line; deleting a folder moves its chats to **Unfiled**.
- **Auto-title, auto-tag, and clean HTML export (Web)** — one click on the topbar sparkle button, a chat’s context menu, or the command palette derives a concise title from the first user message and adds up to five tags from route and keyword rules (`coding`, `3d-printing`, `website`, `slides`, `study`, `school`, `research`, `personal`, or `general`), saves locally, and persists through `POST /api/conversations/{conversation_id}/auto-organize`. The chat export menu downloads Markdown, opens **Print / Save PDF**, copies the share link and transcript, or downloads a standalone **clean HTML** file with inline print-friendly CSS, escaped content, and no scripts.
- **Test suite** — 472 `pytest` + FastAPI `TestClient` tests (2 skipped by default: matplotlib-dependent plot test and opt-in live CDN check with `PROXIMA_TEST_LIVE_CDN=1`; expanded from the original 249), covering local-only AI logins, remote host-library read-only redaction, link validation and download caps, LAN CORS and relative routing, Playwright failover on login walls / CAPTCHAs / rate limits, Ollama final fallback, onboarding persistence, Skills/MCP add and toggle validation, provider config validation and secret redaction, strict category rules, local Ollama classifier, routing table persistence, local CAD/study/PPTX workers, themed PPTX themes/layouts/visuals/transitions/notes, chat file attachment parsing and prompt injection, voice dictation and read-aloud UI wiring, system metrics and job cleanup, interactive study decks and saved per-topic progress, interactive 3D CAD viewports and bundled viewer assets, chat export menu (Markdown, print view, share transcript clipboard fallback), provider fallback chains, the Ollama QA pass, rate limiting on every POST route, JSON/upload body caps, input field caps, path-traversal containment, download filename sanitization, the `/api/rewrite` desktop endpoint, the hardcoded-secret/host scan, service-worker cache invalidation, visible focus-ring CSS, static DOM ID uniqueness, the Ctrl+K command palette contract, desktop keyboard/rewrite guards, the desktop System Diagnostics redaction/report module, controls, styles, and Rust maintenance commands, the **CI Quality Gate** workflow, Tauri config guard, and committed-artifact scan, and the **Website Builder studio** (five-template composer Gallery, exact 375/768/1440 breakpoints, Performance & Motion Inspector, reduced-motion preview, single `.html` + project `.zip` exports, artifact workbench wiring, and Node-backed ZIP/split smoke tests), the **STEM & Technical Document Renderer** (local KaTeX 0.19.1 math, Mermaid 13.0.0 diagrams with zoom/copy/PNG, Chart.js 4.6.3 charts with tooltips/CSV, raw-source fallbacks, vendor routes, and Node-backed chart/CSV helpers), and the **Prompt Library & Slash Command Manager** (shared core helpers, `/web` routing with web-design skill forwarding, local browser and Desktop AppData storage, slash popup, variable modal, and Import/Export JSON UI contracts), and the **Knowledge Base** (folder/workspace CRUD and rate-limit guard templates, FTS5 search (including assistant tool-output search text) with highlighted snippets and LIKE fallback, one-click auto-title/auto-tag heuristics, legacy database migration, and web UI contracts for drag/drop, context menus, clean HTML export, and command palette search).

### STEM block quick reference (Web)

- **Math:** `$E = mc^2$` inline; `$$...$$` or `\[...\]` on its own block for display math.
- **Mermaid:** a fenced `mermaid` block with any supported diagram type, for example `flowchart LR`, `sequenceDiagram`, `erDiagram`, or `timeline`. Inline cards offer **Zoom**, **Copy SVG**, **Download PNG**, and **Workbench**.
- **Charts:** a fenced `chart`, `chartjs`, or `chart.js` block, or a chart-shaped `json` fence. Chart types: `bar`, `line`, `area`, `pie`.

```json
{"type": "bar", "title": "Downloads", "labels": ["Mon", "Tue", "Wed"], "values": [12, 18, 9]}
```

Multi-series charts can use `series` or `datasets` (or Chart.js `data: {labels, datasets}`):

```json
{"type": "line", "labels": ["Q1", "Q2", "Q3"], "series": [{"label": "2025", "values": [4, 7, 9]}, {"label": "2026", "values": [6, 8, 12]}]}
```

Optional keys: `title`, `xLabel`, `yLabel`, `unit`, `stacked`, `colors`, `beginAtZero`. Invalid JSON, unsupported chart types, and broken diagrams stay visible as raw source with a short error note.

---

## Features

- **Unified chat interface:** welcome state, starter pills, markdown renderer with KaTeX math, Mermaid diagrams, interactive charts, and copyable code blocks, artifact download cards, study kit view, and Python output panels.
- **Artifacts Split-Pane Live Workbench:** every chat keeps tabbed artifacts (HTML, SVG, Mermaid, Markdown, OpenSCAD, Python, STL, PowerPoint) with **Live Preview** (sandboxed iframe with Desktop / Tablet / Mobile viewports), **Code Editor** (syntax-highlighted, line-numbered, auto-saving with instant live re-preview), and **Console / Errors** (captured sandbox logs, warnings, and errors). One-click actions: **Copy Code**, **Download File** (`.html`, `.scad`, `.stl`, `.pptx`, `.py`, `.md`), **Pop Out to New Window**, and **Fix with AI** (sends console errors and source to chat; the fenced reply lands as a new `ai-patch` version). Versions persist on the chat record (`artifactVersions`) with `v1`, `v2`, `v3` chips, a scrubber, and line diffs against the previous version; linked `.md`, `.scad`, `.py`, `.stl`, and `.pptx` artifacts open from chat result cards with **Open Workbench** buttons.
- **Conversation export menu:** the chat header menu exports the current chat as clean Markdown (fenced code blocks and route badges preserved), opens a white-paper print / Save PDF view without sidebar or composer (study flashcard answers and quiz answers included), and copies this page link plus the full transcript with an HTTP-safe clipboard fallback.
- **Zero API keys in web mode:** free browser workers first, local Ollama last. Default Ollama model `llama3.2:3b`, changeable in **Settings → Local AI**.
- **Website rewriter (desktop):** native **Pick file(s)…**, **Pick folder…**, and save dialogs with a file list of up to 30 supported local files, source editor, instruction field, rewritten-code preview, **Rewrite with Proxima**, **Back up original…**, and **Save rewritten…** actions. The backend `POST /api/rewrite` endpoint requires `{filename, code, instructions}`, routes through the strict `code` category, and never writes files itself.
- **PowerPoint decks (local-first):** Desktop v1.3 builds decks locally with `PptxGenJS` from structured JSON/Markdown in `/pptx` artifacts and the **PowerPoint** tab, with slide count and theme pickers, speaker notes, and a **Save to Downloads** toast. When a host is connected, the backend can also build art-directed 16:9 `.pptx` files in memory with `python-pptx`. Four themes (`editorial_light`, `midnight_tech`, `warm_academic`, `minimal_bold`) selected by topic or `theme`; six custom layouts (`hero_title`, `stat`, `split`, `timeline`, `comparison`, `summary`) with no back-to-back repeats; theme-matched matplotlib charts with a Pillow fallback, process diagrams, and geometric hero graphics in aspect-locked frames; optional Wikimedia Commons / Unsplash images via `UNSPLASH_ACCESS_KEY` (or `PROXIMA_PPTX_UNSPLASH_KEY`) and `PROXIMA_PPTX_REMOTE_IMAGES=1` with graceful fallback; native `fade`/`push` transitions on every slide and speaker notes on every slide.
- **Chat file attachments:** drag-and-drop or pick `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, `.py`, and image files in the unified composer. Removable chips sit above the input, extracted text is injected into the prompt, and metadata-only attachment records persist in browser chat history. Files are limited to 10 MB each and 8 per message. PDF parsing uses optional `pypdf` or `PyMuPDF` with a clear error when neither is installed; DOCX uses built-in ZIP/XML parsing.
- **Voice dictation and read aloud:** optional microphone dictation uses the Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) with a pulsing listening indicator, a Stop toggle, and a clear fallback message when the browser has no speech recognition (for example Firefox). Each finished assistant message has a matte **Read aloud** button that uses `speechSynthesis` and becomes **Stop** while speaking. Both controls use theme tokens and ARIA labels.
- **System tab:** **Settings → System** shows live CPU, RAM, disk, active Ollama models, running job count, and server uptime in monospace rows. It refreshes every 5 seconds, has a **Refresh** button, and can **Clear finished jobs** without touching running work.
- **Study kits:** summaries, key points, and an interactive study app in the chat. Flip flashcards with Space, move with ← / →, and mark each card **Got it** or **Review again**. Quiz mode grades each answer right away, ends with a score summary, and offers **Retry missed questions**. Flashcard marks, quiz progress, and scores stay in `localStorage` per topic, so a refresh keeps your place. Kits still download as Markdown, and print view includes every flashcard plus quiz answers.
- **Parametric 3D CAD (local-first):** Desktop v1.3 compiles OpenSCAD `.scad` to binary `.stl` inside a fresh dedicated Web Worker with OpenSCAD WASM (Manifold), a 60-second hard timeout, and a **Cancel compile** button. The `.scad` chat cards offer **Preview 3D** and **Compile & Download `.stl`** on the user's machine, and the **3D part** tab adds an editable source editor plus the same preview and download controls. The chat card also opens an interactive, rotatable Three.js viewport with `OrbitControls` and `STLLoader`. It uses clean directional lights, a soft shadow and subtle grid floor, a wireframe toggle, a Reset camera button, and separate Download `.stl` / Download `.scad` buttons. The card can be collapsed (the viewer disposes its geometries, materials, controls, and renderer) and the scene also disposes when the card is removed or the chat changes. `prefers-reduced-motion` turns off damping, smooth camera motion, and the loading spinner animation.
- **Research briefs:** structured Markdown briefs with a downloadable `.md` copy.
- **Local Python:** run snippets inline; timed-out scripts return cleanly with `timed_out: true`.
- **Persistent memory:** `GET/PUT /api/memory` backed by `backend/MEMORY.md`, injected into every AI prompt.
- **Prompt Library & Slash Command Manager (Web + Desktop)** — create, edit, categorize, pin, duplicate, and delete reusable prompts with `{{variable}}` placeholders. Six built-in templates ship with the library (including **Build Website** for the full five-part creative stack); type `/` in either composer for a keyboard-navigable popup with built-in commands (`/pptx`, `/cad`, `/study`, `/web`, plus `/research`, `/python`, `/chat`) and your custom prompts, then fill variables in a clean modal before inserting. Web stores the library in `localStorage` (`proxima-prompt-library.v1`, with legacy `proxima-templates` migration); Desktop stores it in `<AppData>/proxima/prompt-library.json` and works offline. **Import JSON** / **Export JSON** share prompt packs; `/web` routes to the website creative stack in web and desktop modes. The legacy `/api/templates` endpoints stay for API clients; the UI no longer writes to them.
- **Two clients, one backend:** any browser at `http://<LAN-IP>:8000`, or the Tauri v2 desktop app for native file read/write (including the Website rewriter), onboarding, and provider setup.

### Routes

| Route | Trigger examples | Slash override | Result |
| --- | --- | --- | --- |
| `pptx` | "slide deck on the water cycle", "make a presentation" | `/pptx` | `.pptx` artifact + summary |
| `study` | "study kit for photosynthesis", "quiz me on cells" | `/study` | Study view + `.md` artifact |
| `model` | "3D printable wall hook", "OpenSCAD part" | `/cad` | `.stl` + `.scad` artifacts |
| `research` | "compare LFP vs sodium-ion batteries" | `/research` | Brief + `.md` artifact |
| `python` | "run Python", or the tool pill set to Python | `/python` | stdout/stderr, exit code, PNG plots |
| `chat` | general questions, coding, math, brainstorming | `/chat` | Direct Markdown reply |

### Badges

Web mode shows the answering worker badge: `CHATGPT`, `COPILOT`, `PERPLEXITY`, `GEMINI`, `CLAUDE`, `GITHUB COPILOT`, or `OLLAMA` when the local fallback answered.

Desktop assistant messages show the chosen strict route as a monospace badge (`message.route_badge`):

| Route badge | Meaning |
| --- | --- |
| `CAD · OPENSCAD` | Local OpenSCAD worker + `openscad-cad` skill + local Ollama. No cloud provider is called. |
| `CODE · COPILOT` (or `CODE · CLAUDE`, `CODE · OLLAMA`) | GitHub Copilot with Claude/Ollama fallback; cloud drafts get Ollama QA. |
| `RESEARCH · PERPLEXITY` (or `RESEARCH · CHATGPT`, `RESEARCH · GEMINI`) | Perplexity with ChatGPT → Gemini → Ollama fallback; cloud drafts get Ollama QA. |
| `STUDY · LOCAL` / `PPTX · LOCAL` | Local `/api/study` or `/api/pptx` builder with the matching skill and local Ollama. |
| `GENERAL · CLAUDE` / `GENERAL · GEMINI` / `GENERAL · CHATGPT` | Balanced across enabled Claude, Gemini, and ChatGPT providers, then Ollama QA. |
| `PYTHON · SANDBOX` | Local Python sandbox run. |

API `badge` still reports the legacy provider summary for cloud routes (`CLAUDE + OLLAMA QA`, `<PROVIDER> + OLLAMA QA UNAVAILABLE`, `OLLAMA`, `OLLAMA FALLBACK`, `SANDBOX`, `TEMPLATE`); `qa.status` is `ok`, `kept_draft`, `skipped` (local routes), or `unavailable`.

---

## API reference

All routes are served by `backend/server.py`; the frontend always uses relative URLs so it works from `http://localhost:8000` and `http://<LAN-IP>:8000`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | `{status, service, version, mode, python, memory, workers}`; version is `1.1.0`. |
| `GET` | `/api/mode` | Current mode, default mode, mode header name, and capability summary (web workers + Ollama fallback). |
| `GET` | `/api/workers` | Browser worker order, labels, guest/login flags, saved-session status, and Ollama fallback. |
| `POST` | `/api/workers/{id}/login` | Desktop mode and **localhost only** (remote LAN clients get `403` with instructions to use local on-device sign-in). Opens a browser window on the backend host and saves a verified profile for a worker. |
| `POST` | `/api/providers/{provider}/login` | Desktop mode and **localhost only** (`403` for remote LAN clients). Opens a headed Playwright window on the host for a host-local sign-in; Grok and unknown providers return `404`. |
| `GET` | `/api/ollama` | Local Ollama status: `{url, model, source, default_model, reachable, models, num_ctx, timeout, error}`. |
| `PUT` | `/api/ollama` | Body `{model}`. Validates the model name and saves it to `~/.proxima/settings.json`. |
| `GET` | `/api/system` | Live host metrics: CPU usage, RAM, disk space, active Ollama models (from `/api/ps`), background job counts, and server uptime. Uses `psutil` when installed and a standard-library fallback otherwise. |
| `DELETE` | `/api/system/jobs` | Clear finished (done, error, cancelled) chat and research jobs. Returns `{cleared, jobs}`. |
| `GET` | `/api/logs?limit=200&level=ALL` | Last 500 structured backend log lines (`timestamp`, `level`, `module`, `message`) with secrets redacted before storage. `limit` is an integer 1–500; `level` is `ALL`, `INFO`, `WARNING`, or `ERROR`. Invalid values return `422`. Returns `{logs, count, limit, level, capacity}`. |
| `GET` | `/api/conversations?q=&tag=&pinned_only=false&limit=50` | SQLite-backed conversation summaries ordered by pinned first, then `updated_at DESC`. `q` searches titles and message bodies (case-insensitive substring, LIKE wildcards escaped); `tag` filters `tags_json`; `pinned_only=true` limits to pinned chats; `limit` is an integer 1–100 (default 50). Invalid values return `422`. Returns `{conversations, count, total, limit, q, tag, pinned_only, tombstones}`. |
| `GET` | `/api/conversations/{id}` | Full conversation with ordered messages. Returns both flat fields and a nested `conversation` object; unknown IDs return `404`. |
| `PUT` | `/api/conversations/{id}` | Strict, idempotent upsert of conversation metadata and messages (extra fields and invalid timestamps/roles/tags return `422`). Body accepts snake_case and legacy camelCase aliases (`updatedAt`, `createdAt`, `routeSummary`, message `text`/`createdAt`); repeating the same save never duplicates messages. |
| `PATCH` | `/api/conversations/{id}` | Rename title, toggle `pinned`, or replace `tags` (at least one field required; extra fields rejected). Bumps `updated_at` for cross-device propagation; unknown IDs return `404`. |
| `DELETE` | `/api/conversations/{id}` | Delete a conversation and cascade to its messages; returns `{deleted, id}` or `404`. |
| `POST` | `/api/conversations/sync` | Bulk array of up to 500 conversations for first-load migration and offline reconciliation. Merges by `id` + `updated_at` last-write-wins (older snapshots are skipped; equal timestamps are idempotent), replacing the winner's messages without duplicates. Delete tombstones block stale snapshots from resurrecting deleted chats unless a newer edit wins. Returns counts, per-item results, the full merged conversation list, and active tombstones. |
| `GET` | `/api/onboarding` | Desktop mode and **localhost only**; returns `{completed, name, tone, role, completed_at}`. Remote LAN clients keep profiles in local storage and get `403` here. |
| `PUT` | `/api/onboarding` | Desktop mode and **localhost only**. Body `{name?, tone?, role?, completed?}`; finishing requires a name. Saved to `~/.proxima/settings.json`. |
| `GET` | `/api/skills/library` | Read-only Host Library shelf: `{skills: [{name, description, size, preview}], count, read_only: true}` from the host's `.agents/skills/`, with symlink and traversal guards. |
| `GET` | `/api/skills/library/{name}` | Read-only full content of one host skill (`{name, description, size, content, read_only: true}`); missing or unsafe names return `404`/`422`. |
| `GET` | `/api/mcp/library` | Read-only Host Library MCP shelf with secret env vars, headers, URL credentials/query secrets, and key-like args redacted (`{servers, plugins, count, read_only: true}`). |
| `GET` | `/api/skills` | Desktop mode only. Detected skills from `.agents/skills/` with `enabled`, `description`, and path. |
| `POST` | `/api/skills` | Desktop mode and **localhost only**; remote clients get `403`. Body `{name?, content, overwrite?}`. Writes `.agents/skills/<name>/SKILL.md`; duplicate returns 409 without `overwrite`. |
| `PUT` | `/api/skills/{name}` | Desktop mode and **localhost only**; remote clients get `403`. Body `{enabled}`. Persists the host toggle in settings and changes prompt context. |
| `GET` | `/api/mcp` | Desktop mode only. MCP plugins from `.agents/mcp.json` with `enabled`. |
| `POST` | `/api/mcp` | Desktop mode and **localhost only**; remote clients get `403`. Body `{name, command?\|url?, args?, enabled?, description?, overwrite?}`. Validates and saves to `.agents/mcp.json`. |
| `PUT` | `/api/mcp/{name}` | Desktop mode and **localhost only**; remote clients get `403`. Body `{enabled}`. Persists the host toggle; disabled plugins stay out of prompts. |
| `GET` | `/api/providers` | Desktop mode only (403 in web mode). Public provider config with masked keys and routing pools. |
| `PUT` | `/api/providers/{id}` | Desktop mode only. Body `{enabled?, auth?, api_key?, model?, cli_path?, clear_key?}`; unknown fields are rejected (422). Enabling an API-key provider without a key returns 422. |
| `POST` | `/api/providers/{id}/test` | Desktop mode only. Saves the test result (`last_test`) and returns `{id, ok, status, message, latency_ms, checked_at, provider, config}` with secrets redacted. |
| `GET` | `/api/routing` | Desktop mode only (403 in web mode). Returns the strict categories (`cad`, `code`, `research`, `study`, `pptx`, `general`), current `routing` table, allowed targets with availability, skill paths, endpoints, and defaults. |
| `PUT` | `/api/routing/{category}` | Desktop mode only. Body `{primary?, fallbacks?, reset?}`. Swaps the worker/provider or fallback chain for one category. Invalid targets return `422`; unknown categories return `404`; CAD/study/PPTX reject cloud targets. |
| `PUT` | `/api/routing` | Desktop mode only. Bulk body `{routing?: {<category>: {primary?, fallbacks?, reset?}}, reset?}` or `{reset: true}` to restore all defaults. |
| `POST` | `/api/routing/reset` | Desktop mode only. Restores every category to its default route. |
| `POST` | `/api/orchestrate` | Body `{message, route?, category?, task_type?, skill?, mode?}`. In web mode: worker pool + Ollama fallback, `qa.status = "skipped"`. In desktop mode: strict category routing (rules first, local Ollama classifier for ambiguous prompts); `cad`/`study`/`pptx` dispatch to the real local builders and return their fields plus artifact metadata; `code`/`research`/`general` use cloud routing + Ollama QA. |
| `POST` | `/api/rewrite` | Desktop mode only (`403` in web mode). Body `{filename, code, instructions}` with all three fields required and extra fields rejected. `filename` is capped at 240 chars and reduced to a safe basename, `code` is capped at 60,000 chars, and `instructions` at 2,000 chars. Runs the strict `code` route (GitHub Copilot → Claude → local Ollama, plus Ollama QA for cloud drafts), strips one outer Markdown code fence, and returns `{filename, code, provider, badge, category: "code", mode: "desktop"}`. Empty code returns `422`, an empty AI result `502`, and missing AI configuration `503`. The backend never writes files. |
| `GET` | `/api/chat/{job_id}` | Poll job status: `queued`, `running`, `done`, `error`, or `cancelled`. Includes `route_badge` and result `category`/`route_badge`. |
| `GET` | `/api/chat/{job_id}/stream` | Server-Sent Events (`text/event-stream`) stream for the Quick-Launch bar. Emits `status`, `meta`, 32-character `delta` text events, then `done`, or `error` on failure. Unknown jobs return `404`; headers disable caching and proxy buffering, and `: keepalive` comment frames keep long jobs alive for the client idle watchdog. |
| `POST` | `/api/chat` | Body `{message, route?, category?, mode?, attachments?, attachment_ids?, local_skills?}`. `local_skills` accepts up to 12 `{name, content}` items (each truncated to 5,000 characters, 20,000 total) and injects enabled private skills as `<local_skills>` context.  `message` may be empty when attachments are present (defaults to a summarize request). Attachments reference earlier uploads by `id` (or pass inline `{name, text}`); extracted file content is injected into the prompt for the selected route. Web mode uses the browser worker pool with Ollama fallback; desktop mode uses strict category routing and marks `mode: "desktop"`. Ambiguous prompts classified as CAD/study/PPTX dispatch to the matching local builder. |
| `POST` | `/api/attachments` | Multipart upload with field `file` (aliases: `/api/upload`, `/api/attachments/upload`). Accepts PDF, DOCX, TXT, MD, CSV, PY, and image files up to 10 MB. Returns `201` with metadata, extracted `text`, preview, and an attachment id; `413` for oversized files, `415` for unsupported extensions, `422` for unreadable files, and `503` if a PDF parser is unavailable. |
| `GET` | `/api/attachments/{id}` | Fetch parsed attachment metadata and extracted text while the attachment is still in memory (one-hour TTL). |
| `POST` | `/api/chat/{job_id}/cancel` | Request cancellation; marks the job `cancelled`. |
| `GET` | `/api/chat/{job_id}/artifacts/{index}` | Download an artifact (`.pptx`, `.stl`, `.scad`, `.md`, `.py`). Negative or unknown indexes and traversal attempts return `404`; `Content-Disposition` uses a sanitized basename. |
| `POST` | `/api/run-python` | Body `{code, timeout?}` (`timeout` 1–10 s, default 10). Returns `{stdout, stderr, exit_code, timed_out, duration_ms, images, truncated}`. |
| `GET` | `/api/memory` | Read `backend/MEMORY.md`; returns `{content, exists, path, updated_at, max_length}`. |
| `PUT` | `/api/memory` | Body `{content}` (max 20,000 chars). Atomic write to `backend/MEMORY.md`. |
| `GET` | `/api/templates` | List prompt templates; returns the five built-in defaults until `backend/templates.json` is first written. |
| `POST` | `/api/templates` | Body `{title, body, pinned?}` (title max 80 chars, body max 4,000 chars). Creates a template with a server-generated ID and persists it. |
| `PUT` | `/api/templates/{id}` | Body `{title, body, pinned?}`. Edits a built-in or custom template and keeps its `builtIn` flag. |
| `DELETE` | `/api/templates/{id}` | Deletes a custom template and persists the list. Built-in templates return `409` (edit, pin, or duplicate them instead). IDs must match `^[a-z0-9][a-z0-9-]{0,63}$`; unsafe IDs return 422/404 and never touch the filesystem. |
| `POST` | `/api/pptx`, `/api/study`, `/api/model`, `/api/research` | Mode-aware workers. `/api/pptx` accepts `{topic, slide_count?, theme?}` where `theme` is `editorial_light`, `midnight_tech`, `warm_academic`, `minimal_bold`, or `auto` (default: topic match); responses add `X-Proxima-Theme` and payloads include `theme`, `theme_name`, and `layouts`. `/api/study` payloads add `topic_key` (a readable slug plus a short hash of the normalized requested topic), `progress_key` (`proxima-study-progress-v1:<topic_key>`), and stable content-derived IDs on every flashcard (`id`) and quiz item (`id`). Web mode uses the worker pool with Ollama fallback. Desktop mode: `/api/pptx`, `/api/study`, and `/api/model` run locally with Ollama and their skill playbooks (no cloud calls, `qa.status = "skipped"`); `/api/research` uses the research route + Ollama QA. Attachment responses add `X-Proxima-Badge`. |
| `GET` | `/api/research/{id}` | Existing research retrieval endpoint (includes `provider`, `badge`, `mode`). |
| `GET` | `/vendor/three.module.min.js` | Local Three.js 0.170.0 module for the welcome scene and 3D CAD previews. |
| `GET` | `/vendor/OrbitControls.js`, `/vendor/STLLoader.js` | Local Three.js 0.170.0 addon modules bundled for offline 3D CAD viewports. |

**Request limits and rate limits:** Every mutating `/api/` request (all `POST`, `PUT`, `PATCH`, and `DELETE` routes) is rate limited per client IP in a rolling 60-second window. Each heavy AI and builder route (`/api/chat`, `/api/orchestrate`, `/api/rewrite`, `/api/pptx`, `/api/study`, `/api/model`, `/api/research`, `/api/run-python`) has its own **30/min** bucket. The four attachment upload aliases (`/api/attachments`, `/api/attachments/upload`, `/api/upload`, `/api/chat/attachments`) share one **20/min** bucket. Sign-in and connection tests (`/api/workers/{id}/login`, `/api/providers/{id}/login`, `/api/providers/{id}/test`) each get **10/min**. Each other `POST` route gets **60/min**, and each `PUT`/`PATCH`/`DELETE` route gets **120/min**; dynamic IDs collapse to the route template, and unknown `/api/*` paths share one fallback bucket per method class. An over-limit request returns `429` with `Retry-After` and `X-RateLimit-Limit` / `X-RateLimit-Remaining` headers, even on CORS preflight-enabled origins. `X-Forwarded-For` is not trusted. JSON request bodies are capped at **1 MiB**; attachment uploads are capped at **15 MiB** of total request size, enforced for both declared `Content-Length` and streamed chunked bodies with `413`. Inline attachment fields are capped (id 120, names 240, MIME 120, kind 32, inline text 200,000 chars, 8 attachments per chat); upload parsing separately caps extracted text at 50,000 chars per file and 100,000 chars per message.

Job lifecycle example:

```bash
curl -s -X POST http://127.0.0.1:8000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"message":"compare LFP vs sodium-ion home batteries"}'
# => {"job_id":"...","route":"research","status":"queued","mode":"web",...}

curl -s http://127.0.0.1:8000/api/chat/<job_id>
curl -s http://127.0.0.1:8000/api/workers

# Desktop mode: provider list, routing table, and an orchestrated request
curl -s http://127.0.0.1:8000/api/providers -H 'X-Proxima-Mode: desktop'
curl -s http://127.0.0.1:8000/api/routing -H 'X-Proxima-Mode: desktop'
curl -s -X PUT http://127.0.0.1:8000/api/routing/code \
  -H 'Content-Type: application/json' -H 'X-Proxima-Mode: desktop' \
  -d '{"primary":"claude","fallbacks":["ollama"]}'
curl -s -X POST http://127.0.0.1:8000/api/orchestrate \
  -H 'Content-Type: application/json' -H 'X-Proxima-Mode: desktop' \
  -d '{"message":"Write a Python function to reverse a list."}'

# Desktop mode: rewrite one local file (the backend returns code and writes nothing)
curl -s -X POST http://127.0.0.1:8000/api/rewrite \
  -H 'Content-Type: application/json' -H 'X-Proxima-Mode: desktop' \
  -d '{"filename":"script.py","code":"print(1)","instructions":"Add type hints."}'
```

Python sandbox notes: snippets run with `-I -B` in a fresh temporary working directory with its own `HOME` and `MPLCONFIGDIR`, and are killed after the timeout. `plt.show()` is hooked so matplotlib figures are returned as base64 PNGs. This is a local convenience sandbox, not a hardened security boundary — do not run untrusted hostile code.

Memory notes: `backend/MEMORY.md` is git-ignored and stays on the host. The prompt injection block is capped at 6,000 characters. Copy the example to start:

```bash
cp backend/MEMORY.example.md backend/MEMORY.md
```

---

## Stack and repository layout

- **Backend:** Python 3.11+, FastAPI, Uvicorn, python-pptx, httpx, python-dotenv, Playwright (Chromium) for the free web worker pool, optional matplotlib for plots, and optional `pypdf` or `PyMuPDF` for PDF attachments. Local Ollama is the final web fallback and the desktop QA pass.
- **Web:** a single hand-built `web/index.html` (no build step) served by FastAPI, local Three.js 0.170.0 vendor (`three.module.min.js`, `OrbitControls.js`, `STLLoader.js`), `manifest.json`, icons, and `sw.js` (cache `proxima-v9`).
- **Desktop:** Tauri v2 (Rust) + vanilla ES modules, built with Vite.

```text
my-ai-studio/
├── backend/
│   ├── server.py              # FastAPI app: LAN CORS, rate/body guards, modes, chat jobs, router, sandbox, memory, workers, onboarding, skills/MCP, providers, orchestrate, rewrite
│   ├── playwright_pool.py     # Free-tier-first browser worker pool, blocker detection, failover, Ollama fallback
│   ├── local_ai.py            # Local Ollama worker and ~/.proxima/settings.json
│   ├── setup_config.py        # Onboarding persistence, skill add/toggle, MCP plugin add/toggle
│   ├── ai_context.py          # AGENTS.md core + skill playbook + MCP context + memory system prompt
│   ├── providers.py           # Six cloud providers, ~/.proxima/providers.json (0600), test + redaction
│   ├── orchestrator.py        # Balanced routing, fallback chain, mandatory Ollama QA pass
│   ├── browser_ai.py          # Compatibility shim that re-exports playwright_pool
│   ├── MEMORY.example.md      # Copy to MEMORY.md (git-ignored)
│   ├── proxima_history.db     # SQLite conversation sync store (git-ignored, created on startup)
│   ├── requirements.txt       # Runtime packages (includes playwright)
│   ├── requirements-dev.txt   # Runtime + pytest
│   ├── .env.example           # Optional settings
│   └── tests/                 # pytest + TestClient suite (mocked AI workers, security + UI regression checks)
├── web/
│   ├── index.html             # Unified chat PWA
│   ├── sw.js                  # Service worker (proxima-v9)
│   └── vendor/
│       ├── three.module.min.js
│       ├── OrbitControls.js
│       └── STLLoader.js
├── desktop/                   # Tauri v2 client (v1.3.0) with local OpenSCAD WASM STL, local PptxGenJS decks, onboarding wizard, single chat, Website rewriter, and signed auto-updates
├── .github/workflows/
│   ├── ci.yml                 # CI Quality Gate (pytest, frontend checks, config + secret scan)
│   └── release.yml            # Signed release workflow (version tags only)
├── .agents/skills/            # Modular SKILL.md playbooks
├── .agents/mcp.json           # MCP server definitions
├── proxima@.service           # portable systemd template unit (instance = user name)
├── start.sh                   # One-command LAN launcher (uses backend/.venv/bin/python)
├── scripts/
│   ├── backup.sh              # Linux/macOS backup bundle -> backups/proxima-backup-*.zip
│   ├── backup.bat             # Windows backup bundle -> backups\proxima-backup-*.zip
│   └── ci_quality_gate.py     # Tauri config validation + committed-artifact scan
├── backups/                   # Local backup archives (git-ignored)
├── CONTRIBUTING.md            # Local checks, CI quality gate, and release flow
└── README.md
```

---

## Run on your LAN (no Tailscale needed)

The backend host is the engine. Any phone, tablet, or laptop on the same Wi-Fi only needs a browser and the LAN URL.

```bash
cd ~/Projects/my-ai-studio
git pull origin main

# 1. One-time Python environment for start.sh
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m playwright install chromium
# System packages (once): sudo apt install openscad ffmpeg

# 2. Local Ollama (final web fallback + desktop QA pass)
ollama serve
ollama pull llama3.2:3b

# 3. Optional fresh start for memory
[ -f backend/MEMORY.md ] || cp backend/MEMORY.example.md backend/MEMORY.md

# 4. Start Proxima on all interfaces with one command
./start.sh

# 5. Verify from another device (start.sh prints the live LAN IP)
curl -s http://<LAN-IP>:8000/api/health
```

`start.sh` always uses `backend/.venv/bin/python` (never a system `uvicorn`). It checks that the required packages import, prints the exact `pip install` fix command if something is missing, checks whether port `8000` is already in use, and shows a banner with `http://localhost:8000` plus the machine's live LAN IP from `hostname -I`. It then launches `uvicorn server:app --host 0.0.0.0 --port 8000`.

Prefer systemd? Install the portable template unit (`sudo cp proxima@.service /etc/systemd/system/proxima@.service && sudo systemctl daemon-reload && sudo systemctl enable --now "proxima@$USER.service"`). The instance name (`%i`) is your Linux user name, and the unit expects the repository at `/home/<user>/Projects/my-ai-studio`; edit its paths if yours differs. For a manual foreground run without `start.sh`, use the venv explicitly: `cd backend && .venv/bin/python -m uvicorn server:app --host 0.0.0.0 --port 8000`.

Open `http://<LAN-IP>:8000` on any device on the same Wi-Fi (use `http://localhost:8000` on the host itself). If another device cannot connect, allow port 8000 through the host firewall, for example `sudo ufw allow 8000/tcp`. Pick the Ollama model in **Settings → Local AI**. To refresh the PWA after an upgrade, hard-reload once; the `proxima-v9` service worker installs with `skipWaiting`, activates immediately, deletes every old cache except its own, and claims open pages. Same-origin pages and assets are network-first with a cached shell fallback, `/api/` is never cached, and runtime CDN assets are cache-first.

### Live logs (Settings → System → Logs)

The backend keeps a thread-safe in-memory ring buffer of the last **500** log lines with `timestamp`, `level`, `module`, and `message`. A redactor scrubs credential-shaped values (`GITHUB_TOKEN=...`, `sk-...`, `AIza...`, `github_pat_...`, `Authorization: Bearer ...`) before a line is stored and again before `GET /api/logs` returns it. The API accepts `limit` (integer 1–500, default 200) and `level` (`ALL`, `INFO`, `WARNING`, `ERROR`, default `ALL`); out-of-range limits or unknown levels return `422`. The buffer is in memory only and resets when the backend restarts.

Open **Settings → System** and scroll to **Logs** to read the buffer in a monospace panel. Use the level filter to switch between `ALL`, `INFO`, `WARNING`, and `ERROR`, leave **Auto-scroll** on to follow the newest line, **Refresh** to fetch again, **Copy logs** to copy the visible lines (with a legacy clipboard fallback on plain HTTP LAN pages), and **Clear view** to empty only the browser view. The backend buffer is not cleared.

### Cross-device conversation history

Conversation history is stored in `backend/proxima_history.db` (SQLite, WAL mode, created on startup with `conversations`, `messages`, `folders`, `history_meta`, and the `conversation_fts` FTS5 virtual table; `ON DELETE CASCADE` plus per-request `PRAGMA foreign_keys = ON`). Existing databases are migrated in place with `folder_id`, seeded default folders, and a full FTS rebuild. Override the path with `PROXIMA_HISTORY_DB` when needed. All queries are parameterized, FTS queries bind a quoted `conversation_fts MATCH ?` expression, and LIKE fallback escapes `%`, `_`, and `\` before binding. Every mutation route uses the standard per-IP rate-limit guard and 1 MiB JSON body cap.

The web app keeps `localStorage` (`proxima-chats-v1`) as the zero-latency cache and renders immediately even if the backend is offline. New messages, edits, forks, renames, pins, tag changes, and deletes are written locally first, then queued to `PUT`/`DELETE /api/conversations/{id}` after a **400 ms** debounce. A persisted outbox (`proxima-history-outbox-v1`) survives reloads; failed requests retry silently with backoff and set the sidebar footer dot to `LOCAL ONLY`, returning to `SYNCED` once the server acknowledges the queue. The first load without `proxima-history-migrated-v1` runs a one-time background `POST /api/conversations/sync` of all local chats (split into under-1 MiB batches when needed), merges the returned conversations, and marks migration done; later loads pull newer LAN conversations via `GET /api/conversations` and `GET /api/conversations/{id}` and merge them by `updated_at`. Deletions leave server tombstones, so another device removes its local copy on the next pull instead of re-uploading it; a genuinely newer offline edit can still win and recreate the chat.

Sidebar history is a **Knowledge Base** grouped into collapsible folders (**School**, **Coding**, **3D Printing**, **Personal**, custom folders) plus **Unfiled**, with chats ordered pinned-first then by `updated_at`. The search field sits directly above the folders, queries titles, tags, messages, and artifact names after a **200 ms** debounce, highlights matches in title and snippet with a `MATCH` / `TAG` / `FILE` field label, and shows `FTS5` results or a `LOCAL FALLBACK` status when the server is offline. A chat row’s `···` menu and right-click context menu offer **Auto-title & tag**, **Pin / Unpin**, **Rename**, **Add Tag** (comma-separated inline editor), **Move to folder**, **New folder…**, and **Delete** (inline Cancel/Delete confirmation; folder deletion uses `window.confirm` and moves chats to Unfiled). Rows are draggable onto folder sections. Folder and chat changes queue in `proxima-history-outbox-v1` and sync through `/api/folders` and `/api/conversations`. The `Ctrl+K` / `Cmd+K` Command Palette uses the same FTS5 search with highlighted snippets and floats pinned chats to the top when browsing.

### Safe backups (Linux + Windows)

Back up host data before upgrades or experiments:

```bash
./scripts/backup.sh
```

```bat
scripts\backup.bat
```

Both scripts write `backups/proxima-backup-YYYYMMDD-HHMMSS.zip` and include `backend/MEMORY.md` and `backend/templates.json` (when present), `.agents/skills/`, `.agents/mcp.json`, and generated output/artifact folders (`output/`, `outputs/`, `generated/`, `artifacts/`, plus the matching `backend/` folders) when present. The archive explicitly excludes `.env`, `.venv/`, `browser_profile/`, `__pycache__/`, and `node_modules/`, then prints the archive path, file count, and size. Restore by unzipping an archive into the repository root; review files before overwriting. `backups/` is git-ignored.

### Free browser workers (optional saved sessions)

Guest workers need no login: ChatGPT, Microsoft Copilot, and Perplexity run in headless Chromium with a local profile under `browser_profile/<worker>/`. To unlock Gemini, Claude, or GitHub Copilot, start a login session on the backend host:

```bash
curl -s -X POST http://127.0.0.1:8000/api/workers/chatgpt/login -H 'X-Proxima-Mode: desktop'
curl -s -X POST http://127.0.0.1:8000/api/workers/gemini/login -H 'X-Proxima-Mode: desktop'
curl -s http://127.0.0.1:8000/api/workers
```

A visible browser window opens on the host. Sign in and wait for the signed-in chat page. Proxima writes a verified session marker only after it sees that page, so a profile folder alone never counts as a saved login. Only one sign-in window can open per provider at a time. These profiles are private local data and are never committed. The login endpoints accept only localhost callers; remote LAN clients get `403` and must use the desktop app's **Sign In on This Device**, which keeps sessions on their own computer. Worker order and failover are automatic: a login wall, CAPTCHA, rate limit, or page change skips to the next worker, and local Ollama answers last.

Web mode is the default. To make desktop mode the default for non-browser clients, set `PROXIMA_DEFAULT_MODE=desktop` in `backend/.env`. The desktop app always sends `X-Proxima-Mode: desktop`, and the web app always sends `X-Proxima-Mode: web`, so the env default never changes browser behavior.

### Environment variables (`backend/.env`)

`.env` is optional and git-ignored. See `backend/.env.example`: default mode, browser worker profile folder/timeouts/headless flag, Ollama URL/model/timeout/context size, optional settings/provider/MCP/AGENTS file paths, optional provider env keys, and OpenSCAD binary/timeout. Memory lives in `backend/MEMORY.md`, not in `.env`. Saved Ollama and onboarding settings live in `~/.proxima/settings.json`; provider keys live in `~/.proxima/providers.json`; browser sessions live in `browser_profile/`. None of these are committed.

---

## Tests

```bash
backend/.venv/bin/python -m pytest backend/tests -q
```

The suite uses FastAPI `TestClient` with AI workers mocked, so it runs without Ollama, OpenSCAD, Playwright browsers, or network access. It collects **472 tests**; the matplotlib plot test and the live CDN check skip automatically unless matplotlib is installed or `PROXIMA_TEST_LIVE_CDN=1` is set. Coverage: health, **LAN CORS** (RFC1918, link-local, `.local`, localhost allowed; public hosts rejected), static assets, intent router, `/api/chat` job lifecycle, artifacts and cancellation, Python sandbox, memory, backwards compatibility, **Playwright worker order, blocker detection, failover, saved-session gating, and Ollama fallback**, **onboarding persistence and validation**, **localhost-only provider login rejection for remote LAN clients**, **read-only host Skills/MCP library redaction including `--header`, `--env`, and secret flag args**, **URL/GitHub link conversion and rejection of HTTP, oversized, invalid, and traversal links**, **zero remote writes to host `.agents/` or onboarding**, **private `local_skills` chat context caps and forwarding across research and builder routes**, **Skills/MCP add, toggle, and validation**, provider config validation and secret redaction, orchestrator routing/fallback plus the Ollama QA pass, **redacted log buffer and `/api/logs` limit, level, and secret tests**, **conversation CRUD, SQLite search, pin sorting, cascade delete, and bulk sync last-write-wins tests**, **rate limits and `Retry-After` headers on every POST route**, **1 MiB JSON / 15 MiB upload caps for declared and streamed bodies**, **field length caps including PUT payloads**, **static-file path containment**, **safe `Content-Disposition` filenames**, **artifact traversal rejection**, **`/api/rewrite` validation, modes, and wiring**, **guard ordering and CORS on `413`/`429`/unhandled `500` JSON errors**, **sanitized `422` validation responses that never echo raw input**, **`is_relative_to` static-file guards for traversal, null bytes, and escaping symlinks**, **skill-folder and skill-read symlink escape rejection**, **Python sandbox temp-directory cleanup after success, failure, and timeout**, **hardcoded-secret and unapproved-host scanning** of production source files, **service-worker `proxima-v9` invalidation rules**, **visible focus-ring and overflow-guard CSS**, **static duplicate DOM ID checks**, **the Ctrl+K command palette ARIA, fuzzy matcher, focus-trap, and reduced-motion contract**, and **desktop Escape, tab-order, and rewrite-limit guards**, **local OpenSCAD WASM binary STL and PptxGenJS 4-slide deck smoke tests, vendor asset routes and traversal guards, desktop Downloads commands, and the standalone LOCAL ONLY launch contract**, **website creative-stack prompt, skill, site-phrasing intent routing, Build Website template + stored-file/cache upgrades, and verified CDN pins**, **signed Desktop updater configuration, capabilities, frontend wiring, release workflow, and README contract**, **Artifacts Split-Pane Live Workbench (tabbed artifacts, strict sandbox console bridge, version persistence and line diffs, Copy / Download / Pop Out / Fix with AI actions, responsive viewport and overlay rules)**, and and **Quick-Launch SSE streaming (`status`/`meta`/`delta`/`done`/`error`), duplicate-safe global-shortcut registration, translucent always-on-top window config, capability permissions, Settings shortcut wiring, and draft-preserving client behavior**, and **the Interactive 3D Viewer & 3D Printing Checker (binary/ASCII STL parsing, volume and bounding-box stats, thin-wall, floating-part, open-mesh, and non-manifold warnings, percent and mm-height scaling, build-plate centering, binary STL export, web/desktop UI contracts, DPR cap, and hidden-viewer animation pause)**, **the Interactive Slide Preview & Theme Builder (six curated themes, legacy theme aliases, editable title/bullets/notes model, slide reorder/add/delete, drag and keyboard moving, exact edited-deck PptxGenJS export, theme color verification, and web/desktop wiring)**, and **the Knowledge Base (folder/workspace CRUD and guard templates, FTS5 highlighted search with LIKE fallback, auto-title/auto-tag heuristics, legacy migration, and web UI contracts for folders, drag/drop, context menus, clean HTML export, and command palette search)**.

---

## Desktop client (Tauri v2)

```bash
cd desktop
npm ci
npm run check:js
npm run tauri dev      # local development
npm run tauri build    # package for this OS
```

### CI Quality Gate

`.github/workflows/ci.yml` runs on every push to `main` and every pull request. It has three fast jobs:

- **Backend tests (pytest)** — installs `backend/requirements-dev.txt` and desktop Node dependencies, then runs `pytest backend/tests/`.
- **Frontend syntax and build** — checks web JavaScript syntax with `node --check`, runs `npm run check:js` (main, quick, diagnostics, OpenSCAD worker), `npm ci`, and `npm run build` in `desktop/`.
- **Config and secret scan** — runs `python scripts/ci_quality_gate.py config` and `python scripts/ci_quality_gate.py artifacts`. The config check parses `desktop/src-tauri/tauri.conf.json`, requires `bundle.createUpdaterArtifacts: true`, requires a valid minisign updater public key, and rejects private keys and placeholder values. It prints a warning while the checked-in generated example public key is still present. The artifact scan fails if `.env` (other than `.env.example`), `*.key`, `browser_profile/`, or `*.db` files are committed.

`.github/workflows/release.yml` stays tag-only for signed releases. See `CONTRIBUTING.md` for the local commands and the full release flow.

The desktop client points at `http://localhost:8000` by default. On another device, set the backend URL to `http://<LAN-IP>:8000` (run `hostname -I` on the host). If the backend is unreachable, Step 3 of the wizard and Settings show an inline **Backend URL** field and **Save & Retry** button, so you can fix the address without leaving setup. Press `Escape` to close the settings panel (focus returns to the settings button), a modal, or the onboarding wizard. All fields use visible focus rings, tabs support arrow/Home/End keys, and the single chat uses `Enter` to send and `Shift+Enter` for a newline.

### First-launch onboarding wizard

On first launch the app opens a 3-step modal. Answers save in app local storage on this computer (per-user privacy on shared LAN setups); the backend's `~/.proxima/settings.json` copy is only written when the desktop app runs on the backend host itself. The wizard does not appear again on restart; reopen it anytime from **Settings → Setup wizard**.

1. **Personalize** — "What can I call you?" plus optional preferred tone and role. The empty chat state greets you by name (`Hi, <name>.`).
2. **Connect your AI accounts** — cards for Gemini, Claude, ChatGPT, GitHub Copilot, Perplexity, and Grok. **Sign In on This Device** opens a local child webview window to the provider's official login page, with cookies and storage kept in `<AppData>/proxima/sessions/<provider>/webview` on this computer only. The badge reads `Not connected`, `Signing in locally…`, `Connected`, or `Session expired`; **Done** checks the local cookies and saves the session marker, **Close** cancels, **Test** verifies the local session, and **Sign Out** clears only this device's session. API keys live in the collapsed **Advanced: Use API Key instead** accordion and save on the backend host. **Skip for now** moves on.
3. **Skills & MCP plugins** — three tabs. **My Skills** and **My MCP** are private to this device (`<AppData>/proxima/skills/<name>/SKILL.md` and `<AppData>/proxima/mcp.json`) with on/off toggles, **Edit**, and **Remove**, and they work offline. **Add Skill** has **By Link** (HTTPS `SKILL.md` or GitHub blob/repo link converted safely to raw, 512 KB cap, traversal-safe), **Upload `SKILL.md`**, and **Paste Markdown** tabs. **Add MCP Plugin** accepts a remote MCP server URL or GitHub/npm package link, name, custom headers/args, enabled toggle, and **Test Connection**. **Host Library (Optional)** browses the host's read-only shelf and **Import** copies an item into local AppData; it needs a reachable backend. The inline backend banner lets you fix the URL with **Save & Retry**. **Finish Setup** opens the unified single chat.

### Website rewriter

Open the **Website rewriter** tab and use **Pick file(s)…** or **Pick folder…** to load local code through the native dialogs. Pick a file from the list, edit the source and instructions, then press **Rewrite with Proxima**. The app sends `{filename, code, instructions}` to `POST /api/rewrite`; the backend sanitizes the filename to a basename, rejects files over 60,000 characters or instructions over 2,000 characters, requires desktop mode, and runs the strict `code` route with Ollama QA on cloud drafts. The rewritten code appears in the preview pane, and nothing is written until you press **Save rewritten…** or **Back up original…**. Both open native save dialogs; choosing the original path overwrites it, while another path keeps the original as a copy. **Pick folder…** loads up to 30 readable top-level files from the selected folder.

### Settings tabs

- **Connection** — **Primary URL (Home LAN)** and **Fallback URL (Away / Tailscale)** with **Save URLs**, **Reset to localhost**, and **Test connection** (probes `/api/health`). The header badge shows `HOME LAN`, `TAILSCALE`, or `OFFLINE`; startup and reconnect try the Primary for 2.5 s, then the Fallback. When both fail, a calm `Offline · Host unreachable` banner offers **Retry** and **Work Locally** while cached chat, local templates, and local skills stay usable. The inline URL banner still lists the LAN fixes: start the backend (`./start.sh` or `sudo systemctl start "proxima@$USER.service"`), find the IP with `hostname -I`, and use port 8000.
- **Desktop** — **Minimize to tray on close** (on by default) keeps background jobs running when the window closes. The tray menu has **Open Proxima**, **New Chat**, **Quick-Launch**, a live disabled **Connection: Connected / Offline** line, and **Quit Proxima**. Native OS notifications report finished `/pptx`, `/study`, `/cad`, and `/research` jobs when the window is hidden or unfocused; clicking a notification brings Proxima to the front. The **Quick-Launch Floating Input Bar** card sets the global shortcut (**`Alt+Space`** by default on Windows/Linux, configurable with **Save shortcut**, **Reset**, and **Open now**): press it anywhere to open the bar on the active monitor, **Enter** to ask with a live streaming compact answer, **Tab** to expand into the full chat, and **Esc** or click away to hide without losing the draft.
- **Providers / Setup** — Gemini, OpenAI, Claude, Perplexity, Grok, and GitHub / Copilot. Each card starts with **Sign In on This Device**, local status badge, **Done** / **Close** while signing in, **Test**, and **Sign Out**; **Advanced: Use API Key instead** expands the backend enable toggle, model, API key or Copilot CLI mode, **Save API key settings**, **Test connection**, **Remove key**, and docs. Provider cards still render offline for local sign-in when the backend is unreachable.
- **Routing** — the strict category-to-worker table for `CAD`, `CODE`, `RESEARCH`, `STUDY`, `PPTX`, and `GENERAL`. Each row shows its route badge preview, description, skill path/endpoint for local workers, a primary select, an editable fallback chain (add/remove/change), and per-row **Reset**. **Reset all to defaults** restores the shipped routes. Changes save immediately to `~/.proxima/settings.json` and apply to new requests.
- **Skills & MCP** — the same **My Skills**, **My MCP**, and **Host Library (Optional)** tabs as Step 3, with local toggles, edit, remove, import, and the Add Skill / Add MCP Plugin modals.
- **Setup wizard** — reopens the onboarding modal at any time.
- **About / System** — shows the current Desktop version readout (for example `v1.3.0`) and a **Check for Updates** button that reports `Checking…`, `Proxima is up to date`, or a friendly offline/error message. Available updates open the same update toast as the startup check.

### Using Proxima Away from Home (Tailscale)

Keep the backend at home and reach it from school or anywhere through your private Tailscale network.

1. **On the home host:** install Tailscale and sign in (`curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up`). Find the Tailscale address with `tailscale ip -4` (for example `100.64.0.10`). The backend already listens on all interfaces (`./start.sh` uses `0.0.0.0:8000`); if a firewall is on, allow port 8000 on the Tailscale interface (`sudo ufw allow in on tailscale0 to any port 8000 proto tcp`).
2. **On your laptop or phone:** install Tailscale and sign in to the same tailnet. Check `http://100.64.0.10:8000/api/health` in a browser. Do not forward port 8000 on your router; the tailnet is the private path.
3. **Desktop app:** open **Settings → Connection**. Set **Primary URL (Home LAN)** to the home address, such as `http://192.168.1.50:8000`, and **Fallback URL (Away / Tailscale)** to `http://100.64.0.10:8000`. Press **Save URLs**. At home the header badge reads `HOME LAN`. At school the Primary times out after 2.5 s and Proxima switches to the Tailscale URL, and the badge reads `TAILSCALE`.
4. **Web app (optional):** on a device in the same tailnet, open `http://100.64.0.10:8000`, or open **Settings → General → Backend URL**, enter the same Primary and Fallback URLs, and press **Save URLs**. The header badge shows `HOME LAN`, `TAILSCALE`, or `OFFLINE`.
5. **When both hosts are unreachable** (for example, school Wi-Fi blocks VPNs), a calm `Offline · Host unreachable` banner appears with **Retry** and **Work Locally**. **Work Locally** hides the banner and keeps cached chat history, local templates, and Desktop **My Skills / My MCP** available with no error loop. Press **Retry** or click the `OFFLINE` badge when the network is back.

Backend CORS already trusts LAN and Tailscale CGNAT (`100.64.0.0/10`) origins, so no extra server setting is needed. Tailscale is optional: on the home Wi-Fi, leave the Fallback URL empty.

### Signed automatic updates

The desktop app checks `https://github.com/AayushKumar1028/Proxima-AI/releases/latest/download/latest.json` for a newer semantic version. Update checks run in the background at startup and fail silently when offline, rate-limited, or running an unsigned local development build. No update installs automatically: the toast shows `v<current> → v<new>`, the release notes from the GitHub release, and **Update & Restart** / **Later**. **Update & Restart** calls `downloadAndInstall()`, reports started/progress/finished state in a progress bar and button label, then calls `relaunch()`. Closing the toast or pressing `Later` releases the pending update without installing it. `Escape` dismisses the toast when no download is active.

The updater public key lives in `desktop/src-tauri/tauri.conf.json` under `plugins.updater.pubkey`; the public key is safe to commit. The private signing key and its password are stored only as GitHub Actions secrets. The checked-in `pubkey` is a generated example public key so the config gate has a valid value; replace it with your production public key from `proxima-updater.key.pub` before tagging your first signed release (see below).

### Signing keys and GitHub Secrets (one-time, before tagging `v1.3.0`)

Tauri refuses to build updater artifacts without a signing key. Do this once on your workstation:

1. Generate the updater key pair with the Tauri CLI:

```bash
cd desktop
npx tauri signer generate -w ~/.tauri/proxima-updater.key
```

   On Windows, use a path such as `%USERPROFILE%\.tauri\proxima-updater.key`. The command asks for a private-key password; use a strong password. It writes the private key (`proxima-updater.key`) and the public key (`proxima-updater.key.pub`). Keep the private key out of the repository.

2. Open `proxima-updater.key.pub` and copy its full contents into `desktop/src-tauri/tauri.conf.json` under `plugins.updater.pubkey`, replacing the checked-in example public key. Keep the endpoint URL unchanged:

   `https://github.com/AayushKumar1028/Proxima-AI/releases/latest/download/latest.json`

3. In GitHub, open **Settings → Secrets and variables → Actions → New repository secret** and add both secrets:
   - `TAURI_SIGNING_PRIVATE_KEY` — the full contents of the private key file (`proxima-updater.key`).
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — the password you chose for that key.

   Never commit the private key or password. Only the public key belongs in `tauri.conf.json`.

4. Confirm all five Desktop version files read `1.3.0`: `desktop/package.json`, `desktop/package-lock.json`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml`, and `desktop/src-tauri/Cargo.lock`.

### Tagging a `v1.3.0` Windows installer release

The GitHub Actions workflow `.github/workflows/release.yml` runs on every pushed version tag matching `v*.*.*`. It passes `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` from GitHub Secrets to `tauri-apps/tauri-action@v1`, builds signed updater artifacts (`createUpdaterArtifacts: true`), and uploads the **Windows NSIS installer** (`Proxima_1.3.0_x64-setup.exe` + `.sig`), Linux AppImage (`.AppImage` + `.sig`) and `.deb` packages, plus the merged `latest.json` manifest to a GitHub Release named `Proxima v1.3.0`. In `tauri-action@v1` the manifest upload input is `uploadUpdaterJson: true` (the v1 name for `includeUpdaterJson`, default true); `updaterJsonPreferNsis: true` makes the Windows manifest entry point at the NSIS setup executable.

1. Make sure `main` is pushed and the **CI Quality Gate** workflow (`.github/workflows/ci.yml`) is green.
2. Create and push the tag:

```bash
git tag v1.3.0 && git push origin v1.3.0
```

   For any other version, use the same pattern: `git tag vX.Y.Z && git push origin vX.Y.Z`. See `CONTRIBUTING.md` for the complete release flow.

3. Open **GitHub → Actions → Release Proxima Desktop** and wait for both matrix jobs. The release should contain the Windows installer, `.sig` files, Linux packages, and `latest.json` with `windows-x86_64` and `linux-x86_64` platform entries.
4. Open the installed `v1.3.0` app. Later `v1.3.x`/`v1.4.0` releases are offered automatically when the tag uses a higher semantic version and the same signing key.
5. To re-run after a fix, delete the tag and release on GitHub, then re-tag the new commit with the same version. Never rotate the signing key without shipping a fresh installer that embeds the new public key; older apps reject updates signed with a different key.

If no tag is pushed, build an unsigned local Windows installer (updater artifact signing off) from `desktop/`:

```bash
npm run tauri build -- --bundles nsis --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

On PowerShell the same quoting works; on `cmd.exe` use escaped double quotes around the JSON. A plain `npm run tauri build` uses the committed `createUpdaterArtifacts: true` and therefore needs a real `plugins.updater.pubkey` plus `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in the environment; without them the signed bundle step fails. Development builds (`npm run tauri dev`) and unsigned installers skip updater checks silently because they have no valid signing key. The updates work without a Proxima backend connection because GitHub Releases is the update source.

To verify a real update end to end on Windows: install a signed `v1.3.0` build, bump all five Desktop version files to the next version (for example `1.3.1`), commit, and push a matching `v1.3.1` tag with the same signing key. Open the installed `v1.3.0` app, wait for the update toast, press **Update & Restart**, and confirm the installed version changes after relaunch.

---

## Security notes

- **LAN-only by default.** The server binds `0.0.0.0:8000` for your home network. Do not expose port 8000 to the public internet without your own authentication proxy.
- **Rate limits and body caps.** Every mutating `/api/` request is limited per client IP over a rolling 60-second window (each heavy route 30/min, all upload aliases share 20/min, sign-in and provider tests 10/min, each other POST 60/min, each PUT/PATCH/DELETE 120/min; dynamic IDs collapse to the route template and unknown API paths share one fallback bucket per method class). Over-limit requests return `429` with `Retry-After` and `X-RateLimit-*` headers. JSON bodies are capped at 1 MiB and attachment requests at 15 MiB total, including streamed bodies without `Content-Length`, returning `413`. These limits are per process on the LAN host and are not a substitute for authentication on an untrusted network.
- **Path containment and safe downloads.** Static web files and vendor scripts resolve under `web/` and are checked with `Path.resolve().is_relative_to(allowed_root)`; traversal attempts, null bytes, and symlinks that resolve outside `web/` return `404`. Vendor filenames must match `[A-Za-z0-9._-]+`. New skill folders and `SKILL.md` files must likewise stay inside the resolved skills directory, so a symlinked folder or file cannot write outside it. Attachment IDs and chat artifact indexes reject traversal attempts with `404`, and all download responses reduce filenames to a safe basename before writing `Content-Disposition`.
- **Safe error responses and CORS.** Unhandled exceptions return structured JSON (`{"detail":"Internal server error."}`) with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and the traceback stays in the server log—never in the response. Validation `422` responses keep field locations and messages but strip raw request values and regex contexts so secrets are not echoed. **Backend CORS** allows localhost, LAN addresses (`10.0.0.0/8`, `192.168.0.0/16`, `172.16.0.0/12`, `169.254.0.0/16`), `.local` mDNS hosts, and the optional Tailscale CGNAT range `100.64.0.0/10`. Public websites are rejected so they cannot call `/api/run-python` or change memory. CORS headers are applied to `413`, `429`, and unhandled `500` responses.
- **Web mode uses browser workers, not API keys.** Guest workers run in a local Chromium profile under `browser_profile/` (git-ignored). Saved login sessions are optional local files; delete `browser_profile/<worker>/` to sign out.
- **Provider keys stay on the backend machine.** They live in `~/.proxima/providers.json` with `0600` permissions (folder `0700`). API responses never include raw keys; errors redact echoed keys. The desktop app only receives `has_key`, `key_hint`, and `key_source`.
- **Setup and routing endpoints are desktop mode only.** Onboarding, skills, MCP, routing table reads/writes, provider writes, `/api/rewrite`, and sign-in windows return `403` for web-mode requests. CAD, study, and PPTX routes accept only local targets so these prompts cannot be sent to a cloud provider, including Gemini.
- **AI sign-ins stay local to each device.** `POST /api/providers/{provider}/login` and `POST /api/workers/{id}/login` open a headed browser only for `localhost` / `127.0.0.1` / `::1` callers; any remote LAN request gets `403` with instructions to use **Sign In on This Device**. The desktop app stores sessions in `<AppData>/proxima/sessions/<provider>/webview`, writes only a non-secret status marker to `session.json`, and gives provider login child windows no Tauri capability entries (`windows: ["main"]` only), so remote login pages get no IPC, fs, dialog, or HTTP permissions. **Sign Out** deletes only that local provider session.
- **Remote clients cannot mutate host `.agents/` files.** Onboarding GET/PUT, host skill/MCP POST/PUT routes, and localhost browser login routes require a loopback client and return `403` for LAN clients. Read-only discovery uses `GET /api/skills/library`, `GET /api/skills/library/{name}`, and `GET /api/mcp/library`; the MCP shelf removes `env`, `headers`, and API-key fields entirely, strips URL userinfo/query/fragment, and redacts key-like args so secret values never leave the host.
- **Private desktop skills and MCP.** Local skills live under `<AppData>/proxima/skills/<name>/SKILL.md` and local MCP config in `<AppData>/proxima/mcp.json`; toggles, edits, and deletes touch only that computer. Enabled local skills are sent as `local_skills` on `/api/chat` and capped/truncated by the backend. Link installs accept HTTPS only, block localhost/private/link-local hosts, reject credentials, queries, fragments, traversal segments and non-markdown targets, cap downloads at 512 KB, and revalidate redirects.
- **Website rewriter safety.** `/api/rewrite` accepts only `filename`, `code`, and `instructions` (extra fields return `422`), caps inputs, sanitizes the filename to a basename, and never touches the filesystem. The desktop app only writes after an explicit **Save rewritten…** or **Back up original…** action through a native save dialog. Code and instructions go to the configured desktop AI route, so they can leave the machine when a cloud provider answers; CAD/study/PPTX local-only rules do not apply to this tab.
- **Signed auto-updates.** The Desktop app checks only the HTTPS GitHub Releases `latest.json` endpoint configured in `tauri.conf.json`, verifies downloaded artifacts against the embedded updater public key, and installs only after the user clicks **Update & Restart**. The updater and process permissions (`updater:default`, `updater:allow-check`, `updater:allow-download-and-install`, `process:allow-restart`) are scoped to the `main` window only. Release notes are rendered as plain text, not HTML.
- **No committed secrets or fixed hosts.** Production source files contain no hardcoded API keys or private IP literals; example placeholders use `http://<LAN-IP>:8000`, and `backend/tests/test_security.py` fails if a secret-shaped token or an unapproved hostname is added. Runtime configuration comes from `~/.proxima/` and `backend/.env`.
- **Skills and MCP validation.** Host skill names use lowercase letters, digits, and hyphens; `SKILL.md` is capped at 60,000 characters. Desktop link uploads are capped at 512 KB and saved under sanitized local names with `Path` containment checks. MCP names are restricted, commands must be one line, URLs must be `http(s)://`, and args are strings only. MCP context includes server commands and arguments only; environment values are not injected into prompts.
- Never commit `backend/.env`, `~/.proxima/`, `browser_profile/`, `backend/MEMORY.md`, `.venv/`, or build output; they are covered by `.gitignore`.
- The Python sandbox is for short local snippets, with a 10 s timeout and a temporary working directory. It is not a security boundary for untrusted code.
