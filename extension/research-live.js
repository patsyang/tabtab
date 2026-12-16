import {inspectDocument} from './observe-page.js';
import {foreground} from './research-focus.js';
import {capture} from './research-sources.js';
import {imageData} from './core.js';

export function reader({signal,vision,authorize,register}){
  const frames=new Map(), scrolls=new Map();
  const live=s=>s.kind==='page'&&!s.edited&&!s.youtube&&s.documentId;
  async function inject(s,command,params={}){
    if(command!=='restore')signal.throwIfAborted();
    const [frame]=await chrome.scripting.executeScript({
      target:{tabId:s.id,documentIds:[s.documentId]},func:inspectDocument,args:[s.url,command,{vision,...params}]
    });
    const r=frame?.result;
    if(!r||r.changed)throw Error('来源 '+s.number+' 已变化，请重新读取');
    if(r.taken)throw Error('用户已接管网页，已停止读取');
    return r;
  }
  function publish(s,raw){
    const prev=frames.get(s);
    const observation=(prev?.observation||0)+(prev?.revision===raw.revision?0:1);
    const images=[];
    for(const img of raw.images){
      if(s.excluded?.has(img.node)||s.excluded?.has(img.resource))continue;
      const key=img.node+':'+img.resource;
      s.numbers??=new Map();
      if(!s.numbers.has(key)){
        s.lastImage=Math.max(s.lastImage||0,...s.numbers.values(),...s.images.map(p=>p.number))+1;
        s.numbers.set(key,s.lastImage);
      }
      images.push({...img,image:s.numbers.get(key)});
    }
    frames.set(s,{observation,revision:raw.revision,images});
    images.sort((a,b)=>Number(b.label!==s.title)-Number(a.label!==s.title)||b.w*b.h-a.w*a.h);
    return {source:s.number,observation,title:s.title,kind:s.kind,summary:s.body.slice(0,320),
      revision:raw.revision,regions:raw.regions,images:images.map(({node,resource,...p})=>p)};
  }
  async function observe(s){
    const raw=live(s)?await inject(s,'observe'):{regions:[],images:[],revision:s.version||'local'};
    return publish(s,raw);
  }
  async function region(s,node){
    const r=await inject(s,'inspect',{node});
    if(r.onscreen&&r.text&&!r.loading&&!r.hidden)return r;
    const count=scrolls.get(s)||0;
    if(count>=4)return {error:'已达本页 4 次滚动上限'};
    scrolls.set(s,count+1);
    return foreground(s,async(token,check)=>{
      const deadline=Date.now()+4000;
      let moved=false,last;
      try{
        while(Date.now()<deadline){
          check();
          const now=await inject(s,'inspect',{node,token});
          check();
          if(!now.hidden&&now.focused){
            if(!moved){
              await inject(s,'scroll',{node,token});
              moved=true;
            }else{
              if(last&&!now.loading&&last.text===now.text&&last.revision===now.revision&&now.onscreen)return now;
              last=now;
            }
          }
          await inject(s,'wait');
        }
        return {error:'区域未稳定或被遮挡，请补图'};
      }finally{
        if(moved)await inject(s,'restore',{token});
      }
    },signal);
  }
  async function pixel(s,num){
    const img=frames.get(s).images.find(i=>i.image===num);
    if(!img||s.excluded?.has(img.node))throw Error('该图片已排除');
    let {data,src,error}=await inject(s,'pixel',img);
    if(src){
      const domain=new URL(src).origin+'/*';
      if(!await chrome.permissions.contains({origins:[domain]})&&!await authorize?.(s,domain))
        return {error:'未获图片站点授权'};
      try{
        const res=await fetch(src,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])});
        if(!res.ok||!res.headers.get('content-type')?.startsWith('image/')||+res.headers.get('content-length')>12000000)throw Error();
        const blob=await res.blob();
        if(blob.size>12000000)throw Error();
        data=await imageData(blob,1600);
      }catch{signal.throwIfAborted();return {error:'图片读取失败，请补图'}}
    }
    if(!data)return {error:error||'未读取图片'};
    let picture={...img,number:num,data,checked:true};
    signal.throwIfAborted();
    if(register){
      const accepted=register(s,picture);
      if(accepted.error)return accepted;
      picture=accepted;
    }
    return {picture,region:img.region,text:'图 '+s.number+'-'+picture.number+' '+img.label};
  }
  async function execute(name,s,a){
    if(name==='observePage'||name==='listVisuals')return {view:await observe(s)};
    if(a.observation!==undefined&&frames.get(s)?.observation!==a.observation)return {error:'已过期，请重新观察'};
    if(s.youtube && (a.region || name==='readVisual'))return {error:'视频仅提供字幕'};
    if(name==='readVisual')return pixel(s,a.image);
    if(a.region){
      const r=await region(s,a.region);
      if(r.error)return r;
      const view=publish(s,r);
      return {view,text:r.text,error:!r.text&&!view.images.length?'区域未读到内容，请补图':''};
    }
    const {body,error}=live(s)?await capture(s):s;
    if(error)throw Error(error);
    const pos=a.query?body.toLowerCase().indexOf(a.query.toLowerCase()):a.offset||0;
    if(pos<0)return {error:'未找到匹配内容'};
    if(pos>=body.length)return {text:'',next:null};
    const start=a.query?Math.max(0,pos-800):pos;
    const text=body.slice(start,start+6000);
    return {text,next:start+text.length<body.length?start+text.length:null};
  }
  return {observe,execute};
}
