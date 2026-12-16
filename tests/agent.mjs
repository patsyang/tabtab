import {test} from 'node:test';
import assert from 'node:assert/strict';
import {explore} from '../extension/research-agent.js';
globalThis.BroadcastChannel = class {};
const {chat} = await import('../extension/ai-client.js');
const {createSession} = await import('../extension/research-session.js');

const page={kind:'page',number:1,id:10,title:'网页',body:'data',images:[{number:1,label:'图'}]};
const call=(id='a',name='readPage',args={source:1,observation:1,region:0})=>({
  type:'function',id,function:{name,arguments:JSON.stringify(args)}
});
function run(negotiate, opts={}) {
  return explore({catalog:[{source:1,observation:1,images:[],regions:[]}],
    execute:async(name,s,args)=>({text:s.body.slice(args.offset||0)}),task:'总结',sources:[page],signal:new AbortController().signal,verify:()=>{},progress:()=>{},negotiate,...opts});
}

test('同一轮六次请求去重，重复轮次停止', async()=>{
  let n=0;
  const result=await run(async messages=>{
    if(n)assert.equal(messages.filter(m=>m.role==='tool'&&JSON.parse(m.content).text==='data').length,6*n);
    n++;
    return {tool_calls:Array.from({length:6},(_,i)=>call(n+'-'+i))};
  });
  assert.equal(n,3);
  assert.equal(result.evidence.length,1);
});
test('五轮后停止，查询结果不泄露未选图片',async()=>{
  let n=0;
  const r=await run(async()=>({tool_calls:[call('i'+n,'readPage',{source:1,observation:1,region:0,offset:n++})]}));
  assert.equal(n,5);
  assert.equal(r.evidence.filter(e=>e.picture).length,0);
});
test('拒绝越权编号、未知调用、调用过量和非法参数',async()=>{
  for(const item of [call('x','write'),call('x','readPage',{source:2}),call('x','readVisual',{source:1,image:2}),
    call('x','readPage',{source:1,url:'other'}),call('x','readPage',{source:1,offset:-1})])
    await assert.rejects(run(async()=>({tool_calls:[item]})));
  await assert.rejects(run(async()=>({tool_calls:Array(7).fill(call())})));
});
test('取消后迟到结果不执行',async()=>{
  const c=new AbortController();
  await assert.rejects(run(async()=>{c.abort();return {tool_calls:[call()]};},
    {signal:c.signal,execute:()=>assert.fail()}),{name:'AbortError'});
});
test('会话历史按来源版本及图片选择隔离',()=>{
  const s=createSession([page,{kind:'note',id:11,body:'笔记'}]);
  s.sources[0].images=[{number:1,checked:true}];
  s.remember(s.snapshot(true),'问答');
  assert.equal(s.transcript(true),'问答');
  assert.equal(s.transcript(false),'');
  s.setSources([s.sources[1]]);
  assert.equal(s.sources[0].number,2);
  assert.equal(s.transcript(true),'');
  s.remember(s.snapshot(false),'追问');
  s.sources[0].version=1;
  assert.equal(s.transcript(false),'');
});

const entry={id:'x',name:'mock',model:'test',url:'https://fixture.invalid/v1/chat/completions'};
globalThis.chrome={permissions:{contains:async()=>true}};
function request(response) {
  globalThis.fetch=async()=>response;
  return chat(entry,'',[],{signal:new AbortController().signal,update:()=>{}});
}
function stream(data){
  const bytes=new TextEncoder().encode(data);
  return new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close()}}),
    {headers:{'Content-Type':'text/event-stream'}});
}
test('中文逐字节流、异常断流、无效 JSON 和未结束回复',async()=>{
  const first='data: {"choices":[{"delta":{"content":"中文"},"finish_reason":"stop"}]}\r\n\r\n';
  assert.equal(await request(stream(first+'data: [DONE]\r\n')), '中文');
  await assert.rejects(request(stream(first)));
  await assert.rejects(request(stream('data: !!!\n')));
  await assert.rejects(request(stream(first.replace('stop','length')+'data: [DONE]\n')));
});
test('拒绝 400/413/429 以及非法响应',async()=>{
  for(const status of [400,413,429])await assert.rejects(request(new Response('{}',{status})));
  await assert.rejects(request(new Response('invalid')));
});
