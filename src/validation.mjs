import { randomBytes, createHash } from 'node:crypto';

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(condition, message, status) {
  if (!condition) throw new RequestError(message, status);
}
export function object(input) {
  check(input && typeof input === 'object' && !Array.isArray(input), '需要 JSON 对象');
  return input;
}
export function str(value, name, max = 100, optional = false) {
  if (optional && value == null) return '';
  check(typeof value === 'string' && !value.includes('\0'), `请填写${name}`);
  const s = value.trim();
  check((optional || s.length) && s.length <= max, `${name}长度应为 ${optional ? 0 : 1} 至 ${max} 个字符`);
  return s;
}
export function line(value, name, max) {
  const s = str(value, name, max);
  check(!/[\r\n]/u.test(s), `${name}不能包含换行`);
  return s;
}
export function one(value, choices, name) {
  check(choices.includes(value), `${name}无效`);
  return value;
}
export function date(value, name = '时间') {
  check(typeof value === 'string' && Number.isFinite(Date.parse(value)), `${name}无效`);
  return new Date(value).toISOString();
}
export function limit(value, fallback, max) {
  if (value === undefined) return fallback;
  check(Number.isSafeInteger(value) && value > 0 && value <= max, `数量应为 1 至 ${max} 的整数`);
  return value;
}
export const token = () => randomBytes(32).toString('base64url');
export const digest = key => createHash('sha256').update(key).digest('hex');
