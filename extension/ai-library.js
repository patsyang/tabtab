import {uid, change, notify, esc, download} from './core.js';

const format = '使用中文，以 Markdown 输出，按内容选择标题、列表和表格，不要用代码块包裹整篇回答。仅在图示有助于解释流程、架构或关系时使用 Mermaid，限流程图、时序图、类图、状态图、ER 图或饼图，使用默认布局，放入标记为 mermaid 的围栏代码块，并配简短文字说明。重要结论标注来源编号，区分原文事实与推断，不编造信息。';
export const builtins = [
  {id: 'web-summary', title: '网页总结', body: [
    '概括网页的核心观点。先给出简明结论，再按主题提炼关键事实、论据和必要背景，保留重要数据、限定条件和专业术语。',
    '多篇资料合并重复内容，指出共识、分歧和各来源独有的信息。避免逐页复述。',
    format
  ].join('\n')},
  {id: 'web-compare', title: '网页对比', body: [
    '识别比较对象，先概括关键差异及其影响。根据资料选取有意义的共同维度，用 Markdown 表格横向比较，说明共同点和主要差异。',
    '结合证据分析优势、局限和适用场景。缺失信息标记为“未说明”，口径不同的数据注明差异，仅在依据充分时给出选择建议。',
    format
  ].join('\n')}
];

// 默认模板随扩展提供，首次保存修改时才写入本地资料库。
export function withBuiltins(items = []) {
  return [...items, ...builtins.filter(b => !items.some(row => row.id === b.id)).map(b => ({
    ...b, type: 'prompt', archived: false, star: false, history: [{id: b.id, body: b.body, time: 0}]
  }))];
}

export function validateAI(value) {
  if (value === undefined) return true;
  if (!value || !Array.isArray(value.items)) return false;
  const items = value.items;
  return items.every(item => item && ['prompt', 'clip'].includes(item.type)
    && ['id', 'title', 'body', 'rev'].every(key => typeof item[key] === 'string' && item[key].trim())
    && ['tags', 'category', 'note', 'url', 'tool', 'snapshot', 'link', 'promptId'].every(key =>
      item[key] === undefined || typeof item[key] === 'string')
    && typeof item.star === 'boolean' && typeof item.archived === 'boolean'
    && Array.isArray(item.history) && item.history.length
    && item.history.every(entry => entry && typeof entry.id === 'string'
      && typeof entry.body === 'string' && Number.isFinite(entry.time))
    && item.history.at(-1).body === item.body)
    && new Set(items.map(item => item.id)).size === items.length;
}

export async function writeItem(draft) {
  if (!draft.title?.trim() || !draft.body?.trim()) {
    notify('请填写标题和正文');
    return;
  }
  try {
    const next = await change('ai', (old = {items: []}) => {
      const previous = old.items.find(item => item.id === draft.id);
      if (previous?.rev !== draft.rev) throw new Error('内容已变化，请另存为副本。');
      const original = builtins.find(b => b.id === draft.id);
      const history = [...(previous?.history ?? (original ? [{id: original.id, body: original.body, time: Date.now()}] : []))];
      if (previous?.body !== draft.body) history.push({id: uid(), time: Date.now(), body: draft.body});
      const item = {star: false, archived: false, ...draft, history, rev: uid(), id: draft.id || uid()};
      return {items: [item, ...old.items.filter(row => row.id !== item.id)]};
    });
    notify('已保存到本机');
    return next.items;
  } catch (error) {
    notify('保存失败。' + error.message);
  }
}

export function exportMarkdown(items) {
  if (!items.length) return notify('没有可导出的内容');
  download('TabTab-AI.md', items.map(item =>
    [`# ${item.title}`, item.tags, item.body, item.note].filter(Boolean).join('\n\n')
  ).join('\n\n---\n\n'));
}

export async function importLibrary(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data?.format !== 'TabTab-AI' || !Array.isArray(data.items) || !validateAI(data)) {
      throw new Error('资料库格式不匹配');
    }
    if (!confirm(`合并导入 ${data.items.length} 条 AI 资料？已有 ID 将跳过，不覆盖本地内容。`)) return;
    let added;
    const next = await change('ai', (old = {items: []}) => {
      const existing = new Set(old.items.map(item => item.id));
      const incoming = data.items.filter(item => !existing.has(item.id));
      added = incoming.length;
      return {items: [...incoming, ...old.items]};
    });
    notify(`已导入 ${added} 条，跳过 ${data.items.length - added} 条`);
    return next.items;
  } catch (error) {
    notify('导入失败。' + error.message);
  }
}

export function compareLines(a, b) {
  const left = a.split('\n');
  const right = b.split('\n');
  function column(lines, other) {
    return lines.map((line, index) => `<span class="${line !== other[index] ? 'ai-diff' : ''}">${esc(line) || ' '}</span>`).join('\n');
  }
  return `<div class="ai-pair"><pre>${column(left, right)}</pre><pre>${column(right, left)}</pre></div>`;
}

const tools = [
  ['ChatGPT', '综合问答', '写作、编程与分析', 'https://chatgpt.com/'],
  ['Claude', '综合问答', '长文阅读与编程', 'https://claude.ai/'],
  ['Gemini', '综合问答', '多模态问答', 'https://gemini.google.com/'],
  ['DeepSeek', '综合问答', '推理与代码', 'https://chat.deepseek.com/'],
  ['Kimi', '搜索研究', '资料阅读和总结', 'https://www.kimi.com/'],
  ['Perplexity', '搜索研究', '联网搜索与引用', 'https://www.perplexity.ai/'],
  ['NotebookLM', '搜索研究', '文档问答与资料整理', 'https://notebooklm.google.com/'],
  ['GitHub Copilot', '编程', '代码辅助', 'https://github.com/copilot'],
  ['Cursor', '编程', '智能编辑器', 'https://cursor.com/'],
  ['Hugging Face', '编程', '模型与数据集', 'https://huggingface.co/'],
  ['Midjourney', '创作', '图像生成', 'https://www.midjourney.com/'],
  ['Suno', '创作', '音乐生成', 'https://suno.com/']
];

export function showTools(root) {
  root.innerHTML = `<section class="panel stack">
    <div class="row"><input type="search" placeholder="搜索工具、用途" aria-label="搜索工具">
      <select aria-label="工具分类"><option value="">全部分类</option>
        ${[...new Set(tools.map(row => row[1]))].map(tag => `<option>${tag}</option>`).join('')}
      </select><button class="primary" disabled>添加到桌面</button></div>
    <div class="ai-tool-grid">${tools.map(([name, tag, description, url]) =>
      `<article><input type="checkbox" aria-label="选择 ${name}"><div>
        <a href="${url}" target="_blank" rel="noreferrer">${name} ↗</a><small>${tag} · ${description}</small>
      </div></article>`).join('')}</div></section>`;
  const search = root.querySelector('input');
  const filter = root.querySelector('select');
  const add = root.querySelector('button');
  const cards = [...root.querySelectorAll('article')];
  const selected = () => tools.filter((_, i) => cards[i].querySelector('input').checked);
  search.oninput = filter.onchange = () => {
    cards.forEach((card, i) => {
      card.hidden = (filter.value && filter.value !== tools[i][1])
        || !tools[i].join(' ').toLowerCase().includes(search.value.toLowerCase().trim());
    });
  };
  root.querySelector('.ai-tool-grid').onchange = () => {
    const total = selected().length;
    add.disabled = !total;
    add.textContent = total ? `添加到桌面 (${total})` : '添加到桌面';
  };
  add.onclick = async () => {
    const selection = selected();
    if (!confirm(`添加以下工具到桌面？\n${selection.map(row => row[0]).join('、')}`)) return;
    try {
      await change('desktop', (old = []) => {
        const existing = new Set(old.flatMap(item => item.children || item).map(item => item.url));
        return [...old, ...selection.filter(row => !existing.has(row[3]))
          .map(([title, , , url]) => ({id: uid(), title, url}))];
      });
      notify('已添加，重复网站已跳过');
      showTools(root);
    } catch {
      notify('桌面写入失败，请重试');
    }
  };
}
