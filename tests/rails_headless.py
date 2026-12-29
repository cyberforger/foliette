"""Headless-only regression. Run after npm run build, with Playwright and Chrome.
All input goes to a disposable page. Only bundled assets and synthetic data are served.
"""
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
fixture = root / "tests/fixtures/雾港夜航 · 页边联动.md"
out = Path(os.environ.get("FOLIETTE_SHOTS", root / "src-tauri/target/rails"))
out.mkdir(parents=True, exist_ok=True)
dist = Path(os.environ.get("FOLIETTE_DIST", root / "dist"))
assets = {f.relative_to(dist).as_posix(): f for f in dist.rglob("*") if f.is_file()}
origin = "http://qa.test/"
deep = "低照度下的亮度补偿与复杂气象条件下的航标辨识实验"
article = fixture.read_text("utf8") + f"""

## 校准手记

### 光学系统

#### 引航灯组

##### 透镜与焦距

###### {deep}

测量时先拆下遮光罩，再记录边缘光晕。

###### 换行复核 · {deep}，{deep}，{deep}

标题后的段落。

""" + "".join(f"### 复核 {i:02d} · 夜间值班记录\n\n沿岸监测记录。\n\n值班员记下读数。\n\n" for i in range(1, 29))
side = fixture.with_suffix(".sample.json").read_text("utf8")


def serve(route):
    url = route.request.url
    asset = assets.get(url[len(origin):] or "index.html")
    if not url.startswith(origin) or not asset:
        return route.abort()
    mime = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
    route.fulfill(body=asset.read_bytes(), content_type=mime.get(asset.suffix, "application/octet-stream"))


def test(browser, width, height, lang):
    page = browser.new_page(viewport=dict(width=width, height=height), locale=lang,
                            service_workers="block", color_scheme="dark" if lang=="en" else "light")
    page.set_default_timeout(3000)
    page.route("**/*", serve)
    page.add_init_script("const [text, side] = " + json.dumps([article, side]) + r""";
        const folder="D:\\QA", file="QA34·雾港夜航.md", path=folder+"\\"+file;
        localStorage.setItem("foliette.last", JSON.stringify({tabs:[{path}],current:path,
          clean:true,folder,width:230,files:true,outline:true}));
        window.isTauri=true;
        window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
        window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:"main"}},transformCallback:f=>f,
          invoke:async (cmd,args)=>{
            if(cmd==="window_id") return ["isolated",false,"",""];
            if(cmd==="resume_folder") return folder;
            if(cmd==="list_folder") return [[file,false]];
            if(cmd==="open_doc") return [path,text];
            if(cmd==="reviews") return side;
            if(cmd==="refresh_doc") return text;
            return 1;
          }};
    """)
    page.goto(origin)
    page.wait_for_selector('[data-note-count^="5"]')
    wait = page.wait_for_timeout
    wait(300)

    def snap(name):
        page.screenshot(path=out / f"{width}-{lang}-{name}.png", scale="css")

    def hit(target):
        el = page.locator(target).first if isinstance(target, str) else target
        box = el.bounding_box()
        assert box, target
        x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
        page.mouse.move(x, y)
        wait(70)
        assert el.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))", [x,y]), (target,x,y)
        page.mouse.click(x, y)
        wait(220)

    def jump(title):
        if not page.locator("aside").is_visible():
            hit(".toggle-outline")
        row = page.locator(".outline-row").filter(has_text=title).first.locator("button").last
        bar = page.locator("aside h6").bounding_box()
        pane = page.locator("aside").bounding_box()
        top, bottom = bar["y"]+bar["height"], pane["y"]+pane["height"]
        for _ in range(8):
            box = row.bounding_box()
            y = box["y"]+box["height"]/2
            if top+10 <= y <= bottom-10:
                break
            page.mouse.move(pane["x"]+pane["width"]*.55, (top+bottom)/2)
            page.mouse.wheel(0, round(y-(top+bottom)/2))
            wait(180)
        hit(row)
        # Smooth jumps across the whole document can take over a second.
        page.wait_for_function("""title=>{
          const area=document.querySelector('article');
          const target=[...area.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h=>h.textContent.includes(title));
          const offset=target.getBoundingClientRect().top-area.getBoundingClientRect().top;
          const expected=parseFloat(getComputedStyle(target).scrollMarginTop);
          return Math.abs(offset-expected)<1 ||
                 (offset>expected && area.scrollTop+area.clientHeight>=area.scrollHeight-1);
        }""", arg=title, timeout=5000)
        wait(130)

    jump(deep)
    snap("h6")
    top = page.locator("article").bounding_box()["y"]
    def gap():
        return page.locator("article h5").first.evaluate("e=>e.getBoundingClientRect().bottom")-top
    fragment = gap()
    print(width, lang, "previous bottom relative to viewport", round(fragment,2), flush=True)
    for title, level in [("雾港夜航",1), ("校准手记",2), ("光学系统",3),
                         ("引航灯组",4), ("透镜与焦距",5), ("换行复核",6)]:
        jump(title)
        el = page.locator(f"article h{level}").filter(has_text=title).first
        inset, previous, lines = el.evaluate("""e=>{
            const r=e.getBoundingClientRect(), top=e.closest('article').getBoundingClientRect().top;
            return [r.top-top, (e.previousElementSibling?.getBoundingClientRect().bottom ?? top)-top,
                    r.height/parseFloat(getComputedStyle(e).lineHeight)]
        }""")
        assert 0 <= inset <= 30 and previous <= 0.5, (title,inset,previous)
        active = page.locator(".outline-row.active").inner_text()
        assert title in active, (title, active, inset, previous)
        if level==6:
            assert lines > 1
            snap("wrap")
    jump("复核 28")
    last = page.locator("article h3").last.bounding_box()
    assert top <= last["y"] and last["y"]+last["height"] < height
    print(width, "H1-H6, wrapping, document end OK", flush=True)
    jump("22:45")
    hit('[data-note-count^="5"]')
    snap("ten")
    cards = page.locator(".review-list [data-card]")
    print(width, "main width", page.locator("main").bounding_box()["width"],
          "cards", cards.count(), "rendered", page.locator(".review-list [data-card]:visible").count(),
          "11", cards.nth(10).evaluate("e=>getComputedStyle(e).display"), flush=True)
    assert fragment <= 0
    assert cards.count()==26 and cards.nth(10).is_visible()
    for number in [11, 10]:
        body = cards.nth(number-1).locator(".comment-body")
        if number == 10:
            panel = page.locator(".review-list").bounding_box()
            page.mouse.move(panel["x"]+50, panel["y"]+25)
            page.mouse.wheel(0, round(body.bounding_box()["y"]-panel["y"]-36))
            wait(320)
        hit(body)
        assert page.locator(".selected .review-number").inner_text()==str(number)
        assert page.locator(".anchor-pins [aria-pressed=true]").get_attribute("data-pin")==str(number)
        snap("card"+str(number))
    area = page.locator("article")
    before = area.evaluate("e=>e.scrollTop")
    hit(".review-modes button:last-child")
    hit(".review-modes button:first-child")
    assert page.locator(".selected .review-number").inner_text()=="10"
    assert abs(area.evaluate("e=>e.scrollTop")-before)<1
    viewport = page.locator(".review-list").bounding_box()
    page.mouse.move(viewport["x"]+60, viewport["y"]+25)
    page.mouse.wheel(0,5000)
    wait(420)
    assert abs(area.evaluate("e=>e.scrollTop")-before)<1
    hit(cards.last.locator(".comment-body"))
    assert page.locator(".selected .review-number").inner_text()=="26"
    for number, direction in [(25, "first"), (26, "last")]:
        hit(f".comment-nav button:{direction}-child")
        assert page.locator(".selected .review-number").inner_text() == str(number)
        assert page.locator(".anchor-pins [aria-pressed=true]").get_attribute("data-pin") == str(number)
    assert page.locator(".comment-nav button:last-child").get_attribute("aria-disabled") == "true"
    snap("end")
    if width==540:
        hit(".toggle-outline")
        page.keyboard.press("Escape")
        wait(320)
        assert page.locator(".selected .review-number").inner_text()=="26"
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.matches(':focus-visible')")
    page.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True,
        args=["--headless=new","--disable-background-networking","--disable-extensions","--no-first-run","--disable-sync"])
    try:
        for case in [(1280,740,"zh-CN"),(540,420,"zh-CN"),(960,740,"en"),(1150,740,"en"),(760,480,"en")]:
            if os.environ.get("QA_WIDTH",str(case[0])) != str(case[0]): continue
            test(browser, *case)
    finally:
        browser.close()
