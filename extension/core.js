export const uid = () => crypto.randomUUID();
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export function favicon(url) {
  return chrome.runtime.getURL('_favicon/') + '?size=64&pageUrl=' + encodeURIComponent(url);
}
export function webUrl(url) {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
}
let dbPromise;
function connect() {
  if (!dbPromise)
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open('tabtab', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('data');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
  return dbPromise;
}
export async function get(key) {
  const db = await connect();
  return new Promise((resolve, reject) => {
    const request = db.transaction('data').objectStore('data').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
// 批量恢复和写入都在同一事务中完成。更新回调必须同步执行。
export async function writeBatch(entries) {
  const db = await connect();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('data', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('data');
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error);
    for (const [key, value] of Object.entries(entries)) {
      const read = store.get(key);
      read.onsuccess = () => {
        try {
          result = typeof value === 'function' ? value(read.result) : value;
          if (result === undefined) store.delete(key);
          else store.put(result, key);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
  });
}
export const lock = (fn) => navigator.locks.request('tabtab-data', fn);
const channel = new BroadcastChannel('tabtab');
export const broadcast = key => channel.postMessage(key);
export function listen(fn) {
  channel.addEventListener('message', (event) => fn(event.data));
}
export function change(key, update) {
  return lock(async () => {
    const next = await writeBatch({ [key]: update });
    channel.postMessage(key);
    return next;
  });
}
export function download(filename, text) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = URL.createObjectURL(
    new Blob([text], { type: filename.endsWith('.json') ? 'application/json' : 'text/markdown' }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
let timer;
export function notify(text) {
  const node = document.querySelector('#notice');
  node.textContent = text;
  node.hidden = false;
  const dialog = Array.from(document.querySelectorAll('dialog:modal')).at(-1);
  (dialog || document.body).append(node);
  clearTimeout(timer);
  timer = setTimeout(() => {
    node.hidden = true;
    document.body.append(node);
  }, 3500);
}
export function modal(title, body, style = '', blocking = true) {
  const dialog = document.createElement('dialog');
  dialog.className = style;
  dialog.innerHTML = `<div class="row dialog-head"><h2>${esc(title)}</h2><button aria-label="关闭" class="plain close">×</button></div>${body}`;
  document.body.append(dialog);
  dialog.querySelector('.close').onclick = () => dialog.requestClose();
  dialog.onclose = () => {
    const notice = dialog.querySelector('#notice');
    if (notice) document.body.append(notice);
    dialog.remove();
  };
  if (blocking) dialog.showModal();
  else dialog.show();
  return dialog;
}
export async function imageData(file, size) {
  let bitmap;
  if (file.type === 'image/svg+xml') {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      bitmap = image;
    } finally { URL.revokeObjectURL(url); }
  } else bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/webp', 0.9);
}
