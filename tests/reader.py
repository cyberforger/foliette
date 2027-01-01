"""Run after npm run build. Chrome + Python Playwright, only the OS bridge is stubbed."""
import hashlib
import json
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
fixtures = root / "tests/fixtures"
(root/"src-tauri/target").mkdir(exist_ok=True,parents=True)

class Quiet(SimpleHTTPRequestHandler):
    extensions_map = {".js":"text/javascript",".css":"text/css"}
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(root / "dist")))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    def load(text, width=1380, scale=1, locale="zh-CN"):
        page = browser.new_page(locale=locale,viewport={"width":width,"height":840},device_scale_factor=scale)
        page.on("pageerror", lambda e: print("Page error",e))
        page.route("**/*", lambda r:r.continue_() if r.request.url.startswith(url+'/') else r.abort())
        page.add_init_script("""
        window.isTauri=true;window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}}
        window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},transformCallback:fn=>fn,
        invoke:async(cmd,args)=>{if(cmd==="plugin:event|listen" && args.event==="document-change")window.change=args.handler; if(cmd==="refresh_doc")return window.newText??(await window.__TAURI_INTERNALS__.invoke("open_doc"))[1]; if(cmd==="reviews"){const old=localStorage.getItem("sidecar"); if(args.next===null)return old; if(old!==args.expected)throw "changed"; if(JSON.parse(args.next).items.length)localStorage.setItem("sidecar",args.next);else localStorage.removeItem("sidecar");return null} return cmd==="open_doc"?['D:/test/sample.md',""" + json.dumps(text) + """]:1}}
        """)
        page.goto(url)
        page.wait_for_selector('.prose',timeout=5000)
        return page

    sample="\n\n".join(f"段落 {n}" for n in range(100))
    page=load(sample)
    page.wait_for_function("!!window.change")
    block=page.get_by_text("段落 50",exact=True)
    block.evaluate("n=>n.scrollIntoView()")
    y=block.bounding_box()["y"]
    page.evaluate("text=>{window.newText=text; change({payload:true})}", "前插\n\n"*20+sample)
    page.get_by_text("前插",exact=True).first.wait_for(timeout=3000)
    assert abs(block.bounding_box()["y"]-y)<2
    page.close()

    page=load("\n\n".join("## 章节 "+str(i)+"\n\n正文内容" for i in range(65)))
    page.set_default_timeout(3500)
    page.emulate_media(reduced_motion="reduce")
    page.locator("aside").hover()
    page.mouse.wheel(0, 4000)
    page.wait_for_function("document.querySelector('aside').scrollTop > 0")
    before=page.locator("aside").evaluate("a=>a.scrollTop")
    page.locator("article h2").nth(5).evaluate("n=>n.scrollIntoView()")
    page.wait_for_function("document.querySelector('.outline-row.active').innerText.includes('章节 5')")
    assert page.locator("aside").evaluate("a=>a.scrollTop")==before
    assert page.locator("header button[title^=后退]").is_disabled()
    page.mouse.move(900,300)
    page.locator("article h2").nth(6).evaluate("n=>n.scrollIntoView()")
    page.wait_for_function("document.querySelector('aside').scrollTop<"+str(before))
    origin=page.locator("article").evaluate("n=>n.scrollTop")
    page.get_by_role("button",name="章节 15",exact=True).click()
    after=page.locator("article").evaluate("n=>n.scrollTop")
    assert after>origin
    for button,expected in [(3,origin),(4,after)]:
        page.evaluate("button=>window.dispatchEvent(new MouseEvent('mouseup',{button,cancelable:true}))",button)
        assert abs(page.locator("article").evaluate("n=>n.scrollTop")-expected)<2
    page.close()
    print("manual outline browsing, passive scrolling and mouse history PASS")

    # A click inside a selection must never remount the toolbar, even briefly.
    page=load("第一段包含一段可以拖选的文字，用来验证单击选区。")
    page.set_default_timeout(3000)
    page.wait_for_function("CSS.highlights.has('yellow')")
    box=page.locator('.prose p').bounding_box()
    x,y=box['x'],box['y']+12
    page.mouse.move(x+3,y)
    page.mouse.down()
    page.mouse.move(x+172,y,steps=12)
    page.mouse.up()
    page.wait_for_selector('.review-tools')
    page.evaluate('''()=>{
        window.changes=[]
        new MutationObserver(records=>{
          for(const record of records){
            for(const n of record.removedNodes)if(n.matches?.('.review-tools'))changes.push('hide')
            for(const n of record.addedNodes)if(n.matches?.('.review-tools'))changes.push('show')
          }
        }).observe(document.querySelector('main'),{childList:true,subtree:true})
    }''')
    page.mouse.click(x+65,y)
    page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    events=page.evaluate('window.changes')
    assert events==['hide'],events
    assert page.evaluate('getSelection().isCollapsed')
    # A fresh double click and a replacement drag must still show the tools.
    page.mouse.dblclick(x+80,y)
    page.wait_for_selector('.review-tools')
    page.mouse.move(x+215,y)
    page.mouse.down()
    page.mouse.move(x+310,y,steps=8)
    page.mouse.up()
    page.wait_for_selector('.review-tools')
    assert not page.evaluate('getSelection().isCollapsed')
    page.close()

    page=load((fixtures/"布局与回退.md").read_text(encoding="utf8"))
    page.wait_for_function("document.querySelectorAll('.diagram svg').length===3",timeout=15000)
    assert page.locator("pre code.language-mermaid").count()==1
    assert [chart.locator(".pele-edge").count() for chart in page.locator(".mermaid-chart").all()] == [6, 5, 11]
    assert "后续正文正常" in page.locator("article").inner_text()
    assert not page.locator(".diagram script,.diagram foreignObject").count()
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.startsWith('https:'))")
    page.close()
    # Simulate a stalled worker without blocking Chrome or the subsequent chart.
    stalled = "~~~mermaid\nflowchart LR\nA --> B\n~~~"
    page = load(stalled + "\n\n" + stalled.replace("A --> B","C --> D"))
    page.add_init_script("""window.Worker=class extends Worker {
      postMessage(data,...rest){
        if(data?.source?.includes("A --> B")) return;
        super.postMessage(data,...rest)
      }
    }""")
    page.reload()
    page.locator(".mermaid-chart").wait_for(timeout=16000)
    assert "A --> B" in page.locator("pre code.language-mermaid").inner_text()
    assert "C" in page.locator(".mermaid-chart").text_content()
    page.close()

    wrapped = ["flowchart LR", "A[第一班潮位与能见度复核以及非常长的文字] --> B[交接]", "style B fill:#fef3c7,color:#78350f"]
    page = load("\n".join(["~~~mermaid", *wrapped, "~~~"]), 390)
    chart = page.locator(".mermaid-chart")
    chart.wait_for()
    assert chart.locator(".pele-node").first.locator("tspan").count() >= 2
    assert chart.locator(".pele-node").last.locator("rect").evaluate("n=>getComputedStyle(n).fill") == "rgb(254, 243, 199)"
    label = chart.locator(".pele-node text").first
    light = label.evaluate("n=>getComputedStyle(n).fill")
    page.evaluate("document.documentElement.dataset.theme='dark'")
    dark = label.evaluate("n=>getComputedStyle(n).fill")
    assert dark != light
    chart.press("Enter")
    assert page.locator(".chart-stage .pele-node text").first.evaluate("n=>getComputedStyle(n).fill") == dark
    page.keyboard.press("Escape")
    page.close()
    print("offline diagrams, wrap, styles, invalid middle block and recovery PASS")
    for name,count,width,scale in [('雾港夜航',3,1380,1),('雾港夜航 修正',4,720,1.5)]:
        file=fixtures/(name+'.md')
        before=hashlib.sha256(file.read_bytes()).digest()
        page=load(file.read_text(encoding='utf8'),width,scale)
        page.wait_for_selector('.shiki',state='attached',timeout=10000)
        page.wait_for_load_state("networkidle")
        # Diagram workers can finish after the last network response.
        page.locator('.diagram svg').nth(count-1).wait_for(state='attached', timeout=15000)
        metrics=[page.locator(q).count() for q in ['.diagram svg','.katex','table','pre.shiki']]
        if width==1380 and (root/'src-tauri/target').exists(): page.screenshot(path='src-tauri/target/reading.png')
        assert page.locator('.quantity').filter(has_text='8.4 °C').count()>=1
        assert page.locator('.diagram[data-source-line]').count()==count
        print(name,metrics)
        # Unknown Arduino fences now receive the same code controls, with plain text.
        assert metrics==[count,4,4,5 if name=="雾港夜航" else 4]
        assert page.locator("details").count() and page.locator("td[colspan]").count()
        assert page.locator("article").evaluate("n=>n.scrollWidth<=n.clientWidth")
        assert page.locator("pre.shiki span[style]").first.evaluate("n=>getComputedStyle(n).color!==getComputedStyle(n.closest('pre')).color")
        if count == 4:
            flow = page.locator('.diagram svg').first
            for viewport in (720, 1380, 1800):
                page.set_viewport_size({"width":viewport,"height":840})
                # A temporary narrow viewport must restore the previous outline layout.
                flow.evaluate("svg=>svg.scrollIntoView({block:'center'})")
                result = flow.evaluate("""svg=>{
                    const article=svg.closest('article')
                    const css=getComputedStyle(article)
                    const available=article.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)
                    const rect=svg.parentElement.getBoundingClientRect()
                    const visible=[rect.left+4, rect.right-4].every(x=>
                      document.elementFromPoint(x,rect.top+rect.height/2)?.closest('figure')===svg.parentElement)
                    return [svg.getBoundingClientRect().width, Math.max(.875*svg.viewBox.baseVal.width, Math.min(available,svg.viewBox.baseVal.width)),
                      svg.querySelector('text').getBoundingClientRect().height,visible,
                      article.scrollWidth<=article.clientWidth,svg.closest('.prose').querySelector('h1').clientWidth]
                }""")

                print(viewport, result)
                actual, expected, label, visible, fits, measure = result
                assert abs(actual-expected)<1 and visible and fits
                assert measure<=42*16+1
                assert label>=14
                if viewport>=1380: assert label>=15
                small = page.locator('.diagram svg.pele-state')
                assert small.evaluate("n=>n.getBoundingClientRect().width<=n.viewBox.baseVal.width")
            page.set_viewport_size({"width":960,"height":840})
            page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
            if not page.locator("aside").is_visible():
                page.locator("header .toggle-outline").click()
                page.locator("aside").wait_for()
            page.get_by_role("button", name="Mermaid 流程图",exact=True).click()
            article=page.locator("article")
            page.wait_for_function("""()=>{
              const a=document.querySelector('article');
              const h=[...a.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(n=>n.innerText.trim()==='Mermaid 流程图');
              return h && Math.abs(h.getBoundingClientRect().top-a.getBoundingClientRect().top)<55
            }""",timeout=4000)
            article.evaluate("n=>new Promise(r=>{let timer;const settle=()=>{clearTimeout(timer);timer=setTimeout(()=>{n.removeEventListener('scroll',settle);r()},100)};n.addEventListener('scroll',settle);settle()})")
            scroll=article.evaluate("n=>n.scrollTop")
            flow.click()
            stage=page.locator(".chart-stage")
            detail=stage.locator("svg")
            assert detail.evaluate("n=>Math.abs(n.getBoundingClientRect().width-n.viewBox.baseVal.width)<1")
            assert detail.locator("text").first.bounding_box()['height']>=16
            page.mouse.move(480,380)
            page.mouse.down()
            page.mouse.move(555,380,steps=4)
            page.mouse.up()
            assert detail.bounding_box()['x']> -70
            after_drag = detail.bounding_box()['x']
            page.keyboard.press("ArrowRight")
            assert detail.bounding_box()['x'] < after_drag
            page.keyboard.press("ArrowLeft")
            page.mouse.wheel(0,-160)
            page.wait_for_function("document.querySelector('.chart-stage svg').getBoundingClientRect().width>1200")
            stage.dblclick()
            assert detail.bounding_box()['width']<960
            page.keyboard.press("Escape")
            page.locator("dialog").wait_for(state="detached")
            assert article.evaluate("n=>n.scrollTop")==scroll
            page.set_viewport_size({"width":width,"height":840})
            page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        if not page.locator("aside").is_visible():
            page.locator("header .toggle-outline").click()
            page.locator("aside").wait_for()
        page.get_by_role("button",name="观测数据",exact=True).click()
        page.wait_for_function("document.querySelector('article').scrollTop>0")
        page.close()
        assert hashlib.sha256(file.read_bytes()).digest()==before

    page=load('---\ntitle: Test\n---\n# Safe\n\n<script>window.bad=1</script><img src=x onerror="window.bad=2"><iframe srcdoc="bad"></iframe>\n\n[unsafe](javascript:alert(1))\n\n- [ ] sample\n\n[[Note|link]]')
    assert page.locator('h1').get_attribute('data-source-line')=='4'
    assert not page.evaluate('window.bad')
    assert not page.locator('.prose script,iframe,[onerror],a[href^="javascript:"]').count()
    assert page.locator('input').is_disabled() and page.locator('.wikilink').inner_text()=='link'
    page.close()
    page=load('')
    assert '空' in page.locator('.prose').inner_text()
    page.close()
    page=load((fixtures/"雾港夜航 修正.md").read_text(encoding="utf8"))
    page.set_default_timeout(4000)
    page.wait_for_selector(".review-switch")
    page.wait_for_load_state("networkidle")
    page.locator("strong",has_text="北堤的记录纸").first.scroll_into_view_if_needed()
    page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    page.locator("strong",has_text="北堤的记录纸").first.evaluate("""n=>{

      const end=n.parentElement.querySelector("code")
      const r=new Range();r.setStart(n.firstChild,0);r.setEnd(end.firstChild,end.textContent.length)
      const s=getSelection();s.removeAllRanges();s.addRange(r)
      n.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}))
    }""")
    page.get_by_title("批注",exact=True).click()
    page.locator("textarea").fill("核对灯塔 📝\n补充时间")
    page.evaluate("text=>{window.newText=text; change({payload:true})}", "插入新段落\n\n"+(fixtures/"雾港夜航 修正.md").read_text(encoding="utf8"))
    page.get_by_text("插入新段落",exact=True).wait_for()
    assert page.locator("textarea").input_value()=="核对灯塔 📝\n补充时间"
    assert not page.evaluate("localStorage.sidecar")
    page.keyboard.press("Control+Enter")
    page.wait_for_selector("[data-card]")
    record=json.loads(page.evaluate("localStorage.sidecar"))
    page.evaluate("localStorage.sidecar='{';change({payload:false})")
    page.wait_for_selector("[role=alert]")
    assert page.locator("[data-card]").count()==1
    page.evaluate("localStorage.removeItem('sidecar');change({payload:false})")
    page.wait_for_selector("[data-card]",state="detached")
    page.evaluate("file=>{localStorage.sidecar=JSON.stringify(file);change({payload:false})}",record)
    page.wait_for_selector("[data-card]")
    anchor=record["items"][0]["anchor"]
    def replace_source(text):
        page.evaluate("text=>{window.newText=text;change({payload:true})}",text)
    replace_source("# 不再包含原句")
    page.wait_for_selector(".quote:disabled")
    replace_source("**北堤的记录纸** 到 NP-07")
    page.wait_for_selector(".comment-body[role=button]")
    duplicate="## 同名章节\n\n段落"+"前"*80+anchor["exact"]+"后"*80
    replace_source((duplicate+"\n\n")*2)
    page.wait_for_selector(".quote:disabled")
    replace_source(duplicate)
    page.wait_for_selector(".comment-body[role=button]")
    assert json.loads(page.evaluate("localStorage.sidecar"))==record
    assert anchor["exact"]=="北堤的记录纸 到 NP-07" and anchor["line"]>0
    assert anchor["headingPath"][-1]=="第一站 · 北堤"
    page.reload()
    page.wait_for_function("CSS.highlights.get('comment')?.size===1")
    assert page.evaluate("Array.from(CSS.highlights.get('comment'))[0].toString()")==anchor["exact"]
    page.locator(".review-switch").click()
    page.locator(".comment-body").click()
    if (root/"src-tauri/target").exists(): page.screenshot(path="src-tauri/target/comment.png")
    page.locator("[data-card]").first.hover()
    page.get_by_title("标为已解决",exact=True).click()
    page.wait_for_selector(".empty-reviews")
    assert page.locator(".review-switch").inner_text().strip()=="0"
    assert page.evaluate("CSS.highlights.get('comment').size+CSS.highlights.get('focus').size")==0
    page.get_by_text("撤销",exact=True).click()
    page.locator("[data-card]").first.hover()
    page.get_by_title("标为已解决",exact=True).click()
    page.wait_for_selector(".empty-reviews")
    page.reload()
    page.wait_for_selector(".empty-reviews")
    assert not page.locator("[data-card]").count()
    for label in ["全部","已解决"]:
        page.locator(".review-filter").get_by_text(label,exact=True).click()
        assert page.locator("[data-card]").count()==1
    page.locator("[data-card]").first.hover()
    page.get_by_role("button",name="重新打开",exact=True).click()
    page.wait_for_function("CSS.highlights.get('comment')?.size===1")
    page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})")
    page.locator("[data-card]").first.hover()
    page.get_by_title("更多操作").click()
    page.get_by_text("复制批注",exact=True).click()
    assert page.evaluate("window.copied")==record["items"][0]["body"]
    page.locator("[data-card]").first.hover()
    page.get_by_title("更多操作").click()
    page.get_by_text("编辑",exact=True).click()
    page.locator("textarea").fill("保留输入")
    def edit_comment(text):
        page.locator("[data-card]").first.hover()
        page.get_by_title("更多操作").first.click()
        page.get_by_text("编辑",exact=True).click()
        page.locator("textarea").fill(text)
    def change_body(text,signal=True):
        page.evaluate("""([text,signal])=>{
          const f=JSON.parse(localStorage.sidecar);f.items[0].body=text;
          localStorage.sidecar=JSON.stringify(f);if(signal)change({payload:false})
        }""",[text,signal])
    def stored():
        return json.loads(page.evaluate("localStorage.sidecar"))["items"]
    change_body("外部内容")
    page.wait_for_selector(".review-conflict")
    assert page.locator("textarea").input_value()=="保留输入"
    assert page.locator("textarea").evaluate("n=>n===document.activeElement")
    page.keyboard.press("Control+Enter")
    page.get_by_text("稍后",exact=True).click()
    assert stored()[0]["body"]=="外部内容"
    page.get_by_role("button",name="提交",exact=True).click()
    page.get_by_text("保存我的修改",exact=True).click()
    page.wait_for_selector("textarea",state="detached")
    assert stored()[0]["body"]=="保留输入"
    edit_comment("新的本地版本")
    change_body("抢先写入",False)
    page.keyboard.press("Control+Enter")
    page.wait_for_selector(".review-conflict")
    assert stored()[0]["body"]=="抢先写入"
    page.get_by_role("button",name="提交",exact=True).click()
    page.get_by_text("使用外部版本",exact=True).click()
    assert stored()[0]["body"]=="抢先写入"
    edit_comment("外部删除后另存")
    page.evaluate("localStorage.removeItem('sidecar');change({payload:false})")
    page.wait_for_selector(".review-conflict")
    page.get_by_role("button",name="提交",exact=True).click()
    assert not page.evaluate("localStorage.sidecar")
    page.get_by_text("另存为新批注",exact=True).click()
    page.wait_for_selector("textarea",state="detached")
    assert stored()[0]["id"]!=record["items"][0]["id"]
    assert stored()[0]["body"]=="外部删除后另存"
    edit_comment("保留输入")
    page.evaluate("localStorage.sidecar='{}'")
    page.keyboard.press("Control+Enter")
    page.wait_for_selector("[role=alert]")
    assert page.locator("textarea").input_value()=="保留输入"
    assert page.evaluate("localStorage.sidecar")=="{}"
    page.close()
    page=load("# 测试\n\n第一段包含高亮。")
    page.wait_for_selector(".review-switch")
    page.wait_for_load_state("networkidle")
    page.locator(".prose p").evaluate("n=>{const r=new Range();r.selectNodeContents(n);getSelection().addRange(r)}")
    page.keyboard.press("Control+h")
    page.wait_for_function("CSS.highlights.get('yellow')?.size===1")
    page.locator(".review-switch").click()
    assert page.locator("[data-card]").count()==0
    page.locator(".review-modes button").last.click()
    page.locator(".quote").click()
    page.wait_for_function("CSS.highlights.has('jump-yellow')")
    for color in ["green","blue","purple","yellow"]:
        page.locator(".actions ."+color).click()
        page.wait_for_function("CSS.highlights.get('"+color+"')?.size===1")
        dot=page.locator(".actions ."+color)
        assert dot.get_attribute("aria-pressed")=="true"
        fill=dot.evaluate("n=>getComputedStyle(n).backgroundColor")
        dot.hover()
        assert dot.evaluate("n=>getComputedStyle(n).backgroundColor")==fill
        assert fill!="rgb(255, 255, 255)"
        page.locator(".prose p").hover(position={"x":14,"y":12})
        page.wait_for_function("CSS.highlights.get('hover-"+color+"')?.size===1")
        page.mouse.move(10,10)
        page.wait_for_function("!CSS.highlights.has('hover-"+color+"')")
    page.evaluate("""()=>{
      const file=JSON.parse(localStorage.sidecar)
      file.extra="preserved"
      file.items[0].anchor.exact="不存在"
      file.items[0].anchor.end=file.items[0].anchor.start+3
      localStorage.sidecar=JSON.stringify(file)
    }""")
    page.reload()
    page.locator(".review-modes button").last.click()
    page.locator(".excerpts [data-card]").hover()
    page.wait_for_selector(".quote:disabled")
    assert "失联" in page.locator("[data-card]").inner_text()
    page.locator(".actions .blue").click()
    page.wait_for_function("JSON.parse(localStorage.sidecar).items[0].color==='blue'")
    assert page.evaluate("JSON.parse(localStorage.sidecar).extra")=="preserved"
    page.get_by_text("删除",exact=True).click()
    page.wait_for_function("!localStorage.sidecar")
    page.get_by_text("撤销",exact=True).click()
    page.wait_for_selector("[data-card]")
    assert stored()[0]["color"]=="blue"
    page.locator(".excerpts [data-card]").hover()
    # Last-item deletion races with an external addition, before the watcher fires.
    page.evaluate("""()=>{
      const f=JSON.parse(localStorage.sidecar);f.items.push({...f.items[0],id:"outside"});
      f.extra="latest";localStorage.sidecar=JSON.stringify(f)
    }""")
    page.get_by_text("删除",exact=True).click()
    page.wait_for_function("JSON.parse(localStorage.sidecar).items[0].id==='outside'")
    assert len(stored())==1 and page.evaluate("JSON.parse(localStorage.sidecar).extra")=="latest"
    page.evaluate("""()=>{
      // Inject at the write boundary, after any post-save refresh has settled.
      const bridge=window.__TAURI_INTERNALS__,invoke=bridge.invoke;
      bridge.invoke=(cmd,args)=>{
        if(cmd==="reviews" && args.next!==null){
          bridge.invoke=invoke;
          const f=JSON.parse(localStorage.sidecar);f.items[0].color="purple";localStorage.sidecar=JSON.stringify(f)
        }
        return invoke(cmd,args)
      }
    }""")
    page.get_by_text("撤销",exact=True).click()
    page.wait_for_function("document.querySelector('.actions .purple')?.getAttribute('aria-pressed')==='true'")
    assert len(stored())==1 and stored()[0]["color"]=="purple"
    page.close()
    page=load("第一段。\n\n第二段。\n\n第三段。",width=720)
    page.set_default_timeout(4500)
    def select_paragraph(n):
        page.wait_for_function("CSS.highlights.has('yellow')")
        page.locator(".prose p").nth(n).evaluate("""n=>{
          const r=new Range();r.selectNodeContents(n)
          getSelection().removeAllRanges();getSelection().addRange(r)
          n.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}))
        }""")
        page.wait_for_selector(".review-tools")
    select_paragraph(0)
    assert page.locator(".review-tools button").count()==6
    assert page.locator('.swatches .yellow[aria-pressed=true]').count()==1
    page.locator(".swatches .purple").click()
    page.wait_for_function("CSS.highlights.get('purple')?.size===1")
    page.reload()
    select_paragraph(1)
    assert page.locator('.swatches .purple[aria-pressed=true]').count()==1
    page.keyboard.press("Control+h")
    page.wait_for_function("CSS.highlights.get('purple')?.size===2")
    page.locator(".review-switch").click()
    page.locator(".review-modes button").last.click()
    page.locator(".excerpts .quote").first.click()
    page.locator(".actions .green").first.click()
    page.wait_for_function("CSS.highlights.get('green')?.size===1")
    page.locator(".review-switch").click()
    page.keyboard.press("Control+o")
    page.wait_for_selector(".review-switch")
    select_paragraph(2)
    assert page.locator('.swatches .green[aria-pressed=true]').count()==1
    page.keyboard.press("Control+h")
    page.wait_for_function("CSS.highlights.get('green')?.size===2")
    page.close()
    page=load("# 标题示例\n\n- 列表示例\n\n|字段|\n|---|\n|表格示例|\n\n```python\nprint(42)\n```")
    page.set_default_timeout(4000)
    page.wait_for_function("CSS.highlights.has('yellow')")
    for selector,txt,line in [('h1','标题示例',1),('li','列表示例',3),('td','表格示例',7),('pre code','print(42)',9)]:
        el=page.locator(".prose "+selector).first
        el.evaluate("""n=>{const s=getSelection();s.removeAllRanges();s.selectAllChildren(n)
          const r=s.getRangeAt(0).getBoundingClientRect()
          n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.left+3,clientY:r.top+5}))}""")
        page.locator(".review-tools .blue").click()
        page.wait_for_function("t=>JSON.parse(localStorage.sidecar||'{}').items?.[0]?.anchor.exact===t",arg=txt)
        anchor=page.evaluate("JSON.parse(localStorage.sidecar).items[0].anchor")
        assert anchor.get('line')==line,anchor
    page.reload()
    page.wait_for_function("CSS.highlights.get('blue')?.size===4")
    page.set_viewport_size({"width":920,"height":800})
    page.locator(".prose h1").click(position={"x":12,"y":12})
    page.wait_for_selector(".review-panel")
    assert page.locator(".quote").all_text_contents()==["标题示例","列表示例","表格示例","print(42)"]
    panel_box = page.locator(".review-panel").bounding_box()
    h1_box = page.locator(".prose h1").bounding_box()
    assert panel_box["x"] >= h1_box["x"] + h1_box["width"] - 1 or panel_box["y"] >= h1_box["y"] + h1_box["height"] - 1
    page.locator(".review-switch").click()
    page.locator("pre code").click(position={"x":8,"y":8})
    page.wait_for_selector(".review-panel")
    assert page.locator(".selected .quote").inner_text()=="print(42)" 
    page.close()
    page=load("# 夜航观测记录\n\n"+"\n\n".join(f"航段{i}：海雾从北堤缓慢散开，灯塔下的标记{i}逐渐清晰。" for i in range(30)))
    page.set_default_timeout(3800)
    page.wait_for_function("CSS.highlights.has('yellow')")
    def mark(key,quote,color=None,stamp=1):
        time=f"2026-12-01T06:00:0{stamp}Z"
        return dict(id=key,kind="highlight" if color else "comment",author="陈",body="核对该处的原始观测记录。" if not color else None,
            color=color,createdAt=time,updatedAt=time,resolved=False,
            anchor=dict(start=0,end=len(quote),exact=quote,headingPath=[],prefix="",suffix=""))
    records=[mark("a","航段0：海雾从北堤缓慢散开"),mark("b","航段0"),mark("c","航段0"),
             mark("h1","标记0逐渐清晰","yellow"),mark("h2","的标记0","blue",2)]
    records.extend(mark(f"d{i}",f"航段{i}：海雾") for i in range(1,13))
    records.append(mark("lost","无法定位的段落"))
    page.evaluate("items=>{localStorage.sidecar=JSON.stringify({version:1,items});change({payload:false})}",records)
    page.wait_for_function("CSS.highlights.get('comment').size===15")
    assert page.evaluate("[...CSS.highlights.get('yellow')].map(r=>r.toString())")==["逐渐清晰"]
    assert page.evaluate("[...CSS.highlights.get('blue')].map(r=>r.toString())")==["的标记0"]
    page.locator(".review-switch").click()
    first=page.locator(".prose p").first
    for key in ["b","c","a"]:
        first.click(position={"x":8,"y":12})
        page.locator('[data-card="'+key+'"].selected').wait_for(state="attached")
        page.wait_for_timeout(100)
    assert page.locator(".comment-nav span").inner_text()=="1 / 16"
    page.keyboard.press("Alt+ArrowUp")
    assert page.locator("[data-card=a].selected").count()==1
    assert page.locator(".comment-nav button").first.get_attribute("aria-disabled")=="true"
    for _ in range(15): page.keyboard.press("Alt+ArrowDown")
    page.locator("[data-card=lost].selected").wait_for()
    assert page.locator(".comment-nav span").inner_text()=="16 / 16"
    page.keyboard.press("Alt+ArrowDown")
    assert page.locator("[data-card=lost].selected").count()==1
    for _ in range(15): page.keyboard.press("Alt+ArrowUp")
    page.wait_for_timeout(200)
    cards=page.locator("[data-card]")
    assert cards.evaluate_all("a=>a.every((x,i)=>!i||a[i-1].getBoundingClientRect().bottom<=x.getBoundingClientRect().top)")
    page.locator("[data-card=b]").hover()
    assert not page.locator(".review-leader").count()
    page.wait_for_selector("[data-card=b].linked")
    assert page.evaluate("[...CSS.highlights.get('linked-comment')][0].toString()") == "航段0"
    assert cards.count()==16
    assert page.locator(".prose.review-pinned").count()==1
    assert page.evaluate("CSS.highlights.get('focus').priority>CSS.highlights.get('linked-comment').priority")
    assert page.locator("[data-card=a].selected").evaluate("n=>getComputedStyle(n).boxShadow!=='none'")
    assert page.locator("[data-card=b].linked").evaluate("n=>getComputedStyle(n).boxShadow==='none'")
    page.screenshot(path="src-tauri/target/dense.png",scale="css")
    page.mouse.move(100,100)
    page.wait_for_function("!CSS.highlights.has('linked-comment') && !document.querySelector('.review-leader path[d]')")
    first.hover(position={"x":8,"y":12})
    page.wait_for_selector("[data-card=a].linked")
    first.click(position={"x":500,"y":12})
    assert not page.locator("[data-card].selected").count()
    assert not page.locator(".prose.review-pinned").count()
    mid=page.locator(".prose p").nth(6)
    mid.evaluate("n=>{const r=new Range();r.selectNodeContents(n);getSelection().removeAllRanges();getSelection().addRange(r)}")
    page.keyboard.press("Control+Alt+m")
    page.locator("textarea").fill("页边定位")
    page.wait_for_timeout(100)
    page.screenshot(path="src-tauri/target/composer.png")
    assert abs(page.locator(".composer").bounding_box()["y"]-mid.bounding_box()["y"])<23
    page.keyboard.press("Escape")
    page.locator("[data-card=a]").hover()
    page.locator("[data-card=a]").get_by_title("标为已解决",exact=True).click()
    page.locator("[data-card=a]").wait_for(state="detached")
    page.keyboard.press("Control+z")
    page.locator("[data-card=a]").wait_for()
    page.keyboard.press("Control+y")
    page.locator("[data-card=a]").wait_for(state="detached")
    page.keyboard.press("Control+z")
    page.locator("[data-card=a]").wait_for()
    page.locator(".review-modes button").last.click()
    assert cards.count()==2
    page.locator(".excerpt-filter .blue").click()
    assert cards.count()==1 and cards.first.get_attribute("data-card")=="h2"
    page.locator(".excerpt-filter .blue").click()
    page.locator("[data-card=h1] .quote").click()
    page.screenshot(path="src-tauri/target/excerpts.png",scale="css")
    page.locator("[data-card=h1] .green").click()
    page.wait_for_function("CSS.highlights.get('green').size===1")
    page.keyboard.press("Control+z")
    page.wait_for_function("CSS.highlights.get('yellow').size===1")
    page.keyboard.press("Control+y")
    page.wait_for_function("CSS.highlights.get('green').size===1")
    page.locator("[data-card=h1]").hover()
    page.locator("[data-card=h1]").get_by_text("删除",exact=True).click()
    page.locator("[data-card=h1]").wait_for(state="detached")
    page.keyboard.press("Control+z")
    page.locator("[data-card=h1]").wait_for()
    page.keyboard.press("Control+y")
    page.locator("[data-card=h1]").wait_for(state="detached")
    page.close()
    print("overlap, colors, card layout, navigation and history PASS")
    page=load("# 中文文档\n\nKeep this text 原样保留\n\n<details>内容</details>\n\n~~~mermaid\ninvalid graph\n~~~",locale="de-DE")
    page.wait_for_selector(".review-switch")
    assert page.locator("html").get_attribute("lang")=="en"
    assert page.locator(".review-switch").get_attribute("title")=="Comments and highlights"
    page.keyboard.press("Control+,")
    page.locator("dialog.settings select").first.select_option("zh-CN")
    assert page.locator(".review-switch").get_attribute("title")=="批注与高亮"
    assert page.locator("dialog.settings").get_attribute("aria-label")=="设置"
    page.locator(".reader-message").wait_for(state="attached")
    assert "保留源码" in page.locator(".reader-message").text_content()
    assert page.locator("summary span[role=img]").get_attribute("aria-label")=="详情"
    page.reload()
    page.wait_for_selector(".review-switch")
    assert page.locator(".review-switch").get_attribute("title")=="批注与高亮"
    assert page.locator(".prose h1").inner_text()=="中文文档"
    page.close()
    print("language fallback and persisted override PASS")
    print('PASS')
server.shutdown()
