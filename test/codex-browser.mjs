import {createRequire} from 'node:module';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {Library} from '../src/library.mjs';
import {serve} from '../src/http.mjs';
import {codexModels,invokeCodex,codexPrompt} from '../src/codex.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.NIUMARK_PLAYWRIGHT||'playwright-core');
const live=process.env.NIUMARK_LIVE_UI==='1';
const db=new Library(),key=db.owner('本地用户');
const {id:projectId}=db.call(key,'project.create',{name:'星河科技 · 联调'});
const marker='NM-'+randomBytes(5).toString('hex');
let calls=0;
const server=serve(db,{runCodex:async(load,task,signal)=>{
  calls++;
  assert.equal(load.items.length,calls-1);
  if(calls===2) {
    assert.ok(!task.includes(marker));
    assert.ok(codexPrompt(load,task).includes(marker));
  }
  if(live) return invokeCodex(load,task,signal);
  return {session:'synthetic'+calls,model:load.model,launchedAt:new Date().toISOString(),answer:'项目代号 '+marker};
}}).listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.NIUMARK_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-background-networking']});
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];
  page.on('pageerror',e=>{ errors.push(e.message); console.error(e.message); });
  page.on('response',r=>{if(r.url().includes('/v1/')) console.log(r.url().split('/v1/')[1],r.status());});
  page.setDefaultTimeout(5000);
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  const shot=async name=>{if(process.env.NIUMARK_SHOTS) await page.screenshot({path:process.env.NIUMARK_SHOTS+'/'+name+'.png'});};
  const fit=async()=>assert.ok(await page.locator('#page').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const ask=async task=>{
    await page.fill('#task',task);
    await click('发送给 Codex');
    try { await page.locator('.answer').waitFor({timeout:live?130000:5000}); }
    catch(error) {
      console.error('Calls',calls,await page.locator('#reply').innerText());
      await shot('codex-error');
      throw error;
    }
    assert.ok((await page.locator('.answer').innerText()).includes(marker));
  };
  await page.goto('http://127.0.0.1:'+server.address().port+'/#'+key);
  await click('Codex 任务');
  assert.ok(await page.locator('#send').isDisabled());
  await click('授权此模型');
  await click('确认授权');
  await page.waitForSelector('dialog',{state:'hidden'});
  await ask('请原样输出以下客户汇报方案交接。验收代号 '+marker+'，客户汇报限一页，架构分析已完成，下一步补充风险及验收指标。');
  await click('保存为交接');
  await page.fill('[name=title]','客户汇报方案');
  await click('确认保存交接');
  await page.getByText('已保存交接',{exact:true}).first().waitFor();
  await page.selectOption('#model',codexModels[1]);
  assert.equal(await page.locator('.answer').count(),0);
  await click('授权此模型');
  await click('确认授权');
  await page.waitForSelector('dialog',{state:'hidden'});
  await page.fill('#task','继续昨天的客户汇报方案。');
  await click('预览本轮记忆');
  await page.locator('#reply .handoff').waitFor();
  assert.equal(calls,1);
  await ask('继续昨天的客户汇报方案。请用一小段话写出验收代号、已有结论及下一步。');
  assert.equal(calls,2);
  await fit();
  await shot('codex');
  for(const width of [768,390,320]) {
    await page.setViewportSize({width,height:844});
    await fit();
    if (width===390) await shot('codex-phone');
  }
  await click('提交待确认');
  await page.locator('dialog button.primary').click();
  await page.getByText('已提交待确认',{exact:true}).first().waitFor();
  const items=db.call(key,'memory.search',{projectId});
  assert.equal(items.length,2);
  assert.equal(items.find(i=>i.state==='pending').visibility,'internal');
  assert.equal(items.find(i=>i.state==='handoff').visibility,'external');
  assert.deepEqual(errors,[]);
  console.log('Codex browser OK',{live,calls,models:codexModels});
} finally {
  await browser?.close(); server.close(); db.close();
}
