use super::*;
use chrono::{Datelike, Local, NaiveDate};
use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};
static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Han}+|[\p{Latin}0-9_-]+").unwrap());
const CONCEPTS: &[&str] = &[
    "汇报 简报 报告 述职 report briefing",
    "验收 通过标准 达标 acceptance",
    "报价 预算 成本 费用 开支 花费 价格 pricing cost",
    "风险 隐患 不确定性 risk",
    "部署 上线 发布 投产 发版 deploy release",
    "故障 宕机 事故 异常中断 incident",
    "回滚 还原 恢复 rollback restore",
    "日程 排期 时间表 进度计划 schedule",
    "议定 拍板 定案 决定 决策 decision",
    "偏好 习惯 风格 preference",
    "架构 系统设计 技术选型 architecture",
    "权限 授权 访问控制 access",
    "电邮 邮件 信件 email",
    "交接 接力 移交 handoff",
    "客户 甲方 委托方 client",
    "罗盘 niumastra",
    "信使 niumail",
    "百应 niumagi",
    "知微 niumark",
    "备份 副本 backup",
    "会议 例会 纪要 meeting",
    "采购 采买 购买 purchase",
    "下一步 待办 未完成 待处理 todo",
    "验证 测试 复测 test",
];
fn concepts(input: &str) -> u64 {
    CONCEPTS.iter().enumerate().fold(0, |bits, (i, group)| {
        bits | ((group.split(' ').any(|key| input.contains(key)) as u64) << i)
    })
}
fn similarity(a: u64, b: u64) -> f64 {
    (a & b).count_ones() as f64 / ((a.count_ones() * b.count_ones()).max(1) as f64).sqrt()
}
fn terms(q: &str) -> HashSet<String> {
    let mut out = HashSet::new();
    for word in WORD.find_iter(q).map(|w| w.as_str()) {
        let chars: Vec<_> = word.chars().collect();
        if word.is_ascii() || chars.len() <= 2 {
            out.insert(word.to_owned());
        } else {
            for pair in chars.windows(2) {
                out.insert(pair.iter().collect());
                if out.len() >= 256 {
                    break;
                }
            }
        }
        if out.len() >= 256 {
            break;
        }
    }
    out
}
pub fn related(rows: &[V], item: &V) -> Vec<V> {
    let t = terms(&s(&item["title"]).to_lowercase());
    let concept =
        |v: &V| concepts(&format!("{} {}", s(&v["title"]), s(&v["content"])).to_lowercase());
    let a = concept(item);
    let mut scored: Vec<_> = rows
        .iter()
        .filter(|r| r["state"] == "active" && r["expired"] == false)
        .filter_map(|r| {
            let title = s(&r["title"]).to_lowercase();
            let score =
                t.iter().filter(|x| title.contains(*x)).count() as f64 + similarity(a, concept(r));
            (score >= 0.45).then(|| (score, project(r, &["id", "title"])))
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    scored.into_iter().take(4).map(|(_, r)| r).collect()
}

// Optional OS embeddings. No corpus is exported or persisted and authorization
// has already removed all out-of-scope records before the provider is called.
trait SemanticProvider {
    fn scores(query: &str, rows: &[Match]) -> Vec<f64>;
}
struct Device;
impl SemanticProvider for Device {
    fn scores(query: &str, rows: &[Match]) -> Vec<f64> {
        #[cfg(all(feature = "local", target_os = "macos"))]
        if query.chars().count() >= 4 && !rows.is_empty() {
            use objc2_foundation::NSString;
            use objc2_natural_language::{
                NLEmbedding, NLLanguageEnglish, NLLanguageSimplifiedChinese,
            };
            // All Objective-C references stay inside the pool. The two language constants
            // are system-provided static objects. Strings live through each synchronous call.
            return objc2::rc::autoreleasepool(|_| unsafe {
                let lang = if query.is_ascii() {
                    NLLanguageEnglish
                } else {
                    NLLanguageSimplifiedChinese
                };
                let Some(emb) = lang.and_then(|l| NLEmbedding::sentenceEmbeddingForLanguage(l))
                else {
                    return vec![];
                };
                let size = emb.dimension();
                if size == 0 || size > 8192 {
                    return Vec::new();
                }
                // The API writes exactly dimension() floats into a caller-owned buffer.
                let vector = |input: &str| {
                    let mut v = vec![0f32; size];
                    if !emb.getVector_forString(
                        std::ptr::NonNull::new(v.as_mut_ptr()).unwrap(),
                        &NSString::from_str(input),
                    ) {
                        return None;
                    }
                    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
                    if norm <= 0. || !norm.is_finite() {
                        return None;
                    }
                    for x in &mut v {
                        *x /= norm
                    }
                    Some(v)
                };
                let Some(q) = vector(&query.chars().take(250).collect::<String>()) else {
                    return vec![];
                };
                rows.iter()
                    .take(24)
                    .map(|m| {
                        let r = &m.item;
                        let sample = format!(
                            "{}。{}",
                            s(&r["title"]),
                            s(&r["content"]).chars().take(200).collect::<String>()
                        );
                        vector(&sample)
                            .map(|v| q.iter().zip(v).map(|(a, b)| a * b).sum::<f32>() as f64)
                            .unwrap_or(0.)
                    })
                    .collect()
            });
        }
        #[cfg(not(all(feature = "local", target_os = "macos")))]
        let _ = (query, rows);
        vec![]
    }
}
#[derive(Clone)]
struct Match {
    item: V,
    score: f64,
    weight: usize,
    reason: String,
}
fn score(rows: Vec<V>, q: &str) -> Vec<Match> {
    let lower = q.to_lowercase();
    let t = terms(&lower);
    let vector = concepts(&lower);
    let mut results: Vec<_> = rows
        .into_iter()
        .map(|item| {
            let title = s(&item["title"]).to_lowercase();
            let body = s(&item["content"]).to_lowercase();
            let header = t.iter().filter(|k| title.contains(*k)).count();
            let hits = t.iter().filter(|k| body.contains(*k)).count();
            let weight = header * 4
                + hits
                + if !q.is_empty() && title.contains(&lower) {
                    20
                } else {
                    0
                };
            let sim = if vector == 0 {
                0.
            } else {
                similarity(vector, concepts(&format!("{title} {body}")))
            };
            let reason = if header > 0 {
                "标题匹配"
            } else if hits > 0 {
                "正文匹配"
            } else if sim > 0. {
                "语义关联"
            } else {
                "近期记录"
            };
            Match {
                item,
                weight,
                score: weight as f64 + 2. * sim,
                reason: reason.into(),
            }
        })
        .collect();
    results.sort_by(|a, b| b.score.total_cmp(&a.score));
    // Avoid spinning up an OS model on every keystroke or strong lexical hit.
    if !results.iter().any(|m| m.weight >= 4 || m.score >= 1.9) {
        let semantic = Device::scores(q, &results);
        let mean = semantic.iter().sum::<f64>() / semantic.len().max(1) as f64;
        for (m, sim) in results.iter_mut().zip(semantic) {
            if sim >= 0.94 && (sim > mean + 0.024 || sim > 0.976) {
                m.score = m.score.max(m.weight as f64 + 2. * sim);
                if m.weight == 0 {
                    m.reason = "本机语义向量".into()
                }
            }
        }
        results.sort_by(|a, b| b.score.total_cmp(&a.score));
    }
    results
}
pub fn ranked(rows: Vec<V>, query: &str) -> Vec<V> {
    if query.is_empty() {
        return rows;
    }
    score(rows, query)
        .into_iter()
        .filter(|m| m.score >= 0.64)
        .map(|m| m.item)
        .collect()
}
fn period(q: &str, ts: DateTime<Utc>) -> Option<(&str, NaiveDate, NaiveDate)> {
    let date = niumark_context::date_phrase(q)?;
    let today = ts.with_timezone(&Local).date_naive();
    let (start, n) = match date {
        "上周" | "本周" => (
            today
                - TimeDelta::days(
                    today.weekday().num_days_from_monday() as i64
                        + if date == "上周" { 7 } else { 0 },
                ),
            7,
        ),
        "昨天" | "昨日" => (today - TimeDelta::days(1), 1),
        "前天" => (today - TimeDelta::days(2), 1),
        "大前天" => (today - TimeDelta::days(3), 1),
        _ if date.starts_with("最近") => {
            let n = match date.trim_start_matches("最近").trim_end_matches('天') {
                "二" | "两" => 2,
                "三" => 3,
                "七" => 7,
                s => s.parse::<i64>().unwrap_or(1).clamp(1, 365),
            };
            (today - TimeDelta::days(n - 1), n)
        }
        _ if date.starts_with("20") => (NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?, 1),
        _ => (today, 1),
    };
    Some((date, start, start + TimeDelta::days(n)))
}
pub fn context(rows: Vec<V>, p: &V, ts: DateTime<Utc>, required: bool) -> Result<V> {
    let count = limit(&p["limit"], 8, 25)?;
    let mut budget = limit(&p["maxChars"], 4000, 24000)?;
    let q = if !required && s(&p["query"]).trim().is_empty() {
        ""
    } else {
        text(&p["query"], 12000)?
    };
    let range = period(q, ts);
    let normalized = niumark_context::topic(q);
    let topic = normalized.as_str();
    let scored = score(rows, topic);
    let strong = scored.iter().any(|m| m.weight >= 8);
    let matched = |m: &Match| {
        q.is_empty()
            || if strong {
                m.weight >= 2
            } else {
                m.score >= 0.64
            }
    };
    let generic = matches!(
        topic,
        "" | "事情" | "工作" | "任务" | "内容" | "项目" | "进度" | "事"
    );
    let mut hands: Vec<_> = scored
        .iter()
        .filter(|m| m.item["kind"] == "handoff" && (generic || matched(m)))
        .cloned()
        .collect();
    if let Some(task) = p["taskId"].as_str() {
        let mut chosen = scored
            .iter()
            .find(|m| m.item["kind"] == "handoff" && m.item["taskId"] == task)
            .ok_or(err(403, "任务不在授权范围内"))?
            .clone();
        chosen.reason = "指定任务".into();
        hands = vec![chosen];
    } else {
        if let Some((label, start, end)) = range {
            let within = |m: &Match| {
                DateTime::parse_from_rfc3339(s(&m.item["updatedAt"]))
                    .is_ok_and(|dt| (start..end).contains(&dt.with_timezone(&Local).date_naive()))
            };
            let exists = hands.iter().any(within);
            if exists || generic {
                hands.retain(within)
            }
            for m in &mut hands {
                m.reason = format!("{} · {}", if exists { label } else { "日期不符" }, m.reason)
            }
        } else if generic {
            for m in &mut hands {
                m.reason = "最近交接".into();
            }
        }
        if !q.is_empty()
            && hands.len() > 1
            && (generic || (hands[0].score - hands[1].score).abs() < 1.5)
        {
            let choices: Vec<_> = hands
                .iter()
                .map(|m| {
                    let mut v = project(&m.item, &["taskId", "title", "updatedAt"]);
                    v["summary"] =
                        json!(s(&m.item["content"]).chars().take(75).collect::<String>());
                    v
                })
                .collect();
            return Ok(json!({"items":[],"omitted":0,"choices":choices}));
        }
    }
    let mut candidates: Vec<_> = hands.iter().take(1).collect();
    if let Some(decision) = scored
        .iter()
        .find(|m| m.item["kind"] == "project" && matched(m))
    {
        candidates.push(decision)
    }
    if let Some(profile) = scored.iter().find(|m| m.item["kind"] == "profile") {
        candidates.push(profile)
    }
    let mut ids: HashSet<_> = candidates.iter().map(|m| s(&m.item["id"])).collect();
    for m in &scored {
        if m.item["kind"] != "handoff" && matched(m) && ids.insert(s(&m.item["id"])) {
            candidates.push(m)
        }
    }
    let mut items = Vec::new();
    let size = count.min(candidates.len());
    for (index, m) in candidates.iter().take(size).enumerate() {
        if budget == 0 {
            break;
        }
        let room = (budget / (size - index).min(3usize.saturating_sub(index)).max(1)).max(1);
        let full = s(&m.item["content"]);
        let content = full.chars().take(room).collect::<String>();
        budget -= content.chars().count();
        let mut item = project(
            &m.item,
            &[
                "id",
                "kind",
                "version",
                "title",
                "updatedAt",
                "expiresAt",
                "layer",
            ],
        );
        if m.item["kind"] == "handoff" {
            item["taskId"] = m.item["taskId"].clone()
        }
        item["reason"] = json!(m.reason);
        item["truncated"] = json!(content.len() < full.len());
        item["content"] = json!(content);
        items.push(item);
    }
    Ok(json!({"items":items,"omitted":candidates.len()-items.len()}))
}
