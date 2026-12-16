import {chat, capabilityKey, abilityNames as labels, formatCapabilities} from './ai-client.js';

const number = () => String(10000 + Math.floor(Math.random() * 90000));
const user = content => ({role:'user', content});

function picture(value) {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 110;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 320, 110);
  ctx.fillStyle = 'black';
  ctx.font = 'bold 64px Arial';
  ctx.fillText(value, 55, 78);
  return {type:'image_url', image_url:{url:canvas.toDataURL()}};
}

export async function testModel(entry, secret, signal, report) {
  const results = Object.fromEntries(Object.keys(labels).map(k => [k, '未验证']));
  let requests = 0;
  const send = (messages, args) => {
    requests++;
    return chat(entry, secret, messages, {signal, ...args});
  };
  async function check(name, run) {
    signal.throwIfAborted();
    report('正在测试' + labels[name] + '…');
    try {
      results[name] = await run() ? '通过' : '失败';
    } catch (e) {
      signal.throwIfAborted();
      results[name] = e.code === 'unsupported' ? '不支持' : '失败';
    }
  }
  const text = number();
  await check('stream', async () => (await send([user('只返回 ' + text)], {update:()=>{},requireStream:true})).trim() === text);
  if (results.stream === '通过') results.text = '通过';
  const image = number();
  await check('vision', async () => (await send([user([{type:'text', text:'只返回图中五位数'}, picture(image)])])).trim() === image);
  const history = [user('请先调用一次 read_sample，无参数，等待图片。')];
  let call;
  async function invoke(name, properties) {
    const answer = await send(history, {tools:[{type:'function', function:{
      name, parameters:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}
    }}]});
    const calls = answer.tool_calls;
    const item = calls?.[0];
    if (calls?.length !== 1 || item?.type !== 'function' || item.function?.name !== name ||
        typeof item.id !== 'string' || !item.id || item.id === call?.id) return false;
    const args = JSON.parse(item.function.arguments);
    if (!args || Array.isArray(args) || typeof args !== 'object' ||
        Object.keys(args).length !== Object.keys(properties).length) return false;
    history.push(answer);
    call = item;
    return args;
  }
  await check('tools', () => invoke('read_sample', {}));
  if (call) await check('joint', async () => {
    const card = number();
    history.push({role:'tool',tool_call_id:call.id,content:'卡号见下图'},
      user([{type:'text',text:'调用 read_card，card 参数为图中的五位整数。'},picture(card)]));
    const args = await invoke('read_card', {card:{type:'integer'}});
    if (args?.card !== Number(card)) return false;
    const value = number();
    history.push({role:'tool',tool_call_id:call.id,content:'用量见下图'},
      user([{type:'text',text:'只回复卡号和本图的五位用量数字，中间用一个半角短横线连接。'},picture(value)]));
    const result = (await send(history)).trim();
    if (result) results.text = '通过';
    return result === card + '-' + value;
  });
  if (results.text === '未验证' && requests < 5)
    await check('text', async () => (await send([user('只返回 ' + text)])).trim() === text);
  signal.throwIfAborted();
  await chrome.storage.local.set({[capabilityKey(entry)]:results});
  if (!signal.aborted) report(formatCapabilities(results));
}
