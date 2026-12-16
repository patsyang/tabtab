"""真实 MV3 扩展界面，隔离临时配置和合成模型，禁止访问真实模型与个人数据。"""
from pathlib import Path
import json, shutil, sys, tempfile
from playwright.sync_api import sync_playwright, expect

def run(browser, channel):
    worker = browser.service_workers[0] if browser.service_workers else browser.wait_for_event("serviceworker")
    pages = []
    for name in ["one", "two"]:
        t = browser.new_page()
        t.route("https://fixture.invalid/**", lambda r: r.fulfill(content_type="text/html",body="""
            <title>网页</title><article>正文证据 <canvas width="300" height="150"></canvas></article>
            <script>document.querySelector('canvas').getContext('2d').fillRect(20,20,80,80)</script>"""))
        t.goto("https://fixture.invalid/" + name)
        pages.append(t)
    p = browser.new_page()
    p.set_default_timeout(4200)
    errors = []
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(worker.url.replace("background.js","index.html"))
    p.evaluate("""async () => {
      const core=await import('./core.js')
      window.core=core
      window.conn={name:'测试',model:'mock',id:'m',url:'https://fixture.invalid/v1/chat/completions'}
      await chrome.storage.local.set({models:[conn]})
      await core.change('notes',()=>[{id:'n',rev:1,updated:1,title:'我的笔记',body:'重要笔记',history:[]},
          {id:'x',rev:1,updated:1,title:'其他记录',body:'PRIVATE',history:[]}])
      await core.change('ai',()=>({items:[{type:'clip',id:'c',rev:'r',title:'我的收藏',body:'收藏正文',history:[{id:'h',time:2,body:'收藏正文'}],star:false,archived:false}]}))
      window.requests=[]
      window.fetch=async (url,opt)=>{
        if(url!==conn.url) throw Error('unexpected endpoint')
        const body=JSON.parse(opt.body)
        requests.push(body)
        const {messages,tools,stream}=body
        let content=tools?'已核对':'研究结论 [2]'
        if(window.probing)content=messages.length===7?'55000-55000':'55000'
        if(messages[0].content?.startsWith?.('从以下资料提取'))content=JSON.stringify({tasks:['跟进','跟进']})
        const tool=(id,name,args)=>({type:'function',id,function:{name,arguments:JSON.stringify(args)}})
        const calls=!window.probing&&tools?(messages.length===2?[tool('live','readVisual',{source:2,observation:1,image:1})]:null):window.probing&&tools&&messages.length===4?[tool('b','read_card',{card:window.card??55000})]:
          tools&&messages.length<3?(window.probing?[tool('a','read_sample',{})]:
            [tool('a','readPage',{source:2}),tool('b','readLibraryItem',{source:3})]):null
        if(stream){
          const data='data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\\n\\ndata: [DONE]\\n\\n'
          return new Response(data,{headers:{'Content-Type':'text/event-stream'}})
        }
        return Response.json({choices:[{message:{role:'assistant',content:calls?null:content,tool_calls:calls||undefined},finish_reason:calls?'tool_calls':'stop'}]})
      }
      window.probing=true
      window.savedRandom=Math.random
      Math.random=()=>0.5
      const panel=document.createElement('dialog')
      document.body.append(panel)
      panel.id='test-model'
      panel.showModal()
      await (await import('./ai-client.js')).models(panel)
    }""")
    p.once('dialog',lambda dialog:dialog.accept())
    p.locator('#test-model [data-cap]').click()
    expect(p.locator('#test-model [role=status]')).to_contain_text('看图后调用工具 通过 · 流式 通过')
    assert p.evaluate("""requests[3].tools[0].function.name==='read_card' &&
        requests[3].messages[3].content[1].type==='image_url' &&
        requests[4].messages[5].tool_call_id==='b' && requests[4].messages[6].content[1].type==='image_url'""")
    assert p.evaluate("requests.length===5 && !JSON.stringify(requests).includes('PRIVATE')")
    p.evaluate("()=>{requests.length=0;window.card=12345}")
    p.once('dialog',lambda dialog:dialog.accept())
    p.locator('#test-model [data-cap]').click()
    expect(p.locator('#test-model [role=status]')).to_contain_text('看图后调用工具 失败')
    assert p.evaluate("requests.length===4")
    p.evaluate("()=>{requests.length=0;delete window.card}")
    p.once('dialog',lambda dialog:dialog.accept())
    p.locator('#test-model [data-cap]').click()
    expect(p.locator('#test-model [role=status]')).to_contain_text('看图后调用工具 通过')
    p.evaluate("()=>{Math.random=savedRandom;window.probing=false;document.querySelector('#test-model').remove()}")
    p.evaluate("""async () => {
      requests.length=0
      const {analyze}=await import('./analysis.js')
      const tabs=await chrome.tabs.query({url:'https://fixture.invalid/*'})
      window.drawer=await analyze(tabs,'总结')
    }""")
    box=p.locator('.analysis-drawer')
    expect(box.locator('[data-send]')).to_be_enabled()
    expect(box.locator('[data-images]')).to_have_value('auto')
    expect(box.locator('.references summary').first).to_contain_text('候选图片 2 张')
    assert box.locator('[data-add-image]').count()==0
    box.locator('.references > summary').click()
    expect(box.get_by_role('button',name='选择本地图片')).to_have_count(2)
    expect(box.get_by_role('button',name='去网页截图')).to_have_count(2)
    for theme, width in [('light',1366),('dark',420)]:
        p.evaluate("t=>document.documentElement.dataset.theme=t",theme)
        p.set_viewport_size({'width':width,'height':768})
        assert box.locator('.image-info').first.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    p.set_viewport_size({'width':1366,'height':768})
    expect(box.locator('.sources img')).to_have_count(0)
    assert p.evaluate('requests.length')==0
    box.locator('[data-images]').select_option('text')
    expect(box.locator('.references summary').first).not_to_contain_text('候选图片')
    box.locator('[data-send]').click()
    expect(box.locator('.markdown')).to_contain_text('研究结论')
    assert p.evaluate('requests.length')==1
    box.locator('[aria-label="移除资料 1"]').click()
    box.locator('[data-sources]').click()
    picker=p.locator('.source-picker')
    picker.get_by_text('我的笔记',exact=False).first.click()
    picker.locator('[data-type=clip]').click()
    picker.locator('.ai-source input').check()
    expect(picker.locator('[data-count]')).to_contain_text('3 项')
    expect(picker.locator('.ai-source small')).to_contain_text('收藏正文')
    picker.locator('.primary').click()
    expect(box.locator('.source-index')).to_have_text(['2','3','4'])
    for page in pages:
        page.evaluate("""()=>{
          const canvas=document.querySelector('canvas')
          const figure=document.createElement('figure')
          canvas.replaceWith(figure)
          figure.append('动态演示',canvas)
        }""")
    box.locator('[data-images]').select_option('auto')
    box.locator('[aria-label=分析要求]').fill('比较资料')
    box.locator('[data-send]').click()
    expect(box.locator('.turns .markdown').nth(1)).to_contain_text('研究结论')
    body=p.evaluate('JSON.stringify(requests.slice(1))')
    assert 'PRIVATE' not in body and '研究结论' not in body
    assert '重要笔记' in body and '收藏正文' in body and body.count('"type":"image_url"')==2
    expect(box.locator('.sources img')).to_have_count(1)
    expect(box.locator('.turns section').last).to_contain_text('本轮已发送 1 张图片')
    assert p.evaluate('requests.length')==4
    assert p.evaluate('''requests[1].tools.every(t=>JSON.stringify(t.function.parameters.properties.source.enum)==='[2]') &&
        !JSON.stringify(requests[1]).includes('重要笔记') && JSON.stringify(requests[3]).includes('重要笔记')''')
    box.get_by_text('总结对话到工作台',exact=True).click()
    p.locator('form.ai [name=note]').check()
    p.locator('form.ai [type=submit]').click()
    expect(box.get_by_text('已保存研究成果')).to_be_visible()
    assert p.evaluate("async()=> (await core.get('ai')).items[0].body.includes('[2] 网页')")
    assert p.evaluate("async()=> !(await core.get('notes'))[0].body.includes('data:image')")
    box.locator('.latest-actions').get_by_text('提取待办',exact=True).click()
    p.locator('.ai-endpoint button').first.click()
    expect(p.locator('form.ai [name=lines]')).to_have_value('跟进')
    p.locator('form.ai [type=submit]').click()
    p.wait_for_function("async()=> (await core.get('tasks'))?.length===1")
    p.evaluate("async()=>await core.change('notes',list=>list.map(n=>({...n,deleted:true})))")
    before=p.evaluate('requests.length')
    box.locator('[aria-label=分析要求]').fill('追问')
    box.locator('[data-send]').click()
    expect(box.locator('[data-error]')).to_contain_text('资料已修改')
    assert p.evaluate('requests.length')==before
    p.evaluate("""async()=>{
      drawer.close()
      const host=document.createElement('div')
      host.id='sandbox'
      document.body.prepend(host)
      const {mountAI}=await import('./ai.js')
      await mountAI(host)
    }""")
    p.locator('#sandbox [data-joint]').click()
    p.locator('.source-picker .ai-source input').first.check()
    p.locator('.source-picker .primary').click()
    expect(box.locator('.source-index')).to_have_count(1)
    for w,h in [(1366,768),(1920,1080),(500,640)]:
        p.set_viewport_size({'width':w,'height':h})
        assert p.evaluate("""()=>{const b=document.querySelector('.analysis-drawer'), r=b.querySelector('.analysis-footer').getBoundingClientRect();return b.scrollWidth<=b.clientWidth+2&&r.bottom<=innerHeight+1}""")
    p.evaluate("document.querySelector('.analysis-drawer').close()")
    with p.expect_download() as export:
        p.evaluate("async()=>await (await import('./backup.js')).exportAll()")
    backup=export.value.path().read_text(encoding='utf8')
    assert 'modelKeys' not in backup and 'cap:' not in backup
    p.evaluate("""async text=>{
        await core.change('tasks',()=>[])
        await (await import('./backup.js')).restore(new Blob([text]))
    }""",backup)
    with p.expect_navigation():
        p.get_by_text('确认替换',exact=True).click()
    assert p.evaluate("async()=> (await (await import('./core.js')).get('tasks'))[0].title==='跟进'")
    assert not errors,errors
    print(channel, browser.browser.version, '联合分析、能力测试、引用、图片、纪要、失效拦截与工作台验证通过')

if __name__=='__main__':
    with sync_playwright() as pw,tempfile.TemporaryDirectory() as d:
        ext=shutil.copytree(Path(__file__).resolve().parents[1]/'extension',Path(d)/'ext')
        mf=ext/'manifest.json'
        mf.write_text(json.dumps({**json.loads(mf.read_text(encoding='utf8')),'host_permissions':['https://fixture.invalid/*']}))
        channel=sys.argv[1] if len(sys.argv)>1 else 'chromium'
        c=pw.chromium.launch_persistent_context(Path(d)/'profile',channel=channel,headless=True,
            args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
        try:run(c,channel)
        finally:c.close()
