import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {check, RequestError} from './validation.mjs';

const assets = new Map(Object.entries({
  '/':'text/html', '/style.css':'text/css', '/app.js':'text/javascript',
  '/icons.js':'text/javascript','/mark.svg':'image/svg+xml'
}).map(([path, type]) => [path, {
  type, bytes:readFileSync(new URL('../public' + (path === '/' ? '/index.html' : path), import.meta.url))
}]));

async function body(req) {
  check(req.headers['content-type']?.split(';')[0].trim() === 'application/json', '请提交 JSON', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= 32 * 1024 * 1024, '请求超过 32 MiB', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError('JSON 无效'); }
}

export function serve(library, {demo = false} = {}) {
  const server = createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
    function json(status, data) {
      res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(data));
    }
    try {
      const host = '127.0.0.1:' + server.address().port;
      check(req.headers.host === host && (!req.headers.origin || req.headers.origin === 'http://' + host), '禁止跨站访问', 403);
      const asset = assets.get(req.url);
      if (req.method === 'GET' && asset) {
        res.writeHead(200, {'Content-Type':asset.type + '; charset=utf-8'});
        return res.end(asset.bytes);
      }
      if (req.method === 'GET' && req.url === '/health') return json(200,{service:'niuMark',demo});
      const match = /^\/v1\/([a-z]+\.[a-z]+)$/.exec(req.url);
      check(req.method === 'POST' && match, '找不到该接口', 404);
      const key = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
      check(key, '请登录', 401);
      const result = library.call(key,match[1],await body(req));
      if (match[1] === 'workspace.list') result.demo = demo;
      json(200,result);
    } catch (e) {
      if (e instanceof RequestError) return json(e.status,{error:e.message});
      json(500,{error:'服务处理失败，请检查本地数据库'});
    }
  });
  return server;
}
