# 研究会话架构与验收

扩展直接加载原生 ES 模块。测试使用独立临时浏览器配置，不读取个人密钥。Node、Python Playwright 和 web-ext 仅用于验证。

## 职责

- 两个入口打开同一研究抽屉，每个实例独立保存本次选中的资料和历史。工作台的普通资料问答保留预览和双模型对比。
- research-sources 读取网页和本地记录，负责选择与版本核验。research-session 维护稳定编号、历史范围、直接请求和工具阅读的选择。按需导入 research-agent。它只操作本次已批准的摘录和图片，不访问数据库、网页或任意网址。
- ai-client 负责模型协议。research-agent 按需调用 observePage、inspectRegion、正文和图像工具。每轮最多 6 项，总计最多 18 项、5 轮。工具回执之后紧跟图文消息，保留下一轮工具选择。
- web-images 管理会话图片预览与截图。research-live 核验观察版本和授权，observe-page 运行于目标文档，research-focus 负责按需激活、恢复和接管。
- research-save 接受草稿，预览确认后再次核验。沿用本地数据锁、单事务和跨窗口通知。存储格式及备份版本保持不变。

## 设计参考

研读了 [AI SDK 7.1.5](https://github.com/vercel/ai/blob/ai%407.1.5/packages/ai/src/agent/tool-loop-agent.ts) 的终止条件、[Page Agent](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/core/src/PageAgentCore.ts) 的生命周期、[Nanobrowser](https://github.com/nanobrowser/nanobrowser/blob/09ffdf47e53b1f2b35ccc815fbc83c56f266965f/src/agent/loop.ts) 的工具调度、[Obsidian Web Clipper](https://github.com/obsidianmd/obsidian-clipper/blob/048e5ba7d392b580818da71da97f0eb82d1e9207/src/content.ts) 与 [Defuddle](https://github.com/kepano/defuddle/blob/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/src/defuddle.ts) 的资料预处理和去重。运行时没有引入这些包，也没有网关或后端。

## 复跑

在项目根目录执行。单元测试用 Node 24，界面测试需 Python Playwright 与 Chromium。Edge 需本机已安装。

~~~powershell
node --test tests/agent.mjs tests/live.mjs
python -X utf8 tests/joint.py
python -X utf8 tests/research.py
python -X utf8 tests/research.py msedge
python -X utf8 tests/save_research.py
python -X utf8 tests/mermaid_render.py
python -X utf8 tests/mermaid_render.py msedge dark
~~~

仅在更新 Mermaid 时进入 `tools/mermaid`，执行 `npm ci` 和 `npm run build`，再回根目录复跑图表测试。构建产物和许可证位于 `extension/vendor`。打包只包含 `extension` 的内容。

- research.py 复制扩展到临时目录，预授权合成站点，模拟模型，覆盖主动能力测试、跨入口选取、稳定编号、撤销授权、图片、纪要、待办、备份恢复及多种窗口大小。
- save_research.py 检查取消、重复提交、事务回滚、引用提示和预览。
- 可选联网回归用 python -X utf8 tests/public_pages.py。仅访问六个公开页面，输出候选资源、授权需求与正文长度，数量随页面变化，不能作为语义准确率。
- Firefox 核心验证用 python -X utf8 tests/firefox.py <web-ext.js路径> <firefox.exe路径>。使用 web-ext 10.10.0 和 Firefox 159 的独立清单，在测试进程的回环页面验证文档版本、读图和只读工具。完整扩展仍以 Chrome 为目标。
- 真实模型测试需在扩展内点击「能力测试」并确认。未执行前不得将模拟协议结果当作服务商验收。原生截图需额外检查来源切换、右键菜单授权、过期、预览及取消选择。
