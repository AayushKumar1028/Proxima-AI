"""Open Gemini in headed Chromium so you can sign in once.

The login is kept in Proxima's browser profile (``browser_profile`` at the
repository root by default). The browser worker reuses that folder later, so
you do not need an API key.
"""
from __future__ import annotations

import sys

from browser_ai import get_config


def main() -> int:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("Playwright is not installed. Run: pip install -r requirements.txt", file=sys.stderr)
        return 1

    config = get_config()
    profile = config.browser_profile
    gemini_url = config.gemini_url

    print("Opening Gemini in a headed Chromium window...")
    print("Sign in to your Google account, then close the browser window.")
    print(f"Profile folder: {profile}")
    try:
        with sync_playwright() as playwright:
            context = playwright.chromium.launch_persistent_context(
                user_data_dir=str(profile),
                headless=False,
            )
            try:
                page = context.pages[0] if context.pages else context.new_page()
                page.goto(gemini_url, wait_until="domcontentloaded", timeout=60000)
                print("Gemini is open. Finish sign-in in the window, then close it.")
                # Stay open until the user closes the window or presses Ctrl+C.
                while context.pages:
                    context.pages[0].wait_for_timeout(1000)
            except KeyboardInterrupt:
                print("\nClosed with Ctrl+C. The saved login stays in the browser profile.")
            except Exception:  # noqa: BLE001 - closing the window raises in Playwright
                pass
            finally:
                try:
                    context.close()
                except Exception:  # noqa: BLE001
                    pass
    except KeyboardInterrupt:
        print("\nClosed with Ctrl+C. The saved login stays in the browser profile.")
        return 0
    except Exception as exc:  # noqa: BLE001
        message = str(exc)
        print(f"Could not open Chromium: {message}", file=sys.stderr)
        if "display" in message.lower() or "xserver" in message.lower() or "headed" in message.lower():
            print(
                "Headed mode needs a desktop display. Run this from your desktop session, not a headless server.",
                file=sys.stderr,
            )
        return 1
    print("Browser closed. The saved login stays in the browser profile.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
