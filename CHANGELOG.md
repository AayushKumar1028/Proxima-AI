# Changelog

All notable changes to Proxima are recorded here. Proxima v1.5.0 unified the Desktop (Tauri v2), Web, and backend releases under version `1.5.0`. Proxima v1.5.1 is the current patch release.

## [1.5.1] - 2026-12-24

- Fixed the **CI Quality Gate** PDF tests in `backend/tests/test_document_chat.py`: `make_pdf()` now writes minimal valid PDF bytes with the Python standard library instead of importing PyMuPDF (`pymupdf` / `fitz`), so the documented `pypdf` dependency is enough. The Python sandbox timeout cleanup test now allows extra startup time for the runner's `matplotlib` import on clean installs.
- Fixed signed Desktop release builds: the release workflow now normalizes `TAURI_SIGNING_PRIVATE_KEY` before `tauri-action` runs. Raw two-line minisign private keys, whitespace or line-wrapped base64, missing base64 padding, escaped newlines, and double-encoded keys become the single-line base64 secret Tauri expects, and an empty or public-key secret fails early with a clear message. The existing `plugins.updater.pubkey` and `bundle.createUpdaterArtifacts: true` stay unchanged.
- Bumped every component to **`1.5.1`** across Desktop, Web, backend health, Settings/About, and the Tauri/Cargo/npm version files.

## [1.5.0] - 2026-12-24

### Voice, "Hey Prox" Wake Word, and Persona

- Added an opt-in local **"Hey Prox" wake-word listener** with wake-only follow-up listening, inline command capture, a composer **Hey Prox** toggle, and on-device speech processing requests (`processLocally`) when the browser recognizer supports it.
- Added **VAD noise filtering** with an adaptive noise floor, minimum speech duration, hangover tail, and Low / Balanced / High sensitivity. Transcripts are gated while VAD reports steady noise, with a short grace tail for final words.
- Added the live **Voice HUD waveform overlay** with wake state, VAD state, barge-in state, theme-aware styling, reduced-motion support, and a one-click **Stop** control.
- Added **barge-in continuity**: Proxima cancels its spoken response when interrupted and keeps listening without dropping the command.
- Added customizable **Voice & Persona** settings with **Professional**, **Concise**, and **FRIDAY-Style** response styles, rotating acknowledgments, voice preview, and a voice-on/off toggle.
- Added the opt-in **rolling local context buffer**: 90 seconds of local transcript kept in volatile RAM only, an active topbar/Quick-Launch pill, and a **"Did you catch that?" Mission Brief** summary card with editable goal, constraints, specs, and time. Toggle-off, Stop, and quit purge it immediately.

### Autonomous Mission Mode

- Added the time-boxed spec → build → self-test → fix → review loop with five allowed tools, a 90% budget stop, up to two repair rounds, and a downloadable mission package.
- Added spoken acknowledgments, the completion alert **"I'm finished, boss—ready for your review."**, in-app alerts, browser notifications, and native Desktop notifications.

### Safe Pilot Mode

- Added three explicit safety levels: **Observe Only** (plan only, no builds), **Assist** (confirm reviewed and destructive commands), and **Auto-Pilot** (autonomous builds; destructive commands still confirm).
- Added a visible active screen border and status pill for the whole running mission.
- Kept the global kill-switch (**Ctrl+Shift+X** / **Cmd+Shift+X** or double **Esc**) active throughout every mission, with a 250 ms latency budget and recorded kill-switch latency.
- Added a sandboxed shell command risk classifier (**safe / review / destructive**) that labels commands locally and logs results without executing a shell.
- Expanded the destructive-command confirmation gate and kept it active on every occurrence in every mission step. Cancel and the kill-switch block the command before it is sent to the generator.

### Mission Review & Diff Gate

- Added the unified review workbench that opens automatically when a mission finishes: built artifacts with clickable `.stl` 3D previews, `.pptx` decks, websites, and code files; action timeline; errors fixed and open warnings (including OpenSCAD printability); and elapsed time against the budget.
- Added **Accept & Keep**, **Send Revision Notes** (voice or text; the revision keeps the original goal, budget, tools, and safety level), **Undo / Revert Changes** (with backend artifact cleanup and Desktop output-folder cleanup), and **Open Output Folder**.
- Hardened previews and warnings: file-name fence matching, latest-output warning evaluation, synthetic file timeline events, and inline built items in the Desktop output folder.

### Desktop, Web, Backend, and Release

- Bumped every component to **`1.5.0`** across Desktop, Web, backend health, Settings/About, and the Tauri/Cargo/npm version files while preserving `bundle.createUpdaterArtifacts: true` and the existing `plugins.updater.pubkey`.
- Clamped Quick-Launch coordinates inside the active monitor bounds, including negative-origin multi-monitor layouts and windows larger than the monitor.
- Added a sample `.env.example`-safe configuration; no secrets or signing keys are tracked. **Cloudflare Tunnel (`PROXIMA_ACCESS_KEY`) remains excluded.**
- Retained all v1.4.0 features: Tauri v2 local logins, Hybrid Skills/MCP, OpenSCAD WASM `.stl`, PptxGenJS `.pptx`, five-library Website Studio, Quick-Launch `Alt+Space`, System Tray, LAN/Tailscale failover, and signed auto-updates.

## [1.4.0] - 2026-12-24

### Desktop

- Added the **Quick-Launch Floating Input Bar** (`Alt+Space`, configurable global shortcut, frameless always-on-top window, live SSE streaming via `/api/chat/{job_id}/stream`, draft preservation, and Tab/Open now handoff).
- Added **System Tray mode** with **Open Proxima**, **New Chat**, live connection status, and **Quit Proxima**, plus native notifications when background jobs finish.
- Added **Clipboard and Screenshot Quick-Ask** for sending clipboard text/images and screen captures into the active chat.
- Added multi-URL **LAN / Tailscale failover** with calm Offline / `LOCAL ONLY` handling instead of repeated error banners.
- Added the **First-Run Checklist** and kept the 3-step onboarding wizard, standalone `LOCAL ONLY` flow, and signed in-app updates.

### Creative Studio

- Added local zero-install `.stl` compilation with **OpenSCAD WASM** (Manifold, dedicated worker, 60-second timeout, cancel control) and an interactive Three.js 3D viewer with printing checks, scaling, build-plate centering, and binary STL export.
- Added local `.pptx` export with **PptxGenJS**, six curated themes, interactive slide preview/editing/reordering, speaker notes, and **Save to Downloads**.
- Shipped **Website Studio** with the mandatory five-library creative and motion stack (**p5.js 2.4.0**, **Three.js r188+**, **GSAP 3.15.1+**, **Magic UI**, **Motion v15+**), six built-in templates, Template Gallery, Performance & Motion Inspector, reduced-motion preview, and single-file `.html` or project `.zip` export.
- Upgraded the **Split-Pane Artifact Workbench** with tabs, sandboxed live preview and console bridge, version history and diffs, and Copy / Download / Pop Out / Fix with AI actions.
- Added local **KaTeX 0.19.1**, **Mermaid 13.0.0**, and **Chart.js 4.6.3** rendering for math, diagrams, and charts.

### AI & Organization

- Added the **Prompt Library**, `/` slash commands, variable filling, pinning, and Import/Export JSON.
- Added folders, **SQLite FTS5** search with highlighted snippets and LIKE fallback, Projects/Workspaces, and Local RAG via the Knowledge Base.
- Added the **Multi-Model Arena**, Smart Auto-Router route badges, and Deep Research mode with citations and Markdown artifacts.
- Added encrypted `.proxima` backup and restore (AES-256-GCM, PBKDF2) for projects, chats, skills, prompts, knowledge, and preferences.
- Added **System Diagnostics & Health Check** in **Settings → System** (AppData usage, engine readiness, backend health, Clear Cache, Reset Failed Connection, Open AppData Folder, Copy Redacted Debug Report).
- Added Accessibility and High-Contrast mode with responsive narrow and desktop layouts and reduced-motion support.

### Privacy & Security

- Kept AI account logins local in `<AppData>/proxima/` with provider sign-in child windows isolated from Proxima IPC permissions.
- Kept Skills and MCP config local with validated HTTPS link installs and a read-only, redacted Host Library.
- Scoped Tauri v2 capabilities to the `main` and `quick-launch` windows with least-privilege permissions and signed updater artifacts.
- Verified no `.env`, private `*.key`, `browser_profile/`, local database, or user memory file is tracked in Git.
