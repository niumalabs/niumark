import { computed, ref, shallowRef } from 'vue'
export type Project = { id: string; name: string }
export type Item = {
  id: string
  kind: string
  layer: string
  title: string
  content: string
  source: string
  version: number
  visibility: string
  state: string
  expired: boolean
  expiresAt: string | null
  updatedAt: string
  taskId?: string
  action?: string
  reason?: string
  truncated?: boolean
  name?: string
}
export type Grant = {
  id: string
  agent: string
  model: string
  channel: string
  trust: string
  access: string
  expired: boolean
  revokedAt?: string
  expiresAt?: string
  lastLoad?: string
  product?: string
  origin?: string
}
type Workspace = {
  products: { value: string; label: string; originLabel: string; reads: boolean }[]
  user: Project
  projects: Project[]
  demo: boolean
  codexModels: string[]
  hookCommand: string
}
type Settings = {
  extract: boolean
  roots: string[]
  files: string[]
  encrypted: boolean
  incoming: Item[]
  backupIssue: boolean
}
declare global {
  interface Window {
    niumarkDesktop?: boolean
    ipc?: { postMessage: (s: string) => void }
  }
}
export const wide = ref(innerWidth >= 960)
const media = matchMedia('(min-width:960px)')
media.addEventListener('change', (event) => (wide.value = event.matches))
const key = ref(location.hash.slice(1) || sessionStorage.getItem('ticket') || '')
const entryProject = new URLSearchParams(location.search).get('project')
history.replaceState(null, '', '/')
export const ws = shallowRef<Workspace>(),
  pid = ref(''),
  grants = shallowRef<Grant[]>([]),
  items = shallowRef<Item[]>([]),
  settings = shallowRef<Settings>()
export const page = ref('all'),
  focusId = ref(''),
  busy = ref(false)
export const kinds: Record<string, string> = {
  profile: '个人画像',
  project: '项目记忆',
  experience: '经验记忆',
  handoff: '会话交接',
}
export const layers: Record<string, string> = {
  personal: '个人',
  series: '产品系列',
  project: '项目',
  task: '任务',
  session: '会话',
}
export const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }))
export const project = computed(() => ws.value?.projects.find((p) => p.id === pid.value))
export const projectOptions = computed(
  () => ws.value?.projects.map((p) => ({ label: p.name, value: p.id })) || []
)
export const canRead = (g: Grant) =>
  !g.product || ws.value?.products.find((p) => p.value === g.product)?.reads === true
export const active = (g: Grant) => !g.revokedAt && !g.expired
export const route = (g: Grant) => [g.agent, g.model, g.channel].join(' · ')
export const date = (v?: string | null) =>
  v
    ? new Date(v).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '长期'
export const status = (m: Item) =>
  m.expired
    ? '已过期'
    : (
        { active: '生效中', pending: '待确认', handoff: '临时', superseded: '已合并' } as Record<
          string,
          string
        >
      )[m.state]
export function logout() {
  sessionStorage.removeItem('ticket')
  key.value = ''
  ws.value = undefined
  clear()
}
export function login(value: string) {
  key.value = value.trim().split('#').pop() || ''
  return bootstrap()
}
export async function call<T = unknown>(method: string, data: object = {}): Promise<T> {
  const projectId = pid.value,
    secret = key.value
  const res = await fetch('/v1/' + method, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, projectId }),
  })
  const result = await res.json()
  if (secret !== key.value || projectId !== pid.value) throw new Error('当前项目已切换，请重新操作')
  if (!res.ok) {
    if (res.status === 401) logout()
    throw new Error(result.error)
  }
  return result as T
}
let revision = 0
function clear() {
  revision++
  items.value = []
  settings.value = undefined
  grants.value = []
  focusId.value = ''
  pid.value = ''
}
export async function refresh() {
  if (!pid.value) return
  const seq = ++revision
  const [list, keys, info] = await Promise.all([
    call<Item[]>('memory.search'),
    call<Grant[]>('grant.list'),
    call<Settings>('project.settings'),
  ])
  if (seq === revision) {
    items.value = list
    grants.value = keys
    settings.value = info
  }
}
export async function switchTo(id: string) {
  clear()
  pid.value = id
  page.value = 'all'
  await refresh()
}
export async function bootstrap(next?: string) {
  if (!key.value) return
  const workspace = await call<Workspace>('workspace.list')
  sessionStorage.setItem('ticket', key.value)
  ws.value = workspace
  await switchTo(next ?? workspace.projects.find((row) => row.id === entryProject)?.id ?? workspace.projects[0]?.id ?? '')
  window.ipc?.postMessage('ready')
}
export function jump(id: string) {
  const item = items.value.find((i) => i.id === id)
  page.value =
    item?.state === 'handoff'
      ? 'handoff'
      : item?.state === 'pending'
        ? 'pending'
        : item?.expired || item?.state === 'superseded'
          ? 'archive'
          : 'all'
  focusId.value = id
}
export function reopen() {
  window.ipc?.postMessage('refresh')
}
export async function run<T>(fn: () => Promise<T>) {
  if (busy.value) return
  busy.value = true
  try {
    return await fn()
  } finally {
    busy.value = false
  }
}
