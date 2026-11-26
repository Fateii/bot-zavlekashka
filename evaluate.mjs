import {mkdirSync,existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {scenarios,project,model,decide,actionFor,status} from './engine.mjs';

const split=process.argv[2]||'dev';
if(!['dev','control'].includes(split)) throw Error('Используйте dev или control.');
if(await status()!=='Готова')throw Error('Для проверки запустите Ollama и загрузите '+model);
const dir=new URL('./runs/',import.meta.url);
mkdirSync(dir,{recursive:true});
const file=new URL('evaluation-'+split+'.json',dir);
const temp=new URL('evaluation-'+split+'.tmp',dir);
const report=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{split,model,started:new Date().toISOString(),results:[]};
for(const s of scenarios.filter(s=>s.split===split)){
  if(report.results.some(row=>row.id===s.id))continue;
  const begin=performance.now();
  const result=await decide(s.messages);
  const row={id:s.id,title:s.title,context:s.messages,expected:s.expected,result,correct:result.action===actionFor(s.expected),exact:result.intent===s.expected,ms:Math.round(performance.now()-begin)};
  report.results.push(row);
  report.actionsCorrect=report.results.filter(r=>r.correct).length;
  report.intentsCorrect=report.results.filter(r=>r.exact).length;
  report.rawActionsCorrect=report.results.filter(r=>actionFor(r.result.modelIntent)===actionFor(r.expected)).length;
  report.project=project;
  writeFileSync(temp,JSON.stringify(report,null,2));renameSync(temp,file);
  console.log(s.id,s.expected,result.intent,row.ms+'ms');
}
console.log(split,report.actionsCorrect+'/15 решений,',report.intentsCorrect+'/15 точных намерений');
