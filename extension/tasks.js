import { scheduleTasks } from './reminders.js';
import { change, get, esc, modal, notify, uid } from './core.js';

const priorities = ['高', '中', '低'];
const reminders = [
  [0, '到期时'],
  [5, '提前 5 分钟'],
  [15, '提前 15 分钟'],
  [60, '提前 1 小时'],
];
const overdue = (t) => !t.done && t.due && t.due <= Date.now();
const date = (ms) =>
  new Date(ms).toLocaleString('zh-CN', { hour12: false, dateStyle: 'short', timeStyle: 'short' });
let rows = [],
  panel,
  pinned = false,
  filter = '全部';
const badge = document.createElement('b');
badge.className = 'todo-count';
export async function initTasks() {
  document.querySelector('#top [data-view=tasks]').append(badge);
  await refreshTasks();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshTasks();
  });
  scheduleTasks().catch(() => notify('待办提醒调度失败，请重新加载扩展'));
}
export async function refreshTasks() {
  const [items, keep] = await Promise.all([get('tasks'), get('taskPanel')]);
  rows = items || [];
  pinned = !!keep;
  syncPanel();
  draw();
}
const actionPaths = {
  restore: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2',
  delete: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  pin: 'M15 3l6 6-3 1-5 5-1 4-7-7 4-1 5-5zM8 16l-5 5',
  edit: 'M14 6l4 4M4 16L17 3l4 4L8 20l-5 1z',
};

function taskAction(action, label, pressed) {
  const path = actionPaths[action === 'purge' ? 'delete' : action];
  return `<button data-do="${action}" title="${label}" aria-label="${label}"
    ${pressed == null ? '' : `aria-pressed="${pressed}"`}>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>
  </button>`;
}

function draw() {
  const active = rows.filter((t) => !t.deleted);
  const done = active.filter((t) => t.done).length;
  badge.textContent = active.length - done;
  badge.hidden = done === active.length;
  if (!panel) return;
  panel.querySelector('progress').max = active.length || 1;
  panel.querySelector('progress').value = done;
  panel.querySelector('#summary').textContent = `已完成 ${done} / ${active.length}`;
  const matches =
    filter === '回收站'
      ? rows.filter((t) => t.deleted)
      : active.filter((t) => {
          if (filter === '已逾期') return overdue(t);
          if (filter === '已完成') return t.done;
          if (filter === '待完成') return !t.done;
          return true;
        });
  panel
    .querySelectorAll('[data-filter]')
    .forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.filter === filter));
  panel.querySelector('#tasks').innerHTML =
    matches
      .sort(
        (a, b) =>
          Number(a.done) - Number(b.done) ||
          Number(b.pinned) - Number(a.pinned) ||
          priorities.indexOf(a.priority || '中') - priorities.indexOf(b.priority || '中') ||
          (a.due || Infinity) - (b.due || Infinity) ||
          b.created - a.created,
      )
      .map((t) => {
        const reminder = reminders.find(([minutes]) => minutes === t.reminder);
        const priority = esc(t.priority || '中');
        const actions = t.deleted
          ? taskAction('restore', '恢复') + taskAction('purge', '永久删除')
          : taskAction('pin', t.pinned ? '取消置顶' : '置顶', !!t.pinned)
            + taskAction('edit', '编辑') + taskAction('delete', '删除');
        return `<div class="task" data-id="${esc(t.id)}">
          <div class="task-body">
            ${t.deleted ? esc(t.title) : `<label><input type="checkbox" ${t.done ? 'checked' : ''}><span>${esc(t.title)}</span></label>`}
            <small class="task-meta" title="创建于 ${date(t.created)}">
              <span data-level="${priority}">${priority}优先级</span>
              ${t.completed ? '完成于 ' + date(t.completed) : '创建于 ' + date(t.created)}
            </small>
            ${t.due ? `<small class="${overdue(t) ? 'late' : ''}">${overdue(t) ? '已逾期' : '截止'} ${date(t.due)}${reminder ? ' · ' + reminder[1] + '提醒' : ''}</small>` : ''}
          </div>
          <div class="task-actions">${actions}</div>
        </div>`;
      })
      .join('') || '<small>暂无任务</small>';
}
async function commit(fn) {
  let reschedule = false;
  const hasReminder = (task) => !task.done && !task.deleted && task.reminder != null;
  rows = await change('tasks', (items = []) => {
    reschedule = items.some(hasReminder);
    fn(items);
    return items;
  });
  draw();
  if (reschedule || rows.some(hasReminder)) {
    scheduleTasks().catch(() => notify('待办已保存，提醒调度失败，请重新加载扩展'));
  }
}
function edit(task) {
  const box = modal(
    task ? '编辑待办' : '新增待办',
    `<form class="stack">
 <label>待办内容<input name="title" required maxlength="1000" value="${esc(task?.title)}"></label>
 <label>优先级<select name="priority">${priorities.map((p) => `<option>${p}</option>`).join('')}</select></label>
 <label>截止时间（可选）<input name="due" type="datetime-local"></label>
 <label>系统提醒<select name="reminder"><option value="">不提醒</option>${reminders.map(([v, label]) => `<option value="${v}">${label}</option>`).join('')}</select></label>
 <button class="primary">保存</button></form>`,
  );
  const form = box.querySelector('form'),
    fields = form.elements;
  fields.priority.value = task?.priority || '中';
  fields.reminder.value = task?.reminder ?? '';
  if (task?.due)
    fields.due.value = new Date(task.due - new Date(task.due).getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const title = fields.title.value.trim();
    if (!title) return notify('请填写待办内容');
    const due = fields.due.value ? new Date(fields.due.value).getTime() : null;
    const reminder = fields.reminder.value === '' ? null : Number(fields.reminder.value);
    const changed = due !== task?.due || reminder !== task?.reminder;
    if (reminder !== null) {
      if (!due) return notify('请先选择截止时间');
      if (changed && due - reminder * 60000 <= Date.now())
        return notify('提醒时间已过，请调整截止时间或提前量');
      if (!(await chrome.permissions.request({ permissions: ['notifications'] })))
        return notify('通知权限未开启，可选择不提醒后保存');
    }
    const patch = { title, due, priority: fields.priority.value, reminder };
    form.querySelector('button').disabled = true;
    try {
      if (!task) filter = '全部';
      await commit((items) => {
        if (!task)
          return items.unshift({
            ...patch,
            id: uid(),
            created: Date.now(),
            pinned: false,
            done: false,
          });
        const latest = items.find((t) => t.id === task.id);
        if (
          !latest ||
          latest.deleted ||
          ['title', 'priority', 'due', 'reminder'].some((k) => task[k] !== latest[k])
        )
          throw Error('待办已变更，请重新打开编辑');
        Object.assign(latest, patch);
        if (changed) delete latest.notified;
      });
      box.close();
    } finally {
      form.querySelector('button').disabled = false;
    }
  };
}
async function operate(e) {
  const action = e.target.closest('[data-do]')?.dataset.do || (e.target.matches('input') ? 'check' : null);
  if (!action) return;
  const id = e.target.closest('.task').dataset.id;
  if (action === 'edit') return edit(rows.find((t) => t.id === id));
  if (action === 'purge' && !confirm('永久删除这条待办？')) return;
  await commit((items) => {
    const index = items.findIndex((t) => t.id === id);
    const t = items[index];
    if (!t) return;
    if (action === 'purge' && t.deleted) items.splice(index, 1);
    if (action === 'restore') delete t.deleted;
    if (action === 'delete') t.deleted = true;
    if (action === 'pin') t.pinned = !t.pinned;
    if (action === 'check') {
      t.done = e.target.checked;
      t.completed = t.done ? Date.now() : null;
    }
  });
}
const wide = matchMedia('(min-width: 1100px)');
wide.onchange = () => syncPanel();
export function syncPanel() {
  const dock = pinned && wide.matches && document.body.dataset.view === 'home';
  document.body.classList.toggle('task-docked', dock);
  if (dock && (!panel?.open || !panel.classList.contains('docked'))) {
    panel?.close();
    openPanel();
  }
  if (panel)
    panel.querySelector('[data-pin]').hidden = !wide.matches || document.body.dataset.view !== 'home';
  if (panel?.classList.contains('docked') && !dock) panel.close();
}
export function toggleTasks() {
  if (panel?.open)
    return panel.classList.contains('docked')
      ? panel.querySelector('#add-task').focus()
      : panel.close();
  openPanel();
}
function openPanel() {
  const dock = document.body.classList.contains('task-docked');
  const box = modal(
    '待办',
    `<div class="row"><small id="summary"></small><progress></progress><button class="action-btn" id="add-task"><svg aria-hidden="true" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.5"><path d="M8 2v12M2 8h12"/></svg>新增待办</button></div>
 <div class="row filters">${['全部', '待完成', '已完成', '已逾期', '回收站'].map((f) => `<button data-filter="${f}">${f}</button>`).join('')}</div>
 <div id="tasks" class="stack"></div>`,
    'drawer todos' + (dock ? ' docked' : ''),
    !dock,
  );
  panel = box;
  const pin = document.createElement('button');
  pin.dataset.pin = '';
  pin.className = 'action-btn';
  pin.textContent = pinned ? '取消固定' : '固定到桌面';
  pin.hidden = !wide.matches || document.body.dataset.view !== 'home';
  box.querySelector('.close').before(pin);
  async function setPin(value) {
    pinned = await change('taskPanel', () => value);
    box.close();
    syncPanel();
    if (!value) openPanel();
  }
  pin.onclick = () => setPin(!pinned);
  if (dock) box.querySelector('.close').hidden = true;
  box.querySelector('#add-task').onclick = () => edit();
  box.querySelector('.filters').onclick = (e) => {
    if (e.target.dataset.filter) {
      filter = e.target.dataset.filter;
      draw();
    }
  };
  box.querySelector('#tasks').onclick = operate;
  const interval = setInterval(draw, 30000);
  box.addEventListener('close', () => {
    clearInterval(interval);
    if (panel === box) panel = null;
  });
  draw();
}
