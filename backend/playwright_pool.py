"""Free-tier-first Playwright browser worker pool for Proxima web mode.

Web mode asks browser chat UIs in this order:
1. Guest / no-login providers: ChatGPT, Microsoft Copilot, Perplexity.
2. Login-required providers with a saved browser session: Gemini, Claude,
   GitHub Copilot. These are skipped when no saved session exists.

Every attempt is checked for login walls, CAPTCHAs, and free-tier rate limits.
Blocked workers fail over to the next provider. Local Ollama is the final
fallback, so a request never crashes when a browser provider changes its page.

Browser profiles live in ``browser_profile/<provider>/`` (owner-only local data,
never committed). A profile only counts as a saved session after the login
flow sees a signed-in chat page and writes ``.proxima-session.json``.
Set ``PROXIMA_BROWSER_PROFILE_DIR`` to move them.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import local_ai
from local_ai import AIError, AIResult, AIUnavailable

log = logging.getLogger("proxima.playwright_pool")

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent
DEFAULT_WORKER_TIMEOUT = 90.0
DEFAULT_LOGIN_TIMEOUT = 180.0
MIN_LOGIN_WAIT = 3.0
SESSION_MARKER = ".proxima-session.json"
_LOGIN_LOCKS: dict[str, threading.Lock] = {}
_LOGIN_LOCKS_GUARD = threading.Lock()


class ProviderBlocked(AIError):
    """One browser provider cannot answer (login wall, CAPTCHA, rate limit, page change)."""

    def __init__(self, provider: str, reason: str, detail: str = ""):
        self.provider = provider
        self.reason = reason
        self.detail = detail
        text = f"{provider} skipped ({reason})"
        if detail:
            text += f": {detail}"
        super().__init__(text)


class WorkerUnavailable(AIError):
    """Playwright or its Chromium build is not installed on this machine."""


@dataclass(frozen=True)
class WorkerTarget:
    id: str
    label: str
    url: str
    guest: bool
    input_selectors: tuple[str, ...]
    reply_selectors: tuple[str, ...]


# Guest targets stay first. Login-required targets only run with a saved session.
TARGETS: tuple[WorkerTarget, ...] = (
    WorkerTarget(
        id="chatgpt",
        label="ChatGPT",
        url="https://chatgpt.com/",
        guest=True,
        input_selectors=("#prompt-textarea", "div#prompt-textarea[contenteditable='true']", "textarea"),
        reply_selectors=('[data-message-author-role="assistant"]',),
    ),
    WorkerTarget(
        id="ms_copilot",
        label="Microsoft Copilot",
        url="https://copilot.microsoft.com/",
        guest=True,
        input_selectors=("textarea#userInput", "textarea[placeholder]", "textarea", "[contenteditable='true']"),
        reply_selectors=('[data-content="ai-message"]', ".ac-textBlock", '[data-testid="ai-message"]'),
    ),
    WorkerTarget(
        id="perplexity",
        label="Perplexity",
        url="https://www.perplexity.ai/",
        guest=True,
        input_selectors=("textarea[placeholder]", "textarea", "[contenteditable='true']"),
        reply_selectors=('[data-testid="answer"]', ".prose"),
    ),
    WorkerTarget(
        id="gemini",
        label="Gemini",
        url="https://gemini.google.com/app",
        guest=False,
        input_selectors=(
            "div.ql-editor[contenteditable='true']",
            "rich-textarea [contenteditable='true']",
            "[contenteditable='true']",
        ),
        reply_selectors=("model-response message-content", "message-content.model-response-text", ".model-response-text"),
    ),
    WorkerTarget(
        id="claude",
        label="Claude",
        url="https://claude.ai/new",
        guest=False,
        input_selectors=("div.ProseMirror[contenteditable='true']", "[contenteditable='true']"),
        reply_selectors=(
            '[data-testid="assistant-message"]',
            ".font-claude-message",
            '[data-testid="chat-message-assistant"]',
        ),
    ),
    WorkerTarget(
        id="github_copilot",
        label="GitHub Copilot",
        url="https://github.com/copilot",
        guest=False,
        input_selectors=("textarea", "[contenteditable='true']"),
        reply_selectors=(
            '[data-testid="copilot-chat-assistant-message"]',
            ".markdown-body",
            '[data-testid="assistant-message"]',
        ),
    ),
)

TARGETS_BY_ID = {target.id: target for target in TARGETS}
WORKER_BADGES = {
    "chatgpt": "CHATGPT",
    "ms_copilot": "COPILOT",
    "perplexity": "PERPLEXITY",
    "gemini": "GEMINI",
    "claude": "CLAUDE",
    "github_copilot": "GITHUB COPILOT",
    "ollama": "OLLAMA",
}

_URL_BLOCKERS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("captcha", ("/captcha", "/challenge", "cdn-cgi/challenge", "/cdn-cgi/")),
    ("rate_limit", ("/rate-limit", "/upgrade", "/pricing")),
    ("login_wall", ("/login", "/signin", "/sign-in", "/auth", "/session", "accounts.google.com")),
)

_TEXT_BLOCKERS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "captcha",
        (
            "verify you are human",
            "verify that you are human",
            "are you a robot",
            "i am not a robot",
            "recaptcha",
            "hcaptcha",
            "turnstile",
            "checking your browser",
            "security verification",
            "human verification",
            "complete the captcha",
            "solve the captcha",
            "unusual traffic",
        ),
    ),
    (
        "rate_limit",
        (
            "too many requests",
            "rate limit exceeded",
            "rate limit reached",
            "you've reached your limit",
            "you have reached your limit",
            "you've reached the limit",
            "you have reached the limit",
            "limit reached",
            "usage limit reached",
            "message limit reached",
            "free plan limit",
            "out of messages",
            "quota exceeded",
            "upgrade to continue",
        ),
    ),
    (
        "login_wall",
        (
            "log in to continue",
            "sign in to continue",
            "log in to chat",
            "sign in to chat",
            "please log in",
            "please sign in",
            "you need to sign in",
            "you need to log in",
            "sign in to start",
            "log in or sign up to continue",
            "create a free account to continue",
            "session expired",
            "your session has ended",
            "enter your email to continue",
        ),
    ),
    (
        "unavailable",
        (
            "service unavailable",
            "temporarily unavailable",
            "is currently unavailable",
            "not available in your country",
            "not available in your region",
            "something went wrong",
            "an error occurred",
        ),
    ),
)


def detect_blocker(text: str, url: str = "") -> str | None:
    """Classify a login wall, CAPTCHA, rate limit, or outage from page text/URL."""
    url_text = str(url or "").lower()
    for reason, needles in _URL_BLOCKERS:
        if any(needle in url_text for needle in needles):
            return reason
    body = " ".join(str(text or "").lower().split())
    if not body:
        return None
    for reason, needles in _TEXT_BLOCKERS:
        if any(needle in body for needle in needles):
            return reason
    return None


def profile_root() -> Path:
    raw = os.getenv("PROXIMA_BROWSER_PROFILE_DIR", "").strip()
    if raw:
        path = Path(raw).expanduser()
        return path if path.is_absolute() else (REPO_ROOT / path)
    return REPO_ROOT / "browser_profile"


def session_path(provider_id: str) -> Path:
    """Folder that holds the saved browser profile for one provider."""
    if provider_id not in TARGETS_BY_ID:
        raise AIError(f"Unknown browser worker: {provider_id}")
    return profile_root() / provider_id


def has_saved_session(provider_id: str) -> bool:
    """True only when the login flow verified a signed-in page for this provider."""
    if provider_id not in TARGETS_BY_ID:
        return False
    marker = session_path(provider_id) / SESSION_MARKER
    try:
        data = json.loads(marker.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return (
        isinstance(data, dict)
        and data.get("provider") == provider_id
        and data.get("verified") is True
    )


def _mark_session_saved(provider_id: str, url: str = "") -> None:
    """Write the verified-session marker after a real sign-in is seen."""
    path = session_path(provider_id)
    path.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass
    marker = path / SESSION_MARKER
    payload = {
        "provider": provider_id,
        "verified": True,
        "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "url": url,
    }
    tmp = path / (SESSION_MARKER + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, marker)


def _login_lock(provider_id: str) -> threading.Lock:
    with _LOGIN_LOCKS_GUARD:
        return _LOGIN_LOCKS.setdefault(provider_id, threading.Lock())


def available_targets() -> list[WorkerTarget]:
    """Guest targets first, then login-required targets with a saved session."""
    guests = [target for target in TARGETS if target.guest]
    saved = [target for target in TARGETS if not target.guest and has_saved_session(target.id)]
    return guests + saved


def worker_status() -> dict[str, Any]:
    """Public status for GET /api/workers (never exposes profile paths)."""
    workers = []
    for target in TARGETS:
        saved = has_saved_session(target.id)
        workers.append(
            {
                "id": target.id,
                "label": target.label,
                "url": target.url,
                "badge": WORKER_BADGES.get(target.id, target.id.upper()),
                "guest": target.guest,
                "requires_login": not target.guest,
                "has_session": saved,
                "available": target.guest or saved,
            }
        )
    return {
        "workers": workers,
        "order": [target.id for target in available_targets()],
        "fallback": "ollama",
        "timeout": _worker_timeout(),
    }


def _worker_timeout() -> float:
    return local_ai._env_float("PROXIMA_WORKER_TIMEOUT", DEFAULT_WORKER_TIMEOUT, 10.0, 600.0)


def _login_timeout() -> float:
    return local_ai._env_float("PROXIMA_LOGIN_TIMEOUT", DEFAULT_LOGIN_TIMEOUT, 15.0, 900.0)


def _headless() -> bool:
    raw = os.getenv("PROXIMA_WORKER_HEADLESS", "").strip().lower()
    if raw in {"0", "false", "no"}:
        return False
    if raw in {"1", "true", "yes"}:
        return True
    return True


def _full_prompt(task: str, *, skill: str | None = None, system: str | None = None) -> str:
    """Attach AGENTS.md, skill, MCP, and memory context to the browser prompt."""
    if system is not None:
        context = system.strip()
        if context:
            return f"{context}\n\n---\n\nUser request:\n{task}"
        return task
    return local_ai.compose_prompt(task, skill)


def _import_playwright():
    try:
        from playwright.sync_api import sync_playwright
    except Exception as exc:  # noqa: BLE001 - keep import optional
        raise WorkerUnavailable(
            "Playwright is not installed. Run `pip install playwright` and `playwright install chromium`."
        ) from exc
    return sync_playwright


def _page_text(page: Any) -> str:
    try:
        return page.locator("body").inner_text(timeout=3000)
    except Exception:  # noqa: BLE001 - page may be mid-navigation
        try:
            return page.content()
        except Exception:  # noqa: BLE001
            return ""


def _find_input(page: Any, target: WorkerTarget) -> Any | None:
    for selector in target.input_selectors:
        try:
            locator = page.locator(selector).last
            if locator.count() > 0 and locator.is_visible():
                return locator
        except Exception:  # noqa: BLE001 - try the next selector
            continue
    return None


def _read_reply(page: Any, target: WorkerTarget) -> str:
    for selector in target.reply_selectors:
        try:
            locator = page.locator(selector).last
            if locator.count() <= 0:
                continue
            text = str(locator.inner_text(timeout=2000) or "").strip()
            if text:
                return text[:60000]
        except Exception:  # noqa: BLE001 - reply may still be streaming
            continue
    return ""


def _ask_provider_sync(target: WorkerTarget, prompt: str, timeout: float) -> AIResult:
    sync_playwright = _import_playwright()
    profile = session_path(target.id)
    profile.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(profile, 0o700)
    except OSError:
        pass
    try:
        with sync_playwright() as playwright:
            context = playwright.chromium.launch_persistent_context(
                user_data_dir=str(profile),
                headless=_headless(),
                viewport={"width": 1280, "height": 900},
                args=["--no-sandbox", "--disable-blink-features=AutomationControlled"],
            )
            try:
                page = context.pages[0] if context.pages else context.new_page()
                page.set_default_timeout(20000)
                try:
                    page.goto(target.url, wait_until="domcontentloaded", timeout=45000)
                except Exception as exc:  # noqa: BLE001
                    raise ProviderBlocked(target.id, "unavailable", f"could not open {target.url}") from exc
                page.wait_for_timeout(1500)
                blocker = detect_blocker(_page_text(page), page.url)
                if blocker:
                    raise ProviderBlocked(target.id, blocker)
                box = _find_input(page, target)
                if box is None:
                    blocker = detect_blocker(_page_text(page), page.url) or "unavailable"
                    raise ProviderBlocked(target.id, blocker, "no message box found")
                try:
                    box.click(timeout=5000)
                    box.fill(prompt, timeout=5000)
                except Exception:  # noqa: BLE001 - rich editors need keyboard input
                    try:
                        page.keyboard.press("Control+A")
                        page.keyboard.insert_text(prompt)
                    except Exception as exc:  # noqa: BLE001
                        raise ProviderBlocked(target.id, "unavailable", "could not type the prompt") from exc
                box.press("Enter")
                deadline = time.monotonic() + timeout
                reply = ""
                stable = 0
                while time.monotonic() < deadline:
                    page.wait_for_timeout(1500)
                    text = _read_reply(page, target)
                    if text:
                        if text == reply:
                            stable += 1
                            if stable >= 1:
                                return AIResult(text=text, provider=target.id, model=target.label)
                        else:
                            reply = text
                            stable = 0
                    else:
                        blocker = detect_blocker(_page_text(page), page.url)
                        if blocker:
                            raise ProviderBlocked(target.id, blocker)
                if reply:
                    return AIResult(text=reply, provider=target.id, model=target.label)
                blocker = detect_blocker(_page_text(page), page.url)
                if blocker:
                    raise ProviderBlocked(target.id, blocker)
                raise ProviderBlocked(target.id, "unavailable", "no reply text appeared before the timeout")
            finally:
                try:
                    context.close()
                except Exception:  # noqa: BLE001
                    pass
    except (ProviderBlocked, WorkerUnavailable):
        raise
    except Exception as exc:  # noqa: BLE001 - browser launch or page crash
        message = " ".join(str(exc).split())[:220]
        lowered = message.lower()
        if "executable doesn't exist" in lowered or "playwright install" in lowered:
            raise WorkerUnavailable(
                "Chromium is not installed for Playwright. Run `playwright install chromium`."
            ) from exc
        raise ProviderBlocked(target.id, "unavailable", message) from exc


async def ask_provider(
    provider_id: str,
    prompt: str,
    *,
    expect_json: bool = False,
    timeout: float | None = None,
) -> AIResult:
    """Ask one browser provider in a background thread."""
    _ = expect_json  # route prompts already describe the JSON shape they need
    target = TARGETS_BY_ID.get(provider_id)
    if target is None:
        raise AIError(f"Unknown browser worker: {provider_id}")
    text = (prompt or "").strip()
    if not text:
        raise AIError("Prompt is required.")
    return await asyncio.to_thread(_ask_provider_sync, target, text, timeout or _worker_timeout())


def _visible_login_control(page: Any) -> bool:
    """True when the page still shows a Log in / Sign in control (guest session)."""
    selectors = (
        'a[href*="/login"]',
        'a[href*="/signin"]',
        'a[href*="/sign-in"]',
        'button:has-text("Log in")',
        'button:has-text("Sign in")',
        'a:has-text("Log in")',
        'a:has-text("Sign in")',
    )
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            if locator.count() > 0 and locator.is_visible():
                return True
        except Exception:  # noqa: BLE001 - try the next control selector
            continue
    return False


def _page_looks_signed_in(page: Any, target: WorkerTarget) -> bool:
    """Check for a real signed-in chat page (no login wall, composer ready)."""
    if detect_blocker(_page_text(page), page.url):
        return False
    if _find_input(page, target) is None:
        return False
    if target.guest and _visible_login_control(page):
        return False
    return True


def _login_sync(target: WorkerTarget, timeout: float) -> bool:
    sync_playwright = _import_playwright()
    profile = session_path(target.id)
    profile.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(profile, 0o700)
    except OSError:
        pass
    signed_in = False
    page_url = ""
    try:
        with sync_playwright() as playwright:
            context = playwright.chromium.launch_persistent_context(
                user_data_dir=str(profile),
                headless=False,
                viewport={"width": 1180, "height": 860},
                args=["--no-sandbox", "--disable-blink-features=AutomationControlled"],
            )
            try:
                page = context.pages[0] if context.pages else context.new_page()
                try:
                    page.goto(target.url, wait_until="domcontentloaded", timeout=45000)
                except Exception:  # noqa: BLE001
                    pass
                started = time.monotonic()
                deadline = started + timeout
                while time.monotonic() < deadline:
                    try:
                        if page.is_closed():
                            break
                        if (
                            time.monotonic() - started >= MIN_LOGIN_WAIT
                            and _page_looks_signed_in(page, target)
                        ):
                            signed_in = True
                            page_url = page.url
                            break
                        page.wait_for_timeout(1500)
                    except Exception:  # noqa: BLE001 - user closed the window
                        break
            finally:
                try:
                    context.close()
                except Exception:  # noqa: BLE001
                    pass
    except Exception as exc:  # noqa: BLE001
        message = " ".join(str(exc).split())[:200]
        raise WorkerUnavailable(
            f"Could not open a browser window on the backend machine for {target.label}: {message}"
        ) from exc
    if signed_in:
        _mark_session_saved(target.id, page_url)
        return True
    return False


async def login_and_save_session(provider_id: str) -> dict[str, Any]:
    """Open a visible browser on the backend host, let the user sign in, save the profile."""
    target = TARGETS_BY_ID.get(provider_id)
    if target is None:
        raise AIError(f"Unknown browser worker: {provider_id}")
    lock = _login_lock(provider_id)
    if not lock.acquire(blocking=False):
        return {
            "ok": False,
            "provider": provider_id,
            "session_saved": has_saved_session(provider_id),
            "message": f"A sign-in window for {target.label} is already open on the backend host.",
        }
    try:
        saved = await asyncio.to_thread(_login_sync, target, _login_timeout())
    except (WorkerUnavailable, ProviderBlocked) as exc:
        return {
            "ok": False,
            "provider": provider_id,
            "session_saved": has_saved_session(provider_id),
            "message": str(exc),
        }
    finally:
        lock.release()
    if saved:
        message = f"Verified browser session saved for {target.label}."
    else:
        message = (
            f"No verified session was saved for {target.label}. Keep the browser window open, "
            "finish sign-in, and wait for the signed-in chat page."
        )
    return {"ok": saved, "provider": provider_id, "session_saved": saved, "message": message}


async def ask_detailed(
    prompt: str,
    skill: str | None = None,
    *,
    expect_json: bool = False,
    system: str | None = None,
) -> AIResult:
    """Try each available browser worker, then fall back to local Ollama."""
    task = (prompt or "").strip()
    if not task:
        raise AIError("Prompt is required.")
    full_prompt = _full_prompt(task, skill=skill, system=system)
    attempts: list[str] = []
    for target in available_targets():
        try:
            result = await ask_provider(target.id, full_prompt, expect_json=expect_json)
        except WorkerUnavailable as exc:
            log.warning("Browser worker runtime unavailable: %s", exc)
            attempts.append(f"{target.id}: {exc}")
            break
        except ProviderBlocked as exc:
            log.info("Worker failover: %s", exc)
            attempts.append(str(exc))
            continue
        except AIError as exc:
            log.info("Worker failover: %s", exc)
            attempts.append(f"{target.id}: {exc}")
            continue
        except Exception as exc:  # noqa: BLE001 - never crash the request on one worker
            log.exception("Worker %s crashed", target.id)
            attempts.append(f"{target.id}: {type(exc).__name__}")
            continue
        text = (result.text or "").strip()
        if text:
            return AIResult(text=text, provider=result.provider, model=result.model or target.label)
        attempts.append(f"{target.id}: empty reply")
    try:
        fallback = await local_ai.ask_detailed(task, skill, expect_json=expect_json, system=system)
    except AIError as exc:
        summary = "; ".join(attempts[-4:]) or "no browser worker is available"
        raise AIUnavailable(f"No browser worker or local Ollama could answer ({summary}). {exc}") from exc
    return fallback


async def ask(
    prompt: str,
    skill: str | None = None,
    *,
    expect_json: bool = False,
    system: str | None = None,
) -> str:
    """Return the answer text from the worker pool or the Ollama fallback."""
    result = await ask_detailed(prompt, skill, expect_json=expect_json, system=system)
    return result.text
