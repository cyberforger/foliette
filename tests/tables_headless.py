"""Run against a Vite build. The browser, storage and input are isolated."""
import os
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = Path(os.environ.get("FOLIETTE_DIST", root / "dist"))
fixture = root / "tests/fixtures/表格校样.md"
assets = {f.relative_to(dist).as_posix(): f for f in dist.rglob("*") if f.is_file()}
origin = "https://qa.test/"


def serve(route):
    url = route.request.url
    f = assets.get(url[len(origin):] or "index.html")
    if not url.startswith(origin) or not f:
        return route.abort()
    types = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
    route.fulfill(body=f.read_bytes(), content_type=types.get(f.suffix, "application/octet-stream"))


def continuity(browser):
    page = browser.new_page(viewport=dict(width=1280, height=740), locale="zh-CN",
                            service_workers="block", reduced_motion="reduce")
    page.route("**/*", serve)
    text = fixture.read_text("utf8")
    page.add_init_script("const text=" + json.dumps(text + "\n\n" + text) + r""";
      const path="D:\\QA\\A.md", other="D:\\QA\\B.md";
      localStorage.setItem("foliette.last",JSON.stringify({tabs:[{path},{path:other}],current:path,clean:true,outline:false}));
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
      window.isTauri=true;
      window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:"main"}},transformCallback:f=>f,
        invoke:async(cmd,args)=>{
          if(cmd==="window_id") return ["isolated",false,"",""];
          if(cmd==="open_doc") return [args.link, text];
          if(cmd==="reviews") return null;
          return 1;
        }};
    """)
    page.set_default_timeout(5000)
    page.goto(origin)
    tables = page.locator(".table-scroll")
    first, second = tables.nth(1), tables.nth(5)
    def move(box, dx):
        box.hover()
        page.mouse.wheel(dx, 0)
        page.wait_for_timeout(320)
    def switch(index):
        page.locator(".doc-tab").nth(index).click()
        second.wait_for()
        page.wait_for_timeout(400)
    def offsets():
        return [box.evaluate("e=>e.scrollLeft") for box in (first, second)]
    move(first, 3500)
    move(second, 43)
    saved = offsets()
    assert saved[0] > saved[1] > 0
    top = page.locator("article").evaluate("e=>e.scrollTop")
    switch(1)
    assert offsets() == [0, 0]
    move(first, 30)
    switch(0)
    assert offsets() == saved
    assert abs(page.locator("article").evaluate("e=>e.scrollTop") - top) < 2
    move(first, -3500)
    switch(1)
    assert offsets() == [30, 0]
    switch(0)
    assert offsets() == [0, saved[1]]
    page.keyboard.press("Control+f")
    page.locator(".finder input").first.fill("R-103")
    page.wait_for_function("CSS.highlights.get('match-current')?.size===1")
    page.keyboard.press("Escape")
    page.wait_for_timeout(350)
    assert offsets()[0] > 0 and offsets()[1] == saved[1]
    heading = page.locator("article h2").nth(3)
    def align():
        heading.evaluate("e=>e.scrollIntoView({behavior:'instant'})")
        page.wait_for_timeout(300)
    align()
    y = heading.bounding_box()["y"]
    for key in ("ArrowRight", "ArrowLeft"):
        page.keyboard.press("Control+,")
        page.locator(".pref-nav button").nth(2).click()
        slider = page.locator('input[type=range][max="30"]')
        for _ in range(12):
            slider.press(key)
        assert slider.input_value() == ("28" if key == "ArrowRight" else "16")
        page.locator(".pref-title button").click()
        page.wait_for_timeout(350)
        assert abs(heading.bounding_box()["y"] - y) < 4
        align()
    page.close()
    print("PASS independent table/tab positions and 16-28-16 reflow", flush=True)


def test(browser, width, height, theme, size, scale):
    page = browser.new_page(viewport=dict(width=width, height=height), locale="zh-CN",
                            device_scale_factor=scale, service_workers="block",
                            color_scheme=theme, reduced_motion="reduce")
    page.set_default_timeout(4000)
    page.route("**/*", serve)
    page.add_init_script("const [text,size]="+json.dumps([fixture.read_text("utf8"), size])+r""";
      const path="D:\\QA\\表格校样.md";
      localStorage.setItem("foliette.preferences",JSON.stringify({size}));
      localStorage.setItem("foliette.last",JSON.stringify({tabs:[{path}],current:path,clean:true,outline:false}));
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.fakeCopy=s}}});
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
      window.isTauri=true;
      window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:"main"}},transformCallback:f=>f,
        invoke:async(cmd,args)=>{
          if(cmd==="window_id") return ["isolated",false,"",""];
          if(cmd==="open_doc") return [path,text];
          if(cmd==="refresh_doc")return text;
          if(cmd==="reviews"){
            if(args.next===null)return localStorage.getItem("sidecar");
            if(localStorage.getItem("sidecar")!==args.expected)throw "changed";
            localStorage.setItem("sidecar",args.next);return null;
          }
          return 1;
        }};
    """)
    page.goto(origin)
    tables = page.locator(".table-scroll")
    wide = tables.nth(1)
    wide.wait_for()
    page.wait_for_function("document.querySelectorAll('.table-scroll')[1].tabIndex===0")
    area = page.locator("article")
    assert area.evaluate("e=>e.scrollWidth<=e.clientWidth")
    assert tables.count()==4
    for box in tables.all():
        assert box.evaluate("""e=>(e.scrollWidth>e.clientWidth)===(e.tabIndex===0)
          && [...e.querySelectorAll('td,th')].every(t=>t.scrollHeight<=t.clientHeight+1
          &&t.scrollWidth<=t.clientWidth+1)""")
    for selector in ("thead tr", "tbody tr:first-child"):
        assert tables.first.locator(selector).evaluate(
            "r=>[...r.cells].map(e=>getComputedStyle(e).textAlign)"
        )==["left","center","right","right","left"]
    assert tables.last.locator("[colspan]").count()==2
    assert tables.last.locator("[rowspan]").count()==3
    assert tables.last.locator("td").first.evaluate("e=>getComputedStyle(e).textAlign").endswith("right")
    assert tables.first.locator("tbody tr:nth-child(3) td:nth-child(4)").text_content()==""
    assert "EndOfRecord" in tables.nth(2).inner_text()
    assert tables.nth(2).locator("code").inner_text().endswith("00047")

    # Enter the scrollport by tabbing from the preceding real link.
    page.locator('article p a').first.focus()
    for _ in range(3):
        page.keyboard.press("Tab")
        if wide.evaluate("e=>e===document.activeElement"):
            break
    assert wide.evaluate("e=>e.matches(':focus-visible') && getComputedStyle(e).outlineStyle!='none'")
    assert wide.evaluate("e=>parseFloat(getComputedStyle(e).outlineOffset)<0")
    top = area.evaluate("e=>e.scrollTop")
    page.keyboard.press("ArrowRight")
    page.wait_for_function("document.querySelectorAll('.table-scroll')[1].scrollLeft>0")
    page.wait_for_timeout(250)
    assert area.evaluate("e=>e.scrollTop")==top
    wide.hover()
    page.mouse.wheel(3500,0)
    page.wait_for_timeout(350)
    assert wide.evaluate("e=>Math.abs(e.scrollWidth-e.scrollLeft-e.clientWidth)<2")
    page.mouse.wheel(-3500,0)
    page.wait_for_timeout(350)
    assert wide.evaluate("e=>e.scrollLeft===0")
    page.keyboard.press("Control+f")
    page.locator(".finder input").first.fill("R-103")
    page.wait_for_function("CSS.highlights.get('match-current')?.size===1")
    cell = wide.get_by_text("R-103",exact=True)
    inside = """e=>{const b=e.closest('.table-scroll').getBoundingClientRect();
      const r=document.createRange();r.selectNodeContents(e);
      const t=r.getBoundingClientRect();return t.left>=b.left-1 && t.right<=b.right+1}"""
    assert cell.evaluate(inside), "match outside horizontal scrollport"
    page.keyboard.press("Escape")
    x, y, end = cell.evaluate("""e=>{
        const r=document.createRange();r.selectNodeContents(e);
        const b=r.getBoundingClientRect();return [b.left+1,b.top+b.height/2,b.right-1]
    }""")
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(end,y,steps=12)
    page.mouse.up()
    selected=page.evaluate("getSelection().toString()")
    assert selected=="R-103", selected
    assert page.evaluate("""async () => {
        await navigator.clipboard.writeText(getSelection().toString());
        return window.fakeCopy;
    }""") == selected
    page.get_by_title("批注",exact=True).click()
    page.locator("textarea").fill("核对记录")
    page.keyboard.press("Control+Enter")
    card = page.locator(".comment-body").first
    page.wait_for_timeout(550)
    card.wait_for()
    assert len(json.loads(page.evaluate("localStorage.sidecar"))["items"])==1
    wide.evaluate("e=>e.scrollLeft=0")
    card.click()
    page.wait_for_timeout(420)
    assert cell.evaluate(inside), "annotation and pin outside horizontal scrollport"
    page.reload()
    page.wait_for_selector(".anchor-pins [data-pin]")
    assert wide.locator("[data-pin]").count()==1
    print("PASS",width,theme,size,scale,flush=True)
    page.close()


if __name__=="__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",headless=True,
            args=["--headless=new","--disable-background-networking","--disable-extensions","--no-first-run","--disable-sync"])
        continuity(browser)
        for w,h in [(540,420),(1280,740),(760,480),(960,740)]:
            for theme,size,scale in [("light",16,1),("dark",22,1.5)]:
                test(browser,w,h,theme,size,scale)
        browser.close()
