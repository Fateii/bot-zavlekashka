const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const el=document.createElement(tag);el.textContent=text??'';if(cls)el.className=cls;return el;};
const opt=(value,label)=>new Option(label,value);
let run,setup,busy=false;
async function api(path,data){
  const res=await fetch('/api/'+path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});
  const value=await res.json();if(!res.ok)throw Error(value.error);return value;
}
async function checked(job){
  if(busy)return;busy=true;$('notice').textContent='';render();
  try{await job();}catch(e){$('notice').textContent=e.message;}
  finally{busy=false;render();}
}
async function history(){
  const list=await api('history');
  $('history').replaceChildren(opt('','Выберите прогон'),...list.map(r=>opt(r.id,r.title+' · '+new Date(r.date).toLocaleString('ru-RU'))));
  $('history').value=run?.id||'';
}
async function change(path,extra={}){
  const updated=await api(path,{id:run?.id,length:run?.messages.length,...extra});
  run=updated;localStorage.setItem('practiceRun',run.id);
  if(path==='new')await history();
  if(['next','retry','custom'].includes(path))void modelStatus();
}
function button(label,job){
  const b=node('button',label);b.type='button';b.disabled=busy;b.onclick=job;return b;
}
function reviewControls(m){
  const area=node('div','','review');
  area.append(node('span','Оценка решения','review-label'));
  if(m.review)area.append(node('small',m.review.rating==='correct'?'Отмечено как верное':'Ожидалось: '+setup.actions[m.review.expected]));
  const submit=(rating,expected,note='')=>checked(()=>change('review',{messageId:m.id,rating,expected,note}));
  area.append(button('Верно',()=>submit('correct',m.result.action)),button('Ошибка',()=>{
    const select=node('select');select.setAttribute('aria-label','Ожидаемое действие');
    for(const [k,v] of Object.entries(setup.actions))select.add(opt(k,v));
    select.value=m.review?.expected||m.result.action;
    const note=node('input');note.placeholder='Что исправить в ответе?';note.setAttribute('aria-label','Комментарий к ошибке');note.maxLength=500;
    area.replaceChildren(node('span','Ожидалось'),select,note,button('Сохранить',()=>submit('error',select.value,note.value)));
  }));return area;
}
function render(){
  if(!setup)return;
  const s=setup.scenarios.find(s=>s.id===run?.scenarioId), messages=run?.messages||[];
  const pending=messages.length&&!messages.at(-1).result;
  $('title').textContent=s?.title||'Выберите сценарий';
  $('counter').textContent=s?'Реплика '+run.cursor+' из '+s.total:'0 / 0';
  $('steps').max=s?.total||1;
  $('steps').value=run?.cursor||0;
  $('newRun').disabled=$('history').disabled=$('scenario').disabled=busy;
  $('next').disabled=busy||!run||pending||run.cursor>=s.total;
  $('next').textContent=busy?'Обработка…':s&&run.cursor>=s.total?'Сценарий завершён':'Следующая реплика';
  $('retry').hidden=!pending;$('retry').disabled=busy;
  $('custom').querySelector('button').disabled=busy||!run||pending;
  $('feed').replaceChildren();
  if(!messages.length)$('feed').append(node('p',run?'Нажмите «Следующая реплика», чтобы начать диалог.':'Начните прогон выбранного диалога.','empty'));
  for(const m of messages){
    const el=node('article','','entry');
    const byline=node('div','','byline');
    const avatar=node('span',Array.from(m.author)[0]||'·','avatar');
    avatar.setAttribute('aria-hidden','true');
    byline.append(avatar,node('strong',m.author),node('small','Ветка '+m.thread));
    el.append(byline,node('p',m.text));
    if(m.result){
      const d=node('div','','decision');
      const head=node('div','','decisionhead');
      head.append(node('small','Решение модели'));
      if(m.durationMs)head.append(node('small',(m.durationMs/1000).toLocaleString('ru-RU',{maximumFractionDigits:1})+' с'));
      d.append(head,node('b',setup.actions[m.result.action]),node('p',m.result.reason));
      if(m.result.draft)d.append(node('small','Черновик от @podarkinTG_bot','draft'),...m.result.draft.split('\n').map(line=>node('p',line)));
      el.append(d,reviewControls(m));
    }else el.append(node('p',m.error||'Ожидает решения модели.','warn'));
    $('feed').append(el);
  }
  const metrics={reviewed:0,missed:0,extra:0,wrong:0};const errors=[];
  for(const m of messages){
    if(!m.review)continue;metrics.reviewed++;
    if(m.review.rating==='correct')continue;
    if(m.result.action==='skip'&&m.review.expected!=='skip')metrics.missed++;
    else if(m.review.expected==='skip'&&m.result.action!=='skip')metrics.extra++;
    else metrics.wrong++;
    errors.push(node('p',m.text+' — '+(m.review.note||'Ожидалось: '+setup.actions[m.review.expected])));
  }
  $('metrics').replaceChildren(...[['Оценено',metrics.reviewed],['Пропуски вопросов',metrics.missed],['Лишние ответы',metrics.extra],['Ошибки в ответе',metrics.wrong]].map(([label,value])=>{
    const metric=node('div','','metric');
    metric.append(node('b',String(value)),node('small',label));
    return metric;
  }));
  $('errors').replaceChildren(...errors);
}
async function modelStatus(){try{const info=await api('status');$('status').textContent=info.status;document.querySelector('.dot').classList.toggle('ready',info.status==='Готова');}catch{$('status').textContent='Нет связи с сервером';}}
async function showBenchmark(){
  const report=await api('benchmark');
  if(!report?.results?.length)return;
  const details=node('details');
  details.append(node('summary','Контрольная проверка · '+report.actionsCorrect+' из '+report.results.length+' решений'));
  for(const row of report.results){
    const entry=node('article','','entry');
    entry.append(node('strong',row.title),node('p',row.context.at(-1).text));
    entry.append(node('small',setup.actions[row.result.action]+' · '+(row.exact?'Совпадает с эталоном':'Есть расхождение')));
    if(row.result.draft)entry.append(node('p',row.result.draft));
    details.append(entry);
  }
  document.querySelector('.report').append(details);
}
$('newRun').onclick=()=>checked(()=>change('new',{scenarioId:$('scenario').value}));
$('history').onchange=()=>{const id=$('history').value;if(id)checked(async()=>{run=await api('run?id='+id);localStorage.setItem('practiceRun',id);$('scenario').value=run.scenarioId;});};
async function step(path,extra){await checked(()=>change(path,extra));$('feed').scrollTop=$('feed').scrollHeight;}
$('next').onclick=()=>step('next');$('retry').onclick=()=>step('retry');
$('composerToggle').onclick=()=>{
  const panel=$('composer');
  panel.hidden=!panel.hidden;
  $('composerToggle').setAttribute('aria-expanded',String(!panel.hidden));
  if(!panel.hidden)$('message').focus();
};
$('custom').onsubmit=async e=>{e.preventDefault();const before=run.messages.length;await step('custom',{author:$('author').value,thread:$('thread').value,text:$('message').value});if(run.messages.length>before)$('message').value='';};
try{
  setup=await api('setup');
  $('scenario').replaceChildren(...setup.scenarios.map(s=>opt(s.id,s.title)));
  const id=localStorage.getItem('practiceRun');
  if(id){try{run=await api('run?id='+id);$('scenario').value=run.scenarioId;}catch{localStorage.removeItem('practiceRun');}}
  await history();render();await Promise.all([modelStatus(),showBenchmark()]);
}catch(e){$('notice').textContent=e.message;}
