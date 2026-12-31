import {icon} from './icons.js';

const $ = selector => document.querySelector(selector);
const root = $('#root'), dialog = $('#dialog');
const esc = str => String(str ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const types = {profile:'个人画像', project:'项目记忆', experience:'经验记忆', handoff:'会话交接'};
const pages = {library:'记忆库',inbox:'待确认',handoff:'会话交接',codex:'Codex 任务',shield:'授权管理',database:'迁移与备份'};
const filters = {all:'全部状态',active:'生效中',expired:'已过期',superseded:'已合并'};
const keyFromUrl = location.hash.slice(1);
history.replaceState(null,'','/');
let key = keyFromUrl || sessionStorage.getItem('key');
let workspace, pid, items = [], grants = [], page = 'library', selected, kind = '', query = '', status = 'all';
let revision = 0, toastTimer, sessionTimer, onSubmit;
const current = () => workspace.projects.find(p => p.id === pid);
const chosen = () => items.find(i => i.id === selected);
const mobile = () => matchMedia('(max-width: 760px)').matches;
const activeGrants = () => grants.filter(g => !g.revokedAt && !g.expired);
function time(s, short=false) {
  if (!s) return '长期有效';
  const d = new Date(s), now = new Date();
  const pad = n => String(n).padStart(2,'0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (short) return d.toDateString() === now.toDateString() ? hm : `${d.getMonth()+1}月${d.getDate()}日`;
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${hm}`;
}
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.hidden = true, 3000);
}
function fail(error) {
  if (dialog.open) {
    const warning = $('#warning');
    warning.textContent = error.message;
    warning.hidden = false;
  } else toast(error.message);
}
async function api(method, data={}) {
  const response = await fetch('/v1/'+method,{method:'POST',
    headers:{'Content-Type':'application/json', Authorization:`Bearer ${key}`},
    body:JSON.stringify({projectId:pid,...data})});
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) login('请使用启动窗口中的有效管理入口。');
    throw new Error(result.error);
  }
  return result;
}
function login(error='') {
  ++revision;
  clearTimeout(sessionTimer);
  sessionStorage.removeItem('key');
  key = workspace = pid = selected = null;
  items = grants = [];
  dialog.close();
  root.className = 'login';
  root.innerHTML = `<form id="login">${logo()}<h1>打开本地工作区</h1>
    <p>在启动知微的终端窗口中按回车获取新链接，直接打开或粘贴到这里。管理入口仅供本人使用。</p>
    <label>管理链接或凭据<input type="password" name="secret" required autocomplete="off" autofocus placeholder="粘贴本次启动的管理链接"></label>
    <button class="primary">进入知微 ${icon('arrow')}</button><p class="danger">${esc(error)}</p></form>`;
  $('#login').onsubmit = e => {
    e.preventDefault();
    key = new FormData(e.target).get('secret').trim().split('#').pop();
    start().catch(err => login(err.message));
  };
}
async function start() {
  if (!key) return login();
  workspace = await api('workspace.list');
  sessionTimer = setTimeout(()=>login('管理会话已到期。'),Math.max(0,Date.parse(workspace.sessionExpiresAt)-Date.now()));
  sessionStorage.setItem('key',key);
  pid = workspace.projects[0]?.id;
  root.className = '';
  reset('library');
  await refresh();
}
function reset(target) {
  page = target;
  status = 'all';
  kind = query = '';
  selected = null;
  root.classList.remove('reading','expanded');
}
async function refresh() {
  const rev = ++revision;
  const result = pid ? await Promise.all([api('memory.search'),api('grant.list')]) : [[],[]];
  if (rev !== revision) return;
  [items,grants] = result;
  render();
}
function logo() {
  return '<div class="logo" title="见微知著 · 长期记忆与知识复用"><img src="/mark.svg" alt="" width="38" height="38"><b>NiuMark</b><span>牛马知微</span></div>';
}
function button(action, name, glyph, cls='', data='') {
  return `<button type="button" class="${cls}" data-action="${action}" data-value="${esc(data)}">${glyph ? icon(glyph) : ''}${name ? `<span>${esc(name)}</span>` : ''}</button>`;
}
function tool(action,name,glyph,cls='',data='') {
  return `<button type="button" data-action="${action}" data-value="${esc(data)}" class="tool ${cls}" title="${esc(name)}" aria-label="${esc(name)}">${icon(glyph,19)}</button>`;
}
function pill(i) {
  return `<span class="pill ${i.kind}">${icon(i.kind,14)}${types[i.kind]}</span>`;
}
function state(i) {
  if (i.expired) return '已过期';
  return {superseded:'已合并',pending:'待确认'}[i.state];
}
function route(g) {
  return `<div class="route"><span class="agent">${icon('bot',16)}${esc(g.agent)}</span>${icon('arrow',15)}
    <span>${esc(g.model)}</span><small>${esc(g.channel)}</small></div>`;
}
function navigation() {
  const pending = items.filter(i => i.state === 'pending' && !i.expired).length;
  return `<div class="veil" data-action="menu"></div><aside>${logo()}
    <nav>${Object.entries(pages).filter(([id])=>id!=='codex' || !workspace.demo).map(([id,name]) => `<button data-action="page" data-value="${id}" ${id === page ? 'aria-current="page"' : ''}>${icon(id,19)}${name}${id==='inbox' && pending ? `<em>${pending}</em>`:''}</button>`).join('')}</nav>
    <div class="section-head">我的项目${tool('newProject','新建项目','plus')}</div>
    <nav class="projects">${workspace.projects.map((p,n) =>
      `<button class="folder f${n%4}" data-action="switch" data-value="${p.id}" ${pid === p.id ? 'aria-current="true"' : ''}>${icon('folder',18)}<span>${esc(p.name)}</span>${p.id === pid ? icon('check',15):''}</button>`).join('')}</nav>
    <footer><span class="avatar">${esc(Array.from(workspace.user.name)[0])}</span><div><b>${esc(workspace.user.name)}</b><small>${workspace.demo ? '演示 · 停服即清空' : '本地工作区'}</small></div>${tool('logout','退出工作区','exit')}</footer>
  </aside>`;
}
function render() {
  const project = current();
  const mainAction = page === 'shield' ? button('grant','新增授权','plus','primary') :
    page === 'handoff' ? button('create','保存交接','plus','primary') :
    page === 'library' ? button('create','新增记忆','plus','primary') : '';
  root.innerHTML = `${navigation()}<main>
    <header>${tool('menu','项目与导航','menu','hamburger')}<div class="crumb">${project ? `<span>${esc(project.name)}</span>${icon('right',15)}` : ''}<h1>${pages[page]}</h1></div>
      ${project ? `<div class="actions">${tool('reload','刷新','refresh','reload')}${!['database','codex'].includes(page) ? button('preview','首轮预览','preview','secondary preview') : ''}${mainAction}</div>` : ''}</header>
    <div id="page"></div></main>`;
  if (!project) {
    $('#page').innerHTML = empty('folder','创建第一个项目','为每位客户建立独立项目。记忆和授权只在所选项目中生效。',button('newProject','新建项目','plus','primary'));
  } else if (page === 'codex') renderCodex();
  else if (page === 'shield') renderGrants();
  else if (page === 'database') renderTransfer();
  else renderLibrary();
}
function empty(glyph,title,text,action='') {
  return `<div class="empty">${icon(glyph,38)}<h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</div>`;
}
function options(entries, value) {
  return Object.entries(entries).map(([id,name]) => `<option value="${esc(id)}" ${value===id?'selected':''}>${esc(name)}</option>`).join('');
}
function renderLibrary() {
  $('#page').innerHTML = `<div class="split">
    <section class="index">
      <div class="controls"><div class="search">${icon('search',18)}<input id="search" type="search" maxlength="1000" aria-label="搜索记忆" placeholder="搜索标题或正文" value="${esc(query)}"><kbd>/</kbd></div>
      <label class="tool filter ${status !== 'all'?'on':''}" title="按状态筛选">${icon('filter')}<select id="filter" aria-label="按状态筛选">${options(page === 'library' ? filters : {all:'全部状态',active:'未过期',expired:'已过期'},status)}</select></label></div>
      ${page === 'library' ? `<div class="tabs">${Object.entries({'':'全部',profile:'画像',project:'项目',experience:'经验'}).map(([k,v]) => `<button data-action="filter" data-value="${k}" aria-pressed="${kind===k}">${v}</button>`).join('')}</div>` : ''}
      <div id="list"></div>
    </section><article id="detail"></article></div>`;
  $('#search').oninput = e => {query = e.target.value; drawList();};
  $('#filter').onchange = e => {status = e.target.value; drawList();};
  drawList();
}
function drawList() {
  const rows = items.filter(i => {
    if (page === 'library' ? !['active','superseded'].includes(i.state) : i.state !== (page === 'inbox' ? 'pending' : 'handoff')) return false;
    if (kind && i.kind !== kind) return false;
    if (status !== 'all' && (i.expired ? 'expired' : i.state === 'superseded' ? 'superseded' : 'active') !== status) return false;
    return (i.title+'\n'+i.content).toLowerCase().includes(query.trim().toLowerCase());
  });
  if (!rows.some(i => i.id === selected)) selected = rows[0]?.id;
  const filtering = kind || query || status !== 'all';
  const prompt = filtering ? ['没有匹配的记忆','试试其他关键词，或清除筛选条件。',button('clear','清除筛选','','secondary')] :
    page === 'inbox' ? ['候选记忆已处理完','Agent 提出的新记忆会出现在这里，确认后才可长期使用。'] :
    page === 'handoff' ? ['还没有会话交接','记录进度和下一步，方便下次继续。',button('create','保存交接','plus','secondary')] :
    ['还没有长期记忆','从一条项目决策或个人偏好开始。',button('create','新增记忆','plus','secondary')];
  $('#list').innerHTML = rows.length ? `<div class="count">${status !== 'all' ? filters[status]+' · ':''}共 ${rows.length} 条<span>最近更新</span></div>` + rows.map(i => `
    <button class="entry" data-action="select" data-value="${i.id}" aria-pressed="${i.id === selected}">
      <span class="row">${pill(i)}${state(i) ? `<small>${state(i)}</small>`:''}<time>${time(i.updatedAt,true)}</time></span>
      <strong>${esc(i.title)}</strong><span class="summary">${esc(i.content)}</span>
    </button>`).join('') : empty('search',...prompt);
  if (!selected) root.classList.remove('reading');
  drawDetail();
}
function drawDetail() {
  const i = chosen();
  if (!i) {
    $('#detail').innerHTML = empty('library','记忆详情','选中一条记忆，查看内容、历史版本和可读取它的模型。');
    return;
  }
  const grantsForItem = state(i) ? [] : activeGrants().filter(g => g.trust === 'internal' || i.visibility === 'external');
  const controls = `${i.state !== 'superseded' ? button('edit','编辑','edit','edit') : ''}
    <details><summary title="更多操作" aria-label="更多操作">${icon('more',20)}</summary>
      <div class="popup">${button('history','历史版本','history')}${i.state === 'active' && !i.expired ? button('merge','合并记忆','merge'):''}${button('forget',i.state === 'pending'?'拒绝并删除':'删除记忆','trash','danger')}</div>
    </details>`;
  $('#detail').innerHTML = `<div class="paper">
    <div class="row top">${tool('back','返回列表','back','back')}${pill(i)}<span class="version">v${i.version}</span><div class="actions">${controls}</div></div>
    <h2>${esc(i.title)}</h2>
    <div class="meta">${icon('clock',15)}更新于 ${time(i.updatedAt)}</div>
    <div class="content">${esc(i.content)}</div>
    ${state(i) ? `<div class="notice">${i.expired ? '这条记忆已过期，模型无法读取。' : i.state === 'superseded' ? '内容已并入其他记忆，这条记录只供查阅。' :
    '确认前，所有模型都无法读取这条候选记忆。'+button('confirm','确认长期保存','check','primary')}</div>` : ''}
    <dl><dt>记忆来源</dt><dd>${esc(i.source)}</dd>
    <dt>有效期</dt><dd>${time(i.expiresAt)}</dd>
    <dt>可见范围</dt><dd>${icon(i.visibility === 'internal'?'lock':'shield',15)}${i.visibility === 'internal'?'仅限内部渠道':'允许已授权的外部渠道'}</dd></dl>
    <div class="subhead">${icon('shield',19)}<h3>可读取此记忆</h3><span>${grantsForItem.length}</span>${button('page','管理授权','right','link','shield')}</div>
    <div class="routes">${grantsForItem.map(route).join('') || `<p>${state(i) ? '当前状态下不向模型提供。':'没有符合条件的授权。'}</p>`}</div>
    <div class="foot">${button('history','历史版本','history','link')}${button('preview','首轮预览','preview','link compact')}</div>
  </div>`;
}
function renderGrants() {
  $('#page').innerHTML = `<section class="sheet"><h2>项目授权</h2><p>每个令牌只允许指定的 Agent、模型与渠道访问当前项目。外部渠道仅能读取你明确允许外部访问的记忆。</p>
  ${grants.length ? grants.map(g => `<div class="grant">${route(g)}<div class="info">${g.trust==='internal'?'内部渠道':'外部渠道'} · ${g.access==='read'?'只读':'读取、提议与临时交接'}<br>${g.revokedAt ? '已撤销' : g.expired ? '已过期' : time(g.expiresAt)}${g.lastLoad ? `<br>最近加载 ${time(g.lastLoad)}`:''}</div>${!g.revokedAt && !g.expired ? button('revoke','撤销','','secondary danger',g.id) : ''}</div>`).join('') : empty('shield','尚未授权任何模型','选择一个模型渠道，并为它签发独立令牌。',button('grant','新增授权','plus','secondary'))}
  <div class="code"><b>项目 ID</b><code>${pid}</code>${tool('copy','复制项目 ID','copy','',pid)}</div></section>`;
}
function renderTransfer() {
  const actions = [
    ['mdout','download','导出 Markdown','导出当前项目生效中的长期记忆，适合阅读和整理。'],
    ['mdin','upload','导入 Markdown','支持知微导出格式，普通文档按一条记忆导入。逐条确认后生效。'],
    ['jsonout','download','备份项目','JSON 保留所有状态和历史版本，不含授权或令牌。文件含明文，请妥善保管。'],
    ['jsonin','upload','恢复到新项目','只导入你信任的知微 JSON 备份。恢复后需要重新授权，原项目保持不变。']
  ];
  $('#page').innerHTML = `<section class="sheet"><h2>迁移与备份</h2>${actions.map(([id,glyph,label,desc]) =>
    `<div class="transfer">${icon(glyph,23)}<div><h3>${label}</h3><p>${desc}</p></div>${button(id,id.endsWith('in') ? '选择文件' : '下载','','secondary')}</div>`).join('')}</section>`;
}


function modal(title,html,submit,handler,destructive=false) {
  onSubmit = handler;
  dialog.innerHTML = `<form><div class="dialogHead"><h2>${esc(title)}</h2>${tool('close','关闭','x')}</div>
    <div class="formBody">${html}<div id="warning" class="danger" role="alert" hidden></div></div>
    <div class="dialogFoot">${button('close',submit?'取消':'完成','','secondary')}${submit ? `<button class="primary ${destructive?'red':''}">${esc(submit)}</button>`:''}</div></form>`;
  if (!dialog.open) dialog.showModal();
}
dialog.addEventListener('close', () => {
  if (!dialog.open) { dialog.innerHTML = ''; onSubmit = null; }
});
dialog.onsubmit = async e => {
  e.preventDefault();
  if (!onSubmit) return;
  const button = e.target.querySelector('.primary');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(e.target));
    if (Object.hasOwn(data,'expiresAt')) data.expiresAt = data.expiresAt ? new Date(data.expiresAt).toISOString() : null;
    await onSubmit(data);
  } catch (err) { fail(err); }
  finally { button.disabled = false; }
};
function expiry(s) {
  const d = s ? new Date(s) : null;
  const value = d ? new Date(+d - d.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
  return `<label>到期时间<input type="datetime-local" name="expiresAt" value="${value}"></label>`;
}
const ref = i => ({id:i.id,version:i.version});
async function save(op,data,text) {
  const result = await api(op,data);
  dialog.close();
  if (op === 'memory.confirm') reset('library');
  if (op === 'memory.create' || op === 'handoff.save') reset(page);
  if (result.id) selected = result.id;
  await refresh();
  toast(text);
}
async function openProject(p) {
  workspace = await api('workspace.list');
  switchProject(p.id);
  await refresh();
}
function switchProject(id) {
  pid = id;
  reset('library');
  items = grants = [];
  root.innerHTML = '';
}
function edit(i) {
  const handoff = page === 'handoff';
  modal(i ? '编辑'+(handoff?'交接':'记忆') : handoff?'保存交接':'新增记忆',`
    <label>标题<input name="title" required autofocus maxlength="120" placeholder="例如，客户汇报方案" value="${esc(i?.title)}"></label>
    <label>${handoff?'进展与下一步':'记忆内容'}<textarea maxlength="12000" name="content" required rows="6" placeholder="${handoff?'已完成…&#10;待完成…&#10;下一步…':'记录事实、决定和原因'}">${esc(i?.content)}</textarea></label>
    <div class="pair">${handoff?'':`<label>类型<select name="kind">${options({project:'项目记忆',profile:'个人画像',experience:'经验记忆'},i?.kind||kind)}</select></label>`}
    <label>可见范围<select name="visibility">${options({internal:'仅限内部渠道',external:'允许已授权的外部渠道'},i?.visibility)}</select></label></div>
    ${expiry(i?.expiresAt)}<p>${handoff ? '默认保留 7 天，最长 30 天。':'留空表示长期有效。'}${i?.state === 'pending' ? '编辑后仍需确认。':''}</p>`,
    i?'保存修改':handoff?'保存交接':'保存记忆', data => save(i?'memory.update':handoff?'handoff.save':'memory.create', {...data,...(i?ref(i):{})},'已保存'));
}
function grant() {
  modal('新增授权',`<p>绑定项目「${esc(current().name)}」。请仅向你信任的调用方提供令牌。</p>
    <div class="pair"><label>Agent<input name="agent" required autofocus maxlength="60" placeholder="例如 Codex"></label>
    <label>模型<input name="model" required maxlength="80" placeholder="填写具体模型名"></label></div>
    <label>渠道名称<input name="channel" required maxlength="80" placeholder="填写实际网关或供应商名称"></label>
    <label>渠道类型<select name="trust">${options({external:'外部 · 只读明确允许对外共享的内容',internal:'内部 · 可读项目内部资料'})}</select></label>
    <label>权限<select name="access">${options({read:'只读',contribute:'读取、提交候选及保存临时交接'})}</select></label>
    ${expiry()}<p>留空表示有效至撤销。</p>`,'生成令牌',async data => {
      const {secret} = await api('grant.create',data);
      const config = JSON.stringify({projectId:pid,agent:data.agent.trim(),model:data.model.trim(),channel:data.channel.trim(),secret},null,2);
      modal('授权已创建',`<p>令牌只显示这一次。请保存到受信任的调用程序中，勿粘贴给模型或写入源码。</p>
        <pre>${esc(config)}</pre>${button('copy','复制接入配置','copy','secondary',config)}`);
      await refresh();
    });
}
function preview() {
  const available = activeGrants();
  if (workspace.demo) available.sort((a,b) => Number(b.agent === 'Codex') - Number(a.agent === 'Codex'));
  if (!available.length) return modal('首轮预览','<p>当前项目没有可用授权。请先指定可访问此项目的 Agent、模型和渠道。</p>','新增授权',grant);
  modal('首轮预览',`<p>使用与实际加载相同的权限和检索规则，仅在本机预览。</p>
    <label>调用路径<select name="grantId">${options(Object.fromEntries(available.map(g => [g.id,[g.agent,g.model,g.channel].join(' / ')])))}</select></label>
    <label>本轮任务<input name="query" maxlength="12000" autofocus placeholder="继续昨天的客户汇报方案" value="${esc(query || (workspace.demo ? '继续昨天的客户汇报方案' : ''))}"></label>
    <section id="results" aria-live="polite"></section>`,'加载预览',async data => {
      const result = await api('memory.preview',data);
      const output = $('#results');
      if (!output) return;
      output.innerHTML = `<h3>将载入 ${result.items.length} 条${result.omitted ? `，另有 ${result.omitted} 条超出限制`:''}</h3>`+
        (result.items.map(i=>`<div class="result">${pill(i)}<strong>${esc(i.title)}</strong><div>${esc(i.content)}${i.truncated?'…':''}</div></div>`).join('') || '<p>没有相关且已授权的记忆，本次上下文为空。</p>');
      dialog.scrollTop = 0;
    });
  dialog.querySelector('form').oninput = () => $('#results').replaceChildren();
}
async function versions(i) {
  const history = await api('memory.history',{id:i.id});
  modal('历史版本',history.reverse().map(v => `<div class="result"><div class="row">v${v.version} · ${esc(v.action)} <small>${time(v.updatedAt)}</small>
    ${v.version !== i.version && i.state !== 'superseded' && !i.expired ? button('restore','恢复','','link',v.version):''}</div>
    <strong>${esc(v.title)}</strong><div>${esc(v.content)}</div></div>`).join(''));
}
function transfer(action) {
  const md = action.startsWith('md');
  if (action.endsWith('in')) {
    modal(md?'导入候选记忆':'从备份恢复',`
      <label>${md?'Markdown 文档':'JSON 备份'}<input name="file" type="file" accept="${md?'.md,.markdown':'.json'}" required></label>
      ${md?'':`<label>新项目名称<input name="name" required maxlength="64" placeholder="输入未使用的项目名称"></label><p>备份中的有效记忆将按原状态恢复，授权列表为空。</p>`}`,md?'导入':'恢复',async data => {
        const text = await data.file.text();
        if (md) {
          const {count} = await api('memory.import',{markdown:text});
          dialog.close();
          reset('inbox');
          await refresh();
          toast(`已导入 ${count} 条候选记忆`);
        } else {
          let backup;
          try { backup = JSON.parse(text); } catch { throw new Error('请选择有效的 JSON 文件'); }
          const p = await api('project.restore',{name:data.name,backup});
          dialog.close();
          await openProject(p);
          toast('已恢复到新项目');
        }
      });
    return;
  }
  return api('project.export',{format:md?'markdown':'json'}).then(data => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md?data.markdown:JSON.stringify(data)],{type:md?'text/markdown':'application/json'}));
    a.download = `${current().name}-NiuMark-${new Date().toISOString().slice(0,10)}.${md?'md':'json'}`;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  });
}
async function act(action,value) {
  const i = chosen();
  switch(action) {
    case 'close': return dialog.close();
    case 'menu': return root.classList.toggle('expanded');
    case 'back': return root.classList.remove('reading');
    case 'logout':
      try { await api('session.end'); }
      finally { login(); }
      return;
    case 'page': reset(value); return refresh();
    case 'switch': switchProject(value); return refresh();
    case 'reload': await refresh(); return toast('已刷新');
    case 'newProject': return modal('新建项目','<label>项目名称<input name="name" required maxlength="64" placeholder="客户或项目名称" autofocus></label><p>新项目默认不向任何调用方开放。</p>','创建项目',async data => {
      const p = await api('project.create',data);
      dialog.close();
      return openProject(p);
    });
    case 'select':
      selected = value;
      if (mobile()) root.classList.add('reading');
      drawList();
      $('#detail').scrollTop = 0;
      return;
    case 'filter': kind = value; return renderLibrary();
    case 'clear': status='all'; query=kind=''; return renderLibrary();
    case 'preview': return preview();
    case 'create': return edit();
    case 'edit': return edit(i);
    case 'confirm': return save('memory.confirm',ref(i),'已保存到记忆库');
    case 'history': return versions(i);
    case 'restore': return modal('恢复历史内容',`<p>恢复 v${Number(value)} 的标题、类型和正文，生成新版本。保留当前有效期和更严格的可见范围。</p>`,'确认恢复',() => save('memory.restore',{...ref(i),targetVersion:Number(value)},'已恢复'));
    case 'forget': return modal('删除这条记忆？',`<p>「${esc(i.title)}」及全部历史版本会从本项目永久删除。已导出的副本不受影响。</p>`,'永久删除',() => save('memory.forget',ref(i),'已删除'),true);
    case 'merge': {
      const others = items.filter(r => r.id!==i.id && r.state==='active' && !r.expired);
      if (!others.length) return modal('合并记忆','<p>本项目没有其他有效的长期记忆。</p>');
      return modal('合并记忆',`<label>将以下内容并入「${esc(i.title)}」<select name="otherId">${options(Object.fromEntries(others.map(r=>[r.id,r.title])))}</select></label><p>合并后采用较早的到期时间和较严格的可见范围。来源记录转为只读，模型不再单独读取它。</p>`,'确认合并',({otherId})=>save('memory.merge',{...ref(i),otherId,otherVersion:others.find(r=>r.id===otherId).version},'已合并'));
    }
    case 'grant': return grant();
    case 'revoke': return modal('撤销授权？','<p>该令牌立即失效，后续调用无法再加载记忆。已发送的内容无法收回。</p>','确认撤销',()=>save('grant.revoke',{id:value},'已撤销授权'),true);
    case 'copy': await navigator.clipboard.writeText(value); if (dialog.open) dialog.querySelector('[data-action="copy"] span').textContent='已复制'; else toast('已复制'); return;
    case 'mdout': case 'mdin': case 'jsonout': case 'jsonin': return transfer(action);
  }
}
document.addEventListener('click',e => {
  const action = e.target.closest('[data-action]');
  if (!e.target.closest('summary')) document.querySelector('details[open]')?.removeAttribute('open');
  if (action) act(action.dataset.action,action.dataset.value).catch(fail);
});
document.addEventListener('keydown',e => {
  if (dialog.open) return;
  if (e.key === 'Escape') {
    if (root.classList.contains('expanded')) root.classList.remove('expanded');
    else if ($('details[open]')) $('details[open]').open = false;
    else root.classList.remove('reading');
  }
  if (e.key==='/' && !e.target.matches('input,textarea,select') && $('#search')) {
    e.preventDefault(); $('#search').focus();
  }
});
start().catch(error => login(error.message));


function renderCodex() {
  const models = workspace.codexModels;
  const allowed = model => activeGrants().find(g => g.agent==='Codex' && g.channel==='ChatGPT' && g.trust==='external' && g.model===model);
  const initial = models.find(allowed) ?? models[0];
  const projectId = pid;
  $('#page').innerHTML = `<section class="sheet assistant">
    <h2>用 Codex 继续工作</h2>
    <p>每次发送都先读取「${esc(current().name)}」的授权记忆，再开启独立会话。上轮回复需保存为交接，才能在新会话中使用。</p>
    <form id="ask">
      <div class="row modelpick"><label>本机模型<select name="model" id="model">${options(Object.fromEntries(models.map(m=>[m,m])),initial)}</select></label>
        <div id="bound"></div></div>
      <label>本轮任务<textarea name="task" id="task" required maxlength="12000" rows="4" placeholder="继续昨天的客户汇报方案。"></textarea></label>
      <p>${icon('shield',15)}任务和允许外部读取的相关记忆会发送到 ChatGPT。请勿在任务中填写内部资料。</p>
      <div class="row submitrow"><button type="button" id="inspect" class="secondary">${icon('preview')}预览本轮记忆</button>
      <button class="primary" id="send">${icon('arrow')}发送给 Codex</button></div>
    </form>
    <section id="reply" aria-live="polite"></section>
  </section>`;
  const form=$('#ask'),reply=$('#reply'),pick=$('#model'),task=$('#task'),inspect=$('#inspect'),send=$('#send');
  function bind() {
    const ok=allowed(pick.value);
    send.disabled=inspect.disabled=!ok;
    $('#bound').innerHTML=ok?`<span class="pill profile">${icon('check',14)}外部只读</span>`:'<button type="button" class="secondary">授权此模型</button>';
    if (!ok) $('#bound button').onclick=()=>{
      const model=pick.value;
      modal('授权 Codex 读取共享记忆',`<p>允许 ${esc(model)} 通过 ChatGPT 读取「${esc(current().name)}」中明确允许对外共享的记录。内部记忆、待确认和已过期内容不可读。你可以随时在授权管理中撤销。</p>`,'确认授权',async()=>{
        const {id}=await api('codex.enable',{projectId,model});
        if (!form.isConnected) return;
        const latest=await api('grant.list',{projectId});
        if (!form.isConnected) return;
        grants=latest;
        dialog.close();
        bind();
        if (allowed(model)?.id===id) toast('已授权当前模型');
      });
    };
  }
  bind();
  pick.onchange=()=>{reply.replaceChildren();bind();};
  async function run(preview) {
    if (!form.reportValidity() || !task.value.trim()) return;
    const model=pick.value,grantId=allowed(model)?.id,query=task.value.trim();
    if (!grantId) return;
    for(const el of [pick,task,inspect,send]) el.disabled=true;
    reply.innerHTML=`<p>${preview?'正在本机核对可读内容…':'正在核对授权并调用本机 Codex，请保持此页打开…'}</p>`;
    try {
      const result=await api(preview?'memory.preview':'codex.ask',{projectId,model,grantId,query});
      if (!form.isConnected) return;
      if (preview) {
        reply.innerHTML=`<h3>本机预览 · ${result.items.length} 条</h3>`+
          (result.items.map(i=>`<div class="result">${pill(i)}<strong>${esc(i.title)}</strong><div>${esc(i.content)}${i.truncated?'…':''}</div></div>`).join('')||'<p>没有相关的可共享记忆。发送时只会携带本轮任务。</p>');
        task.oninput=()=>reply.replaceChildren();
        return;
      }
      task.oninput=null;
      const stamp = t=>new Date(t).toTimeString().slice(0,8)+'.'+t.slice(20,23);
      reply.innerHTML=`<div class="row"><h3>${esc(result.model)}</h3><small>新会话 · ${esc(result.session.slice(-8))}</small></div>
        <p class="timing"><span>读取 ${result.sources.length} 条记忆 ${stamp(result.loadedAt)}</span><span>→ 启动 Codex ${stamp(result.launchedAt)}</span></p>
        ${result.sources.length?`<p>本轮使用了${result.sources.map(s=>'「'+esc(s.title)+'」'+(s.truncated?'（节选）':'')).join('、')}</p>`:''}
        <div class="answer">${esc(result.answer).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>')}</div>
        <div class="row saveanswer"><button type="button" class="secondary" id="propose">${icon('inbox')}提交待确认</button>
        <button type="button" class="primary" id="share">${icon('handoff')}保存为交接</button></div>`;
      const record = handoff=>{
        const title = result.sources.find(s=>s.kind==='handoff')?.title || query.split('\n')[0].slice(0,60);
        modal(handoff?'保存会话交接':'提交候选记忆',`
          <label>任务标题<input name="title" required maxlength="120" value="${esc(title)}"></label>
          <label>请核对要保存的内容<textarea rows="7" name="content" required maxlength="12000">${esc(result.answer)}</textarea></label>
          <label>可见范围<select name="visibility">${options({internal:'仅限内部渠道',external:'允许本项目已授权的外部渠道'},handoff?'external':'internal')}</select></label>
          <p>${handoff?'交接默认保留 7 天。选“允许本项目已授权的外部渠道”后，切换 Codex 模型也能读取。':'用户确认后才进入记忆库。'}</p>`,handoff?'确认保存交接':'提交待确认',async data=>{
            await api(handoff?'handoff.save':'memory.propose',{...data,projectId,kind:'project',savedFromCodex:model});
            dialog.close();
            const btn=reply.querySelector(handoff?'#share':'#propose');
            btn.disabled=true;
            btn.textContent=handoff?'已保存交接':'已提交待确认';
            toast(btn.textContent);
          });
      };
      $('#share').onclick=()=>record(true);
      $('#propose').onclick=()=>record(false);
    } catch(err) {
      if (form.isConnected) reply.textContent=err.message;
    } finally {
      for (const el of [pick,task,inspect,send]) el.disabled=false;
    }
  }
  inspect.onclick=()=>run(true);
  form.onsubmit=e=>{e.preventDefault();run(false);};
}

