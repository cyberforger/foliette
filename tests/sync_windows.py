"""Windows integration test. Only test children get a private WebView2 profile."""
import csv
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
exe = Path(os.environ.get("FOLIETTE_TEST_EXE",root/"src-tauri/target/m6-desktop/foliette.exe"))
children = []

def start(label):
    profile = work/label
    env = dict(os.environ, WEBVIEW2_USER_DATA_FOLDER=str(profile), WEBVIEW2_LANGUAGE="zh-CN",
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=0 --lang=zh-CN --accept-lang=zh-CN")
    child = subprocess.Popen([exe,folder if label=="A" else doc],env=env)
    children.append(child)
    for _ in range(100):
        portfile = next(profile.rglob("DevToolsActivePort"),None)
        if portfile and portfile.stat().st_size:
            break
        time.sleep(.1)
    assert portfile, list(profile.glob("*"))
    port = portfile.read_text().splitlines()[0]
    browser = pw.chromium.connect_over_cdp("http://127.0.0.1:"+port)
    context = browser.contexts[0]
    page = context.pages[0] if context.pages else context.wait_for_event("page",timeout=5000)
    page.set_default_timeout(6000)
    page.wait_for_selector("main")
    if label=="A":
        tree=page.locator(".files-list")
        tree.get_by_text("资料",exact=True).click()
        assert tree.locator("button span").all_inner_texts()==["资料","第2节.md","第10节.md","联动测试.md"]
        page.get_by_placeholder("筛选文件").fill("第10")
        tree.get_by_text("第10节.md").click()
        page.get_by_placeholder("筛选文件").fill("")
        page.wait_for_selector("aside")
        assert tree.locator(".active").inner_text()=="第10节.md"
        page.screenshot(path=exe.parent/"layout.png")
        page.get_by_title("全部折叠",exact=True).click()
        assert page.locator(".outline-row").count()==1
        page.get_by_title("全部展开",exact=True).click()
        assert page.locator(".outline-row").count()>4
        page.locator("aside").get_by_role("button",name="导航测试",exact=True).click()
        page.wait_for_timeout(1550)
        y=page.locator("article").evaluate("n=>n.scrollTop")
        assert y>300
        link=page.locator("article").get_by_text("跨文档链接",exact=True)
        link.hover()
        page.locator(".link-preview").filter(has_text="目的地").wait_for()
        page.screenshot(path=exe.parent/"preview.png")
        foot=page.locator("article .footnote-ref a").first
        foot.hover()
        page.locator(".link-preview").filter(has_text="本地脚注正文").wait_for()
        foot.click()
        page.wait_for_timeout(1550)
        assert page.locator("article").evaluate("n=>n.scrollTop")>y+300
        page.keyboard.press("Alt+ArrowLeft")
        assert abs(page.locator("article").evaluate("n=>n.scrollTop")-y)<3
        link.click()
        page.locator("article h2").filter(has_text="目的地").wait_for()
        page.wait_for_timeout(350)
        assert page.locator("article").evaluate("n=>n.scrollTop")>200
        page.keyboard.press("Alt+ArrowLeft")
        link.wait_for()
        page.wait_for_timeout(350)
        assert abs(page.locator("article").evaluate("n=>n.scrollTop")-y)<3
        page.keyboard.press("Alt+ArrowRight")
        page.locator("article h2").filter(has_text="目的地").wait_for()
        page.wait_for_timeout(300)
        page.keyboard.press("Alt+ArrowLeft")
        link.wait_for()
        page.wait_for_timeout(300)
        page.locator("article").get_by_text("本地图像",exact=True).click()
        page.locator("dialog img").wait_for()
        page.keyboard.press("Escape")
        page.locator("dialog").wait_for(state="detached")
        print("outline, hover, footnote, cross-file history and image PASS")
        page.get_by_title("文件栏",exact=True).click()
        assert not tree.is_visible() and page.locator("aside").is_visible()
        page.get_by_title("文件栏",exact=True).click()
        page.get_by_title("大纲",exact=True).click()
        assert tree.is_visible() and not page.locator("aside").is_visible()
        page.get_by_title("大纲",exact=True).click()
        page.get_by_title("文件栏选项").click()
        page.get_by_text("显示所有文件",exact=True).click()
        tree.get_by_text("note.txt").wait_for()
        assert ".review.json" not in tree.inner_text()
        tree.get_by_text("联动测试.md",exact=True).click()
        page.locator(".prose h1").filter(has_text="章节").first.wait_for()
        print("folder tree, filtering, sorting, independent panels PASS")
    page.wait_for_selector(".review-switch")
    page.wait_for_timeout(300)
    return page

def compose(page,n,text):
    page.locator(".prose p").nth(n).evaluate("""n=>{
      const r=new Range();r.selectNodeContents(n);
      getSelection().removeAllRanges();getSelection().addRange(r)
      n.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}))
    }""")
    page.get_by_title("批注",exact=True).click()
    page.locator("textarea").fill(text)

def read():
    return json.loads(side.read_text(encoding="utf8"))

def close(page,proc):
    try:
        page.locator("header .close").click()
    except Exception:
        if not page.is_closed(): raise
    proc.wait(timeout=5)

with tempfile.TemporaryDirectory(dir=exe.parent,ignore_cleanup_errors=True) as tmp, sync_playwright() as pw:
    work = Path(tmp)
    folder=work/"fixture"
    folder.mkdir()
    sub=folder/"资料"
    sub.mkdir()
    for name in ["第2节.md","第10节.md"]:
        (sub/name).write_text((root/"tests/fixtures/雾港夜航 修正.md").read_text(encoding="utf8"),encoding="utf8")
    (sub/"第10节.md").write_text("# 手册\n\n"+"内容\n\n"*45+"## 前一节\n\n### 子节\n\n#### 第四层\n\n##### 第五层\n\n###### 第六层\n\n## 导航测试\n\n[跨文档链接](第2节.md#目的地) · [本地图像](../定位.svg) · 脚注[^1]\n\n"+"段落\n\n"*45+"[^1]: 本地脚注正文",encoding="utf8")
    (sub/"第2节.md").write_text("# 另一篇\n\n"+"段落\n\n"*35+"## 目的地\n\n这里是预览内容。\n\n"+"段落\n\n"*35,encoding="utf8")
    (folder/"定位.svg").write_bytes((root/"tests/fixtures/定位.svg").read_bytes())
    (folder/"note.txt").write_text("sample")
    (folder/"unused.md.review.json").write_text("{}")
    doc = folder/"联动测试.md"
    side = folder/"联动测试.md.review.json"
    source = "# 章节\n\n第一处文字\n\n第二处文字"
    doc.write_text(source,encoding="utf8")
    try:
        a,b = start("A"),start("B")
        compose(a,0,"来自 A")
        compose(b,1,"来自 B")
        assert not side.exists()
        # Deny file creation only in this disposable, newly created fixture directory.
        user=next(csv.reader([subprocess.check_output(["whoami","/user","/fo","csv","/nh"]).decode("ascii","replace")]))[1]
        def acl(*args):
            subprocess.run(["icacls",folder,*args],check=True,stdout=subprocess.DEVNULL)
        acl("/deny","*"+user+":(WD)")
        try:
            a.locator(".composer .submit").click()
            a.wait_for_selector("[role=alert]")
            assert a.locator("textarea").input_value()=="来自 A"
            assert not side.exists() and doc.read_text(encoding="utf8")==source
        finally:
            acl("/remove:d","*"+user)
        print("unwritable folder PASS")
        for p in (a,b):
            p.locator(".composer .submit").evaluate("n=>n.click()")
        for p in (a,b):
            p.locator("[data-card]").nth(1).wait_for()
            assert p.locator(".review-switch").count()==1
        assert {i["body"] for i in read()["items"]}=={"来自 A","来自 B"}
        print("two concurrent additions PASS")
        for p,text in [(a,"A 提交"),(b,"B 草稿")]:
            p.locator("[data-card]").first.hover()
            p.get_by_title("更多操作").first.click()
            p.get_by_role("button",name="编辑",exact=True).click()
            p.locator("textarea").fill(text)
        a.locator(".composer .submit").click()
        b.wait_for_selector(".review-conflict")
        assert b.locator("textarea").input_value()=="B 草稿"
        assert "B 草稿" not in side.read_text(encoding="utf8")
        b.locator(".composer .submit").click()
        b.get_by_text("使用外部版本",exact=True).click()
        good=read()
        assert sorted(i["body"] for i in good["items"]).count("A 提交")==1
        print("same-item conflict PASS")
        side.write_text("{",encoding="utf8")
        a.wait_for_selector("[role=alert]")
        assert a.locator("[data-card]").count()==2 and side.read_bytes()==b"{"
        good["items"][0]["body"]="外部修改"
        side.write_text(json.dumps(good),encoding="utf8")
        a.get_by_text("外部修改",exact=True).wait_for()
        assert doc.read_text(encoding="utf8")==source
        doc.unlink()
        a.get_by_text("正文暂时无法读取",exact=False).wait_for()
        assert a.locator(".prose p").count()==2
        doc.write_text("新增段落\n\n"+source,encoding="utf8")
        for p in (a,b):
            p.get_by_text("新增段落",exact=True).wait_for()
        print("invalid sidecar, external edits, document recreation PASS")
        close(a,children[0])
        close(b,children[1])
        c=start("C")
        c.locator(".review-switch").click()
        c.get_by_text("外部修改",exact=True).wait_for()
        assert c.locator("[data-card]").count()==2
        assert read()==good and doc.read_text(encoding="utf8")=="新增段落\n\n"+source
        print("restart PASS")
        compose(c,0,"关闭前保留")
        dialogs=[]
        def dismiss(dialog):
            dialogs.append(dialog.message)
            dialog.dismiss()
        c.once("dialog",dismiss)
        c.locator("header .close").click()
        for _ in range(50):
            if dialogs: break
            c.wait_for_timeout(50)
        assert dialogs and c.locator("textarea").input_value()=="关闭前保留"
        assert read()==good
        c.locator("textarea").press("Escape")
        close(c,children[2])
        print("cancel close with a draft PASS")
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=5)
        time.sleep(1)
