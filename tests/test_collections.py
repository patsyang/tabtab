"""在隔离的 Chromium 扩展中验证 AI 收藏。"""
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
from playwright.sync_api import sync_playwright, expect


def test_collections():
    with TemporaryDirectory() as d, sync_playwright() as pw:
        ext = shutil.copytree(Path(__file__).resolve().parents[1]/'extension', Path(d)/'ext',
                              ignore=shutil.ignore_patterns('config.local.js'))
        c = pw.chromium.launch_persistent_context(Path(d)/'profile', channel='chromium', headless=True,
            args=['--disable-extensions-except='+str(ext), '--load-extension='+str(ext)])
        try:
            w = c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
            url = w.url.replace('background.js','index.html')
            p = c.new_page()
            p.set_default_timeout(5000)
            errors = []
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.goto(url)
            p.click('#top [data-view=ai]')
            p.get_by_text('AI 收藏', exact=True).click()
            panel = p.locator('.ai-editor')
            expect(panel).to_contain_text('暂无收藏')
            p.get_by_text('新增收藏', exact=True).click()
            expect(panel.locator('[data-link]')).to_be_hidden()
            p.fill('[name=title]', '研究记录')
            original = '# 标题\n\n|项目|说明|\n|---|---|\n|A|说明|\n\n```mermaid\nflowchart LR\n A --> B\n```'
            p.fill('[name=body]', original)
            p.locator('[data-save]').evaluate('b=>{ b.click(); b.click() }')
            expect(panel.locator('article table')).to_be_visible()
            expect(panel.locator('.diagram img').first).to_be_visible()
            for theme in ('light','dark'):
                p.evaluate('t=>document.documentElement.dataset.theme=t', theme)
                for width, height in [(1920,1080),(1440,900),(1366,768),(1280,720),(720,520)]:
                    p.set_viewport_size(dict(width=width,height=height))
                    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    if width > 760:
                        rect = panel.locator('.ai-toolbar').bounding_box()
                        assert rect['y'] + rect['height'] <= height
            p.set_viewport_size(dict(width=1280,height=720))
            expect(p.locator('.library-items button')).to_have_count(1)
            panel.get_by_text('编辑', exact=True).click()
            p.fill('[name=body]', '新内容')
            p.fill('[aria-label="搜索 AI 资料"]', '无匹配')
            expect(panel.locator('[name=body]')).to_have_value('新内容')
            p.click('[data-save]')
            expect(panel.locator('article')).to_have_text('新内容')
            panel.locator('.ai-history summary').click()
            panel.get_by_text('使用先前版本').click()
            expect(panel.locator('[name=body]')).to_have_value(original)
            p.once('dialog',lambda dialog:dialog.accept())
            panel.get_by_text('取消', exact=True).click()
            expect(panel.locator('article')).to_have_text('新内容')
            p.click('.library-star')
            expect(p.locator('.library-items strong')).to_contain_text('★')
            p.click('[data-archive]')
            expect(panel).to_contain_text('暂无')
            p.locator('.library-filters button').last.click()
            expect(panel.locator('[data-ask]')).to_have_count(0)
            p.click('[data-archive]')
            p.locator('.library-filters button').first.click()
            expect(panel.locator('article')).to_have_text('新内容')
            p.evaluate("""async()=>{
              const {change,get}=await import('./core.js')
              const [clip]=(await get('ai')).items
              await change('notes',()=>[{id:clip.id,body:'笔记',title:'同号笔记',rev:1,updated:1,history:[]}])
            }""")
            p.click('[data-ask]')
            expect(p.locator('.ai-source:has(:checked)')).to_have_count(1)
            expect(p.locator('.ai-source:has(:checked)')).to_contain_text('研究记录')
            p.evaluate("chrome.storage.session.set({draft:{title:'摘录',body:'网页原文',url:'https://example.org/'}})")
            p.goto(url+'#draft')
            p.reload()
            expect(panel.locator('[name=body]')).to_have_value('网页原文')
            p.once('dialog',lambda dialog:dialog.dismiss())
            p.get_by_text('工具导航', exact=True).click()
            expect(panel.locator('[name=body]')).to_have_value('网页原文')
            p.click('[data-save]')
            expect(panel.locator('article')).to_have_text('网页原文')
            panel.locator('.ai-actions summary').click()
            panel.locator('[aria-label="对比收藏"]').select_option('0')
            expect(panel.locator('.ai-pair')).to_contain_text('新内容')
            panel.get_by_text('编辑', exact=True).click()
            panel.locator('summary').first.click()
            p.select_option('[data-link]', '0,0')
            p.fill('[name=note]', '批注内容')
            p.click('[data-save]')
            expect(panel.locator('dd').last).to_have_text('批注内容')
            p.locator('.ai-tabs button').nth(1).click()
            p.locator('.ai-actions summary').filter(has_text='关联结果').click()
            p.click('[data-related]')
            expect(panel.locator('article')).to_have_text('网页原文')
            panel.get_by_text('编辑', exact=True).click()
            p.fill('[name=body]', '冲突草稿')
            peer = c.new_page()
            peer.goto(url)
            peer.evaluate("""async()=>{
              const {get}=await import('./core.js')
              const {writeItem}=await import('./ai-library.js')
              await writeItem({... (await get('ai')).items[0],body:'其他页面修改'})
            }""")
            peer.close()
            p.click('[data-save]')
            expect(p.locator('#notice')).to_contain_text('内容已变化')
            expect(panel.locator('[name=body]')).to_have_value('冲突草稿')
            p.click('[data-fork]')
            expect(panel.locator('article')).to_have_text('冲突草稿')
            expect(p.locator('.library-items button')).to_have_count(3)
            with p.expect_download() as download:
                p.click('[data-md]')
            assert '冲突草稿' in download.value.path().read_text(encoding='utf8')
            p.locator('.library-items button').nth(1).click()
            expect(panel.locator('article')).to_have_text('其他页面修改')
            p.evaluate("""async()=>{const host=document.createElement('div')
              document.body.append(host)
              await (await import('./ai.js')).mountAI(host,null,true)
              host.id='embedded'}""")
            p.locator('#embedded summary').filter(has_text='关联结果').click()
            p.locator('#embedded [data-related]').first.click()
            expect(p.locator('#embedded article')).to_be_visible()
            expect(p.locator('#embedded [data-ask]')).to_have_count(0)
            with p.expect_download() as backup:
                p.evaluate("async()=>await (await import('./backup.js')).exportAll()")
            p.evaluate("""async text=>{
              await (await import('./core.js')).change('ai',()=>({items:[]}))
              await (await import('./backup.js')).restore(new Blob([text]))
            }""", backup.value.path().read_text(encoding='utf8'))
            with p.expect_navigation():
                p.get_by_text('确认替换', exact=True).click()
            restored = p.evaluate("async()=> (await (await import('./core.js')).get('ai')).items")
            assert len(restored) == 3 and restored[0]['note'] == '批注内容'
            assert restored[0]['link'] and restored[0]['promptId']
            assert not errors, errors
        finally:
            c.close()


if __name__ == '__main__':
    test_collections()
    print('AI 收藏专项验证通过')
