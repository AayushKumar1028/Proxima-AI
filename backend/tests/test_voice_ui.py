"""Voice dictation and read-aloud UI wiring."""
from pathlib import Path


def web_html() -> str:
    return (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")


def test_web_ui_has_voice_input_and_read_aloud_controls():
    html = web_html()
    for token in (
        'id="voice-button"',
        'aria-label="Start voice input"',
        'aria-pressed="false"',
        'id="voice-button-label"',
        'id="voice-listening"',
        'class="voice-pulse"',
        'id="voice-note"',
        "window.SpeechRecognition || window.webkitSpeechRecognition",
        "new window.SpeechSynthesisUtterance(text)",
        "synth.speak(utter)",
        "synth.cancel()",
        "window.speechSynthesis",
        "buildReadAloud",
        "speechTextForMessage",
        "Read aloud this message",
        "Read aloud",
        "function stopVoiceInput",
        "function stopReadAloud",
        "function resetSpeechControls",
    ):
        assert token in html, token


def test_web_ui_voice_states_fallbacks_and_reduced_motion():
    html = web_html()
    for token in (
        "Voice input is not available in this browser. Try Chrome, Edge, or Safari, or type your message.",
        "Microphone access was blocked. Allow microphone access in your browser and try again.",
        "No speech was heard. Press Voice and try again.",
        "No microphone was found. Check your device and try again.",
        "Voice input needs a network connection in this browser.",
        "Stop reading aloud",
        "is-speaking",
        "is-listening",
        "Read aloud is not supported in this browser.",
        "read-aloud-btn",
        "read-status",
        "@keyframes voice-pulse",
        ".voice-pulse::after",
        "var(--accent-border)",
        "var(--accent-soft)",
        "var(--muted)",
        ".voice-pulse::after{animation:none;opacity:.45;transform:none}",
        ".read-aloud-btn{min-height:44px;padding:8px 12px}",
        ".attach-btn,.voice-btn{min-height:44px;padding:8px 12px}",
    ):
        assert token in html, token
