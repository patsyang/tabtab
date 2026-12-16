import pathlib,tempfile,subprocess,threading,shutil,json,sys,os,queue
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
d=pathlib.Path(__file__).parent.resolve()
q=queue.Queue()
class Server(BaseHTTPRequestHandler):
 def do_GET(self):
  self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers()
  self.wfile.write(b"""<article>ARTICLE<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='150'%3E%3Crect width='100' height='100' fill='red'/%3E%3C/svg%3E"></article>""")
 def do_POST(self):
  q.put(self.rfile.read(int(self.headers['Content-Length'])).decode())
  self.send_response(200);self.end_headers()
srv=ThreadingHTTPServer(('127.0.0.1',0),Server)
threading.Thread(target=srv.serve_forever,daemon=True).start()
origin='http://127.0.0.1:'+str(srv.server_port)
with tempfile.TemporaryDirectory() as t:
 folder=pathlib.Path(t)
 ext=folder/'extension'
 ext.mkdir()
 (ext/'manifest.json').write_text(json.dumps(dict(manifest_version=3,name='FF Test',version='1',permissions=['scripting','storage','tabs'],host_permissions=['http://127.0.0.1/*'],background={'scripts':['worker.js']},browser_specific_settings={'gecko':{'id':'probe@example.invalid'}})))
 (ext/'worker.js').write_text("browser.tabs.create({url:browser.runtime.getURL('index.html')})")
 (ext/'index.html').write_text('<script src="start.js"></script>')
 for f in pathlib.Path('extension').glob('*.js'):shutil.copy(f,ext)
 (ext/'start.js').write_text("""(async()=>{
 let info=[navigator.userAgent]
 try{
 let a=await browser.tabs.create({url:'ORIGIN/test',active:false})
 await new Promise(r=>setTimeout(r,1300))
 await browser.storage.local.set({chosen:['NOTE','CLIP'],other:'PRIVATE'})
 const [doc]=await browser.scripting.executeScript({target:{tabId:a.id},func:()=>document.title})
 info.push(['documentId',!!doc.documentId])
 const {capture}=await import('./research-sources.js')
 const {explore}=await import('./research-agent.js')
 const {scan}=await import('./visual-source.js')
 const tab=await browser.tabs.get(a.id)
 const page=await capture(tab)
 info.push(['body',page.body, page.error])
 const images=await browser.scripting.executeScript({target:{tabId:a.id,documentIds:[doc.documentId]},func:scan,args:[tab.url,1000000]})
 info.push(['images',images[0].result.pictures.length])
 let count=0
 const r=await explore({catalog:[{source:1,observation:1,regions:[],images:[]}],execute:async()=>({text:(await capture(tab)).body}),sources:[{...page,kind:'page',number:1,title:'fixture',images:[]}],task:'test',signal:new AbortController().signal,
 verify:async()=>{},progress:()=>{},negotiate:async()=>count++?{}:{tool_calls:[{id:'id',type:'function',function:{name:'readPage',arguments:'{"source":1,"observation":1,"region":0}'}}]}})
 info.push(['readPage',r.evidence[0].text==='ARTICLE'])
 }catch(e){info.push(String(e).slice(0,160))}
 await fetch('ORIGIN/test',{method:'POST',body:JSON.stringify(info)})
 })()""".replace('ORIGIN',origin),encoding='utf8')
 cmd=['node',sys.argv[1],'run','--no-reload','--firefox',sys.argv[2],'--source-dir',str(ext),'--args=-headless']
 proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env={**os.environ,'MOZ_HEADLESS':'1'})
 try:
  response=json.loads(q.get(timeout=20))
  print(response)
  assert ['readPage', True] in response and ['images',1] in response
 except queue.Empty: raise TimeoutError('Firefox 运行超时')
 finally:
  if proc.poll()==None:proc.terminate()
  print(proc.communicate(timeout=6)[0].decode(errors='replace')[-420:])
srv.shutdown()
