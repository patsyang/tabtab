import {captureVideo, youtubeId} from './youtube.js';
import {get, esc, modal, notify} from './core.js';

// 在所选页面的隔离环境执行，仅复制可见正文，不改动原页面。
function readPage(expected, limit) {
  if (location.href !== expected) return { error: '页面已跳转' };
  const main = document.querySelector('main, [role="main"]') || document.body;
  if (!main) return { error: '正文为空' };
  const github = location.hostname === 'github.com';
  const issue = github && /^\/[^/]+\/[^/]+\/(issues|pull)\/\d+/.test(location.pathname);
  const article = main.querySelectorAll('article');
  const root =
    (github && !issue && main.querySelector('#readme, [data-testid="readme"]')) ||
    (!issue && article.length === 1 && article[0]) ||
    main;
  if (!root.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return { error: '正文不可见' };
  const doc = document.implementation.createHTMLDocument(document.title);
  const skip =
    'input,textarea,select,button,script,style,noscript,nav,aside,footer,iframe,svg,template,[hidden],[aria-hidden=true],[role=navigation],[role=textbox],[role=banner],.advertisement,.ad-banner,.cookie-banner';
  function copy(node, parent) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(node.data);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(skip) || node.isContentEditable) return;
    if (node.tagName === 'A' && /^(get a demo|back to blogs?|返回博客)$/i.test(node.textContent.trim()))
      return;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return;
    const el = doc.importNode(node, false);
    parent.append(el);
    for (const child of node.childNodes) copy(child, el);
  }
  copy(root, doc.body);
  function textOf(el) {
    const parts = [];
    function walk(node, pre = false) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(pre ? node.data : node.data.replace(/\s+/g, ' '));
        return;
      }
      const block = /^(DIV|SECTION|ARTICLE|P|H[1-6]|PRE|LI|TR|BR|BLOCKQUOTE|DT|DD|HEADER|HR)$/.test(
        node.nodeName,
      );
      if (block) parts.push('\n');
      if (node.nodeName === 'LI') parts.push('- ');
      for (const child of node.childNodes) walk(child, pre || node.nodeName === 'PRE');
      if (block) parts.push('\n');
      if (/^T[DH]$/.test(node.nodeName)) parts.push('\t');
    }
    walk(el);
    return parts
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  let body = textOf(doc.body);
  if (!github && !doc.querySelector('pre,table,.markdown-body,[role=grid]') && doc.querySelector('p')) {
    try {
      const result = new Readability(doc, { serializer: (el) => textOf(el) }).parse();
      if (result?.content && (root === document.body || result.content.length >= body.length * 0.9))
        body = result.content;
    } catch {
      /* 保留可见正文 */
    }
  }
  if (new Blob([body]).size > limit) return { error: '正文超过 2 MiB，请移除该页' };
  return { body };
}

export async function verifyTabs(tabs) {
  const live = new Map((await chrome.tabs.query({})).map((t) => [t.id, t]));
  for (const tab of tabs) {
    const current = live.get(tab.id);
    if (current?.url !== tab.url || (current.pendingUrl && current.pendingUrl !== tab.url))
      throw Error('页面已关闭或跳转，请重新选择：' + tab.title);
  }
  // 通过文档 ID 检查同址刷新，核验时仅读取地址。
  await Promise.all(
    tabs
      .filter((t) => t.documentId)
      .map(async (tab) => {
        try {
          const [frame] = await chrome.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [tab.documentId] },
            args:[tab.youtube?.videoId || null],
            func: id => !id || document.querySelector('ytd-watch-flexy[video-id="' + id + '"]') ? location.href : null,
          });
          if (frame?.result === tab.url) return;
        } catch {}
        throw Error('页面已刷新或权限已变化，请重新采集：' + tab.title);
      }),
  );
}

export const pageLimit = 2 * 1024 * 1024;

export async function capture(tab, signal) {
  const video = youtubeId(tab.url);
  if (video !== null) return captureVideo(tab, video, pageLimit, signal);
  if (!/^(https?|file):/.test(tab.url))
    return { error: '浏览器内部页无法读取，请粘贴正文或补图。', manual: true };
  if (tab.url.startsWith('file:') && !/\.html?$/i.test(new URL(tab.url).pathname))
    return { error: '仅支持本地 HTML 文件，请粘贴正文或补图。', manual: true };
  try {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ['vendor/Readability.js'] });
    const [{ result, documentId }] = await chrome.scripting.executeScript({
      target,
      func: readPage,
      args: [tab.url, pageLimit],
    });
    if (result && !result.error) return { ...result, documentId };
    return { error: result?.error || '未能读取正文' };
  } catch {
    return { error: '无法访问该标签页，请检查站点权限或重新选择页面。' };
  }
}


export const sourceLabel = {page:'网页',note:'笔记',clip:'AI 收藏'};

export async function librarySources() {
  const [ai, notes] = await Promise.all([get('ai'), get('notes')]);
  return [
    ...(notes || []).filter(n => !n.deleted && n.body).map(n => ({...n, kind:'note'})),
    ...(ai?.items || []).filter(c => c.type === 'clip' && !c.archived).map(c => ({...c, kind:'clip'}))
  ].map(({id,kind,rev,title,body,updated,history}) => ({
    id,kind,rev,title:title || '未命名笔记',body,updated:updated ?? history?.at(-1)?.time
  }));
}

export const identity = s => s.kind + ':' + s.id;

export async function verifySources(sources) {
  const pages = sources.filter(s => s.kind === 'page');
  if (pages.length) await verifyTabs(pages);
  if (pages.length === sources.length) return;
  const live = new Map((await librarySources()).map(s => [identity(s),s]));
  for (const s of sources) {
    if (s.kind === 'page') continue;
    const now = live.get(identity(s));
    if (!now || now.rev !== s.rev || now.updated !== s.updated || now.title !== s.title ||
        now.body !== (s.original ?? s.body))
      throw Error('资料已修改、删除或归档，请移除后重新选择「' + s.title + '」');
  }
}

export async function chooseSources(selected, initial = 'note') {
  const [tabs, library] = await Promise.all([chrome.tabs.query({}), librarySources()]);
  const unique = new Map();
  for (const t of tabs) {
    if (/^(https?|file):/.test(t.url) && (!unique.has(t.url) || selected.some(s => s.kind === 'page' && s.id === t.id)))
      unique.set(t.url,t);
  }
  const pages = [...unique.values()].map(({id,url,title,lastAccessed}) =>
    ({id,url,title:title || url,kind:'page',updated:lastAccessed}));
  const rows = [...pages,...library];
  const chosen = new Map(selected.map(s => [identity(s),s]));
  const available = new Set(rows.map(identity));
  for (const s of selected) if (!available.has(identity(s))) rows.push(s);
  const box = modal('添加资料', `<div class="ai stack source-picker">
    <div class="row ai-tabs">${Object.entries(sourceLabel).map(([id,label]) =>
      `<button data-type="${id}">${label}</button>`).join('')}</div>
    <input type="search" placeholder="搜索标题或内容" aria-label="搜索可用资料">
    <div class="ai-list"></div>
    <div class="row"><small data-count></small><button data-cancel>取消</button><button class="primary">确认选择</button></div>
  </div>`, 'prompt-editor');
  const input = box.querySelector('input'), list = box.querySelector('.ai-list');
  const tabsUI = box.querySelectorAll('[data-type]');
  let kind = initial;
  function count() {
    box.querySelector('[data-count]').textContent = '本次分析已选 ' + chosen.size + ' 项';
  }
  function draw() {
    tabsUI.forEach(b => b.setAttribute('aria-pressed',b.dataset.type === kind));
    const query = input.value.trim().toLowerCase();
    list.replaceChildren();
    for (const s of rows) {
      if (s.kind !== kind || !(s.title + ' ' + (s.body || s.url)).toLowerCase().includes(query)) continue;
      const id = identity(s), row = document.createElement('label');
      const time = s.updated ? new Date(s.updated).toLocaleDateString() + ' · ' : '';
      row.className = 'ai-source';
      row.innerHTML = `<input type="checkbox"><span>${esc(s.title)}<small>${esc(time + (s.body || s.url || '').slice(0,100))}</small></span>`;
      const check = row.firstElementChild;
      check.checked = chosen.has(id);
      check.disabled = !available.has(id) && !check.checked;
      check.onchange = () => {
        if (check.checked && kind === 'page' && [...chosen.values()].filter(x => x.kind === 'page').length >= 20) {
          check.checked = false;
          return notify('最多选择 20 个网页');
        }
        if (check.checked) chosen.set(id,s);
        else chosen.delete(id);
        if (!available.has(id)) check.disabled = true;
        count();
      };
      list.append(row);
    }
    if (!list.childElementCount) list.textContent = '没有匹配的' + sourceLabel[kind];
    list.scrollTop = 0;
    count();
  }
  tabsUI.forEach(b => b.onclick = () => { kind = b.dataset.type; input.value = ''; draw(); });
  input.oninput = draw;
  draw();
  input.focus();
  return new Promise(resolve => {
    box.querySelector('[data-cancel]').onclick = () => box.close();
    box.querySelector('.primary').onclick = () => box.close('select');
    box.addEventListener('close', () => resolve(box.returnValue === 'select' ? [...chosen.values()] : null), {once:true});
  });
}
