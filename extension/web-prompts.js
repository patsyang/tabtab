import {get, modal, notify, esc} from './core.js';
import {builtins, withBuiltins, writeItem} from './ai-library.js';
import {placeholders} from './ai-runner.js';

export function webPrompts(root, mode, question, update) {
  root.innerHTML = `<div class="row"><small>提示词</small><button data-pick disabled>加载中…</button>
    <button class="plain" data-edit hidden>编辑</button></div><div class="row" data-fields hidden></div>`;
  const pick = root.querySelector('[data-pick]');
  const edit = root.querySelector('[data-edit]');
  const fields = root.querySelector('[data-fields]');
  let items, current, body = '';
  async function refresh() {
    items = withBuiltins((await get('ai'))?.items).filter(t => t.type === 'prompt' && !t.archived);
  }
  function select(item, text = item?.body || '') {
    current = item;
    body = text;
    pick.textContent = (item?.title || (text ? '临时提示词' : '不使用提示词')) +
      (item && text !== item.body ? ' · 已修改' : '') + ' ▾';
    edit.hidden = !text;
    const names = [...new Set(placeholders(text))];
    fields.hidden = !names.length;
    fields.innerHTML = names.map(name => `<input aria-label="${esc(name)}" placeholder="填写 ${esc(name)}">`).join('');
    fields.oninput = update;
    question.placeholder = text ? '补充本次分析要求（可选）' : '输入你想了解的问题…';
    update();
  }
  function editor(item, text, fromQuestion = false) {
    const box = modal(item ? '编辑提示词' : '新建提示词', `<div class="ai stack">
      <input aria-label="提示词名称" placeholder="名称（保存时必填）">
      <textarea rows="10" aria-label="提示词正文" placeholder="输入提示词，可用 {{变量}} 标记待填写的内容"></textarea>
      <small>网页正文会自动附加。仅本次使用不会修改提示词库。</small>
      <div class="row"><button class="primary">仅本次使用</button>
      <button>${item ? '保存修改' : '保存到提示词库'}</button>${item ? '<button>另存为副本</button>' : ''}</div></div>`,'prompt-editor');
    const title = box.querySelector('input');
    const input = box.querySelector('textarea');
    title.value = item?.title || '';
    input.value = text;
    function apply(item, value) {
      if (fromQuestion) question.value = '';
      select(item, value);
      box.close();
    }
    const [use, save, fork] = box.querySelectorAll('.ai button');
    use.onclick = () => {
      if (!input.value.trim()) return notify('请填写提示词');
      apply(item, input.value.trim());
    };
    async function persist(copy) {
      const name = title.value.trim();
      if (!name || !input.value.trim()) return notify('请填写名称和提示词');
      save.disabled = use.disabled = true;
      if (fork) fork.disabled = true;
      const result = await writeItem({...(copy ? {} : item), type:'prompt',
        title: copy && name === item.title ? name + ' 副本' : name, body:input.value.trim()});
      if (result && box.open) {
        apply(result[0]);
      }
      save.disabled = use.disabled = false;
      if (fork) fork.disabled = false;
    }
    save.onclick = () => persist(false);
    if (fork) fork.onclick = () => persist(true);
  }
  edit.onclick = () => editor(current, body);
  pick.onclick = async () => {
    await refresh();
    if (!root.isConnected) return;
    const box = modal('选择提示词', `<div class="ai stack">
      <input type="search" placeholder="搜索提示词" aria-label="搜索提示词">
      <div class="ai-list"></div>
      <div class="row"><button>新建提示词</button><button>管理提示词</button></div></div>`);
    const search = box.querySelector('input');
    const list = box.querySelector('.ai-list');
    function draw() {
      const keyword = search.value.toLowerCase().trim();
      list.replaceChildren();
      function option(item) {
        const button = document.createElement('button');
        button.textContent = item?.title || '不使用提示词';
        button.setAttribute('aria-pressed', item ? current?.id === item.id : !body);
        button.onclick = () => { select(item); box.close(); };
        list.append(button);
      }
      if (!keyword) option();
      for (const builtin of [true,false]) {
        const matches = items.filter(t => builtins.some(b => b.id === t.id) === builtin &&
          [t.title,t.body,t.tags].join(' ').toLowerCase().includes(keyword));
        if (!matches.length) continue;
        const label = document.createElement('small');
        label.textContent = builtin ? '内置提示词' : '我的提示词';
        list.append(label);
        matches.forEach(option);
      }
      if (!list.childElementCount) list.textContent = '没有匹配的提示词';
    }
    search.oninput = draw;
    draw();
    search.focus();
    const [create, manage] = box.querySelectorAll('.ai > .row button');
    create.onclick = () => {
      box.close();
      editor(null, body ? '' : question.value, !body);
    };
    manage.onclick = async () => {
      const {mountAI} = await import('./ai.js');
      if (!box.open) return;
      const manager = modal('管理提示词','<div data-library></div>','drawer notebook');
      const cleanup = await mountAI(manager.querySelector('[data-library]'), null, true);
      if (!manager.open) return cleanup();
      manager.oncancel = event => { if (!cleanup.canLeave()) event.preventDefault(); };
      manager.addEventListener('close', async () => {
        cleanup();
        await refresh();
        if (current && current.body === body) {
          const latest = items.find(t => t.id === current.id);
          if (!latest || latest.rev !== current.rev) select(latest);
        }
        draw();
      });
    };
  };
  refresh().then(() => {
    const id = mode === '总结' ? 'web-summary' : mode === '对比分析' ? 'web-compare' : '';
    select(items.find(t => t.id === id));
  });
  return {
    get ready() { return Boolean(items); },
    get active() { return Boolean(body); },
    get missing() { return [...fields.children].some(input => !input.value.trim()); },
    get title() { return current?.title || '临时提示词'; },
    filled() {
      const values = new Map([...fields.children].map(input => [input.getAttribute('aria-label'), input.value]));
      return body.replace(/\{\{([^{}\n]+)\}\}/g, (_, name) => values.get(name));
    }
  };
}
