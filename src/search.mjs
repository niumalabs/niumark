// English words and adjacent Han pairs help short requests such as "继续昨天的客户汇报方案".
function terms(query) {
  const words = query.toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}_-]+/gu) ?? [];
  return [...new Set(words.flatMap(word => {
    if (!/\p{Script=Han}/u.test(word) || word.length < 3) return [word];
    const chars = Array.from(word);
    return chars.slice(1).map((c, i) => chars[i] + c);
  }))];
}

export function ranked(rows, query, bootstrap = false) {
  if (!query) return rows;
  const tokens = terms(query);
  const scored = rows.map(item => {
    const title = item.title.toLowerCase();
    const body = item.content.toLowerCase();
    let score = title.includes(query.toLowerCase()) ? 20 : body.includes(query.toLowerCase()) ? 10 : 0;
    for (const t of tokens) score += title.includes(t) ? 4 : body.includes(t) ? 1 : 0;
    return { item, score };
  }).sort((a, b) => b.score - a.score);
  if (!bootstrap) return scored.filter(row => row.score > 0).map(row => row.item);
  // When we have a strong title match, suppress incidental mentions in other bodies.
  const threshold = scored[0]?.score >= 8 ? 2 : 1;
  const relevant = scored.filter(r => r.score >= threshold).map(r => r.item);
  const profile = scored.find(r => r.item.kind === 'profile')?.item;
  if (profile && !relevant.includes(profile)) relevant.push(profile);
  return relevant;
}

export function context(rows, query, count, budget) {
  const tasks = new Set();
  const matches = ranked(rows.filter(row => {
    if (row.kind !== 'handoff') return true;
    if (tasks.has(row.title)) return false;
    tasks.add(row.title);
    return true;
  }), query, true);
  const latest = matches.find(row => row.kind === 'handoff');
  const decision = matches.find(row => row.kind === 'project');
  const profile = matches.find(row => row.kind === 'profile');
  // Reserve capacity for decisions, progress, and preferences even if many similar records match.
  const candidates = [...new Set([matches[0], latest, decision, profile, ...matches].filter(Boolean))];
  const items = [];
  for (const row of candidates) {
    if (items.length >= count || budget < 1) break;
    const {id, kind, version, title, updatedAt, expiresAt} = row;
    const room = Math.floor(budget / Math.max(1, Math.min(3 - items.length, candidates.length - items.length, count - items.length)));
    const chars = Array.from(row.content);
    const content = chars.slice(0, room).join('');
    items.push({ id, kind, version, title, content, updatedAt, expiresAt, truncated: chars.length > room });
    budget -= Math.min(chars.length, room);
  }
  return {items, omitted: candidates.length - items.length};
}
