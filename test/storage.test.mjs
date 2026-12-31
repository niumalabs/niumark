import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Library} from '../src/library.mjs';
import {serve} from '../src/http.mjs';
import {seed} from '../src/demo.mjs';

function fixture(t) {
  const db = new Library();
  t.after(()=>db.close());
  const key = db.owner('甲');
  const projectId = db.call(key,'project.create',{name:'星河'}).id;
  const owner = (method,p={})=>db.call(key,method,{projectId,...p});
  const save = (extra={})=>owner('memory.create',{kind:'project',title:'客户汇报',content:'原文',...extra});
  return {db,projectId,owner,save,key};
}

test('落盘重启保留记忆和授权，管理会话不跨进程，撤权持久化',t=>{
  const root = mkdtempSync(join(tmpdir(),'niumark-test-'));
  const path = join(root,'test.sqlite');
  let db = new Library(path);
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true});});
  const owner = db.owner('用户');
  const projectId = db.call(owner,'project.create',{name:'客户'}).id;
  const identity = {projectId,agent:'A',model:'M',channel:'C'};
  const {id,secret} = db.call(owner,'grant.create',{...identity,trust:'internal'});
  db.call(owner,'memory.create',{projectId,title:'偏好',content:'中文',kind:'profile'});
  db.close();
  db = new Library(path);
  assert.equal(db.call(secret,'memory.bootstrap',identity).items[0].content,'中文');
  assert.throws(()=>db.call(owner,'workspace.list'),{status:401});
  db.call(db.owner('用户'),'grant.revoke',{projectId,id});
  db.close();
  db = new Library(path);
  assert.throws(()=>db.call(secret,'memory.bootstrap',identity),{status:401});
});

test('合并限制可见范围和有效期，源记录保留且不可再加载',t=>{
  const {owner,save,db,projectId} = fixture(t);
  const a = save({visibility:'external'}), until = db.now(60000);
  const b = save({content:'内部数据',expiresAt:until});
  const result = owner('memory.merge',{id:a.id,version:1,otherId:b.id,otherVersion:1});
  assert.equal(result.visibility,'internal');
  assert.equal(result.expiresAt,until);
  assert.equal(owner('memory.get',{id:b.id}).state,'superseded');
  const identity = {projectId,agent:'A',model:'M',channel:'C'};
  const external = owner('grant.create',{...identity,trust:'external'});
  const internal = owner('grant.create',{...identity,trust:'internal'});
  assert.deepEqual(db.call(external.secret,'memory.search',identity),[]);
  const records = db.call(internal.secret,'memory.search',identity);
  assert.equal(records.length,1);
  assert.equal(records[0].content,'原文\n\n内部数据');
  assert.ok(!Object.hasOwn(records[0],'source'));
});

test('Markdown 多段、标题和引用符号往返，导入后逐条确认',t=>{
  const {owner,save} = fixture(t);
  const content = '第一段\n\n## 子标题\n> 引用\n\n最后一行';
  save({kind:'experience',content,visibility:'external'});
  save({kind:'profile',content:'简体中文'});
  owner('memory.propose',{kind:'project',title:'候选',content:'不应导出'});
  owner('handoff.save',{title:'交接',content:'不应导出'});
  const {markdown} = owner('project.export',{format:'markdown'});
  assert.ok(markdown.startsWith('# NiuMark\n'));
  assert.ok(!markdown.includes('不应导出'));
  const legacy = owner('project.create',{name:'旧版导入'}).id;
  assert.equal(owner('memory.import',{projectId:legacy,markdown:markdown.replace(/^# NiuMark/,'# niuMark')}).count,2);
  assert.equal(owner('memory.search',{projectId:legacy,kind:'experience'})[0].content,content);
  const projectId = owner('project.create',{name:'导入'}).id;
  assert.equal(owner('memory.import',{projectId,markdown}).count,2);
  const rows = owner('memory.search',{projectId});
  assert.ok(rows.every(r=>r.state==='pending' && r.visibility==='internal'));
  assert.equal(rows.find(r=>r.kind==='experience').content,content);
  owner('memory.import',{projectId,markdown:'# 会议纪要\n下次讨论验收方案'});
  assert.equal(owner('memory.search',{projectId,query:'验收方案'})[0].title,'会议纪要');
});

test('JSON 恢复到新项目，保留状态与历史，不带授权、原 ID 和令牌',t=>{
  const {db,key,owner} = fixture(t);
  seed(db,key);
  const projectId = owner('workspace.list').projects[1].id;
  const backup = owner('project.export',{projectId,format:'json'});
  const json = JSON.stringify(backup);
  assert.ok(!json.includes('keyHash') && !json.includes('nm_') && !json.includes(projectId));
  const copy = owner('project.restore',{name:'恢复',backup:JSON.parse(json)});
  assert.deepEqual(owner('grant.list',{projectId:copy.id}),[]);
  assert.deepEqual(owner('project.export',{projectId:copy.id,format:'json'}).records,backup.records);
  assert.equal(owner('grant.list',{projectId}).length,3);
});

test('不完整备份或损坏的 Markdown 整批回滚', t=>{
  const {owner,save} = fixture(t);
  save();
  const backup = owner('project.export',{format:'json'});
  backup.records.push([{kind:'unknown'}]);
  assert.throws(()=>owner('project.restore',{name:'损坏',backup}),{status:400});
  assert.equal(owner('workspace.list').projects.length,1);
  const {markdown} = owner('project.export',{format:'markdown'});
  assert.throws(()=>owner('memory.import',{markdown:markdown+'\n## 错误\n类型：个人画像\n有效期：未知\n\n> 正文'}),{status:400});
  assert.equal(owner('memory.search').length,1);
});

test('HTTP 管理入口、静态文件白名单和跨站拒绝',async t=>{
  const {db,key} = fixture(t);
  const server = serve(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const url = 'http://127.0.0.1:'+server.address().port;
  assert.deepEqual(await (await fetch(url+'/health')).json(),{service:'niuMark',demo:false});
  const opts = {method:'POST',body:'{}',headers:{'Content-Type':'application/json'}};
  assert.equal((await fetch(url+'/v1/workspace.list',opts)).status,401);
  opts.headers.Authorization = 'Bearer '+key;
  assert.equal((await fetch(url+'/v1/workspace.list',opts)).status,200);
  opts.headers.Origin='https://example.invalid';
  assert.equal((await fetch(url+'/v1/workspace.list',opts)).status,403);
  for(const path of ['/.local/niumark.sqlite','/server.mjs','/src/library.mjs']) assert.equal((await fetch(url+path)).status,404);
  const res = await fetch(url);
  assert.equal(res.status,200);
  const html = await res.text();
  assert.ok(html.includes('<title>牛马知微 · NiuMark</title>'));
  assert.ok(!html.includes(key));
});
