// 注入指定文档的隔离世界。仅在本地保留 DOM 身份，不接受外部选择器。
export async function inspectDocument(expected, command, args) {
  if(command==='wait'){await new Promise(resolve=>setTimeout(resolve,200));return {}}
  if(location.href!==expected)return {changed:true};
  const state=globalThis.__tabtabObservation ||= {nodes:new WeakMap(),serial:0};
  function id(el){
    if(!state.nodes.has(el))state.nodes.set(el,++state.serial);
    return state.nodes.get(el);
  }
  const root=document.querySelector('main,[role=main]')||document.body;
  const skip='nav,aside,footer,script,style,template,noscript,input,select,textarea,[hidden],[role=navigation],[role=textbox],[contenteditable],.advertisement';
  const parent=e=>e.parentElement||e.getRootNode().host;
  const visible=e=>e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&!e.closest(skip);
  const hash=str=>{
    let n=2166136261;
    for(let i=0;i<str.length;i++)n=Math.imul(n^str.charCodeAt(i),16777619);
    return (n>>>0).toString(36);
  };
  const guard=state[args.token];
  if(command==='restore'){
    if(!guard)return {};
    guard.events.abort();
    delete state[args.token];
    if(guard.taken||guard.moved())return {taken:true};
    for(const [node,x,y] of guard.origins)node.scrollTo({left:x,top:y,behavior:'instant'});
    return {};
  }
  if(guard?.taken||guard?.moved())return {taken:true};
  const regions=[],images=[],nodes=new Map();
  let heading=document.title;
  function scan(tree){
    for(const e of tree.querySelectorAll('*')){
      if(e.closest(skip)||e.ownerSVGElement)continue;
      if(e.shadowRoot&&visible(e))scan(e.shadowRoot);
      const rect=e.getBoundingClientRect();
      const w=Math.round(rect.width),h=Math.round(rect.height);
      if(!visible(e))continue;
      if(e.matches('h1,h2,h3,h4'))heading=e.innerText.trim().slice(0,100);
      const demo=e.matches('[inert],[aria-hidden=true],figure,table,video,iframe,[role=img],[role=grid]');
      if(demo && e.matches('figure') && e.querySelector('img') && !e.innerText.trim())continue;
      if(demo && e.matches('table') && e.closest('figure'))continue;
      if(demo && e.matches('[inert],[aria-hidden=true]') && !e.textContent.trim() &&
        !e.querySelector('img,canvas,svg,video,iframe') && getComputedStyle(e).backgroundImage==='none')continue;
      const large=w>=180&&h>=88;
      if(large&&(demo||e.matches('section,article,[aria-busy=true]')&&!e.querySelector('section,article'))){
        const title=(e.querySelector('h1,h2,h3,h4,caption,figcaption')?.innerText||
          e.getAttribute('aria-label')||(e.matches('figure')&&e.innerText.trim().split('\n')[0])||heading).trim().slice(0,100);
        const kind=demo?'演示':e.matches('[aria-busy=true]')?'待查看':'章节';
        regions.push({region:id(e),title,kind,w,h});
        nodes.set(id(e),e);
      }
      if(!args.vision)continue;
      const branded=e.closest('[class*="logo" i],[class*="avatar" i]');
      if(branded && /(^|[^a-z0-9])(logo|avatar)([^a-z0-9]|$)/i.test(branded.getAttribute('class')))continue;
      const image=e.matches('img,svg,canvas');
      if(!image&&!large)continue;
      const lazy=e.dataset.src||e.dataset.lazySrc;
      const url=e.currentSrc||lazy||e.getAttribute('src')||
        getComputedStyle(e).backgroundImage.match(/^url\(["']?([^"')]+)/)?.[1];
      if(!image&&!url||(!lazy&&Math.max(w,h,e.naturalWidth||0,e.naturalHeight||0)<120)||e.matches('video,iframe'))continue;
      const label=(e.alt||e.getAttribute('aria-label')||e.closest('figure')?.querySelector('figcaption')?.innerText||heading).slice(0,100);
      if(/\b(logo|avatar|icon)\b|头像|徽标/i.test(label))continue;
      const key=id(e);
      const owner=regions.findLast(r=>nodes.get(r.region).contains(e));
      images.push({mutable:e.matches('canvas,svg'),node:key,region:owner?.region,label,w,h,resource:hash(url||e.outerHTML.slice(0,1000))});
      nodes.set(key,e);
    }
  }
  scan(root);
  const revision=hash(JSON.stringify([regions,images]));
  const view={regions,images,revision,hidden:document.hidden,focused:document.hasFocus()};
  if(command==='observe')return view;
  const e=nodes.get(args.node);
  if(!e)return {changed:true};
  if(command==='pixel'){
    const meta=images.find(p=>p.node===args.node);
    if(meta?.resource!==args.resource)return {changed:true};
    let image=e;
    let src=e.currentSrc||e.dataset.src||e.dataset.lazySrc||e.getAttribute('src')||
      getComputedStyle(e).backgroundImage.match(/^url\(["']?([^"')]+)/)?.[1];
    try{
      if(e instanceof SVGSVGElement){
        const copy=e.cloneNode(true);
        copy.setAttribute('width',meta.w);copy.setAttribute('height',meta.h);
        src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(copy));
        image=new Image();
        image.src=src;
        await image.decode();
      }else if(!(e instanceof HTMLCanvasElement)&&!(e instanceof HTMLImageElement&&e.naturalWidth))throw Error();
      const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height;
      const c=document.createElement('canvas'),k=Math.min(1,1600/Math.max(w,h));
      c.width=Math.round(w*k);c.height=Math.round(h*k);
      const ctx=c.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(image,0,0,c.width,c.height);
      const pixels=new Uint32Array(ctx.getImageData(0,0,c.width,c.height).data.buffer);
      if(!pixels.some(p=>p!==pixels[0]))return {error:'图片为空白'};
      return {data:c.toDataURL('image/png')};
    }catch{
      if(src){
        const u=new URL(src,document.baseURI);
        if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password)return {src:u.href};
      }
      return {error:'无法解码图片'};
    }
  }
  const rect=e.getBoundingClientRect();
  if(command==='scroll'){
    const events=new AbortController(),origins=[];
    for(let p=parent(e);p;p=parent(p)){
      if(p===document.scrollingElement||p.scrollHeight>p.clientHeight||p.scrollWidth>p.clientWidth)
        origins.push([p,p.scrollLeft,p.scrollTop]);
    }
    const current=state[args.token]={events,origins};
    function yieldControl(){
      if(current.taken)return;
      current.taken=true;
      chrome.runtime.sendMessage({type:'research-input',token:args.token}).catch(()=>{});
    }
    for(const evt of ['pointerdown','wheel','keydown','touchstart'])addEventListener(evt,yieldControl,{capture:true,passive:true,signal:events.signal});
    e.scrollIntoView({behavior:'instant',block:rect.height>innerHeight?'start':'center',inline:'nearest'});
    const after=origins.map(([p])=>[p,p.scrollLeft,p.scrollTop]);
    current.moved=()=>after.some(([p,x,y])=>Math.abs(p.scrollLeft-x)>1||Math.abs(p.scrollTop-y)>1);
    addEventListener('scroll',()=>{if(current.moved())yieldControl()},{signal:events.signal,capture:true});
    return {};
  }
  const walk=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),lines=[];
  for(let n=walk.nextNode();n;n=walk.nextNode()){
    const el=n.parentElement,txt=n.data.trim();
    if(!txt||!visible(el))continue;
    const range=new Range();
    range.selectNodeContents(n);
    const r=range.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(r.width<2||r.height<4||x<0||y<0||x>=innerWidth||y>=innerHeight)continue;
    let clipped=false;
    for(let a=el;a;a=parent(a)){
      const s=getComputedStyle(a),b=a.getBoundingClientRect();
      if(+s.opacity<0.2||!['none','inset(0px)','inset(0%)'].includes(s.clipPath)||s.clip!=='auto'||
        s.overflowX!=='visible'&&(x<b.left||x>b.right)||s.overflowY!=='visible'&&(y<b.top||y>b.bottom)){clipped=true;break}
    }
    const hit=el.getRootNode().elementFromPoint(x,y);
    if(!clipped&&hit&&(hit.contains(el)||el.contains(hit)))lines.push([Math.round(y),Math.round(x),txt]);
  }
  
  let text='',last=-100;
  for(const [y,,txt] of lines){
    text+=(Math.abs(y-last)>6?'\n':' | ')+txt;
    last=y;
  }
  return {...view,text:text.trim(),onscreen:rect.top>=-1&&rect.top<innerHeight&&rect.left<innerWidth&&rect.right>0,
    loading:[...e.querySelectorAll('img')].some(img=>!img.complete)};
}
