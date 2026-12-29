"""Run after the isolated preferences checks with FOLIETTE_TEST_DESKTOP=1.
Never call Windows shell registration, the default Open With dialog or a real editor.
"""
import time


def exercise(work, start, close, seen, children, probe):
    doc = work / "第二包 定位.markdown"
    lines = ["---", "title: test", "---", "", "# 定位", ""]
    lines.extend(f"- 项目{i}" for i in range(40))
    lines.extend(["", "> 第一段", ">", "> 第二段", "", "~~~js"])
    lines.extend(f"const item{i} = 1;" for i in range(22))
    lines.extend(["~~~", ""])
    for i in range(100):
        lines.extend([f"第{i}段 " + "长文测试内容" * 24, ""])
    source = "\n".join(lines)
    doc.write_text(source, encoding="utf8")
    time.sleep(1)
    p = start(doc)
    seen(p, "定位")
    reply = probe.with_suffix(".args")

    def edit(node, expected):
        node.evaluate("n=>n.scrollIntoView({block:'start'})")
        p.wait_for_timeout(200)
        reply.unlink(missing_ok=True)
        p.get_by_title("窗口菜单", exact=True).click()
        p.get_by_text("用外部编辑器打开", exact=True).click()
        for _ in range(50):
            if reply.exists() and reply.stat().st_size:
                break
            p.wait_for_timeout(100)
        args = reply.read_text("utf8").splitlines()
        assert args == ["--goto", f"{doc}:{expected}:1"], (args, expected)
        print("editor line", expected, "PASS")

    edit(p.locator(".prose li").nth(24), lines.index("- 项目24")+1)
    edit(p.locator("blockquote p").last, lines.index("> 第二段")+1)
    edit(p.locator("pre.shiki .line").nth(9), lines.index("const item9 = 1;")+1)
    p.keyboard.press("Control+t")
    p.locator(".home .recent").filter(has_text=doc.name).locator("button").first.click()
    seen(p, "定位")
    p.keyboard.press("Control+Shift+b")
    assert not p.locator("aside").is_visible()
    p.keyboard.press("Control+Shift+b")
    p.locator("aside").wait_for()
    if not p.locator(".review-panel").count():
        p.keyboard.press("Control+Shift+m")
    p.locator(".review-panel").wait_for()
    # Use a real 980px client area. Device emulation masks WebView2's multi-step resize.
    import ctypes as ct
    from ctypes import wintypes as wt
    u = ct.WinDLL("user32", use_last_error=True)
    hwnd = wt.HWND(int(p.evaluate("async()=> (await window.__TAURI_INTERNALS__.invoke('window_id'))[0]")))
    owner = wt.DWORD()
    u.GetWindowThreadProcessId(hwnd,ct.byref(owner))
    assert owner.value == children[-1].pid
    u.SetThreadDpiAwarenessContext.restype = ct.c_void_p
    previous = u.SetThreadDpiAwarenessContext(ct.c_void_p(-4))
    try:
        ratio = p.evaluate("devicePixelRatio")
        outer, inner = wt.RECT(), wt.RECT()
        assert u.GetWindowRect(hwnd,ct.byref(outer)) and u.GetClientRect(hwnd,ct.byref(inner))
        width = round(980*ratio) + outer.right - outer.left - inner.right
        height = round(800*ratio) + outer.bottom - outer.top - inner.bottom
        assert u.SetWindowPos(hwnd,None,0,0,width,height,0x16)
    finally:
        if previous:
            u.SetThreadDpiAwarenessContext(ct.c_void_p(previous))
    p.wait_for_timeout(500)
    assert abs(p.evaluate("innerWidth")-980)<12
    para = p.locator(".prose > p").nth(65)

    def anchor():
        return para.evaluate("n=>n.getBoundingClientRect().top-n.closest('article').getBoundingClientRect().top")

    def step(key):
        p.keyboard.press(key)
        p.wait_for_timeout(520)
        print(key, "offset", anchor())
        assert abs(anchor()) < 3
    para.evaluate("n=>n.scrollIntoView()")
    p.wait_for_timeout(200)
    step("F8")
    assert not p.locator("aside").is_visible()
    p.mouse.move(400, 3)
    p.locator("header").wait_for()
    p.mouse.move(400, 260)
    assert not p.locator("header").is_visible()
    step("Escape")
    assert p.locator(".review-panel").is_visible()
    assert p.locator("aside").is_visible()
    p.wait_for_timeout(500)
    para.evaluate("n=>n.scrollIntoView()")
    p.wait_for_timeout(200)
    step("F11")
    step("F11")
    step("F11")
    step("F8")
    step("Escape")
    step("Escape")
    assert not p.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:window|is_fullscreen',{label:'main'})")
    assert doc.read_text("utf8")==source
    assert not doc.with_name(doc.name+".review.json").exists()
    close(p,children[-1])
    print("PASS recent open, F8/F11, overlay, panels, scroll and source integrity")
