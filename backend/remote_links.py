"""Safe URL validation and download helpers for link-based skill installs.

The desktop app downloads SKILL.md files on the user's own machine. These
helpers mirror the same rules on the backend so tests and any future server
tooling use one strict policy:

- HTTPS only, no embedded credentials, no query or fragment
- GitHub blob/tree/repo links convert to raw.githubusercontent.com
- traversal segments (including percent-encoded forms) are rejected
- private, loopback, and link-local hosts are blocked
- skill text is capped at 512 KiB and must be UTF-8 Markdown
"""
from __future__ import annotations

import ipaddress
import re
from urllib.parse import quote, unquote, urlsplit, urlunsplit

import httpx

MAX_REMOTE_SKILL_BYTES = 512 * 1024
MAX_REDIRECTS = 3
MAX_URL_CHARS = 1000
_GITHUB_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
_GH_REF_RE = re.compile(r"^[A-Za-z0-9._/-]{1,200}$")
_SECRET_TEXT_RE = re.compile(
    r"(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|"
    r"sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|"
    r"(?i:Bearer)\s+[A-Za-z0-9._~+/=-]{12,})"
)


class SkillLinkError(ValueError):
    """A skill link or downloaded file is not safe to install."""


def _reject(message: str) -> SkillLinkError:
    return SkillLinkError(message)


def _is_blocked_host(host: str) -> bool:
    lowered = host.strip().lower().rstrip(".")
    if lowered in {"localhost", "localhost.localdomain"} or lowered.endswith(".local") or lowered.endswith(".internal"):
        return True
    try:
        address = ipaddress.ip_address(lowered)
    except ValueError:
        return "." not in lowered
    return bool(
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    )


def _safe_segments(path: str) -> list[str]:
    raw = path or ""
    if "\x00" in raw or "\\" in raw:
        raise _reject("The link path contains forbidden characters.")
    raw_segments = raw.split("/")
    if raw_segments and raw_segments[0] == "":
        raw_segments = raw_segments[1:]
    segments: list[str] = []
    for raw_segment in raw_segments:
        if raw_segment == "":
            continue
        decoded = unquote(raw_segment)
        if not decoded or decoded in {".", ".."}:
            raise _reject("The link path contains a traversal segment.")
        if "/" in decoded or "\\" in decoded or "\x00" in decoded:
            raise _reject("The link path contains an encoded separator.")
        if any(ord(char) < 0x20 or ord(char) == 0x7F for char in decoded):
            raise _reject("The link path contains control characters.")
        segments.append(decoded)
    if not segments:
        raise _reject("The link needs a file path.")
    return segments


def _marshal_path(segments: list[str]) -> str:
    return "/" + "/".join(quote(part, safe="~-._@+") for part in segments)


def _raw_github_url(owner: str, repo: str, ref: str, path: list[str]) -> str:
    if not _GITHUB_NAME_RE.fullmatch(owner) or not _GITHUB_NAME_RE.fullmatch(repo):
        raise _reject("The GitHub owner or repository name is not valid.")
    for part in (owner, repo):
        if part in {".", ".."} or part.startswith(".") or part.endswith(".") or ".." in part:
            raise _reject("The GitHub owner or repository name is not valid.")
    if not _GH_REF_RE.fullmatch(ref) or ref.startswith("/") or ref.endswith("/"):
        raise _reject("The GitHub branch or tag name is not valid.")
    ref_parts = [part for part in ref.split("/") if part]
    if not ref_parts or any(part in {".", ".."} for part in ref_parts):
        raise _reject("The GitHub branch or tag name is not valid.")
    if any(part in {".", ".."} for part in path):
        raise _reject("The GitHub file path contains a traversal segment.")
    raw_path = "/".join(ref_parts + path)
    return f"https://raw.githubusercontent.com/{owner}/{repo}/{quote(raw_path, safe='~-._@+/')}"


def normalize_skill_source_url(raw: str) -> str:
    """Return a safe HTTPS URL for a raw SKILL.md file.

    GitHub blob links, repository links, and tree links are converted to
    raw.githubusercontent.com URLs. Other links must be direct HTTPS Markdown.
    """
    text = str(raw or "").strip()
    if not text:
        raise _reject("Paste a link to a SKILL.md file.")
    if len(text) > MAX_URL_CHARS:
        raise _reject("That link is too long.")
    if any(ord(char) < 0x20 or ord(char) == 0x7F for char in text):
        raise _reject("Remove control characters from the link.")
    if not re.match(r"^[a-z][a-z0-9+.-]*://", text, re.IGNORECASE):
        raise _reject("Use a full https:// link.")
    try:
        parsed = urlsplit(text)
    except ValueError as exc:
        raise _reject("That is not a valid link.") from exc
    if parsed.scheme.lower() != "https":
        raise _reject("Use an https:// link. Plain http:// links are not allowed.")
    if parsed.username or parsed.password:
        raise _reject("Remove usernames and passwords from the link.")
    if parsed.query or parsed.fragment:
        raise _reject("Remove the ?query and #fragment parts from the link.")
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        raise _reject("The link needs a host name.")
    if parsed.port not in (None, 443):
        raise _reject("Use the standard HTTPS port.")
    if _is_blocked_host(host):
        raise _reject("Use a public https:// host, not a local or private address.")
    segments = _safe_segments(parsed.path)

    if host in {"github.com", "www.github.com"}:
        if len(segments) < 2:
            raise _reject("Use a GitHub repository, blob, or tree link.")
        owner, repo = segments[0], segments[1]
        if len(segments) == 2:
            return _raw_github_url(owner, repo, "HEAD", ["SKILL.md"])
        if len(segments) >= 4 and segments[2] == "blob":
            ref = segments[3]
            path = segments[4:]
            if not path or not path[-1].lower().endswith((".md", ".markdown")):
                raise _reject("The GitHub link must point to a Markdown SKILL.md file.")
            return _raw_github_url(owner, repo, ref, path)
        if len(segments) >= 4 and segments[2] == "tree":
            ref = segments[3]
            directory = segments[4:]
            return _raw_github_url(owner, repo, ref, directory + ["SKILL.md"])
        raise _reject("Use a GitHub blob, tree, or repository link.")

    if not segments[-1].lower().endswith((".md", ".markdown")):
        raise _reject("The link must point directly to a raw SKILL.md or .md file.")
    return urlunsplit(("https", host if parsed.port in (None, 443) else f"{host}:{parsed.port}", _marshal_path(segments), "", ""))


def validate_skill_content(text: str, *, max_bytes: int = MAX_REMOTE_SKILL_BYTES) -> str:
    """Validate downloaded skill text and return normalized Markdown."""
    if not isinstance(text, str):
        raise _reject("The download did not return text.")
    encoded = text.encode("utf-8", errors="strict")
    if len(encoded) > max_bytes:
        raise _reject(f"SKILL.md must be under {max_bytes // 1024} KB.")
    body = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not body:
        raise _reject("The downloaded SKILL.md is empty.")
    if "\x00" in body:
        raise _reject("The downloaded file contains binary data.")
    head = body.lstrip()[:300].lower()
    if head.startswith("<!doctype html") or head.startswith("<html"):
        raise _reject("That link returned a web page, not a raw SKILL.md file.")
    return body + "\n"


def redact_secret_text(value: str) -> str:
    """Redact token-shaped strings from MCP library text fields."""
    return _SECRET_TEXT_RE.sub("[redacted]", str(value or ""))


async def fetch_skill_from_url(
    raw_url: str,
    *,
    timeout: float = 15.0,
    max_bytes: int = MAX_REMOTE_SKILL_BYTES,
    transport: httpx.AsyncBaseTransport | None = None,
) -> str:
    """Download and validate a SKILL.md file without following unsafe links."""
    url = normalize_skill_source_url(raw_url)
    async with httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=False,
        transport=transport,
        headers={"User-Agent": "Proxima-Desktop/1.1"},
    ) as client:
        for _attempt in range(MAX_REDIRECTS + 1):
            async with client.stream("GET", url) as response:
                if response.status_code in {301, 302, 303, 307, 308}:
                    location = response.headers.get("location", "")
                    if not location:
                        raise _reject("The link redirected without a target.")
                    url = normalize_skill_source_url(location)
                    continue
                if response.status_code != 200:
                    raise _reject(f"The server answered HTTP {response.status_code}.")
                content_type = (response.headers.get("content-type") or "").lower()
                if "text/html" in content_type:
                    raise _reject("That link returned a web page, not a raw SKILL.md file.")
                declared = response.headers.get("content-length")
                if declared and declared.isdigit() and int(declared) > max_bytes:
                    raise _reject(f"SKILL.md must be under {max_bytes // 1024} KB.")
                chunks: list[bytes] = []
                total = 0
                async for chunk in response.aiter_bytes():
                    total += len(chunk)
                    if total > max_bytes:
                        raise _reject(f"SKILL.md must be under {max_bytes // 1024} KB.")
                    chunks.append(chunk)
                try:
                    text = b"".join(chunks).decode("utf-8")
                except UnicodeDecodeError as exc:
                    raise _reject("SKILL.md must be UTF-8 text.") from exc
                return validate_skill_content(text, max_bytes=max_bytes)
    raise _reject("The link redirected too many times.")
