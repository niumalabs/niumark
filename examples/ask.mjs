// Adapter for a trusted, operator-configured JSON endpoint accepting {model, messages}.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runWithMemory} from '../client.mjs';

export function ask({baseURL='http://127.0.0.1:47831',route,endpoint,apiKey},task) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
    throw new Error('模型地址只接受 HTTPS 或本机 127.0.0.1');
  }
  if (url.username || url.password || url.hash) throw new Error('请检查模型地址');
  return runWithMemory(baseURL,[{...route,invoke:async payload => {
    const headers = {'Content-Type':'application/json'};
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    const response = await fetch(url,{
      method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(90000),body:JSON.stringify(payload)
    });
    if (!response.ok) throw new Error('模型请求失败 HTTP ' + response.status);
    const result = await response.json();
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('模型返回中缺少文本');
    return content;
  }}],task);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const {NIUMARK_ROUTE_FILE,NIUMARK_MODEL_URL,NIUMARK_MODEL_KEY} = process.env;
  if (!NIUMARK_ROUTE_FILE || !NIUMARK_MODEL_URL) throw new Error('请配置 NIUMARK_ROUTE_FILE 与 NIUMARK_MODEL_URL');
  const route = JSON.parse(readFileSync(NIUMARK_ROUTE_FILE,'utf8'));
  const task = readFileSync(0,'utf8').trim();
  console.log(await ask({route,endpoint:NIUMARK_MODEL_URL,apiKey:NIUMARK_MODEL_KEY},task));
}
