"""隔离 MV3 回归。默认只使用合成页面和模型；--public 只读取五个公开视频。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
import json, shutil, sys

public = '--public' in sys.argv
ids = ['aircAruvnKk','rfscVS0vtbw','jNQXAC9IVRw','dQw4w9WgXcQ','aqz-KE-bpKQ']
url = 'https://www.youtube.com/watch?v='
with TemporaryDirectory() as d, sync_playwright() as pw:
    ext = shutil.copytree(Path(__file__).resolve().parents[1]/'extension',Path(d)/'ext',
                          ignore=shutil.ignore_patterns('config.local.js'))
    manifest = ext/'manifest.json'
    manifest.write_text(json.dumps({**json.loads(manifest.read_text(encoding='utf8')),
                                    'host_permissions':['https://www.youtube.com/*']}))
    c = pw.chromium.launch_persistent_context(Path(d)/'profile', channel='chromium', headless=not public,
        args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    try:
        w = c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
        a = c.new_page()
        p = c.new_page()
        p.goto(w.url.replace('background.js','index.html'))
        p.set_default_timeout(6500)
        errors = []
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.evaluate("""async()=>{
          window.read=async()=> {
            const [tab]=await chrome.tabs.query({url:'https://www.youtube.com/*'})
            const {capture}=await import('./research-sources.js')
            const r=await capture(tab)
            return {error:r.error,count:r.youtube?.count,end:r.youtube?.lastSec,
              hash:r.body && Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(r.body)))).join('-'),bytes:new Blob([r.body]).size,body:r.body?.slice(0,80)}
          }
        }""")
        if public:
            failed = []
            for vid in ids:
                try:
                    a.goto(url+vid,wait_until='domcontentloaded',timeout=35000)
                    a.wait_for_timeout(5000)
                    p.bring_to_front()
                    r = p.evaluate('read()')
                    print(vid,{k:v for k,v in r.items() if k not in ('body','hash')},flush=True)
                    assert r.get('count')
                    a.bring_to_front()
                    rows=a.locator('transcript-segment-view-model:visible,ytd-transcript-segment-renderer:visible')
                    if not rows.count():
                        a.locator('ytd-video-description-transcript-section-renderer button').first.evaluate('b=>b.click()')
                    expect(rows).to_have_count(r['count'],timeout=12000)
                    rows.last.scroll_into_view_if_needed(timeout=4500)
                    assert p.evaluate('read()')==r
                except Exception as e:
                    failed.append((vid,str(e)[:120]))
            assert not failed,failed
            sys.exit()
        html = """<meta charset="utf-8"><title>样本</title>评论不要发送<ytd-watch-flexy video-id="aircAruvnKk">
          <ytd-video-description-transcript-section-renderer><button onclick="show()">展开</button></ytd-video-description-transcript-section-renderer>
          <div id="rows"></div></ytd-watch-flexy><script>
          function show(){setTimeout(()=>rows.innerHTML=[['0:02','开头'],['4:26:40','结尾']].map(([t,s])=>
           '<transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp">'+t+'</div><span role="text">'+s+'</span></transcript-segment-view-model>').join(''),200)}
          </script>"""
        a.route('https://www.youtube.com/**',lambda r:r.fulfill(content_type='text/html',body=html))
        a.goto(url+ids[0])
        p.bring_to_front()
        first = p.evaluate('read()')
        assert first['body']=='[00:02] 开头\n[04:26:40] 结尾',first
        p.evaluate("""async()=>{
          window.calls=[]
          await chrome.storage.local.set({models:[{id:'m',model:'mock',name:'mock',url:'https://www.youtube.com/v1/chat/completions'}]})
          window.fetch=async(url,opt)=>{
            calls.push(opt.body)
            return Response.json({choices:[{message:{role:'assistant',content:'重点 [1] [04:26:40]'},finish_reason:'stop'}]})
          }
          const tabs=await chrome.tabs.query({url:'https://www.youtube.com/*'})
          await (await import('./analysis.js')).analyze(tabs,'总结')
        }""")
        box=p.locator('dialog.analysis-drawer')
        expect(box.locator('.sources')).to_contain_text('2 条')
        expect(box.locator('[data-images]')).to_be_hidden()
        summary=box.locator('.references > summary')
        assert summary.inner_text()=='引用资料 · 视频 1 · 2 条字幕',summary.inner_text()
        summary.click()
        box.get_by_role('button',name='重新读取字幕').click()
        expect(box.locator('[data-send]')).to_be_disabled()
        expect(box.locator('[data-send]')).to_be_enabled()
        expect(summary).not_to_contain_text('扫描图文')
        p.evaluate(r"""()=>{
          window.okFetch=fetch
          window.fetch=async()=>new Response(new ReadableStream({start(c){
            c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"已生成部分"}}]}\n\n'))
            setTimeout(()=>c.error(new DOMException('signal timed out','TimeoutError')),150)
          }}),{headers:{'Content-Type':'text/event-stream'}})
        }""")
        box.locator('[data-send]').click()
        expect(box.locator('[data-error]')).to_contain_text('超时')
        expect(box.locator('.turns article')).to_have_text('已生成部分')
        expect(box.get_by_text('复制部分回答')).to_be_visible()
        p.evaluate(r"""async()=>{
          const {requestModel}=await import('./ai-client.js')
          const conn=(await chrome.storage.local.get('models')).models[0]
          const real=setTimeout
          window.setTimeout=(fn,ms)=>real(fn,ms===120000 ? 500 : ms)
          window.fetch=async(_, {signal})=>new Response(new ReadableStream({start(c){
            signal.onabort=()=>c.error(signal.reason)
            for(let i=1;i<=4;i++)real(()=>c.enqueue(new TextEncoder().encode(
              'data: {"choices":[{"delta":{"content":"字"},"finish_reason":'+(i===4?'"stop"':'null')+'}]}\n\n'+(i===4?'data: [DONE]\n\n':''))),i*180)
          }}),{headers:{'Content-Type':'text/event-stream'}})
          try {
            const result=await requestModel(conn,'','测试',new AbortController().signal,()=>{})
            if(result!=='字字字字')throw Error('持续输出被中止')
          } finally {window.fetch=okFetch;window.setTimeout=real}
        }""")
        box.locator('[data-send]').click()
        link=box.locator('article a')
        expect(link).to_have_attribute('href',url+ids[0]+'&t=16000s')
        assert p.evaluate("calls.some(t=>t.includes('结尾')) && calls.every(t=>!t.includes('评论不要发送')&&!t.includes('image_url'))")
        p.evaluate("""async()=>{
          const {capabilityKey}=await import('./ai-client.js')
          const [model]=(await chrome.storage.local.get('models')).models
          await chrome.storage.local.set({[capabilityKey(model)]:{tools:'通过',vision:'通过',joint:'通过'}})
          calls.length=0
        }""")
        a.evaluate("rows.lastElementChild.querySelector('span').textContent='长字幕'.repeat(3000)+'字幕结尾'")
        summary.click()
        box.get_by_role('button',name='重新读取字幕').click()
        box.locator('[aria-label=分析要求]').fill('总结长字幕')
        box.locator('[data-send]').click()
        expect(box.locator('[data-stop]')).to_be_hidden()
        assert p.evaluate("calls.length===1 && !JSON.parse(calls[0]).tools && calls[0].includes('字幕结尾')")
        a.evaluate("document.querySelector('ytd-watch-flexy').setAttribute('video-id','rfscVS0vtbw')")
        assert '切换' in p.evaluate('read()')['error']
        assert not errors,errors
        print('字幕抽屉、请求、时间链接和换片拦截通过')
    finally:
        c.close()
