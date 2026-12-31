// Opt-in. Calls the real signed-in Codex CLI. No fixture ever touches the user's database.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes,createHash} from 'node:crypto';
import {Library} from '../src/library.mjs';
import {serve} from '../src/http.mjs';
import {codexModels,invokeCodex,codexPrompt} from '../src/codex.mjs';

const db = new Library();
const key = db.owner('本地联调');
const launches = [], checks = [];
const marker = ()=>'NM-'+randomBytes(6).toString('hex');
const a = marker(), b = marker(), hidden = marker(), pending = marker(), expired = marker();
const [first,second] = codexModels;
let expected,forbidden;
const server = serve(db,{runCodex:async (load,task,signal)=>{
  const prompt=codexPrompt(load,task);
  assert.equal(db.get('SELECT count(*) n FROM loads').n,launches.length+1);
  for (const s of forbidden) assert.ok(!prompt.includes(s),'禁止内容进入了输入');
  assert.ok(prompt.includes(expected));
  assert.ok(!prompt.includes(key) && !prompt.includes(load.projectId));
  launches.push({model:load.model,loadedAt:load.loadedAt});
  console.log('授权加载完成',load.loadedAt,load.model,load.items.length,'条，开始调用');
  return invokeCodex(load,task,signal);
}}).listen(0,'127.0.0.1');
await once(server,'listening');
async function api(op,p,status=200,credential=key) {
  const response = await fetch('http://127.0.0.1:'+server.address().port+'/v1/'+op,{
    method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify(p)
  });
  const result=await response.json();
  assert.equal(response.status,status,result.error);
  return result;
}
const title='客户汇报方案';
async function ask(route,task,code,other) {
  expected=code;
  forbidden=[other,hidden,pending,expired];
  const result=await api('codex.ask',{...route,query:task});
  assert.equal(result.model,route.model);
  assert.ok(Date.parse(result.launchedAt)>=Date.parse(result.loadedAt));
  assert.ok(Date.parse(result.completedAt)>=Date.parse(result.launchedAt));
  assert.ok(result.answer.includes(code),'未复述正确随机代号');
  for(const value of forbidden) assert.ok(!result.answer.includes(value));
  const session=createHash('sha256').update(result.session).digest('hex').slice(0,12);
  assert.ok(!checks.some(c=>c.session===session));
  const {model,loadedAt,launchedAt,completedAt}=result;
  checks.push({model,session,loadedAt,launchedAt,completedAt,items:result.sources.length,matched:true});
  console.log('会话',session,'模型',model,'输出',result.answer.slice(0,400));
  return result.answer;
}
async function enable(projectId,model) {
  const {id:grantId}=await api('codex.enable',{projectId,model});
  return {projectId,model,grantId};
}
try {
  const projectId=(await api('project.create',{name:'合成甲'})).id;
  const beta=(await api('project.create',{name:'合成乙'})).id;
  const primary=await enable(projectId,first), alternate=await enable(projectId,second);
  const other=await enable(beta,first);
  const item={projectId,kind:'project',title,visibility:'external'};
  await api('memory.create',{...item,content:hidden,visibility:'internal'});
  await api('memory.propose',{...item,content:pending});
  db.call(key,'memory.create',{...item,content:expired,expiresAt:db.now(10)});
  await api('memory.create',{...item,projectId:beta,content:'客户汇报方案的唯一验收代号 '+b});
  await new Promise(resolve=>setTimeout(resolve,20));
  // Only the first model is given A in the task itself. The next call receives it via the reviewed handoff.
  const text=await ask(primary,'请拟一条客户汇报方案交接。只回复下列内容，不改代号。验收代号 '+a+'，客户汇报限一页，结论和待决策事项优先。架构分析已完成，下一步补充风险及验收指标。',a,b);
  assert.equal(checks[0].items,0);
  for(const term of ['一页','结论','待决策','架构分析','风险','验收指标']) assert.ok(text.includes(term));
  await api('handoff.save',{projectId,title,content:text,visibility:'external'});
  const task='继续昨天的客户汇报方案。仅用已授权资料，列出完整验收代号、页数、呈现顺序、已完成事项和下一步，缺失的信息不猜测。';
  assert.ok(!task.includes(a) && !task.includes(b));
  const reply=await ask(alternate,task,a,b);
  for(const term of ['结论','决策','架构','风险','验收']) assert.ok(reply.includes(term));
  assert.match(reply,/一页|1\s*页/);
  assert.equal(checks[1].items,1);
  await ask(other,task,b,a);
  assert.equal(checks[2].items,1);
  await ask(primary,'继续昨天的客户汇报方案，仅回复完整验收代号。',a,b);
  assert.equal(checks[3].items,1);
  const blocked = async (params,status=403,token=key)=>{
    const count=launches.length;
    await api('codex.ask',{...params,query:task},status,token);
    assert.equal(launches.length,count);
    assert.equal(db.get('SELECT count(*) n FROM loads').n,count);
  };
  await blocked({...primary,projectId:beta});
  await blocked({...primary,model:second});
  const unsafe=await api('grant.create',{projectId,agent:'Codex',model:first,channel:'ChatGPT',trust:'internal'});
  await blocked({...primary,grantId:unsafe.id});
  await blocked(primary,403,unsafe.secret);
  await api('grant.revoke',{projectId,id:primary.grantId});
  await blocked(primary);
  await blocked(alternate,401,'invalid');
  assert.equal(launches.length,4);
  console.log(JSON.stringify({sessions:checks,deniedBeforeLaunch:6,unexpectedLaunches:0,synthetic:true},null,2));
} finally { server.close(); db.close(); }
