import {once} from 'node:events';
import {Library} from '../src/library.mjs';
import {serve} from '../src/http.mjs';
import {connect,runWithMemory} from '../client.mjs';

const db = new Library();
const key = db.owner('示例');
const owner = (op,p) => db.call(key,op,p);
const server = serve(db).listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const url = 'http://127.0.0.1:' + server.address().port;
  const projectId = owner('project.create',{name:'示例客户'}).id;
  function grant(agent,model,channel) {
    const route = {projectId,agent,model,channel};
    const {secret} = owner('grant.create',{...route,trust:'internal',access:'contribute'});
    return {...route,secret};
  }
  const claude = connect(url,grant('Claude','Claude Sonnet','渠道 A'));
  const proposal = await claude('memory.propose',{kind:'project', title:'客户汇报方案',content:'控制在一页，优先展示结论和待决策事项。'});
  owner('memory.confirm',{projectId,id:proposal.id,version:proposal.version});
  await claude('handoff.save',{title:'客户汇报方案',content:'已完成架构分析，下一步补充风险及验收指标。'});
  const route = grant('Codex','GPT-5','渠道 B');
  route.invoke = ({model,messages}) => {
    console.log('本地模拟调用',model,messages.at(-1).content);
    for (const item of JSON.parse(messages[1].content).memory) console.log(item.title,item.content);
  };
  await runWithMemory(url,[route],'继续昨天的客户汇报方案。');
} finally {
  server.close();
  db.close();
}
