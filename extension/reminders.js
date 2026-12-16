import {get, lock, writeBatch} from './core.js';

// 仅调度最近一次提醒，启动和任务变更时重新核对。
export function scheduleTasks() {
  return lock(async () => {
    if (await get('pending')) return;
    const tasks = await get('tasks') || [];
    const allowed = await chrome.permissions.contains({permissions: ['notifications']});
    let next = Infinity;
    let changed = false;
    for (const task of tasks) {
      if (task.deleted || task.done || !task.due || task.reminder == null) continue;
      const when = task.due - task.reminder * 60000;
      if (task.notified === when) continue;
      if (when > Date.now()) {
        next = Math.min(next, when);
      } else if (allowed) {
        try {
          await chrome.notifications.create('task-' + task.id, {
            type: 'basic', iconUrl: 'icons/icon128.png', title: 'tabtab · 待办提醒',
            message: task.title + '\n截止 ' + new Date(task.due).toLocaleString('zh-CN')
          });
          task.notified = when;
          changed = true;
        } catch {
          next = Math.min(next, Date.now() + 60000);
        }
      }
    }
    if (changed) await writeBatch({tasks});
    if (Number.isFinite(next)) await chrome.alarms.create('tasks', {when:next});
    else await chrome.alarms.clear('tasks');
  });
}
