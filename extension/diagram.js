import {copyText} from './ai-runner.js';
import {modal} from './core.js';

// 在限制联网的独立文档中排版，主页面只展示静态图片。
let ready;
function engine(){
  if(!ready)ready=new Promise((resolve,reject)=>{
    const frame=document.createElement('iframe');
    frame.className='diagram-engine';
    frame.inert=true;
    frame.onload=()=>{
      const api=frame.contentWindow.mermaid;
      if(!api)return reject(Error('图表组件加载失败'));
      api.initialize({layout:'dagre',startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true,
        theme:document.documentElement.dataset.theme==='dark'?'dark':'neutral',
        htmlLabels:false,flowchart:{htmlLabels:false,useMaxWidth:false,wrappingWidth:420,rankSpacing:36}});
      resolve(api);
    };
    frame.src='diagram.html';
    document.body.append(frame);
  });
  return ready;
}

export async function diagram(pre){
  const source=pre.textContent.replace(/\n$/,'');
  const box=document.createElement('section');
  box.className='diagram';
  box.innerHTML=`<div class="row"><button>图表</button><button>源码</button><button>复制源码</button></div>
    <div class="diagram-view">正在绘图…</div>`;
  const [chart,code,copy]=box.querySelectorAll('button');
  const view=box.lastElementChild;
  pre.replaceWith(box);
  box.append(pre);
  function select(showCode){
    chart.setAttribute('aria-pressed',String(!showCode));
    code.setAttribute('aria-pressed',String(showCode));
    view.hidden=showCode;
    pre.hidden=!showCode;
  }
  chart.onclick=()=>select(false);
  code.onclick=()=>select(true);
  copy.onclick=()=>copyText(source);
  select(false);
  try{
    const api=await engine();
    if(!box.isConnected)return;
    const {svg}=await api.render('chart-'+crypto.randomUUID(),source);
    const img=new Image();
    img.alt='Mermaid 图表';
    // 百分比宽度在独立图片中可能折叠，按原图 viewBox 设置固有尺寸。
    const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
    const root=doc.documentElement;
    const bounds=root.viewBox?.baseVal;
    if(bounds?.width && bounds.height){
      root.setAttribute('width',bounds.width);
      root.setAttribute('height',bounds.height);
    }
    img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(root));
    await img.decode();
    const expand=document.createElement('button');
    expand.title='放大查看';
    expand.append(img);
    expand.onclick=()=>{
      const dialog=modal('Mermaid 图表','<div class="diagram-full"></div>','diagram-dialog');
      dialog.querySelector('.diagram-full').append(img.cloneNode());
    };
    view.replaceChildren(expand);
  }catch(error){
    chart.disabled=true;
    select(true);
    const hint=document.createElement('small');
    hint.textContent=error.message==='MERMAID_UNSUPPORTED'
      ? '精简版不支持此图型或布局，可复制源码。'
      : '图表无法渲染，请检查 Mermaid 语法。';
    pre.before(hint);
  }
}

