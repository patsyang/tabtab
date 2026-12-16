import { broadcast, esc, lock, modal, notify, uid, writeBatch } from './core.js';
import { refreshTasks } from './tasks.js';

function taskLines(text) {
  return [...new Set(text.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
}

export async function reviewResults({ title, body, answer, transcript, snapshot, refs = [], model, signal, verify, initial }) {
  if (signal?.aborted) return false;
  const sources = refs.map(({ number, title, url, kind, youtube, locations, coverage }) => {
    const label = youtube ? 'YouTube 字幕' : kind === 'note' ? '笔记' : kind === 'clip' ? 'AI 收藏' : '网页';
    return `[${number}] ${label} · ${title}${url ? ` · <${url}>` : ''}` +
      (locations?.length ? ' · '+locations.join('、') : '') + (coverage ? ' · '+coverage : '');
  }).join('\n');
  const box = modal('保存研究成果', `<form class="ai stack">
    <div class="row" style="column-gap:20px">
      <label><input type="checkbox" name="clip">AI 收藏</label>
      <label><input type="checkbox" name="note">笔记</label>
      <label><input type="checkbox" name="tasks">待办</label>
    </div>
    <div class="stack" style="overflow:auto;max-height:calc(92dvh - 198px);padding:4px;margin:-4px">
      <div class="stack" data-document>
        <label>标题<input name="heading" maxlength="180"></label>
        <label>正文<textarea rows="6" name="content"></textarea></label>
        <small data-citation-warning role="status" hidden></small>
        ${sources ? `<details><summary>随正文保存参考来源（${refs.length}）</summary><pre>${esc(sources)}</pre></details>` : ''}
        ${snapshot ? '<details data-snapshot><summary>随正文保存请求快照</summary><pre></pre></details>' : ''}
        <details data-transcript><summary>随 AI 收藏保存对话记录</summary><pre></pre></details>
      </div>
      <label data-tasks>待办<textarea rows="4" name="lines" placeholder="每行一项，自动合并重复行"></textarea></label>
    </div>
    <div class="row" style="justify-content:flex-end">
      <small role="alert" aria-live="polite" style="margin-right:auto"></small>
      <button type="button" data-cancel>取消</button>
      <button class="primary" type="submit">确认保存</button>
    </div>
  </form>`, 'prompt-editor analysis-dialog');
  const form = box.querySelector('form');
  const { clip, note, tasks, heading, content, lines } = form.elements;
  const confirm = form.querySelector('[type=submit]');
  const error = form.querySelector('[role=alert]');
  const cancel = form.querySelector('[data-cancel]');
  const record = form.querySelector('[data-transcript]');
  const warning = form.querySelector('[data-citation-warning]');
  const numbers = new Set(refs.map(ref => ref.number));
  const controls = [clip, note, tasks, heading, content, lines, confirm];
  const noteId = uid(), clipId = uid();
  let committing = false;
  clip.checked = initial === 'clip' || initial === 'digest';
  note.checked = initial === 'note';
  tasks.checked = initial === 'tasks';
  heading.value = title.slice(0, 180);
  content.value = tasks.checked ? answer || body : body;
  lines.value = tasks.checked ? taskLines(body).join('\n') : '';
  if (snapshot) form.querySelector('[data-snapshot] pre').textContent = snapshot;
  record.querySelector('pre').textContent = transcript || '';
  function update() {
    const missing = new Set();
    for (const match of content.value.matchAll(/\[(?:资料\s*)?(\d+)\](?!\()/g)) {
      if (!numbers.has(Number(match[1]))) missing.add('[' + match[1] + ']');
    }
    warning.hidden = !missing.size;
    warning.textContent = missing.size ? `${[...missing].join('、')} 没有对应来源，可修改正文或直接保存。` : '';
    form.querySelector('[data-document]').hidden = !clip.checked && !note.checked;
    form.querySelector('[data-tasks]').hidden = !tasks.checked;
    record.hidden = !clip.checked || !transcript;
    error.textContent = '';
    confirm.disabled = !clip.checked && !note.checked && !tasks.checked;
  }
  form.oninput = update;
  update();
  const close = () => { if (!committing) box.close(); };
  cancel.onclick = close;
  box.oncancel = event => { if (committing || !globalThis.confirm('放弃当前保存草稿？')) event.preventDefault(); };
  signal?.addEventListener('abort', close, { once: true });
  form.onsubmit = async event => {
    event.preventDefault();
    if (confirm.disabled) return;
    const name = heading.value.trim(), text = content.value.trim();
    const titles = tasks.checked ? taskLines(lines.value) : [];
    if ((clip.checked || note.checked) && (!name || !text)) {
      error.textContent = '请填写标题和正文';
      return;
    }
    if (tasks.checked && (!titles.length || titles.length > 50 || titles.some(t => t.length > 1000))) {
      error.textContent = '请填写 1 至 50 项待办，每项不超过 1000 字';
      return;
    }
    const saved = sources ? text + '\n\n## 参考来源\n\n' + sources : text;
    const now = Date.now();
    const entries = {};
    if (clip.checked) entries.ai = (old = { items: [] }) => {
      if (old.items.some(item => item.id === clipId)) return old;
      const item = {
        id: clipId, title: name, body: saved, type: 'clip', tool: model, note: transcript || '', snapshot: snapshot || '',
        rev: uid(), star: false, archived: false, history: [{ id: uid(), body: saved, time: now }],
      };
      return { ...old, items: [item, ...old.items] };
    };
    if (note.checked) {
      const body = snapshot ? saved + '\n\n## 请求快照\n\n' + snapshot : saved;
      entries.notes = (rows = []) => rows.some(item => item.id === noteId) ? rows :
        [{ id: noteId, title: name, body, updated: now, history: [], rev: 1 }, ...rows];
    }
    if (tasks.checked) entries.tasks = (rows = []) => {
      const active = new Set(rows.filter(t => !t.done && !t.deleted).map(t => t.title.trim()));
      return [...titles.filter(t => !active.has(t)).map(title => ({
        id: uid(), title, created: now, done: false, pinned: false, priority: '中', due: null, reminder: null,
      })), ...rows];
    };
    controls.forEach(control => control.disabled = true);
    try {
      await lock(async () => {
        if (!box.open || signal?.aborted) return;
        if (await verify?.() === false) throw Error('资料已变化，请重新选择');
        if (!box.open || signal?.aborted) return;
        committing = true;
        cancel.disabled = box.querySelector('.close').disabled = true;
        await writeBatch(entries);
      });
    } catch (e) {
      committing = false;
      cancel.disabled = box.querySelector('.close').disabled = false;
      controls.forEach(control => control.disabled = false);
      error.textContent = '保存失败，' + e.message;
      if (signal?.aborted) close();
      return;
    }
    if (!committing) return;
    box.close('saved');
    Object.keys(entries).forEach(broadcast);
    notify('研究成果已保存');
    if (entries.tasks) refreshTasks().catch(() => notify('已保存，请重新打开待办查看'));
  };
  return new Promise(resolve => box.addEventListener('close', () => {
    signal?.removeEventListener('abort', close);
    resolve(box.returnValue === 'saved');
  }, { once: true }));
}
