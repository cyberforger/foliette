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

def start(*args):
    profile = work/"profile"
    env = dict(os.environ, WEBVIEW2_USER_DATA_FOLDER=str(profile), WEBVIEW2_LANGUAGE="zh-CN",
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=0 --lang=zh-CN --accept-lang=zh-CN")
    old=next(profile.rglob("DevToolsActivePort"),None)
    if old: old.unlink()
    child = subprocess.Popen([exe,*args],env=env)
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
    return page

def compose(page,n,text):
    page.locator(".prose p").nth(n).scroll_into_view_if_needed()
    page.wait_for_timeout(150)
    page.locator(".prose p").nth(n).evaluate("""n=>{
      const r=new Range();r.selectNodeContents(n);
      getSelection().removeAllRanges();getSelection().addRange(r)
      n.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}))
    }""")
    page.get_by_title("批注",exact=True).click()
    page.locator("textarea").fill(text)

def close(page,proc):
    try:
        page.locator("header .close").click()
    except Exception:
        if not page.is_closed(): raise
    proc.wait(timeout=5)


def seen(page,heading):
    page.locator("article h1").filter(has_text=heading).wait_for()
    page.wait_for_selector(".review-switch")
    page.wait_for_timeout(250)

with tempfile.TemporaryDirectory(dir=exe.parent,ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
    work=Path(tmp)
    if os.environ.get("FOLIETTE_TEST_PREFERENCES") == "1":
        from preferences_windows import run
        run(exe, work, start, close, compose, seen, children)
        raise SystemExit
    folder=work/"文档"
    folder.mkdir()
    fence=chr(96)*3
    graph={"data":{"values":[{"a":"A","b":5},{"a":"B","b":8}]},"mark":"bar","encoding":{"x":{"field":"a","type":"ordinal"},"y":{"field":"b","type":"quantitative"}}}
    a=folder/"A.md"
    b=folder/"B.md"
    c=folder/"C.md"
    a.write_text("# Alpha\n\n第一段文字\n\n可见 **test** Test testing\n\n<details><summary>展开</summary>隐藏线索</details>\n\n"+fence+"js\n"+"\n".join("const item%d = %d;"%(i,i) for i in range(1,42))+"\n"+fence+"\n",encoding="utf8")
    b.write_text("# Beta\n\n"+fence+"vega-lite\n"+json.dumps(graph)+"\n"+fence+"\n\n"+fence+"vega-lite\ninvalid\n"+fence+"\n\n末尾正文",encoding="utf8")
    c.write_text("# Gamma\n\n## 目标章节\n\n"+"散文段落\n\n"*35+"目标航线\n\n"+"后文段落\n\n"*30,encoding="utf8")
    try:
        page=start(folder)
        tree=page.locator(".files-list")
        tabs=page.locator(".doc-tab")
        # Moving through the tree must not preview files or change the active tab.
        tree.get_by_text("A.md").wait_for()
        initial_tabs = tabs.count()
        field = page.locator(".files input")
        field.focus()
        page.keyboard.press("ArrowDown")
        assert tree.locator("button:focus").inner_text().strip() == "A.md"
        page.keyboard.press("End")
        assert tree.locator("button:focus").inner_text().strip() == "C.md"
        page.keyboard.press("ArrowUp")
        assert tree.locator("button:focus").inner_text().strip() == "B.md"
        page.keyboard.press("Home")
        page.keyboard.press("ArrowUp")
        assert field.evaluate("el => document.activeElement === el")
        field.fill("b.md")
        page.keyboard.press("ArrowDown")
        assert tree.locator("button:focus").inner_text().strip() == "B.md"
        page.keyboard.press("Escape")
        assert field.input_value() == "" and tabs.count() == initial_tabs
        tree.get_by_text("A.md").click()
        seen(page,"Alpha")
        assert tabs.count()==1 and page.locator(".preview").count()==1
        tree.get_by_text("B.md").click()
        seen(page,"Beta")
        assert tabs.count()==1
        page.locator("figure.vega svg").wait_for()
        assert "末尾正文" in page.locator("article").inner_text()
        assert page.locator("pre code.language-vega-lite").count()==1
        tree.get_by_text("B.md").dblclick()
        assert page.locator(".preview").count()==0
        tree.get_by_text("A.md").click()
        seen(page,"Alpha")
        assert tabs.count()==2
        assert page.locator("pre.shiki .line:visible").count()==15
        page.keyboard.press("Control+f")
        field=page.locator(".finder input")
        field.fill("test")
        page.get_by_text("1 / 3",exact=True).wait_for()
        page.get_by_title("全字匹配").click()
        page.get_by_text("1 / 2",exact=True).wait_for()
        page.get_by_title("区分大小写").click()
        page.get_by_text("1 / 1",exact=True).wait_for()
        page.get_by_title("全字匹配").click()
        field.fill("隐藏线索")
        page.wait_for_selector("details[open]")
        field.fill("item38")
        page.wait_for_selector(".code-short",state="detached")
        page.keyboard.press("Escape")
        assert page.locator("pre.shiki .line:visible").count()>=41
        page.locator(".line-toggle").click()
        assert page.locator(".numbered").count()==1
        print("Vega, invalid fallback, preview replacement, keep, find, hidden code PASS",flush=True)
        compose(page,0,"不应落盘的临时草稿")
        assert not page.locator(".preview").count()
        page.keyboard.press("Control+p")
        field.fill("C.md")
        page.locator(".hit").first.click()
        seen(page,"Gamma")
        assert tabs.count()==3
        assert not list(folder.glob("*.json"))
        assert page.evaluate("!JSON.stringify(localStorage).includes('不应落盘的临时草稿')")
        tabs.filter(has_text="A.md").click()
        seen(page,"Alpha")
        assert page.locator("textarea").input_value()=="不应落盘的临时草稿"
        page.keyboard.press("Escape")
        page.keyboard.press("Control+Shift+f")
        field.fill("目标航线")
        page.locator(".hit").first.click()
        seen(page,"Gamma")
        assert page.locator("article").evaluate("n=>n.scrollTop")>200
        tabs.filter(has_text="B.md").click(button="right")
        page.get_by_role("button",name="固定标签页",exact=True).click()
        assert Path(tabs.first.get_attribute("title")).name=="B.md"
        page.keyboard.press("Control+w")
        seen(page,"Alpha")
        assert tabs.count()==2
        page.keyboard.press("Control+Shift+t")
        seen(page,"Gamma")
        assert tabs.count()==3
        assert page.locator("article").evaluate("n=>n.scrollTop")>200
        # A closed middle tab must not come back after C. Undo in reverse,
        # including the pinned tab, and keep the long document's reading point.
        def tab_order():
            return [Path(t).name for t in tabs.evaluate_all("els=>els.map(e=>e.title)")]
        assert tab_order()==["B.md","A.md","C.md"]
        tabs.nth(1).click()
        seen(page,"Alpha")
        page.keyboard.press("Control+w")
        seen(page,"Gamma")
        tabs.first.click()
        seen(page,"Beta")
        page.keyboard.press("Control+w")
        seen(page,"Gamma")
        page.keyboard.press("Control+Shift+t")
        seen(page,"Beta")
        assert tab_order()==["B.md","C.md"] and tabs.first.locator(".lucide-pin").count()==1
        page.keyboard.press("Control+Shift+t")
        seen(page,"Alpha")
        assert tab_order()==["B.md","A.md","C.md"]
        tabs.last.click()
        seen(page,"Gamma")
        assert page.locator("article").evaluate("n=>n.scrollTop")>200
        page.keyboard.press("Control+t")
        page.locator(".home").wait_for()
        assert page.locator(".recent").count()>=3
        page.keyboard.press("Control+w")
        seen(page,"Gamma")
        print("quick open, folder search, drafts, pin, close and restore PASS",flush=True)
        page.screenshot(path=exe.parent/"workspace.png",scale="css")
        close(page,children[-1])
        time.sleep(2)
        page=start()
        seen(page,"Gamma")
        assert page.locator(".doc-tab").count()==3
        assert page.locator("article").evaluate("n=>n.scrollTop")>200
        assert page.locator(".files-list").is_visible()
        print("session restore PASS",flush=True)
        tabs=page.locator(".doc-tab")
        tabs.filter(has_text="A.md").click()
        seen(page,"Alpha")
        page.locator(".expand-code").click()
        line=page.locator("pre.shiki .line").nth(37)
        line.scroll_into_view_if_needed()
        page.wait_for_timeout(150)
        line.evaluate("""n=>{
          const r=new Range();r.selectNodeContents(n);
          getSelection().removeAllRanges();getSelection().addRange(r)
          n.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}))
        }""")
        page.get_by_title("批注",exact=True).click()
        page.locator("textarea").fill("代码意见")
        page.keyboard.press("Control+Enter")
        page.locator("[data-card]").wait_for()
        side=folder/"A.md.review.json"
        before=json.loads(side.read_text(encoding="utf8"))
        assert "item38" in before["items"][0]["anchor"]["exact"]
        tabs.filter(has_text="C.md").click()
        seen(page,"Gamma")
        tabs.filter(has_text="A.md").click()
        seen(page,"Alpha")
        assert page.locator(".code-short").count()==1
        page.locator(".comment-body").click()
        assert not page.locator(".code-short").count()
        page.get_by_title("更多操作",exact=True).first.click()
        page.get_by_role("button",name="编辑",exact=True).click()
        page.locator("textarea").fill("跨窗口草稿")
        tabs.filter(has_text="C.md").click()
        seen(page,"Gamma")
        before["items"].append({**before["items"][0],"id":"other","body":"外部新增"})
        side.write_text(json.dumps(before),encoding="utf8")
        tabs.filter(has_text="A.md").click()
        seen(page,"Alpha")
        assert page.locator("textarea").input_value()=="跨窗口草稿"
        page.get_by_text("外部新增",exact=True).wait_for()
        assert not page.locator(".review-conflict").count()
        print("long code annotation and independent change in background PASS",flush=True)
        tabs.filter(has_text="C.md").click()
        seen(page,"Gamma")
        compose(page,0,"另一篇的草稿")
        dialogs=[]
        def cancel(dialog):
            dialogs.append(dialog.message)
            dialog.dismiss()
        page.once("dialog",cancel)
        page.locator("header .close").click()
        page.wait_for_timeout(300)
        assert dialogs and page.locator("textarea").input_value()=="另一篇的草稿"
        page.locator("textarea").press("Escape")
        tabs.filter(has_text="A.md").click()
        seen(page,"Alpha")
        assert page.locator("textarea").input_value()=="跨窗口草稿"
        with page.context.expect_page(timeout=9000) as opened:
            box=tabs.filter(has_text="A.md").bounding_box()
            page.mouse.move(box["x"]+28,box["y"]+14)
            page.mouse.down()
            page.mouse.move(box["x"]+35,140,steps=8)
            page.mouse.up()
        second=opened.value
        second.set_default_timeout(8000)
        try:
            seen(second,"Alpha")
            page.locator(".doc-tab").filter(has_text="A.md").wait_for(state="detached")
            assert page.locator(".doc-tab").count()==2
            assert not second.locator(".files-list").count()
            assert second.locator("textarea").input_value()=="跨窗口草稿"
            assert json.loads(side.read_text(encoding="utf8"))==before
            assert second.evaluate("!JSON.stringify(localStorage).includes('跨窗口草稿')")
            second.locator("textarea").press("Escape")
            print("window handoff with draft PASS",flush=True)
        finally:
            if not second.is_closed():
                second.on("dialog",lambda d:d.accept())
                second.locator("header .close").click()
        close(page,children[-1])
        time.sleep(1.5)
        page=start(str(c),"#目标章节")
        seen(page,"Gamma")
        assert page.locator(".doc-tab").count()==1
        assert page.locator("article").evaluate("n=>n.scrollTop")<100
        page.get_by_title("窗口菜单",exact=True).click()
        page.get_by_text("启动时恢复会话",exact=False).last.click()
        close(page,children[-1])
        time.sleep(1.5)
        page=start()
        page.locator(".home").wait_for()
        page.get_by_text("恢复上次会话",exact=True).click()
        seen(page,"Gamma")
        page.get_by_title("窗口菜单",exact=True).click()
        page.get_by_text("启动时恢复会话",exact=False).last.click()
        page.wait_for_timeout(900)
        children[-1].terminate()
        children[-1].wait(timeout=5)
        time.sleep(2)
        page=start()
        page.get_by_text("恢复上次会话",exact=True).click()
        seen(page,"Gamma")
        print("explicit document, anchor, auto-restore toggle, interrupted process recovery PASS",flush=True)
        page.keyboard.press("Control+,")
        dialog=page.locator("dialog.settings")
        dialog.wait_for()
        dialog.get_by_role("button",name="外观",exact=True).click()
        dialog.get_by_text("深色",exact=True).click()
        assert page.locator("html").get_attribute("data-theme")=="dark"
        dialog.get_by_role("button",name="阅读",exact=True).click()
        dialog.locator("input[type=range]").first.press("ArrowRight")
        page.wait_for_function("()=>getComputedStyle(document.querySelector('article .prose')).fontSize==='17px'")
        page.screenshot(path=exe.parent/"settings.png",scale="css")
        dialog.get_by_role("button",name="批注",exact=True).click()
        dialog.get_by_placeholder("留空则匿名").fill("测试人员")
        dialog.locator(".green").click()
        page.keyboard.press("Escape")
        dialog.wait_for(state="detached")
        page.keyboard.press("Control+0")
        page.wait_for_function("()=>getComputedStyle(document.querySelector('.prose')).fontSize==='16px'")
        page.keyboard.press("Control+Shift+m")
        page.locator(".review-panel").wait_for()
        page.keyboard.press("F8")
        page.locator(".app.focus").wait_for()
        assert not page.locator("aside").is_visible()
        assert not page.locator(".review-panel").is_visible()
        page.keyboard.press("Control+f")
        search=page.locator(".finder input")
        search.fill("段落")
        search.evaluate("""node=>{
          for (const key of ["ArrowDown","Enter","Escape","F8"]) {
            const ev=new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,isComposing:true})
            if(!node.dispatchEvent(ev)) throw Error("IME key consumed: "+key)
          }
        }""")
        assert search.is_visible() and page.locator(".app.focus").count()
        page.keyboard.press("Escape")
        page.locator(".finder").wait_for(state="detached")
        assert page.locator(".app.focus").count()
        page.keyboard.press("F11")
        page.wait_for_timeout(550)
        assert page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'})")
        page.keyboard.press("Escape")
        page.locator(".app.focus").wait_for(state="detached")
        assert page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'})")
        page.keyboard.press("Escape")
        page.wait_for_function("async()=>!await window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'})")
        page.locator(".review-panel").wait_for()
        print("IME event passthrough and layered Escape PASS",flush=True)
        compose(page,0,"昵称测试")
        page.locator("textarea").evaluate("""node=>{
            for (const key of ["Enter","Escape"]) node.dispatchEvent(new KeyboardEvent("keydown",{key,ctrlKey:true,bubbles:true,isComposing:true}))
        }""")
        assert page.locator("textarea").input_value()=="昵称测试"
        page.keyboard.press("Control+Enter")
        page.locator("[data-card]").wait_for()
        cside=folder/"C.md.review.json"
        assert json.loads(cside.read_text(encoding="utf8"))["items"][0]["author"]=="测试人员"
        css=work/"user.css"
        css.write_text(".prose { --hot-test: first; }")
        page.evaluate("""css=>{
             const key="foliette.preferences";
             localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)),css}));
             window.dispatchEvent(new Event("prefs"))
        }""",str(css))
        def check_style(value):
            for _ in range(50):
                if page.locator(".prose").evaluate("n=>getComputedStyle(n).getPropertyValue('--hot-test').trim()")==value:return
                page.wait_for_timeout(100)
            raise AssertionError(value)
        check_style("first")
        css.write_text(".prose { --hot-test: second; }")
        check_style("second")
        page.keyboard.press("Control+,")
        dialog.get_by_role("button",name="外观",exact=True).click()
        dialog.get_by_text("恢复默认外观").click()
        check_style("")
        page.keyboard.press("Escape")
        print("settings, dark theme, focus and fullscreen, author, CSS watch and reset PASS",flush=True)
        close(page,children[-1])
        for ext in ["md", "markdown", "mdx"]:
            doc=folder/("双击 打开."+ext)
            doc.write_text("# 读取 "+ext,encoding="utf8")
            page=start(str(doc))
            seen(page,"读取 "+ext)
            close(page,children[-1])
            assert doc.read_text(encoding="utf8")=="# 读取 "+ext
            assert not Path(str(doc)+".review.json").exists()
        print("Chinese paths with spaces, md / markdown / mdx startup PASS",flush=True)
        for filename,data in [("空 文件.md",b""),("错误编码.md",bytes([255,254,255]))]:
            bad=folder/filename
            bad.write_bytes(data)
            page=start(str(bad))
            if not data:
                page.get_by_text("这份文档是空的",exact=True).wait_for()
            else:
                page.get_by_text("无法读取文件，请检查权限和 UTF-8 编码",exact=True).wait_for()
            close(page,children[-1])
            assert bad.read_bytes()==data and not Path(str(bad)+".review.json").exists()
        print("empty input, unreadable UTF-8 and no implicit writes PASS",flush=True)
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=5)
        time.sleep(1)
