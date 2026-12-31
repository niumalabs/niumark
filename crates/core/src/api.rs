use super::*;

const PUBLIC: &[&str] = &[
    "id",
    "title",
    "content",
    "version",
    "kind",
    "updatedAt",
    "expiresAt",
];
const GRANT: &str = "g.id,g.projectId,g.agent,g.channel,g.model,g.trust,g.access,g.createdAt,g.revokedAt,g.expiresAt,c.product,c.origin";
impl Tx<'_> {
    pub(super) fn owns(&self, uid: &str, pid: &str) -> Result<bool> {
        Ok(!self
            .get("SELECT 1 FROM projects WHERE id=? AND userId=?", [pid, uid])?
            .is_null())
    }
    pub(super) fn owner(&self, hash: &str) -> Result<V> {
        self.get("SELECT u.id,u.name,o.expiresAt FROM sessions o JOIN users u ON u.id=o.userId WHERE o.hash=? AND o.expiresAt>?",[hash,&self.now])
    }
    fn authorize(&self, hash: &str, op: &str, p: &V) -> Result<V> {
        let g=self.get(&format!("SELECT {GRANT} FROM grants g LEFT JOIN connections c ON c.grantId=g.id WHERE keyHash=? AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?)"),[hash,&self.now])?;
        ensure(!g.is_null(), 401, "凭据无效、已过期或已撤销")?;
        let ok = match op {
            "memory.bootstrap" | "memory.search" | "memory.get" => true,
            "memory.propose" | "handoff.save" | "product.propose" => g["access"] == "contribute",
            _ => false,
        };
        ensure(ok, 403, "授权不允许此操作")?;
        ensure(
            ["projectId", "agent", "model", "channel"]
                .iter()
                .all(|k| p[*k] == g[*k]),
            403,
            "项目、Agent、模型或渠道与授权不符",
        )?;
        if !g["product"].is_null() {
            ensure(
                p["origin"] == g["origin"]
                    && (products::lookup(s(&g["product"]))?.reads || op == "product.propose"),
                403,
                "来源或产品权限不符",
            )?;
        } else {
            ensure(op != "product.propose", 403, "请先建立产品连接")?
        }
        Ok(g)
    }
    pub(super) fn dispatch(&self, hash: &str, op: &str, p: &V) -> Result<V> {
        let user = self.owner(hash)?;
        let uid = s(&user["id"]);
        let g = if user.is_null() {
            self.authorize(hash, op, p)?
        } else {
            match op {
                "session.end" => {
                    self.exec("DELETE FROM sessions WHERE hash=?", [hash])?;
                    return Ok(json!({"ended":true}));
                }
                "workspace.list" => {
                    return Ok(
                        json!({"products":products::catalog(),"user":project(&user,&["id","name"]),"sessionExpiresAt":user["expiresAt"],"projects":self.rows("SELECT id,name FROM projects WHERE userId=? ORDER BY rowid",[uid])?}),
                    );
                }
                "project.resolve" => return self.resolve(uid, &p["cwd"]),
                "project.create" | "project.restore" | "backup.import" => {
                    return self.new_project(uid, op, p, None);
                }
                _ => (),
            }
            ensure(
                self.owns(uid, line(&p["projectId"], 100)?)?,
                403,
                "无权访问此项目",
            )?;
            V::Null
        };
        let pid = s(&p["projectId"]);
        match op {
            "grant.create" | "grant.list" | "grant.revoke" | "connection.create"
            | "codex.enable" => self.grants(pid, op, p),
            "memory.bootstrap" | "memory.preview" | "codex.ask" | "hook.load" => {
                self.load(pid, &g, op, p)
            }
            "memory.get" => {
                let r = self.read(pid, &g, &p["id"])?;
                if g.is_null() {
                    return Ok(r);
                }
                self.log(
                    pid,
                    op,
                    &g,
                    json!({"items":[project(&r,&["id","version"])]}),
                )?;
                Ok(project(&r, PUBLIC))
            }
            "memory.search" => {
                let mut items = self.visible(pid, &g, None)?;
                items.retain(|r| memory::matches_view(r, p));
                let q = s(&p["query"]).trim();
                ensure(q.chars().count() <= 1000, 400, "搜索词过长")?;
                let mut results = search::ranked(items, q);
                if !p["after"].is_null() {
                    let cursor = line(&p["after"], 100)?;
                    let index = results
                        .iter()
                        .position(|item| item["id"] == cursor)
                        .ok_or(err(409, "列表已变化，请重新检索"))?;
                    results.drain(..=index);
                }
                // Legacy owner requests without a page size still return the full library.
                if !g.is_null() || !p["limit"].is_null() {
                    results.truncate(limit(&p["limit"], 20, 100)?);
                }
                if !g.is_null() {
                    self.log(pid, op, &g, json!({"count":results.len()}))?;
                    results = results.iter().map(|v| project(v, PUBLIC)).collect();
                }
                Ok(V::Array(results))
            }
            "memory.create" | "memory.propose" | "handoff.save" => self.create(pid, &g, op, p),
            "product.propose" | "product.preview" => self.product(pid, &g, op, p),
            "memory.import" | "project.export" | "backup.create" | "backup.restore"
            | "backup.export" => self.transfer(pid, uid, op, p),
            "memory.inspect" | "memory.confirm" | "memory.merge" | "memory.update"
            | "memory.restore" | "memory.forget" | "memory.share" | "memory.replace"
            | "memory.history" => self.edit(pid, uid, op, p),
            _ => self.manage(pid, uid, op, p),
        }
    }
    fn grants(&self, pid: &str, op: &str, p: &V) -> Result<V> {
        match op {
            "codex.enable" => {
                let model = one(s(&p["model"]), &MODELS)?;
                let prior = self.get(
                    "SELECT id FROM grants WHERE projectId=? AND model=?
     AND agent='Codex' AND channel='ChatGPT' AND trust='external'
     AND access='read' AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?) LIMIT 1",
                    [pid, model, &self.now],
                )?;
                if !prior.is_null() {
                    return Ok(prior);
                }
                let route = self.grants(
                    pid,
                    "grant.create",
                    &json!({"agent":"Codex","channel":"ChatGPT","model":model,"trust":"external"}),
                )?;
                Ok(project(&route, &["id"]))
            }
            "grant.create" => {
                let (gid, secret) = (id(), token("nm"));
                let expiry = if !p["expiresAt"].is_null() {
                    let e = date(&p["expiresAt"])?;
                    ensure(e > self.now, 400, "授权应在未来到期")?;
                    Some(e)
                } else {
                    None
                };
                self.exec(
                    "INSERT INTO grants VALUES(?,?,?,?,?,?,?,?,?,NULL,?)",
                    params![
                        gid,
                        pid,
                        line(&p["agent"], 60)?,
                        line(&p["channel"], 80)?,
                        line(&p["model"], 80)?,
                        one(s(&p["trust"]), memory::TRUST)?,
                        one(default(&p["access"], "read"), &["read", "contribute"])?,
                        digest(&secret),
                        self.now,
                        expiry
                    ],
                )?;
                self.log(pid, op, &json!({"id":gid}), json!({}))?;
                Ok(json!({"id":gid,"secret":secret}))
            }
            "connection.create" => {
                let adapter = products::lookup(s(&p["product"]))?;
                let product = adapter.id;
                let origin = line(&p["origin"], 120)?;
                let model = if adapter.reads {
                    line(&p["model"], 80)?
                } else {
                    "本地整理"
                };
                let mut route = json!({
                  "agent":product, "projectId":pid, "model":model,
                  "channel":"NiuMark 本地接口", "trust":"external",
                  "access":"contribute", "origin":origin,"expiresAt":p["expiresAt"]
                });
                let granted = self.grants(pid, "grant.create", &route)?;
                self.exec(
                    "INSERT INTO connections VALUES(?,?,?)",
                    [s(&granted["id"]), product, origin],
                )?;
                route["secret"] = granted["secret"].clone();
                Ok(route)
            }
            "grant.list" => {
                let sql = format!(
                    "SELECT {GRANT},
       (SELECT max(loadedAt) FROM loads WHERE grantId=g.id) lastLoad
       FROM grants g LEFT JOIN connections c ON c.grantId=g.id
       WHERE g.projectId=? ORDER BY g.rowid DESC"
                );
                let data = self.rows(&sql, [pid])?;
                Ok(V::Array(
                    data.into_iter()
                        .map(|r| memory::view(r, &self.now))
                        .collect(),
                ))
            }
            _ => {
                ensure(self.exec("UPDATE grants SET revokedAt=? WHERE id=? AND projectId=? AND revokedAt IS NULL",[&self.now,line(&p["id"],100)?,pid])?==1,404,"授权不存在或已撤销")?;
                self.log(pid, op, p, json!({}))?;
                Ok(json!({"revoked":true}))
            }
        }
    }
    fn load(&self, pid: &str, agent: &V, op: &str, p: &V) -> Result<V> {
        let codex = matches!(op, "codex.ask" | "hook.load");
        let g = if op == "memory.bootstrap" {
            ensure(!agent.is_null(), 403, "请使用渠道凭据")?;
            agent.clone()
        } else {
            let g=self.get(&format!("SELECT {GRANT} FROM grants g LEFT JOIN connections c ON c.grantId=g.id WHERE g.id=? AND g.projectId=? AND revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt>?)"),[line(&p["grantId"],100)?,pid,&self.now])?;
            ensure(
                !g.is_null()
                    && (g["product"].is_null() || products::lookup(s(&g["product"]))?.reads),
                403,
                "授权已失效或无权读取",
            )?;
            if codex {
                let valid = match op {
                    "hook.load" => g["channel"] == "Codex Hook",
                    _ => g["channel"] == "ChatGPT" && MODELS.contains(&s(&p["model"])),
                };
                ensure(
                    valid
                        && g["agent"] == "Codex"
                        && g["model"] == p["model"]
                        && g["trust"] == "external"
                        && g["access"] == "read",
                    403,
                    "请选择当前项目已授权的 Codex 外部只读模型",
                )?;
            }
            g
        };
        let mut result = search::context(self.visible(pid, &g, None)?, p, self.ts, codex)?;
        if op == "codex.ask" && !p["expected"].is_null() {
            let versions: Vec<_> = result["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|item| project(item, &["id", "version"]))
                .collect();
            ensure(
                p["expected"] == V::Array(versions),
                409,
                "授权或记忆已变化，请重新预览",
            )?;
        }
        ensure(
            result["choices"].is_null() || op == "memory.preview",
            409,
            "匹配到多个任务，请先预览并选择交接",
        )?;
        let excluded=self.get("SELECT count(*) FILTER(WHERE state NOT IN ('active','handoff')) AS inactive,
   count(*) FILTER(WHERE state IN ('active','handoff') AND expiresAt<=?1) AS expired,
   count(*) FILTER(WHERE state IN ('active','handoff') AND (expiresAt IS NULL OR expiresAt>?1) AND visibility='internal' AND ?2='external') AS private
   FROM memories WHERE projectId=?3",[&self.now,s(&g["trust"]),pid])?;
        if agent.is_null() {
            result["excluded"] = excluded.clone()
        }
        if op != "memory.preview" {
            let items = result["items"].as_array().unwrap();
            self.exec(
                "INSERT INTO loads(grantId,loadedAt,itemCount) VALUES(?,?,?)",
                params![s(&g["id"]), self.now, items.len()],
            )?;
            self.log(pid,op,&g,json!({"excluded":excluded,"omitted":result["omitted"],"items":items.iter().map(|r|project(r,&["id","version","reason","truncated"])).collect::<Vec<_>>()}))?;
        }
        for k in ["agent", "model", "channel", "projectId"] {
            result[k] = g[k].clone()
        }
        result["loadedAt"] = json!(self.now);
        Ok(result)
    }
}

impl Library {
    // Recheck the issued grant and every disclosed version after a potentially long CLI call.
    pub fn finish_codex(&mut self, key: &str, params: &V, load: &V, reply: &str) -> Result<V> {
        self.run(key, "codex.finish", params, |tx, hash| {
            let current = tx.dispatch(hash, "memory.preview", params)?;
            ensure(
                current["items"] == load["items"] && current["choices"].is_null(),
                403,
                "授权或记忆已变化，已丢弃回复",
            )?;
            tx.dispatch(
                hash,
                "memory.extract",
                &json!({"projectId":params["projectId"],"text":reply,"auto":true}),
            )
        })
    }
}
