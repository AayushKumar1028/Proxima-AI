import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

test("desktop Appearance settings expose theme, reduced motion, and font size controls", () => {
  for (const token of [
    'id="settings-tab-appearance"',
    'id="settings-pane-appearance"',
    'data-settings-tab="appearance"',
    'name="desktop-theme" value="dark"',
    'name="desktop-theme" value="light"',
    'name="desktop-theme" value="high-contrast"',
    'id="appearance-reduced-motion"',
    'id="appearance-font-size"',
    'min="0" max="3" step="1"',
    'id="appearance-font-size-value"',
    'appearance-scale-labels',
    '>Small</span><span>Default</span><span>Large</span><span>XL<',
  ]) {
    assert.ok(html.includes(token), token);
  }
  assert.match(html, /<script>[\s\S]*localStorage\.getItem\("proxima\.desktop\.theme"\)[\s\S]*<\/script>/);
  assert.ok(js.includes('const DESKTOP_THEMES = ["dark", "light", "high-contrast"];'));
  assert.ok(js.includes('const DESKTOP_FONT_SIZES = ["small", "default", "large", "xl"];'));
  assert.ok(js.includes("applyThemeChoice(next, false)") || js.includes("applyThemeChoice(DESKTOP_THEMES.includes(storedTheme) ? storedTheme : \"dark\", false)"));
  assert.ok(js.includes("applyFontSizeChoice(Number(range.value), true)"));
  assert.ok(js.includes("applyReducedMotionChoice(box.checked, true)"));
  assert.ok(js.includes('targets.add("appearance");'));
});

test("desktop theme, typography scale, motion, and focus-override CSS contracts exist", () => {
  for (const token of [
    ':root[data-theme="light"]',
    ':root[data-theme="high-contrast"]',
    ':root[data-font-size="small"] { --font-scale: 0.875; }',
    ':root[data-font-size="large"] { --font-scale: 1.125; }',
    ':root[data-font-size="xl"] { --font-scale: 1.25; }',
    ":root[data-reduced-motion=\"true\"] *",
    "@media (prefers-reduced-motion: reduce)",
    "font-size: calc(",
    "var(--font-scale, 1)",
    ".appearance-choice:has(input:checked)",
    ".chat-form textarea:focus-visible",
    "#chat-input:focus-visible",
    "outline: 3px solid var(--accent);",
    "outline: 2px solid var(--accent);",
  ]) {
    assert.ok(css.includes(token), token);
  }
  assert.ok(!css.includes("outline: none;\n}\n.chat-form textarea:focus-visible"));
});

test("desktop modal focus traps, Escape, keyboard lists, and polite live status are wired", () => {
  for (const token of [
    'id="chat-live-status" role="status" aria-live="polite" aria-atomic="true"',
    'id="chat-thread" role="log" aria-live="polite"',
    'aria-busy="false"',
    'aria-relevant="additions text"',
    'role="dialog" aria-modal="true" aria-label="Settings"',
  ]) {
    assert.ok(html.includes(token), token);
  }
  for (const token of [
    "function initModalA11y()",
    "function initSidebarKeyboardNav()",
    "function initRovingListNav(container, primarySelector)",
    "function setChatLiveStatus(message)",
    "function setChatThreadBusy(busy)",
    'dom.chatThread.setAttribute("aria-busy", busy ? "true" : "false")',
    'setChatLiveStatus("Sending message. Waiting for Proxima.")',
    'setChatLiveStatus(liveOutcome)',
    'setChatLiveStatus("Comparison complete.")',
    'event.key === "Escape"',
    'overlay.querySelector(".modal-close")',
    "returnFocus.set(overlay",
    "initSidebarKeyboardNav();",
    "initModalA11y();",
  ]) {
    assert.ok(js.includes(token), token);
  }
  assert.ok(!/aria-live=["']assertive["']/.test(html + js));
});
