"""Exercise preferences only with a separate TAURI_CONFIG identifier and temporary WebView profile."""
import json
import os
from pathlib import Path
import subprocess


def run(exe, work, start, close, compose, seen, children):
    identifier = "app.foliette.prefstest8426"
    binary = exe.read_bytes()
    if identifier.encode() not in binary or b"app.foliette.reader" in binary:
        raise RuntimeError("Use the isolated preferences test build only")
    del binary
    # The test editor only writes its arguments to Code.args alongside the executable.
    probe = work / "Code.exe"
    subprocess.run(["rustc","-","-o",str(probe)],check=True,text=True,input=r"""
#![windows_subsystem="windows"]
fn main() {
    let path = std::env::current_exe().unwrap().with_extension("args");
    let args = std::env::args().skip(1).collect::<Vec<_>>().join("\n");
    std::fs::write(path, args).unwrap();
}
""")
    doc = work / "临时 文档.md"
    text = "# 航行\n\n测试段落\n\n另一段落\n\n~~~js\nconst x = 1;\n~~~\n"
    doc.write_text(text, encoding="utf8")
    side = Path(str(doc) + ".review.json")
    config = Path(os.environ["APPDATA"]) / identifier
    config.mkdir(exist_ok=False)
    editor = config / "editor-path.txt"
    try:
        editor.write_text(str(probe), encoding="utf8")

        def settings():
            p.keyboard.press("Control+,")
            d = p.locator("dialog.settings")
            d.wait_for()
            return d

        def tab(name):
            d.locator(".pref-nav").get_by_text(name, exact=True).click()

        def dismiss():
            p.keyboard.press("Escape")
            d.wait_for(state="detached")

        def values():
            return p.evaluate("""()=>{const read=k=>localStorage.getItem('foliette.'+k);
                return {...JSON.parse(read('preferences')), color:read('highlightColor'),
                wrap:read('wrap'),lines:read('lines'),restore:read('restore'),
                lang:read('language'),recent:read('recent')}}""")

        def reset(*allowed):
            before = values()
            d.locator(".reset").click()
            p.wait_for_timeout(300)
            after = values()
            diff = {k for k in before if before[k] != after[k]}
            assert diff and diff <= set(allowed), diff
            return after

        p = start(doc)
        seen(p, "航行")
        initial = p.evaluate("document.documentElement.lang")
        assert initial == "zh-CN"
        d = settings()
        d.locator(".css-pick").filter(has_text=str(probe)).wait_for()
        d.locator("input[type=checkbox]").uncheck()
        assert not d.locator(".keys").count()
        tab("关于")
        assert d.locator(".keys").count() >= 17
        tab("外观")
        for theme, label in [("light","浅色"),("dark","深色")]:
            d.get_by_text(label, exact=True).click()
            assert p.locator("html").get_attribute("data-theme") == theme
        tab("阅读")
        d.locator("input[type=range]").first.press("ArrowRight")
        for cb in d.locator("input[type=checkbox]").all():
            cb.check()
        p.locator(".code-block.numbered.code-block-wrapped").wait_for(state="attached")
        tab("批注")
        d.get_by_placeholder("留空则匿名").fill("航海员")
        d.locator(".green").click()
        dismiss()
        compose(p, 0, "保留这条")
        p.keyboard.press("Control+Enter")
        p.locator("[data-card]").first.wait_for()
        saved = side.read_bytes()
        assert json.loads(saved)["items"][0]["author"] == "航海员"
        compose(p, 1, "草稿不丢")
        d = settings()
        d.locator("select").first.select_option("en")
        assert d.get_attribute("aria-label") == "Settings"
        assert p.locator(".code-block-copy").first.get_attribute("title") == "Copy code"
        assert p.locator("textarea").input_value() == "草稿不丢"
        d.locator("select").first.select_option("zh-CN")
        assert p.locator(".review-switch").get_attribute("title") == "批注与高亮"
        dismiss()
        p.locator("textarea").fill("")
        p.keyboard.press("Escape")
        p.locator("textarea").wait_for(state="detached")
        p.evaluate("()=>window.__TAURI_INTERNALS__.invoke('edit_source',{link:null,line:3})")
        for _ in range(40):
            if probe.with_suffix(".args").exists():
                break
            p.wait_for_timeout(100)
        assert probe.with_suffix(".args").read_text("utf8").splitlines() == ["--goto",str(doc)+":3:1"]
        print("PASS live languages, shortcuts, themes, draft, author and editor arguments")
        css = work / "test.css"
        css.write_text(".prose { --probe: yes }")
        p.evaluate("""css=>{let k='foliette.preferences';
            localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)),css}));
            window.dispatchEvent(new Event('prefs'))}""",str(css))
        d = settings()
        tab("批注")
        d.locator("input[type=checkbox]").uncheck()
        tab("通用")
        d.locator("select").first.select_option("en")
        dismiss()
        before = values()
        close(p,children[-1])
        p = start(doc)
        seen(p,"航行")
        assert values() == before, (values(), before)
        assert p.evaluate("document.documentElement.lang") == "en"
        assert p.locator(".code-block.numbered.code-block-wrapped").count()
        assert p.locator(".prose").evaluate("n=>getComputedStyle(n).getPropertyValue('--probe').trim()") == "yes"
        print("PASS non-default settings survive restart")
        d = settings()
        d.locator(".css-pick").filter(has_text=str(probe)).wait_for()
        after = reset("restore","lang")
        assert after["lang"]=="system" and after["restore"] is None and not editor.exists()
        assert d.get_attribute("aria-label")=="设置"
        tab("外观")
        after = reset("theme","css")
        assert after["theme"]=="system" and not after["css"]
        assert not p.locator(".prose").evaluate("n=>getComputedStyle(n).getPropertyValue('--probe').trim()")
        tab("阅读")
        after = reset("size","justify","lines","wrap")
        assert after["size"]==16 and not after["justify"] and after["lines"]==after["wrap"]=="0"
        assert not p.locator(".code-block.numbered,.code-block-wrapped").count()
        tab("批注")
        after = reset("color","tools","name")
        assert after["color"]=="yellow" and after["tools"] and not after["name"]
        assert side.read_bytes()==saved and doc.read_text("utf8")==text
        print("PASS four independent resets, saved review and recent history unchanged")
        dismiss()
        close(p,children[-1])
        p=start(doc)
        seen(p,"航行")
        assert values()==after
        assert side.read_bytes()==saved
        p.keyboard.press("Control+t")
        p.locator(".home").wait_for()
        d=settings()
        p.evaluate("""path=>{let k="foliette.recent";localStorage.setItem(k,JSON.stringify([
          ...JSON.parse(localStorage.getItem(k)),{path,folder:true},{path:path+'/missing.md',folder:false}]));
          window.dispatchEvent(new StorageEvent("storage",{key:k}))}""",str(work))
        d.locator("summary").click()
        d.screenshot(path=exe.parent/"settings-recent.png",scale="css")
        d.locator(".recent").first.get_by_title("固定",exact=True).click()
        d.locator(".recent").last.get_by_title("从最近访问移除").click()
        assert p.locator(".home .recent").count()==2
        d.get_by_text("清空未固定").click()
        assert p.locator(".home .recent").count()==1
        assert json.loads(values()["recent"])[0]["pinned"]
        assert side.read_bytes()==saved and doc.read_text("utf8")==text
        dismiss()
        close(p,children[-1])
        print("PASS reset persistence and shared recent management")
        if os.environ.get("FOLIETTE_TEST_DESKTOP") == "1":
            from desktop_windows import exercise
            editor.write_text(str(probe), encoding="utf8")
            exercise(work, start, close, seen, children, probe)
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=6)
        editor.unlink(missing_ok=True)
        config.rmdir()

