import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {Library} from './src/library.mjs';
import {seed} from './src/demo.mjs';
import {serve} from './src/http.mjs';

process.umask(0o077);
const demo = process.argv.includes('--demo');
const dataDir = resolve(process.env.NIUMARK_DATA || fileURLToPath(new URL('./.local/',import.meta.url)));
const port = Number(process.env.NIUMARK_PORT ?? (demo ? 47832 : 47831));
if (!demo) mkdirSync(dataDir,{recursive:true,mode:0o700});
const library = new Library(demo ? ':memory:' : resolve(dataDir,'niumark.sqlite'));
const server = serve(library,{demo});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? '端口已占用，请检查已启动的知微服务或设置 NIUMARK_PORT。' : error.message);
  library.close();
  process.exitCode = 1;
});
function issueLink(first) {
  const key = library.owner(demo ? '体验用户' : process.env.NIUMARK_USER || '本地用户');
  if (demo && first) seed(library,key);
  const url = 'http://127.0.0.1:' + server.address().port + '/#' + key;
  console.log('私密管理入口有效 12 小时，请勿转发或交给 Agent。按 Ctrl+C 停止服务。\n' + url);
  if (process.argv.includes('--open') && process.platform === 'darwin') spawn('open',[url],{stdio:'ignore'}).unref();
}
let terminal;
function stop() {
  terminal?.close();
  server.close(() => library.close());
  server.closeIdleConnections();
}
server.listen(port,'127.0.0.1',() => {
  console.log('牛马知微 niuMark · ' + (demo ? '独立演示，停服即清空' : '本地存储 ' + dataDir));
  issueLink(true);
  if (process.stdin.isTTY) {
    console.log('按回车可以获取新的私密管理入口。');
    terminal = createInterface({input:process.stdin, output:process.stdout});
    terminal.on('line', () => issueLink(false));
    terminal.on('SIGINT', stop);
  }
});
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, stop);
