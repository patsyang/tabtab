"""可选联网回归，仅在隔离扩展读取公开页面，不调用模型。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import json,shutil

urls=['https://www.runlayer.com/platform','https://www.runlayer.com/agents','https://sentra.io/','https://github.com/tenoms/iTabs','https://www.cyera.com/blog/the-agentic-enterprise-needs-a-new-security-architecture','https://www.plainid.com/']
with sync_playwright() as pw,TemporaryDirectory() as d:
    ext=shutil.copytree(Path(__file__).resolve().parents[1]/'extension',Path(d)/'ext')
    mf=ext/'manifest.json'
    mf.write_text(json.dumps({**json.loads(mf.read_text(encoding='utf8')),'host_permissions':list(set('https://'+u.split('/')[2]+'/*' for u in urls))}))
    c=pw.chromium.launch_persistent_context(Path(d)/'profile',channel='chromium',headless=True,
        args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    try:
        w=c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
        p=c.new_page()
        p.goto(w.url.replace('background.js','index.html'))
        tabs=[]
        for url in urls:
            a=c.new_page()
            try:
                a.goto(url,wait_until='commit',timeout=16000)
                tabs.append(a)
            except Exception as e: print(url,str(e)[:80])
        p.bring_to_front()
        for a in tabs:
            try:
                a.wait_for_load_state('domcontentloaded',timeout=18000)
                a.wait_for_timeout(900)
                row=p.evaluate("""async url=>{
                    const [tab]=await chrome.tabs.query({url})
                    const {capture}=await import('./research-sources.js')
                    const {scan}=await import('./visual-source.js')
                    const r=await capture(tab)
                    const [{result:v}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:scan,args:[tab.url,32*1024*1024]})
                    return {chars:r.body?.length||r.error,images:v.pictures.length,permission:v.pending.length,failed:v.failed,skipped:v.skipped,demos:v.demos}
                }""",a.url)
                print(a.url,row,flush=True)
            except Exception as e:print(a.url,str(e)[:100])
    finally:c.close()
