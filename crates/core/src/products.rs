use super::*;

// Only built-in adapters may define which fields are eligible for review.
// Capabilities are derived on the server, never from the browser's selection.
pub struct Adapter {
    pub id: &'static str,
    pub reads: bool,
    label: &'static str,
    origin_label: &'static str,
    pub parse: fn(&V) -> Result<V>,
}
const ADAPTERS: &[Adapter] = &[
    Adapter {
        id: "NiuMastra",
        label: "牛马罗盘",
        origin_label: "项目编号 projectId",
        reads: false,
        parse: plan,
    },
    Adapter {
        id: "NiuMail",
        label: "牛马信使",
        origin_label: "来源邮箱 mailbox",
        reads: false,
        parse: mail,
    },
    Adapter {
        id: "NiuMagi",
        label: "牛马百应",
        origin_label: "工作编号 workId",
        reads: true,
        parse: adopted,
    },
];
pub fn lookup(id: &str) -> Result<&'static Adapter> {
    ADAPTERS
        .iter()
        .find(|a| a.id == id)
        .ok_or(err(400, "未知产品"))
}
pub fn catalog() -> V {
    V::Array(ADAPTERS.iter().map(|a|json!({"label":format!("{} · {}",a.label,a.id),"value":a.id,"originLabel":a.origin_label,"reads":a.reads})).collect())
}
fn fact(title: &V, content: &V, origin: &V, reference: &V) -> Result<V> {
    Ok(json!({
     "kind":"project", "title":line(title,120)?, "content":text(content,12000)?,
     "origin":line(origin,120)?, "ref":line(reference,160)?
    }))
}
fn plan(r: &V) -> Result<V> {
    fact(
        &r["title"],
        r.get("decision").unwrap_or(&r["notes"]),
        &r["projectId"],
        &r["id"],
    )
}
fn mail(r: &V) -> Result<V> {
    fact(
        r.get("title").unwrap_or(&r["subject"]),
        r.get("excerpt").unwrap_or(&r["quote"]),
        &r["mailbox"],
        r.get("id").unwrap_or(&r["messageId"]),
    )
}
fn adopted(r: &V) -> Result<V> {
    let step = r["steps"].as_array().and_then(|v| v.last()).unwrap_or(r);
    let a = &step["adopted"];
    let c = &step["customer"];
    ensure(
        a["state"] == "adopted"
            && c["view"] == "customer"
            && ["workId", "revision", "resultId"]
                .iter()
                .all(|k| !a[*k].is_null() && a[*k] == c[*k]),
        400,
        "仅接收工作、修订与结果编号一致的已采纳对客内容",
    )?;
    let paragraphs = c["paragraphs"].as_array().ok_or(err(400, "缺少对客段落"))?;
    let words = paragraphs
        .iter()
        .map(|v| v.as_str().ok_or(err(400, "段落无效")))
        .collect::<Result<Vec<_>>>()?
        .join("\n");
    fact(
        r.get("title").unwrap_or(&json!("项目答复")),
        &json!(words),
        &a["workId"],
        &a["resultId"],
    )
}

#[cfg(feature = "local")]
impl Tx<'_> {
    pub(super) fn product(&self, pid: &str, g: &V, op: &str, p: &V) -> Result<V> {
        let adapter = lookup(if g.is_null() {
            s(&p["product"])
        } else {
            s(&g["product"])
        })?;
        let data = (adapter.parse)(&p["input"])?;
        ensure(
            g.is_null() || data["origin"] == g["origin"],
            403,
            "来源标识与授权不符",
        )?;
        if op == "product.preview" {
            return Ok(data);
        }
        let source = format!("{} · {}", adapter.id, s(&data["ref"]));
        let existing = self.get(
            "SELECT 1 FROM memories WHERE projectId=? AND source=? AND content=?
    AND state IN ('pending','active') AND (expiresAt IS NULL OR expiresAt>?) LIMIT 1",
            [pid, &source, s(&data["content"]), &self.now],
        )?;
        if !existing.is_null() {
            return Ok(json!({"duplicate":true}));
        }
        let mut d = memory::validate(&data, false)?;
        d["source"] = json!(source);
        d["state"] = json!("pending");
        let row = self.insert(pid, &d, "创建")?;
        self.log(pid, op, g, project(&row, &["id"]))?;
        Ok(project(&row, &["id", "state", "version"]))
    }
}
