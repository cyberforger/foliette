"""Windows integration test. Only test children get a private WebView2 profile."""
import sys
import json
tabs = "--tabs" in sys.argv
lang = "en-US" if tabs else "zh-CN"
import os
from pathlib import Path
import subprocess
import tempfile
import time
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
exe = Path(os.environ.get("FOLIETTE_TEST_EXE",root/"src-tauri/target/r6/foliette.exe"))
children = []

def start(*args):
    profile = work/"profile"
    env = dict(os.environ, WEBVIEW2_USER_DATA_FOLDER=str(profile), WEBVIEW2_LANGUAGE=lang,
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port=0 --lang={lang} --accept-lang={lang}")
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

def close(page,proc):
    try:
        page.locator("header .close").click()
    except Exception:
        if not page.is_closed(): raise
    proc.wait(timeout=5)


import shutil,re
out=root/'src-tauri/target/r6-check'
if tabs: out=out.parent/'tabs-check'
out.mkdir(exist_ok=True)
def resize_native(child,w,h):
    # Only resize this test's own visible top-level window. Dimensions are logical pixels.
    import ctypes as ct
    from ctypes import wintypes as wt
    u=ct.WinDLL("user32",use_last_error=True)
    found=[]
    @ct.WINFUNCTYPE(wt.BOOL,wt.HWND,wt.LPARAM)
    def collect(hwnd,lparam):
        owner=wt.DWORD()
        u.GetWindowThreadProcessId(wt.HWND(hwnd),ct.byref(owner))
        if owner.value==child.pid and u.IsWindowVisible(wt.HWND(hwnd)):
            title=ct.create_unicode_buffer(512)
            u.GetWindowTextW(wt.HWND(hwnd),title,len(title))
            if doc.name in title.value:found.append(hwnd)
        return True
    u.EnumWindows(collect,0)
    assert len(found)==1,found
    u.SetThreadDpiAwarenessContext.restype=ct.c_void_p
    previous=u.SetThreadDpiAwarenessContext(ct.c_void_p(-4))
    try:
        ratio=p.evaluate('devicePixelRatio')
        window,client=wt.RECT(),wt.RECT()
        hwnd=wt.HWND(found[0])
        assert u.GetWindowRect(hwnd,ct.byref(window)) and u.GetClientRect(hwnd,ct.byref(client))
        border_x=window.right-window.left-client.right
        border_y=window.bottom-window.top-client.bottom
        assert u.SetWindowPos(hwnd,None,0,0,round(w*ratio)+border_x,round(h*ratio)+border_y,0x16)
    finally:
        if previous:u.SetThreadDpiAwarenessContext(ct.c_void_p(previous))
    p.wait_for_timeout(550)
    actual=p.evaluate('[innerWidth,innerHeight]')
    print('native window',actual)
    assert abs(actual[0]-w)<12,actual
def size(w,h):
 cdp.send('Emulation.setDeviceMetricsOverride',dict(width=w,height=h,deviceScaleFactor=1,mobile=False))
 p.wait_for_timeout(300)
 assert p.evaluate('innerWidth')==w
 print('viewport',w,p.locator('.review-panel').get_attribute('class'))
def snap(name):
 p.mouse.move(1,1)
 p.wait_for_timeout(190)
 p.screenshot(path=out/(name+'.png'),scale='css')
def check(i):
 p.wait_for_timeout(130)
 result=p.evaluate("""()=>{let $=s=>document.querySelector(s), box=n=>n.getBoundingClientRect(),el=$('[data-card].selected'),list=box($('.review-list')),area=box($('article')),panel=box($('.review-panel')),meta=box(el.querySelector('small')),quote=el.querySelector('.source-quote'),r=[...CSS.highlights.get('focus')][0],t=r.getClientRects()[0],cards=[...document.querySelectorAll('[data-card]')].filter(n=>n.offsetHeight)
 return [$('.comment-nav span').innerText,t.top>=area.top-1&&t.top<area.bottom,meta.top>=list.top-1&&meta.bottom<=list.bottom+1,quote.textContent===r.toString(),cards.slice(1).every((c,j)=>box(c).top>=box(cards[j]).bottom-1),area.bottom<=panel.top+1||area.right<=panel.left+1,Math.round(meta.top-t.top),[area.width,area.height,t.top,meta.top,list.top,list.bottom]]}""")
 assert result[0]==str(i)+' / 26' and all(result[1:6]),(i,result)
 return result[6]
with tempfile.TemporaryDirectory(dir=exe.parent,ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
 work=Path(tmp)
 try:
  f=root/'tests/fixtures/雾港夜航 · 页边联动.md'
  doc=work/f.name
  side=Path(str(doc)+'.review.json')
  shutil.copy(f,doc);shutil.copy(f.with_suffix('.sample.json'),side)
  original=doc.read_bytes(),side.read_bytes()
  p=start(doc)
  p.on('pageerror',lambda e:print('ERROR',e))
  p.wait_for_selector('.review-switch')
  p.wait_for_timeout(300)
  if not p.locator('.review-panel').count():p.locator('.review-switch').click()
  cdp=p.context.new_cdp_session(p)
  if tabs:
   assert p.evaluate('document.documentElement.lang') == 'en'
   print('devicePixelRatio',p.evaluate('devicePixelRatio'))
   def verify_labels():
    metrics=p.evaluate("""()=> {
      const panel=document.querySelector('.review-panel').getBoundingClientRect()
      const items=Array.from(document.querySelectorAll('.review-title button,.comment-nav span,.dock-row button,.review-filter button'))
      const rects=items.map(b=>b.getBoundingClientRect())
      const labels=items.filter(n=>n.matches('.review-modes button')).map(b=>{
        const r=new Range();r.selectNodeContents(b)
        return [b.innerText,r.getClientRects().length,b.offsetHeight]
      })
      const inside=rects.every((r,i)=>r.width>0&&r.left>=panel.left&&r.right<=panel.right&&items[i].scrollWidth<=items[i].clientWidth+1)
      const clear=rects.every((r,i)=>rects.slice(i+1).every(s=>r.right<=s.left||s.right<=r.left||r.bottom<=s.top||s.bottom<=r.top))
      return [panel.width,labels,inside,clear]
    }""")
    print('rail, label lines, height, fits, no overlap:',metrics)
    assert [x[0] for x in metrics[1]]==['Comments','Highlights']
    assert all(x[1]==1 for x in metrics[1]) and all(metrics[2:]),metrics
   nav=p.locator('.comment-nav button')
   for width in [1440,1380,960,630,540]:
    resize_native(children[-1],width,810)
    p.locator('[data-pin="12"]').click()
    check(12)
    verify_labels()
    snap('after'+str(width))
    p.locator('.review-modes button').last.click()
    p.locator('.review-list.excerpts').wait_for()
    verify_labels()
    p.locator('.review-modes button').first.click()
    p.locator('[data-pin="1"]').click()
    nav.first.click(force=True)
    p.keyboard.press('Alt+ArrowUp')
    check(1)
    assert nav.first.get_attribute('aria-disabled')=='true'
    p.locator('[data-pin="26"]').click()
    nav.last.click(force=True)
    p.keyboard.press('Alt+ArrowDown')
    check(26)
    assert nav.last.get_attribute('aria-disabled')=='true'
    nav.first.click()
    check(25)
    if width<=630:
     fold=p.locator('.dock-row button').first
     fold.focus()
     p.keyboard.press('Space')
     p.locator('.folded').wait_for()
     p.locator('article').evaluate('n=>n.scrollTop=0')
     p.keyboard.press('Tab')
     assert p.evaluate("document.activeElement.classList.contains('back-source')")
     p.keyboard.press('Enter')
     p.wait_for_timeout(200)
     assert p.evaluate("""()=>{const a=document.querySelector('article').getBoundingClientRect(),r=document.querySelector('[data-pin="25"]').getBoundingClientRect();return r.top>=a.top&&r.bottom<=a.bottom}""")
     fold.click()
     check(25)
     verify_labels()
    print('PASS native',width)
   assert original==(doc.read_bytes(),side.read_bytes())
   sys.exit(0)
  snap('native')
  print('native',p.evaluate('[innerWidth,innerHeight]'),p.locator('[data-pin]').count(),p.locator('[data-lost]').count())
  assert p.locator('[data-pin]').count()==26
  p.locator('[data-pin="12"]').click()
  for w,h in [(960,850),(560,780),(1380,840)]:
   resize_native(children[-1],w,h)
   check(12)
   snap('window'+str(w))
  for w,h in [(1440,960),(960,850),(390,760)]:
   size(w,h)
   p.locator('[data-pin="1"]').click()
   p.keyboard.press('Alt+ArrowUp')
   deviations=[check(1)]
   for i in range(2,27):
    p.keyboard.press('Alt+ArrowDown')
    if i in (3,10,12,26):snap(str(w)+'-'+str(i))
    deviations.append(check(i))
   p.keyboard.press('Alt+ArrowDown');check(26)
   p.locator('article').evaluate('a=>a.scrollTop=a.scrollHeight')
   snap('end'+str(w));check(26)
   print('PASS 26',w,deviations)
  # Same-end anchors, hover and keyboard pairing, and folded navigation.
  size(1380,840)
  p.locator('[data-pin="10"]').evaluate("n=>n.scrollIntoView({block:'center'})")
  p.wait_for_timeout(300)
  snap("group")
  p.locator('[data-pin="10"]').hover()
  p.locator('[data-card].linked .review-number').filter(has_text="10").wait_for()
  p.mouse.move(1,1)
  p.locator('[data-pin="10"]').focus()
  p.keyboard.press("Tab")
  assert p.evaluate("document.activeElement.dataset.pin==='11' && document.querySelector('[data-card].linked .review-number')?.textContent==='11'")
  p.keyboard.press("Enter");check(11)
  p.locator('[data-pin="10"]').click();check(10)
  p.locator('[data-pin="11"]').click();check(11)
  size(390,760)
  fold=p.locator('.dock-row button').first
  fold.focus();p.keyboard.press('Space')
  p.locator('.folded').wait_for()
  p.locator('article').evaluate('a=>a.scrollTop=0')
  snap('fold')
  p.keyboard.press('Tab')
  assert p.evaluate("document.activeElement.classList.contains('back-source')")
  p.keyboard.press('Enter')
  p.wait_for_timeout(170)
  snap('return')
  assert p.evaluate("""()=>{const a=document.querySelector('article').getBoundingClientRect(),b=document.querySelector('[data-pin="11"]').getBoundingClientRect();return b.top>=a.top&&b.bottom<=a.bottom}""")
  fold.click();check(11)
  p.locator('.comment-nav button').last.click();check(12)
  size(960,850);check(12);snap('widen')
  assert (doc.read_bytes(),side.read_bytes())==original
  print("PASS pairing, fold, jump, resume, resize, unchanged source + v1 sidecar")
  # A selection spanning two inline markers must produce an unchanged text anchor.
  p.locator('[data-pin="10"]').evaluate("""btn=>{const p=btn.closest('p'),s=getSelection();s.removeAllRanges();s.selectAllChildren(p)}""")
  text=p.evaluate("document.querySelector('[data-pin=\"10\"]').closest('p').textContent")
  p.keyboard.press('Control+Alt+m')
  p.locator('.composer textarea').fill('跨编号测试')
  p.keyboard.press('Control+Enter')
  p.wait_for_timeout(600)
  assert any(x.get('body')=='跨编号测试' and x['anchor']['exact']==text for x in json.loads(side.read_text('utf8'))['items'])
  assert doc.read_bytes()==original[0]
  print("PASS persisted selection crossing numbered anchors")
  close(p,children[-1])
  p=start(doc)
  p.locator(".review-switch").filter(has_text="27").wait_for()
  if not p.locator('.review-panel').count():p.locator('.review-switch').click()
  assert not p.locator('[data-lost]').count()
  close(p,children[-1])
  print("PASS reopen")
  # Sample unique, literal, multi-character passages throughout the project's PRD.
  doc=work/'PRD.md'
  shutil.copy(root/'docs/PRD.md',doc)
  side=Path(str(doc)+'.review.json')
  text=doc.read_text('utf8')
  passages=[s for s in re.findall(r'[一-鿿，。；、？！]{20,80}',text) if text.count(s)==1]
  assert len(passages)>=26
  items=[]
  for i in range(26):
   q=passages[round(i*(len(passages)-1)/25)]
   t="2026-12-23T10:00:00Z"
   items.append(dict(id=str(i),kind="comment",author="林岚",createdAt=t,updatedAt=t,body="检查此处的验收条件。",resolved=False,anchor=dict(start=0,end=len(q),exact=q,prefix="",suffix="",headingPath=[])))
  side.write_text(json.dumps(dict(version=1,items=items),ensure_ascii=False),'utf8')
  original=doc.read_bytes(),side.read_bytes()
  p=start(doc)
  p.locator(".review-switch").filter(has_text="26").wait_for()
  if not p.locator('.review-panel').count():p.locator('.review-switch').click()
  cdp=p.context.new_cdp_session(p)
  assert not p.locator('[data-lost]').count()
  for w,h in [(1380,840),(390,760)]:
   size(w,h)
   p.locator('[data-pin="1"]').click()
   check(1)
   for i in range(2,27):
    p.keyboard.press('Alt+ArrowDown');check(i)
   snap('prd'+str(w))
   print('PRD',len(original[0]),w,'PASS 26')
  assert original==(doc.read_bytes(),side.read_bytes())
 finally:
  for child in children:
   if child.poll() is None:
    child.terminate();child.wait(timeout=6)
