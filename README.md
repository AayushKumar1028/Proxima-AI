# Proxima

**One calm chat. Decks, study kits, 3D parts, research, and Python — made real.**

Proxima is a self-hosted, zero-API-key productivity engine. It runs on your Dell G15, serves a private PWA over **Tailscale**, and ships a lightweight **Tauri v2 desktop client**. v1.1 replaces the old tool tabs with one unified chat: type a request in plain language (or use a slash command) and Proxima routes it to the right worker while you keep working in other chats.

---

## What is new in v1.1

- **Unified single chat** — one thread, one composer. Slash commands include `/pptx`, `/study`, `/cad`, `/research`, `/python`, `/chat` and aliases such as `/slides`, `/quiz`, `/flashcard`, `/py`. No tool tabs. `+ New chat`, searchable history (rename, delete, persisted in `localStorage`), slash autocomplete, and background jobs that finish in the right thread while you are elsewhere.
- **Smart intent router** — natural language or explicit `/pptx`, `/study`, `/cad`, `/research`, `/python`, `/chat` commands. An Auto / tool pill in the composer can override the route for the next message.
- **Background chat jobs** — `POST /api/chat`, `GET /api/chat/{job_id}`, `POST /api/chat/{job_id}/cancel`, plus artifact downloads. Status cards show a pulsing dot, monospace route badge, live elapsed timer, and a working Stop button.
- **Local Python sandbox** — `POST /api/run-python` runs snippets in a temp directory with a 10 s strict limit, captures stdout/stderr, turns `matplotlib` figures into inline PNGs, and powers a **Run** button on every Python fenced code block next to **Copy**.
- **Persistent memory** — `GET/PUT /api/memory` backed by `backend/MEMORY.md` (copy `backend/MEMORY.example.md`). Edit it in **Settings → Memory**; it is injected into slide, study, CAD, research, and chat prompts. Max 20,000 characters.
- **Art-directed web app** — Syne display type, JetBrains Mono specs, Inter prose, exact dark/light tokens, a restrained Three.js welcome centerpiece served from local `/vendor/three.module.min.js` (works offline), cinematic preloader, HUD readouts (`01 / READY`, latency), hairline scroll progress, magnetic primary buttons, DPR caps, `prefers-reduced-motion` support, and a 2D canvas fallback when WebGL is unavailable.
- **Offline PWA** — service worker cache `proxima-v3` (replaces `proxima-v2`) with a network-first shell, runtime caching for the Three.js vendor fallback, and a clear offline message.
- **Tauri desktop polish** — v1.1.0 metadata, stricter backend URL validation with specific hints, `/api/health` connection probe (manifest fallback for older backends), and Dell G15 + Tailscale troubleshooting steps shown in Settings.
- **Test suite** — 60+ `pytest` + FastAPI `TestClient` tests covering health/CORS, routing, chat jobs, cancellation, Python sandbox, memory, and backwards compatibility.

---

## Features

- **Unified chat interface:** welcome state, starter pills, markdown renderer with copyable code blocks, artifact download cards, study kit view, and Python output panels.
- **Zero API keys:** Proxima drives a persistent Playwright Chromium session (`./browser_profile`) against web AI, with **Ollama (`llama3.2:3b`)** as the offline fallback.
- **PowerPoint decks:** Styled `.pptx` files built in memory with `python-pptx`.
- **Study kits:** Summaries, key points, active-recall flashcards, and mini quizzes, downloadable as Markdown.
- **Parametric 3D CAD:** OpenSCAD source compiled to `.stl`; both files are offered as downloads.
- **Research briefs:** Structured Markdown briefs with a downloadable `.md` copy.
- **Local Python:** Run snippets inline; timed-out scripts return cleanly with `timed_out: true`.
- **Two clients, one backend:** any browser at `http://<tailscale-ip>:8000`, or the Tauri v2 desktop app for native file read/write.

### Routes

| Route | Trigger examples | Slash override | Result |
| --- | --- | --- | --- |
| `pptx` | "slide deck on the water cycle", "make a presentation" | `/pptx` | `.pptx` artifact + summary |
| `study` | "study kit for photosynthesis", "quiz me on cells" | `/study` | Study view + `.md` artifact |
| `model` | "3D printable wall hook", "OpenSCAD part" | `/cad` | `.stl` + `.scad` artifacts |
| `research` | "compare LFP vs sodium-ion batteries" | `/research` | Brief + `.md` artifact |
| `python` | "run Python", or the tool pill set to Python | `/python` | stdout/stderr, exit code, PNG plots |
| `chat` | general questions, coding, math, brainstorming | `/chat` | Direct Markdown reply |

---

## API reference

All routes are served by `backend/server.py`; the frontend always uses relative URLs so it works from `http://localhost:8000` and `http://100.123.97.38:8000`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | `{status, service, version, python, memory}`; version is `1.1.0`. |
| `POST` | `/api/chat` | Body `{message, route?}` (message up to 20,100 chars so `/python` can carry a 20,000-char script; general chat replies use the first 4,000 chars). `route` is one of `auto`, `chat`, `pptx`, `study`, `model`, `research`, `python`. Returns HTTP 202 with a job (`job_id`, `route`, `status`, `elapsed_ms`, `result`, `artifacts`, `error`). A known slash command with no body (for example `/pptx`) returns 422; unknown `/words` are treated as normal chat text. |
| `GET` | `/api/chat/{job_id}` | Poll job status: `queued`, `running`, `done`, `error`, or `cancelled`. |
| `POST` | `/api/chat/{job_id}/cancel` | Request cancellation; marks the job `cancelled`. |
| `GET` | `/api/chat/{job_id}/artifacts/{index}` | Download an artifact (`.pptx`, `.stl`, `.scad`, `.md`, `.py`). |
| `POST` | `/api/run-python` | Body `{code, timeout?}` (`timeout` 1–10 s, default 10). Returns `{stdout, stderr, exit_code, timed_out, duration_ms, images, truncated}`. |
| `GET` | `/api/memory` | Read `backend/MEMORY.md`; returns `{content, exists, path, updated_at, max_length}`. |
| `PUT` | `/api/memory` | Body `{content}` (max 20,000 chars). Atomic write to `backend/MEMORY.md`. |
| `POST` | `/api/pptx`, `/api/study`, `/api/model`, `/api/research` | Existing v1.0 workers, unchanged and still supported. |
| `GET` | `/api/research/{id}` | Existing research retrieval endpoint. |
| `GET` | `/vendor/three.module.min.js` | Local Three.js 0.170.0 module for the welcome scene. |

Job lifecycle example:

```bash
curl -s -X POST http://127.0.0.1:8000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"message":"compare LFP vs sodium-ion home batteries"}'
# => {"job_id":"...","route":"research","status":"queued",...}

curl -s http://127.0.0.1:8000/api/chat/<job_id>
curl -s -X POST http://127.0.0.1:8000/api/chat/<job_id>/cancel
```

Python sandbox notes: snippets run with `-I -B` in a fresh temporary working directory with its own `HOME` and `MPLCONFIGDIR`, and are killed after the timeout. `plt.show()` is hooked so matplotlib figures are returned as base64 PNGs. This is a local convenience sandbox, not a hardened security boundary — do not run untrusted hostile code.

Memory notes: `backend/MEMORY.md` is git-ignored and stays on the host. The prompt injection block is capped at 6,000 characters. Copy the example to start:

```bash
cp backend/MEMORY.example.md backend/MEMORY.md
```

---

## Stack and repository layout

- **Backend:** Python 3.11+, FastAPI, Uvicorn, Playwright Chromium, python-pptx, httpx, python-dotenv, optional matplotlib for plots. OpenSCAD and FFmpeg are system packages.
- **Web:** a single hand-built `web/index.html` (no build step) served by FastAPI, local Three.js vendor, `manifest.json`, icons, and `sw.js` (cache `proxima-v3`).
- **Desktop:** Tauri v2 (Rust) + vanilla ES modules, built with Vite.

```text
my-ai-studio/
├── backend/
│   ├── server.py              # FastAPI app: chat jobs, router, sandbox, memory, legacy workers
│   ├── browser_ai.py          # Playwright + Ollama fallback
│   ├── MEMORY.example.md      # Copy to MEMORY.md (git-ignored)
│   ├── requirements.txt       # Runtime packages
│   ├── requirements-dev.txt   # Runtime + pytest
│   ├── .env.example           # Optional worker settings
│   └── tests/                 # pytest + TestClient suite (mocked AI worker)
├── web/
│   ├── index.html             # Unified chat PWA
│   ├── sw.js                  # Service worker (proxima-v3)
│   └── vendor/three.module.min.js
├── desktop/                   # Tauri v2 client (v1.1.0)
├── .github/workflows/release.yml
├── .agents/skills/            # Modular SKILL.md playbooks
├── proxima.service            # systemd unit for the Dell G15
└── README.md
```

---

## Run on the Dell G15

The Dell G15 is the engine. Clients (phones, ThinkPad, any browser) only need Tailscale and the URL.

```bash
cd ~/Projects/my-ai-studio
git pull origin main

# 1. Python environment
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements-dev.txt
python -m playwright install chromium        # browser worker
# System packages (once): sudo apt install openscad ffmpeg

# 2. Optional fresh start for memory
[ -f backend/MEMORY.md ] || cp backend/MEMORY.example.md backend/MEMORY.md

# 3. Start the backend
# Option A: systemd (installed from proxima.service)
sudo systemctl restart proxima
# Option B: foreground, from the backend folder
cd backend && python -m uvicorn server:app --host 0.0.0.0 --port 8000

# 4. Verify
curl -s http://100.123.97.38:8000/api/health
```

Open `http://100.123.97.38:8000` (Tailscale IP from `tailscale ip -4`; use `http://localhost:8000` on the Dell G15 itself). If the Tailscale IP changes, update the URL in the desktop app's Settings and in any bookmarks. To refresh the PWA after an upgrade, hard-reload once; the `proxima-v3` service worker replaces the old cache.

If the web worker needs a fresh web-AI login, run `python backend/login_gemini.py` locally on the Dell G15. Without a login, Ollama (`llama3.2:3b`) is used as fallback.

### Environment variables (`backend/.env`)

`.env` is optional and git-ignored. See `backend/.env.example`: browser profile/headless settings, Gemini URL, response timeout, Ollama URL/model/timeout, OpenSCAD binary/timeout. Memory lives in `backend/MEMORY.md`, not in `.env`.

---

## Tests

```bash
pip install -r backend/requirements-dev.txt
python -m pytest backend/tests -q
```

The suite uses FastAPI `TestClient` with the browser worker mocked, so it runs without Chromium, Ollama, or OpenSCAD. The matplotlib plot test skips automatically when matplotlib is not installed. Coverage: health/CORS/static/vendor, intent router (natural language and slash commands), `/api/chat` job lifecycle, artifact downloads and cancellation, `/api/run-python` (stdout, errors, timeout, PNG extraction), `/api/memory` read/write and limits, and backwards compatibility for `/api/pptx`, `/api/study`, `/api/model`, `/api/research`, and `/api/research/{id}`.

---

## Desktop client (Tauri v2)

```bash
cd desktop
npm ci
npm run check:js
npm run tauri dev      # local development
npm run tauri build    # package for this OS
```

The desktop client points at `http://100.123.97.38:8000` by default. Settings validates the URL (scheme, host, credentials, query/hash) and **Test connection** probes `/api/health` (with a `/manifest.json` fallback for older backends). When the backend is unreachable, Settings lists the exact fixes: check Tailscale on this device, run `sudo systemctl start proxima` on the Dell G15, and confirm the IP with `tailscale ip -4` on port 8000.

### Tagging a `v1.1.0` Windows installer release

The GitHub Actions workflow `.github/workflows/release.yml` runs on any pushed `v*` tag and builds a **Windows NSIS installer** (`Proxima_1.1.0_x64-setup.exe`) plus Linux AppImage and `.deb` packages through `tauri-action`, publishing them to a GitHub Release named `Proxima v1.1.0`.

1. Confirm the version is `1.1.0` in `desktop/package.json`, `desktop/package-lock.json`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml`, and `desktop/src-tauri/Cargo.lock` (already set in this commit).
2. Make sure `main` is pushed and CI is green.
3. Create and push the tag:

```bash
git tag -a v1.1.0 -m "Proxima v1.1.0"
git push origin v1.1.0
```

4. Open **GitHub → Actions → Release Proxima Desktop** and wait for both matrix jobs. The Windows job uploads `Proxima_1.1.0_x64-setup.exe` to the `v1.1.0` release; download it on the ThinkPad and install.
5. To re-run after a fix, delete the tag and release on GitHub, then re-tag the new commit with the same version.

If no tag is pushed, the desktop app can still be built locally on Windows with `npm run tauri build -- --bundles nsis` inside `desktop/`.

---

## Security notes

- Never commit `backend/.env`, `browser_profile/`, `backend/MEMORY.md`, `.venv/`, or build output; they are covered by `.gitignore`.
- Proxima is designed for a private Tailscale network. Do not expose port 8000 to the public internet without your own authentication proxy.
- Backend CORS is limited to localhost (`localhost`, `127.0.0.1`, `[::1]`) and Tailscale `100.64.0.0/10` origins. Same-origin PWA requests do not need CORS; other websites are rejected so they cannot call `/api/run-python` or change memory.
- The Python sandbox is for short local snippets, with a 10 s timeout and a temporary working directory. It is not a security boundary for untrusted code.
