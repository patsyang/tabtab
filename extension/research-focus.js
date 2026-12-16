// 同一扩展的所有抽屉共享前台使用权。
export function foreground(source, run, signal, queue = false) {
  return navigator.locks.request('tabtab-observe',queue ? {signal} : {ifAvailable:true},async lock=>{
    if(!lock)throw Error('另一个会话正在查看网页，请稍后重试');
    const {tabs,windows}=chrome;
    const home=await tabs.getCurrent(), target=await tabs.get(source.id);
    const cross=home.windowId!==target.windowId;
    const [original]=await tabs.query({windowId:target.windowId,active:true});
    if(!home.active||!(await windows.get(home.windowId)).focused||!original||
      (await windows.get(target.windowId)).state==='minimized'||target.discarded||target.frozen)
      throw Error('请回到分析页，并确保目标窗口未最小化后重试');
    const token=crypto.randomUUID();
    let taken=false, expected=original.id, focus=home.windowId;
    const cancel=(why)=>{taken=why};
    const check=()=>{if(taken)throw Error('已让出控制权，请重试 · '+taken)};
    const listeners=[
      [tabs.onActivated,e=>{if(e.tabId!==expected)cancel('标签或窗口已切换')}],
      [tabs.onRemoved,id=>{if([home.id,original.id,target.id].includes(id))cancel('标签或窗口已切换')}],
      [tabs.onUpdated,(id,info)=>{if(id===target.id&&(info.status==='loading'||info.url))cancel('标签或窗口已切换')}],
      [windows.onFocusChanged,id=>{if(id!==focus && id!==windows.WINDOW_ID_NONE)cancel('标签或窗口已切换')}],
      [chrome.runtime.onMessage,(msg,sender)=>{if(sender.tab?.id===target.id&&msg.token===token&&msg.type==='research-input')cancel('检测到用户输入')}]
    ];
    for(const [event,fn] of listeners)event.addListener(fn);
    let switched=false;
    try{
      signal.throwIfAborted();
      expected=target.id;
      await tabs.update(expected,{active:true});
      switched=true;
      check();
      if(cross){
        focus=target.windowId;
        await windows.update(focus,{focused:true});
      }
      check();
      return await run(token,check);
    }finally{
      try{
        const active=await tabs.get(target.id);
        if(switched&&!taken&&active.active&&active.url===source.url&&!active.pendingUrl&&
          (await windows.get(target.windowId)).focused&&!taken){
          expected=original.id;
          if(expected!==target.id)await tabs.update(expected,{active:true});
          if(cross&&!taken&&(await tabs.get(home.id)).active&&!taken){
            focus=home.windowId;
            await windows.update(focus,{focused:true});
          }
        }else if(switched)taken='焦点变化';
        check();
      }finally{
        for(const [event,fn] of listeners)event.removeListener(fn);
      }
    }
  });
}
