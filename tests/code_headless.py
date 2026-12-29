"""Headless code regressions. Set FOLIETTE_DIST and FOLIETTE_CHROME to use an isolated build and executable."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
import os
q=Path(__file__).resolve().parents[1]
dist=Path(os.environ.get("FOLIETTE_DIST", q/"dist"))
text=(q/'tests/fixtures/夜航数据手册.md').read_text('utf8')
origin='https://qa.test/'
def load(b,dist,w,h,theme,size,source=text):
    assets={f.relative_to(q/dist).as_posix():f for f in (q/dist).rglob('*') if f.is_file()}
    p=b.new_page(viewport=dict(width=w,height=h),color_scheme=theme,locale='zh-CN',reduced_motion='reduce',service_workers='block')
    p.set_default_timeout(6000)
    def serve(r):
        url=r.request.url
        f=assets.get(url[len(origin):] or 'index.html')
        if not url.startswith(origin) or not f:return r.abort()
        r.fulfill(body=f.read_bytes(),content_type={'.js':'text/javascript','.css':'text/css','.html':'text/html'}.get(f.suffix,'application/octet-stream'))
    p.route('**/*',serve)
    p.add_init_script("const [text,size]="+json.dumps([source,size])+r""";
    const path="D:\\QA\\夜航数据手册.md",other="D:\\QA\\航次.md";
    localStorage.setItem('foliette.preferences',JSON.stringify({size}));
    localStorage.setItem("foliette.last",JSON.stringify({tabs:[{path},{path:other}],current:path,clean:true,outline:false,files:false}));
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.fakeCopy=s}}});
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
    let current=text;window.isTauri=true;
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},transformCallback:f=>f,
      invoke:async(cmd,args)=>{
        if(cmd==='window_id')return ['isolated',false,'',''];
        if(cmd==='refresh_doc')return current; if(cmd==='open_doc'){current=args.link===other?'# 航次':text;return [args.link,current]}
        if(cmd==='reviews'){
          if(args.next===null)return localStorage.getItem('sidecar');
          if(localStorage.getItem('sidecar')!==args.expected)throw 'changed';
          localStorage.setItem('sidecar',args.next);return null;
        }
        return 1;
    }};
    """)
    p.goto(origin)
    p.locator('.code-block pre.shiki').nth(6).wait_for()
    p.evaluate('document.fonts.ready')
    p.wait_for_timeout(250)
    return p
def launch(pw):
    path = os.environ.get("FOLIETTE_CHROME")
    return pw.chromium.launch(
        **({"executable_path": path} if path else {"channel": "chrome"}),
        headless=True,
        args=["--headless=new", "--disable-background-networking", "--disable-extensions",
              "--no-first-run", "--disable-sync", "--mute-audio", "--disable-component-update",
              "--host-resolver-rules=MAP * ~NOTFOUND"],
    )
sizes=[(1280,740),(960,740),(760,480),(540,420)]

def check_reading_point(p):
    anchor=p.locator("article h2").nth(2)
    def align():
        anchor.evaluate("e=>e.scrollIntoView({behavior:'instant'})")
        p.wait_for_timeout(300)
    align()
    y=anchor.bounding_box()["y"]
    for key in ("ArrowRight", "ArrowLeft"):
        p.keyboard.press("Control+,")
        p.locator(".pref-nav button").nth(2).click()
        slider=p.locator('input[type=range][max="30"]')
        for _ in range(12):slider.press(key)
        assert slider.input_value()==("28" if key=="ArrowRight" else "16")
        p.locator(".pref-title button").click()
        p.wait_for_timeout(350)
        now=anchor.bounding_box()["y"]
        print("heading", p.viewport_size["width"], key, round(now - y, 2), flush=True)
        assert abs(now-y)<4
        align()


def check_gutter(p):
    """A number must never consume a row or allow a continuation into its gutter."""
    blocks = p.locator(".code-block")
    json_block = blocks.nth(2)
    json_block.locator(".line-toggle").click()
    json_block.locator(".code-block-wrap").click()
    assert json_block.locator("pre").evaluate("e=>e.scrollWidth<=e.clientWidth")
    geometry = blocks.evaluate_all("""blocks => blocks.map(block =>
      [...block.querySelectorAll('pre.shiki code > .line')].filter(l=>l.offsetHeight).map(l=>{
        const b=l.getBoundingClientRect(), style=getComputedStyle(l);
        const gutter=parseFloat(style.paddingLeft), h=parseFloat(style.lineHeight);
        const number=getComputedStyle(l,'::before');
        const range=new Range(); range.selectNodeContents(l);
        const rects=[...range.getClientRects()].filter(r=>r.width>0);
        const starts=new Map();
        for(const r of rects) {
          const row=Math.floor((r.top+r.height/2-b.top)/h);
          starts.set(row,Math.min(starts.get(row)??Infinity,r.left-b.left));
        }
        return {gutter, number:number.position==='absolute' && number.top==='0px' &&
                  parseFloat(number.width)<gutter && number.lineHeight===style.lineHeight,
                rows:Math.round(b.height/h), text:l.textContent, starts:[...starts]};
      }))""")
    for block in geometry:
        for line in block:
            assert line["number"] and line["gutter"] > 0, line
            if line["text"] == "\n":
                assert line["rows"] == 1
                continue
            assert line["starts"][0][0] == 0, line
            assert all(x >= line["gutter"] - 0.5 for _, x in line["starts"]), line
    assert geometry[2][0]["rows"] > 1
    assert geometry[0][1]["text"] == "\n"
    stress = geometry[-1]
    assert len(stress) == 4 and stress[1]["text"] == "\n"
    assert stress[0]["rows"] > 1 and stress[2]["rows"] > 1
    for line in (stress[0], stress[2], geometry[2][0]):
        assert len(line["starts"]) == line["rows"]
        assert all(abs(x-line["gutter"]) < 1 for _, x in line["starts"]), line
    json_block.locator(".code-block-copy").click()
    assert p.evaluate("window.fakeCopy") == text.split("```json\n")[1].split("```")[0]
    p.keyboard.press("Control+f")
    p.locator(".finder input").first.fill("PORT_END")
    p.wait_for_function("CSS.highlights.get('match-current')?.size===1")
    p.keyboard.press("Escape")
    p.wait_for_timeout(350)
    # Use the actual rendered text range, not the gutter, for selection.
    rect = p.evaluate("""() => {
      const pre=document.querySelectorAll('.code-block pre')[2];
      const w=document.createTreeWalker(pre,NodeFilter.SHOW_TEXT);
      while(w.nextNode()) {
        const n=w.currentNode,i=n.data.indexOf('PORT_END');
        if(i<0)continue;
        const r=new Range();r.setStart(n,i);r.setEnd(n,i+8);
        const boxes=[...r.getClientRects()];
        const a=boxes[0],b=boxes.at(-1);
        return [a.left+1,a.top+a.height/2,b.right-1,b.top+b.height/2];
      }
    }""")
    p.mouse.move(*rect[:2])
    p.mouse.down()
    p.mouse.move(*rect[2:], steps=10)
    p.mouse.up()
    assert p.evaluate("getSelection().toString()") == "PORT_END"
    p.get_by_title("批注",exact=True).click()
    p.locator("textarea").fill("换行后的尾字段")
    p.keyboard.press("Control+Enter")
    card=p.locator(".comment-body").first
    card.wait_for()
    p.wait_for_timeout(500)
    card.click()
    p.wait_for_timeout(350)
    assert p.evaluate("""() => [...CSS.highlights.values()].some(layer =>
      [...layer].some(r=>r.toString()==='PORT_END' && r.startContainer.parentElement.closest('.numbered.code-block-wrapped')))""")
    p.reload()
    p.wait_for_function("""() => [...CSS.highlights.values()].some(layer =>
      [...layer].some(r=>r.toString()==='PORT_END' && r.startContainer.parentElement.closest('.numbered.code-block-wrapped')))""")
    more = blocks.nth(5).locator(".expand-code")
    assert more.get_attribute("aria-expanded") == "false"
    more.click()
    assert blocks.nth(5).locator("code > .line:visible").count() == 36
    more.click()
    assert blocks.nth(5).locator("code > .line:visible").count() == 15



def check_blank_selection(p):
    """Drag across two blank rows and to the start of the last real blank."""
    code = p.locator("pre.shiki code").last
    code.evaluate("el=>el.scrollIntoView({block:'center', behavior:'instant'})")
    expected = "FIRST\n\n\nLAST_ROW\n\n\n"
    assert code.text_content() == expected
    points = code.evaluate("""el => {
        const rows = el.querySelectorAll('.line');
        function point(i) {
            const b = rows[i].getBoundingClientRect();
            return [b.left + 2, b.top + b.height / 2];
        }
        return [point(0), point(3), point(5)];
    }""")
    for point, target in zip(points[1:], ["FIRST\n\n\n", expected[:-1]]):
        p.mouse.move(*points[0])
        p.mouse.down()
        p.mouse.move(*point, steps=12)
        p.mouse.up()
        values = p.evaluate("""() => {
            const s = getSelection();
            return [s.toString(), s.getRangeAt(0).toString()];
        }""")
        assert values == [target, target], values
        p.mouse.click(*points[0])
        p.wait_for_timeout(550)

def check(p):
    blocks = p.locator(".code-block")
    assert blocks.count() == 7
    assert p.locator("article").evaluate("e=>e.scrollWidth<=e.clientWidth")
    assert not p.get_by_text("正文暂时无法读取",exact=False).count()
    assert blocks.nth(4).locator(".code-block-lang").text_content() == ""
    blocks.first.locator(".code-block-copy").click()
    assert p.evaluate("window.fakeCopy") == text.split("```python\n")[1].split("```")[0]
    pre = blocks.nth(2).locator("pre")
    def left():
        return pre.evaluate("e=>e.scrollLeft")
    def end():
        return pre.evaluate("e=>Math.abs(e.scrollWidth-e.clientWidth-e.scrollLeft)<2")
    def turn():
        p.locator(".doc-tab").nth(1).click()
        p.locator("article h1").get_by_text("航次").wait_for()
        p.locator(".doc-tab").first.click()
        pre.wait_for()
        p.wait_for_timeout(350)
    toggle=blocks.nth(2).locator(".line-toggle")
    toggle.click()
    assert p.locator(".code-block.numbered").count()==7
    wrap=blocks.nth(2).locator(".code-block-wrap")
    wrap.click()
    assert pre.evaluate("e=>e.scrollWidth<=e.clientWidth")
    wrap.click()
    toggle.click()
    blocks.nth(2).locator(".code-block-copy").focus()
    p.keyboard.press("Tab")
    assert pre.evaluate("e=>e===document.activeElement && e.matches(':focus-visible') && getComputedStyle(e).outlineStyle!='none'")
    pre.scroll_into_view_if_needed()
    p.keyboard.press("ArrowRight")
    p.wait_for_timeout(350)
    assert left()>0
    pre.hover()
    p.mouse.wheel(5000,0)
    p.wait_for_timeout(350)
    assert end()
    turn()
    assert end()
    pre.hover()
    p.mouse.wheel(-5000,0)
    p.wait_for_timeout(350)
    turn()
    assert left()==0
    def search(value):
        p.keyboard.press("Control+f")
        p.locator(".finder input").first.fill(value)
        p.wait_for_function("CSS.highlights.get('match-current')?.size===1")
        p.wait_for_timeout(260)
        p.keyboard.press("Escape")
    more=blocks.nth(5).locator(".expand-code")
    assert more.get_attribute("aria-expanded")=="false"
    more.click()
    assert more.get_attribute("aria-expanded")=="true"
    more.click()
    search("SELECT 135")
    assert more.get_attribute("aria-expanded")=="true"
    search("PORT_END")
    assert left()>0
    points="""e=>{
      const walk=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
      for(let t; t=walk.nextNode();){
        const i=t.data.indexOf('PORT_END');if(i<0)continue;
        const r=new Range();r.setStart(t,i);r.setEnd(t,i+8);
        const rect=r.getBoundingClientRect(),box=e.getBoundingClientRect();
        return [rect.left+1,rect.top+rect.height/2,rect.right-1,rect.left>=box.left&&rect.right<=box.right]
      }
    }"""
    x,y,z,visible=pre.evaluate(points)
    assert visible
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(z,y,steps=12)
    p.mouse.up()
    assert p.evaluate("getSelection().toString()")=="PORT_END"
    p.get_by_title("批注",exact=True).click()
    p.locator("textarea").fill("检查末端字段")
    p.keyboard.press("Control+Enter")
    card=p.locator(".comment-body").first
    card.wait_for()
    p.wait_for_timeout(400)
    pre.evaluate("e=>e.scrollLeft=0")
    card.click()
    p.wait_for_timeout(450)
    assert left()>0 and pre.evaluate(points)[3]
    assert len(json.loads(p.evaluate("localStorage.sidecar"))["items"])==1
    p.reload()
    p.wait_for_function("""() => [...CSS.highlights.values()].some(layer =>
      [...layer].some(r => r.toString()==='PORT_END' && r.startContainer.parentElement.closest('pre')))""")
    assert pre.locator("[data-pin]").count()==0


if __name__=="__main__":
    with sync_playwright() as pw:
        browser=launch(pw)
        for w,h in sizes:
            for theme,size in [("light",16),("dark",24)]:
                page=load(browser,dist,w,h,theme,size)
                if size == 16:
                    check_reading_point(page)
                check(page)
                print("PASS",w,theme,size,flush=True)
                page.close()
        stress = text + "\n\n```text\n" + "x"*225 + "\n\n" + "y"*208 + "\nLAST_ROW\n```\n"
        for w,h in [sizes[0], sizes[-1]]:
            for theme in ["dark","light"]:
                for size in (16,24):
                    page = load(browser,dist,w,h,theme,size,stress)
                    check_gutter(page)
                    print("PASS gutter",w,theme,size,flush=True)
                    page.close()
        blank = text + "\n\n~~~text\nFIRST\n\n\nLAST_ROW\n\n\n~~~\n"
        for w,h in [sizes[0], sizes[-1]]:
            page = load(browser,dist,w,h,"dark",16,blank)
            check_blank_selection(page)
            page.close()
        browser.close()
