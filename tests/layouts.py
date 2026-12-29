"""Offline layout comparison. Dev-only dependencies never enter the app bundle."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re,json,subprocess
root=Path(__file__).resolve().parents[1]
out=root/"src-tauri/target/layouts"
out.mkdir(exist_ok=True,parents=True)
samples=re.findall(r"```mermaid\n(flowchart[\s\S]*?)\n```",(root/"tests/fixtures/布局与回退.md").read_text(encoding="utf8"))
assert len(samples)==3
subprocess.run(["node","--input-type=module","-e","""
import { build } from 'vite';
const file='src-tauri/target/layouts';
await build({logLevel:'error',build:{outDir:file,emptyOutDir:false,minify:false,lib:{entry:'lab-entry',formats:['es'],fileName:()=>'layout.mjs'},rollupOptions:{output:{inlineDynamicImports:true}}},plugins:[{
 name:'layout-probe',
 resolveId(id){if(id.endsWith('lab-entry'))return process.cwd()+'/layout-probe.js'},
 load(id){if(id.endsWith('/layout-probe.js'))return `
 import mermaid from "mermaid";import elk from "@mermaid-js/layout-elk";import {render} from "pele";
 mermaid.registerLayoutLoaders(elk);
 window.graph=async (layout,text,id)=>{
 if(layout==='pele')return render(text,{idPrefix:id}).svg;
 mermaid.initialize({startOnLoad:false,securityLevel:"strict",layout,flowchart:{htmlLabels:false}});
 return (await mermaid.render(id,text)).svg;
 } `}
}]})
"""],cwd=root,check=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome")
    page=browser.new_page()
    page.route("**/*",lambda route:route.abort())
    page.set_content('<main></main>')
    page.add_script_tag(type='module',path=out/'layout.mjs')
    page.wait_for_function("!!window.graph",timeout=8000)
    results=[]
    for engine in ["pele","dagre","elk"]:
        for i,source in enumerate(samples,1):
            key=f"{engine}{i}"
            row=page.evaluate("""async ([engine,src,id])=>{
              const start=performance.now(), svg=await window.graph(engine,src,id);
              const ms=performance.now()-start;
              const el=document.querySelector('main');
              el.innerHTML=svg;
              const {width,height}=el.querySelector('svg').viewBox.baseVal;
              return {svg,ms:Math.round(ms),width,height,labels:el.textContent,edges:el.querySelectorAll('.pele-edge,.flowchart-link').length}
            }""",[engine,source,key])
            (out/(key+'.svg')).write_text(row.pop('svg'),encoding='utf8')
            text=row.pop('labels')
            assert row['width']>0 and row['height']>0 and ('交接' if i!=3 else '值班记录') in text,(key,row)
            assert row['edges']==source.count('-->'),(key,row)
            results.append(dict(id=key,**row))
            print(key,row)
    browser.close()
(out/'stats.json').write_text(json.dumps(results,indent=2))
