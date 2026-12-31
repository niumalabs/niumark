//! Request normalization shared by the desktop and PostgreSQL adapters.
#![forbid(unsafe_code)]
use regex::Regex;
use std::sync::LazyLock;
static DATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"大前天|前天|昨天|昨日|今天|今日|上周|本周|最近[一二三七两0-9]{1,3}天|20\d\d-\d\d-\d\d",
    )
    .unwrap()
});
static FILLER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new("继续|接着|上次|接下来|上回|的事情?|上一个任务|做完|处理一下").unwrap()
});

pub fn date_phrase(query: &str) -> Option<&str> {
    DATE.find(query).map(|m| m.as_str())
}
pub fn topic(query: &str) -> String {
    let stripped =
        date_phrase(query).map_or_else(|| query.to_owned(), |date| query.replace(date, ""));
    FILLER
        .replace_all(&stripped, "")
        .trim_matches(|c: char| c.is_whitespace() || "请帮我把做的吧。？".contains(c))
        .to_owned()
}
#[test]
fn extracts_topic() {
    assert_eq!(topic("继续昨天的客户汇报方案。"), "客户汇报方案");
    assert_eq!(topic("继续昨天的"), "");
}
