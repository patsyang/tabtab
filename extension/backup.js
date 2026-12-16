import { lock, writeBatch, get, modal, webUrl, download, notify } from './core.js';
import { validateAI } from './ai-library.js';
import { validateModels } from './ai-client.js';
import { engines } from './desktop.js';

const keys = ['desktop', 'tasks', 'notes', 'ai', 'wallpaper', 'taskPanel', 'topics'];
const text = (x) => typeof x === 'string';
const image = (x) => text(x) && /^data:image\/webp;base64,[a-zA-Z0-9+/=]+$/.test(x);
const rows = (list, check) =>
  Array.isArray(list) &&
  list.every((x) => x && text(x.id) && x.id && check(x)) &&
  new Set(list.map((x) => x.id)).size === list.length;
const site = (x) =>
  text(x.title) &&
  webUrl(x.url) &&
  (x.letters === undefined || (text(x.letters) && Array.from(x.letters).length <= 2)) &&
  (!x.icon || image(x.icon)) &&
  !x.children;
const revision = (x) => text(x.title) && text(x.body) && Number.isFinite(x.updated);
function validTopics(state) {
  const valid = rows => Array.isArray(rows) && rows.every(pair =>
    Array.isArray(pair) && pair.length === 2 && webUrl(pair[0]) &&
    text(pair[1]) && pair[1].trim() && pair[1].length <= 48);
  return state === undefined || (state && text(state.rev) && valid(state.entries) &&
    (state.previous === undefined || valid(state.previous)));
}
function validate({ format, version, data, local }) {
  if (format !== 'TabTab' || version !== 1 || !data || !local) return false;
  const { theme, engine, opacity, blur, mask } = local.prefs;
  return (
    Object.keys(local).every((k) => ['deferred', 'prefs', 'models'].includes(k)) &&
    ['system', 'light', 'dark'].includes(theme) &&
    Object.hasOwn(engines, engine) &&
    [opacity, mask, blur].every((x) => Number.isFinite(x) && x >= 0 && x <= 100) &&
    rows(local.deferred, (t) => text(t.title) && webUrl(t.url)) &&
    Array.isArray(local.models) &&
    validateModels(local.models) &&
    validateAI(data.ai) && validTopics(data.topics) &&
    (data.taskPanel === undefined || typeof data.taskPanel === 'boolean') &&
    (!data.wallpaper || image(data.wallpaper)) &&
    rows(data.desktop, (s) => site(s) || (text(s.title) && rows(s.children, site))) &&
    rows(
      data.desktop.flatMap((s) => [s, ...(s.children || [])]),
      () => true,
    ) &&
    rows(
      data.tasks,
      (t) => text(t.title) && typeof t.done === 'boolean' && Number.isFinite(t.created) &&
      (t.priority == null || ['高','中','低'].includes(t.priority)) &&
      (t.due == null || Number.isFinite(t.due)) &&
      (t.reminder == null || (t.due && [0,5,15,60].includes(t.reminder))),
    ) &&
    rows(
      data.notes,
      (n) =>
        revision(n) && (n.group === undefined || text(n.group)) &&
        Number.isInteger(n.rev) && Array.isArray(n.history) && n.history.every(revision),
    )
  );
}
export const initial = { theme: 'system', engine: 'Google', opacity: 85, mask: 28, blur: 0 };
async function snapshot() {
  const data = {};
  for (const key of keys) data[key] = await get(key);
  for (const key of ['desktop', 'tasks', 'notes']) data[key] ??= [];
  const local = await chrome.storage.local.get({ prefs: initial, deferred: [], models: [] });
  return { format: 'TabTab', version: 1, data, local };
}
function values(snapshot) {
  return Object.fromEntries(keys.map((key) => [key, snapshot.data[key]]));
}
async function rollback(previous, keys = {}) {
  await chrome.storage.local.set({ ...previous.local, ...keys });
  await writeBatch({ ...values(previous), pending: undefined });
}
export async function recover() {
  await lock(async () => {
    const pending = await get('pending');
    if (pending) await rollback(pending);
  });
}
export async function exportAll() {
  const backup = await lock(snapshot);
  if (!validate(backup)) throw Error('数据校验失败，请检查现有数据');
  download('TabTab-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(backup));
}
export async function restore(file) {
  let next;
  try {
    next = file ? JSON.parse(await file.text()) : await get('previous');
    if (!next && !file) return notify('暂无恢复前副本');
    if (!validate(next)) throw Error();
  } catch {
    return notify('备份格式或版本不匹配，数据未变更');
  }
  const { desktop, notes, tasks, ai } = next.data;
  const box = modal(
    file ? '恢复完整备份' : '恢复上次副本',
    `<div class="stack"><p>桌面 ${desktop.length} 项 · 笔记 ${notes.length} 篇 · 待办 ${tasks.length} 项 · AI 资料 ${ai?.items.length || 0} 条</p>
 <p>将替换当前数据与设置。请先保存其他页面的编辑。本机将保留一份恢复前副本，已记住的模型密钥将清除。</p>
 <button class="primary">确认替换</button></div>`,
  );
  const confirm = box.querySelector('.primary');
  confirm.onclick = async () => {
    confirm.disabled = true;
    try {
      await lock(async () => {
        const previous = await snapshot();
        // 仅在本次恢复失败时使用，不写到备份或待恢复记录。
        const originalKeys = await chrome.storage.local.get('modelKeys');
        await writeBatch({ ...values(next), pending: previous });
        try {
          await chrome.storage.local.set({...next.local, modelKeys: []});
          // 从网页摘录首次进入时，桌面还未初始化。恢复的图标不再执行旧预设清理。
          await writeBatch({ previous, pending: undefined, desktopV2: true });
        } catch (error) {
          await rollback(previous, originalKeys);
          throw error;
        }
      });
      new BroadcastChannel('tabtab').postMessage('restored');
      location.reload();
    } catch (error) {
      confirm.disabled = false;
      notify('恢复失败，请重新加载后检查数据');
    }
  };
}
