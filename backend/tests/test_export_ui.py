"""Chat header conversation export controls: Markdown, print view, and share transcript."""
from pathlib import Path


def web_html() -> str:
    return (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")


def test_web_ui_has_chat_export_menu_and_print_styles():
    html = web_html()
    for token in (
        'id="chat-menu-button"',
        'aria-haspopup="menu"',
        'aria-expanded="false"',
        'aria-controls="chat-menu"',
        'id="chat-menu"',
        'role="menu"',
        'id="export-md-button"',
        'Export as Markdown',
        'id="print-chat-button"',
        'Print / Save PDF',
        'id="copy-transcript-button"',
        'Copy share link / transcript',
        'Copies this page link plus the full transcript',
        'id="chat-menu-note"',
        'id="chat-menu-status"',
        'id="print-title"',
        'id="print-date"',
        ".topbar-actions{",
        ".chat-menu{",
        ".chat-menu-item{",
        ".print-head{display:none}",
        "@media print{",
        "@page{margin:16mm 14mm}",
        'html[data-theme="dark"]',
        "color-scheme:light !important",
        ".preloader,.sidebar,.sidebar-scrim,.topbar,.composer-dock,.ambient-layer,.hud-markers,.scroll-progress",
        ".print-head{display:flex !important",
        "break-inside:avoid-page",
        "page-break-inside:avoid",
        ".quiz-answer-print{display:none}",
        ".quiz-answer-print{display:block !important",
        "file-actions-note",
        "quiz-feedback",
        "if (typeof window.print === 'function') window.print();",
        "window.addEventListener('beforeprint', handleBeforePrint);",
        "window.addEventListener('afterprint', handleAfterPrint);",
    ):
        assert token in html, token


def test_web_ui_export_logic_preserves_markdown_and_uses_http_safe_clipboard():
    html = web_html()
    for token in (
        "function hasChatForExport()",
        "function syncChatMenuState()",
        "function openChatMenu()",
        "function closeChatMenu(restoreFocus)",
        "function syncPrintHeader()",
        "function markdownFence(code, lang)",
        "function messageRouteBadge(msg)",
        "if (msg.route_badge) return String(msg.route_badge);",
        "if (result.route_badge) return String(result.route_badge);",
        "if (badge.indexOf('·') !== -1",
        "msg.route_badge = job.route_badge || result.route_badge || '';",
        "buildEyebrow('Chat', msg.provider, messageRouteBadge(msg))",
        "function assistantRouteBadgeForExport(msg)",
        "var route = messageRouteBadge(msg);",
        "function preparePrintDetails()",
        "function restorePrintDetails()",
        "function handleBeforePrint()",
        "function handleAfterPrint()",
        "node.dataset.printOpened = '1';",
        "function buildChatMessageMarkdown(msg)",
        "'**Assistant** · Route badge: ' + markdownCodeValue(badge)",
        "function buildChatMarkdown(chat)",
        "sections.join('\\n\\n---\\n\\n')",
        "function exportFileStem(title)",
        "saveBlob(new Blob([buildChatMarkdown(chat)], { type: 'text/markdown;charset=utf-8' }), filename);",
        "function exportCurrentChatMarkdown()",
        "function printCurrentChat()",
        "preparePrintDetails();",
        "function copyShareLinkTranscript()",
        "'Proxima chat: ' + chatTitle(chat) + '\\nLink: ' + window.location.href + '\\nNote: Chats stay in this browser. The full transcript is included below.\\n\\n' + buildChatMarkdown(chat)",
        "copyText(text).then(function (ok) {",
        "Copied share link and transcript.",
        "Copy failed. Select the transcript and copy it manually.",
        "ArrowDown",
        "ArrowUp",
        "if (event.key === 'Escape' && chatMenuOpen)",
        "document.addEventListener('pointerdown'",
        "chatMenu.addEventListener('focusout'",
        "button.disabled = !ready;",
        "function legacyCopyText(text)",
        "document.execCommand('copy')",
    ):
        assert token in html, token
