"""Run against a debug --features rehearsal,custom-protocol build. No installer executes."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
import os, tempfile, subprocess, json, threading, time, secrets

root=Path(__file__).resolve().parents[1]
exe=Path(os.environ.get("FOLIETTE_TEST_EXE",root/"src-tauri/target/update-drill/foliette.exe"))
requests=[]
payload=b"Foliette inert verification fixture"
class Feed(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        requests.append(self.path)
        if self.path=="/latest.json":
            data=json.dumps(manifest).encode()
        elif self.path=="/update.exe" and scenario!="missing":
            data=payload+(b"x" if scenario=="changed" else b"")
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type","application/json" if self.path.endswith("json") else "application/octet-stream")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)

with tempfile.TemporaryDirectory(dir=exe.parent,ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
    work=Path(tmp)
    key=work/"ephemeral.key"
    file=work/"update.exe"
    file.write_bytes(payload)
    password=secrets.token_hex(16)
    def signer(*args):
        subprocess.run(["node",str(root/"node_modules/@tauri-apps/cli/tauri.js"),"signer",*args],
                       check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    signer("generate","--ci","-p",password,"-w",key)
    # Use the same environment-based signing flow as the candidate job.
    env=dict(os.environ,TAURI_SIGNING_PRIVATE_KEY=key.read_text().strip(),TAURI_SIGNING_PRIVATE_KEY_PASSWORD=password)
    subprocess.run(["node",str(root/"node_modules/@tauri-apps/cli/tauri.js"),"signer","sign",file],
                   env=env,check=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    del env
    key.unlink()
    server=ThreadingHTTPServer(("127.0.0.1",0),Feed)
    port=server.server_port
    threading.Thread(target=server.serve_forever,daemon=True).start()
    manifest={"version":"99.0.0","notes":"Rehearsal","platforms":{"windows-x86_64":{
        "signature":Path(str(file)+".sig").read_text().strip(),"url":f"http://127.0.0.1:{port}/update.exe"}}}
    doc=work/"sample.md"
    doc.write_text("# test\n\nDraft here")
    profile=work/"profile"
    env=dict(os.environ,WEBVIEW2_USER_DATA_FOLDER=str(profile),WEBVIEW2_LANGUAGE="zh-CN",WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=0 --lang=zh-CN --accept-lang=zh-CN",FOLIETTE_TEST_PORT=str(port),FOLIETTE_TEST_PUBLIC=Path(str(key)+".pub").read_text().strip())
    child=subprocess.Popen([exe,doc],env=env)
    try:
        for _ in range(150):
            pf=next(profile.rglob("DevToolsActivePort"),None)
            if pf and pf.stat().st_size:break
            time.sleep(.1)
        browser=pw.chromium.connect_over_cdp("http://127.0.0.1:"+pf.read_text().splitlines()[0])
        page=browser.contexts[0].pages[0]
        page.set_default_timeout(6500)
        page.wait_for_selector(".review-switch")
        assert page.locator("html").get_attribute("lang")=="zh-CN"
        page.locator(".prose p").evaluate("n=>{getSelection().selectAllChildren(n)}")
        page.keyboard.press("Control+Alt+m")
        page.locator("textarea").fill("unsaved")
        def about():
            page.keyboard.press("Control+,")
            page.locator(".pref-nav button").last.click()
            page.wait_for_selector(".manual-update")
        about()
        assert not requests
        button=page.locator(".manual-update .css-pick")
        scenario="missing"
        manifest["version"]="0.0.1"
        button.click()
        page.get_by_text("未发现新版本",exact=True).wait_for()
        manifest["version"]="99.0.0"
        button.click()
        page.get_by_text("Rehearsal",exact=True).wait_for()
        for scenario in ["missing","changed","ok"]:
            before=len(requests)
            button.click()
            for _ in range(100):
                if len(requests)>before and button.is_enabled(): break
                page.wait_for_timeout(50)
            assert len(requests)>before and requests[-1]=="/update.exe"

            if scenario!="ok":
                assert "失败" in page.locator(".manual-update [role=status]").inner_text()
        page.get_by_text("已验证，可稍后安装。",exact=True).wait_for()
        page.keyboard.press("Escape")
        assert page.locator("textarea").input_value()=="unsaved"
        about()
        button.click()
        page.get_by_text("请先保存批注并关闭其他窗口。",exact=True).wait_for()
        page.keyboard.press("Escape")
        assert page.locator("textarea").input_value()=="unsaved"
        print("PASS: manual only, older and newer versions, failed download, tampered payload, signed payload, defer, draft guard")
    finally:
        child.terminate()
        child.wait(timeout=8)
        server.shutdown()
