import { change, get, modal, uid, notify, download, esc } from './core.js';
const stamp = (ms) => new Date(ms).toLocaleString('zh-CN', { hour12: false });
export async function markdownRenderer() {
  await import('./vendor/markdown-it.min.js');
  const md = window.markdownit({ breaks: true }).disable('image');
  md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
    tokens[i].attrSet('target', '_blank');
    tokens[i].attrSet('rel', 'noreferrer');
    return self.renderToken(tokens, i, opts);
  };
  return (target, text) => {
    target.innerHTML = md.render(text);
    for (const code of target.querySelectorAll('pre > code.language-mermaid')) {
      const pre = code.parentElement;
      import('./diagram.js').then(({diagram}) => diagram(pre));
    }
  };
}
export async function notes() {
  const md = await markdownRenderer();
  let list = (await get('notes')) || [];
  const box = modal(
    '笔记',
    `<div class="journal">
 <div class="notelist"><div class="row"><button class="primary" id="new">新建</button><button id="trash">回收站</button></div>
 <input id="filter" type="search" placeholder="搜索标题或正文"><div id="entries"></div></div>
 <div class="editor"><input id="subject" placeholder="无标题笔记" maxlength="180">
 <div class="row"><button id="preview">预览</button><select id="note-group" aria-label="笔记分组"></select><button id="history">历史版本</button><button id="md">导出 Markdown</button><button id="delete">移入回收站</button></div>
 <textarea id="body" placeholder="开始书写，支持 Markdown"></textarea><article hidden class="markdown"></article>
 <div class="row"><small role="status" id="state"></small><button id="retry" hidden>重试</button></div></div></div>`,
    'drawer notebook',
  );
  const el = (s) => box.querySelector(s);
  let trash = false,
    current,
    previous,
    pending = false,
    dirty = false,
    epoch = 0;
  const title = el('#subject'),
    group = el('#note-group'),
    body = el('#body'),
    state = el('#state');
  const blank = () => ({ id: uid(), title: '', body: '', history: [], rev: 0 });
  const warn = (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = true;
    }
  };
  window.addEventListener('beforeunload', warn);
  box.addEventListener('close', () => window.removeEventListener('beforeunload', warn));
  box.oncancel = (e) => {
    if (!dirty) return;
    if (!pending && confirm('保存失败。确定丢弃尚未保存的修改并关闭？')) return;
    e.preventDefault();
    notify('请先保存或导出草稿后重试');
  };
  function draw() {
    const q = el('#filter').value.toLowerCase();
    const rows = list
        .filter((n) => !!n.deleted === trash && (n.title + ' ' + n.body).toLowerCase().includes(q))
        .sort((a, b) => b.updated - a.updated);
    const groups = Map.groupBy(rows, n => n.group || '');
    el('#entries').innerHTML = [...groups].map(([name, entries]) => {
      const heading = name || groups.size > 1 ? `<h4 class="group-name">${esc(name || '未分组')}</h4>` : '';
      return heading + entries.map(n =>
        `<button data-id="${esc(n.id)}" class="${n.id === current.id ? 'selected' : ''}">${esc(n.title || n.body.slice(0, 32) || '无标题笔记')}<small>${stamp(n.updated)}</small></button>`
      ).join('');
    }).join('') || '<small>暂无笔记</small>';
  }
  let selectedGroup = '';
  function showGroups(value) {
    const names = new Set(list.filter(n => !n.deleted && n.group).map(n => n.group));
    if (value) names.add(value);
    group.replaceChildren(new Option('未分组', ''), ...[...names].sort().map(n => new Option(n, n)),
      new Option('＋ 新建分组'));
    selectedGroup = group.value = value;
    group.hidden = trash;
  }
  group.onchange = () => {
    if (group.selectedIndex === group.length - 1) {
      const name = prompt('分组名称')?.trim();
      if (!name || name === '未分组') {
        group.value = selectedGroup;
        return;
      }
      showGroups(name);
    }
    selectedGroup = group.value;
    if (current.rev || pending) save();
  };
  function setPreview(reading) {
    const preview = el('article');
    title.readOnly = body.hidden = reading;
    preview.hidden = !reading;
    el('#preview').hidden = trash;
    el('#preview').textContent = reading ? '编辑' : '完成';
    if (reading) {
      md(preview, body.value);
      preview.scrollTop = 0;
    }
  }
  function select(note) {
    if (dirty) return notify('请等待保存完成');
    current = note || blank();
    previous = note ? { title: note.title, body: note.body, updated: note.updated } : null;
    title.value = current.title;
    body.value = current.body;
    showGroups(current.group || '');
    el('.editor').hidden = trash && !note;
    el('#delete').textContent = trash ? '恢复笔记' : '移入回收站';
    setPreview(!!note);
    state.textContent = note ? '已保存 ' + stamp(note.updated) : '自动保存到本机';
    draw();
  }
  async function save() {
    dirty = true;
    epoch++;
    if (pending) return;
    pending = true;
    el('#retry').hidden = true;
    state.textContent = '保存中…';
    try {
      while (dirty) {
        const writing = epoch;
        const draft = {
          ...current,
          group: group.value,
          title: title.value,
          body: body.value,
          updated: Date.now(),
          rev: current.rev + 1,
        };
        let conflict = false;
        const record = previous && (previous.title !== draft.title || previous.body !== draft.body);
        list = await change('notes', (rows = []) => {
          const i = rows.findIndex((n) => n.id === draft.id);
          const latest = rows[i];
          if ((latest?.rev ?? 0) !== current.rev || latest?.updated !== current.updated) {
            conflict = true;
            draft.id = uid();
            draft.title = (draft.title || '无标题笔记') + '（冲突副本）';
            draft.deleted = false;
            rows.unshift(draft);
          } else {
            if (record) draft.history = [previous, ...current.history].slice(0, 30);
            if (latest) rows[i] = draft;
            else rows.unshift(draft);
          }
          return rows;
        });
        if (record || conflict) previous = null;
        if (conflict) {
          if (writing === epoch) title.value = draft.title;
          notify('其他页面已修改，已另存冲突副本');
        }
        current = draft;
        dirty = writing !== epoch;
        draw();
      }
      state.textContent = '已保存 ' + stamp(current.updated);
    } catch {
      state.textContent = '保存失败，草稿仍在。请重试或导出 Markdown';
      el('#retry').hidden = false;
    } finally {
      pending = false;
    }
  }
  title.oninput = body.oninput = el('#retry').onclick = save;
  el('#filter').oninput = draw;
  el('#entries').onclick = (e) => {
    const id = e.target.closest('button')?.dataset.id;
    if (id) select(list.find((n) => n.id === id));
  };
  function switchList(value, newNote = false) {
    if (dirty) return notify('请等待保存完成');
    trash = value;
    el('#trash').textContent = trash ? '返回笔记' : '回收站';
    el('#filter').value = '';
    select(newNote ? null : list.find((n) => !!n.deleted === trash));
  }
  el('#new').onclick = () => {
    switchList(false, true);
    title.focus();
  };
  el('#trash').onclick = () => switchList(!trash);
  el('#preview').onclick = () => setPreview(!body.hidden);
  el('#md').onclick = () =>
    download(
      (title.value || '笔记') + '.md',
      title.value ? '# ' + title.value + '\n\n' + body.value : body.value,
    );
  el('#delete').onclick = async () => {
    if (dirty || !current.rev) return;
    const id = current.id,
      rev = current.rev;
    list = await change('notes', (rows) => {
      const n = rows.find((r) => r.id === id);
      if (n?.rev !== rev) throw Error('当前笔记已变更，请重新打开');
      n.deleted = !trash;
      n.rev++;
      n.updated = Date.now();
      return rows;
    });
    switchList(trash);
  };
  el('#history').onclick = () => {
    if (dirty) return;
    const versions = modal(
      '历史版本',
      current.history
        .map(
          (n, i) =>
            `<details><summary>${stamp(n.updated)} · ${esc(n.title)}</summary><pre>${esc(n.body)}</pre>${trash ? '' : `<button data-index="${i}">恢复此版本</button>`}</details>`,
        )
        .join('') || '暂无历史版本',
    );
    versions.addEventListener('click', (e) => {
      if (e.target.dataset.index == null) return;
      const n = current.history[Number(e.target.dataset.index)];
      previous = { title: title.value, body: body.value, updated: current.updated };
      title.value = n.title;
      body.value = n.body;
      setPreview(true);
      versions.close();
      save();
    });
  };
  switchList(false);
}
