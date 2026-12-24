# Changelog

All notable changes to Proxima are recorded here. Proxima v1.4.0 unifies the Desktop (Tauri v2), Web, and backend releases under version `1.4.0`.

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
