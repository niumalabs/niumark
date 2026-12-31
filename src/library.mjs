import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { check, date, digest, limit, line, object, one, str, token, RequestError } from './validation.mjs';
import { ranked, context } from './search.mjs';
import { markdown, parseMarkdown } from './transfer.mjs';
import { checkCodexGrant, codexModels } from './codex.mjs';

const DAY = 86400000;
const kinds = ['profile', 'project', 'experience'];
const scopes = ['internal', 'external'];
const agentMethods = ['memory.bootstrap', 'memory.search', 'memory.get', 'memory.propose', 'handoff.save'];
const grantFields = 'id,projectId,agent,channel,model,trust,access,createdAt,revokedAt,expiresAt';
const expired = (row, now) => Boolean(row.expiresAt && row.expiresAt <= now);
const view = (row, now) => ({...row, expired: expired(row, now)});
const conflict = () => { throw new RequestError('记录已变更，请刷新后重试', 409); };
function forAgent({id, title, content, version, kind, updatedAt, expiresAt}) {
  return {id, title, content, version, kind, updatedAt, expiresAt};
}

function fields(input, handoff = false) {
  return {
    kind: handoff ? 'handoff' : one(input.kind, kinds, '记忆类型'),
    title: line(input.title, '标题', 120),
    content: str(input.content, '正文', 12000).replace(/\r\n?/g, '\n'),
    visibility: one(input.visibility ?? 'internal', scopes, '可见范围'),
    expiresAt: input.expiresAt == null ? null : date(input.expiresAt, '到期时间')
  };
}

export class Library {
  #sessions = new Map();
  constructor(path = ':memory:', clock = Date.now) {
    this.db = new DatabaseSync(path);
    this.clock = clock;
    this.db.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'));
  }
  close() { this.db.close(); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  rows(sql, ...args) { return this.db.prepare(sql).all(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  now(delta = 0) { return new Date(this.clock() + delta).toISOString(); }

  // Only the local operator can issue an owner session. There is no HTTP registration endpoint.
  owner(name) {
    for (const [hash, session] of this.#sessions) {
      if (session.until <= this.clock()) this.#sessions.delete(hash);
    }
    name = line(name, '用户名称', 60);
    this.run('INSERT OR IGNORE INTO users VALUES (?,?)', randomUUID(), name);
    const user = this.get('SELECT id,name FROM users WHERE name=?', name);
    const key = 'owner_' + token();
    this.#sessions.set(digest(key), {user, until: this.clock() + 12 * 3600000});
    return key;
  }

  call(key, method, params = {}) {
    object(params);
    check(typeof key === 'string' && key.length < 200, '请使用有效凭据登录', 401);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.dispatch(digest(key), method, params, this.now());
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  dispatch(hash, method, p, now) {
    const session = this.#sessions.get(hash);
    const user = session && session.until > this.clock() ? session.user : null;
    let grant;
    if (!user) {
      grant = this.get(`SELECT ${grantFields} FROM grants WHERE keyHash=?`, hash);
      check(grant && !grant.revokedAt && !expired(grant, now), '凭据无效、已过期或已撤销', 401);
      check(agentMethods.includes(method), '此操作需要用户本人确认', 403);
      if (method === 'memory.propose' || method === 'handoff.save') {
        check(grant.access === 'contribute', '此授权仅允许读取', 403);
      }
    }
    if (method === 'session.end') {
      this.#sessions.delete(hash);
      return {ended:true};
    }
    if (method === 'workspace.list') {
      const projects = this.rows('SELECT id,name FROM projects WHERE userId=? ORDER BY rowid', user.id);
      return {user, projects, sessionExpiresAt:new Date(session.until).toISOString()};
    }
    if (method === 'project.create' || method === 'project.restore') {
      const name = line(p.name, '项目名称', 64);
      check(!this.get('SELECT 1 FROM projects WHERE userId=? AND name=?', user.id, name), '项目名称已存在', 409);
      const id = randomUUID();
      this.run('INSERT INTO projects VALUES (?,?,?)', id, user.id, name);
      if (method === 'project.restore') this.restore(id, object(p.backup));
      return {id, name};
    }

    const pid = line(p.projectId, '项目 ID');
    if (grant) {
      check(pid === grant.projectId && ['agent','model','channel'].every(k => p[k] === grant[k]), '项目、Agent、模型或渠道与授权不符', 403);
    } else {
      check(this.get('SELECT id FROM projects WHERE id=? AND userId=?', pid, user.id), '无权访问此项目', 403);
    }

    if (method === 'codex.enable') {
      one(p.model,codexModels,'Codex 模型');
      const prior = this.get(`SELECT id FROM grants WHERE projectId=? AND model=? AND agent='Codex'
        AND channel='ChatGPT' AND trust='external' AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?)`,pid,p.model,now);
      if (prior) return {id:prior.id};
      const {id} = this.dispatch(hash,'grant.create',{projectId:pid,agent:'Codex',channel:'ChatGPT',
        model:p.model,trust:'external',access:'read'},now);
      return {id};
    }
    if (method === 'grant.create') {
      const id = randomUUID(), secret = 'nm_' + token();
      const expiresAt = p.expiresAt == null ? null : date(p.expiresAt);
      check(!expiresAt || expiresAt > now, '授权到期时间应晚于当前时间');
      this.run(`INSERT INTO grants VALUES (?,?,?,?,?,?,?,?,?,NULL,?)`,
        id, pid, line(p.agent, 'Agent', 60), line(p.channel, '渠道', 80),
        line(p.model, '模型', 80), one(p.trust, scopes, '渠道类型'),
        one(p.access ?? 'read', ['read','contribute'], '操作权限'), digest(secret), now, expiresAt);
      return {id, secret};
    }
    if (method === 'grant.list') {
      return this.rows(`SELECT ${grantFields},(SELECT max(loadedAt) FROM loads WHERE grantId=grants.id) lastLoad
        FROM grants WHERE projectId=? ORDER BY rowid DESC`, pid).map(g => view(g, now));
    }
    if (method === 'grant.revoke') {
      check(this.run('UPDATE grants SET revokedAt=? WHERE id=? AND projectId=? AND revokedAt IS NULL', now, line(p.id, '授权 ID'), pid).changes, '授权不存在或已撤销', 404);
      return {revoked:true};
    }
    const codex = method === 'codex.ask';
    if (method === 'memory.preview' || codex) {
      grant = this.get(`SELECT ${grantFields} FROM grants WHERE id=? AND projectId=?`, line(p.grantId, '授权 ID'), pid);
      check(grant && !grant.revokedAt && !expired(grant, now), '授权已失效', 403);
      if (codex) checkCodexGrant(grant,p.model);
    }
    if (method === 'memory.bootstrap' || method === 'memory.preview' || codex) {
      check(grant, '调用前请使用绑定渠道的授权令牌', 403);
      const result = context(this.visible(pid, grant, now), str(p.query, '任务', 12000, !codex),
        limit(p.limit, 8, 25), limit(p.maxChars, 4000, 24000));
      const {agent, model, channel} = grant;
      if (!user || codex) this.run('INSERT INTO loads(grantId,loadedAt,itemCount) VALUES (?,?,?)', grant.id, now, result.items.length);
      return {projectId:pid, agent, model, channel, loadedAt:now, ...result};
    }
    if (method === 'memory.search') {
      const rows = this.visible(pid, grant, now).filter(r => !p.kind || p.kind === r.kind);
      const matches = ranked(rows, str(p.query, '搜索词', 1000, true));
      return grant ? matches.slice(0, limit(p.limit, 20, 100)).map(forAgent) : matches;
    }
    if (method === 'memory.get') {
      const row = this.read(pid, grant, now, p.id);
      return grant ? forAgent(row) : row;
    }

    if (method === 'memory.create' || method === 'memory.propose' || method === 'handoff.save') {
      const handoff = method === 'handoff.save';
      const data = fields(p, handoff);
      if (grant) data.visibility = 'internal';
      if (handoff) {
        data.expiresAt ||= this.now(7 * DAY);
        check(data.expiresAt <= this.now(30 * DAY), '交接最多保留 30 天');
      }
      check(!data.expiresAt || data.expiresAt > now, '到期时间应晚于当前时间');
      const state = handoff ? 'handoff' : method === 'memory.propose' ? 'pending' : 'active';
      const source = grant ? [grant.agent,grant.model,grant.channel].join(' / ') :
        p.savedFromCodex ? '用户保存 · Codex / ' + one(p.savedFromCodex,codexModels,'Codex 模型') : '手动录入';
      const created = this.insert(pid, {...data, source, state}, now);
      return grant ? {id:created.id, state, version:1, expiresAt:data.expiresAt} : created;
    }
    if (method === 'project.export') {
      if (p.format === 'markdown') return {markdown: markdown(this.visible(pid, null, now))};
      one(p.format, ['json'], '导出格式');
      const ids = this.rows('SELECT id FROM memories WHERE projectId=? ORDER BY rowid', pid);
      return {format:'niumark/1', exportedAt:now, records:ids.map(r => this.history(r.id))};
    }
    if (method === 'memory.import') {
      const entries = parseMarkdown(p.markdown);
      for (const entry of entries) this.insert(pid, {...fields(entry), source:'Markdown 导入', state:'pending'}, now);
      return {count:entries.length};
    }

    const row = this.read(pid, null, now, p.id);
    if (method === 'memory.history') return this.history(row.id);
    if (row.version !== p.version) conflict();
    if (method === 'memory.forget') {
      this.run('DELETE FROM memories WHERE id=?', row.id);
      return {forgotten:true};
    }
    if (method === 'memory.confirm') {
      check(row.state === 'pending' && !row.expired, '仅未过期的候选记忆可确认', 409);
      return this.change(row, {state:'active'}, '用户确认', now);
    }
    if (method === 'memory.merge') {
      const other = this.read(pid, null, now, p.otherId);
      if (other.version !== p.otherVersion) conflict();
      check(row.id !== other.id && [row,other].every(r => r.state === 'active' && !r.expired), '只能合并两条有效的长期记忆');
      const visibility = [row,other].some(r => r.visibility === 'internal') ? 'internal' : 'external';
      const expiresAt = [row.expiresAt,other.expiresAt].filter(Boolean).sort()[0] ?? null;
      const content = str(row.content + '\n\n' + other.content, '合并后的正文', 12000);
      this.change(other, {state:'superseded'}, '已并入其他记忆', now);
      return this.change(row, {content, visibility, expiresAt}, '合并', now);
    }
    if (method === 'memory.update' || method === 'memory.restore') {
      check(row.state !== 'superseded', '已合并的来源记录只读');
      let patch = p;
      if (method === 'memory.restore') {
        patch = this.history(row.id).find(h => h.version === p.targetVersion);
        check(patch, '版本不存在', 404);
        // Rolling back text must never relax today's sharing or expiry rules.
        patch = {title:patch.title, content:patch.content, kind:patch.kind,
          visibility: patch.visibility === 'internal' ? 'internal' : row.visibility};
      }
      const next = fields({...row,...patch}, row.kind === 'handoff');
      if (row.kind === 'handoff') check(next.expiresAt && next.expiresAt <= this.now(30 * DAY), '交接须设定 30 天内的有效期');
      check(!next.expiresAt || next.expiresAt > now, '请设置新的到期时间');
      return this.change(row, next, method === 'memory.restore' ? '恢复版本' : '编辑', now);
    }
    throw new RequestError('操作不存在', 404);
  }

  // All agent reads, including direct IDs and preview, pass through the same SQL predicate.
  visible(pid, grant, now, id) {
    const args = [pid];
    let sql = 'SELECT * FROM memories WHERE projectId=?';
    if (grant) {
      sql += " AND state IN ('active','handoff') AND (expiresAt IS NULL OR expiresAt>?)";
      args.push(now);
      if (grant.trust === 'external') sql += " AND visibility='external'";
    }
    if (id) { sql += ' AND id=?'; args.push(id); }
    return this.rows(sql + ' ORDER BY updatedAt DESC,rowid DESC', ...args).map(r => view(r, now));
  }
  read(pid, grant, now, id) {
    const [row] = this.visible(pid, grant, now, line(id, '记忆 ID'));
    check(row, '记忆不存在或不可访问', 404);
    return row;
  }
  record(row, action) {
    const {id,projectId,expired,...snapshot} = row;
    this.run('INSERT INTO versions VALUES (?,?,?,?)', id, row.version, action, JSON.stringify(snapshot));
  }
  insert(pid, data, now, action = '创建') {
    const id = randomUUID();
    this.run('INSERT INTO memories VALUES (?,?,1,?,?,?,?,?,?,?,?,?)', id, pid, now, now, data.kind, data.state,
      data.visibility, data.title, data.content, data.source, data.expiresAt);
    const row = this.read(pid, null, now, id);
    this.record(row, action);
    return row;
  }
  change(row, patch, action, now) {
    const next = {...row, ...patch};
    this.run(`UPDATE memories SET version=version+1,updatedAt=?,kind=?,state=?,visibility=?,title=?,content=?,expiresAt=? WHERE id=?`,
      now,next.kind,next.state,next.visibility,next.title,next.content,next.expiresAt,row.id);
    const saved = this.read(row.projectId, null, now, row.id);
    this.record(saved, action);
    return saved;
  }
  history(id) {
    return this.rows('SELECT action,snapshot FROM versions WHERE memoryId=? ORDER BY version', id)
      .map(r => ({...JSON.parse(r.snapshot), action:r.action}));
  }
  restore(pid, backup) {
    check(backup.format === 'niumark/1' && Array.isArray(backup.records), '备份格式无效');
    for (const history of backup.records) {
      check(Array.isArray(history) && history.length, '缺少版本历史');
      let row;
      for (const [index,h] of history.entries()) {
        object(h);
        const state = one(h.state,['active','pending','handoff','superseded'],'状态');
        const data = {...fields(h, state === 'handoff'), state, source:line(h.source, '来源', 250)};
        check(h.version === index + 1 && (state !== 'handoff' || (h.kind === 'handoff' && data.expiresAt)), '版本或交接无效');
        const action = line(h.action,'操作',60);
        const time = date(h.updatedAt);
        row = row ? this.change(row, data, action, time) : this.insert(pid, data, date(h.createdAt), action);
      }
    }
  }
}
