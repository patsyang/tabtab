import { change, get, listen, lock, notify, esc, imageData, modal, download } from './core.js';
import { importLibrary } from './ai-library.js';
import { renderDashboard } from './app.js';
import { desktop, editSite, engines } from './desktop.js';
import { initial, recover, exportAll, restore } from './backup.js';
import { notes } from './journal.js';
import { initTasks, toggleTasks, refreshTasks, syncPanel } from './tasks.js';
import { models } from './ai-client.js';

const $ = (s) => document.querySelector(s);
window.addEventListener('unhandledrejection', (e) => notify(e.reason?.message || '操作失败，请重试'));
const paths = {
  home: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  tabs: 'M8 8h13v13H8z M16 5V3H3v13h2',
  ai: 'M11 3Q11 12 2 12Q11 12 11 21Q11 12 20 12Q11 12 11 3M19 2v6M16 5h6',
  notes: 'M19 14l-6 6H4V4h16v10h-6v6M8 8h8M8 12h3',
  tasks: 'M20 12v8H4V4h11M9 10l4 4 8-10',
  settings:
    'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
};
function nav(key, title) {
  return `<button data-view="${key}" title="${title}"><svg viewBox="0 0 24 24"><path d="${paths[key]}"/></svg><span>${title}</span></button>`;
}
$('#top').innerHTML =
  `<strong><img src="icons/icon.svg" width="28" height="28" alt="">tabtab</strong><div class="switcher">${nav('home', '桌面')}${nav('tabs', '标签管理')}${nav('ai', 'AI 工作台')}</div>
<div class="tools">${nav('notes', '笔记')}${nav('tasks', '待办')}${nav('settings', '设置')}</div>`;
const media = matchMedia('(prefers-color-scheme: dark)');
let prefs, home, dispose, current;
function apply() {
  document.documentElement.dataset.theme =
    prefs.theme === 'system' ? (media.matches ? 'dark' : 'light') : prefs.theme;
  const wall = $('#wall');
  document.body.classList.toggle(
    'photo',
    wall.style.backgroundImage.startsWith('url(') && prefs.opacity > 0,
  );
  wall.style.opacity = prefs.opacity / 100;
  wall.style.filter = `blur(${prefs.blur}px)`;
  wall.style.boxShadow = `inset 0 0 0 100vmax rgb(0 0 0 / ${prefs.mask}%)`;
}
media.onchange = apply;
async function preference(key, value) {
  await lock(async () => {
    const old = await chrome.storage.local.get({ prefs: initial });
    prefs = { ...old.prefs, [key]: value };
    await chrome.storage.local.set({ prefs });
  });
  apply();
}
async function wallpaper() {
  const data = await get('wallpaper');
  $('#wall').style.backgroundImage = data ? `url("${data}")` : 'none';
  apply();
}
async function useImage(file) {
  const data = file ? await imageData(file, 3200) : undefined;
  await change('wallpaper', () => data);
  await wallpaper();
  notify(file ? '桌面壁纸已更新' : '已恢复默认背景');
}
function gallery() {
  const box = modal(
    'Unsplash 壁纸',
    `<form class="stack">
 <input type="password" placeholder="Unsplash Access Key" required autocomplete="off">
 <select><option value="nature">自然</option><option value="architecture">建筑</option><option value="minimal">极简</option><option value="abstract">抽象</option></select>
 <button>加载图片</button></form><div class="gallery"></div>`,
  );
  const form = box.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const allowed = await chrome.permissions.request({
      origins: ['https://api.unsplash.com/*', 'https://images.unsplash.com/*'],
    });
    if (!allowed) return notify('需要允许访问 Unsplash');
    const headers = { Authorization: 'Client-ID ' + form.querySelector('input').value.trim() };
    const res = await fetch(
      'https://api.unsplash.com/search/photos?orientation=landscape&query=' +
        form.querySelector('select').value,
      { headers },
    );
    if (!res.ok) return notify('无法加载图库，请检查访问密钥和网络');
    const grid = box.querySelector('.gallery');
    grid.replaceChildren();
    for (const photo of (await res.json()).results) {
      const entry = document.createElement('div');
      entry.innerHTML = `<button><img alt="选择壁纸" src="${esc(photo.urls.small)}"></button><a target="_blank" rel="noreferrer" href="${esc(photo.user.links.html)}?utm_source=tabtab&utm_medium=referral">${esc(photo.user.name)}</a> · Unsplash`;
      entry.querySelector('button').onclick = async () => {
        const url = new URL(photo.links.download_location);
        if (url.origin !== 'https://api.unsplash.com') return;
        await fetch(url, { headers });
        const pic = await fetch(photo.urls.regular);
        if (!pic.ok) return notify('图片下载失败');
        await useImage(await pic.blob());
        box.close();
      };
      grid.append(entry);
    }
  };
}
async function settings(root) {
  root.innerHTML = `<div id="settings"><h1>设置</h1>
 <div class="settings-grid"><div class="stack"><section class="panel stack"><h3>外观与搜索</h3>
 <label>主题<select id="theme"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>
 <label>搜索引擎<select id="engine">${Object.keys(engines)
   .map((k) => `<option>${k}</option>`)
   .join('')}</select></label>
 <details><summary>如何重新显示 Chrome 页脚？</summary>
 <small>在新标签页右下角打开「自定义 Chrome」，进入「页脚」，开启「在新标签页上显示页脚」。如果看不到入口，可先在扩展管理中暂时停用 tabtab，设置后再启用。</small>
 </details></section>
 <section class="panel stack"><h3>桌面壁纸</h3><div class="row"><button id="upload">本地图片</button><button id="online">Unsplash</button><button id="reset">恢复默认</button></div>
 <input type="file" accept="image/*" id="picture" hidden>
 ${[
   ['opacity', '不透明度'],
   ['mask', '遮罩'],
   ['blur', '模糊'],
 ]
   .map(
     ([id, label]) =>
       `<label>${label}<input type="range" id="${id}" max="${id === 'blur' ? 40 : 100}"></label>`,
   )
   .join('')}
 </section></div>
 <div class="panel" id="model-settings"></div>
 <section class="panel stack" id="data-management"><header class="row"><h3>数据管理</h3>
 <small>文件以明文保存，请妥善保管。完整备份不含模型 API 密钥。</small></header>
 <div><h4>完整备份</h4>
 <small>包含桌面、笔记、待办、AI 资料等本地数据和设置。恢复将替换当前数据。</small>
 <div class="row"><button class="primary" id="export">导出完整备份</button><button id="import">从备份恢复</button></div>
 <input id="backup" type="file" accept=".json" hidden></div>
 <div><h4>AI 资料库</h4><small>包含提示词、AI 收藏及历史版本。合并导入时保留本地已有记录。</small>
 <div class="row"><button id="export-ai">导出 AI 资料 JSON</button><button id="merge-ai">合并导入</button></div>
 <input id="ai-file" type="file" accept=".json" hidden></div>
 <div><h4>笔记</h4><small>包含分组、历史版本和回收站。仅供导出，恢复笔记请使用完整备份。</small>
 <div class="row"><button id="export-notes">导出笔记 JSON</button></div></div>
 <div id="previous-backup" hidden><h4>恢复前副本</h4><small>仅保留最近一次完整恢复前的数据，不含模型密钥。</small>
 <div class="row"><button id="undo">恢复上次副本</button></div></div></section></div></div>`;
  for (const key of Object.keys(initial)) {
    const input = root.querySelector('#' + key);
    input.value = prefs[key];
    input.onchange = () => preference(key, input.type === 'range' ? Number(input.value) : input.value);
  }
  $('#upload').onclick = () => $('#picture').click();
  $('#picture').onchange = (e) => {
    if (e.target.files[0]) useImage(e.target.files[0]);
  };
  $('#online').onclick = gallery;
  $('#reset').onclick = () => useImage();
  $('#export').onclick = exportAll;
  $('#import').onclick = () => $('#backup').click();
  $('#backup').onchange = (e) => {
    if (e.target.files[0]) restore(e.target.files[0]);
    e.target.value = '';
  };
  $('#undo').onclick = () => restore();
  $('#export-ai').onclick = async () => {
    const saved = await get('ai');
    download('TabTab-AI.json', JSON.stringify({format: 'TabTab-AI', items: saved?.items ?? []}));
  };
  $('#export-notes').onclick = async () =>
    download('TabTab-笔记.json', JSON.stringify((await get('notes')) || [], null, 2));
  const aiFile = $('#ai-file');
  $('#merge-ai').onclick = () => aiFile.click();
  aiFile.onchange = () => {
    const file = aiFile.files[0];
    aiFile.value = '';
    if (file) importLibrary(file);
  };
  const previous = $('#previous-backup');
  previous.hidden = !await get('previous');
  if (!root.isConnected) return;
  await models($('#model-settings'));
}
async function navigate(view, capture) {
  if (view === 'notes') return notes();
  if (view === 'tasks') return toggleTasks();
  if (current === view) return;
  if (dispose?.canLeave && !dispose.canLeave()) return;
  dispose?.();
  dispose = home = null;
  current = view;
  document.body.dataset.view = view;
  syncPanel();
  $('#tabs').hidden = view !== 'tabs';
  for (const b of document.querySelectorAll('#top [data-view]'))
    b.classList.toggle('active', b.dataset.view === view);
  const root = document.createElement('div');
  $('#workspace').replaceChildren(root);
  if (view === 'tabs') return renderDashboard();
  if (view === 'settings') return settings(root);
  if (view === 'home') {
    const controller = await desktop(root, prefs.engine, (v) => preference('engine', v));
    if (!root.isConnected) return controller.dispose();
    home = controller;
    dispose = controller.dispose;
  } else {
    root.id = 'ai-root';
    const { mountAI } = await import('./ai.js');
    if (!root.isConnected) return;
    const cleanup = await mountAI(root, capture);
    if (root.isConnected) dispose = cleanup;
    else cleanup?.();
  }
}
async function init() {
  await recover();
  await initTasks();
  prefs = (await chrome.storage.local.get({ prefs: initial })).prefs;
  apply();
  await wallpaper();
  const token = location.hash.slice(1);
  const draft = token ? (await chrome.storage.session.get(token))[token] : null;
  if (token) {
    history.replaceState(null, '', location.pathname);
    await chrome.storage.session.remove(token);
  }
  $('#top').onclick = (e) => {
    const view = e.target.closest('button')?.dataset.view;
    if (view) navigate(view);
  };
  await navigate(draft?.body ? 'ai' : 'home', draft);
  if (draft && !draft.body)
    editSite(draft, async (item) => {
      await change('desktop', (list = []) => [item, ...list]);
      await home?.refresh();
    });
  listen((key) => {
    if (['tasks','taskPanel','restored'].includes(key)) refreshTasks();
    if (key === 'topics' && current === 'tabs') renderDashboard();
    if (key === 'desktop') home?.refresh();
    if (key === 'wallpaper') wallpaper();
    if (key === 'restored') notify('数据已恢复，请重新加载此页');
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.prefs) {
      prefs = changes.prefs.newValue || initial;
      apply();
      const search = $('#search select');
      if (search) search.value = prefs.engine;
    }
  });
  let tabRefresh;
  function refreshVisibleTabs() {
    if (document.hidden || current !== 'tabs') return;
    clearTimeout(tabRefresh);
    tabRefresh = setTimeout(() => {
      if (!document.hidden && current === 'tabs') renderDashboard();
    }, 180);
  }
  chrome.tabs.onCreated.addListener(refreshVisibleTabs);
  chrome.tabs.onRemoved.addListener(refreshVisibleTabs);
  chrome.tabs.onReplaced.addListener(refreshVisibleTabs);
  chrome.tabs.onUpdated.addListener((id, changes) => {
    if (changes.url || changes.status === 'complete') refreshVisibleTabs();
  });
  document.addEventListener('visibilitychange', () => {
    clearTimeout(tabRefresh);
    if (!document.hidden && current === 'tabs') renderDashboard();
  });
}
init();
