"""Message actions: edit, regenerate routes, fork, and state-safety wiring."""
from pathlib import Path


def web_html() -> str:
    return (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")


def test_web_ui_has_message_action_controls_and_edit_flow():
    html = web_html()
    for token in (
        "function buildUserMessageActions",
        "function buildAssistantMessageActions",
        "msg-action-copy",
        "msg-action-edit",
        "Edit & Resend",
        "Save & Resend",
        "msg-edit-input",
        "function startUserEdit",
        "function cancelActiveMessageEdit",
        "textarea.maxLength = 20100",
        "textarea.style.height = next + 'px'",
        "event.key === 'Escape'",
        "event.key === 'Enter' && !event.shiftKey",
        "Message cannot be empty.",
        "liveChat.messages.slice(0, liveIndex + 1)",
        "function makePendingAssistant",
        "routeMessage(nextText, 'auto')",
        "function focusPendingStatus",
        "function positionRegenerateMenu",
        "msg-action-menu.is-up",
        "threadEl.focus({ preventScroll: true })",
    ):
        assert token in html, token


def test_web_ui_groups_copy_read_aloud_regenerate_and_fork_actions():
    html = web_html()
    for token in (
        "msg-actions-assistant",
        "msg-action-copy-md",
        "Copy Markdown",
        "buildReadAloud(spoken)",
        "msg-action-regenerate",
        "msg-action-caret",
        "Retry same route",
        "Retry with another route",
        "command: '/research'",
        "command: '/study'",
        "command: '/cad'",
        "command: '/pptx'",
        "command: '/chat'",
        "function regenerateMessage",
        "regenerateMessage(msg.id, 'same')",
        "chat.messages.slice(0, ctx.userIndex + 1)",
        "sameItem.setAttribute('role', 'menuitem')",
        "menuTitle.setAttribute('role', 'presentation')",
        "menuSep.setAttribute('role', 'separator')",
    ):
        assert token in html, token


def test_web_ui_aborts_inflight_jobs_and_isolates_forks():
    html = web_html()
    for token in (
        "function abortChatJobs",
        "discardJobsForChat(chatId)",
        "abortChatJobs(liveChat.id)",
        "abortChatJobs(chat.id)",
        "function forkChatFromMessage",
        "JSON.parse(JSON.stringify(chat.messages.slice(0, index + 1)))",
        "chatTitle(chat) + ' (Fork)'",
        "forkCooldownUntil",
        "item.status = 'stopped'",
        "function retryMessage",
        "btn btn-secondary retry-btn",
    ):
        if token == "function retryMessage":
            assert token not in html, token
        elif token == "btn btn-secondary retry-btn":
            assert token not in html, token
        else:
            assert token in html, token


def test_web_ui_message_action_accessibility_and_mobile_rules():
    html = web_html()
    for token in (
        ".msg:hover .msg-actions,.msg:focus-within .msg-actions,.msg-actions:focus-within{opacity:1;pointer-events:auto}",
        ".msg-action:focus-visible{",
        ".msg-menu-item:focus-visible{",
        ".msg-edit-input:focus-visible{",
        "@media (max-width:860px),(hover:none){",
        ".msg-actions{opacity:1;pointer-events:auto}",
        ".msg-action,.msg-actions .read-aloud-btn{min-height:44px;padding:6px 9px;font-size:10.5px}",
        ".msg-edit-actions .btn{min-height:44px;padding:8px 12px}",
        ".msg-menu-item{min-height:44px;padding:8px 10px}",
        ".msg-action-menu{position:fixed;top:auto;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom))",
    ):
        assert token in html, token
