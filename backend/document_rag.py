"""Safe, local document extraction for Proxima's private Knowledge Shelf.

No network calls, external vector stores, or API keys are used. Files are
parsed in memory and the desktop stores the extracted chunks in
``AppData/proxima/knowledge.json``.
"""
from __future__ import annotations

import csv
import io
import mimetypes
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_TEXT_CHARS = 600_000
MAX_PDF_PAGES = 500
MAX_PDF_PAGE_CHARS = 100_000
MAX_DOCX_ENTRIES = 2000
MAX_DOCX_XML_BYTES = 20 * 1024 * 1024
MAX_DOCX_ARCHIVE_BYTES = 100 * 1024 * 1024

KIND_BY_EXTENSION: dict[str, str] = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".txt": "text",
    ".tex": "text",
    ".rst": "text",
    ".log": "text",
    ".md": "markdown",
    ".markdown": "markdown",
    ".csv": "csv",
    ".tsv": "csv",
}
CODE_EXTENSIONS = {
    ".py", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".json", ".html", ".htm",
    ".css", ".scss", ".less", ".xml", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
    ".sh", ".bash", ".zsh", ".ps1", ".bat", ".cmd", ".c", ".h", ".cc", ".cpp", ".cxx",
    ".hpp", ".hh", ".cs", ".java", ".kt", ".kts", ".go", ".rs", ".rb", ".php", ".swift",
    ".sql", ".r", ".lua", ".vue", ".svelte", ".astro", ".pl", ".scala", ".dart", ".ex",
    ".exs", ".hs", ".ml", ".clj", ".gradle", ".properties",
}
for _extension in CODE_EXTENSIONS:
    KIND_BY_EXTENSION[_extension] = "code"

SUPPORTED_EXTENSIONS = frozenset(KIND_BY_EXTENSION)
SUPPORTED_LABEL = ".pdf, .docx, .txt, .md, .csv, and source code files"

MIME_FALLBACKS = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".json": "application/json",
    ".html": "text/html",
    ".htm": "text/html",
    ".css": "text/css",
    ".xml": "application/xml",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".py": "text/x-python",
    ".js": "text/javascript",
}


class DocumentError(ValueError):
    status_code = 422

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        if status_code is not None:
            self.status_code = status_code


class DocumentTooLarge(DocumentError):
    status_code = 413


class UnsupportedDocument(DocumentError):
    status_code = 415


class DocumentDependencyMissing(DocumentError):
    status_code = 503


class DocumentParseError(DocumentError):
    status_code = 422


def size_label(size: int) -> str:
    value = max(0, int(size))
    if value < 1024:
        return f"{value} B"
    if value < 1024 * 1024:
        return f"{value / 1024:.1f} KB"
    return f"{value / (1024 * 1024):.1f} MB"


def sanitize_filename(raw_name: Any) -> str:
    text = str(raw_name or "").replace("\\", "/")
    name = text.rsplit("/", 1)[-1]
    name = unicodedata.normalize("NFC", name)
    name = "".join(ch for ch in name if ch.isprintable() and ch not in "\r\n\t").strip()
    if not name:
        return ""
    if len(name) > 160:
        suffix = Path(name).suffix[:16]
        name = name[: max(1, 160 - len(suffix))] + suffix
    return name


def _clean_error(exc: Exception, limit: int = 140) -> str:
    return " ".join(str(exc).split())[:limit]


def _optional_import(module_name: str) -> Any | None:
    try:
        return __import__(module_name)
    except ImportError:
        return None
    except Exception:  # noqa: BLE001 - a broken optional package must not crash ingestion
        return None


def _normalize_extracted_text(value: str) -> str:
    text = value.replace("\ufeff", "").replace("\x00", "")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = "".join(ch for ch in text if ch in "\n\t" or ord(ch) >= 32)
    lines = [line.rstrip() for line in text.split("\n")]
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _decode_text(data: bytes) -> str:
    if not data:
        return ""
    if data.startswith(b"\xff\xfe") or data.startswith(b"\xfe\xff"):
        text = data.decode("utf-16", "replace")
    elif data.startswith(b"\xef\xbb\xbf"):
        text = data.decode("utf-8-sig", "replace")
    elif b"\x00" in data[:4096]:
        raise DocumentParseError("This file looks like binary data, not readable text.")
    else:
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            try:
                text = data.decode("cp1252")
            except UnicodeDecodeError:
                text = data.decode("latin-1")
    sample = text[:8192]
    if sample:
        bad = sum(1 for ch in sample if (ord(ch) < 32 and ch not in "\n\t\r") or ch == "\x7f")
        if bad / len(sample) > 0.05:
            raise DocumentParseError("This file looks like binary data, not readable text.")
    return _normalize_extracted_text(text)


def _docx_paragraph_text(paragraph: Any) -> str:
    pieces: list[str] = []
    for node in paragraph.iter():
        tag = node.tag.rsplit("}", 1)[-1] if isinstance(node.tag, str) else ""
        if tag == "t" and node.text:
            pieces.append(node.text)
        elif tag == "tab":
            pieces.append("\t")
        elif tag in ("br", "cr"):
            pieces.append("\n")
    return "".join(pieces).strip()


def _markdown_table(rows: list[list[str]], max_columns: int = 60) -> str:
    cleaned: list[list[str]] = []
    for row in rows:
        cells = [
            " ".join(str(cell or "").replace("\r", " ").replace("\n", " ").split())[:300].replace("|", "\\|")
            for cell in list(row)[:max_columns]
        ]
        if any(cell for cell in cells):
            cleaned.append(cells)
    if not cleaned:
        return ""
    width = max(len(row) for row in cleaned)
    if width <= 1:
        return "\n".join(row[0] if row else "" for row in cleaned)
    lines = [
        "| " + " | ".join(cleaned[0] + [""] * (width - len(cleaned[0]))) + " |",
        "| " + " | ".join(["---"] * width) + " |",
    ]
    for row in cleaned[1:]:
        lines.append("| " + " | ".join(row + [""] * (width - len(row))) + " |")
    return "\n".join(lines)


def _extract_docx_text(data: bytes) -> str:
    namespace = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_DOCX_ENTRIES or sum(info.file_size for info in infos) > MAX_DOCX_ARCHIVE_BYTES:
                raise DocumentParseError("This DOCX file is too large to unpack safely.")
            target = next((info for info in infos if info.filename == "word/document.xml"), None)
            if target is None:
                raise DocumentParseError("Could not read this DOCX file. It is not a Word document.")
            if target.file_size > MAX_DOCX_XML_BYTES:
                raise DocumentParseError("This DOCX document is too large to read safely.")
            xml_bytes = archive.read(target)
    except DocumentError:
        raise
    except zipfile.BadZipFile as exc:
        raise DocumentParseError("Could not read this DOCX file. It may be damaged or not a Word document.") from exc
    except (OSError, RuntimeError, ValueError) as exc:
        raise DocumentParseError("Could not read this DOCX archive. It may be damaged.") from exc
    head = xml_bytes[:4096].upper()
    if b"<!DOCTYPE" in head or b"<!ENTITY" in head:
        raise DocumentParseError("This DOCX file contains unsafe XML declarations and was not parsed.")
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise DocumentParseError("Could not read the text in this DOCX file.") from exc
    body = root.find(f"{namespace}body")
    if body is None:
        raise DocumentParseError("No readable text was found in this DOCX file.")
    blocks: list[str] = []

    def walk(container: Any) -> None:
        for child in list(container):
            tag = child.tag.rsplit("}", 1)[-1] if isinstance(child.tag, str) else ""
            if tag == "p":
                text = _docx_paragraph_text(child)
                if text:
                    blocks.append(text)
            elif tag == "tbl":
                rows: list[list[str]] = []
                for row in child.findall(f"{namespace}tr"):
                    cells: list[str] = []
                    for cell in row.findall(f"{namespace}tc"):
                        paragraphs = [_docx_paragraph_text(p) for p in cell.iter(f"{namespace}p")]
                        cells.append(" ".join(part for part in paragraphs if part))
                    if any(cells):
                        rows.append(cells)
                table = _markdown_table(rows)
                if table:
                    blocks.append(table)
            elif tag == "sdt":
                content = child.find(f"{namespace}sdtContent")
                if content is not None:
                    walk(content)

    walk(body)
    return _normalize_extracted_text("\n\n".join(blocks))


def _extract_pdf_pages(data: bytes) -> tuple[list[dict[str, Any]], bool, int]:
    errors: list[str] = []
    reader_cls: Any = None
    pypdf_module = _optional_import("pypdf")
    if pypdf_module is not None:
        reader_cls = getattr(pypdf_module, "PdfReader", None)
    if reader_cls is not None:
        try:
            reader = reader_cls(io.BytesIO(data))
            if getattr(reader, "is_encrypted", False):
                try:
                    decrypted = reader.decrypt("")
                except Exception as exc:  # noqa: BLE001
                    raise DocumentParseError("This PDF is password-protected. Remove the password and try again.") from exc
                if not decrypted:
                    raise DocumentParseError("This PDF is password-protected. Remove the password and try again.")
            pages = reader.pages
            page_count = len(pages)
            if page_count > MAX_PDF_PAGES:
                raise DocumentParseError(f"This PDF has too many pages. The limit is {MAX_PDF_PAGES} pages.")
            extracted: list[dict[str, Any]] = []
            used = 0
            truncated = False
            for index in range(page_count):
                page_text = pages[index].extract_text() or ""
                page_text = _normalize_extracted_text(page_text)[:MAX_PDF_PAGE_CHARS]
                if not page_text:
                    continue
                remaining = MAX_TEXT_CHARS - used
                if remaining <= 0:
                    truncated = True
                    break
                if len(page_text) > remaining:
                    page_text = page_text[:remaining].rstrip()
                    truncated = True
                if page_text:
                    extracted.append({"page": index + 1, "text": page_text})
                    used += len(page_text)
                if truncated:
                    break
            if extracted:
                return extracted, truncated, page_count
            errors.append("no text")
        except DocumentError:
            raise
        except Exception as exc:  # noqa: BLE001
            errors.append(_clean_error(exc, 120))
    fitz_module = _optional_import("pymupdf") or _optional_import("fitz")
    if fitz_module is not None:
        document: Any = None
        try:
            document = fitz_module.open(stream=data, filetype="pdf")
            if getattr(document, "needs_pass", False) or getattr(document, "is_encrypted", False):
                raise DocumentParseError("This PDF is password-protected. Remove the password and try again.")
            page_count = int(getattr(document, "page_count", 0) or 0)
            if page_count > MAX_PDF_PAGES:
                raise DocumentParseError(f"This PDF has too many pages. The limit is {MAX_PDF_PAGES} pages.")
            extracted = []
            used = 0
            truncated = False
            for index in range(page_count):
                page = document.load_page(index) if hasattr(document, "load_page") else document[index]
                page_text = page.get_text("text") or ""
                page_text = _normalize_extracted_text(page_text)[:MAX_PDF_PAGE_CHARS]
                if not page_text:
                    continue
                remaining = MAX_TEXT_CHARS - used
                if remaining <= 0:
                    truncated = True
                    break
                if len(page_text) > remaining:
                    page_text = page_text[:remaining].rstrip()
                    truncated = True
                if page_text:
                    extracted.append({"page": index + 1, "text": page_text})
                    used += len(page_text)
                if truncated:
                    break
            if extracted:
                return extracted, truncated, page_count
            errors.append("no text")
        except DocumentError:
            raise
        except Exception as exc:  # noqa: BLE001
            errors.append(_clean_error(exc, 120))
        finally:
            if document is not None:
                try:
                    document.close()
                except Exception:  # noqa: BLE001
                    pass
    if reader_cls is None and fitz_module is None:
        raise DocumentDependencyMissing(
            "PDF parsing is not available on this server. Install pypdf or PyMuPDF to read PDF files."
        )
    if errors and all("no text" in item for item in errors):
        raise DocumentParseError("No readable text was found in this PDF. Scanned PDFs need OCR before upload.")
    raise DocumentParseError("Could not read this PDF. It may be damaged or password-protected.")


def _mime_for(name: str, extension: str) -> str:
    if extension in MIME_FALLBACKS:
        return MIME_FALLBACKS[extension]
    guessed = mimetypes.guess_type(name)[0]
    return guessed or "text/plain" if extension in KIND_BY_EXTENSION else "application/octet-stream"


def ingest_document(filename: Any, data: bytes) -> dict[str, Any]:
    """Safely parse one uploaded document and return page text for local chunking."""
    name = sanitize_filename(filename)
    if not name:
        raise DocumentParseError("Add a file name and try again.")
    extension = Path(name).suffix.lower()
    if extension not in KIND_BY_EXTENSION:
        shown = extension or "no extension"
        raise UnsupportedDocument(f"Unsupported file type ({shown}). Use {SUPPORTED_LABEL}.")
    if len(data) > MAX_FILE_BYTES:
        raise DocumentTooLarge(
            f"'{name}' is too large. The limit is {size_label(MAX_FILE_BYTES)} per file."
        )
    if not data:
        raise DocumentParseError(f"'{name}' is empty.")
    kind = KIND_BY_EXTENSION[extension]
    mime = _mime_for(name, extension)
    pages: list[dict[str, Any]] = []
    text = ""
    page_count = 1
    truncated = False
    try:
        if kind == "pdf":
            if b"%PDF-" not in data[:1024]:
                raise DocumentParseError("Could not read this PDF. It is not a valid PDF file.")
            pages, truncated, page_count = _extract_pdf_pages(data)
            chars = sum(len(page["text"]) for page in pages)
        elif kind == "docx":
            text = _extract_docx_text(data)
            if not text:
                raise DocumentParseError(f"No readable text was found in '{name}'.")
            chars = len(text)
            if chars > MAX_TEXT_CHARS:
                text = text[:MAX_TEXT_CHARS].rstrip()
                chars = len(text)
                truncated = True
        else:
            text = _decode_text(data)
            if kind == "code":
                text = text.strip("\n")
            if not text:
                raise DocumentParseError(f"No readable text was found in '{name}'.")
            chars = len(text)
            if chars > MAX_TEXT_CHARS:
                text = text[:MAX_TEXT_CHARS].rstrip()
                chars = len(text)
                truncated = True
    except DocumentError:
        raise
    except ImportError as exc:
        raise DocumentDependencyMissing(
            "Parsing this file needs an optional parser package. Install pypdf or PyMuPDF for PDF files."
        ) from exc
    except Exception as exc:  # noqa: BLE001
        raise DocumentParseError(f"Could not read '{name}'. {_clean_error(exc)}") from exc
    if kind == "pdf":
        if not pages:
            raise DocumentParseError(f"No readable text was found in '{name}'.")
    elif not text:
        raise DocumentParseError(f"No readable text was found in '{name}'.")
    result: dict[str, Any] = {
        "name": name,
        "extension": extension,
        "mime": mime,
        "kind": kind,
        "size": len(data),
        "chars": chars,
        "truncated": truncated,
        "pageCount": page_count if kind == "pdf" else 1,
    }
    if kind == "pdf":
        result["pages"] = pages
    else:
        result["text"] = text
    return result
