# Proxima

**One calm chat. Decks, study kits, 3D parts, research, and Python — made real.**

Proxima is a self-hosted productivity engine with two clear modes:

- **Web mode** — local **Ollama only**. Every AI request goes to your own Ollama model. No cloud provider is called. `AGENTS.md`, the matching `.agents/skills/<skill>/SKILL.md` playbook, the MCP server list from `.agents/mcp.json`, and `MEMORY.md` join the system prompt automatically.
- **Desktop mode** — **multi-AI router + mandatory Ollama QA pass**. The Tauri v2 app enables cloud providers (Gemini, OpenAI, Claude, Perplexity, Grok, GitHub / Copilot) in **Settings → Providers / Setup**. Requests route by task type, then local Ollama reviews and rewrites the draft before you see it.

The web app keeps the v1.1 single-chat UI: one thread, one composer, slash commands, background jobs, matte dark/light design tokens, terracotta accent `#D97757`, the Three.js welcome state, and copyable/runnable code blocks. Version stays `1.1.0`.

---

## What is new

- **Web vs. desktop mode** — every request resolves a mode from the `X-Proxima-Mode: web|desktop` header (default `web`, or `PROXIMA_DEFAULT_MODE`) or an explicit `mode` body field. The web app sends `X-Proxima-Mode: web` on every API call, so browser traffic stays Ollama-only even when the backend default is `desktop`. `GET /api/mode` reports the current mode and capabilities.
- **Web mode is Ollama only** — `local_ai.py` replaces the old Playwright Gemini browser worker. `browser_ai.py` stays as a thin compatibility shim. Playwright and `login_gemini.py` are removed. The Ollama model is configurable in **Settings → Local AI** (for example `llama3.1:8b` or `qwen2.5-coder:7b`).
- **Automatic context injection** — `ai_context.py` builds the system prompt from the core `AGENTS.md` rules (without the long skills index), the best matching skill playbook, configured MCP server definitions, and `backend/MEMORY.md`.
- **Desktop Providers / Setup tab** — six providers (Gemini, OpenAI, Claude, Perplexity, Grok, GitHub / Copilot) with an enable toggle, model field, API key field or local CLI/session mode for Copilot, a **Test connection** button, and a status dot per provider.
- **Multi-provider orchestrator** — `POST /api/orchestrate` (and desktop `/api/chat` plus the legacy AI endpoints) balances across enabled providers by task type:
  - **Research** → Perplexity first, then Gemini, OpenAI, Grok, Claude, Copilot.
  - **Code & CAD** → Claude or Copilot first, then OpenAI, Gemini, Grok, Perplexity.
  - **General reasoning & drafting** → Gemini, OpenAI, or Grok first, then Claude, Copilot, Perplexity.
  - The least-used provider in the best pool wins; a failed provider falls back to the next. With no provider enabled (or all failing), local Ollama answers alone.
- **Mandatory Ollama QA / rewrite pass** — after a cloud draft, local Ollama checks accuracy, formatting, code cleanliness, and adherence to `AGENTS.md`, the skill playbook, MCP context, and memory, then rewrites what needs improvement. Structured routes (`/api/pptx`, `/api/study`, `/api/model`, and chat routes for them) validate the QA rewrite and keep the cloud draft (`kept_draft`) if the rewrite breaks the required shape.
- **Provider badge + draft comparison** — chat, research, study, and file cards show a badge such as `CLAUDE + OLLAMA QA`, `PERPLEXITY + OLLAMA QA`, `OPENAI + OLLAMA QA UNAVAILABLE`, `OLLAMA` (local only), or `OLLAMA FALLBACK`. The polished final answer shows by default; a collapsible **Original draft vs. Ollama QA notes** panel shows the cloud draft and the QA notes.
- **Safe local provider storage** — keys live on the backend machine in `~/.proxima/providers.json` with owner-only permissions (`0600`). The API never returns raw keys, only `has_key`, `key_hint`, and `key_source`. Provider endpoints require desktop mode.
- **Test suite** — 101 `pytest` + FastAPI `TestClient` tests, including web-mode isolation, provider config validation and secret redaction, orchestrator routing/fallback, and the Ollama QA pass.

---

## Features

- **Unified chat interface:** welcome state, starter pills, markdown renderer with copyable code blocks, artifact download cards, study kit view, and Python output panels.
- **Zero keys in web mode:** all AI work goes to local Ollama (`/api/generate`). Default model `llama3.2:3b`, changeable in **Settings → Local AI**.
- **PowerPoint decks:** styled `.pptx` files built in memory with `python-pptx`.
- **Study kits:** summaries, key points, active-recall flashcards, and mini quizzes, downloadable as Markdown.
- **Parametric 3D CAD:** OpenSCAD source compiled to `.stl`; both files are offered as downloads.
- **Research briefs:** structured Markdown briefs with a downloadable `.md` copy.
- **Local Python:** run snippets inline; timed-out scripts return cleanly with `timed_out: true`.
- **Persistent memory:** `GET/PUT /api/memory` backed by `backend/MEMORY.md`, injected into every AI prompt.
- **Two clients, one backend:** any browser at `http://<tailscale-ip>:8000`, or the Tauri v2 desktop app for native file read/write and provider setup.

### Routes

| Route | Trigger examples | Slash override | Result |
| --- | --- | --- | --- |
| `pptx` | "slide deck on the water cycle", "make a presentation" | `/pptx` | `.pptx` artifact + summary |
| `study` | "study kit for photosynthesis", "quiz me on cells" | `/study` | Study view + `.md` artifact |
| `model` | "3D printable wall hook", "OpenSCAD part" | `/cad` | `.stl` + `.scad` artifacts |
| `research` | "compare LFP vs sodium-ion batteries" | `/research` | Brief + `.md` artifact |
| `python` | "run Python", or the tool pill set to Python | `/python` | stdout/stderr, exit code, PNG plots |
| `chat` | general questions, coding, math, brainstorming | `/chat` | Direct Markdown reply |

### Desktop badges

| Badge | Meaning |
| --- | --- |
| `CLAUDE + OLLAMA QA` (or another provider) | Cloud draft, then Ollama QA reviewed or rewrote it. `qa.status` is `ok` or `kept_draft`. |
| `<PROVIDER> + OLLAMA QA UNAVAILABLE` | Cloud draft answered, Ollama QA failed. The original draft is the final answer. |
| `OLLAMA` | No cloud provider answered. Local Ollama answered directly. |
| `OLLAMA FALLBACK` | Every enabled cloud provider failed. Local Ollama answered instead. |
| `SANDBOX` / `TEMPLATE` | Local Python run or the OpenSCAD dimensions template. |

---

## API reference

All routes are served by `backend/server.py`; the frontend always uses relative URLs so it works from `http://localhost:8000` and `http://100.123.97.38:8000`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | `{status, service, version, mode, python, memory}`; version is `1.1.0`. |
| `GET` | `/api/mode` | Current mode, default mode, mode header name, and capability summary. |
| `GET` | `/api/ollama` | Local Ollama status: `{url, model, source, default_model, reachable, models, num_ctx, timeout, error}`. |
| `PUT` | `/api/ollama` | Body `{model}`. Validates the model name and saves it to `~/.proxima/settings.json`. |
| `GET` | `/api/providers` | Desktop mode only (403 in web mode). Public provider config with masked keys and routing pools. |
| `PUT` | `/api/providers/{id}` | Desktop mode only. Body `{enabled?, auth?, api_key?, model?, cli_path?, clear_key?}`; unknown fields are rejected (422). Enabling an API-key provider without a key returns 422. |
| `POST` | `/api/providers/{id}/test` | Desktop mode only. Saves the test result (`last_test`) and returns `{id, ok, status, message, latency_ms, checked_at, provider, config}` with secrets redacted. |
| `POST` | `/api/orchestrate` | Body `{message, route?, task_type?, skill?, mode?}`. In web mode: local Ollama only, `qa.status = "skipped"`. In desktop mode: cloud draft + mandatory Ollama QA. Returns `{id, mode, task_type, provider, model, badge, draft, final, qa, attempted, fallback, elapsed_ms}`. |
| `GET` | `/api/chat/{job_id}` | Poll job status: `queued`, `running`, `done`, `error`, or `cancelled`. Desktop jobs include the badge and, in `result`, `draft` and `qa`. |
| `POST` | `/api/chat` | Body `{message, route?, mode?}`. Web mode calls local Ollama only; desktop mode uses the orchestrator and marks `mode: "desktop"`. |
| `POST` | `/api/chat/{job_id}/cancel` | Request cancellation; marks the job `cancelled`. |
| `GET` | `/api/chat/{job_id}/artifacts/{index}` | Download an artifact (`.pptx`, `.stl`, `.scad`, `.md`, `.py`). |
| `POST` | `/api/run-python` | Body `{code, timeout?}` (`timeout` 1–10 s, default 10). Returns `{stdout, stderr, exit_code, timed_out, duration_ms, images, truncated}`. |
| `GET` | `/api/memory` | Read `backend/MEMORY.md`; returns `{content, exists, path, updated_at, max_length}`. |
| `PUT` | `/api/memory` | Body `{content}` (max 20,000 chars). Atomic write to `backend/MEMORY.md`. |
| `POST` | `/api/pptx`, `/api/study`, `/api/model`, `/api/research` | Existing workers, now mode-aware: web mode uses Ollama; desktop mode uses the orchestrator plus Ollama QA. Attachment responses add `X-Proxima-Badge`. |
| `GET` | `/api/research/{id}` | Existing research retrieval endpoint (includes `provider`, `badge`, `mode`). |
| `GET` | `/vendor/three.module.min.js` | Local Three.js 0.170.0 module for the welcome scene. |

Job lifecycle example:

```bash
curl -s -X POST http://127.0.0.1:8000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"message":"compare LFP vs sodium-ion home batteries"}'
# => {"job_id":"...","route":"research","status":"queued","mode":"web",...}

curl -s http://127.0.0.1:8000/api/chat/<job_id>

# Desktop mode: provider list and an orchestrated request
curl -s http://127.0.0.1:8000/api/providers -H 'X-Proxima-Mode: desktop'
curl -s -X POST http://127.0.0.1:8000/api/orchestrate \
  -H 'Content-Type: application/json' -H 'X-Proxima-Mode: desktop' \
  -d '{"message":"Write a Python function to reverse a list."}'
```

Python sandbox notes: snippets run with `-I -B` in a fresh temporary working directory with its own `HOME` and `MPLCONFIGDIR`, and are killed after the timeout. `plt.show()` is hooked so matplotlib figures are returned as base64 PNGs. This is a local convenience sandbox, not a hardened security boundary — do not run untrusted hostile code.

Memory notes: `backend/MEMORY.md` is git-ignored and stays on the host. The prompt injection block is capped at 6,000 characters. Copy the example to start:

```bash
cp backend/MEMORY.example.md backend/MEMORY.md
```

---

## Stack and repository layout

- **Backend:** Python 3.11+, FastAPI, Uvicorn, python-pptx, httpx, python-dotenv, optional matplotlib for plots. Local Ollama serves web mode and the desktop QA pass; no browser automation.
- **Web:** a single hand-built `web/index.html` (no build step) served by FastAPI, local Three.js vendor, `manifest.json`, icons, and `sw.js` (cache `proxima-v4`).
- **Desktop:** Tauri v2 (Rust) + vanilla ES modules, built with Vite.

```text
my-ai-studio/
├── backend/
│   ├── server.py              # FastAPI app: modes, chat jobs, router, sandbox, memory, providers, orchestrate
│   ├── local_ai.py            # Local Ollama worker and ~/.proxima/settings.json
│   ├── ai_context.py          # AGENTS.md core + skill playbook + MCP context + memory system prompt
│   ├── providers.py           # Six cloud providers, ~/.proxima/providers.json (0600), test + redaction
│   ├── orchestrator.py        # Balanced routing, fallback chain, mandatory Ollama QA pass
│   ├── browser_ai.py          # Compatibility shim that re-exports local_ai
│   ├── MEMORY.example.md      # Copy to MEMORY.md (git-ignored)
│   ├── requirements.txt       # Runtime packages
│   ├── requirements-dev.txt   # Runtime + pytest
│   ├── .env.example           # Optional settings
│   └── tests/                 # pytest + TestClient suite (mocked AI workers)
├── web/
│   ├── index.html             # Unified chat PWA
│   ├── sw.js                  # Service worker (proxima-v4)
│   └── vendor/three.module.min.js
├── desktop/                   # Tauri v2 client (v1.1.0)
├── .github/workflows/release.yml
├── .agents/skills/            # Modular SKILL.md playbooks
├── .agents/mcp.json           # MCP server definitions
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
# System packages (once): sudo apt install openscad ffmpeg

# 2. Local Ollama (web mode + desktop QA pass)
ollama serve
ollama pull llama3.2:3b

# 3. Optional fresh start for memory
[ -f backend/MEMORY.md ] || cp backend/MEMORY.example.md backend/MEMORY.md

# 4. Start the backend
# Option A: systemd (installed from proxima.service)
sudo systemctl restart proxima
# Option B: foreground, from the backend folder
cd backend && python -m uvicorn server:app --host 0.0.0.0 --port 8000

# 5. Verify
curl -s http://100.123.97.38:8000/api/health
```

Open `http://100.123.97.38:8000` (Tailscale IP from `tailscale ip -4`; use `http://localhost:8000` on the Dell G15 itself). Pick the Ollama model in **Settings → Local AI**. To refresh the PWA after an upgrade, hard-reload once; the `proxima-v4` service worker replaces the old cache.

Web mode is the default. To make desktop mode the default for non-browser clients, set `PROXIMA_DEFAULT_MODE=desktop` in `backend/.env`. The desktop app always sends `X-Proxima-Mode: desktop`, and the web app always sends `X-Proxima-Mode: web`, so the env default never moves browser traffic to cloud providers.

### Environment variables (`backend/.env`)

`.env` is optional and git-ignored. See `backend/.env.example`: default mode, Ollama URL/model/timeout/context size, optional settings/provider file paths, optional provider env keys, and OpenSCAD binary/timeout. Memory lives in `backend/MEMORY.md`, not in `.env`. Saved Ollama settings and provider keys live in `~/.proxima/` and are never committed.

---

## Tests

```bash
pip install -r backend/requirements-dev.txt
python -m pytest backend/tests -q
```

The suite uses FastAPI `TestClient` with AI workers mocked, so it runs without Ollama, OpenSCAD, or network access. The matplotlib plot test skips automatically when matplotlib is not installed. Coverage: health/CORS/static/vendor, intent router, `/api/chat` job lifecycle, artifacts and cancellation, Python sandbox, memory, backwards compatibility, **web mode local-only isolation** (cloud clients raise if touched), **provider config validation and secret redaction**, **orchestrator routing, balancing, fallback, and the Ollama QA pass** (ok, unchanged, unavailable, kept draft).

---

## Desktop client (Tauri v2)

```bash
cd desktop
npm ci
npm run check:js
npm run tauri dev      # local development
npm run tauri build    # package for this OS
```

The desktop client points at `http://100.123.97.38:8000` by default. Settings has two tabs:

- **Connection** — validates the URL (scheme, host, credentials, query/hash) and **Test connection** probes `/api/health`. When the backend is unreachable, it lists the exact fixes: check Tailscale on this device, run `sudo systemctl start proxima` on the Dell G15, and confirm the IP with `tailscale ip -4` on port 8000.
- **Providers / Setup** — enable and configure Gemini, OpenAI, Claude, Perplexity, Grok, and GitHub / Copilot. Copilot supports API key mode (fine-grained token with Copilot Requests permission) or the local `copilot` CLI session. Each card has **Save**, **Test connection**, and a status dot; saved keys show only a hint and a **Remove key** button. Routing pools are listed next to the cards.

### Tagging a `v1.1.0` Windows installer release

The GitHub Actions workflow `.github/workflows/release.yml` runs on any pushed `v*` tag and builds a **Windows NSIS installer** (`Proxima_1.1.0_x64-setup.exe`) plus Linux AppImage and `.deb` packages through `tauri-action`, publishing them to a GitHub Release named `Proxima v1.1.0`.

1. Confirm the version is `1.1.0` in `desktop/package.json`, `desktop/package-lock.json`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml`, and `desktop/src-tauri/Cargo.lock` (already set).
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

- **Web mode never calls a cloud provider.** `/api/chat`, `/api/orchestrate`, and the legacy AI endpoints send every prompt to local Ollama (`/api/generate`) only. Provider endpoints return `403` unless the request is in desktop mode.
- **Provider keys stay on the backend machine.** They live in `~/.proxima/providers.json` with `0600` permissions (folder `0700`). API responses never include raw keys; errors redact echoed keys. The desktop app only receives `has_key`, `key_hint`, and `key_source`.
- Never commit `backend/.env`, `~/.proxima/`, `browser_profile/`, `backend/MEMORY.md`, `.venv/`, or build output; they are covered by `.gitignore`.
- Proxima is designed for a private Tailscale network. Do not expose port 8000 to the public internet without your own authentication proxy.
- Backend CORS is limited to localhost (`localhost`, `127.0.0.1`, `[::1]`) and Tailscale `100.64.0.0/10` origins. Same-origin PWA requests do not need CORS; other websites are rejected so they cannot call `/api/run-python` or change memory.
- MCP context includes server commands and arguments only; environment values are not injected into prompts.
- The Python sandbox is for short local snippets, with a 10 s timeout and a temporary working directory. It is not a security boundary for untrusted code.
