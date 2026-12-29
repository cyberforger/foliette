"""Render the same vector mark for WebView and Windows at common display scales."""
import struct
from pathlib import Path
from playwright.sync_api import sync_playwright

icons = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
# Largest size first so Tauri's CachedIcon::new_ico (which decodes entry 0 for
# runtime taskbar/Alt-Tab icons) embeds a sharp 256x256 bitmap while Windows
# Explorer still picks exact small sizes from the same multi-frame ICO.
sizes = [256, 128, 64, 48, 40, 32, 24, 20, 16]
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page()
    page.set_content("<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>" +
                     (icons / "foliette.svg").read_text(encoding="utf8"))
    data = []
    for size in sizes:
        page.set_viewport_size({"width":size,"height":size})
        data.append(page.screenshot(omit_background=True))
    browser.close()
offset = 6 + 16 * len(data)
with (icons / "icon.ico").open("wb") as out:
    out.write(struct.pack("<HHH", 0, 1, len(sizes)))
    for size, png in zip(sizes, data):
        out.write(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
        offset += len(png)
    out.write(b"".join(data))
