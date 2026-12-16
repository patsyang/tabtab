"""用临时扩展验证笔记读写、表格与资料多选。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
import json, shutil

with TemporaryDirectory() as d, sync_playwright() as pw:
    ext = shutil.copytree(Path(__file__).resolve().parents[1]/'extension', Path(d)/'ext',
                          ignore=shutil.ignore_patterns('config.local.js'))
    c = pw.chromium.launch_persistent_context(Path(d)/'profile', channel='chromium', headless=True,
        args=['--disable-extensions-except='+str(ext), '--load-extension='+str(ext)])
    try:
        w = c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
        p = c.new_page()
        p.goto(w.url.replace('background.js', 'index.html'))
        p.evaluate("async()=>await (await import('./journal.js')).notes()")
        expect(p.locator('#body')).to_be_editable()
        expect(p.locator('#note-group')).to_have_value('')
        p.once('dialog', lambda dialog: dialog.accept('项目'))
        p.select_option('#note-group', label='＋ 新建分组')
        expect(p.locator('#entries button')).to_have_count(0)
        p.fill('#body','第一篇')
        expect(p.locator('#entries button')).to_have_count(1)
        p.keyboard.press('Escape')
        p.evaluate("async()=>await (await import('./journal.js')).notes()")
        expect(p.locator('#note-group')).to_have_value('项目')
        with p.expect_download() as download:
            p.evaluate("async()=>await (await import('./backup.js')).exportAll()")
        assert json.loads(download.value.path().read_text(encoding='utf8'))['data']['notes'][0]['group'] == '项目'
        p.select_option('#note-group', value='')
        expect(p.locator('#entries .group-name')).to_have_count(0)
        expect(p.locator('#state')).to_contain_text('已保存')
        p.keyboard.press('Escape')
        table = '| 判断维度 | 信息 |\n|---|---|\n| 谁 | 用户 |'
        p.evaluate("""async body=>{
          await (await import('./core.js')).change('notes',()=>['总结'.repeat(48),'Prompt'].map((title,i)=>
            ({title,body,id:'note'+i,updated:2-i,rev:1,history:[]})))
          await (await import('./journal.js')).notes()
        }""", table)
        expect(p.locator('#body')).to_be_hidden()
        assert p.locator('dialog.notebook').bounding_box()['width'] > 1000
        expect(p.locator('.notebook td').first).to_have_css('border-top-width','1px')
        p.click('#preview')
        p.fill('#body', '# 已修改')
        expect(p.locator('#state')).to_contain_text('已保存')
        p.click('#preview')
        expect(p.locator('.notebook h1')).to_have_text('已修改')
        p.click('#history')
        p.click('dialog details summary')
        p.click('button[data-index="0"]')
        expect(p.locator('.notebook table')).to_be_visible()
        expect(p.locator('#state')).to_contain_text('已保存')
        p.click('#new')
        expect(p.locator('#body')).to_be_editable()
        p.locator('#entries button').last.click()
        expect(p.locator('.notebook table')).to_be_visible()
        p.click('#delete')
        expect(p.locator('#entries button')).to_have_count(1)
        p.click('#trash')
        expect(p.locator('#preview')).to_be_hidden()
        expect(p.locator('.notebook table')).to_be_visible()
        p.click('#delete')
        expect(p.locator('#entries button')).to_have_count(0)
        p.keyboard.press('Escape')
        p.evaluate("""async()=>{const host=document.createElement('div')
          await (await import('./core.js')).change('ai',()=>({items:[{type:'clip',id:'c',rev:'r',title:'收藏',
            body:'## 收藏正文',history:[{id:'h',time:2,body:'## 收藏正文'}],star:false,archived:false}]}))
          document.body.prepend(host)
          await (await import('./ai.js')).mountAI(host)}""")
        boxes = p.locator('.ai-source input[type=checkbox]')
        expect(boxes).to_have_count(3)
        p.fill('[aria-label="问题"]','保留草稿')
        p.locator('.ai-source button').first.click()
        expect(p.locator('.reference-preview table')).to_be_visible()
        p.keyboard.press('Escape')
        expect(boxes.first).not_to_be_checked()
        for box in boxes.all():
            rect = box.bounding_box()
            assert rect['width'] == rect['height'] >= 14
            box.check()
        p.locator('.ai-source button small').last.click()
        expect(p.locator('.reference-preview article h2')).to_have_text('收藏正文')
        p.click('.reference-preview .close')
        expect(p.locator('.ai-source input:checked')).to_have_count(3)
        expect(p.locator('[aria-label="问题"]')).to_have_value('保留草稿')
        print('笔记预览、表格、编辑、恢复、回收站和资料多选通过')
    finally:
        c.close()
