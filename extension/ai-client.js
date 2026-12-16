import {esc, lock, notify, uid} from './core.js';

function validEndpoint(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && url.pathname.endsWith('/chat/completions')
    && !url.search && !url.hash && !url.username && !url.password;
}

const efforts = {auto: '自动', low: '低', medium: '中', high: '高', xhigh: '超高'};
export function effortOptions(selected = 'auto') {
  return Object.entries(efforts).map(([key, label]) =>
    `<option value="${key}" ${key === selected ? 'selected' : ''}>${label}</option>`).join('');
}

function endpoint(input) {
  const url = new URL(input);
  if (url.search || url.hash || url.username || url.password || url.protocol !== 'https:') {
    throw new Error('请输入 HTTPS 地址，去除查询参数和凭据。');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/chat/completions')) url.pathname = path;
  else url.pathname = (path || '/v1') + '/chat/completions';
  return url.href;
}

const hasText = field => typeof field === 'string' && !!field.trim();
export function validateModels(value) {
  if (value === undefined) return true;
  const allowed = ['id', 'name', 'model', 'url', 'effort', 'modelIds'];
  return Array.isArray(value) && value.every(item =>
    item && Object.keys(item).every(key => allowed.includes(key)) && validEndpoint(item.url)
    && [item.id, item.name, item.model].every(hasText)
    && (item.effort === undefined || typeof item.effort === 'string' && Object.hasOwn(efforts, item.effort))
    && (item.modelIds === undefined || Array.isArray(item.modelIds) && item.modelIds.every(hasText))
  ) && new Set(value.map(item => item.id)).size === value.length;
}

function keyFor(keys, entry) {
  return keys?.find(row => row.id === entry.id && row.url === entry.url)?.key || '';
}

export async function hasSavedKey(entry) {
  return Boolean(keyFor((await chrome.storage.local.get('modelKeys')).modelKeys, entry));
}

async function authorize(url) {
  const granted = await chrome.permissions.request({origins: [new URL(url).origin + '/*']});
  if (!granted) throw new Error('未授权访问该接口');
}

function headersFor(key) {
  const headers = {'Content-Type': 'application/json'};
  if (key) headers.Authorization = 'Bearer ' + key;
  return headers;
}

async function listModels(url, key, signal) {
  await authorize(url);
  const response = await fetch(url.replace(/\/chat\/completions$/, '/models'), {
    headers: headersFor(key), signal, credentials: 'omit', redirect: 'error'
  });
  if (!response.ok) throw new Error('模型列表获取失败，可手填模型 ID。HTTP ' + response.status);
  const result = await response.json();
  const ids = Array.isArray(result.data) ? result.data.map(row => row?.id).filter(hasText) : [];
  if (!ids.length) throw new Error('未返回模型列表，请手填模型 ID');
  return [...new Set(ids)].sort();
}

export async function models(root, selectedId) {
  const {models: list = [], modelKeys = []} = await chrome.storage.local.get(['models', 'modelKeys']);
  if (!validateModels(list)) throw new Error('模型配置格式错误');
  root.innerHTML = `<section class="stack ai-models">
    <h3>模型连接</h3>
    <select aria-label="选择连接">${list.map((item, i) =>
      `<option value="${esc(item.id)}">${esc(item.name)}${i ? '' : ' · 默认'}</option>`).join('')}<option value="">新增连接</option></select>
    <form class="stack" autocomplete="off">
      <label>连接名称<input name="label" placeholder="可选，默认使用服务地址"></label>
      <label>Base URL<input required name="endpoint" type="url" placeholder="https://api.openai.com/v1"></label>
      <label>API Key<input name="secret" type="password" autocomplete="off"></label>
      <label class="ai-check"><input type="checkbox" name="remember"> 在本机明文记住密钥，备份时排除</label>
      <div class="row"><label>默认模型<input name="model" required placeholder="输入模型 ID" list="ai-model-options"></label>
        <button type="button" data-fetch>获取模型</button></div>
      <datalist id="ai-model-options"></datalist>
      <div class="stack" data-picker hidden><input type="search" name="query" placeholder="搜索模型" aria-label="搜索模型">
        <select size="4" name="choices" aria-label="可选模型"></select></div>
      <label>推理强度<select name="effort">${effortOptions()}</select></label>
      <label class="ai-check"><input type="checkbox" name="primary"> 设为默认连接</label>
      <div class="row"><button class="primary">保存连接</button>
        <button type="button" data-test>测试连接</button><button type="button" data-cap>能力测试</button><button type="button" data-delete hidden>删除连接</button></div>
      <small role="status"></small><small data-report hidden></small>
    </form></section>`;
  const form = root.querySelector('form');
  const input = form.elements;
  const select = root.querySelector('select');
  const status = form.querySelector('[role=status]');
  const report = form.querySelector('[data-report]');
  async function lastTest() {
    report.hidden = true;
    if (!input.model.value.trim() || !URL.canParse(input.endpoint.value)) return;
    let id;
    try { id = capabilityKey(read()); } catch { return; }
    const record = (await chrome.storage.local.get(id))[id];
    if (!record || !form.isConnected) return;
    try { if (capabilityKey(read()) !== id) return; } catch { return; }
    report.textContent = '上次测试 · ' + formatCapabilities(record);
    report.hidden = false;
  }
  const remove = form.querySelector('[data-delete]');
  const discover = form.querySelector('[data-fetch]');
  const test = form.querySelector('[data-test]');
  const capabilities = form.querySelector('[data-cap]');
  const picker = form.querySelector('[data-picker]');
  let ids = [];
  let current;
  let pending;
  function redrawChoices() {
    const term = input.query.value.toLowerCase();
    const matches = ids.filter(id => id.toLowerCase().includes(term));
    input.choices.innerHTML = matches.map(id => `<option>${esc(id)}</option>`).join('');
    input.choices.value = input.model.value;
    status.textContent = matches.length ? `匹配 ${matches.length} 个模型` : '没有匹配的模型';
  }
  function invalidate() {
    pending?.abort();
    pending = null;
    capabilities.disabled = discover.disabled = test.disabled = false;
    status.textContent = '';
  }
  select.onchange = () => {
    invalidate();
    current = list.find(item => item.id === select.value);
    input.label.value = current?.name ?? '';
    input.endpoint.value = current && new URL(current.url).pathname === '/chat/completions'
      ? current.url : current?.url.replace(/\/chat\/completions$/, '') ?? '';
    input.model.value = current?.model ?? '';
    input.effort.value = current?.effort || 'auto';
    input.secret.value = '';
    input.remember.checked = !!current && !!keyFor(modelKeys, current);
    input.secret.placeholder = input.remember.checked ? '已保存，留空沿用' : '按服务要求填写';
    input.primary.checked = !list.length || current === list[0];
    input.primary.disabled = input.primary.checked;
    remove.hidden = !current;
    lastTest();
    picker.hidden = true;
    ids = current?.modelIds || [];
    form.querySelector('datalist').innerHTML = ids.map(id => `<option value="${esc(id)}"></option>`).join('');
  };
  if (selectedId) select.value = selectedId;
  select.onchange();
  input.endpoint.oninput = () => {
    input.secret.value = '';
    input.secret.placeholder = '按服务要求填写';
    input.remember.checked = false;
    ids = [];
    picker.hidden = true;
    form.querySelector('datalist').replaceChildren();
  };
  input.query.oninput = redrawChoices;
  input.choices.onchange = () => {
    input.model.value = input.choices.value;
    lastTest();
  };
  form.oninput = event => {
    if (event.target !== input.query) invalidate();
    if ([input.model,input.endpoint,input.effort].includes(event.target)) lastTest();
  };
  function read() {
    if (!URL.canParse(input.endpoint.value)) throw new Error('请输入完整 HTTPS 服务地址');
    const url = endpoint(input.endpoint.value);
    return {
      id: select.value || uid(), url, model: input.model.value.trim(),
      name: input.label.value.trim() || new URL(url).host,
      effort: input.effort.value, modelIds: ids
    };
  }
  function resolveKey(entry) {
    return input.secret.value.trim() || (input.remember.checked ? keyFor(modelKeys, entry) : '');
  }
  async function probe(fetchList) {
    const controller = new AbortController();
    pending = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    status.textContent = fetchList ? '正在获取模型…' : '正在测试…';
    capabilities.disabled = discover.disabled = test.disabled = true;
    try {
      const entry = read();
      const key = resolveKey(entry);
      if (fetchList) {
        const found = await listModels(entry.url, key, signal);
        signal.throwIfAborted();
        ids = found;
        form.querySelector('datalist').innerHTML = ids.map(id => `<option value="${esc(id)}"></option>`).join('');
        picker.hidden = false;
        input.query.value = '';
        redrawChoices();
        input.query.focus();
      } else {
        if (!entry.model) throw new Error('请先选择或填写模型');
        await requestModel(entry, key, 'Reply with OK.', signal, null);
        signal.throwIfAborted();
        status.textContent = '连接成功，模型已回答测试问题';
      }
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = signal.aborted ? '连接超时，请重试' : error.message;
    } finally {
      if (pending === controller) capabilities.disabled = discover.disabled = test.disabled = false;
    }
  }
  discover.onclick = () => probe(true);
  test.onclick = () => probe(false);
  capabilities.onclick = async () => {
    const controller = new AbortController();
    const dialog = form.closest('dialog');
    const cancelTest = () => controller.abort();
    dialog?.addEventListener('close',cancelTest,{once:true});
    try {
      const entry = read();
      if (!entry.model) throw Error('请先选择或填写模型');
      pending = controller;
      capabilities.disabled = discover.disabled = test.disabled = true;
      const secret = resolveKey(entry);
      await authorize(entry.url);
      controller.signal.throwIfAborted();
      if (!confirm('向 ' + new URL(entry.url).host + ' 发送合成图文，测试看图后调用工具，最多 5 次请求，可能计费。继续吗？')) return;
      report.hidden = true;
      const {testModel} = await import('./model-test.js');
      await testModel(entry, secret, controller.signal, text => status.textContent = text);
    } catch (e) {
      if (!controller.signal.aborted) status.textContent = e.message;
    } finally {
      dialog?.removeEventListener('close',cancelTest);
      if (pending === controller) {
        pending = null;
        capabilities.disabled = discover.disabled = test.disabled = false;
      }
    }
  };
  async function write(entry) {
    invalidate();
    const next = list.filter(item => item !== current);
    if (entry) next.splice(input.primary.checked ? 0 : current ? list.indexOf(current) : list.length, 0, entry);
    const key = entry && input.remember.checked && resolveKey(entry);
    const keys = modelKeys.filter(row => row.id !== current?.id);
    if (key) keys.push({id: entry.id, url: entry.url, key});
    try {
      await lock(async () => {
        const latest = await chrome.storage.local.get(['models', 'modelKeys']);
        if (JSON.stringify(latest.models ?? []) !== JSON.stringify(list)
          || JSON.stringify(latest.modelKeys ?? []) !== JSON.stringify(modelKeys)) {
          throw new Error('连接已变更，请重新打开设置。');
        }
        await chrome.storage.local.set({models: next, modelKeys: keys});
      });
      await models(root, entry?.id);
      notify('模型连接已更新');
    } catch (error) {
      status.textContent = error.message;
    }
  }
  remove.onclick = () => {
    if (confirm('删除这条连接？')) write(null);
  };
  form.onsubmit = event => {
    event.preventDefault();
    try {
      const entry = read();
      if (!validateModels([entry])) throw new Error('请填写完整的地址和模型 ID');
      write(entry);
    } catch (error) {
      status.textContent = error.message;
    }
  };
}

function checkInputLimit(error, status) {
  const detail = [error?.code, error?.message, error?.type, typeof error === 'string' ? error : ''].join(' ');
  if (status === 413 || /context_length_exceeded|maximum context length|context window exceeded|input too long|too many input tokens|上下文.{0,8}超[出过]/i.test(detail)) {
    const limit = new Error(status === 413 ? '接口拒绝了过大的请求' : '超出模型上下文长度');
    limit.code = 'input_limit';
    throw limit;
  }
}

async function parseStream(body, update) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let reply = '';
  let buffer = '';
  let finished = false;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done && !buffer) break;
      buffer += done ? '\n' : value;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          if (!finished || !reply.trim()) throw new Error('回答未完成');
          return reply;
        }
        const packet = JSON.parse(data);
        if (packet.error) {
          checkInputLimit(packet.error);
          throw new Error('模型返回错误');
        }
        const choice = packet.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finished = choice.finish_reason === 'stop';
        if (typeof choice.delta?.content === 'string' && choice.delta.content) {
          reply += choice.delta.content;
          update(reply);
        }
      }
    }
    throw new Error('回答流意外中断');
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function requestModel(connection, key, prompt, signal, update, beforeSend) {
  return chat(connection, key, [{role:'user', content:prompt}], {signal, update, beforeSend});
}

export const abilityNames = {text:'文本', vision:'看图', tools:'工具', joint:'看图后调用工具', stream:'流式'};
export const formatCapabilities = results => Object.entries(abilityNames)
  .map(([key,label]) => label + ' ' + results[key]).join(' · ');

export function capabilityKey({url, model, effort}) {
  return 'cap:v2:' + JSON.stringify([url, model, effort || 'auto']);
}

export async function chat(connection, key, messages, {signal, update, beforeSend, tools, requireStream}) {
  if (!validateModels([connection])) throw new Error('模型连接配置有误');
  const {url, model, effort} = connection;
  if (!await chrome.permissions.contains({origins: [new URL(url).origin + '/*']})) await authorize(url);
  signal.throwIfAborted();
  if (key === undefined) key = keyFor((await chrome.storage.local.get('modelKeys')).modelKeys, connection);
  const payload = {model, messages, tools, stream: Boolean(update)};
  if (effort && effort !== 'auto') payload.reasoning_effort = effort;
  await beforeSend?.();
  signal.throwIfAborted();
  const idle = new AbortController();
  let timer;
  function reset() {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new DOMException('模型响应超时','TimeoutError')),120000);
  }
  reset();
  try {
    return await receive(url, key, payload, AbortSignal.any([signal,idle.signal]),
      update && (text => { reset(); update(text); }), requireStream);
  } finally {
    clearTimeout(timer);
  }
}

export function modelError(error) {
  if (error.name === 'TimeoutError' || /signal timed out/i.test(error.message))
    return '模型响应超时，请重新发送或更换模型';
  if (error instanceof SyntaxError) return '模型响应格式异常，请检查接口设置';
  if (/failed to fetch|networkerror|network error/i.test(error.message))
    return '模型连接中断，请检查网络后重新发送';
  if (/HTTP 40[13]/.test(error.message)) return '模型访问被拒绝，请检查密钥和模型权限';
  if (/HTTP 429/.test(error.message)) return '模型请求受限，请稍后重试';
  if (/HTTP 5../.test(error.message)) return '模型服务暂时不可用，请稍后重试';
  return error.message || '请求失败，请重新发送';
}

async function receive(url, key, payload, signal, update, requireStream) {
  const {messages, tools} = payload;
  const response = await fetch(url, {
    method: 'POST', headers: headersFor(key), signal, redirect: 'error', credentials: 'omit',
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    if ([400, 413, 422].includes(response.status)) {
      const data = await response.json().catch(() => null);
      checkInputLimit(data?.error || data, response.status);
      const reason = data?.error?.message || data?.message || '';
      if (/not support|unsupported|不支持/i.test(reason) &&
          (tools && /tool|function|工具/i.test(reason) || requireStream && /stream|流式/i.test(reason) ||
           /image|vision|图片|图像|视觉/i.test(reason))) {
        throw Object.assign(Error('接口不支持所选的工具、图像或流式能力，请检查模型设置。'), {code:'unsupported'});
      }
      if (messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'))) throw new Error('图文请求被拒绝，请确认模型支持图片，或关闭「包含图片」后重试。');
    }
    const hint = response.status === 400 && payload.reasoning_effort ? '，可将推理强度切回自动再试' : '';
    throw new Error('请求失败，HTTP ' + response.status + hint);
  }
  if (update && response.headers.get('Content-Type')?.includes('text/event-stream')) {
    return parseStream(response.body, update);
  }
  if (requireStream) throw Object.assign(Error('未返回流式响应'), {code:'unsupported'});
  const result = await response.json();
  signal.throwIfAborted();
  if (result.error) checkInputLimit(result.error);
  const choice = result.choices?.[0];
  if (choice?.message?.tool_calls?.length) {
    if (tools && choice.finish_reason === 'tool_calls') return choice.message;
    throw Error('工具调用未完整结束');
  }
  const text = choice?.message?.content;
  if (choice?.finish_reason !== 'stop' || typeof text !== 'string' || !text.trim()) {
    throw new Error('回答不完整，请检查模型或接口格式');
  }
  return tools ? choice.message : text;
}
