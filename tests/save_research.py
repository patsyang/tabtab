"""使用隔离的 Chromium 配置测试真实扩展弹窗与 IndexedDB，不调用模型。"""

from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


def check(page):
    page.set_default_timeout(3000)
    page.evaluate("""async () => {
      window.core = await import('./core.js');
      window.library = await import('./ai-library.js');
      const { reviewResults } = await import('./research-save.js');
      window.start = (initial, verify) => {
        window.aborter = new AbortController();
        window.result = reviewResults({
          initial, verify, signal: aborter.signal, title: '纪要', model: '测试模型',
          body: initial === 'tasks' ? '核实\\n核实\\n 回访 ' : '综合 [2]',
          answer: '源回答', snapshot: initial === 'tasks' ? '测试快照' : '',
          refs: [{ number: 2, kind: 'web', title: '网页', url: 'https://example.org/' }],
          transcript: '本次讨论',
        });
      };
      window.counts = async () => [
        (await core.get('notes'))?.length ?? 0,
        (await core.get('ai'))?.items.length ?? 0,
        (await core.get('tasks'))?.length ?? 0,
      ];
    }""")
    form = page.locator('dialog form.ai')
    submit = form.locator('[type=submit]')
    page.evaluate("start('note', () => false)")
    submit.click()
    form.get_by_text("保存失败", exact=False).wait_for()
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.keyboard.press("Escape")
    assert form.is_visible()
    page.once("dialog", lambda dialog: dialog.accept())
    page.keyboard.press("Escape")
    assert not page.evaluate("result")
    assert page.evaluate("counts()") == [0, 0, 0]

    page.evaluate("""async () => {
      await new Promise(held => core.lock(() => new Promise(release => {
        window.release = release;
        held();
      })));
      start('clip');
    }""")
    submit.click()
    page.evaluate("aborter.abort()")
    assert not page.evaluate("result")
    page.evaluate("async () => { release(); await core.lock(() => {}); }")
    assert page.evaluate("counts()") == [0, 0, 0]

    page.set_viewport_size({'width': 400, 'height': 560})
    page.evaluate("document.documentElement.dataset.theme = 'dark'")
    page.evaluate("start('digest')")
    form.locator('[name=note]').check()
    form.locator('[name=tasks]').check()
    form.locator('[name=lines]').fill("核实\n 核实")
    warning = form.locator('[data-citation-warning]')
    form.locator('[name=content]').fill("错误引用 [1] 和正确引用 [2]")
    assert warning.is_visible() and '[1]' in warning.text_content() and '[2]' not in warning.text_content()
    form.locator('[name=content]').fill("已修改 [2]")
    assert warning.is_hidden()
    assert submit.evaluate("""button => {
      const box = button.closest('dialog');
      return button.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom
        && box.scrollWidth === box.clientWidth;
    }""")
    # 模拟待办写入失败，已排队的笔记与收藏也不能提交。
    page.evaluate("""() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, key) {
        if (key === 'tasks') {
          IDBObjectStore.prototype.put = put;
          throw Error('测试回滚');
        }
        return put.call(this, value, key);
      };
    }""")
    submit.click()
    form.get_by_text("测试回滚", exact=False).wait_for()
    assert page.evaluate("counts()") == [0, 0, 0]
    submit.evaluate("button => { button.click(); button.click(); }")
    assert page.evaluate("result")
    assert page.evaluate("counts()") == [1, 1, 1]
    assert page.evaluate("""async () => {
      const ai = await core.get('ai');
      const [note] = await core.get('notes');
      return library.validateAI(ai) && ai.items[0].body === note.body
        && ai.items[0].note === '本次讨论' && note.body.startsWith('已修改 [2]')
        && note.body.includes('[2] 网页') && note.body.includes('https://example.org/');
    }""")
    page.evaluate("start('tasks')")
    assert not form.locator('[name=heading]').is_visible()
    assert form.locator('[name=lines]').input_value() == '核实\n回访'
    form.locator('[name=note]').check()
    form.locator('[name=clip]').check()
    assert form.locator('[name=content]').input_value() == '源回答'
    submit.click()
    assert page.evaluate("result")
    assert page.evaluate("counts()") == [2, 2, 2]
    assert page.evaluate("""async () =>
      (await core.get('ai')).items[0].snapshot === '测试快照'
      && (await core.get('notes'))[0].body.endsWith('测试快照')
    """)
    page.evaluate("start('note')")
    form.locator('[name=content]').fill("保留引用 [资料 9]")
    assert warning.is_visible()
    submit.click()
    assert page.evaluate("result")
    assert page.evaluate("counts()") == [3, 2, 2]


if __name__ == '__main__':
    extension = Path(__file__).resolve().parents[1] / 'extension'
    with sync_playwright() as pw, TemporaryDirectory() as profile:
        browser = pw.chromium.launch_persistent_context(
            profile, channel='chromium', headless=True,
            args=[f'--disable-extensions-except={extension}', f'--load-extension={extension}'],
        )
        try:
            worker = browser.service_workers[0] if browser.service_workers else browser.wait_for_event('serviceworker')
            page = browser.new_page()
            page.goto(worker.url.replace('background.js', 'index.html'))
            check(page)
            print('研究成果保存测试通过')
        finally:
            browser.close()
