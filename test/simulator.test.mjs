import test from 'node:test';
import assert from 'node:assert/strict';
import {contextFor,groundDecision,scenarios} from '../engine.mjs';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:net';

test('Последние шесть сообщений только из текущей ветки',()=>{
  const rows=Array.from({length:16},(_,i)=>({author:'А',thread:String(i%2),text:String(i),result:{}}));
  const context=contextFor(rows);
  assert.deepEqual(context.map(r=>r.text),['5','7','9','11','13','15']);
  assert.ok(context.every(r=>!('result' in r)));
});
test('Три группы поровну в обеих выборках',()=>{
  for(const split of ['control','dev'])for(const group of ['direct','other','context'])
    assert.equal(scenarios.filter(s=>s.split===split&&s.group===group).length,5);
});
test('Проверка черновика перед показом',()=>{
  const answer={intent:'link',reason:'Запрос адреса',draft:'Непроверенный адрес'};
  const decide=(...texts)=>groundDecision(answer,texts.map(text=>({text})));
  assert.equal(decide('Проиграл на ставках','Дай ссылку').action,'skip');
  assert.equal(decide('Спасибо за информацию').action,'skip');
  assert.match(decide('Про колесо подарков','Где открыть?').draft,/https:\/\/t\.me\/podarkinTG_bot$/);
});
test('Сбой, повтор, оценка, восстановление и свой вопрос через HTTP',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sim-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const preload=join(dir,'stub.mjs');
  await writeFile(preload,`let n=0;globalThis.fetch=async()=>{if(++n===1)throw Error('offline');return Response.json({message:{content:JSON.stringify({intent:'skip',reason:'Нет вопроса',draft:''})}})};`);
  const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
  const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const proc=spawn(process.execPath,['--import',pathToFileURL(preload).href,'server.mjs'],{env:{...process.env,PORT:String(port),SIM_RUNS_DIR:dir},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{if(proc.exitCode===null){const ended=once(proc,'exit');proc.kill();await ended;}});
  await once(proc.stdout,'data');
  const base='http://127.0.0.1:'+port;
  const post=async(path,b)=>{const r=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return [r.status,await r.json()];};
  assert.equal((await post('new',{scenarioId:'s16'}))[0],400);
  const [,run]=await post('new',{scenarioId:'s01'});const id=run.id;
  const [,failed]=await post('next',{id,length:0});
  assert.ok(failed.messages[0].error);
  const [,persisted]=await post('retry',{id,length:1});
  assert.equal(persisted.cursor,1);assert.equal(persisted.messages.length,1);assert.equal(persisted.messages[0].result.action,'skip');
  assert.equal((await post('next',{id,length:0}))[0],409);
  await post('review',{id,messageId:persisted.messages[0].id,rating:'error',expected:'reply',note:'Тест'});
  const [,custom]=await post('custom',{id,length:1,thread:'В',author:'Тест',text:'Проверка'});
  assert.equal(custom.messages[1].thread,'В');assert.equal(custom.cursor,1);
  const saved=await (await fetch(base+'/api/run?id='+id)).json();
  assert.equal(saved.messages[0].review.note,'Тест');
  const history=await (await fetch(base+'/api/history')).json();assert.equal(history[0].id,id);
});
