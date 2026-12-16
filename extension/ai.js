import {answerActions, analyze} from './analysis.js';
import {markdownRenderer} from './journal.js';
import {chooseSources, verifySources, librarySources, identity} from './research-sources.js';
import {reviewResults} from './research-save.js';
import {get, esc, notify, modal} from './core.js';
import {models, validateModels} from './ai-client.js';
import {reviewRequest, placeholders, copyText} from './ai-runner.js';
import {validateAI, writeItem, showTools, exportMarkdown, compareLines, builtins, withBuiltins} from './ai-library.js';
export {validateAI, models, validateModels};

const starters = [
  ['资料摘要', '请整理以下资料，列出三条要点并标注信息来源。\n\n{{资料}}'],
  ['中文润色', '请保留事实和语气，将以下文本改写成适合{{读者}}阅读的简洁中文。\n\n{{原文}}'],
  ['会议纪要', '根据以下记录，列出结论、行动项、负责人和截止日期。缺失的信息标记为待确认。\n\n{{记录}}'],
  ['代码评审', '审阅以下{{语言}}代码，列出可复现问题和最小修改建议。\n\n{{代码}}']
];

function variables(root, template) {
  const names = [...new Set(placeholders(template))];
  root.innerHTML = names.map(name => `<label>${esc(name)}<textarea rows="2" placeholder="填写变量"></textarea></label>`).join('')
    + '<pre hidden></pre>';
  const fields = [...root.querySelectorAll('textarea')];
  const preview = root.querySelector('pre');
  const fill = text => text.replace(/\{\{([^{}\n]+)\}\}/g, (_, name) => fields[names.indexOf(name)].value);
  root.oninput = () => {
    preview.hidden = !names.length;
    preview.textContent = fill(template);
  };
  root.oninput();
  return (text = template) => {
    const empty = fields.find(field => !field.value.trim());
    if (!empty) return fill(text);
    empty.focus();
    notify('请先填写模板变量');
  };
}

export async function mountAI(root, capture, promptsOnly = false) {
  const [data, config] = await Promise.all([get('ai'), chrome.storage.local.get('models')]);
  if (!validateAI(data) || !validateModels(config.models)) throw new Error('AI 资料格式异常');
  let items = withBuiltins(data?.items);
  const connections = config.models ?? [];
  let cancel;
  let trialDialog;
  let dirty = false;
  root.innerHTML = `<div class="ai stack">
    <div class="row ai-tabs"><button>资料问答</button><button>提示词库</button><button>AI 收藏</button><button>工具导航</button></div>
    <div class="ai-main"></div></div>`;
  const main = root.querySelector('.ai-main');
  const tabs = [...root.querySelectorAll('.ai-tabs button')];
  const reset = () => {
    cancel?.();
    trialDialog?.close();
  };
  const warn = event => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = true;
  };
  const cleanup = () => {
    view++;
    reset();
    window.removeEventListener('beforeunload', warn);
  };
  const proceed = () => !dirty || confirm('当前草稿尚未保存，确定离开？');
  cleanup.canLeave = proceed;
  let view = 0;
  async function open(index, item) {
    if (!proceed()) return;
    dirty = false;
    reset();
    tabs.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
    const token = ++view;
    const latest = await get('ai');
    if (token !== view) return;
    items = withBuiltins(latest?.items);
    if (index === 0) await ask(item,token);
    else if (index === 3) showTools(main);
    else library(index === 1 ? 'prompt' : 'clip', item);
  }
  tabs.forEach((button, i) => button.onclick = () => open(i));

  async function persist(draft) {
    const result = await writeItem(draft);
    if (!result) return false;
    items = withBuiltins(result);
    return true;
  }

  function review(host, prompt, extra = {}) {
    cancel?.();
    cancel = reviewRequest(host, {
      prompt, connections,
      onAnswer: answerActions(prompt, extra.title || prompt,extra.refs,extra.beforeSend),
      save: async (body, tool, includeSnapshot) => {
        if (extra.refs) return reviewResults({initial:'clip',title:extra.title,body,model:tool,
          refs:extra.refs,verify:extra.beforeSend,snapshot:includeSnapshot ? prompt : ''});
        const title = window.prompt('保存回答到 AI 收藏', (extra.title || prompt).trim().slice(0, 48));
        if (!title?.trim()) return false;
        return persist({
          type: 'clip', title, body, tool, snapshot: includeSnapshot ? prompt : '',
          promptId: extra.promptId || '', link: extra.link || ''
        });
      },
      ...extra
    });
  }

  async function ask(selected, token) {
    const sources = await librarySources();
    if (token !== view) return;
    const target = selected && sources.find(s => s.kind === 'clip' && s.id === selected.id);
    const valid = target && target.rev === selected.rev && target.title === selected.title && target.body === selected.body;
    if (selected && !valid) notify('收藏已变化或归档，请重新选择资料');
    const templates = items.filter(item => item.type === 'prompt' && !item.archived);
    main.innerHTML = `<div class="ai-layout">
      <aside class="panel stack"><h3>参考资料</h3>
        <input type="search" placeholder="搜索笔记和 AI 收藏" aria-label="搜索笔记和 AI 收藏">
        <div class="ai-list">${sources.map(item => `<div class="ai-source">
          <input type="checkbox" aria-label="选择 ${esc(item.title)}" ${valid && item === target ? 'checked' : ''}>
          <button title="查看全文" aria-haspopup="dialog"><small class="source-kind">${item.kind === 'clip' ? 'AI 收藏' : '笔记'}</small>${esc(item.title)}<small>${esc(item.body.slice(0, 56))}</small></button></div>`).join('')
          || '<small>保存笔记或网页摘录后，可在这里选择。</small>'}</div>
      </aside>
      <section class="panel stack">
        <div class="ai-content">
        <div class="row"><h3>向资料提问</h3><select aria-label="复用提示词"><option value="">选择提示词</option>
          ${templates.map((item, i) => `<option value="${i}">${esc(item.title)}</option>`).join('')}</select></div>
        <textarea class="ai-body" rows="5" aria-label="问题" placeholder="输入问题或选择提示词…"></textarea>
        <div class="stack ai-vars"></div>
        <textarea rows="3" aria-label="补充资料" placeholder="粘贴补充资料（可选）"></textarea>
        <div class="ai-result"></div>
        </div>
        <div class="row ai-toolbar">
          <button data-joint>＋ 添加网页联合分析</button><button class="primary" data-preview>预览完整提示词</button></div>
      </section></div>`;
    const choices = [...main.querySelectorAll('.ai-source')];
    choices.forEach((row, i) => {
      row.querySelector('button').onclick = async () => {
        const render = await markdownRenderer();
        if (token !== view) return;
        const drawer = modal(sources[i].title, '<article class="markdown"></article>', 'drawer reference-preview');
        render(drawer.querySelector('article'), sources[i].body);
      };
    });
    const search = main.querySelector('input[type=search]');
    search.oninput = () => choices.forEach((row, i) => {
      row.hidden = ![sources[i].title, sources[i].body].join(' ').toLowerCase().includes(search.value.toLowerCase().trim());
    });
    const template = main.querySelector('select');
    const [question, extra] = main.querySelectorAll('textarea');
    let fill = () => question.value;
    question.oninput = () => {
      fill = variables(main.querySelector('.ai-vars'), question.value);
      if (question.value !== templates[template.value]?.body) template.value = '';
    };
    template.onchange = () => {
      question.value = templates[template.value]?.body ?? '';
      question.oninput();
    };
    for (const input of choices) input.addEventListener('change', () => {
      cancel?.();
      main.querySelector('.ai-result').replaceChildren();
    });
    const selection = () => sources.filter((_, i) => choices[i].querySelector('input').checked);
    main.querySelector('[data-joint]').onclick = async () => {
      const filled = fill();
      if (filled === undefined) return;
      const selected = await chooseSources(selection(),'page');
      if (!selected?.length || view !== token) return;
      try {
        await verifySources(selected);
        const drawer = await analyze(selected,'自定义提问',[filled,extra.value.trim()].filter(Boolean).join('\n\n'));
        drawer?.addEventListener('close',async () => {
          if (token === view) items = withBuiltins((await get('ai'))?.items);
        },{once:true});
      } catch(e) { notify(e.message); }
    };
    main.querySelector('[data-preview]').onclick = async () => {
      const text = fill();
      if (text === undefined) return;
      const refs = selection().map((s,i)=>({...s,number:i+1}));
      const verify = async () => {
        const now = selection();
        if (token !== view || now.length !== refs.length || now.some((s,i) => identity(refs[i]) !== identity(s)))
          throw Error('已选资料有变化，请重新预览');
        await verifySources(refs);
      };
      try { await verify(); } catch(e) { return notify(e.message); }
      const parts = refs.map((item,i) => `[资料 ${i + 1}] ${item.title || '未命名'}\n${item.body}`);
      if (extra.value.trim()) parts.push(extra.value);
      if (!text.trim()) return notify('请填写问题');
      const prompt = [text, ...parts].filter(Boolean).join('\n\n');
      const source = templates[template.value];
      review(main.querySelector('.ai-result'), prompt, {
        title: text, link: source?.history.at(-1).id, promptId: source?.id, refs, beforeSend:verify
      });
    };
  }

  function library(type, initial) {
    const kind = type === 'prompt' ? '提示词' : '收藏';
    main.innerHTML = `<div class="ai-layout"><aside class="panel stack">
      <button class="primary">新增${kind}</button>
      <input type="search" placeholder="搜索${kind}或标签" aria-label="搜索 AI 资料">
      <div class="library-filters" role="group" aria-label="筛选${kind}">
        <button>全部</button><button>星标</button><button>归档</button></div>
      <div class="ai-list library-items"></div>
      <button data-export>导出筛选结果为 Markdown</button>
    </aside><section class="panel stack ai-editor"></section></div>`;
    const editor = main.querySelector('.ai-editor');
    editor.classList.toggle('clip-editor', type === 'clip');
    const search = main.querySelector('input');
    const filters = main.querySelectorAll('.library-filters button');
    let state = 0;
    const list = main.querySelector('.ai-list');
    let selected, previousId, editing = false;
    function refresh() {
      const matches = draw();
      if (type !== 'clip' || editing) return;
      if (selected && matches.some(row => row.id === selected)) return;
      if (matches.length) return edit(matches[0]);
      selected = undefined;
      const empty = search.value.trim() ? '未找到匹配的收藏' : ['暂无收藏','暂无星标收藏','暂无归档收藏'][state];
      editor.innerHTML = `<div class="clip-empty"><strong>${empty}</strong>
        ${!state && !search.value.trim() ? '<small>在 AI 回答下方保存收藏，或点击左侧「新增收藏」。</small>' : ''}</div>`;
    }
    function draw() {
      const keyword = search.value.toLowerCase().trim();
      filters.forEach((button, i) => button.setAttribute('aria-pressed', state === i));
      const matches = items.filter(item => item.type === type
        && item.archived === (state === 2)
        && (state !== 1 || item.star)
        && [item.title, item.tags, item.category, item.body, item.tool, item.note].join(' ').toLowerCase().includes(keyword));
      list.innerHTML = matches.map(item => `<button aria-pressed="${selected === item.id}">
        <strong>${item.star ? '★ ' : ''}${esc(item.title)}</strong>${builtins.some(b => b.id === item.id) ? '<span>内置</span>' : ''}
        <small>${esc(item.category || item.tags || item.body.slice(0, 90))}</small>
        </button>`).join('') || '<small>暂无符合条件的资料</small>';
      list.querySelectorAll('button').forEach((button, i) => button.onclick = () => edit(matches[i]));
      main.querySelector('[data-export]').onclick = () => exportMarkdown(matches);
      return matches;
    }
    filters.forEach((button, i) => button.onclick = () => { state = i; refresh(); });
    search.oninput = refresh;
    main.querySelector('button').onclick = () => edit({type});

    function edit(item, writing = false) {
      if (!proceed()) return;
      dirty = false;
      cancel?.();
      if (!editing) previousId = selected;
      selected = item.id;
      draw();
      const prompt = item.type === 'prompt';
      const reading = !prompt && !!item.id && !writing;
      editing = !prompt && !reading;
      const original = builtins.find(b => b.id === item.id);
      const versions = item.history ?? [];
      const current = versions.at(-1);
      const others = items.filter(row => row.type === 'clip' && !row.archived && row.id !== item.id);
      const templates = items.filter(row => row.type === 'prompt');
      const info = reading ? [['来源网址',item.url],['工具或模型',item.tool],['批注',item.note]]
        .filter(([,value]) => value).map(([label,value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('') : '';
      editor.innerHTML = `<div class="ai-content"><div class="row"><h3>${reading ? esc(item.title) : original ? '内置提示词' : item.id ? (prompt ? '我的提示词' : '编辑收藏') : '新增' + kind}</h3>
        <label class="library-star"><input type="checkbox" aria-label="星标" ${item.star ? 'checked' : ''}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3.1 6.4 7 1-5 5 1.1 7-6.2-3.3-6.2 3.3 1.1-7-5-5 7-1z"/></svg>星标</label></div>
        ${prompt && !item.id ? `<details class="starters"><summary>从示例开始</summary><div class="row">${starters.map(([title]) =>
          `<button>${title}</button>`).join('')}</div></details>` : ''}
        ${reading ? `
          ${item.category || item.tags ? `<small>${esc([item.category,item.tags].filter(Boolean).join(' · '))}</small>` : ''}
          <article class="markdown"></article>
          ${info ? `<details><summary>来源与补充信息</summary><dl>${info}</dl></details>` : ''}` : `
        <input name="title" placeholder="标题" aria-label="标题" value="${esc(item.title)}">
        <div class="row"><input name="category" placeholder="分类" aria-label="分类" value="${esc(item.category)}">
          <input name="tags" placeholder="标签，以空格分隔" aria-label="标签" value="${esc(item.tags)}"></div>
        <textarea class="ai-body" name="body" rows="7" aria-label="正文" placeholder="${prompt ? '输入正文，用 {{变量}} 标记每次使用时填写的内容。' : '摘录或 AI 回答'}">${esc(item.body)}</textarea>
        ${prompt ? '' : `<details><summary>补充信息${item.url ? ' · 已有来源网址' : ''}</summary><div class="stack">
          <input name="url" placeholder="来源网址（可选）" aria-label="来源网址" value="${esc(item.url)}">
          <input name="tool" placeholder="工具或模型" aria-label="工具或模型" value="${esc(item.tool)}">
          <textarea name="note" rows="2" placeholder="批注" aria-label="批注">${esc(item.note)}</textarea>
          <label>关联提示词版本
            <select data-link><option value="">不关联</option>
              ${templates.map((entry, i) => entry.history.map((version, j) =>
                `<option value="${i},${j}" ${item.promptId === entry.id && item.link === version.id ? 'selected' : ''}>
                  ${esc(entry.title)} · v${j + 1}</option>`).join('')).join('')}
            </select></label></div></details>`}`}
          ${!prompt && item.snapshot ? `<details><summary>原始问题与来源快照</summary><pre>${esc(item.snapshot)}</pre></details>` : ''}
        <div class="ai-history"></div><div class="stack ai-actions"></div><div class="ai-result"></div>
        </div>
        <div class="row ai-toolbar">
          ${reading ? `${!item.archived && !promptsOnly ? '<button class="primary" data-ask>基于此收藏提问</button>' : ''}
            <button data-edit>编辑</button>` : '<button class="primary" data-save>保存</button>'}
          ${editing ? '<button data-cancel>取消</button>' : '<button data-copy>复制正文</button>'}
          ${prompt ? '<button data-run>审阅与运行</button>' : ''}
          ${item.id ? '<button data-fork>另存为副本</button>' : ''}
          ${!editing && item.id ? `${original ? '<button data-reset>恢复默认</button>' : `<button data-archive>${item.archived ? '恢复' : '归档'}</button>`}
            <button data-md>导出 Markdown</button>` : ''}</div>`;
      const field = name => editor.querySelector(`[name="${name}"]`);
      const link = editor.querySelector('[data-link]');
      const read = () => {
        if (reading) return item;
        const draft = {
          ...item, ...Object.fromEntries([...editor.querySelectorAll('[name]')].map(input => [input.name, input.value])),
          star: editor.querySelector('[type=checkbox]').checked
        };
        if (link?.dataset.touched) {
          const [i, j] = link.value.split(',');
          draft.promptId = templates[i]?.id || '';
          draft.link = templates[i]?.history[j].id || '';
        }
        return draft;
      };
      if (link) link.onchange = () => {
        link.dataset.touched = 'true';
        dirty = true;
      };
      async function commit(draft) {
        const content = editor.firstElementChild;
        if (content.inert) return;
        const toolbar = editor.querySelector('.ai-toolbar');
        content.inert = toolbar.inert = true;
        let saved;
        try { saved = await persist(draft); }
        finally { content.inert = toolbar.inert = false; }
        if (!content.isConnected) return;
        if (!saved) {
          if (reading) editor.querySelector('.library-star input').checked = item.star;
          return;
        }
        dirty = false;
        if (!prompt) {
          editing = false;
          if (reading && draft.id) {
            item = items[0];
            return refresh();
          }
          if (draw().some(row => row.id === items[0].id)) return edit(items[0]);
          search.value = '';
        }
        state = draft.archived ? 2 : 0;
        edit(items[0]);
      }
      const action = (name, fn) => {
        const button = editor.querySelector(`[data-${name}]`);
        if (button) button.onclick = fn;
      };
      action('save', () => commit(read()));
      action('edit', () => edit(item, true));
      action('ask', () => open(0, item));
      action('cancel', () => {
        if (!proceed()) return;
        dirty = editing = false;
        selected = undefined;
        const prior = draw().find(row => row.id === (item.id || previousId));
        if (prior) edit(prior);
        else refresh();
      });
      action('reset', () => {
        if (confirm('恢复内置标题和正文？已保存的历史版本会保留。')) commit({...item, ...original});
      });
      action('copy', () => copyText(reading ? item.body : field('body').value));
      action('archive', () => commit({...read(), archived: !item.archived}));
      action('md', () => exportMarkdown([item]));
      action('fork', () => commit({...read(), title: read().title + ' 副本', id: undefined, rev: undefined, archived: false}));
      const body = field('body');
      editor.querySelectorAll('[name], [type=checkbox]').forEach(input => input.oninput = () => dirty = true);
      const actions = editor.querySelector('.ai-actions');
      const host = editor.querySelector('.ai-result');
      if (versions.length > 1) {
        const area = editor.querySelector('.ai-history');
        const opts = versions.map((entry, i) => `<option value="${i}">v${i + 1} · ${new Date(entry.time).toLocaleString()}</option>`).join('');
        area.innerHTML = `<details><summary>历史版本 · ${versions.length}</summary><div class="row">
          <select aria-label="先前版本">${opts}</select><select aria-label="对照版本">${opts}</select>
          <button>使用先前版本</button></div><div></div></details>`;
        const [left, right] = area.querySelectorAll('select');
        left.selectedIndex = versions.length - 2;
        right.selectedIndex = versions.length - 1;
        left.onchange = right.onchange = () => {
          area.querySelector('details').lastElementChild.innerHTML = compareLines(versions[left.value].body, versions[right.value].body);
        };
        left.onchange();
        area.querySelector('button').onclick = () => {
          if (!proceed()) return;
          if (reading) edit(item, true);
          field('body').value = versions[left.value].body;
          field('body').oninput();
        };
      }
      if (!prompt) {
        if (!reading) return;
        const article = editor.querySelector('article');
        markdownRenderer().then(render => { if (article.isConnected) render(article, item.body); });
        editor.querySelector('.library-star input').oninput = e => commit({...item, star:e.target.checked});
        if (!others.length) return;
        actions.innerHTML = `<details><summary>对比其他收藏</summary>
          <select aria-label="对比收藏"><option value="">对比其他收藏</option>${others.map((row, i) =>
            `<option value="${i}">${esc(row.title)}${row.link && row.link === item.link ? ' · 同一版本' : ''}</option>`).join('')}</select><div></div></details>`;
        actions.querySelector('select').onchange = event => {
          const peer = others[event.target.value];
          actions.querySelector('details > div').innerHTML = peer ? compareLines(item.body, peer.body) : '';
        };
        return;
      }
      editor.querySelectorAll('.starters button').forEach((button, i) => button.onclick = () => {
        const choice = starters[i];
        if (!proceed()) return;
        field('title').value = choice[0];
        body.value = choice[1];
        button.closest('details').open = false;
        body.oninput();
      });
      function renderPreview() {
        const version = versions.findLast(entry => entry.body === body.value);
        const related = others.filter(row => version && row.link === version.id && row.promptId === item.id);
        actions.innerHTML = `<div class="stack"></div>
          ${placeholders(body.value).length ? '<button data-filled>复制填充结果</button>' : ''}
          ${current && current.body === body.value ? `<details><summary>优化提示词</summary>
            <input placeholder="优化要求" aria-label="优化要求"><button>审阅优化请求</button></details>` : ''}
          ${related.length ? `<details><summary>关联结果 · ${related.length}</summary>
            ${related.map(row => `<button data-related>${esc(row.title)}</button>`).join('')}</details>` : ''}`;
        const fill = variables(actions.firstElementChild, body.value);
        action('run', () => {
          const text = fill();
          if (text === undefined) return;
          if (!text.trim()) return notify('请先填写正文');
          review(host, text, {title: field('title').value, link: version?.id, promptId: version ? item.id : ''});
        });
        action('filled', () => {
          const text = fill();
          if (text) copyText(text);
        });
        actions.querySelectorAll('[data-related]').forEach((button, i) => button.onclick = () => open(2, related[i]));
        const refine = actions.querySelector('input + button');
        if (refine) refine.onclick = () => {
          if (dirty) return notify('请先保存当前修改');
          const instruction = refine.previousElementSibling.value.trim() || '增强清晰度，减少重复';
          review(host, `优化以下提示词，保持所有 {{变量}} 及其出现次数，只输出模板正文。\n要求：${instruction}\n\n${item.body}`, {
            template: item.body,
            proposal(answer, connection) {
              const original = fill();
              if (!original) return;
              trialDialog = modal('使用同一组变量试运行', '<div class="ai"></div>');
              const stop = reviewRequest(trialDialog.querySelector('.ai'), {
                prompt: original, trial: fill(answer), connections: [connection]
              });
              trialDialog.addEventListener('close', stop, {once: true});
            },
            save: answer => {
              if (dirty) return notify('草稿已变化，请重新审阅');
              if (confirm('将优化建议保存为新版本？')) commit({...item, body: answer});
            }
          });
        };
      }
      body.oninput = () => {
        dirty = true;
        cancel?.();
        host.replaceChildren();
        renderPreview();
      };
      renderPreview();
    }
    if (type === 'clip' && !initial) refresh();
    else {
      edit(initial || items.find(item => item.type === type && !item.archived) || {type});
      if (initial?.type === 'clip' && !initial.id) dirty = true;
    }
  }
  if (capture) {
    open(2, {type: 'clip', body: capture.body, title: capture.title, url: capture.url});
  } else if (promptsOnly) {
    main.previousElementSibling.hidden = true;
    open(1);
  } else open(0);
  window.addEventListener('beforeunload', warn);
  return cleanup;
}
