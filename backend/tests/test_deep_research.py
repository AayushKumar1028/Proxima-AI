"""Deep Research Mode (/research): workflow state, report shaping, exports, UI contract."""
from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
import time
from pathlib import Path

import pytest

import deep_research
import local_ai
import orchestrator
import server
from conftest import install_ai, wait_for_job

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP = ROOT / "desktop"
DESKTOP_DIR = ROOT / "desktop"

QUESTION = "Compare sodium-ion and LFP batteries for home storage"

GATHER_PAYLOAD = {
    "sources": [
        {
            "title": "IEA Global EV Outlook",
            "url": "https://www.iea.org/reports/global-ev-outlook-2026",
            "snippet": "Battery demand keeps rising.",
            "query": "sodium-ion vs LFP",
        },
        {
            "title": "USGS Mineral Commodity Summaries",
            "url": "https://pubs.usgs.gov/periodicals/mcs2026/mcs2026-lithium.pdf",
            "snippet": "Lithium reserves are listed by country.",
            "query": "LFP",
        },
    ],
    "notes": [
        {"query": QUESTION, "summary": "Sodium-ion is improving while LFP is cheaper today.", "citations": [1, 2], "confidence": "high"},
        {"query": "LFP batteries", "summary": "LFP has mature supply chains.", "citations": [2], "confidence": "medium"},
    ],
}

REPORT_PAYLOAD = {
    "title": "Sodium-ion vs LFP for Home Storage",
    "executive_summary": "LFP is the cheaper mature choice today. Sodium-ion may lower costs later.",
    "key_findings": [
        {"finding": "LFP is cheaper today with mature supply chains.", "citations": [1, 2], "confidence": "high"},
        {"finding": "Sodium-ion has fewer supply risks but is still maturing.", "citations": [2], "confidence": "medium"},
        {"finding": "Bad citation is safely removed.", "citations": [99], "confidence": "low"},
    ],
    "comparison": {
        "title": "Home storage options",
        "columns": ["Criterion", "Sodium-ion", "LFP"],
        "rows": [["Cost today", "Higher", "Lower"], ["Maturity", "Emerging", "Mature"]],
    },
}


def _deep_web_fake(calls, *, failing=False):
    async def fake(prompt, **kwargs):
        calls.append({"prompt": prompt, **kwargs})
        await asyncio.sleep(0.04)
        if failing and "report-writing" in prompt:
            raise local_ai.AIUnavailable("writer offline")
        if "source-gathering" in prompt:
            text = json.dumps(GATHER_PAYLOAD)
        else:
            text = json.dumps(REPORT_PAYLOAD)
        return local_ai.AIResult(text=text, provider="gemini")

    return fake


def _deep_desktop_result(prompt, **kwargs):
    data = GATHER_PAYLOAD if "source-gathering" in prompt else REPORT_PAYLOAD
    text = json.dumps(data)
    return orchestrator.OrchestrationResult(
        task_type="research",
        category="research",
        target="perplexity",
        route_badge="RESEARCH · PERPLEXITY",
        provider="perplexity",
        model="sonar",
        draft=text,
        final=text,
        qa={"status": "skipped", "changed": False, "notes": "QA skipped in test."},
        badge="PERPLEXITY + OLLAMA QA",
    )


# ---- Pure workflow helpers --------------------------------------------------


def test_query_plan_breaks_comparisons_and_general_questions():
    compare = deep_research.build_queries("Compare sodium-ion vs LFP batteries for home storage")
    assert len(compare) == 4
    assert compare[0]["text"].startswith("sodium-ion vs LFP batteries for home storage")
    assert all(item["status"] == "pending" and item["id"].startswith("q") for item in compare)
    assert "strengths" in compare[1]["text"] or "pricing" in compare[1]["text"]
    general = deep_research.build_queries("Why do ocean tides change?")
    assert len(general) == 4
    assert general[0]["text"] == "Why do ocean tides change"
    assert any("trade-offs" in item["text"] for item in general)
    long_question = "Explain the complete lifecycle economics, grid integration constraints, and recycling supply chains for " + "home battery storage " * 8
    long_queries = deep_research.build_queries(long_question)
    assert len(long_queries) == 4
    assert len({item["text"] for item in long_queries}) == 4
    assert all(len(item["text"]) <= 190 for item in long_queries)
    long_compare = "Compare " + "a" * 170 + " vs " + "b" * 170
    compare_queries = deep_research.build_queries(long_compare)
    assert len(compare_queries) == 4
    assert len({item["text"] for item in compare_queries}) == 4
    assert all(len(item["text"]) <= 190 for item in compare_queries)


def test_live_state_stage_transitions_queries_and_error():
    queries = deep_research.build_queries("Is lithium scarce?")
    state = deep_research.initial_state("/research Is lithium scarce?", queries)
    assert state["mode"] == "deep"
    assert state["status"] == "running"
    assert state["current_stage"] == "planning"
    assert [stage["label"] for stage in state["stages"]] == [
        "Planning queries",
        "Gathering sources",
        "Cross-checking",
        "Writing report",
    ]
    assert [stage["status"] for stage in state["stages"]] == ["active", "pending", "pending", "pending"]
    state = deep_research.apply_event(state, {"type": "stage", "stage": "planning", "status": "done", "detail": "Planned 4 focused queries."})
    state = deep_research.apply_event(state, {"type": "stage", "stage": "gathering", "status": "active", "detail": "Searching."})
    assert state["current_stage"] == "gathering"
    assert [stage["status"] for stage in state["stages"]] == ["done", "active", "pending", "pending"]
    state = deep_research.apply_event(state, {"type": "queries_status", "status": "done"})
    assert all(query["status"] == "done" for query in state["queries"])
    assert state["stats"]["queries_done"] == 4
    state = deep_research.apply_event(
        state,
        {"type": "sources", "sources": GATHER_PAYLOAD["sources"]},
    )
    assert state["stats"]["sources"] == 2
    state = deep_research.apply_event(
        state,
        {"type": "cross_checks", "checks": [{"id": "links", "label": "Source links", "status": "pass", "detail": "2 valid links."}]},
    )
    assert state["stats"]["checks"] == 1
    state = deep_research.apply_event(state, {"type": "done", "stats": {"findings": 3, "citations": 3}, "detail": "Report ready"})
    assert state["status"] == "done"
    assert state["current_stage"] == "done"
    assert all(stage["status"] == "done" for stage in state["stages"])
    assert state["stats"]["findings"] == 3

    error_state = deep_research.fail_state(state, "Writer offline")
    assert error_state["status"] == "error"
    assert error_state["error"] == "Writer offline"
    cancelled = deep_research.fail_state(state, "Stopped", cancelled=True)
    assert cancelled["status"] == "cancelled"


def test_gather_parser_and_cross_check_warnings():
    queries = deep_research.build_queries(QUESTION)
    parsed = deep_research.parse_gather(json.dumps(GATHER_PAYLOAD), queries)
    assert [source["domain"] for source in parsed["sources"]] == ["iea.org", "pubs.usgs.gov"]
    assert parsed["notes"][0]["citations"] == [1, 2]
    checks = deep_research.cross_check_gather(parsed["sources"], parsed["notes"], queries)
    statuses = {check["id"]: check["status"] for check in checks}
    assert statuses["source_links"] == "pass"
    assert statuses["citations"] == "pass"
    assert statuses["query_coverage"] == "warn"

    markdown = (
        "## Overview\n\nTwo sources matter.\n\n"
        "- First fact [1]\n"
        "- Second fact [2]\n\n"
        "Read [IEA](https://www.iea.org/reports/global-ev-outlook-2026) and https://example.com/extra.\n"
    )
    fallback = deep_research.parse_gather(markdown, queries)
    assert [source["url"] for source in fallback["sources"]][:2] == [
        "https://www.iea.org/reports/global-ev-outlook-2026",
        "https://example.com/extra",
    ]
    assert fallback["notes"][0]["summary"].startswith("## Overview") or "Two sources matter" in fallback["notes"][0]["summary"]
    empty = deep_research.cross_check_gather([], [], queries)
    assert all(check["status"] == "warn" for check in empty)


def test_report_builder_structures_citations_and_markdown():
    queries = deep_research.build_queries(QUESTION)
    gather = deep_research.parse_gather(json.dumps(GATHER_PAYLOAD), queries)
    report, audit = deep_research.build_report(
        json.dumps(REPORT_PAYLOAD), QUESTION, queries, gather_sources=gather["sources"], gather_notes=gather["notes"]
    )
    assert report["title"] == "Sodium-ion vs LFP for Home Storage"
    assert report["question"] == QUESTION
    assert report["executive_summary"].startswith("LFP is the cheaper")
    findings = report["key_findings"]
    assert len(findings) == 3
    assert findings[0]["citations"] == [1, 2]
    assert findings[2]["citations"] == []
    assert audit["invalid_citations"] == 1
    table = report["comparison_table"]
    assert table["title"] == "Home storage options"
    assert table["columns"] == ["Criterion", "Sodium-ion", "LFP"]
    assert table["rows"] == [["Cost today", "Higher", "Lower"], ["Maturity", "Emerging", "Mature"]]
    assert [source["id"] for source in report["sources"]] == [1, 2]
    assert report["sources"][1]["domain"] == "pubs.usgs.gov"
    markdown = report["markdown"]
    for heading in ("# Sodium-ion vs LFP for Home Storage", "## Executive summary", "## Key findings", "## Comparison table", "## Sources"):
        assert heading in markdown
    assert "1. LFP is cheaper today with mature supply chains. [1][2]" in markdown
    assert "[IEA Global EV Outlook](https://www.iea.org/reports/global-ev-outlook-2026)" in markdown
    assert "| Criterion | Sodium-ion | LFP |" in markdown
    checks = deep_research.cross_check_report(report, audit)
    statuses = {check["id"]: check["status"] for check in checks}
    assert statuses["final_links"] == "pass"
    assert statuses["final_citations"] == "warn"
    assert statuses["final_refs"] == "corrected"
    assert statuses["final_table"] == "pass"


def test_citation_integrity_never_invents_refs():
    queries = deep_research.build_queries("Is lithium scarce?")
    plain = deep_research.parse_gather("A report at https://example.com/a says lithium supply is growing.", queries)
    assert len(plain["sources"]) == 1
    assert plain["notes"][0]["citations"] == []
    explicit = deep_research.parse_gather("A claim [1] from https://example.com/b supports this.", queries)
    assert explicit["notes"][0]["citations"] == [1]
    list_only = deep_research.parse_gather(json.dumps([{"title": "Only source", "url": "https://example.com/c"}]), queries)
    assert len(list_only["sources"]) == 1 and list_only["notes"] == []
    sources_only = deep_research.parse_gather(json.dumps({"sources": [{"title": "One", "url": "https://example.com/d"}]}), queries)
    assert len(sources_only["sources"]) == 1 and sources_only["notes"] == []

    gather = deep_research.parse_gather(json.dumps(GATHER_PAYLOAD), queries)
    uncited, audit = deep_research.build_report(
        json.dumps({"title": "Uncited", "executive_summary": "Summary without any markers.", "key_findings": []}),
        "Is lithium scarce?",
        queries,
        gather_sources=gather["sources"],
    )
    assert len(uncited["key_findings"]) == 1
    assert uncited["key_findings"][0]["citations"] == []
    cited, _ = deep_research.build_report(
        json.dumps({"title": "Cited", "executive_summary": "Summary cites [1] directly.", "key_findings": []}),
        "Is lithium scarce?",
        queries,
        gather_sources=gather["sources"],
    )
    assert cited["key_findings"][0]["citations"] == [1]


def test_report_builder_handles_plain_markdown_and_tables():
    report, audit = deep_research.build_report(
        "## Short answer\n\nLFP is cheaper for home storage today.\n\n"
        "- Lower upfront cost https://example.com/lfp\n"
        "- Longer cycle life [1]\n\n"
        "| Option | Cost |\n| --- | --- |\n| LFP | Low |\n| NMC | Higher |\n",
        QUESTION,
        deep_research.build_queries(QUESTION),
    )
    assert report["executive_summary"] == "LFP is cheaper for home storage today."
    assert len(report["key_findings"]) == 2
    assert report["key_findings"][0]["citations"] == []
    assert report["key_findings"][1]["citations"] == [1]
    assert report["sources"][0]["url"] == "https://example.com/lfp"
    assert report["comparison_table"]["columns"] == ["Option", "Cost"]
    assert report["comparison_table"]["rows"] == [["LFP", "Low"], ["NMC", "Higher"]]
    assert audit["planned_queries"] == 4
    # Citation markers in plain prose must not be mistaken for JSON arrays.
    assert deep_research.try_parse_json("A fact [2] and another [3].") is None

    no_sources, _ = deep_research.build_report("Just a short draft without links.", "A question?", [])
    assert no_sources["sources"] == []
    assert no_sources["comparison_table"]["rows"]
    assert "No external source links were returned." in no_sources["markdown"]


# ---- API workflow -----------------------------------------------------------


def test_slash_research_runs_live_multi_step_workflow(client, monkeypatch):
    calls = []
    monkeypatch.setattr(server, "_web_generate", _deep_web_fake(calls))
    response = client.post("/api/chat", json={"message": f"/research {QUESTION}"})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "research"
    assert job["deep_research"] is True
    assert job["research"]["mode"] == "deep"
    assert job["research"]["current_stage"] == "planning"
    assert [stage["label"] for stage in job["research"]["stages"]] == [
        "Planning queries",
        "Gathering sources",
        "Cross-checking",
        "Writing report",
    ]
    assert len(job["research"]["queries"]) == 4

    snapshots = [job]
    deadline = time.monotonic() + 8.0
    done = None
    while time.monotonic() < deadline:
        snapshot = client.get(f"/api/chat/{job['job_id']}").json()
        snapshots.append(snapshot)
        if snapshot["status"] in ("done", "error", "cancelled"):
            done = snapshot
            break
        time.sleep(0.01)
    assert done is not None and done["status"] == "done", done
    seen_stages = {snap["research"]["current_stage"] for snap in snapshots if snap.get("research") and snap["research"]["status"] == "running"}
    assert "planning" in seen_stages
    assert "gathering" in seen_stages or "writing" in seen_stages

    state = done["research"]
    assert state["status"] == "done"
    assert state["current_stage"] == "done"
    assert all(stage["status"] == "done" for stage in state["stages"])
    assert all(query["status"] == "done" for query in state["queries"])
    assert len(state["sources"]) == 2
    assert state["stats"]["findings"] == 3
    assert state["stats"]["sources"] == 2
    assert any(check["id"] == "final_links" and check["status"] == "pass" for check in state["cross_checks"])

    result = done["result"]
    assert result["category"] == "research"
    assert result["filename"].endswith("-report.md")
    report = result["report"]
    assert report["title"] == "Sodium-ion vs LFP for Home Storage"
    assert report["comparison_table"]["columns"] == ["Criterion", "Sodium-ion", "LFP"]
    assert [source["url"] for source in report["sources"]] == [
        "https://www.iea.org/reports/global-ev-outlook-2026",
        "https://pubs.usgs.gov/periodicals/mcs2026/mcs2026-lithium.pdf",
    ]
    assert result["markdown"].startswith("# Sodium-ion vs LFP for Home Storage")
    assert "## Executive summary" in result["markdown"]
    assert "## Sources" in result["markdown"]
    assert result["research"]["status"] == "done"
    assert done["routing"]["intent"] == "deep_research"

    assert len(calls) == 2
    assert "source-gathering" in calls[0]["prompt"]
    assert "report-writing" in calls[1]["prompt"]
    assert calls[0]["expect_json"] is True and calls[1]["expect_json"] is True
    assert calls[1]["route"] == "research" and calls[1]["skill"] == "research"
    assert "compare sodium-ion and lfp batteries for home storage" in calls[0]["prompt"].lower()

    assert len(done["artifacts"]) == 1
    artifact = done["artifacts"][0]
    assert artifact["name"].endswith("-report.md")
    download = client.get(artifact["url"])
    assert download.status_code == 200
    assert "## Key findings" in download.text


def test_desktop_deep_research_routes_via_orchestrator_and_records_stats(client, monkeypatch):
    calls = []

    async def fake_orchestrate(prompt, **kwargs):
        calls.append({"prompt": prompt, **kwargs})
        return _deep_desktop_result(prompt, **kwargs)

    monkeypatch.setattr(server.orchestrator, "orchestrate", fake_orchestrate)
    response = client.post(
        "/api/chat",
        json={"message": f"/research {QUESTION}", "preferred_target": "perplexity"},
        headers={"X-Proxima-Mode": "desktop"},
    )
    assert response.status_code == 202
    job = response.json()
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done", done
    assert len(calls) == 2
    for call in calls:
        assert call["route"] == "research"
        assert call["task_type"] == "research"
        assert call["skill"] == "research"
        assert call["expect_json"] is True
        assert call["preferred_target"] == "perplexity"
    assert calls[0]["context_message"] == QUESTION
    assert done["provider"] == "perplexity"
    assert done["route_badge"] == "RESEARCH · PERPLEXITY"
    assert done["result"]["provider"] == "perplexity"
    assert done["result"]["research"]["status"] == "done"
    assert done["result"]["report"]["key_findings"][0]["citations"] == [1, 2]
    assert done["research"]["status"] == "done"
    stats = orchestrator.routing_stats()
    assert stats["total_requests"] >= 1
    assert any(item["provider"] == "perplexity" for item in stats["models"])
    routing = done["routing"]
    assert routing and routing["category"] == "research" and routing["intent"] == "deep_research"


def test_deep_research_error_marks_active_stage_and_keeps_legacy_auto_route(client, monkeypatch):
    calls = []
    original_web_generate = server._web_generate
    monkeypatch.setattr(server, "_web_generate", _deep_web_fake(calls, failing=True))
    job = client.post("/api/chat", json={"message": f"/research {QUESTION}"}).json()
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "error"
    state = done["research"]
    assert state["status"] == "error"
    assert state["error"]
    writing = next(stage for stage in state["stages"] if stage["id"] == "writing")
    assert writing["status"] == "error"
    assert writing["detail"]

    # Non-slash research prompts keep the existing lightweight brief contract.
    monkeypatch.setattr(server, "_web_generate", original_web_generate)
    install_ai(monkeypatch, (f"## Short answer\n\nLFP is cheaper.", "gemini"))
    legacy_job = client.post("/api/chat", json={"message": QUESTION}).json()
    assert legacy_job["route"] == "research"
    assert legacy_job["deep_research"] is False
    assert legacy_job["research"] is None
    legacy_done = wait_for_job(client, legacy_job["job_id"])
    assert legacy_done["status"] == "done"
    assert legacy_done["result"]["markdown"].startswith("## Short answer")


def test_cancelled_deep_research_marks_live_state(client, monkeypatch):
    started = asyncio.Event()
    gate = asyncio.Event()

    async def slow(prompt, **kwargs):
        started.set()
        await gate.wait()
        return local_ai.AIResult(text=json.dumps(GATHER_PAYLOAD), provider="gemini")

    monkeypatch.setattr(server, "_web_generate", slow)
    job = client.post("/api/chat", json={"message": f"/research {QUESTION}"}).json()
    deadline = time.monotonic() + 4.0
    while time.monotonic() < deadline and not started.is_set():
        time.sleep(0.01)
    cancelled = client.post(f"/api/chat/{job['job_id']}/cancel").json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["research"]["status"] == "cancelled"
    gate.set()


# ---- Client export helpers and UI contract ----------------------------------


def test_desktop_and_prompt_library_wire_deep_research_controls():
    main_js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    styles = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")
    index_html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    prompt_lib = (WEB / "js" / "prompt-library.js").read_text(encoding="utf-8")
    for token in (
        "buildResearchPlanCard",
        "buildResearchReportCard",
        "exportResearchReport",
        "research-plan-toggle",
        "Research Plan & Progress",
        "Planning queries",
        "Gathering sources",
        "Cross-checking",
        "Writing report",
        "Research Plan & Progress",
        "Export Report",
        "Markdown",
        "PDF",
        "PPTX",
        "PptxGenJS",
        "buildResearchPptx",
        "buildResearchPdf",
        "reportMarkdown",
        "research-pending-note",
        "pendingResearch",
        "onUpdate",
        "failed.job",
        "preserveScroll",
        "scrollToReport",
    ):
        assert token in main_js, token
    for token in (
        ".research-plan",
        ".research-plan-toggle",
        ".research-stage.is-active",
        ".research-export-btn",
        ".research-table-wrap",
        ".research-citation",
        ".research-sources",
        "@media (max-width: 640px)",
    ):
        assert token in styles, token
    assert "/research" in index_html
    assert "{ cmd: 'research', tool: 'research', label: 'Deep Research', desc: 'Run a transparent, multi-step research report'" in prompt_lib
    web_html = (WEB / "index.html").read_text(encoding="utf-8")
    for token in (
        "buildResearchPlanNode",
        "buildResearchReportNode",
        "exportResearchReportWeb",
        "normalizeResearchStateWeb",
        "Research Plan & Progress",
        "Planning queries",
        "Gathering sources",
        "Cross-checking",
        "Writing report",
        "Export Report",
        "research-export.js",
        "project-spaces.js",
    ):
        assert token in web_html, token


def test_project_spaces_normalizes_and_preserves_research_messages():
    script = r"""
const assert = require('assert');
const Spaces = require(process.argv[1]);
const message = Spaces.normalizeChatMessage({
  role: 'assistant',
  text: '# Report\n\n## Key findings',
  badge: 'RESEARCH · PERPLEXITY',
  routing: { pill: 'Routed to Perplexity · Best for deep research', retry_targets: [] },
  research: {
    mode: 'deep',
    status: 'done',
    current_stage: 'done',
    stages: [
      { id: 'planning', label: 'Planning queries', status: 'done', detail: 'Planned 4 queries.' },
      { id: 'gathering', label: 'Gathering sources', status: 'done' },
    ],
    queries: [{ id: 'q1', text: 'Question one', status: 'done' }, { id: 'q2', text: 'Ignore extra', status: 'weird' }],
    sources: [
      { id: 1, title: 'Source one', url: 'https://example.com/a', snippet: 'Fact' },
      { id: 2, title: 'Unsafe', url: 'javascript:alert(1)' },
    ],
    cross_checks: [{ id: 'links', label: 'Source links', status: 'pass', detail: '1 valid link.' }],
    stats: { queries_total: 2, findings: 3, sources: 1 },
  },
  report: {
    title: 'Report title',
    question: 'Question?',
    executive_summary: 'Short summary.',
    key_findings: [
      { text: 'Finding one', citations: [1, 99], confidence: 'HIGH' },
      { text: '', citations: [1] },
    ],
    comparison_table: { title: 'Options', columns: ['A', 'B', 'C'], rows: [['One', 'Two', 'Three']] },
    sources: [{ id: 1, title: 'Source one', url: 'https://example.com/a' }],
    markdown: 'raw backend markdown',
  },
  researchCollapsed: true,
});
assert.ok(message);
assert.strictEqual(message.research.mode, 'deep');
assert.strictEqual(message.research.status, 'done');
assert.strictEqual(message.research.stages.length, 2);
assert.strictEqual(message.research.queries[1].status, 'pending');
assert.deepStrictEqual(message.research.sources.map((item) => item.url), ['https://example.com/a']);
assert.strictEqual(message.research.cross_checks[0].status, 'pass');
assert.strictEqual(message.report.title, 'Report title');
assert.strictEqual(message.report.key_findings.length, 1);
assert.deepStrictEqual(message.report.key_findings[0].citations, [1, 99]);
assert.strictEqual(message.report.key_findings[0].confidence, 'high');
assert.strictEqual(message.report.comparison_table.columns.length, 3);
assert.strictEqual(message.report.markdown, undefined);
assert.strictEqual(message.researchCollapsed, true);
assert.ok(message.routing && message.routing.pill.includes('Perplexity'));
const empty = Spaces.normalizeChatMessage({ role: 'assistant', text: 'Plain answer' });
assert.strictEqual(empty.report, undefined);
assert.strictEqual(empty.research, undefined);
console.log('ok');
"""
    proc = subprocess.run(
        ["node", "-e", script, str(WEB / "js" / "project-spaces.js")],
        cwd=DESKTOP_DIR,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    assert proc.stdout.strip() == "ok"


def _node_ready() -> bool:
    return bool(shutil.which("node")) and (DESKTOP_DIR / "node_modules" / "pptxgenjs").is_dir()


@pytest.mark.skipif(not _node_ready(), reason="Node and desktop npm dependencies are needed for export smoke tests")
def test_node_research_exports_markdown_pdf_and_pptx(tmp_path):
    script = r"""
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import PptxGenJS from "pptxgenjs";
const mod = await import(pathToFileURL(process.argv[1]).href);
const report = JSON.parse(process.argv[2]);
const markdown = mod.reportMarkdown(report);
if (!markdown.startsWith('# Is Lithium Scarce?')) throw new Error('Markdown title missing');
for (const heading of ['## Executive summary', '## Key findings', '## Comparison table', '## Sources']) {
  if (!markdown.includes(heading)) throw new Error('Missing heading: ' + heading);
}
if (!markdown.includes('[1][2]')) throw new Error('Citation markers missing');
if (!markdown.includes('https://www.iea.org/reports/lithium')) throw new Error('Source link missing');
if (mod.researchFileName(report, 'md') !== 'is-lithium-scarce.md') throw new Error('Bad md filename');
if (mod.researchFileName(report, 'pdf') !== 'is-lithium-scarce.pdf') throw new Error('Bad pdf filename');
const pdf = mod.buildResearchPdf(report);
const pdfText = new TextDecoder('latin1').decode(pdf);
if (!pdfText.startsWith('%PDF-1.4')) throw new Error('PDF header missing');
if (!pdfText.includes('Is Lithium Scarce?')) throw new Error('PDF title missing');
if (!pdfText.includes('https://www.iea.org/reports/lithium')) throw new Error('PDF source link missing');
if (!pdfText.includes('startxref') || !pdfText.includes('%%EOF')) throw new Error('PDF trailer missing');
if (pdfText.includes('undefined')) throw new Error('PDF contains undefined');
writeFileSync(process.argv[3], pdf);
const built = await mod.buildResearchPptx(PptxGenJS, report);
if (built.slideCount < 5) throw new Error('Expected at least 5 slides, got ' + built.slideCount);
if (built.fileName !== 'is-lithium-scarce.pptx') throw new Error('Bad pptx filename');
if (built.bytes[0] !== 0x50 || built.bytes[1] !== 0x4b) throw new Error('Not a PPTX zip');
if (built.bytes.length < 20000) throw new Error('PPTX too small');
const layouts = built.deck.slides.map((slide) => slide.layout);
if (!layouts.includes('table')) throw new Error('Comparison table slide missing: ' + layouts.join(','));
if (!built.deck.slides.some((slide) => slide.title === 'Key findings')) throw new Error('Findings slide missing');
writeFileSync(process.argv[4], built.bytes);
console.log(JSON.stringify({ markdown: markdown.length, pdf: pdf.length, pptx: built.bytes.length, slides: built.slideCount }));
"""
    report = {
        "title": "Is Lithium Scarce?",
        "question": "Is lithium scarce for batteries?",
        "executive_summary": "Lithium is not geologically scarce, but near-term supply can be tight. Café demand is 20 € per unit.\n\nRecycling may ease pressure.",
        "key_findings": [
            {"text": "Demand is rising while supply expands.", "citations": [1, 2], "confidence": "high"},
            {"text": "Known reserves are adequate for current demand.", "citations": [2], "confidence": "medium"},
        ],
        "comparison_table": {
            "title": "Supply factors",
            "columns": ["Factor", "Evidence", "Confidence"],
            "rows": [["Demand", "Rising [1]", "High"], ["Reserves", "Adequate [2]", "Medium"]],
        },
        "sources": [
            {"id": 1, "title": "IEA Lithium Report", "url": "https://www.iea.org/reports/lithium", "domain": "iea.org", "snippet": "Supply is growing."},
            {"id": 2, "title": "USGS Lithium", "url": "https://pubs.usgs.gov/lithium", "domain": "pubs.usgs.gov", "snippet": "Reserves exist."},
        ],
    }
    pdf_out = tmp_path / "report.pdf"
    pptx_out = tmp_path / "report.pptx"
    proc = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            script,
            str(WEB / "js" / "research-export.js"),
            json.dumps(report),
            str(pdf_out),
            str(pptx_out),
        ],
        cwd=DESKTOP_DIR,
        capture_output=True,
        text=True,
        timeout=90,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    data = json.loads(proc.stdout.strip().splitlines()[-1])
    assert data["pdf"] > 1500
    assert data["pptx"] > 20000
    assert data["slides"] >= 5
    assert pdf_out.read_bytes().startswith(b"%PDF-1.4")
    assert pptx_out.read_bytes().startswith(b"PK")
    try:
        import fitz  # PyMuPDF is optional in dev; checks WinAnsi accents survive.
    except ImportError:
        fitz = None
    if fitz is not None:
        pdf_text = " ".join(" ".join(page.get_text().split()) for page in fitz.open(str(pdf_out)))
        assert "Café demand is 20 € per unit." in pdf_text
        assert "Executive summary" in pdf_text and "https://www.iea.org/reports/lithium" in pdf_text
