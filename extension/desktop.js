import {
  get,
  lock,
  writeBatch,
  change,
  esc,
  uid,
  modal,
  webUrl,
  imageData,
  notify,
  favicon,
} from './core.js';
export const engines = {
  Google: 'https://www.google.com/search?q=',
  百度: 'https://www.baidu.com/s?wd=',
  Bing: 'https://www.bing.com/search?q=',
  DuckDuckGo: 'https://duckduckgo.com/?q=',
};
const starters = [
  ['GitHub', 'github.com'],
  ['Gmail', 'mail.google.com'],
  ['YouTube', 'www.youtube.com'],
];
const retired = [
  ['知乎', 'www.zhihu.com'],
  ['哔哩哔哩', 'www.bilibili.com'],
  ['翻译', 'translate.google.com'],
  ['Figma', 'www.figma.com'],
];
// 旧数据没有标记默认项，仅在升级时移除未改动的顶层预设，每个最多一个。
async function loadDesktop() {
  return lock(async () => {
    const list = await get('desktop');
    if (list && (await get('desktopV2'))) return list;
    const desktop = list ?? defaults();
    for (const [title, domain] of retired) {
      const index = desktop.findIndex(
        (item) =>
          item.title === title && item.url === 'https://' + domain + '/' && !item.icon && !item.letters,
      );
      if (index >= 0) desktop.splice(index, 1);
    }
    await writeBatch({ desktop, desktopV2: true });
    return desktop;
  });
}
function defaults() {
  return starters.map(([title, domain]) => ({ id: uid(), title, url: 'https://' + domain + '/' }));
}
function icon(item) {
  if (item.children)
    return `<span class="folder">${item.children.slice(0, 4).map(icon).join('') || '＋'}</span>`;
  const host = new URL(item.url).hostname;
  const index = starters.findIndex(([, domain]) => host === domain);
  const logo = ['github', 'gmail', 'youtube'][index];
  const palette = ['#41877b', '#4168b9', '#7756b9', '#b35461', '#326c91', '#a46b30'];
  const hash = Array.from(host).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  const color = ['#252832', '#db5649', '#ed3434'][index] || palette[hash % palette.length];
  if (item.letters)
    return `<span class="tile double" style="--tile:${color}">${esc(item.letters)}</span>`;
  if (logo && !item.icon)
    return `<span class="tile" style="--tile:${color}"><img alt="" draggable="false" class="brand" src="icons/${logo}.svg"></span>`;
  return `<span class="tile" style="--tile:${color}">${esc(Array.from(item.title.trim() || host)[0].toUpperCase())}<img draggable="false" alt="" src="${esc(item.icon || favicon(item.url))}" class="${item.icon ? 'custom' : ''}"></span>`;
}
export function editSite(site, save, allowGroup = false) {
  const folder = site.children;
  const box = modal(
    allowGroup ? '添加' : folder ? '重命名分组' : site.id ? '编辑快捷方式' : '添加快捷方式',
    `<form class="stack">
 ${allowGroup ? '<div class="add-types"><button type="button" aria-pressed="true">添加网站</button><button type="button" aria-pressed="false">新建分组</button></div>' : ''}
 <label><span>${folder ? '分组名称' : '网站名称'}</span><input name="title" required maxlength="80" value="${esc(site.title)}"></label>
 ${
   folder
     ? ''
     : `<fieldset class="site-fields stack"><label>网址<input name="url" type="url" placeholder="https://" required value="${esc(site.url)}"></label>
 <label>图标<select name="mode">
 <option value="auto">自动获取网站图标</option>
 <option value="text">文字图标</option>
 <option value="file">本地图片</option>
 </select></label>
 <small data-auto>优先使用浏览器中的网站图标，缺失时显示名称首字。</small>
 <label hidden data-text>文字（最多两个字）<input name="letters" value="${esc(site.letters)}" placeholder="例如：运维"></label>
 <label hidden data-file>选择图片<input name="image" type="file" accept="image/*"></label></fieldset>`
 }
 ${allowGroup ? '<div class="add-actions"><button type="button">取消</button><button class="primary">添加网站</button></div>' : '<button class="primary">保存</button>'}</form>`,
  );
  const form = box.querySelector('form');
  const fields = form.querySelector('.site-fields');
  const types = form.querySelectorAll('.add-types button');
  if (allowGroup) form.querySelector('.add-actions button').onclick = () => box.close();
  types.forEach((button, index) => button.onclick = () => {
    types.forEach(b => b.setAttribute('aria-pressed', b === button));
    fields.hidden = fields.disabled = index === 1;
    form.querySelector('label span').textContent = index ? '分组名称' : '网站名称';
    form.elements.title.placeholder = index ? '例如：工作、学习' : '';
    form.querySelector('.primary').textContent = index ? '创建分组' : '添加网站';
    form.elements.title.focus();
  });
  if (!folder) {
    const mode = form.elements.mode;
    mode.value = site.icon ? 'file' : site.letters ? 'text' : 'auto';
    mode.onchange = () => {
      for (const key of ['auto', 'file', 'text'])
        form.querySelector('[data-' + key + ']').hidden = mode.value !== key;
    };
    mode.onchange();
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const title = form.elements.title.value.trim();
    if (!title) return notify('请填写名称');
    const item = { ...site, title, id: site.id || uid() };
    if (fields?.disabled) item.children = [];
    else if (!folder) {
      item.url = form.elements.url.value.trim();
      if (!webUrl(item.url)) return notify('请输入 http 或 https 网址');
      delete item.icon;
      delete item.letters;
      if (form.elements.mode.value === 'file') {
        const file = form.elements.image.files[0];
        if (!file && !site.icon) return notify('请选择图片，或切换为自动获取');
        item.icon = file ? await imageData(file, 128) : site.icon;
      }
      if (form.elements.mode.value === 'text') {
        item.letters = form.elements.letters.value.trim();
        if (!item.letters || Array.from(item.letters).length > 2) return notify('请输入一到两个字');
      }
    }
    await save(item);
    box.close();
  };
}
export async function addTabShortcuts(tabs, done) {
  const folders = (await loadDesktop()).filter(item => item.children);
  const box = modal('添加到桌面', `<form class="stack">
    <label>保存位置<select name="destination"><option>常用</option>
      ${folders.map(f => `<option>${esc(f.title)}</option>`).join('')}
      <option>新建分组…</option></select></label>
    <input name="folder" aria-label="分组名称" placeholder="分组名称" maxlength="80" hidden>
    <small>共 ${tabs.length} 个网页，同一位置的重复网址会自动跳过。</small>
    <button class="primary">确认添加</button></form>`);
  const form = box.querySelector('form');
  const {destination, folder} = form.elements;
  destination.onchange = () => {
    folder.hidden = destination.selectedIndex !== folders.length + 1;
    if (!folder.hidden) folder.focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const title = folder.value.trim();
    const create = !folder.hidden;
    if (create && !title) return notify('请填写分组名称');
    const target = folders[destination.selectedIndex - 1];
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    let added = 0;
    try {
      await change('desktop', list => {
        if (create) {
          if (title === '常用' || list.some(i => i.children && i.title === title)) throw Error('已有同名分组，请直接选择');
          list.push({id:uid(), title, children:[]});
        }
        const dest = create ? list.at(-1).children : target ? list.find(i => i.id === target.id)?.children : list;
        if (!dest) throw Error('分组已变更，请重新选择保存位置');
        const seen = new Set(dest.map(i => i.url));
        for (const {url, title} of tabs) {
          if (!webUrl(url) || seen.has(url)) continue;
          dest.push({id:uid(), url, title:title?.trim().slice(0,80) || new URL(url).hostname});
          seen.add(url);
          added++;
        }
        return list;
      });
      box.close();
      done();
      notify(`已添加 ${added} 个快捷方式` + (added < tabs.length ? `，跳过 ${tabs.length-added} 个重复网址` : ''));
    } finally { button.disabled = false; }
  };
}
const pageSize = 20;
export async function desktop(root, engine, saveEngine) {
  let items = await loadDesktop();
  let page = 0,
    folderId,
    drag,
    edgeTimer,
    hoverTimer,
    mergeTarget;
  root.innerHTML = `<div class="home">
 <div id="clock"><span></span><span>:</span><span></span></div><div id="date"></div>
 <form id="search" class="row"><select aria-label="搜索引擎">${Object.keys(engines)
   .map((k) => `<option>${k}</option>`)
   .join('')}</select>
 <input type="search" aria-label="搜索" placeholder="搜索或输入网址" required><button aria-label="搜索" class="plain"><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg></button></form>
 <section id="board"></section></div>`;
  const [hours,,minutes] = root.querySelector('#clock').children;
  const clock = () => {
    const now = new Date();
    hours.textContent = now.toTimeString().slice(0, 2);
    minutes.textContent = now.toTimeString().slice(3, 5);
    root.querySelector('#date').textContent = now.toLocaleDateString('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    });
  };
  clock();
  const timer = setInterval(clock, 1000);
  const search = root.querySelector('#search'),
    select = search.querySelector('select');
  select.value = engine || 'Google';
  select.onchange = () => saveEngine(select.value);
  search.onsubmit = (e) => {
    e.preventDefault();
    const q = search.querySelector('input').value.trim();
    if (q) location.assign(webUrl(q) ? q : engines[select.value] + encodeURIComponent(q));
  };
  function iconPixels(image) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 16, 16);
    return context.getImageData(0, 0, 16, 16).data;
  }
  const defaultIcon = new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(iconPixels(image));
    image.onerror = () => resolve(null);
    image.src = favicon('https://tabtab.invalid/');
  });
  const board = root.querySelector('#board');
  function locate(list, id) {
    for (const item of list) {
      if (item.id === id) return { item, parent: list };
      const child = item.children?.find((c) => c.id === id);
      if (child) return { item: child, parent: item.children };
    }
  }
  function draw() {
    const pages = Math.max(1, Math.ceil(items.length / pageSize));
    page = Math.min(page, pages - 1);
    const folder = items.find((i) => i.id === folderId);
    if (!folder) folderId = null;
    const list = folder ? folder.children : items.slice(page * pageSize, (page + 1) * pageSize);
    const folders = items.filter(i => i.children);
    board.innerHTML = `${folders.length ? `<nav class="folder-tabs" aria-label="桌面分组">
      <button id="back" aria-pressed="${!folder}">常用</button>
      ${folders.map(f => `<button data-folder="${esc(f.id)}" aria-pressed="${folderId === f.id}" title="${esc(f.title)}">${esc(f.title)}</button>`).join('')}
    </nav>` : ''}
 <div class="grid-sites">${list.map((i) => `<button class="site" draggable="true" data-id="${esc(i.id)}" title="${esc(i.title)}">${icon(i)}<span>${esc(i.title)}</span></button>`).join('')}
 <button class="site add"><span class="tile">＋</span><span>添加</span></button></div>
 ${!folder && pages > 1 ? `<div class="pages">${Array.from({ length: pages }, (_, n) => `<button data-page="${n}" aria-label="第 ${n + 1} 页" class="${page === n ? 'current' : ''}"></button>`).join('')}</div>` : ''}`;
    board.querySelectorAll('img:not(.brand)').forEach((img) => {
      const check = async () => {
        if (!img.naturalWidth) return img.remove();
        const pixels = iconPixels(img);
        if (!img.classList.contains('custom')) {
          const placeholder = await defaultIcon;
          if (placeholder && pixels.every((v, i) => v === placeholder[i])) return img.remove();
        }
        if (!img.isConnected) return;
        // 透明图标只按可见像素判断明暗，避免白标白底或黑标黑底。
        let visible = 0, light = 0, dark = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = pixels[i + 3];
          const brightness = pixels[i] * 0.21 + pixels[i + 1] * 0.72 + pixels[i + 2] * 0.07;
          visible += alpha;
          if (brightness > 205) light += alpha;
          if (brightness < 75) dark += alpha;
        }
        if (visible < 255 * 3 || pixels.every((v, i) => v === pixels[i % 4])) return img.remove();
        if (light > visible * 0.85) img.parentElement.classList.add('light-icon');
        if (dark > visible * 0.85) img.parentElement.classList.add('dark-icon');
        img.parentElement.classList.add('loaded');
      };
      img.onerror = () => img.remove();
      if (img.complete) check();
      else img.onload = check;
    });
  }
  async function update(fn) {
    const original = items;
    items = await change('desktop', (list) => {
      if (JSON.stringify(original) !== JSON.stringify(list)) throw Error('桌面已更新，请刷新后重试');
      fn(list);
      return list;
    });
    draw();
  }
  function add() {
    editSite({}, (item) =>
      update((list) => {
        if (item.children) {
          if (item.title === '常用' || list.some(i => i.children && i.title === item.title))
            throw Error('分组名称已存在，请换个名称');
          list.push(item);
          folderId = item.id;
        } else if (folderId) locate(list, folderId).item.children.push(item);
        else {
          list.splice((page + 1) * pageSize, 0, item);
          page = Math.floor(list.indexOf(item) / pageSize);
        }
      }),
      true,
    );
  }
  function menu(item) {
    const box = modal(
      item.title,
      `<div class="stack"><button id="edit">${item.children ? '重命名' : '编辑'}</button>
 ${folderId ? '<button id="out">移到桌面</button>' : ''}
 <button id="remove">${item.children ? '解散文件夹' : '删除快捷方式'}</button></div>`,
    );
    box.querySelector('#edit').onclick = () => {
      box.close();
      editSite(item, (edited) =>
        update((list) => {
          const { parent, item: old } = locate(list, item.id);
          parent[parent.indexOf(old)] = edited;
        }),
      );
    };
    box.querySelector('#remove').onclick = async () => {
      await update((list) => {
        const { parent, item: old } = locate(list, item.id);
        parent.splice(parent.indexOf(old), 1, ...(old.children || []));
      });
      box.close();
    };
    if (folderId)
      box.querySelector('#out').onclick = async () => {
        folderId = null;
        await move(item.id);
        box.close();
      };
  }
  board.onclick = (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.id === 'back' || button.dataset.folder) {
      folderId = button.dataset.folder || null;
      draw();
      return;
    }
    if (button.dataset.page != null) {
      page = Number(button.dataset.page);
      draw();
      return;
    }
    if (button.classList.contains('add')) return add();
    const item = locate(items, button.dataset.id).item;
    if (item.children) {
      folderId = item.id;
      draw();
    } else chrome.tabs.create({ url: item.url });
  };
  board.oncontextmenu = (e) => {
    e.preventDefault();
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (e.target.closest('.folder-tabs')) return;
    if (id) menu(locate(items, id).item);
    else add();
  };
  function move(id, targetId, mode = 'after') {
    if (id === targetId) return;
    return update((list) => {
      const { item, parent } = locate(list, id);
      parent.splice(parent.indexOf(item), 1);
      if (!targetId) {
        const dest = folderId ? locate(list, folderId).item.children : list;
        dest.splice(folderId ? dest.length : (page + 1) * pageSize - 1, 0, item);
        return;
      }
      const target = locate(list, targetId);
      const pos = target.parent.indexOf(target.item);
      if (mode === 'merge') {
        if (target.item.children) target.item.children.push(item);
        else list.splice(pos, 1, { id: uid(), title: '新文件夹', children: [target.item, item] });
      } else target.parent.splice(pos + Number(mode === 'after'), 0, item);
    });
  }
  function resetHover() {
    clearTimeout(hoverTimer);
    mergeTarget = null;
    board.querySelectorAll('[data-drop]').forEach((b) => delete b.dataset.drop);
  }
  function end() {
    clearTimeout(edgeTimer);
    edgeTimer = null;
    resetHover();
    drag = null;
    document.removeEventListener('dragover', over);
    document.removeEventListener('dragenter', over);
    document.removeEventListener('drop', drop);
    document.removeEventListener('dragend', end);
    document.removeEventListener('pointerdown', end, true);
  }
  function over(e) {
    if (!drag) return;
    e.preventDefault();
    const rect = board.getBoundingClientRect();
    const direction = e.clientX < rect.left + 32 ? -1 : e.clientX > rect.right - 32 ? 1 : 0;
    const leave = folderId && (direction || e.clientY < rect.top + 38 || e.clientY > rect.bottom);
    if (leave || (direction && page + direction >= 0 && (page + direction) * pageSize < items.length)) {
      if (!edgeTimer)
        edgeTimer = setTimeout(() => {
          if (leave) folderId = null;
          else page += direction;
          edgeTimer = null;
          resetHover();
          draw();
        }, 500);
    } else {
      clearTimeout(edgeTimer);
      edgeTimer = null;
    }
    const button = e.target.closest('#board [data-id]');
    if (!button || button.dataset.id === drag.id) {
      resetHover();
      return;
    }
    const bounds = button.getBoundingClientRect(),
      x = (e.clientX - bounds.left) / bounds.width;
    const center = !folderId && !drag.children && x > 0.27 && x < 0.73;
    if (center && mergeTarget === button) return;
    resetHover();
    if (center) {
      mergeTarget = button;
      hoverTimer = setTimeout(() => (button.dataset.drop = 'merge'), 350);
    }
    button.dataset.drop = x < 0.5 ? 'before' : 'after';
  }
  function drop(e) {
    e.preventDefault();
    const button = e.target.closest('#board [data-id]');
    const id = drag.id,
      mode = button?.dataset.drop;
    const outsideFolder = folderId && (e.target.closest('#back') || !board.contains(e.target));
    if (outsideFolder) folderId = null;
    end();
    if (outsideFolder || board.contains(e.target)) move(id, button?.dataset.id, mode);
  }
  board.ondragstart = (e) => {
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (!id) return;
    drag = locate(items, id).item;
    e.dataTransfer.setData('text/plain', drag.title);
    e.dataTransfer.effectAllowed = 'move';
    document.addEventListener('dragover', over);
    document.addEventListener('dragenter', over);
    document.addEventListener('drop', drop);
    document.addEventListener('dragend', end);
    document.addEventListener('pointerdown', end, true);
  };
  draw();
  return {
    dispose() {
      clearInterval(timer);
      end();
    },
    async refresh() {
      if (!drag) {
        items = (await get('desktop')) || [];
        draw();
      }
    },
  };
}
