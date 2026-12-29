"""Exercise an extracted package and a closed-app replacement in a private profile."""
import hashlib, os, shutil, subprocess, tempfile, time
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
target=root/"src-tauri/target"
assets=target/"distribution/assets"
for row in (assets/"SHA256SUMS").read_text().splitlines():
    digest,name=row.split("  ")
    assert hashlib.sha256((assets/name).read_bytes()).hexdigest()==digest
archive=next(assets.glob("*portable.zip"))
with tempfile.TemporaryDirectory(dir=target,ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
    work=Path(tmp)
    profile=work/"profile"
    app=work/"免安装 测试"
    app.mkdir()
    doc=work/"资料 试用.md"
    side=Path(str(doc)+".review.json")
    sample=(root/"tests/fixtures/布局与回退.md").read_bytes()
    doc.write_bytes(sample)
    def extract():
        with ZipFile(archive) as z:
            assert not z.testzip()
            assert all(Path(n).name==n for n in z.namelist())
            z.extractall(app)
    if os.getenv("FOLIETTE_PREVIOUS"):
        for name in ["foliette.exe","WebView2Loader.dll"]:
            f=Path(os.environ["FOLIETTE_PREVIOUS"])/name
            if f.exists():shutil.copyfile(f,app/name)
    else:extract()
    def run(pass_no):
        for old in profile.rglob("DevToolsActivePort"):old.unlink()
        env=dict(os.environ,WEBVIEW2_USER_DATA_FOLDER=str(profile),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=0 --lang=zh-CN --accept-lang=zh-CN")
        child=subprocess.Popen([app/"foliette.exe",doc],env=env)
        try:
            for _ in range(160):
                port=next(profile.rglob("DevToolsActivePort"),None)
                if port and port.stat().st_size:break
                time.sleep(.1)
            b=pw.chromium.connect_over_cdp("http://127.0.0.1:"+port.read_text().splitlines()[0])
            p=b.contexts[0].pages[0]
            p.set_default_timeout(12000)
            p.wait_for_selector(".review-switch")
            assert p.locator(".diagram svg").count()==3
            assert p.locator("pre code.language-mermaid").count()==1
            assert not p.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('github.com/'))")
            if pass_no==0:
                p.locator(".prose h1").evaluate("n=>getSelection().selectAllChildren(n)")
                p.keyboard.press("Control+Alt+m")
                p.locator("textarea").fill("迁移后保留")
                p.keyboard.press("Control+Enter")
                p.locator("[data-card]").wait_for()
                p.keyboard.press("Control+,")
                p.locator(".pref-nav button").nth(1).click()
                p.get_by_text("深色",exact=True).click()
                p.keyboard.press("Escape")
            else:
                assert p.locator("html").get_attribute("data-theme")=="dark"
                if not p.locator(".review-panel").count():p.locator(".review-switch").click()
                assert p.locator(".comment-body").inner_text()=="迁移后保留"
                if pass_no==1:
                    p.keyboard.press("Control+,")
                    p.locator(".settings select").first.select_option("en")
                    p.keyboard.press("Escape")
                else: assert p.locator(".review-switch").get_attribute("title")=="Comments and highlights"
            try:p.locator("header .close").click()
            except Exception:
                if not p.is_closed():raise
            child.wait(timeout=7)
        finally:
            if child.poll() is None:child.terminate();child.wait(timeout=5)
        time.sleep(1)
    run(0)
    annotation=side.read_bytes()
    extract()
    run(1)
    run(2)
    assert doc.read_bytes()==sample and side.read_bytes()==annotation
    print("PASS: checksums, extraction, replacement, native Mermaid recovery, theme, language, unchanged annotations and source")
