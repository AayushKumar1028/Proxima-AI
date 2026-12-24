"""100% local Document Chat (RAG): extraction caps, local core, chat wiring, desktop contract."""
from __future__ import annotations

import io
import json
import subprocess
import zipfile
from pathlib import Path

import pytest

import ai_context
import document_rag
import server
from conftest import install_ai, wait_for_job

ROOT = Path(__file__).resolve().parents[2]
LOCAL_RAG = ROOT / "web" / "js" / "local-rag.js"
PROJECT_SPACES = ROOT / "web" / "js" / "project-spaces.js"


def make_docx(paragraphs: list[str], rows: list[list[str]] | None = None, *, document_xml_override: str | None = None) -> bytes:
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body = []
    for paragraph in paragraphs:
        body.append(f"<w:p><w:r><w:t>{paragraph}</w:t></w:r></w:p>")
    if rows:
        table_rows = []
        for row in rows:
            cells = "".join(f"<w:tc><w:p><w:r><w:t>{cell}</w:t></w:r></w:p></w:tc>" for cell in row)
            table_rows.append(f"<w:tr>{cells}</w:tr>")
        body.append("<w:tbl>" + "".join(table_rows) + "</w:tbl>")
    document_xml = document_xml_override or (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{ns}"><w:body>{"".join(body)}</w:body></w:document>'
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        archive.writestr("word/document.xml", document_xml)
    return buffer.getvalue()


def _pdf_text_bytes(text: str) -> bytes:
    escaped = (
        text.replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
        .replace("\r", " ")
        .replace("\n", " ")
    )
    return escaped.encode("latin-1", "replace")


def make_pdf(pages: list[str]) -> bytes:
    """Build a minimal valid PDF with one text page per entry, using only the standard library."""
    page_count = len(pages)
    page_refs = " ".join(f"{4 + index * 2} 0 R" for index in range(page_count))
    objects: list[bytes] = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{page_refs}] /Count {page_count} >>".encode("ascii"),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]
    for index, text in enumerate(pages):
        content_number = 5 + index * 2
        objects.append(
            (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_number} 0 R >>"
            ).encode("ascii")
        )
        stream = (
            b"BT\n/F1 12 Tf\n72 720 Td\n(" + _pdf_text_bytes(text) + b") Tj\nET\n"
            if text
            else b""
        )
        objects.append(
            f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"endstream"
        )
    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode("ascii"))
        output.extend(body)
        output.extend(b"\nendobj\n")
    xref_offset = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for offset in offsets:
        output.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    output.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode("ascii")
    )
    return bytes(output)


def test_shared_local_rag_core_chunking_bm25_citations_and_store():
    script = r"""
const assert = require('assert');
const R = require(process.argv[1]);
const S = require(process.argv[2]);

for (const ext of ['pdf', 'docx', 'txt', 'md', 'csv', 'py', 'js', 'ts', 'json', 'yml']) {
  assert.ok(R.SUPPORTED_EXTENSIONS.includes(ext), ext);
}
assert.strictEqual(R.isSupportedFile('report.PDF'), true);
assert.strictEqual(R.isSupportedFile('archive.zip'), false);
assert.strictEqual(R.isSupportedFile('Makefile'), false);
assert.strictEqual(R.isSupportedFile('.env'), false);
assert.strictEqual(R.sanitizeName('../../private/report.pdf'), 'report.pdf');
assert.strictEqual(R.formatBytes(10 * 1024 * 1024), '10.0 MB');

const longLines = [];
for (let i = 0; i < 90; i += 1) {
  longLines.push(`Line ${i + 1}: the local retrieval notes explain overlapping chunks and keyword ranking with enough words to fill the line.`);
}
const md = R.buildDocument({ name: 'notes.md', kind: 'markdown', text: longLines.join('\n'), scope: 'shelf', size: 8000 }, []);
assert.ok(md.chunks.length >= 2);
assert.strictEqual(md.chunkCount, md.chunks.length);
for (const chunk of md.chunks) {
  assert.ok(chunk.text.length > 0 && chunk.text.length <= R.CHUNK_MAX);
  assert.strictEqual(chunk.page, null);
  assert.ok(chunk.lineStart >= 1 && chunk.lineEnd >= chunk.lineStart);
  assert.strictEqual(chunk.location, chunk.lineEnd > chunk.lineStart ? `L${chunk.lineStart}-L${chunk.lineEnd}` : `L${chunk.lineStart}`);
  assert.strictEqual(chunk.label, `notes.md, ${chunk.location}`);
}
for (let i = 1; i < md.chunks.length; i += 1) {
  assert.ok(md.chunks[i].lineStart <= md.chunks[i - 1].lineEnd + 1, 'chunks should overlap or touch');
}

const pdf = R.buildDocument({
  name: 'report.pdf',
  kind: 'pdf',
  scope: 'shelf',
  size: 2048,
  pageCount: 4,
  pages: [
    { page: 1, text: 'Introduction about oranges and lemons.' },
    { page: 2, text: 'Background material about local history.' },
    { page: 3, text: 'Tables of quarterly spending by team.' },
    { page: 4, text: 'The quarterly launch budget is forty thousand dollars for March 2027.' },
  ],
}, [md.id]);
const page4 = pdf.chunks.find((chunk) => chunk.page === 4);
assert.ok(page4);
assert.strictEqual(page4.location, 'p. 4');
assert.strictEqual(page4.label, 'report.pdf, p. 4');
assert.strictEqual(page4.lineStart, null);

const other = R.buildDocument({
  name: 'meeting.md',
  kind: 'markdown',
  scope: 'shelf',
  text: 'Team meeting notes.\nThe marketing team discussed a picnic and quarterly planning.\nNo budget approvals were recorded here.',
}, [md.id, pdf.id]);
assert.ok(other);

const results = R.retrieve([md, pdf, other], 'What is the quarterly launch budget?', { topK: 3, maxChars: 4000 });
assert.ok(results.length >= 1);
assert.strictEqual(results[0].label, 'report.pdf, p. 4');
assert.strictEqual(results[0].docId, pdf.id);
assert.strictEqual(results[0].chunkId, page4.id);
assert.strictEqual(results[0].page, 4);
assert.ok(results[0].score > 0);
assert.strictEqual(R.retrieve([md, pdf, other], 'the of and what is', {}).length, 0);
assert.strictEqual(R.retrieve([md, pdf, other], 'quarterly launch budget', { topK: 1 }).length, 1);
const budgetResults = R.retrieve([md, pdf, other], 'quarterly launch budget', { maxChars: 500 });
const budgetChars = budgetResults.reduce((sum, item) => sum + item.text.length, 0);
assert.ok(budgetChars <= Math.max(500, budgetResults[0].text.length));

const sources = [R.sourceFromResult(results[0]), R.sourceFromResult({ ...results[0], chunkId: 'other', label: 'meeting.md, L2', name: 'meeting.md', location: 'L2', text: 'picnic' })];
const text = 'The launch budget is forty thousand dollars [report.pdf, p. 4]. A picnic was discussed [meeting.md, L2]. Unknown [not-a-source.md, L9].';
const segments = R.splitCitations(text, sources);
const citations = segments.filter((item) => item.type === 'citation');
assert.strictEqual(citations.length, 2);
assert.strictEqual(citations[0].text, '[report.pdf, p. 4]');
assert.strictEqual(citations[0].source.chunkId, page4.id);
assert.strictEqual(citations[1].text, '[meeting.md, L2]');
assert.strictEqual(segments.map((item) => item.text).join(''), text);
assert.strictEqual(R.splitCitations('No labels here.', sources).length, 1);

const store = R.buildKnowledgeStore([md, pdf, other]);
assert.strictEqual(store.format, R.FORMAT);
assert.strictEqual(store.version, R.VERSION);
assert.strictEqual(store.documents.length, 3);
const parsed = R.parseKnowledgeStore(JSON.stringify(store));
assert.strictEqual(parsed.ok, true);
assert.strictEqual(parsed.documents[1].chunks.find((chunk) => chunk.page === 4).label, 'report.pdf, p. 4');
assert.strictEqual(R.parseKnowledgeStore('{bad json').ok, false);
assert.strictEqual(R.parseKnowledgeStore(JSON.stringify({ format: 'other', version: 1, documents: [] })).ok, false);
assert.strictEqual(R.parseKnowledgeStore(JSON.stringify({ format: R.FORMAT, version: 99, documents: [] })).ok, false);
assert.strictEqual(R.parseKnowledgeStore(JSON.stringify({ format: R.FORMAT, version: 1, documents: 'nope' })).ok, false);

const tiny = { scope: 'shelf', chars: 5 };
const manyShelf = Array.from({ length: R.MAX_SHELF_DOCS }, () => ({ scope: 'shelf', chars: 5 }));
assert.strictEqual(R.canStoreDocument(tiny, manyShelf, 'shelf', null).ok, false);
const manyChat = Array.from({ length: R.MAX_CHAT_DOCS }, () => ({ scope: 'chat', chatId: 'chat-a', chars: 5 }));
assert.strictEqual(R.canStoreDocument({ scope: 'chat', chars: 5 }, manyChat, 'chat', 'chat-a').ok, false);
assert.strictEqual(R.canStoreDocument({ scope: 'chat', chars: 5 }, manyChat, 'chat', 'chat-b').ok, true);
assert.strictEqual(R.canStoreDocument({ scope: 'shelf', chars: 5 }, [{ scope: 'shelf', chars: R.MAX_STORED_CHARS }], 'shelf', null).ok, false);
const manyTotal = Array.from({ length: R.MAX_TOTAL_DOCS }, () => ({ scope: 'chat', chatId: 'chat-z', chars: 5 }));
assert.strictEqual(R.canStoreDocument(tiny, manyTotal, 'shelf', null).ok, false);

const scoped = R.buildDocument({ name: 'chat.txt', kind: 'text', text: 'Chat scoped fact about bluebirds.', scope: 'chat', chatId: 'chat-abc123' }, []);
assert.strictEqual(scoped.scope, 'chat');
assert.strictEqual(scoped.chatId, 'chat-abc123');
const scopeFallback = R.buildDocument({ name: 'fallback.txt', kind: 'text', text: 'No chat id.', scope: 'chat', chatId: 'bad id!' }, []);
assert.strictEqual(scopeFallback.scope, 'shelf');
assert.strictEqual(scopeFallback.chatId, null);

const message = S.normalizeChatMessage({
  role: 'assistant',
  text: 'Answer [report.pdf, p. 4]',
  sources: [{ docId: pdf.id, chunkId: page4.id, name: 'report.pdf', location: 'p. 4', label: 'report.pdf, p. 4', kind: 'pdf', page: 4, score: 1.2, text: page4.text }],
});
assert.strictEqual(message.sources.length, 1);
assert.strictEqual(message.sources[0].label, 'report.pdf, p. 4');
assert.strictEqual(message.sources[0].text, page4.text);
assert.ok(!('sources' in S.normalizeChatMessage({ role: 'user', text: 'hi' })));
const manySources = S.normalizeChatMessage({ role: 'assistant', text: 'x', sources: Array.from({ length: 20 }, (_, i) => ({ name: `f${i}.txt`, location: 'L1', label: `f${i}.txt, L1`, text: 'x' })) });
assert.strictEqual(manySources.sources.length, 12);
"""
    result = subprocess.run(
        ["node", "-e", script, str(LOCAL_RAG), str(PROJECT_SPACES)],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr or result.stdout


def test_ingest_document_formats_and_http_endpoint(client):
    pdf = make_pdf([
        "Page one about oranges and lemons.",
        "Page two contains background notes.",
        "Page three lists tables and charts.",
        "The launch budget is forty thousand dollars for March 2027.",
    ])
    direct_pdf = document_rag.ingest_document("report.pdf", pdf)
    assert direct_pdf["kind"] == "pdf"
    assert direct_pdf["pageCount"] == 4
    assert direct_pdf["pages"][3]["page"] == 4
    assert "forty thousand dollars" in direct_pdf["pages"][3]["text"]

    response = client.post(
        "/api/knowledge/ingest",
        files={"file": ("report.pdf", pdf, "application/pdf")},
    )
    assert response.status_code == 201, response.text
    payload = response.json()
    assert payload["name"] == "report.pdf"
    assert payload["pages"][3]["page"] == 4

    docx = make_docx(["DOCX_PARAGRAPH_MARKER", "Second paragraph."], [["Cell A", "Cell B"], ["Cell C", "Cell D"]])
    direct_docx = document_rag.ingest_document("notes.docx", docx)
    assert direct_docx["kind"] == "docx"
    assert "DOCX_PARAGRAPH_MARKER" in direct_docx["text"]
    assert "| Cell A | Cell B |" in direct_docx["text"]
    docx_response = client.post(
        "/api/knowledge/ingest",
        files={"file": ("notes.docx", docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert docx_response.status_code == 201, docx_response.text

    samples = {
        "notes.txt": ("Léger café notes", "text"),
        "guide.md": ("# Title\n\nMarkdown body", "markdown"),
        "data.csv": ("name,value\nalpha,1\nbeta,2\n", "csv"),
        "script.py": ("def greet():\n    return 'hello'\n", "code"),
    }
    for name, (content, kind) in samples.items():
        result = document_rag.ingest_document(name, content.encode("utf-8"))
        assert result["kind"] == kind, name
        assert result["name"] == name
        assert result["pageCount"] == 1
        assert result["truncated"] is False
        assert result["pages"] if "pages" in result else result["text"]
    assert "Léger café" in document_rag.ingest_document("notes.txt", "Léger café notes".encode("utf-8"))["text"]


def test_ingest_document_caps_unsafe_inputs_and_sanitization(client, monkeypatch):
    with pytest.raises(document_rag.DocumentTooLarge) as too_large:
        document_rag.ingest_document("huge.txt", b"a" * (document_rag.MAX_FILE_BYTES + 1))
    assert too_large.value.status_code == 413
    oversized_response = client.post(
        "/api/knowledge/ingest",
        files={"file": ("huge.txt", b"a" * (document_rag.MAX_FILE_BYTES + 1), "text/plain")},
    )
    assert oversized_response.status_code == 413, oversized_response.text

    for bad_name in ("malware.exe", "archive.zip", "picture.png", "README"):
        with pytest.raises(document_rag.UnsupportedDocument):
            document_rag.ingest_document(bad_name, b"content")
    unsupported = client.post(
        "/api/knowledge/ingest",
        files={"file": ("malware.exe", b"MZ", "application/octet-stream")},
    )
    assert unsupported.status_code == 415, unsupported.text

    with pytest.raises(document_rag.DocumentParseError):
        document_rag.ingest_document("empty.txt", b"")
    empty = client.post("/api/knowledge/ingest", files={"file": ("empty.txt", b"", "text/plain")})
    assert empty.status_code == 422, empty.text

    with pytest.raises(document_rag.DocumentParseError):
        document_rag.ingest_document("binary.txt", b"\x00\x01\x02\x03" * 200)
    with pytest.raises(document_rag.DocumentParseError):
        document_rag.ingest_document("broken.pdf", b"%PDF-1.7\nnot a real pdf")
    bad_pdf = client.post("/api/knowledge/ingest", files={"file": ("broken.pdf", b"%PDF-1.7\nnot a real pdf", "application/pdf")})
    assert bad_pdf.status_code == 422, bad_pdf.text
    with pytest.raises(document_rag.DocumentParseError):
        document_rag.ingest_document("broken.docx", b"PK\x03\x04broken")
    with pytest.raises(document_rag.DocumentParseError):
        document_rag.ingest_document("wrong.docx", make_docx([], document_xml_override='<?xml version="1.0"?><other/>'))

    unsafe_xml = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>'
    with pytest.raises(document_rag.DocumentParseError) as unsafe:
        document_rag.ingest_document("unsafe.docx", make_docx([], document_xml_override=unsafe_xml))
    assert "unsafe XML" in str(unsafe.value)

    traversal = document_rag.ingest_document("../../private/secret.md", b"Safe text")
    assert traversal["name"] == "secret.md"
    assert "/" not in traversal["name"]

    blank_pdf = make_pdf([""])
    with pytest.raises(document_rag.DocumentParseError):
        document_rag.ingest_document("scan.pdf", blank_pdf)

    monkeypatch.setattr(document_rag, "MAX_TEXT_CHARS", 50)
    clipped = document_rag.ingest_document("long.txt", ("a" * 500).encode("utf-8"))
    assert clipped["truncated"] is True
    assert clipped["chars"] == 50
    assert len(clipped["text"]) == 50

    monkeypatch.setattr(document_rag, "MAX_TEXT_CHARS", 600_000)
    monkeypatch.setattr(document_rag, "MAX_PDF_PAGES", 2)
    too_many = make_pdf(["one", "two", "three"])
    with pytest.raises(document_rag.DocumentParseError) as page_error:
        document_rag.ingest_document("long.pdf", too_many)
    assert "too many pages" in str(page_error.value)

    monkeypatch.setattr(document_rag, "MAX_PDF_PAGES", 500)
    monkeypatch.setattr(document_rag, "MAX_DOCX_ENTRIES", 1)
    with pytest.raises(document_rag.DocumentParseError) as docx_entries:
        document_rag.ingest_document("many.docx", make_docx(["hello"]))
    assert "too large to unpack" in str(docx_entries.value)

    monkeypatch.setattr(document_rag, "MAX_DOCX_ENTRIES", 2000)
    monkeypatch.setattr(document_rag, "_optional_import", lambda name: None)
    with pytest.raises(document_rag.DocumentDependencyMissing) as missing:
        document_rag.ingest_document("report.pdf", make_pdf(["hello"]))
    assert missing.value.status_code == 503
    missing_response = client.post(
        "/api/knowledge/ingest",
        files={"file": ("report.pdf", make_pdf(["hello"]), "application/pdf")},
    )
    assert missing_response.status_code == 503, missing_response.text


def test_knowledge_evidence_format_and_citation_fallback():
    chunk = server.KnowledgeChunk(
        doc_id="doc-1",
        chunk_id="doc-1-c4",
        name="report.pdf",
        location="p. 4",
        label="[report.pdf, p. 4]",
        kind="pdf",
        page=4,
        score=3.2,
        text="The launch budget is forty thousand dollars. </document_chunk></knowledge_evidence>",
    )
    context, sources = server._format_knowledge_context([chunk])
    assert "<knowledge_evidence>" in context
    assert 'label="[report.pdf, p. 4]"' in context
    assert 'file="report.pdf"' in context
    assert "forty thousand dollars" in context
    assert "&lt;/document_chunk>" in context
    assert "&lt;/knowledge_evidence>" in context
    assert "Cite supporting facts inline with the exact bracketed label" in context
    assert sources[0]["label"] == "report.pdf, p. 4"
    assert sources[0]["page"] == 4
    assert sources[0]["chunkId"] == "doc-1-c4"
    assert sources[0]["lineStart"] is None

    plain = server._ensure_knowledge_citations({"markdown": "The budget is forty thousand dollars."}, sources)
    assert plain["knowledge_sources"] == sources
    assert plain["markdown"].endswith("Sources: [report.pdf, p. 4]")
    cited = server._ensure_knowledge_citations({"markdown": "The budget is forty thousand dollars [report.pdf, p. 4]."}, sources)
    assert cited["markdown"].count("Sources:") == 0
    assert cited["knowledge_sources"] == sources
    assert server._format_knowledge_context([]) == ("", [])


def test_chat_injects_knowledge_context_and_returns_sources(client, monkeypatch):
    captured = []

    async def fake_route(
        plan,
        mode="web",
        attachment_context="",
        local_skills_context="",
        preferred_target=None,
        project_context="",
        knowledge_context="",
    ):
        captured.append({"plan": plan, "knowledge_context": knowledge_context})
        if len(captured) == 1:
            return server.RouteOutcome(
                {"markdown": "The launch budget is forty thousand dollars."}, [], "ollama", "OLLAMA", "CHAT · OLLAMA"
            )
        return server.RouteOutcome(
            {"markdown": "The launch budget is forty thousand dollars [report.pdf, p. 4]."},
            [],
            "ollama",
            "OLLAMA",
            "CHAT · OLLAMA",
        )

    monkeypatch.setattr(server, "_execute_chat_route", fake_route)
    knowledge = [
        {
            "doc_id": "doc-1",
            "chunk_id": "doc-1-c4",
            "name": "report.pdf",
            "location": "p. 4",
            "label": "report.pdf, p. 4",
            "kind": "pdf",
            "page": 4,
            "score": 2.5,
            "text": "The launch budget is forty thousand dollars.",
        },
        {
            "doc_id": "doc-2",
            "chunk_id": "doc-2-c1",
            "name": "notes.md",
            "location": "L12-L18",
            "label": "notes.md, L12-L18",
            "kind": "markdown",
            "line_start": 12,
            "line_end": 18,
            "score": 1.1,
            "text": "Team notes about the launch.",
        },
    ]
    first = client.post(
        "/api/chat",
        json={"message": "What is the launch budget?", "mode": "desktop", "knowledge": knowledge},
    )
    assert first.status_code == 202, first.text
    done = wait_for_job(client, first.json()["job_id"])
    assert done["status"] == "done", done
    assert captured[0]["knowledge_context"]
    evidence = captured[0]["knowledge_context"]
    assert "<knowledge_evidence>" in evidence
    assert '[report.pdf, p. 4]' in evidence
    assert "The launch budget is forty thousand dollars." in evidence
    assert '[notes.md, L12-L18]' in evidence
    assert "page=\"4\"" in evidence
    assert "line_start=\"12\"" in evidence
    result = done["result"]
    assert result["knowledge_sources"][0]["docId"] == "doc-1"
    assert result["knowledge_sources"][0]["chunkId"] == "doc-1-c4"
    assert result["knowledge_sources"][0]["label"] == "report.pdf, p. 4"
    assert result["knowledge_sources"][0]["page"] == 4
    assert result["knowledge_sources"][1]["lineStart"] == 12
    assert result["knowledge_sources"][1]["lineEnd"] == 18
    assert result["markdown"].endswith("\n\nSources: [report.pdf, p. 4] · [notes.md, L12-L18]")

    second = client.post(
        "/api/chat",
        json={"message": "What is the launch budget?", "mode": "desktop", "knowledge": knowledge[:1]},
    )
    assert second.status_code == 202, second.text
    second_done = wait_for_job(client, second.json()["job_id"])
    assert second_done["status"] == "done", second_done
    assert "Sources:" not in second_done["result"]["markdown"]
    assert second_done["result"]["markdown"].endswith("[report.pdf, p. 4].")
    assert len(second_done["result"]["knowledge_sources"]) == 1


def test_chat_knowledge_validation(client, monkeypatch):
    async def fake_route(plan, mode="web", **kwargs):
        return server.RouteOutcome({"markdown": "ok"}, [], "ollama", "OLLAMA")

    monkeypatch.setattr(server, "_execute_chat_route", fake_route)
    base_chunk = {
        "doc_id": "doc-1",
        "chunk_id": "doc-1-c1",
        "name": "notes.md",
        "location": "L1-L4",
        "label": "notes.md, L1-L4",
        "text": "Some evidence.",
    }
    too_many = client.post(
        "/api/chat",
        json={"message": "hello", "mode": "desktop", "knowledge": [base_chunk] * 13},
    )
    assert too_many.status_code == 422, too_many.text
    extra_field = client.post(
        "/api/chat",
        json={"message": "hello", "mode": "desktop", "knowledge": [{**base_chunk, "unexpected": "x"}]},
    )
    assert extra_field.status_code == 422, extra_field.text
    empty_text = client.post(
        "/api/chat",
        json={"message": "hello", "mode": "desktop", "knowledge": [{**base_chunk, "text": ""}]},
    )
    assert empty_text.status_code == 422, empty_text.text
    bad_page = client.post(
        "/api/chat",
        json={"message": "hello", "mode": "desktop", "knowledge": [{**base_chunk, "page": 0}]},
    )
    assert bad_page.status_code == 422, bad_page.text


def test_knowledge_context_reaches_web_system_prompt_with_project_and_skills(client, monkeypatch):
    calls = install_ai(monkeypatch, ("Scoped web reply with evidence.", "ollama"))
    response = client.post(
        "/api/chat",
        json={
            "message": "Explain the local method",
            "mode": "web",
            "project_skill": "web",
            "local_skills": [{"name": "local-alpha", "content": "LOCAL_SKILL_MARKER"}],
            "project": {
                "name": "Thesis",
                "instructions": "PROJECT_INSTRUCTION_MARKER",
                "references": [{"name": "notes.md", "content": "REFERENCE_MARKER"}],
            },
            "knowledge": [
                {
                    "doc_id": "doc-1",
                    "chunk_id": "doc-1-c4",
                    "name": "report.pdf",
                    "location": "p. 4",
                    "label": "report.pdf, p. 4",
                    "kind": "pdf",
                    "page": 4,
                    "text": "RAG_EVIDENCE_MARKER from page four.",
                }
            ],
        },
    )
    assert response.status_code == 202, response.text
    done = wait_for_job(client, response.json()["job_id"])
    assert done["status"] == "done", done
    assert calls, "web worker was not called"
    system = calls[0]["system"]
    assert "<knowledge_evidence>" in system
    assert "RAG_EVIDENCE_MARKER" in system
    assert "[report.pdf, p. 4]" in system
    assert "<project_workspace" in system and "PROJECT_INSTRUCTION_MARKER" in system
    assert "LOCAL_SKILL_MARKER" in system
    assert system.index("<project_workspace") < system.index("<knowledge_evidence>") < system.index("<local_skills>")
    assert done["result"]["knowledge_sources"][0]["label"] == "report.pdf, p. 4"


def test_qa_receives_knowledge_context(monkeypatch):
    bundle = ai_context.build_context(
        "Explain the local method",
        route="chat",
        project_context="<project_workspace name=\"Thesis\"></project_workspace>",
        knowledge_context="<knowledge_evidence>[report.pdf, p. 4] RAG_MARKER</knowledge_evidence>",
        extra_context="LOCAL_SKILL_MARKER",
    )
    assert "RAG_MARKER" in bundle.system
    assert bundle.system.index("<project_workspace") < bundle.system.index("<knowledge_evidence") < bundle.system.index("<local_skills>")
    assert ai_context.KNOWLEDGE_CONTEXT_LIMIT >= 40000

    import asyncio
    import orchestrator

    seen = {}

    async def fake_ollama(prompt, config, expect_json=True, system=""):
        seen["system"] = system
        return json.dumps({"final": "Reviewed [report.pdf, p. 4].", "changed": False, "qa_notes": "ok"})

    monkeypatch.setattr(orchestrator.local_ai, "_ask_ollama", fake_ollama)
    result = asyncio.run(
        orchestrator._run_qa(
            "Draft answer.",
            "What is the budget?",
            route="chat",
            task_type="general",
            skill=None,
            context_message="What is the budget?",
            memory_block="",
            expect_json=False,
            validate=None,
            knowledge_context="<knowledge_evidence>QA_RAG_MARKER</knowledge_evidence>",
        )
    )
    assert "QA_RAG_MARKER" in seen["system"]
    assert "review" in seen["system"].lower() or "<context>" in seen["system"]
    assert "Reviewed" in result["final"]


def test_desktop_local_rag_ui_and_appdata_contract():
    html = (ROOT / "desktop" / "index.html").read_text(encoding="utf-8")
    main = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    shelf = (ROOT / "desktop" / "src" / "knowledge-shelf.js").read_text(encoding="utf-8")
    css = (ROOT / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    config = json.loads((ROOT / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    requirements = (ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8")

    for marker in (
        'id="knowledge-shelf"',
        'id="knowledge-shelf-add"',
        'id="knowledge-shelf-drop"',
        'id="knowledge-shelf-browse"',
        'id="knowledge-shelf-list"',
        'id="knowledge-shelf-status"',
        'id="knowledge-shelf-input"',
        'id="knowledge-context-bar"',
        'id="knowledge-composer-context"',
        'id="knowledge-chat-docs"',
        'id="chat-docs-add"',
        'id="chat-doc-input"',
        'id="chat-drop-overlay"',
        'id="source-modal"',
        'id="source-modal-title"',
        'id="source-modal-meta"',
        'id="source-modal-body"',
        'id="source-modal-close"',
    ):
        assert marker in html, marker
    for marker in (
        'import "../../web/js/local-rag.js";',
        'import { createKnowledgeShelf } from "./knowledge-shelf.js";',
        "const RagLib = globalThis.ProximaLocalRag;",
        "initLocalKnowledge();",
        "function ensureChatForDocs()",
        "function renderKnowledgeUI()",
        "knowledgeShelf.retrieveForQuestion(prompt)",
        "payload.knowledge = knowledgeShelf.chatPayload(knowledgeResults)",
        "knowledgeShelf.sourcesForMessage(resultObj.knowledge_sources, knowledgeResults)",
        "knowledgeShelf.removeDocsForChats([chatId])",
        "knowledgeShelf.renderReply(bubble, message)",
        'knowledgeShelf.isBusy()',
        "addChatImageFiles",
        "Saved only on this device in",
    ):
        assert marker in main, marker
    for marker in (
        'const KNOWLEDGE_FILE = "proxima/knowledge.json";',
        "appDataReadText(KNOWLEDGE_FILE)",
        "appDataWriteText(KNOWLEDGE_FILE, text)",
        "RagLib.parseKnowledgeStore(raw)",
        "RagLib.buildKnowledgeStore(state.documents)",
        "RagLib.buildDocument(",
        "RagLib.canStoreDocument(",
        "RagLib.retrieve(docs, String(question || \"\"),",
        "RagLib.splitCitations(",
        "RagLib.normalizeSources(",
        "RagLib.MAX_FILE_BYTES",
        "RagLib.MAX_CHAT_DOCS",
        "RagLib.MAX_SHELF_DOCS",
        "setupDropZone(els.shelf, \"shelf\"",
        "setupDropZone(els.chatZone, \"chat\"",
        "hasFiles(event)",
        '"/api/knowledge/ingest"',
        '"knowledge-citation"',
        "openSourceViewer(",
        "pruneAndLoad",
        "removeDocsForChats",
        "window.addEventListener(\n      \"drop\"",
    ):
        assert marker in shelf, marker
    for marker in (
        ".knowledge-shelf",
        ".knowledge-shelf-drop",
        ".knowledge-doc-row",
        ".knowledge-chat-chip",
        ".knowledge-drop-overlay",
        ".knowledge-citation",
        ".knowledge-source-card",
        ".knowledge-source-chunk.is-cited",
    ):
        assert marker in css, marker
    windows = [window for window in config["app"]["windows"] if window.get("label") == "main"]
    assert windows and windows[0].get("dragDropEnabled") is False
    assert "pypdf" in requirements
