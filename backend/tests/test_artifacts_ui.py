"""Artifacts panel: detection, layout controls, sandboxing, and responsive rules."""
from pathlib import Path


def web_html() -> str:
    return (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")


def test_web_ui_detects_previewable_fenced_blocks():
    html = web_html()
    for token in (
        "function buildCodeBlock(lang, code)",
        "function artifactKindForLang(lang, code)",
        "if (key === 'html' || key === 'htm') return 'html';",
        "if (key === 'svg') return 'svg';",
        "if (key === 'mermaid') return 'mermaid';",
        "if (key === 'markdown' || key === 'md') return artifactLineCount(code) > 12 ? 'markdown' : null;",
        "function artifactFromFence(lang, code)",
        "artifactLineCount(code) > 12",
        "var artifact = artifactFromFence(label, code);",
        "if (artifact && !artifactPreviewRender) {",
        "var previewButton = el('button', 'code-preview');",
        "previewButton.innerHTML = PREVIEW_ICON + '<span>Open Preview</span>';",
        "openArtifactPanel(artifact, previewButton);",
        "actions.appendChild(previewButton);",
        "function collectArtifactsFromText(text, out, seen)",
        "function collectConversationArtifacts()",
        "if (tool === 'study') {",
        "scan(kit.summary);",
        "if (Array.isArray(kit.key_points)) kit.key_points.forEach(scan);",
        "if (Array.isArray(kit.flashcards)) {",
        "scan(msg.draft);",
        "artifactPreviewRender = true;",
        "renderMarkdownInto(artMarkdownEl, artifact.code);",
    ):
        assert token in html, token


def test_web_ui_artifacts_panel_markup_and_header_controls():
    html = web_html()
    for token in (
        'id="artifacts-panel"',
        'aria-label="Artifacts"',
        'aria-hidden="true" inert',
        'id="artifact-resize"',
        'role="separator"',
        'aria-orientation="vertical"',
        'aria-controls="artifacts-panel"',
        'id="artifact-kind"',
        'id="artifact-panel-title"',
        'id="artifact-switch-wrap"',
        'id="artifact-select"',
        'aria-label="Switch artifact"',
        'id="artifact-close"',
        'aria-label="Close Artifacts panel"',
        '<span>Close</span>',
        'data-artifact-view="preview"',
        'data-artifact-view="code"',
        'Preview</button>',
        'Code</button>',
        'data-artifact-width="desktop"',
        'data-artifact-width="mobile"',
        'Desktop</button>',
        'Mobile</button>',
        'id="artifact-copy"',
        'id="artifact-download"',
        'id="artifact-stage"',
        'id="artifact-frame-wrap"',
        'id="artifact-markdown"',
        'id="artifact-code"',
        'id="artifact-code-content"',
        "artState.list.length > 1",
        "artSwitchWrapEl.hidden = !many;",
        "var artSelectEl = $('artifact-select');",
        "artSelectEl.addEventListener('change', function () {",
        "var baseLabels = artState.list.map(function (item) {",
        "label = label + ' #' + labelSeen[label];",
        "buildMermaidSrcDoc(artifact.code)",
        "function artifactDownloadName(artifact)",
        "saveBlob(new Blob([artifact.code], { type: artifact.mime || artifactMime(artifact.kind) }), name);",
    ):
        assert token in html, token


def test_web_ui_artifacts_sandbox_is_strict_and_markdown_uses_safe_renderer():
    html = web_html()
    for token in (
        '<iframe class="artifact-frame" id="artifact-frame" sandbox="allow-scripts" referrerpolicy="no-referrer"',
        "artFrameEl.setAttribute('srcdoc', doc);",
        "function artifactPreviewSrcDoc(artifact)",
        "if (artifact.kind === 'svg') return attachArtifactEscapeBridge(artifactSvgSrcDoc(artifact.code));",
        "if (artifact.kind === 'mermaid') return attachArtifactEscapeBridge(buildMermaidSrcDoc(artifact.code));",
        "return attachArtifactEscapeBridge(String(artifact.code || ''));",
        "artFrameEl.removeAttribute('srcdoc');",
        "artFrameEl.hidden = true;",
        "function artifactSvgSrcDoc(code)",
        "artCodeContentEl.textContent = artifact.code;",
        "artTitleEl.textContent = artifact.title",
        "function artifactEscapeBridge()",
        "function attachArtifactEscapeBridge(doc)",
        "proxima-artifact-escape",
        "event.data !== 'proxima-artifact-escape'",
        "function mermaidCleanLabel(value)",
        "escapeHtml(lineText)",
        "function mermaidPieSvg(code)",
        "function mermaidFallbackDocument(code, note)",
        "var amp = /^\\s*&\\s*/.exec(rest);",
    ):
        assert token in html, token
    assert "allow-same-origin" not in html
    assert "artMarkdownEl.innerHTML" not in html
    assert "artFrameEl.innerHTML" not in html


def test_web_ui_artifacts_layout_resize_and_motion():
    html = web_html()
    for token in (
        "/* Artifacts side panel */",
        ".code-preview{",
        ".artifacts-panel{position:relative;flex:0 0 auto;width:0;",
        ".app.has-artifacts .artifacts-panel{width:var(--artifacts-width,480px);opacity:1;transform:none;visibility:visible;pointer-events:auto}",
        ".artifact-panel-inner{",
        "transform:translateX(26px)",
        "transition:transform .28s cubic-bezier(.2,.7,.2,1),opacity .2s ease",
        ".app.has-artifacts .artifact-panel-inner{opacity:1;transform:translateX(0)}",
        ".artifact-panel-inner{position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-width:0;background:var(--surface);border-left:1px solid var(--line-strong);overflow:hidden;opacity:0;transform:translateX(26px)",
        ".artifact-resize{position:absolute;top:0;bottom:0;left:0;z-index:7;width:9px;",
        "cursor:col-resize",
        ".artifact-stage.is-mobile-width .artifact-frame-wrap,",
        "width:375px;max-width:100%;margin-left:auto;margin-right:auto",
        "@media (max-width:1023px){",
        ".artifacts-panel{position:fixed;inset:0;z-index:75;width:100%;",
        "height:100dvh",
        ".artifact-resize{display:none}",
        ".artifact-close{min-height:44px;padding:6px 10px;border-color:var(--line);background:var(--surface);color:var(--ink);font-size:10px}",
        "@media (max-width:860px){",
        ".code-preview{min-height:44px;padding:4px 10px}",
        "@media (max-width:560px){",
        ".code-preview{font-size:11px;padding:4px 7px}",
        ".artifacts-panel,.artifact-panel-inner,.artifact-resize::after{transition:none!important}",
        ".preloader,.sidebar,.sidebar-scrim,.topbar,.composer-dock,.ambient-layer,.hud-markers,.scroll-progress,.skip,.noscript,.read-aloud,.code-copy,.code-run,.code-preview",
        ".artifacts-panel,.artifact-resize{display:none !important}",
        "function clampArtifactPanelWidth()",
        "function artifactMaxWidth()",
        "app.style.setProperty('--artifacts-width', artState.width + 'px');",
        "artResizeEl.addEventListener('pointerdown', startArtifactResize);",
        "window.addEventListener('pointermove', moveArtifactResize);",
        "window.addEventListener('pointerup', endArtifactResize);",
        "window.addEventListener('pointercancel', endArtifactResize);",
        "artResizeEl.addEventListener('keydown', onArtifactResizeKeydown);",
        "event.key === 'ArrowLeft'",
        "event.key === 'ArrowRight'",
        "event.key === 'Home'",
        "event.key === 'End'",
        "event.key === 'Escape'",
        "closeArtifactPanel(true);",
        "function artifactFocusable()",
        "event.key !== 'Tab' || !isArtifactOverlay()",
    ):
        assert token in html, token


def test_web_ui_artifacts_lifecycle_hooks_and_extensions():
    html = web_html()
    for token in (
        "function syncArtifactsAfterRender()",
        "syncArtifactsAfterRender();",
        "function openArtifactPanel(artifact, trigger)",
        "function closeArtifactPanel(restoreFocus)",
        "function setArtifactBackgroundInert(active)",
        "function syncArtifactOverlayBackground()",
        "syncArtifactOverlayBackground();",
        "mainNode.setAttribute('aria-hidden', 'true');",
        "window.addEventListener('message', function (event) {",
        "artState.returnFocus = trigger || document.activeElement;",
        "artState.view = 'preview';",
        "artState.widthMode = 'desktop';",
        "if (!chat || chat.id !== artState.chatId) { closeArtifactPanel(false); return; }",
        "if (!current) { closeArtifactPanel(false); return; }",
        "function isArtifactOverlay()",
        "if (artState && artState.open) clampArtifactPanelWidth();",
        "if (kind === 'html') return '.html';",
        "if (kind === 'svg') return '.svg';",
        "if (kind === 'markdown') return '.md';",
        "return '.mmd';",
        "if (kind === 'html') return 'HTML';",
        "if (kind === 'svg') return 'SVG';",
        "if (kind === 'markdown') return 'Markdown';",
        "if (kind === 'mermaid') return 'Mermaid';",
    ):
        assert token in html, token
    assert "document.addEventListener('keydown', onArtifactKeydown);" in html
    assert "document.addEventListener('focusin'" in html
