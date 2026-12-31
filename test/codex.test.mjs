import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Library} from '../src/library.mjs';
import {codexPrompt,codexModels} from '../src/codex.mjs';
import {serve} from '../src/http.mjs';

async function setup(t,{demo=false,run}={}) {
  let now=Date.now();
  const db=new Library(':memory:',()=>now);
  const key=db.owner('甲'), other=db.owner('乙');
  const projectId=db.call(key,'project.create',{name:'项目'}).id;
  const owner=(method,params)=>db.call(key,method,{projectId,...params});
  const model=codexModels[0];
  const grantId=owner('codex.enable',{model}).id;
  const calls=[];
  const server=serve(db,{demo,runCodex:async (load,task)=>{
    calls.push({prompt:codexPrompt(load,task), count:db.get('SELECT count(*) n FROM loads').n, model:load.model});
    if (run) await run({owner,grantId});
    return {model:load.model,answer:'本地替身',session:'sample'};
  }}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();db.close();});
  async function call(method,params={},status=200,credential=key) {
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/v1/'+method,{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},
      body:JSON.stringify({projectId,model,grantId,query:'继续客户汇报方案',...params})
    });
    const data=await response.json();
    assert.equal(response.status,status,data.error);
    return data;
  }
  return {call,owner,db,key,other,projectId,grantId,model,calls,tick:()=>now+=10000};
}

test('Codex 授权仅外部只读，重复授权不复制，不能通过模型令牌触发本机程序',async t=>{
  const {call,owner,grantId,model,calls}=await setup(t);
  assert.deepEqual(await call('codex.enable'),{id:grantId});
  const rows=owner('grant.list');
  assert.equal(rows.length,1);
  assert.equal(rows[0].trust,'external');
  assert.equal(rows[0].access,'read');
  const {secret}=owner('grant.create',{model,channel:'ChatGPT',agent:'Codex',trust:'external'});
  for (const method of ['codex.enable','codex.ask']) await call(method,{},403,secret);
  await call('codex.enable',{model:'--untrusted'},400);
  assert.equal(calls.length,0);
});

test('Codex 每次重读，注入最少字段，切换后不会复用旧回复',async t=>{
  const {call,owner,projectId,key,model,calls}=await setup(t);
  const data={title:'客户汇报方案',kind:'project'};
  owner('memory.create',{...data,content:'内部原文'});
  owner('memory.propose',{...data,visibility:'external',content:'尚未确认'});
  const h=owner('handoff.save',{...data,visibility:'external',content:'第一轮'});
  const first=await call('codex.ask',{messages:[{content:'自带资料'}]});
  assert.equal(first.sources.length,1);
  assert.equal(first.model,model);
  assert.match(calls[0].prompt,/第一轮/);
  owner('memory.update',{id:h.id,version:1,content:'第二轮'});
  const next=codexModels[1], {id}=await call('codex.enable',{model:next});
  await call('codex.ask',{model:next,grantId:id});
  assert.match(calls[1].prompt,/第二轮/);
  assert.doesNotMatch(calls[1].prompt,/第一轮|本地替身/);
  assert.deepEqual(calls.map(c=>[c.count,c.model]),[[1,model],[2,next]]);
  for (const {prompt} of calls) for (const s of ['内部原文','尚未确认','自带资料',h.id,projectId,key]) assert.ok(!prompt.includes(s));
});

test('未授权、跨用户、错误渠道、信任级别、到期和撤销都不会启动 Codex',async t=>{
  const {call,owner,db,other,model,grantId,calls,tick}=await setup(t);
  const base={agent:'Codex',model,channel:'ChatGPT',trust:'external'};
  for (const patch of [{trust:'internal'},{agent:'别的助手'},{channel:'其他渠道'}]) {
    const {id}=owner('grant.create',{...base,...patch});
    await call('codex.ask',{grantId:id},403);
  }
  await call('codex.ask',{projectId:owner('project.create',{name:'另一个项目'}).id},403);
  await call('codex.ask',{},403,other);
  await call('codex.ask',{model:codexModels[1]},403);
  await call('codex.ask',{query:' '},400);
  const {id}=owner('grant.create',{...base,expiresAt:db.now(5000)});
  tick();
  await call('codex.ask',{grantId:id},403);
  owner('grant.revoke',{id:grantId});
  await call('codex.ask',{},403);
  assert.equal(db.get('SELECT count(*) n FROM loads').n,0);
  assert.equal(calls.length,0);
});

test('加载事务失败时不启动 CLI，不返回旧上下文',async t=>{
  const {db,call,calls}=await setup(t);
  await call('codex.ask');
  db.db.exec("CREATE TRIGGER block_load BEFORE INSERT ON loads BEGIN SELECT RAISE(ABORT,'synthetic'); END");
  await call('codex.ask',{},500);
  assert.equal(calls.length,1);
});

test('撤权期间正在生成的回复不再显示',async t=>{
  const {call,calls}=await setup(t,{run:({owner,grantId})=>owner('grant.revoke',{id:grantId})});
  const result=await call('codex.ask',{},403);
  assert.equal(calls.length,1);
  assert.ok(!result.answer);
});

test('演示库不允许真实模型调用或开通授权',async t=>{
  const {call,calls}=await setup(t,{demo:true});
  assert.deepEqual((await call('workspace.list')).codexModels,[]);
  await call('codex.ask',{},403);
  await call('codex.enable',{},403);
  assert.equal(calls.length,0);
});
