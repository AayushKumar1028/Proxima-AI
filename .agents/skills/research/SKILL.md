---
name: research
description: Conducts structured, source-backed web and documentation research and persists findings to ./research-notes.md for downstream tasks.
---

# Deep Research Rules

## 1. Execution Workflow
1. **Check existing notes first:** Read `./research-notes.md` if it exists so you don't duplicate work.
2. **Query connected MCP tools:** Always verify current versions, APIs, specs, pricing, and breaking changes via web/docs MCP tools—never rely on stale training memory.
3. **Prefer primary sources:** Official docs, GitHub releases, datasheets, and manufacturer specs override blogs or forum guesses.
4. **Update `./research-notes.md`:** Write or append findings in a clean, timestamped format so coding and CAD agents can reuse them immediately.

## 2. Format for `./research-notes.md`
```markdown
## [Topic] — YYYY-MM-DD
**Summary:** 2–3 sentences answering the core question.

### Key Findings
- Fact / spec / API detail (with source URL)

### Technical Specs / Constraints
- Exact versions, pinouts, tolerances, or breaking changes

### Sources
- [Title](URL)
```

## 3. Rules & Anti-Patterns
- **Cite every factual claim** with its URL or doc name.
- **Flag uncertainty:** If sources conflict or data is missing, state both clearly instead of picking one blindly.
- **No fluff:** Compress long articles into actionable bullet points, tables, and code snippets.

## 4. Verification Checklist
- [ ] Current MCP tool results were used for all changeable/time-sensitive facts.
- [ ] `./research-notes.md` was created or updated with a dated section.
- [ ] Every source URL is included and no claims are fabricated.
