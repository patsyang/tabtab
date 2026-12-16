import {esc, notify} from './core.js';
import {modelError, effortOptions, hasSavedKey, requestModel} from './ai-client.js';

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    notify('已复制');
  } catch {
    notify('复制失败，请手动选择文本');
  }
}

export function placeholders(text) {
  return [...text.matchAll(/\{\{([^{}\n]+)\}\}/g)].map(match => match[1]).sort();
}

export function reviewRequest(host, {prompt, connections, save, proposal, template, trial, beforeSend, onAnswer, grouping = false}) {
  const box = document.createElement('section');
  box.className = 'ai-review stack';
  const options = connections.map((item, index) => `<option value="${index}">${esc(item.name)}</option>`).join('');
  box.innerHTML = `<div class="row"><strong>审阅完整请求</strong><button data-copy>复制提示词</button>
    <button data-close>收起</button></div><pre>${esc(prompt)}</pre>
    ${trial ? `<strong>优化后试运行</strong><pre>${esc(trial)}</pre>` : ''}
    ${proposal || trial || grouping ? '' : '<label><input data-snapshot type="checkbox"> 保存回答时附带完整问题与资料快照</label>'}
    ${connections.length ? `<div class="row"><select aria-label="模型连接">${options}</select>
      ${trial || proposal || grouping ? '' : `<select aria-label="对比模型"><option value="">不对比</option>${options}</select>`}
      <label><input data-stream type="checkbox" checked> 流式显示</label></div>
      <div class="ai-pair"></div>` : '<small>可先复制提示词，或在设置中添加模型连接。</small>'}
    ${proposal || trial || grouping || !save ? '' : `<details><summary>导入外部回答</summary>
      <textarea rows="4" aria-label="外部结果" placeholder="粘贴回答"></textarea>
      <button data-external>保存至收藏</button></details>`}`;
  host.replaceChildren(box);
  const includeSnapshot = () => Boolean(box.querySelector('[data-snapshot]')?.checked);
  box.querySelector('[data-copy]').onclick = () => copyText(prompt);
  const controllers = new Set();
  function cancel() {
    controllers.forEach(controller => controller.abort());
    controllers.clear();
    box.querySelectorAll('[type=password]').forEach(input => input.value = '');
  }
  box.querySelector('[data-close]').onclick = () => {
    cancel();
    box.remove();
  };
  const external = box.querySelector('[data-external]');
  if (external) {
    external.onclick = async () => {
      const text = external.previousElementSibling.value;
      if (!text.trim()) return notify('请先填写内容');
      if (await save(text, '手动粘贴', box.querySelector('[data-snapshot]').checked)) external.disabled = true;
    };
    external.previousElementSibling.oninput = () => {
      external.disabled = false;
    };
  }
  function panel(connection, content, label) {
    const card = document.createElement('section');
    card.className = 'stack ai-endpoint';
    const ids = [...new Set([connection.model, ...(connection.modelIds || [])])];
    card.innerHTML = `<strong>${esc(label)}</strong><small>${esc(connection.url)}</small>
      <div class="row">
        <label>模型<select aria-label="运行模型" ${trial ? 'disabled' : ''}>${ids.map(id => `<option>${esc(id)}</option>`).join('')}</select></label>
        <label>推理强度<select aria-label="推理强度" ${trial ? 'disabled' : ''}>${effortOptions(connection.effort)}</select></label>
      </div>
      <input type="password" aria-label="临时密钥" autocomplete="off" placeholder="临时 API Key（可选）">
      <div class="row"><button class="primary">确认发送</button><button disabled>停止</button></div>
      <small role="status"></small><pre hidden></pre><div class="stack"></div>`;
    const [send, stop] = card.querySelectorAll('button');
    const key = card.querySelector('input');
    const [model, effort] = card.querySelectorAll('select');
    hasSavedKey(connection).then(saved => {
      if (saved) key.placeholder = '已记住密钥，留空沿用';
    }).catch(() => {});
    const status = card.querySelector('[role=status]');
    const output = card.querySelector('pre');
    const actions = card.lastElementChild;
    function action(label, handler) {
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = handler;
      actions.append(button);
      return button;
    }
    send.onclick = async () => {
      const chosen = {...connection, model: model.value, effort: effort.value};
      const controller = new AbortController();
      controllers.add(controller);
      stop.onclick = () => controller.abort();
      send.disabled = key.disabled = true;
      model.disabled = effort.disabled = true;
      stop.disabled = false;
      status.setAttribute('role','status');
      status.textContent = '等待回答…';
      actions.replaceChildren();
      output.textContent = '';
      output.hidden = true;
      const update = text => {
        output.hidden = false;
        output.textContent = text;
        status.textContent = '生成中，回答尚未完成';
      };
      try {
        const pending = requestModel(chosen, key.value.trim() || undefined, content, controller.signal,
          box.querySelector('[data-stream]')?.checked ? update : null, beforeSend);
        key.value = '';
        const answer = await pending;
        controller.signal.throwIfAborted();
        update(answer);
        status.textContent = '已完成';
        action('复制', () => copyText(answer));
        if (proposal) {
          if (JSON.stringify(placeholders(template)) !== JSON.stringify(placeholders(answer))) {
            status.textContent = '变量与原文不一致，无法采用';
          } else {
            action('试运行原文与建议', () => proposal(answer, chosen));
            action('接受为新版本', () => save(answer));
          }
        } else if (!trial) {
          if (!grouping && save) {
            const keep = action('保存至收藏', async () => {
              keep.disabled = true;
              if (!await save(answer, chosen.name + ' · ' + chosen.model, includeSnapshot())) keep.disabled = false;
            });
          }
          await onAnswer?.(actions, answer, chosen, includeSnapshot);
        }
      } catch (error) {
        status.textContent = controller.signal.aborted ? '已停止，回答未完成'
          : modelError(error);
        status.setAttribute('role','alert');
        if (output.textContent.trim()) {
          status.textContent += '。回答未完成';
          action('复制部分回答', () => copyText(output.textContent));
        }
      } finally {
        controllers.delete(controller);
        stop.disabled = true;
        send.disabled = key.disabled = false;
        model.disabled = effort.disabled = Boolean(trial);
      }
    };
    return card;
  }
  const selects = [...box.querySelectorAll('select')];
  function draw() {
    cancel();
    const cards = box.querySelector('.ai-pair');
    const primary = connections[selects[0].value];
    cards.replaceChildren(panel(primary, prompt, trial ? '原文' : primary.name));
    if (trial) cards.append(panel(primary, trial, '优化后'));
    const second = connections[selects[1]?.value];
    if (second) cards.append(panel(second, prompt, second.name));
  }
  selects.forEach(select => select.onchange = draw);
  if (connections.length) draw();
  box.scrollIntoView({block: 'nearest'});
  return cancel;
}
