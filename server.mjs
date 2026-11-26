import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {actions,decide,model,project,scenarios,status} from './engine.mjs';

const root=fileURLToPath(new URL('.',import.meta.url));
const dir=process.env.SIM_RUNS_DIR || join(root,'runs');
mkdirSync(dir,{recursive:true});
const port=Number(process.env.PORT||4173);
const active=new Set();
const pathFor=id=>join(dir,id+'.json');
function save(run){
  const path=pathFor(run.id);
  writeFileSync(path+'.tmp',JSON.stringify(run,null,2));
  renameSync(path+'.tmp',path);
}
function invalid(message,code=400){throw Object.assign(new Error(message),{code});}
function load(id){
  if(!/^[a-f0-9-]{36}$/.test(id||'')) invalid('Неизвестный прогон.',404);
  try{return JSON.parse(readFileSync(pathFor(id),'utf8'));}catch(err){if(err.code==='ENOENT')invalid('Прогон не найден.',404);throw err;}
}
function field(value,max){
  if(typeof value!=='string'||!value.trim()||value.length>max) invalid('Проверьте длину и содержимое полей.');
  return value.trim();
}
function scenario(id){return scenarios.find(s=>s.id===id);}
const publicFiles={
  '/':['index.html','text/html'],
  '/app.js':['app.js','text/javascript'],
  '/style.css':['style.css','text/css'],
  '/bot-instructions.txt':['bot-instructions.txt','text/plain']
};
const server=http.createServer(async(req,res)=>{
  function json(data,code=200){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
  try{
    if(req.headers.host!=='127.0.0.1:'+port && req.headers.host!=='localhost:'+port) invalid('Только локальный доступ.',403);
    const url=new URL(req.url,'http://127.0.0.1');
    if(req.method==='GET'){
      if(Object.hasOwn(publicFiles,url.pathname)){
        const [file,type]=publicFiles[url.pathname];res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(readFileSync(join(root,'public',file)));return;
      }
      if(url.pathname==='/api/setup')return json({scenarios:scenarios.filter(s=>s.split==='dev').map(s=>({id:s.id,title:s.title,total:s.messages.length})),model,project,actions});
      if(url.pathname==='/api/status')return json({status:await status()});
      if(url.pathname==='/api/benchmark'){
        const path=join(dir,'evaluation-control.json');
        return json(existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null);
      }
      if(url.pathname==='/api/run')return json(load(url.searchParams.get('id')));
      if(url.pathname==='/api/history')return json(readdirSync(dir).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>load(n.slice(0,-5))).map(r=>({id:r.id,title:scenario(r.scenarioId).title,date:r.created})).sort((a,b)=>b.date.localeCompare(a.date)));
      invalid('Страница не найдена.',404);
    }
    if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json') ||
       (req.headers.origin && req.headers.origin!=='http://'+req.headers.host))invalid('Запрос отклонён.',403);
    req.setEncoding('utf8');
    let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>16000)invalid('Слишком большой запрос.',413);}
    let b;try{b=JSON.parse(raw);}catch{invalid('Некорректный JSON.');}
    if(!b||typeof b!=='object')invalid('Ожидается объект.');
    if(url.pathname==='/api/new'){
      const s=scenario(b.scenarioId);if(!s||s.split!=='dev')invalid('Выберите учебный сценарий.');
      const r={id:randomUUID(),created:new Date().toISOString(),scenarioId:s.id,cursor:0,messages:[]};save(r);return json(r);
    }
    const r=load(b.id),s=scenario(r.scenarioId);
    if(active.has(r.id))invalid('Решение ещё готовится.',409);
    if(url.pathname==='/api/review'){
      const m=r.messages.find(m=>m.id===b.messageId);
      if(!m?.result||!Object.hasOwn(actions,b.expected)||!['correct','error'].includes(b.rating))invalid('Проверьте оценку.');
      m.review={rating:b.rating,expected:b.rating==='correct'?m.result.action:b.expected,note:String(b.note||'').slice(0,500)};save(r);return json(r);
    }
    if(!['/api/next','/api/custom','/api/retry'].includes(url.pathname)) invalid('Неизвестная операция.',404);
    if(b.length!==r.messages.length)invalid('Прогон изменился. Обновите страницу.',409);
    let m=r.messages.at(-1);
    if(url.pathname==='/api/retry'){
      if(!m||m.result)invalid('Нет сообщения для повтора.');
    }else{
      if(m&&!m.result)invalid('Сначала повторите запрос модели.',409);
      let entry;
      if(url.pathname==='/api/next'){
        if(r.cursor>=s.messages.length)invalid('Сценарий завершён.');
        entry=s.messages[r.cursor++];
      }else entry={author:field(b.author,50),thread:field(b.thread,50),text:field(b.text,1500)};
      m={...entry,id:randomUUID(),result:null};r.messages.push(m);save(r);
    }
    active.add(r.id);
    const started=performance.now();
    try{
      m.result=await decide(r.messages);
      m.durationMs=Math.round(performance.now()-started);
      delete m.error;
    }catch(e){
      m.error=e.message;
    }finally{
      active.delete(r.id);
    }
    save(r);return json(r);
  }catch(e){json({error:typeof e.code==='number'?e.message:'Ошибка локального сервера.'},typeof e.code==='number'?e.code:500);}
});
server.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port));
