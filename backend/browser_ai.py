"""Compatibility shim for older imports.

Web mode now uses the free-tier-first Playwright worker pool in
``playwright_pool.py`` with local Ollama as the final fallback. Desktop mode
uses the cloud providers in ``providers.py`` plus the Ollama QA pass in
``orchestrator.py``.
"""
from __future__ import annotations

from local_ai import (
    AIError,
    AIFormatError,
    AIResult,
    AIUnavailable,
    AIConfig,
    OllamaUnavailable,
    compose_prompt,
    extract_json,
    get_config,
    load_skill,
)
from playwright_pool import ask, ask_detailed

__all__ = [
    "AIError",
    "AIFormatError",
    "AIResult",
    "AIUnavailable",
    "AIConfig",
    "OllamaUnavailable",
    "ask",
    "ask_detailed",
    "compose_prompt",
    "extract_json",
    "get_config",
    "load_skill",
]
