// Terminal entry for an already-authorized local project. No listening port or stored owner credential.
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs,stripVTControlCharacters} from 'node:util';
import {createInterface} from 'node:readline/promises';
import {Library} from './src/library.mjs';
import {askCodex,codexModels} from './src/codex.mjs';
import {check,RequestError} from './src/validation.mjs';

process.umask(0o077);
const {values}=parseArgs({options:{project:{type:'string',default:'本机 Codex'},model:{type:'string',default:codexModels[0]}}});
const dir=process.env.NIUMARK_DATA || fileURLToPath(new URL('./.local/',import.meta.url));
const path=resolve(dir,'niumark.sqlite');
let db,terminal;
try {
  check(existsSync(path),'请在牛马知微本地版创建项目，并在「Codex 任务」中授权。');
  db=new Library(path);
  const key=db.owner(process.env.NIUMARK_USER||'本地用户');
  const project=db.call(key,'workspace.list').projects.find(p=>p.name===values.project);
  check(project,'当前用户没有该项目，请在知微本地版核对项目名称。');
  const projectId=project.id;
  let model=values.model;
  const route=()=>{
    const grant=db.call(key,'grant.list',{projectId}).find(g=>g.agent==='Codex' && g.channel==='ChatGPT' &&
      g.model===model && g.trust==='external' && !g.revokedAt && !g.expired);
    check(grant && codexModels.includes(model),'请在当前项目的「Codex 任务」中为该模型授权。');
    return {projectId,model,grantId:grant.id};
  };
  const ask=async query=>{
    const result=await askCodex(db,key,{...route(),query});
    console.error('读取',result.sources.length,'条记忆',result.loadedAt,'→ 启动',result.model,result.launchedAt);
    console.log(stripVTControlCharacters(result.answer));
    return result.answer;
  };
  if (!process.stdin.isTTY) {
    await ask(readFileSync(0,'utf8').trim());
  } else {
    terminal=createInterface({input:process.stdin,output:process.stdout});
    console.log('牛马知微 · '+stripVTControlCharacters(project.name));
    console.log('每次提问开启独立 Codex 会话，任务和获准共享的记忆将发送至 ChatGPT。');
    console.log('/切换 模型    /交接 任务标题    /退出');
    console.log('可选模型',codexModels.join('、'));
    let last;
    for (;;) {
      const query=(await terminal.question('['+stripVTControlCharacters(model)+'] > ')).trim();
      if (!query) continue;
      if (query==='/退出') break;
      if (query.startsWith('/切换 ')) {
        const next=query.slice(4).trim();
        if (!codexModels.includes(next)) { console.error('不支持的模型');continue; }
        model=next;last=null;continue;
      }
      try {
        if (query.startsWith('/交接 ')) {
          check(last,'请先完成一次提问。');
          route();
          const title=query.slice(4).trim();
          const confirmation=await terminal.question('将刚才的回复保存 7 天，允许本项目已授权的外部渠道读取？输入「确认」继续 > ');
          if (confirmation.trim()==='确认') {
            db.call(key,'handoff.save',{projectId,title,content:last,visibility:'external',savedFromCodex:model});
            console.log('交接已保存。');
            last=null;
          }
          continue;
        }
        last=null;
        last=await ask(query);
      } catch(e) {
        if (!(e instanceof RequestError)) throw e;
        console.error(e.message);
      }
    }
  }
} catch(e) {
  if (e.code!=='ERR_USE_AFTER_CLOSE') {
    console.error(e instanceof RequestError?e.message:'知微调用失败，请检查数据目录及本地 Codex 环境。');
    process.exitCode=1;
  }
} finally { terminal?.close(); db?.close(); }
