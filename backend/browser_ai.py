"""Compatibility shim for older imports.

Proxima no longer drives Gemini through a browser. Web mode is local Ollama
only (see ``local_ai.py``), and desktop mode uses the cloud providers in
``providers.py`` plus the Ollama QA pass in ``orchestrator.py``.
"""
from __future__ import annotations

from local_ai import (
    AIError,
    AIFormatError,
    AIResult,
    AIUnavailable,
    AIConfig,
    OllamaUnavailable,
    ask,
    ask_detailed,
    compose_prompt,
    extract_json,
    get_config,
    load_skill,
)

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
