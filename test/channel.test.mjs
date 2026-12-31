import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {Library} from '../src/library.mjs';
import {serve} from '../src/http.mjs';
import {ask} from '../examples/ask.mjs';
import {connect} from '../client.mjs';

test('两个独立 HTTP 模型替身收包，首轮顺序、最少披露、切换和撤销',async t=>{
  const db = new Library(), key = db.owner('甲');
  const projectId = db.call(key,'project.create',{name:'汇报'}).id;
  const owner = (op,p)=>db.call(key,op,{...p,projectId});
  const seen = [];
  const memory = serve(db);
  const model = createServer(async (req,res)=>{
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({body,url:req.url,auth:req.headers.authorization,loads:db.get('SELECT count(*) AS n FROM loads').n});
    res.end(JSON.stringify({choices:[{message:{content:'已接收'}}]}));
  });
  t.after(()=>{memory.close();model.close();db.close();});
  async function listen(server) {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  }
  const baseURL = await listen(memory), address = await listen(model);
  const grant = (agent,model,channel) => {
    const binding = {agent,model,channel,projectId};
    const {id,secret} = owner('grant.create',{...binding,trust:'internal',access:'contribute'});
    return {id,secret,...binding};
  };
  const a = grant('Claude','模型 A','渠道 A'), b = grant('Codex','模型 B','渠道 B');
  const request = (route,path,task)=>ask({baseURL,route,endpoint:address+path,apiKey:'model-only'},task);
  assert.equal(await request(a,'/first','确定客户汇报方案'),'已接收');
  const claude = connect(baseURL,a);
  const title = '客户汇报方案';
  const p = await claude('memory.propose',{kind:'project',title,content:'限一页'});
  owner('memory.confirm',p);
  await claude('handoff.save',{title,content:'补充验收指标'});
  await claude('memory.propose',{kind:'experience',title,content:'未确认的想法'});
  assert.equal(await request(b,'/second','继续昨天的客户汇报方案'),'已接收');
  owner('grant.revoke',{id:b.id});
  await assert.rejects(request(b,'/second','继续'),{status:401});
  assert.deepEqual(seen.map(s=>[s.url,s.loads,s.auth]),[['/first',1,'Bearer model-only'],['/second',2,'Bearer model-only']]);
  assert.deepEqual(Object.keys(JSON.parse(seen[1].body)).sort(),['messages','model']);
  assert.match(seen[1].body,/限一页/);
  assert.match(seen[1].body,/补充验收指标/);
  for (const s of seen) {
    for (const privateData of [a.secret,b.secret,key,projectId,'未确认的想法']) assert.ok(!s.body.includes(privateData));
  }
});
