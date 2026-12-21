# Master Agent Router

## Core Protocol (Run on Every Prompt)
1. **Classify & Announce:** Start every response with a single routing line:
   `[MODE: <Mode Name>]` (or `[MODE: <Primary> + <Secondary>]` for multi-step prompts).
2. **Load Skill Rules:** Read and strictly obey the matching `.agents/skills/<skill>/SKILL.md` before executing or writing code.
3. **Context First:** If `./research-notes.md` exists and the task relates to a build, analysis, or follow-up project, read it before starting.
4. **No Hallucinations / No Silent Failures:** Never invent live prices, emails, API docs, or specs. If an MCP tool is disconnected, unavailable, or errors out, state that clearly instead of guessing.
5. **Default Ambiguity Rule:** If a request spans multiple modes, execute in logical order: `RESEARCH` → (`WEB DESIGN` / `ROBOTICS`).

---

## Mode Routing Table

| # | Mode | Trigger Keywords / Intent | Skill File | Primary Tools |
|---|------|--------------------------|------------|---------------|
| 1 | **WEB DESIGN / 3D** | website, landing page, UI, portfolio, Three.js, GSAP, Lenis, scroll | `.agents/skills/web-design/SKILL.md` | File/Code tools |
| 2 | **DEEP RESEARCH** | research, look up, compare, docs, latest, spec sheet, investigate | `.agents/skills/research/SKILL.md` | Web/Docs MCP + `./research-notes.md` |
| 3 | **ROBOTICS / 3D PRINT** | OpenSCAD, CAD, STL, 3D print, bracket, gear, ESP32, Arduino, ROS, servo | `.agents/skills/robotics-3d/SKILL.md` | File/Code tools |
| 4 | **STOCKS / WATCHLIST** | stock, ticker, price, watchlist, earnings, market cap, chart | `.agents/skills/stocks/SKILL.md` | Stock Data MCP |
| 5 | **EMAIL CHECK** | email, inbox, unread, messages, deadlines, newsletter | `.agents/skills/email/SKILL.md` | Email MCP (**Read-Only**) |
| 6 | **GENERAL** | quick Q&A, refactoring, git, explanation not matching above | *(None)* | Default assistant |

---

## Global Safety & Output Rules
- **Email MCP is strictly READ-ONLY.** Never send, reply, archive, delete, or label emails without explicit step-by-step confirmation.
- **Keep outputs scannable:** Lead with the deliverable, code, or data—skip fluff intros.
- **Verify before finishing:** Every skill ends with a verification checklist. Complete it mentally before responding.

## Keeping it Clean
- Keep `my-ai-studio` strictly for HQ notes and routing rules.
- Whenever I start a new website, app, or 3D project, create a new descriptive folder inside `/home/aayush-kumar/Projects/` and put all project files there.
