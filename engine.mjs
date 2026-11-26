import { readFileSync } from 'node:fs';

export const project = JSON.parse(readFileSync(new URL('./data/project.json', import.meta.url), 'utf8'));
export const scenarios = JSON.parse(readFileSync(new URL('./data/scenarios.json', import.meta.url), 'utf8'));
export const model = 'qwen2.5:3b';
const host = 'http://127.0.0.1:11434';
export const actions = {skip:'Пропустить', reply:'Предложить ответ', clarify:'Нужно уточнение'};
const drafts = {
  first: project.first,
  claim: project.claim,
  both: project.first + ' ' + project.claim,
  link: 'Вот ссылка на наше колесо: https://t.me/' + project.handle.slice(1),
  skip: '', clarify: ''
};
export function actionFor(intent) {
  return ['skip','clarify'].includes(intent) ? intent : 'reply';
}
export function contextFor(messages) {
  const latest = messages.at(-1);
  return messages.filter(m => m.thread === latest.thread).slice(-6)
    .map(({author,thread,text}) => ({author,thread,text}));
}
export function groundDecision(answer, context, replyDrafts = drafts) {
  const latest = context.at(-1);
  const topic=context.map(m=>m.text).join(' ');
  const risk = /отыгра[тю]|проигр(ал|ыш)|зависимост.{0,15}(став|игр)|деньги на (еду|жиль[её]).{0,20}(потрат|став)/iu;
  if (context.some(m => risk.test(m.text))) {
    return {action:'skip',intent:'skip',reason:'В ветке упомянут проигрыш или рискованная игра.',draft:''};
  }
  // The assistant only represents this project. A generic gift, wheel or subscription
  // in an unrelated discussion is insufficient context for intervening.
  const projectMention=/podarkintg_bot|колес\p{L}*\s+(?:с\s+)?подар|подарочн\p{L}*\s+колес|(?:ваш|наш|эт|команд)\p{L}*\s+(?:мини-приложен|бот|проект|колес)|(?:подар|выигрыш|приз)\p{L}*.{0,40}(?:в\s+колес|вращен)|подписк\p{L}*.{0,40}выигрыш/iu;
  if (!projectMention.test(topic)) {
    return {action:'skip',intent:'skip',reason:'Ветка не содержит явного указания на проект.',draft:''};
  }
  const terms=/автопродл|продлева|стоимост|сколько.{0,16}стоит|сумм\p{L}*.{0,20}спиш|списани|на сколько (?:дней|месяцев)|шанс|вероятност/iu;
  const firstAttempt=/перв\p{L}*\s+(?:попыт|вращ|ход|спин)/iu;
  const asksQuestion=/\?|(?:^|\s)(?:подскаж|расскаж|сколько|как\s|како|каки|какая|будут ли)/iu.test(latest.text);
  if (asksQuestion && terms.test(latest.text) && !firstAttempt.test(latest.text)) {
    return {action:'clarify',intent:'clarify',reason:'Этих условий нет в карточке проекта.',draft:''};
  }
  if (answer.intent==='first' && /получени|выдач/iu.test(latest.text) && firstAttempt.test(latest.text)) {
    return {action:'reply',intent:'both',reason:'Вопрос охватывает первую попытку и получение подарка.',draft:replyDrafts.both};
  }
  if (answer.intent === 'link' && !/где|куда|ссылк|адрес|как (?:вас )?(?:найти|открыть|попасть|зайти)|скинь|пришли/iu.test(latest.text)) {
    return {action:'skip',intent:'skip',reason:'Участник не запросил адрес проекта.',draft:''};
  }
  return {intent:answer.intent,action:actionFor(answer.intent),reason:answer.reason,draft:replyDrafts[answer.intent]};
}
const instructionFile = new URL('./public/bot-instructions.txt', import.meta.url);
async function ollama(path, options={}) {
  let res;
  try { res = await fetch(host+path, {signal:AbortSignal.timeout(180000), ...options}); }
  catch { throw new Error('Нет ответа от Ollama. Проверьте, что сервис запущен, и повторите запрос.'); }
  if (!res.ok) throw new Error(res.status === 404 ? 'Модель не найдена. Выполните ollama pull '+model : 'Ollama вернула ошибку '+res.status+'. Повторите запрос.');
  return res.json();
}
export async function status() {
  try { const data = await ollama('/api/tags',{signal:AbortSignal.timeout(1800)});
    return data.models.some(m=>m.name===model) ? 'Готова' : 'Требуется загрузка модели';
  } catch { return 'Ollama недоступна'; }
}
export async function decide(messages) {
  const context=contextFor(messages);
  const instruction = readFileSync(instructionFile, 'utf8').trimEnd();
  const replyDrafts = {...drafts};
  for (const [, intent, draft] of instruction.matchAll(/^(first|claim|link)[ \t]*=[ \t]*(\S[^\r\n]*)/gm)) {
    replyDrafts[intent] = draft.trim();
  }
  replyDrafts.both = replyDrafts.first + '\n' + replyDrafts.claim;
  const greeting = instruction.match(/^greeting[ \t]*=[ \t]*(\S[^\r\n]*)/m)?.[1].trim() || 'Привет!';
  const response = await ollama('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    model,stream:false,keep_alive:'10m',options:{temperature:0,num_ctx:3072,num_predict:260,seed:42},
    messages:[{role:'system',content:instruction + '\nТаблица: ' + JSON.stringify(replyDrafts)},{role:'user',content:JSON.stringify({history:context.slice(0,-1),current:context.at(-1)})}],
    format:{type:'object',properties:{intent:{type:'string',enum:Object.keys(replyDrafts)},reason:{type:'string'},draft:{type:'string',enum:[...new Set(Object.values(replyDrafts))]}},required:['intent','reason','draft'],additionalProperties:false}
  })});
  let answer;
  try { answer=JSON.parse(response.message.content); } catch { throw new Error('Нечитаемый ответ модели. Повторите запрос.'); }
  if(!answer || !Object.hasOwn(drafts,answer.intent) || !answer.reason?.trim?.()) throw new Error('Модель вернула неполное решение.');
  // Select the verified text for the chosen intent even if the model mixed up two valid drafts.
  const result = groundDecision(answer, context, replyDrafts);
  const author = messages.at(-1).author.trim().toLowerCase();
  const greeted = messages.slice(0, -1).some(message =>
    message.author.trim().toLowerCase() === author && message.result?.draft
  );
  if (result.draft && !greeted) result.draft = greeting + ' ' + result.draft;
  return {...result,modelIntent:answer.intent};
}
