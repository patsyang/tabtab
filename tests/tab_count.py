"""使用隔离窗口验证标签管理保持可见时的统计。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
import shutil

with sync_playwright() as pw, TemporaryDirectory() as tmp:
    ext = shutil.copytree(Path(__file__).resolve().parents[1]/'extension', Path(tmp)/'extension')
    c = pw.chromium.launch_persistent_context(Path(tmp)/'profile', channel='chromium', headless=True,
        args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    try:
        c.route('https://bigid.com/**', lambda route: route.fulfill(content_type='text/html', body='<title>AgentIQ</title>'))
        worker = c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
        p = c.new_page()
        p.goto(worker.url.replace('background.js','index.html'))
        def add():
            return p.evaluate("""async()=> (await chrome.tabs.create({active:false,url:'https://bigid.com/solutions/agentiq/'})).id""")
        with c.expect_page() as first:
            add()
        first.value.wait_for_load_state()
        p.locator('[data-view=tabs]').click()
        card = p.locator('.domain-card[data-domain-id=domain-bigid-com]')
        badge = card.locator('.open-tabs-badge').first
        expect(badge).to_have_text('1 个标签',timeout=2500)
        second = add()
        expect(badge).to_have_text('2 个标签',timeout=2500)
        expect(card).to_contain_text('1 个重复项')
        expect(card).to_contain_text('关闭全部 2 个')
        p.evaluate("id=>chrome.tabs.update(id,{url:'https://bigid.com/other/'})",second)
        expect(card.locator('.page-chip')).to_have_count(2,timeout=2500)
        p.evaluate("id=>chrome.tabs.remove(id)",second)
        expect(badge).to_have_text('1 个标签',timeout=2500)
        print('重复、跳转和关闭后计数正确')
    finally:
        c.close()

