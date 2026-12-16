import {test} from 'node:test';
import assert from 'node:assert/strict';
globalThis.BroadcastChannel=class {};
const {explore}=await import('../extension/research-agent.js');
const base={task:'总结',signal:new AbortController().signal,verify:async()=>{},progress:()=>{},targeted:false};
const source=number=>({number,kind:'page',body:'文'.repeat(2981),title:'资料',images:[]});
function ask(id,name,args){
  return {role:'assistant',tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
}
const view=source=>({source,observation:1,regions:[{region:1,title:'图表',kind:'演示'}],images:[]});
test('短页面也需看图后跨页取证，第二轮保留工具',async()=>{
  const sources=[source(1),source(2)];
  let round=0;
  const pixel='data:image/png;base64,test';
  const result=await explore({...base,sources,catalog:[{...view(1),images:[{image:1,region:1}]},view(2)],
    execute:async(name,s)=>name==='readVisual'?{text:'图',picture:{data:pixel,number:1}}:{text:'87',region:1},
    negotiate:async(messages,tools)=>{
      assert(tools.length);
      if(!round++)return ask('a','readVisual',{source:1,observation:1,image:1});
      if(round===2){
        assert.equal(messages.at(-2).role,'tool');
        assert.equal(messages.at(-1).content.at(-1).image_url.url,pixel);
        return ask('b','inspectRegion',{source:2,region:1,observation:1});
      }
      assert(!JSON.stringify(messages).includes(pixel));
      return {content:'完成'};
    }});
  assert.equal(round,3);
  assert(result.evidence.some(e=>e.text==='87'));
});
test('20页需要探索，18次调用后列明缺口',async()=>{
  const sources=Array.from({length:20},(_,i)=>source(i+1));
  let n=0;
  const result=await explore({...base,sources,catalog:sources.map(s=>view(s.number)),execute:async(_,s)=>({text:String(s.number),region:1}),
    negotiate:async()=>({role:'assistant',tool_calls:Array.from({length:6},()=>ask(String(++n),'inspectRegion',{source:n,region:1,observation:1}).tool_calls[0])})});
  assert.equal(result.evidence.length,18);
  assert.match(result.detail,/部分完成.*19.*20/);
});
test('末轮未送达的图必须标记部分完成，重复请求不得重传',async()=>{
 const sources=[source(1)], catalog=[{...view(1),images:Array.from({length:5},(_,i)=>({image:i+1}))}];
 let n=0;
 const r=await explore({...base,sources,catalog,execute:async(_,s,a)=>({picture:{data:'p'+a.image,number:a.image}}),
   negotiate:async()=>ask(String(++n),'readVisual',{source:1,observation:1,image:n})});
 assert.match(r.detail,/部分完成/);
 assert.equal(r.evidence.filter(e=>e.sent).length,4);
});
test('拒绝额外字段、过期观察和未授权卡号，调用前终止',async()=>{
 for(const bad of [{url:'x'},{observation:0},{image:99},{source:2}]){
   await assert.rejects(explore({...base,sources:[source(1)],catalog:[{...view(1),images:[{image:1}]}],
     execute:async()=>assert.fail(),negotiate:async()=>ask('x','readVisual',{source:1,observation:1,image:1,...bad})}),/参数|授权|更新/);
 }
});


test('已到正文末尾或超出时结束读取，不中止分析', async()=>{
  const {reader}=await import('../extension/research-live.js');
  const {execute}=reader({signal:base.signal});
  const s=source(1);
  for(const offset of [s.body.length,12000])
    assert.deepEqual(await execute('readPage',s,{offset}),{text:'',next:null});
});
