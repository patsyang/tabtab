import {foreground} from './research-focus.js';

// null 是普通网页，false 是无法按标准播放页处理的视频。
export function youtubeId(url) {
  if (!url) return null;
  const {hostname, protocol, pathname, searchParams} = new URL(url);
  if (!['youtube.com','www.youtube.com','m.youtube.com'].includes(hostname)) return null;
  if (/^\/(shorts|embed|live)(\/|$)/.test(pathname)) return false;
  if (pathname !== '/watch') return null;
  const ids = searchParams.getAll('v');
  return protocol === 'https:' && hostname !== 'm.youtube.com' && ids.length === 1 &&
    /^[\w-]{11}$/.test(ids[0]) && ids[0];
}

export function stamp(seconds) {
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(n => String(n).padStart(2,'0')).join(':');
}

const incomplete = {error:'字幕内容不完整，请重新读取'};
export function transcript(videoId, rows, limit, language = null) {
  if (!rows.length) return incomplete;
  const starts = new Set(), lines = [];
  let lastSec = -1;
  for (const [time, raw] of rows) {
    const text = raw?.replace(/\s+/g,' ').trim();
    if (!text || !/^(?:\d{1,3}:)?[0-5]?\d:[0-5]\d$/.test(time)) return incomplete;
    const sec = time.split(':').reduce((n, part) => n * 60 + Number(part), 0);
    if (sec < lastSec) return incomplete;
    starts.add(sec);
    lastSec = sec;
    lines.push('[' + stamp(sec) + '] ' + text);
  }
  const body = lines.join('\n');
  if (new Blob([body]).size > limit) return {error:'字幕超过 2 MiB，请手动粘贴需要的片段'};
  return {body, youtube:{videoId, language, count:lines.length, firstSec:starts.values().next().value, lastSec, starts}};
}

export function subtitleChunks(text, size) {
  const parts = [];
  let current = '';
  for (let line of text.split(/(?<=\n)/)) {
    if (current && current.length + line.length > size) {
      parts.push(current);
      current = '';
    }
    const prefix = line.match(/^\[\d{2,3}:\d\d(?::\d\d)?\] /)?.[0] || '';
    while (line.length > size) {
      const end = /[\uDC00-\uDFFF]/.test(line[size]) ? size - 1 : size;
      parts.push(line.slice(0,end));
      line = prefix + line.slice(end);
    }
    current += line;
  }
  if (current) parts.push(current);
  return parts;
}

export function timestampLinks(answer, refs) {
  const videos = new Map();
  for (const {number,youtube,body} of refs) {
    if (!youtube) continue;
    const timestamps = new Set([...body.matchAll(/^\[([\d:]+)\] /gm)].map(m => m[1]));
    videos.set(number,{youtube,timestamps});
  }
  if (!videos.size) return answer;
  let fence;
  return answer.split('\n').map(line => {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence)) fence = null;
      return line;
    }
    if (fence || /^( {4}|\t)/.test(line)) return line;
    return line.replace(/(\x60+).*?\1|\[(?:[^\[\]]|\[[^\]]*\])*\]\([^)]*\)|\[(\d+)\] *\[([\d:]+)\](?!\()/g,
      (match, code, number, time) => {
        const video = videos.get(Number(number));
        if (!video?.timestamps.has(time)) return match;
        const sec = time.split(':').reduce((n, part) => n * 60 + Number(part), 0);
        if (!video.youtube.starts.has(sec) || time !== stamp(sec)) return match;
        return match + '(https://www.youtube.com/watch?v=' + video.youtube.videoId + '&t=' + sec + 's)';
      });
  }).join('\n');
}

// 在隔离世界内单次观察，计时与取消由扩展页负责，避免后台网页的定时器节流。
function observeTranscript(expected, id, token, action, focusToken) {
  const state = globalThis.tabtabCaptures ??= new Map();
  let job = state.get(token);
  const roots = document.querySelectorAll('ytd-watch-flexy[video-id]');
  const root = [...roots].find(r => r.getAttribute('video-id') === id);
  if (action === 'finish') {
    if (!job) return;
    job.events.abort();
    state.delete(token);
    if (job.opened && !job.taken && location.href === expected && root?.contains(job.panel))
      job.panel.querySelector('#visibility-button button, #close-button button')?.click();
    return;
  }
  if (location.href !== expected || (roots.length && !root))
    return {error:'视频已切换，请重新选择'};
  if (job?.taken) return {error:'用户已接管网页，请重试'};
  const hidden = document.hidden;
  if (!root) return {hidden, missing:true};
  if (root.hasAttribute('is-live') || root.querySelector('.ytp-live.ytp-live-stream, .html5-video-player.ytp-live'))
    return {error:'请在直播结束后打开标准录播页'};
  if (!job) {
    job = {events:new AbortController()};
    state.set(token,job);
    for (const type of ['pointerdown','keydown','wheel']) {
      document.addEventListener(type, event => {
        if (!event.isTrusted) return;
        job.taken = true;
        if (job.focus) chrome.runtime.sendMessage({type:'research-input', token:job.focus}).catch(()=>{});
      }, {capture:true, passive:true, signal:job.events.signal});
    }
  }
  job.focus = focusToken;
  const nodes = [...root.querySelectorAll('ytd-transcript-segment-renderer,transcript-segment-view-model')];
  const button = root.querySelector('ytd-video-description-transcript-section-renderer button');
  const panelSelector = 'ytd-engagement-panel-section-list-renderer[target-id*="transcript"]';
  if (!nodes.length) {
    const existing = root.querySelector(panelSelector+'[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]');
    if (button && !existing && !job.opened) {
      job.opened = true;
      button.click();
    }
    return {hidden, missing:!button && !existing && !job.opened};
  }
  const panel = nodes[0].closest(panelSelector);
  const list = nodes[0].closest('#segments-container,yt-section-list-renderer,[role=list]') || panel;
  if (nodes.some(n => n.tagName !== nodes[0].tagName || (list && !list.contains(n))))
    return {error:'检测到多份字幕，请刷新视频页后重试'};
  if (job.opened) job.panel = panel;
  const total = Number(nodes[0].getAttribute('aria-setsize') || list?.getAttribute('aria-rowcount'));
  if ((total > 0 && total !== nodes.length) || list?.querySelector('[aria-busy=true],ytd-continuation-item-renderer'))
    return {hidden, partial:true};
  const rows = nodes.map(n => [
    n.querySelector('.segment-timestamp,.ytwTranscriptSegmentViewModelTimestamp')?.textContent.trim(),
    n.querySelector('.segment-text,span[role=text],span.yt-core-attributed-string')?.textContent
  ]);
  const language = panel?.querySelector('yt-sort-filter-sub-menu-renderer button')?.textContent.trim() || null;
  return {rows,hidden,language};
}

export async function captureVideo(tab, id, limit, signal = new AbortController().signal) {
  if (!id) return {error:'请打开 YouTube 桌面版标准录播页'};
  const token = crypto.randomUUID();
  let documentId;
  async function inspect(action, focus = null) {
    const target = {tabId:tab.id};
    if (documentId) target.documentIds = [documentId];
    const [frame] = await chrome.scripting.executeScript({
      target, func:observeTranscript, args:[tab.url,id,token,action,focus]
    });
    documentId = frame.documentId;
    return frame.result;
  }
  async function attempt(focus, check = () => {}) {
    let previous, stable = 0, started = false, end = Date.now()+12000, result;
    do {
      signal.throwIfAborted();
      check();
      result = await inspect('read',focus);
      if (result.error) return result;
      if (!started && !result.missing) {
        started = true;
        end = Date.now()+12000;
      }
      const value = result.rows && JSON.stringify(result.rows);
      stable = value && value === previous ? stable + 1 : 0;
      previous = value;
      if (stable === 2) {
        const data = transcript(id,result.rows,limit,result.language);
        return {...data, documentId};
      }
      await new Promise(resolve => setTimeout(resolve,500));
    } while (Date.now() < end);
    if (!focus && result.hidden) return null;
    if (result.partial || result.rows) return incomplete;
    return {error:result.missing ? '未找到转写文稿，请在视频页检查字幕' : '转写文稿未加载，请在视频页展开后重试'};
  }
  try {
    const result = await attempt();
    if (result) return result;
    return await foreground(tab,attempt,signal,true);
  } catch (e) {
    return {error:e.message.startsWith('已让出') || e.message.startsWith('请回到') ? e.message :
      '无法读取视频，请检查权限并在 YouTube 打开可观看的视频后重试'};
  } finally {
    if (documentId) await inspect('finish').catch(()=>{});
  }
}
