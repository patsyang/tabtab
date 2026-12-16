"""在临时 MV3 配置验证图形、源码、复制与错误回退。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
import shutil,sys
diagram="""flowchart TB
 A["用户或企业智能体"]
 B["Claude / Copilot / GPT / Gemini<br/>Grok Bot / 自定义智能体 / BigID 界面"]
 C["AgentIQ 智能体自动化层<br/>任务编排、风险研判、工作流、持续运行"]
 D["BigID API 与安全 MCP 层<br/>身份认证、RBAC、权限控制、审计"]
 E["BigID 数据与 AI 上下文<br/>数据发现、分类、访问关系、活动、策略"]
 F["外部业务数据<br/>组织架构、HR、工单、威胁情报"]
 G["企业数据环境<br/>云、SaaS、本地系统、数据库、文件"]
 H["执行与交付<br/>整改、审批、通知、工单、报告、仪表盘"]
 A --> B
 B --> C
 C --> D
 D --> E
 G --> E
 F --> C
 D --> H
 H -.持续监控与反馈.-> C"""
with sync_playwright() as pw,TemporaryDirectory() as d:
    ext=shutil.copytree(Path(__file__).resolve().parents[1]/'extension',Path(d)/'ext')
    c=pw.chromium.launch_persistent_context(Path(d)/'profile',channel=sys.argv[1] if len(sys.argv)>1 else 'chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
    try:
        w=c.service_workers[0] if c.service_workers else c.wait_for_event('serviceworker')
        p=c.new_page()
        p.set_default_timeout(4000)
        p.on('pageerror',lambda e:print(str(e)[:150]))
        p.goto(w.url.replace('background.js','index.html'))
        assert p.locator('.diagram-engine').count()==0
        p.evaluate("theme=>document.documentElement.dataset.theme=theme","dark" if len(sys.argv)>2 else "light")
        p.evaluate("""async()=>{
          Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.copied=s}})
          await (await import('./journal.js')).notes()
        }""")
        p.fill('#body','```mermaid\n'+diagram+'\n```\n\n```js\nhello\n```\n\n```mermaid\nbad syntax\n```')
        p.click('#preview')
        chart=p.locator('.diagram').first
        expect(chart.locator('img')).to_be_visible(timeout=4000)
        assert chart.locator('img').evaluate('i=>i.naturalWidth>100 && i.naturalHeight>200')
        assert chart.locator('img').evaluate("""img=>{
            const svg=new DOMParser().parseFromString(decodeURIComponent(img.src.split(',')[1]),'image/svg+xml');
            return svg.documentElement.textContent.includes('持续监控与反馈') &&
                svg.querySelectorAll('.flowchart-link').length===8;
        }""")
        chart.locator('img').click()
        expect(p.locator('.diagram-full img')).to_be_visible()
        p.keyboard.press('Escape')
        chart.get_by_text('源码',exact=True).click()
        expect(chart.locator('pre')).to_be_visible()
        chart.get_by_text('复制源码',exact=True).click()
        assert p.evaluate('window.copied')==diagram
        chart.get_by_text('图表',exact=True).click()
        expect(chart.locator('img')).to_be_visible()
        expect(p.locator('.diagram').last.locator('pre')).to_be_visible()
        expect(p.locator('code.language-js')).to_have_text('hello')
        def preview(text):
            p.click('#preview')
            p.fill('#body','```mermaid\n'+text+'\n```')
            p.click('#preview')
        preview('gantt\n title 计划\n 任务 :2026-01-01, 2d')
        expect(chart.locator('pre')).to_be_visible()
        expect(chart.locator('small')).to_contain_text('不支持')
        chart.get_by_text('复制源码',exact=True).click()
        assert p.evaluate("window.copied.startsWith('gantt')")
        for item in ['sequenceDiagram\n A->>B: hello','classDiagram\n A --> B',
                     'stateDiagram-v2\n [*] --> Ready','erDiagram\n USER ||--o{ ORDER : places','pie\n "A" : 1\n "B" : 2']:
            preview(item)
            expect(chart.locator('img')).to_be_visible()
            assert chart.locator('img').evaluate('img=>img.naturalWidth>0 && img.naturalHeight>0')
        print('六种图型、反馈回路、放大、源码复制和不支持图型回退验证通过')
    finally:c.close()
