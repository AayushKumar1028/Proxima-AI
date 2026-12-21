"""Zero-API-key AI worker for Proxima.

The main path drives a persistent Playwright Chromium profile at
``./browser_profile`` and talks to gemini.google.com. If the browser session
is missing, fails, or hits a CAPTCHA, the worker falls back to a local Ollama
model (``llama3.2:3b`` by default).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

log = logging.getLogger("proxima.browser_ai")

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent
load_dotenv(BASE_DIR / ".env", override=False)

DEFAULT_GEMINI_URL = "https://gemini.google.com/"
DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
DEFAULT_OLLAMA_MODEL = "llama3.2:3b"
SKILL_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")

PROMPT_SELECTORS = (
    'rich-textarea .ql-editor[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'div.ql-editor[contenteditable="true"]',
    'textarea[aria-label*="prompt" i]',
    'textarea[placeholder*="prompt" i]',
    "textarea",
)
SEND_SELECTORS = (
    'button[aria-label*="Send" i]:not([disabled])',
    'button[aria-label*="Submit" i]:not([disabled])',
    "button.send-button:not([disabled])",
    'button[data-test-id="send-button"]:not([disabled])',
)
RESPONSE_SELECTORS = (
    "model-response message-content",
    "model-response .markdown",
    "message-content .markdown",
    'div[data-message-author-role="model"]',
    ".response-container-content",
)
STOP_SELECTORS = (
    'button[aria-label*="Stop" i]',
    'button[data-test-id="stop-button"]',
)
BLOCK_SELECTORS = (
    'iframe[src*="recaptcha" i]',
    'iframe[title*="recaptcha" i]',
    "#captcha-form",
    'form[action*="captcha" i]',
    "div.g-recaptcha",
    "#challenge-form",
)
SIGNIN_SELECTORS = (
    'a[href*="accounts.google.com/ServiceLogin"]',
    'a[href*="accounts.google.com/signin"]',
)

_browser_lock = asyncio.Lock()


class AIError(RuntimeError):
    """Base error for the AI worker."""


class BrowserUnavailable(AIError):
    """Gemini browser path could not answer."""


class OllamaUnavailable(AIError):
    """Ollama fallback could not answer."""


class AIUnavailable(AIError):
    """Both the browser path and the Ollama fallback failed."""


class AIFormatError(AIError):
    """The model answered, but its reply was not the JSON we asked for."""


@dataclass(frozen=True)
class AIConfig:
    skills_dir: Path
    browser_profile: Path
    gemini_url: str
    browser_headless: bool
    response_timeout: float
    ollama_url: str
    ollama_model: str
    ollama_timeout: float


@dataclass(frozen=True)
class AIResult:
    text: str
    provider: str
    browser_error: str | None = None


def _env_float(name: str, default: float, low: float, high: float) -> float:
    raw = os.getenv(name, "").strip()
    try:
        value = float(raw) if raw else default
    except ValueError:
        value = default
    return max(low, min(high, value))


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name, "").strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def _resolve_path(raw: str, default: str) -> Path:
    path = Path(raw.strip() or default).expanduser()
    if not path.is_absolute():
        path = REPO_ROOT / path
    return path.resolve()


def get_config() -> AIConfig:
    """Read settings at call time so tests and .env changes take effect."""
    return AIConfig(
        skills_dir=_resolve_path(os.getenv("PROXIMA_SKILLS_DIR", ""), ".agents/skills"),
        browser_profile=_resolve_path(os.getenv("PROXIMA_BROWSER_PROFILE", ""), "./browser_profile"),
        gemini_url=os.getenv("PROXIMA_GEMINI_URL", DEFAULT_GEMINI_URL).strip() or DEFAULT_GEMINI_URL,
        browser_headless=_env_bool("PROXIMA_BROWSER_HEADLESS", True),
        response_timeout=_env_float("PROXIMA_RESPONSE_TIMEOUT", 180.0, 20.0, 600.0),
        ollama_url=(os.getenv("PROXIMA_OLLAMA_URL", DEFAULT_OLLAMA_URL).strip() or DEFAULT_OLLAMA_URL).rstrip("/"),
        ollama_model=os.getenv("PROXIMA_OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL).strip() or DEFAULT_OLLAMA_MODEL,
        ollama_timeout=_env_float("PROXIMA_OLLAMA_TIMEOUT", 180.0, 10.0, 600.0),
    )


def load_skill(skill: str, skills_dir: Path | None = None) -> str:
    """Load ``.agents/skills/<skill>/SKILL.md`` and return its text."""
    name = (skill or "").strip()
    if not SKILL_NAME_RE.fullmatch(name):
        raise AIError("Invalid skill name. Use lowercase letters, digits, and hyphens.")
    root = skills_dir or get_config().skills_dir
    path = root / name / "SKILL.md"
    if not path.is_file():
        raise AIError(f"Skill playbook not found: .agents/skills/{name}/SKILL.md")
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        raise AIError(f"Skill playbook is empty: .agents/skills/{name}/SKILL.md")
    return text


def compose_prompt(prompt: str, skill: str | None = None) -> str:
    """Attach the matching skill playbook to the user's task."""
    task = (prompt or "").strip()
    if not task:
        raise AIError("Prompt is required.")
    if not skill:
        return task
    playbook = load_skill(skill)
    return (
        "You are working inside Proxima. Follow this skill playbook closely.\n\n"
        f"<playbook>\n{playbook}\n</playbook>\n\n"
        f"User task:\n{task}"
    )


def extract_json(text: str) -> dict[str, Any]:
    """Pull the first valid JSON object out of a model reply."""
    raw = (text or "").strip()
    if not raw:
        raise AIFormatError("The AI reply was empty.")
    candidates: list[str] = []
    for match in re.finditer(r"```(?:json)?\s*(.*?)```", raw, flags=re.IGNORECASE | re.DOTALL):
        candidates.append(match.group(1).strip())
    candidates.append(raw)
    for candidate in candidates:
        try:
            value = json.loads(candidate)
            if isinstance(value, dict):
                return value
        except (json.JSONDecodeError, TypeError):
            pass
        start = candidate.find("{")
        while start != -1:
            try:
                value, _ = json.JSONDecoder().raw_decode(candidate[start:])
            except json.JSONDecodeError:
                start = candidate.find("{", start + 1)
                continue
            if isinstance(value, dict):
                return value
            break
    raise AIFormatError("The AI reply did not contain a valid JSON object. Try again.")


async def _ask_ollama(prompt: str, config: AIConfig, *, expect_json: bool = False) -> str:
    payload: dict[str, Any] = {
        "model": config.ollama_model,
        "prompt": prompt,
        "stream": False,
        "options": {"temperature": 0.3},
    }
    if expect_json:
        payload["format"] = "json"
    url = f"{config.ollama_url}/api/generate"
    try:
        timeout = httpx.Timeout(config.ollama_timeout, connect=5.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(url, json=payload)
            response.raise_for_status()
            data = response.json()
    except Exception as exc:  # noqa: BLE001 - keep fallback failures friendly
        log.warning("Ollama fallback failed: %s", exc)
        raise OllamaUnavailable(
            f"Ollama is not reachable at {config.ollama_url} with model {config.ollama_model}."
        ) from exc
    text = str(data.get("response", "")).strip()
    if not text:
        raise OllamaUnavailable("Ollama returned an empty answer.")
    return text


async def _visible(page: Any, selector: str) -> Any:
    locator = page.locator(selector).first
    try:
        if await locator.count() and await locator.is_visible():
            return locator
    except Exception:  # noqa: BLE001 - page can change while we look
        return None
    return None


async def _detect_block(page: Any) -> str | None:
    """Return a reason when Gemini needs a manual sign-in or CAPTCHA."""
    try:
        url = (page.url or "").lower()
        if "consent.google.com" in url:
            return "Google showed a consent screen. Run login_gemini.py once and accept it."
        if "accounts.google.com" in url or "/signin" in url or "servicelogin" in url:
            return "Gemini needs a Google sign-in. Run login_gemini.py once on this machine."
        if "/sorry/" in url:
            return "Google blocked the request with a CAPTCHA or unusual-traffic page."
        for selector in BLOCK_SELECTORS:
            if await _visible(page, selector) is not None:
                return "Gemini showed a CAPTCHA. Complete it in login_gemini.py, or let Proxima use Ollama."
    except Exception:  # noqa: BLE001
        return None
    return None


async def _find_prompt(page: Any, timeout_seconds: float = 20.0) -> Any:
    deadline = asyncio.get_running_loop().time() + timeout_seconds
    while asyncio.get_running_loop().time() < deadline:
        blocked = await _detect_block(page)
        if blocked:
            raise BrowserUnavailable(blocked)
        for selector in PROMPT_SELECTORS:
            locator = await _visible(page, selector)
            if locator is not None:
                return locator
        for selector in SIGNIN_SELECTORS:
            if await _visible(page, selector) is not None:
                raise BrowserUnavailable(
                    "Gemini is asking for a sign-in. Run login_gemini.py once on this machine."
                )
        await page.wait_for_timeout(400)
    raise BrowserUnavailable("Gemini prompt box did not load. Run login_gemini.py and sign in again.")


async def _response_snapshot(page: Any) -> tuple[int, str]:
    for selector in RESPONSE_SELECTORS:
        locator = page.locator(selector)
        try:
            count = await locator.count()
        except Exception:  # noqa: BLE001
            continue
        if not count:
            continue
        last_text = ""
        for index in range(max(0, count - 2), count):
            try:
                text = (await locator.nth(index).inner_text(timeout=1500) or "").strip()
            except Exception:  # noqa: BLE001
                text = ""
            if text:
                last_text = text
        return count, last_text
    return 0, ""


async def _stop_visible(page: Any) -> bool:
    for selector in STOP_SELECTORS:
        if await _visible(page, selector) is not None:
            return True
    return False


async def _wait_for_answer(
    page: Any,
    before_count: int,
    before_text: str,
    timeout_seconds: float,
) -> str:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_seconds
    candidate = ""
    stable_reads = 0
    while loop.time() < deadline:
        blocked = await _detect_block(page)
        if blocked:
            raise BrowserUnavailable(blocked)
        count, text = await _response_snapshot(page)
        is_new = bool(text) and (
            count > before_count or (count >= before_count and text != before_text)
        )
        if is_new:
            if text == candidate:
                stable_reads += 1
            else:
                candidate = text
                stable_reads = 0
            if candidate and not await _stop_visible(page) and stable_reads >= 4:
                return candidate
        await page.wait_for_timeout(600)
    if candidate:
        raise BrowserUnavailable("Gemini did not finish its answer in time.")
    raise BrowserUnavailable("Gemini did not return an answer in time.")


async def _ask_gemini(prompt: str, config: AIConfig) -> str:
    """Send one prompt through the signed-in Gemini browser profile."""
    if not config.browser_profile.is_dir():
        raise BrowserUnavailable(
            "No saved Gemini browser profile. Run `python login_gemini.py` once on this machine."
        )
    try:
        from playwright.async_api import async_playwright
    except ImportError as exc:
        raise BrowserUnavailable("Playwright is not installed. Run `pip install -r requirements.txt`.") from exc

    context = None
    try:
        async with async_playwright() as playwright:
            context = await playwright.chromium.launch_persistent_context(
                user_data_dir=str(config.browser_profile),
                headless=config.browser_headless,
                viewport={"width": 1280, "height": 900},
                args=["--no-first-run", "--no-default-browser-check"],
            )
            page = context.pages[0] if context.pages else await context.new_page()
            await page.goto(config.gemini_url, wait_until="domcontentloaded", timeout=45000)
            prompt_box = await _find_prompt(page)
            before_count, before_text = await _response_snapshot(page)
            await prompt_box.fill(prompt)

            sent = False
            await page.wait_for_timeout(350)
            for selector in SEND_SELECTORS:
                button = await _visible(page, selector)
                if button is not None:
                    try:
                        await button.click(timeout=3000)
                        sent = True
                        break
                    except Exception:  # noqa: BLE001
                        continue
            if not sent:
                await prompt_box.press("Enter")

            answer = await _wait_for_answer(page, before_count, before_text, config.response_timeout)
            if not answer.strip():
                raise BrowserUnavailable("Gemini returned an empty answer.")
            return answer.strip()
    except BrowserUnavailable:
        raise
    except Exception as exc:  # noqa: BLE001 - any browser failure should fall back
        log.warning("Gemini browser worker failed: %s", exc)
        message = " ".join(str(exc).split())
        if len(message) > 220:
            message = message[:217].rstrip() + "..."
        raise BrowserUnavailable(f"Gemini browser worker failed: {message}") from exc
    finally:
        if context is not None:
            try:
                await context.close()
            except Exception:  # noqa: BLE001
                pass


async def ask_detailed(
    prompt: str,
    skill: str | None = None,
    *,
    expect_json: bool = False,
) -> AIResult:
    """Ask Gemini first, then fall back to local Ollama. Returns text + provider."""
    full_prompt = compose_prompt(prompt, skill)
    config = get_config()
    browser_error: str | None = None
    try:
        async with _browser_lock:
            text = await _ask_gemini(full_prompt, config)
        return AIResult(text=text, provider="gemini")
    except BrowserUnavailable as exc:
        browser_error = str(exc)
        log.warning("Using Ollama fallback: %s", browser_error)
    try:
        text = await _ask_ollama(full_prompt, config, expect_json=expect_json)
    except OllamaUnavailable as exc:
        raise AIUnavailable(
            f"AI is unavailable. Gemini: {browser_error} Ollama: {exc}"
        ) from exc
    return AIResult(text=text, provider="ollama", browser_error=browser_error)


async def ask(
    prompt: str,
    skill: str | None = None,
    *,
    expect_json: bool = False,
) -> str:
    """Return the answer text from Gemini, or from Ollama as a fallback."""
    result = await ask_detailed(prompt, skill, expect_json=expect_json)
    return result.text
