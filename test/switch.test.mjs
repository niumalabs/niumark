import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {Library} from '../src/library.mjs';
import {serve} from '../src/http.mjs';
import {ChannelUnavailable, connect, runWithMemory} from '../client.mjs';

const cases = JSON.parse(readFileSync(new URL('../docs/NiuMark_切换验收样例.json',import.meta.url)));
const task = cases.任务;
const title = '客户汇报方案';
const incoming = ({messages}) => JSON.parse(messages[1].content).memory;
const rejects = (promise,status) => assert.rejects(promise, e => e.status === status);
const denied = (fn,status) => assert.throws(fn, e => e.status === status);

function scenario(id,run) {
  const spec = cases.场景.find(s => s.id === id);
  test(id + ' ' + spec.名称, async t => {
    let now = Date.parse('2026-12-01T12:00Z');
    const tick = (ms=1) => now += ms;
    const db = new Library(':memory:',()=>now);
    const server = serve(db).listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(() => {server.close(); db.close();});
    const url = 'http://127.0.0.1:' + server.address().port;
    const key = db.owner('用户甲');
    const projectId = db.call(key,'project.create',{name:'客户甲'}).id;
    const owner = (method,data) => db.call(key,method,{projectId,...data});
    const create = (content,other={}) => owner('memory.create',{title,content,kind:'project',...other});
    const grant = (extra={}) => {
      const binding = {projectId,agent:'Claude',model:'Sonnet',channel:'企业专线',trust:'internal',access:'contribute',...extra};
      return {...binding,...owner('grant.create',binding),invoke:incoming};
    };
    const route = grant();
    const agent = connect(url,route);
    const invoke = (r=route,options) => runWithMemory(url,Array.isArray(r)?r:[r],task,options);
    const loads = () => db.rows('SELECT grantId,itemCount FROM loads ORDER BY id').map(r=>[r.grantId,r.itemCount]);
    await run({db,owner,create,grant,agent,invoke,loads,route,projectId,url,tick});
  });
}

scenario('M01',async ({invoke,route,loads}) => {
  assert.deepEqual(loads(),[]);
  route.invoke = params => {
    assert.deepEqual(loads(),[[route.id,0]]);
    assert.equal(params.messages.at(-1).content,task);
    assert.equal(params.model,route.model);
    assert.ok(!JSON.stringify(params).includes(route.secret));
    return incoming(params);
  };
  assert.deepEqual(await invoke(),[]);
});

scenario('M02',async ({agent,owner,grant,invoke,tick}) => {
  const proposal = await agent('memory.propose',{title,kind:'project',content:'控制在一页。优先展示结论和待决策事项。'});
  owner('memory.confirm',proposal);
  await agent('handoff.save',{title,content:'已经完成架构分析，下一步补充风险及验收指标。'});
  const codex = grant({agent:'Codex',model:'GPT',channel:'内网'});
  tick(86400000);
  const items = await invoke(codex);
  assert.equal(items.length,2);
  for (const term of ['一页','结论','待决策事项','完成架构分析','风险','验收指标']) assert.ok(JSON.stringify(items).includes(term));
});

scenario('M03',async ({route,grant,create,owner,invoke,loads}) => {
  const row = create('初稿');
  assert.equal((await invoke())[0].content,'初稿');
  owner('memory.update',{id:row.id,version:row.version,content:'定稿'});
  const next = grant({model:'另一模型'});
  assert.equal((await invoke(next))[0].content,'定稿');
  assert.deepEqual(loads(),[[route.id,1],[next.id,1]]);
});

scenario('M04',async ({grant,create,invoke,url,owner}) => {
  const hidden = create('内部绝密');
  const visible = create('可对外展示',{visibility:'external'});
  const external = grant({trust:'external',channel:'外部'});
  const call = connect(url,external);
  assert.equal((await invoke()).length,2);
  const expected = await invoke(external);
  assert.deepEqual(expected.map(i=>i.id),[visible.id]);
  assert.deepEqual(owner('memory.preview',{grantId:external.id,query:task}).items,expected);
  assert.deepEqual((await call('memory.search')).map(i=>i.id),[visible.id]);
  assert.equal((await call('memory.get',{id:visible.id})).content,'可对外展示');
  await rejects(call('memory.get',{id:hidden.id}),404);
});

scenario('M05',async ({owner,agent,create,invoke,route,grant,url}) => {
  const projectId = owner('project.create',{name:'客户乙'}).id;
  const secret = create('客户乙数据',{projectId});
  create('客户甲数据');
  assert.deepEqual((await invoke()).map(i=>i.content),['客户甲数据']);
  await rejects(agent('memory.get',{id:secret.id}),404);
  await rejects(connect(url,{...route,projectId})('memory.search'),403);
  await assert.rejects(invoke([route,grant({projectId})]),/不可跨项目/);
});

scenario('M06',async ({db,projectId,create}) => {
  const another = db.owner('用户乙');
  const row = create('私有内容');
  const own = db.call(another,'project.create',{name:'客户甲'});
  assert.deepEqual(db.call(another,'workspace.list').projects.map(p=>p.id),[own.id]);
  for (const op of ['memory.search','grant.create','project.export','memory.restore','memory.history']) {
    denied(()=>db.call(another,op,{projectId,id:row.id}),403);
  }
});

scenario('M07',async ({route,invoke,loads}) => {
  for (const field of ['agent','model','channel']) {
    await rejects(invoke({...route,[field]:'伪造',invoke:()=>assert.fail('越权调用')}),403);
  }
  assert.equal(loads().length,0);
});

scenario('M08',async ({create,route,invoke,owner,agent,loads}) => {
  const {id} = create('不应在撤权后出现');
  await invoke();
  owner('grant.revoke',{id:route.id});
  await rejects(invoke(),401);
  for (const op of ['memory.search','memory.get','memory.propose','handoff.save']) await rejects(agent(op,{id}),401);
  assert.equal(loads().length,1);
});

scenario('M09',async ({grant,db,tick,invoke}) => {
  const short = grant({expiresAt:db.now(5000)});
  await invoke(short);
  tick(5000);
  await rejects(invoke(short),401);
  assert.deepEqual(await invoke(),[]);
});

scenario('M10',async ({agent,owner,invoke}) => {
  const p = await agent('memory.propose',{title,kind:'experience',content:'待核对'});
  await rejects(agent('memory.confirm',p),403);
  await rejects(agent('memory.get',p),404);
  assert.deepEqual(await invoke(),[]);
  assert.equal(owner('memory.get',p).state,'pending');
  owner('memory.confirm',p);
  assert.equal((await agent('memory.search',{query:'核对'}))[0].content,'待核对');
  assert.equal((await invoke())[0].id,p.id);
});

scenario('M11',async ({grant,url}) => {
  const read = connect(url,grant({access:'read'}));
  for (const op of ['memory.propose','memory.confirm','memory.update','memory.forget','handoff.save','memory.history','project.export','grant.list','grant.create','project.restore','workspace.list'])
    await rejects(read(op),403);
});

scenario('M12',async ({create,owner,grant,invoke}) => {
  const {id,version} = create('初版',{visibility:'external'});
  owner('memory.update',{id,version,visibility:'internal',content:'修订'});
  denied(()=>owner('memory.update',{id,version,content:'旧副本'}),409);
  const saved = owner('memory.restore',{id,version:2,targetVersion:1});
  assert.equal(saved.content,'初版');
  assert.equal(saved.version,3);
  assert.equal(owner('memory.history',{id}).length,3);
  assert.deepEqual(await invoke(grant({trust:'external'})),[]);
});

scenario('M13',async ({agent,create,db,invoke,tick}) => {
  const record = create('短效',{expiresAt:db.now(100)});
  await agent('handoff.save',{title,content:'尚未完成'});
  tick();
  await agent('handoff.save',{title,content:'已完成'});
  assert.deepEqual((await invoke()).map(i=>i.content),['已完成','短效']);
  tick(100);
  await rejects(agent('memory.get',record),404);
  assert.equal((await invoke()).length,1);
  tick(7*86400000);
  assert.deepEqual(await invoke(),[]);
  assert.deepEqual(await agent('memory.search'),[]);
});

scenario('M14',async ({owner,create,invoke,agent}) => {
  const {id,version} = create('原文');
  owner('memory.update',{id,version,content:'修改'});
  owner('memory.forget',{id,version:2});
  await rejects(agent('memory.get',{id}),404);
  denied(()=>owner('memory.history',{id}),404);
  assert.deepEqual(await invoke(),[]);
  assert.deepEqual(owner('project.export',{format:'json'}).records,[]);
});

scenario('M15',async ({route,grant,create,invoke,loads}) => {
  create('内部');
  create('可公开',{visibility:'external'});
  route.invoke = params => {
    assert.equal(incoming(params).length,2);
    throw new ChannelUnavailable();
  };
  const fallback = grant({trust:'external',channel:'外部'});
  assert.deepEqual((await invoke([route,fallback])).map(i=>i.content),['可公开']);
  assert.deepEqual(loads(),[[route.id,2],[fallback.id,1]]);
});

scenario('M16',async ({route,grant,invoke,url,loads}) => {
  let calls = 0;
  route.invoke = () => { calls++; throw new ChannelUnavailable(); };
  const fallback = {...grant(),secret:'invalid',invoke:()=>calls++};
  await rejects(invoke([route,fallback]),401);
  await assert.rejects(runWithMemory('http://127.0.0.1:1',[route],task));
  assert.equal(calls,1);
  assert.equal(loads().length,1);
});

scenario('M17',async ({agent,create,invoke}) => {
  create('关键决策'.repeat(100));
  await agent('handoff.save',{title,content:'下一步'.repeat(50)});
  for(let n=0;n<12;n++) create('客户例行周会',{title:'例会'+n});
  const matches = await invoke(undefined,{limit:3,maxChars:60});
  assert.equal(matches.length,2);
  assert.ok(matches.every(i=>i.truncated && i.title===title));
  assert.equal(matches.map(i=>i.content).join('').length,60);
  assert.equal((await invoke(undefined,{limit:1})).length,1);
});
