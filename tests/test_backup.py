"""隔离验证设置页的完整恢复、合并导入与只读导出。"""
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect


def test_backup():
    with TemporaryDirectory() as d, sync_playwright() as pw:
        ext = shutil.copytree(Path(__file__).resolve().parents[1]/'extension', Path(d)/'ext',
                              ignore=shutil.ignore_patterns('config.local.js'))
        c = pw.chromium.launch_persistent_context(Path(d)/'profile', channel='chromium', headless=True,
            args=['--disable-extensions-except='+str(ext), '--load-extension='+str(ext)])
        try:
            worker = c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
            p = c.new_page()
            p.set_default_timeout(5000)
            url = worker.url.replace('background.js', 'index.html')
            errors = []
            p.on('pageerror', lambda e: errors.append(str(e)))

            def get(key):
                return p.evaluate("async k=>(await import('./core.js')).get(k)", key)

            def export(selector):
                with p.expect_download() as out:
                    p.click(selector)
                return json.loads(out.value.path().read_text(encoding='utf8'))

            def upload(selector, data):
                p.set_input_files(selector, dict(name='test.json', mimeType='application/json',
                                                  buffer=json.dumps(data).encode()))

            def replace():
                with p.expect_navigation():
                    p.get_by_text('确认替换', exact=True).click()
                p.wait_for_selector('#top [data-view=settings]')
                p.click('#top [data-view=settings]')
                p.wait_for_selector('#export')

            # 首次从摘录进入，未初始化桌面。模拟用户重新手动添加过一个旧预设。
            worker.evaluate("chrome.storage.session.set({draft:{title:'摘录',body:'测试'}})")
            p.goto(url+'#draft')
            p.wait_for_selector('.clip-editor [name=body]')
            p.once('dialog', lambda dialog: dialog.accept())
            p.click('#top [data-view=settings]')
            assert not get('desktopV2')
            old = export('#export')
            old['data']['desktop'] = [dict(id='site', title='Figma', url='https://www.figma.com/')]
            expect(p.locator('#undo')).to_be_hidden()
            upload('#backup', old)
            replace()
            assert get('desktop') == old['data']['desktop'], '首次从摘录入口恢复丢失桌面图标'
            expect(p.locator('#undo')).to_be_visible()
            p.click('#undo')
            replace()
            assert get('desktop') == []
            p.evaluate("""async()=>{
              const {writeBatch}=await import('./core.js')
              const {writeItem}=await import('./ai-library.js')
              await writeItem({type:'prompt',title:'提示词',body:'分析'})
              await writeItem({type:'clip',title:'收藏',body:'正文',archived:true})
              await writeBatch({notes:[{id:'n',rev:1,updated:1,title:'旧笔记',body:'内容',
                deleted:true,group:'项目',history:[{title:'旧版',body:'原文',updated:0}]}]})
              await chrome.storage.local.set({modelKeys:[{key:'synthetic-only'}]})
            }""")
            full = export('#export')
            assert 'synthetic-only' not in json.dumps(full)
            assert export('#export-notes') == get('notes')
            library = export('#export-ai')
            assert library == dict(format='TabTab-AI', items=get('ai')['items'])
            upload('#backup', library)
            expect(p.locator('#notice')).to_contain_text('格式')
            upload('#ai-file', full)
            expect(p.locator('#notice')).to_contain_text('导入失败')
            library['items'][0]['title'] = '不覆盖'
            library['items'].append(dict(library['items'][1], id='extra'))
            p.once('dialog', lambda dialog: dialog.dismiss())
            upload('#ai-file', library)
            assert get('ai') == full['data']['ai']
            for added, skipped in [(1,2),(0,3)]:
                p.once('dialog', lambda dialog: dialog.accept())
                upload('#ai-file', library)
                expect(p.locator('#notice')).to_contain_text(f'已导入 {added} 条，跳过 {skipped} 条')
                assert get('ai')['items'][1:] == full['data']['ai']['items']
            upload('#backup', full)
            replace()
            assert export('#export') == full
            assert p.evaluate("async()=> (await chrome.storage.local.get('modelKeys')).modelKeys") == []
            for theme in ('light', 'dark'):
                p.evaluate('t=>document.documentElement.dataset.theme=t', theme)
                for width,height in [(1920,1080),(1280,720),(620,600)]:
                    p.set_viewport_size(dict(width=width,height=height))
                    assert p.locator('#data-management').evaluate('el=>el.scrollWidth<=el.clientWidth')
            p.set_viewport_size(dict(width=1280,height=720))
            # 模拟完成本地配置写入后，最后一次 IndexedDB 事务失败。
            p.evaluate("""async()=>{
              await chrome.storage.local.set({modelKeys:[{key:'fixture'}]})
              const put=IDBObjectStore.prototype.put
              IDBObjectStore.prototype.put=function(value,key){
                if(key==='previous'){
                  IDBObjectStore.prototype.put=put
                  throw Error('测试写入失败')
                }
                return put.call(this,value,key)
              }
            }""")
            upload('#backup', old)
            p.get_by_text('确认替换',exact=True).click()
            expect(p.locator('#notice')).to_contain_text('恢复失败')
            p.keyboard.press('Escape')
            assert get('pending') is None
            assert export('#export') == full
            assert p.evaluate("async()=> (await chrome.storage.local.get('modelKeys')).modelKeys") == [{'key':'fixture'}]
            # 模拟恢复进程被中断，重启页面时回滚。
            p.evaluate("""async pending=>{
              await (await import('./core.js')).writeBatch({pending,notes:[],ai:{items:[]}})
            }""", full)
            p.reload()
            p.click('#top [data-view=settings]')
            assert get('pending') is None
            assert export('#export') == full
            p.click('#top [data-view=ai]')
            for i in [1,2]:
                p.locator('.ai-tabs button').nth(i).click()
                expect(p.locator('[data-export]')).to_be_visible()
                expect(p.locator('[data-backup], [data-load]')).to_have_count(0)
            p.click('#top [data-view=notes]')
            expect(p.locator('#md')).to_be_visible()
            expect(p.locator('#batch')).to_have_count(0)
            assert not errors, errors
        finally:
            c.close()


if __name__ == '__main__':
    test_backup()
    print('数据管理专项测试通过')
