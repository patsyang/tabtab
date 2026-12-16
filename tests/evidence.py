"""隔离扩展、合成网页与模型；验证实际模型请求和正式会话状态。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import json, shutil

with TemporaryDirectory() as d, sync_playwright() as pw:
    ext=shutil.copytree(Path(__file__).resolve().parents[1]/'extension',Path(d)/'ext',ignore=shutil.ignore_patterns('config.local.js'))
    mf=ext/'manifest.json'
    mf.write_text(json.dumps({**json.loads(mf.read_text(encoding='utf8')),'host_permissions':['https://fixture.invalid/*']}))
    c=pw.chromium.launch_persistent_context(Path(d)/'profile',channel='chromium',headless=True,
        args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    try:
        w=c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
        c.route('https://fixture.invalid/**',lambda r:r.fulfill(content_type='text/html',body='<main></main>'))
        a,b,p=[c.new_page() for _ in range(3)]
        a.goto('https://fixture.invalid/a')
        b.goto('https://fixture.invalid/b')
        p.goto(w.url.replace('background.js','index.html'))
        def paint(page,n):
            page.evaluate("""n=>{document.querySelector('main').innerHTML=''
              for(let i=0;i<n;i++){const el=document.createElement('canvas')
                document.querySelector('main').append(el)
                el.getContext('2d').fillRect(0,0,i+10,40)}}""",n)
        paint(a,1)
        p.evaluate("""async()=>{
          const {createSession,research}=await import('./research-session.js')
          const {webImages}=await import('./web-images.js')
          const {capabilityKey}=await import('./ai-client.js')
          const {capture}=await import('./research-sources.js')
          const conn={id:'m',model:'mock',name:'mock',url:'https://fixture.invalid/v1/chat/completions'}
          const tabs=(await chrome.tabs.query({url:'https://fixture.invalid/*'})).sort((a,b)=>a.url.localeCompare(b.url))
          for(const t of tabs)Object.assign(t,await capture(t),{body:'测试正文'})
          window.init=(n=1)=>{
            window.session=createSession(tabs.slice(0,n))
            const box=document.createElement('dialog')
            box.innerHTML='<input data-images value="auto"><input type="file"><details class="references"></details>'
            box.open=true
            window.ui=webImages(box,session.sources,()=>{},()=>{})
          }
          init()
          window.run=async(mode='direct')=>{
            const caps={vision:mode==='unknown'?null:'通过',tools:mode==='full'?'通过':null,joint:'通过'}
            await chrome.storage.local.set({[capabilityKey(conn)]:caps})
            const requests=[],controller=new AbortController()
            window.fetch=async(url,opts)=>{
              const req=JSON.parse(opts.body)
              requests.push(req)
              if(mode==='stop')controller.abort()
              if(mode==='timeout')throw new DOMException('signal timed out','TimeoutError')
              if(mode==='fail')throw Error('模型故障')
              return Response.json({choices:[{message:{role:'assistant',content:'结论'},finish_reason:'stop'}]})
            }
            const refs=session.snapshot(true)
            try{
              const result=await research({connection:conn,key:'',task:'提问',refs,signal:controller.signal,
                progress:()=>{},parts:ui.parts,register:ui.register,budget:mode==='small'?()=>10:ui.budget})
              session.remember(refs,result.answer)
              const payload=requests.at(-1).messages[0].content
              const pics=Array.isArray(payload)?payload.filter(x=>x.image_url):[]
              return {calls:requests.length,count:pics.length,text:result.content,detail:result.detail,
                original:pics[0]?.image_url.url===session.sources[0].images[0]?.data}
            }catch(e){return {error:e.message,calls:requests.length}}
          }
        }""")
        assert p.evaluate("run('fail')")['error']=='模型故障'
        assert p.evaluate("session.sources[0].images.length===0 && session.sources[0].numbers.size===0")
        for mode in ['timeout','stop']:
            assert 'error' in p.evaluate('run("'+mode+'")')
            assert p.evaluate('session.count===0 && session.sources[0].images.length===0')
        assert '容量' in p.evaluate("run('small')")['detail']
        assert p.evaluate("run()")['count']==1
        assert p.evaluate("run('unknown')")['calls']==0
        a.evaluate("document.querySelector('canvas').remove()")
        assert p.evaluate("run()")['original']
        print('失败隔离、视觉能力、追问原图通过')
        paint(a,1)
        p.evaluate('init()')
        result=p.evaluate("run('full')")
        assert (result['calls'],result['count'])==(1,1),result
        assert p.evaluate('run()')['count']==1
        a.evaluate("document.querySelector('canvas').getContext('2d').fillRect(50,0,40,40)")
        changed=p.evaluate('run()')
        assert changed['count']==2 and '图 1-2' in changed['text'],changed
        paint(a,2)
        a.evaluate("document.querySelectorAll('canvas')[1].getContext('2d').clearRect(10,0,1,40)")
        p.evaluate('init()')
        assert p.evaluate('run()')['count']==1
        a.evaluate("document.querySelectorAll('canvas')[1].getContext('2d').fillRect(100,0,10,40)")
        assert p.evaluate('run()')['count']==2
        paint(a,11)
        p.evaluate('init()')
        assert p.evaluate("run('full')")['count']==11
        assert p.evaluate("run('full')")['calls']==1
        paint(a,22)
        paint(b,1)
        b.evaluate("document.querySelector('canvas').getContext('2d').fillRect(100,0,40,40)")
        p.evaluate('init(2)')
        many=p.evaluate('run()')
        assert many['count']==20 and '[图 2-1]' in many['text'] and '上限' in many['detail'],many
        p.evaluate('init()')
        a.evaluate('''()=>{document.querySelector('main').innerHTML='<div aria-hidden="true" style="height:200px"></div><img src="https://other.invalid/pic.png" width="200" height="120" class="catalogo">'}''')
        denied=p.evaluate("run('full')")
        assert denied['calls']==1 and '授权' in denied['detail'],denied
        paint(a,3)
        p.evaluate("init()")
        p.evaluate("""()=>{
          const s=session.sources[0]
          for(let i=1;i<20;i++)s.images.push({number:i,data:'manual'+i,manual:true,checked:true,label:'手动图'})
        }""")
        limited=p.evaluate("run()")
        assert limited['count']==20 and '上限' in limited['detail']
        assert p.evaluate("session.sources[0].images.filter(x=>x.manual).length===19")
        paint(a,1)
        p.evaluate("init()")
        assert p.evaluate("run()")['count']==1
        p.evaluate("""()=>{
          const s=session.sources[0]
          const row=document.createElement('div')
          document.body.append(row)
          ui.render(row,s,0)
          row.querySelector('input[type=checkbox]').click()
          if(!s.excluded.size)throw Error('取消勾选未生效')
        }""")
        assert p.evaluate("run('full')")['count']==0
        print('直发、换图、22+1 轮询通过')
    finally:
        c.close()
