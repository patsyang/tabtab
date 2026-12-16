import {scheduleTasks} from './reminders.js';

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'tasks') scheduleTasks();
});
chrome.runtime.onStartup.addListener(scheduleTasks);
chrome.runtime.onInstalled.addListener(scheduleTasks);
chrome.permissions.onAdded.addListener(scheduleTasks);
/**
 * background.js — Service Worker for Badge Updates
 *
 * Chrome's "always-on" background script for Tab Out.
 * Its only job: keep the toolbar badge showing the current open tab count.
 *
 * Since we no longer have a server, we query chrome.tabs directly.
 * The badge counts real web tabs (skipping chrome:// and extension pages).
 *
 * Color coding gives a quick at-a-glance health signal:
 *   Green  (#3d7a4a) → 1–10 tabs  (focused, manageable)
 *   Amber  (#b8892e) → 11–20 tabs (getting busy)
 *   Red    (#b35a5a) → 21+ tabs   (time to cull!)
 */

// ─── Badge updater ────────────────────────────────────────────────────────────

/**
 * updateBadge()
 *
 * Counts open real-web tabs and updates the extension's toolbar badge.
 * "Real" tabs = not chrome://, not extension pages, not about:blank.
 */
async function updateBadge() {
  try {
    const tabs = await chrome.tabs.query({});

    // Only count actual web pages — skip browser internals and extension pages
    const count = tabs.filter(t => {
      const url = t.url || '';
      return (
        !url.startsWith('chrome://') &&
        !url.startsWith('chrome-extension://') &&
        !url.startsWith('about:') &&
        !url.startsWith('edge://') &&
        !url.startsWith('brave://')
      );
    }).length;

    // Don't show "0" — an empty badge is cleaner
    await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });

    if (count === 0) return;

    // Pick badge color based on workload level
    let color;
    if (count <= 10) {
      color = '#3d7a4a'; // Green — you're in control
    } else if (count <= 20) {
      color = '#b8892e'; // Amber — things are piling up
    } else {
      color = '#b35a5a'; // Red — time to focus and close some tabs
    }

    await chrome.action.setBadgeBackgroundColor({ color });

  } catch {
    // If something goes wrong, clear the badge rather than show stale data
    chrome.action.setBadgeText({ text: '' });
  }
}

// ─── Event listeners ──────────────────────────────────────────────────────────

// Update badge when the extension is first installed
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  updateBadge();
  chrome.contextMenus.create({id:'clip', title:'收藏选中文字到 tabtab', contexts:['selection']});
  chrome.contextMenus.create({id:'study-shot', title:'截取可见区域到 tabtab', contexts:['page','image','video','selection','link' ]});
});

// Update badge when Chrome starts up
chrome.runtime.onStartup.addListener(() => {
  updateBadge();
});

// Update badge whenever a tab is opened
chrome.tabs.onCreated.addListener(() => {
  updateBadge();
});

// Update badge whenever a tab is closed
chrome.tabs.onRemoved.addListener(() => {
  updateBadge();
});

// Update badge when a tab's URL changes (e.g. navigating to/from chrome://)
chrome.tabs.onUpdated.addListener(() => {
  updateBadge();
});

// ─── Initial run ─────────────────────────────────────────────────────────────

// Run once immediately when the service worker first loads
updateBadge();

async function openDraft(tab, selection) {
  if (!/^https?:/.test(tab.url)) {
    await chrome.tabs.create({url:chrome.runtime.getURL('index.html')});
    return;
  }
  const id=crypto.randomUUID();
  const draft={title:tab.title, url:tab.url};
  if (selection) {
    draft.body=selection;
    const url=new URL(tab.url);
    draft.url=url.origin+url.pathname;
  }
  await chrome.storage.session.set({[id]:draft});
  await chrome.tabs.create({url:chrome.runtime.getURL('index.html')+'#'+id});
}
chrome.action.onClicked.addListener(tab=>openDraft(tab));
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(info.menuItemId==='clip')openDraft(tab,info.selectionText);
  if(info.menuItemId==='study-shot')captureStudy(tab,info.pageUrl);
});

async function captureStudy(tab, pageUrl) {
  const key = 'study-shot-' + tab.id;
  const ticket = (await chrome.storage.session.get(key))[key];
  if (!ticket || ticket.expires < Date.now()) {
    await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>alert('请先在 tabtab 的来源中点击「去网页截图」，再使用右键截图。')}).catch(()=>{});
    return;
  }
  const send = payload => chrome.runtime.sendMessage({type:'study-shot', token:ticket.token, ...payload});
  async function check() {
    const owner=await chrome.tabs.get(ticket.owner);
    if(owner.windowId!==ticket.ownerWindow||ticket.url!==pageUrl||ticket.expires<Date.now()||
      (await chrome.storage.session.get(key))[key]?.token!==ticket.token)throw Error();
    const [active] = await chrome.tabs.query({active:true,windowId:tab.windowId});
    if (active?.id !== tab.id || active.url !== pageUrl || active.pendingUrl) throw Error();
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId:tab.id, documentIds:[ticket.documentId]}, func:()=>location.href
    });
    if (frame?.result !== pageUrl) throw Error();
  }
  try {
    if (!await send({probe:true,url:pageUrl})) return;
    let payload;
    try {
      await check();
      const data = await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
      await check();
      payload = {data};
    } catch {
      payload = {error:'截图失败，页面可能已切换或刷新，请重新选择来源或粘贴截图'};
    }
    if (await send(payload)) {
      const owner = await chrome.tabs.update(ticket.owner,{active:true});
      await chrome.windows.update(owner.windowId,{focused:true});
    }
  } catch {
    // 发起截图的抽屉已关闭。
  } finally {
    if ((await chrome.storage.session.get(key))[key]?.token === ticket.token)
      await chrome.storage.session.remove(key);
  }
}
