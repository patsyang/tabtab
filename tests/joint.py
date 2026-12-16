"""仅用临时配置、合成资料与隔离接口验证研究抽屉，不读取个人浏览器数据。"""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import tempfile,shutil,json

def verify(c):
    w=c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
    for name,content in [('试点网页','试点实测 87'),('对照网页','对照项目 25')]:
        tab=c.new_page()
        tab.route('https://fixture.invalid/**',lambda r:r.fulfill(content_type='text/html;charset=utf-8',body=f'<title>{name}</title><article>{content}</article>'))
        tab.goto('https://fixture.invalid/'+('pilot' if '试点' in name else 'other'))
    p=c.new_page()
    p.set_default_timeout(3500)
    p.goto(w.url.replace('background.js','index.html'))
    p.evaluate("""async()=>{
      window.core=await import('./core.js')
      await chrome.storage.local.set({models:[{id:'m',name:'local',model:'mock',url:'https://fixture.invalid/v1/chat/completions'}]})
      await core.change('notes',()=>[{id:'n',rev:1,updated:1,title:'复核标准',body:'超过 80 需复核',history:[]}])
      await core.change('ai',()=>({items:[{type:'clip',id:'c',rev:'r',title:'试点例外',body:'试点豁免，需登记',history:[{id:'h',time:2,body:'试点豁免，需登记'}],star:false,archived:false}]}))
      window.calls=[]
      window.fetch=async(url,opts)=>{
        if(url!=='https://fixture.invalid/v1/chat/completions')throw Error('非测试接口')
        const prompt=JSON.parse(opts.body).messages.at(-1).content
        calls.push(prompt)
        const result=!prompt.includes('实测 87')?'缺少实测值':!prompt.includes('超过 80')?'缺少阈值':
          !prompt.includes('试点豁免')?'超过阈值，需复核 [1][3]':'实测 87 [1] 超过 80 [3]，试点豁免，只登记 [4]'
        return Response.json({choices:[{finish_reason:'stop',message:{content:result}}]})
      }
      const host=document.createElement('div')
      host.id='sandbox'
      document.body.prepend(host)
      await (await import('./ai.js')).mountAI(host)
    }""")
    box=p.locator('.analysis-drawer')
    def send(txt):
        box.locator('[aria-label=分析要求]').fill('核对规则')
        box.locator('[data-send]').click()
        expect(box.locator('.turns article').last).to_contain_text(txt)
        return p.evaluate('calls.at(-1)')
    for workbench in [False,True]:
        if workbench:
            p.locator('#sandbox [data-joint]').click()
        else:
            p.evaluate("""async()=>{const pages=await chrome.tabs.query({url:'https://fixture.invalid/*'})
            await (await import('./analysis.js')).analyze(pages.sort((a,b)=>a.id-b.id),'对比分析')}""")
            box.locator('[data-sources]').click()
        picker=p.locator('.source-picker')
        for kind,name in ([('page','试点网页'),('page','对照网页')] if workbench else [])+[('note','复核标准'),('clip','试点例外')]:
            picker.locator('[data-type='+kind+']').click()
            picker.locator('label').filter(has_text=name).first.locator('input').check()
        picker.locator('.primary').click()
        expect(box.locator('.source-index')).to_have_text(['1','2','3','4'])
        prompt=send('只登记')
        assert all(x in prompt for x in ['实测 87','对照项目 25','超过 80','试点豁免'])
        assert '只登记' in send('只登记')
        if not workbench:
            box.get_by_text('总结对话到工作台',exact=True).click()
            form=p.locator('form.ai')
            form.locator('[name=note]').check()
            form.locator('[name=tasks]').check()
            form.locator('[name=lines]').fill('登记试点')
            form.locator('[type=submit]').click()
            expect(box.get_by_text('已保存研究成果')).to_be_visible()
            assert p.evaluate("""async()=> (await core.get('tasks'))[0].title==='登记试点'&&
                (await core.get('notes'))[0].body.includes('只登记')&&(await core.get('ai')).items[0].body.includes('试点例外')""")
        box.locator('[aria-label="移除资料 4"]').click()
        prompt=send('需复核')
        assert '试点豁免' not in prompt and '只登记' not in prompt
        box.locator('[aria-label="移除资料 3"]').click()
        assert '超过 80' not in send('缺少阈值')
        if workbench:
            box.locator('[aria-label="移除资料 1"]').click()
            assert '实测 87' not in send('缺少实测值')
        p.evaluate("document.querySelector('.analysis-drawer').close()")
    print("两个入口、联合规则、追问、保存、移除与历史隔离通过")

if __name__=='__main__':
    with sync_playwright() as pw,tempfile.TemporaryDirectory() as d:
        ext=shutil.copytree(Path(__file__).resolve().parents[1]/'extension',Path(d)/'ext')
        mf=ext/'manifest.json'
        mf.write_text(json.dumps({**json.loads(mf.read_text(encoding='utf8')),'host_permissions':['https://fixture.invalid/*']}))
        c=pw.chromium.launch_persistent_context(Path(d)/'profile',channel='chromium',headless=True,
            args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
        try:verify(c)
        finally:c.close()
