import { check, one, line, str } from './validation.mjs';

const names = {profile: '个人画像', project: '项目记忆', experience: '经验记忆'};
const kinds = Object.keys(names);

// A blockquote makes multiline text (including headings) round-trip without executing Markdown.
export function markdown(rows) {
  const blocks = rows.filter(item => item.state === 'active' && !item.expired).map(item =>
    `## ${item.title}\n类型：${names[item.kind]}\n有效期：${item.expiresAt ?? '长期'}\n\n` +
    item.content.split('\n').map(s => '> ' + s).join('\n'));
  return ['# NiuMark', ...blocks].join('\n\n') + '\n';
}

export function parseMarkdown(text) {
  const data = str(text, 'Markdown', 8_000_000).replace(/\r\n?/g, '\n');
  // Keep accepting backups exported before the brand capitalization changed.
  if (!/^# [Nn]iuMark(?:\n|$)/.test(data)) {
    const [heading, ...body] = data.split('\n');
    return [{title: line(heading.replace(/^#+\s*/, ''), '标题', 120), kind:'project', content: body.join('\n').trim() || heading}];
  }
  const entries = data.split(/^## /m).slice(1);
  check(entries.length, '文件中没有可导入的记忆');
  return entries.map(block => {
    const [title, type, expiry, blank, ...body] = block.trimEnd().split('\n');
    const kind = one(kinds.find(k => '类型：' + names[k] === type), kinds, '记忆类型');
    check(expiry?.startsWith('有效期：') && blank === '' && body.every(s => s.startsWith('> ')), 'Markdown 格式不正确');
    const until = expiry.slice(4);
    return {title, kind, expiresAt: until === '长期' ? null : until, content: body.map(s => s.slice(2)).join('\n')};
  });
}
