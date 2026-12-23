"""File attachment uploads, parsing, prompt injection, and UI wiring."""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from PIL import Image

import server
from conftest import install_ai, wait_for_job


@pytest.fixture(autouse=True)
def _clear_attachment_store():
    with server._ATTACHMENT_LOCK:
        server._ATTACHMENTS.clear()
    yield
    with server._ATTACHMENT_LOCK:
        server._ATTACHMENTS.clear()


def upload(client, name, data, mime="application/octet-stream"):
    return client.post("/api/attachments", files={"file": (name, data, mime)})


def make_pdf(text="Quarterly revenue reached 42 million dollars.") -> bytes:
    fitz = None
    for module_name in ("pymupdf", "fitz"):
        try:
            fitz = __import__(module_name)
            break
        except ImportError:
            continue
    if fitz is None:
        pytest.skip("No PDF writer available to build a test PDF")
    document = fitz.open()
    page = document.new_page()
    page.insert_text((72, 72), text)
    data = document.tobytes()
    document.close()
    return data


def make_docx() -> bytes:
    document_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Project plan for solar buses.</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Cost</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>4 million</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:t>Final paragraph.</w:t></w:r></w:p>
  </w:body>
</w:document>"""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", document_xml)
    return buffer.getvalue()


def test_valid_text_code_markdown_and_csv_uploads_parse_cleanly(client):
    text_response = upload(client, "notes.txt", b"\xef\xbb\xbfFirst line\r\nSecond line\r\n", "text/plain")
    assert text_response.status_code == 201
    text_body = text_response.json()
    assert text_body["name"] == "notes.txt"
    assert text_body["kind"] == "text"
    assert text_body["mime"] == "text/plain"
    assert text_body["size"] == 28
    assert text_body["text"] == "First line\nSecond line"
    assert text_body["extracted_text"] == text_body["text"]
    assert text_body["attachment"]["id"] == text_body["id"]
    assert text_body["id"].startswith("att-")

    code_response = upload(client, "script.py", b"def add(a, b):\n    return a + b\n", "text/x-python")
    assert code_response.status_code == 201
    code_body = code_response.json()
    assert code_body["kind"] == "code"
    assert code_body["text"] == "def add(a, b):\n    return a + b"

    markdown_response = upload(client, "readme.md", b"# Title\n\nSome **markdown**.\n", "text/markdown")
    assert markdown_response.status_code == 201
    markdown_body = markdown_response.json()
    assert markdown_body["kind"] == "markdown"
    assert "**markdown**" in markdown_body["text"]

    csv_response = upload(client, "scores.csv", b"name,score\nAda,95\nLinus,88\n", "text/csv")
    assert csv_response.status_code == 201
    csv_body = csv_response.json()
    assert csv_body["kind"] == "csv"
    assert csv_body["mime"] == "text/csv"
    assert "| name | score |" in csv_body["text"]
    assert "| Ada | 95 |" in csv_body["text"]
    assert "| Linus | 88 |" in csv_body["text"]


def test_valid_pdf_docx_and_image_uploads(client):
    pdf_response = upload(client, "report.pdf", make_pdf(), "application/pdf")
    assert pdf_response.status_code == 201
    pdf_body = pdf_response.json()
    assert pdf_body["kind"] == "pdf"
    assert "Quarterly revenue reached 42 million dollars." in pdf_body["text"]
    assert pdf_body["chars"] > 0
    assert pdf_body["mime"] == "application/pdf"

    docx_response = upload(client, "plan.docx", make_docx(), "application/octet-stream")
    assert docx_response.status_code == 201
    docx_body = docx_response.json()
    assert docx_body["kind"] == "docx"
    assert "Project plan for solar buses." in docx_body["text"]
    assert "| Metric | Value |" in docx_body["text"]
    assert "| Cost | 4 million |" in docx_body["text"]
    assert "Final paragraph." in docx_body["text"]

    buffer = io.BytesIO()
    Image.new("RGB", (120, 80), "red").save(buffer, format="PNG")
    image_response = upload(client, "photo.png", buffer.getvalue(), "image/png")
    assert image_response.status_code == 201
    image_body = image_response.json()
    assert image_body["kind"] == "image"
    assert image_body["mime"] == "image/png"
    assert image_body["width"] == 120 and image_body["height"] == 80
    assert image_body["text"] == ""
    assert image_body["chars"] == 0


def test_chat_injects_uploaded_attachment_and_returns_history_metadata(client, monkeypatch):
    upload_response = upload(client, "notes.txt", b"The secret launch code is ORBIT-7.", "text/plain")
    assert upload_response.status_code == 201
    attachment_id = upload_response.json()["id"]
    calls = install_ai(monkeypatch, ("## Summary\n\nLaunch code found.", "ollama"))

    response = client.post(
        "/api/chat",
        json={
            "message": "Explain this note.",
            "attachments": [{"id": attachment_id, "name": "notes.txt"}],
        },
    )
    assert response.status_code == 202
    job = response.json()
    assert "secret launch code" not in " ".join(job.get("message", ""))
    assert job["attachments"] == [
        {
            "id": attachment_id,
            "name": "notes.txt",
            "extension": ".txt",
            "mime": "text/plain",
            "size": 34,
            "kind": "text",
            "chars": 34,
            "truncated": False,
            "created_at": job["attachments"][0]["created_at"],
        }
    ]
    assert "text" not in job["attachments"][0]

    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["result"]["markdown"] == "## Summary\n\nLaunch code found."
    assert done["result"]["attachments"][0]["id"] == attachment_id
    assert calls and "The secret launch code is ORBIT-7." in calls[0]["prompt"]
    assert 'name="notes.txt"' in calls[0]["prompt"]
    assert "<attachments>" in calls[0]["prompt"]


def test_chat_injects_csv_image_and_inline_attachments(client, monkeypatch):
    csv_upload = upload(client, "scores.csv", b"name,score\nAda,95\nLinus,88\n", "text/csv")
    assert csv_upload.status_code == 201
    buffer = io.BytesIO()
    Image.new("RGB", (64, 32), "blue").save(buffer, format="PNG")
    image_upload = upload(client, "diagram.png", buffer.getvalue(), "image/png")
    assert image_upload.status_code == 201
    calls = install_ai(monkeypatch, ("Answer", "ollama"))

    response = client.post(
        "/api/chat",
        json={
            "message": "Use these files.",
            "attachment_ids": [csv_upload.json()["id"]],
            "attachments": [
                {"id": image_upload.json()["id"]},
                {"name": "inline.md", "text": "Inline fact number 42."},
            ],
        },
    )
    assert response.status_code == 202
    done = wait_for_job(client, response.json()["job_id"])
    assert done["status"] == "done"
    prompt = calls[0]["prompt"]
    assert "| Ada | 95 |" in prompt
    assert "| Linus | 88 |" in prompt
    assert "Image attachment: diagram.png" in prompt
    assert "64×32 px" in prompt
    assert "Inline fact number 42." in prompt
    assert [item["name"] for item in done["attachments"]] == ["scores.csv", "diagram.png", "inline.md"]


def test_attachment_only_chat_is_allowed_and_empty_chat_still_fails(client, monkeypatch):
    upload_response = upload(client, "only.txt", b"Only attachment fact 99.", "text/plain")
    assert upload_response.status_code == 201
    calls = install_ai(monkeypatch, ("Attached summary", "ollama"))
    response = client.post(
        "/api/chat",
        json={"message": "", "attachments": [{"id": upload_response.json()["id"]}]},
    )
    assert response.status_code == 202
    job = response.json()
    assert job["message"] == "Summarize the attached file."
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert "Only attachment fact 99." in calls[0]["prompt"]
    assert "Summarize the attached file." in calls[0]["prompt"]

    empty = client.post("/api/chat", json={"message": "   "})
    assert empty.status_code == 422


def test_inline_attachment_truncation_and_kind_metadata_are_accurate():
    exact_items, exact_public = server._resolve_chat_attachments(
        [server.ChatAttachment(name="exact.txt", text="a" * server.MAX_ATTACHMENT_TEXT_CHARS)], []
    )
    assert exact_public[0]["chars"] == server.MAX_ATTACHMENT_TEXT_CHARS
    assert exact_public[0]["truncated"] is False
    assert len(exact_items[0]["text"]) == server.MAX_ATTACHMENT_TEXT_CHARS

    long_items, long_public = server._resolve_chat_attachments(
        [server.ChatAttachment(name="long.txt", text="a" * (server.MAX_ATTACHMENT_TEXT_CHARS + 1))], []
    )
    assert long_public[0]["chars"] == server.MAX_ATTACHMENT_TEXT_CHARS + 1
    assert long_public[0]["truncated"] is True
    assert "truncated at" in long_items[0]["text"]

    items, public = server._resolve_chat_attachments(
        [server.ChatAttachment(name="note.txt", text="Visible inline text", kind="image")], []
    )
    assert public[0]["kind"] == "text"
    prompt = server._attachment_prompt_context(items)
    assert "Visible inline text" in prompt


def test_chat_rejects_missing_attachment_id_and_too_many_attachments(client):
    missing = client.post(
        "/api/chat",
        json={"message": "Read this.", "attachments": [{"id": "att-does-not-exist"}]},
    )
    assert missing.status_code == 404
    assert "not found" in missing.json()["detail"]

    too_many = client.post(
        "/api/chat",
        json={
            "message": "Read these.",
            "attachments": [{"name": f"note-{index}.txt", "text": "fact"} for index in range(server.MAX_ATTACHMENTS_PER_MESSAGE + 1)],
        },
    )
    assert too_many.status_code == 422
    assert "up to" in too_many.json()["detail"]


def test_upload_rejects_oversized_file(client, monkeypatch):
    assert server.MAX_ATTACHMENT_BYTES == 10 * 1024 * 1024
    monkeypatch.setattr(server, "MAX_ATTACHMENT_BYTES", 1024)
    accepted = upload(client, "fits.txt", b"a" * 1024, "text/plain")
    assert accepted.status_code == 201
    rejected = upload(client, "big.txt", b"a" * 1025, "text/plain")
    assert rejected.status_code == 413
    assert "too large" in rejected.json()["detail"].lower()
    assert "1.0 KB" in rejected.json()["detail"]


def test_upload_rejects_unsupported_extensions(client):
    for name in ("malware.exe", "archive.zip", "sheet.xlsx", "noextension"):
        response = upload(client, name, b"tiny", "application/octet-stream")
        assert response.status_code == 415, name
        detail = response.json()["detail"]
        assert "Unsupported file type" in detail
        assert ".pdf" in detail and ".docx" in detail and ".txt" in detail and ".py" in detail
    empty = upload(client, "empty.txt", b"", "text/plain")
    assert empty.status_code == 422
    assert "empty" in empty.json()["detail"].lower()


def test_missing_pdf_parser_dependency_is_graceful(client, monkeypatch):
    import importlib

    def fake_optional_import(module_name):
        if module_name in {"pypdf", "pymupdf", "fitz"}:
            return None
        return importlib.import_module(module_name)

    monkeypatch.setattr(server, "_optional_import", fake_optional_import)
    response = upload(client, "report.pdf", b"%PDF-1.4\n%fake\n", "application/pdf")
    assert response.status_code == 503
    detail = response.json()["detail"]
    assert "PDF parsing is not available" in detail
    assert "pypdf" in detail and "PyMuPDF" in detail


def test_corrupt_pdf_and_docx_are_rejected_without_server_errors(client):
    bad_pdf = upload(client, "broken.pdf", b"this is not a pdf", "application/pdf")
    assert bad_pdf.status_code in (422, 503)
    if bad_pdf.status_code == 422:
        assert "PDF" in bad_pdf.json()["detail"]

    bad_docx = upload(client, "broken.docx", b"this is not a zip archive", "application/octet-stream")
    assert bad_docx.status_code == 422
    assert "DOCX" in bad_docx.json()["detail"]

    empty_zip = io.BytesIO()
    with zipfile.ZipFile(empty_zip, "w") as archive:
        archive.writestr("other.xml", "<x/>")
    missing_document = upload(client, "nodoc.docx", empty_zip.getvalue(), "application/octet-stream")
    assert missing_document.status_code == 422


def test_streamed_upload_body_is_capped(client, monkeypatch):
    class FakeRequest:
        async def stream(self):
            yield b"a" * 1024
            yield b"b" * 2048

    import asyncio

    with pytest.raises(server.AttachmentTooLarge):
        asyncio.run(server._read_request_body_capped(FakeRequest(), 2048))

    monkeypatch.setattr(server, "MAX_ATTACHMENT_REQUEST_BYTES", 2048)
    boundary = "----proxima-limit"
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"big.txt\"\r\n"
        "Content-Type: text/plain\r\n\r\n"
    ).encode() + b"x" * 5000 + f"\r\n--{boundary}--\r\n".encode()

    def chunks():
        yield body[:1024]
        yield body[1024:]

    response = client.post(
        "/api/attachments",
        content=chunks(),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    assert response.status_code == 413
    assert "too large" in response.json()["detail"].lower()


def test_upload_alias_json_upload_and_fetch(client):
    alias = client.post("/api/upload", files={"file": ("alias.md", b"# Alias", "text/markdown")})
    assert alias.status_code == 201
    alias_body = alias.json()
    fetched = client.get(f"/api/attachments/{alias_body['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["text"] == "# Alias"
    missing = client.get("/api/attachments/att-missing")
    assert missing.status_code == 404

    import base64

    json_upload = client.post(
        "/api/attachments",
        json={
            "filename": "base64.txt",
            "content_base64": base64.b64encode(b"Base64 text").decode("ascii"),
        },
    )
    assert json_upload.status_code == 201
    assert json_upload.json()["text"] == "Base64 text"


def test_web_ui_has_attachment_picker_drop_zone_chips_and_history_rendering():
    html = (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")
    for token in (
        'id="attachment-input"',
        'type="file"',
        "multiple",
        'accept=".pdf,.docx,.txt,.md,.csv,.py',
        ".png,.jpg,.jpeg,.gif,.webp,.bmp,.tif,.tiff,.svg",
        'id="attachment-chips"',
        'id="attach-button"',
        'id="composer-box"',
        "dragenter",
        "dragover",
        "dragleave",
        "drop",
        "Drop files inside the chat composer",
        "Remove attachment",
        "apiFetch('/api/attachments'",
        "new FormData()",
        "pendingAttachments",
        "userMsg.attachments = historyAttachments",
        "assistantMsg.request.attachments",
        "msg-attachments",
        "normalizeHistoryAttachments",
        "attachmentChipNode",
    ):
        assert token in html, token
