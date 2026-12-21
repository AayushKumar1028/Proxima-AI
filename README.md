# Proxima

**Your one-stop shop for everything but AI slop.**

Proxima is a self-hosted, zero-API-key productivity engine that runs on your main machine and serves a private, always-live web app (PWA) plus a lightweight **Tauri v2 desktop client** over **Tailscale**. It pairs persistent browser-based AI automation (with local Ollama fallback) and modular `SKILL.md` playbooks to generate presentations, study packs, 3D-printable CAD models, and rewritten web code.

---

## Features

- **Zero API Keys:** Uses a persistent Playwright Chromium session (`./browser_profile`) to drive web AI directly, with **Ollama** (`llama3.2:3b`) as an automatic offline fallback.
- **PowerPoint Generator (`/api/pptx`):** Turns a topic and slide count into a clean, styled, downloadable `.pptx` deck via `python-pptx`.
- **Study Prep (`/api/study`):** Generates high-yield cheat sheets, active-recall flashcards, and mini practice quizzes as downloadable Markdown.
- **Parametric 3D CAD (`/api/model`):** Compiles `.scad` code into 3D-printable `.stl` files via the OpenSCAD CLI and automatically cleans up temp files.
- **Video & Media Pipeline:** Uses `ffmpeg` for local video assembly and structured prompt playbooks for image/video generation.
- **Two Ways to Connect:**
  - **Live PWA:** Open `http://<your-tailscale-ip>:8000` from any phone or browser.
  - **Tauri v2 Desktop App:** Ultra-light native client with direct local file read/write access for rewriting local website projects and saving `.pptx` / `.stl` / `.md` files straight to disk.

---

## Repository Structure

```text
proxima/
├── backend/              # FastAPI server, Playwright worker, Ollama fallback
├── web/                  # Always-live PWA frontend (HTML/CSS/JS, manifest.json)
├── desktop/              # Tauri v2 desktop client (Rust + vanilla web frontend)
├── .agents/skills/       # Modular SKILL.md playbooks (pptx, study, cad, prompts)
├── proxima.service       # systemd unit for 24/7 background hosting
├── .gitignore            # Protects browser_profile/, .env, and build artifacts
└── README.md
```

---

## Architecture

- **Host (Dell G15 5510):** The sole engine. Runs FastAPI, Playwright (`./browser_profile`), Ollama (`llama3.2:3b`), OpenSCAD, and FFmpeg 24/7 via `systemd`.
- **Clients (ThinkPad L13, Phones, Any Device):** Pure receiving devices connected over **Tailscale** (`<your-tailscale-ip>`). No local AI models, Python, or CLI tools required on clients:
  - **Phones / Browsers:** Access the always-live PWA at `http://<your-tailscale-ip>:8000`.
  - **Desktop (ThinkPad L13):** Runs the lightweight **Tauri v2** client from GitHub Releases for direct local file read/write.
