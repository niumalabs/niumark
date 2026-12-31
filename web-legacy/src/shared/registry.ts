import { defineAsyncComponent, h, type Component } from 'vue'
import { NIcon } from 'naive-ui'
import {
  LibraryOutline,
  PersonCircleOutline,
  FolderOpenOutline,
  BulbOutline,
  TimeOutline,
  CheckboxOutline,
  ArchiveOutline,
  ChatbubblesOutline,
  ShieldCheckmarkOutline,
  GitNetworkOutline,
  CloudDownloadOutline,
  ListOutline,
} from '@vicons/ionicons5'
const library = defineAsyncComponent(() => import('../features/Library.vue'))
export const features: Record<string, { label: string; icon: Component; view: Component }> = {
  all: { label: '记忆库', icon: LibraryOutline, view: library },
  profile: { label: '个人画像', icon: PersonCircleOutline, view: library },
  project: { label: '项目记忆', icon: FolderOpenOutline, view: library },
  experience: { label: '经验记忆', icon: BulbOutline, view: library },
  handoff: { label: '会话交接', icon: TimeOutline, view: library },
  pending: { label: '待确认', icon: CheckboxOutline, view: library },
  archive: { label: '已归档', icon: ArchiveOutline, view: library },
  codex: {
    label: 'Codex 任务',
    icon: ChatbubblesOutline,
    view: defineAsyncComponent(() => import('../features/Task.vue')),
  },
  grants: {
    label: '授权管理',
    icon: ShieldCheckmarkOutline,
    view: defineAsyncComponent(() => import('../features/Grants.vue')),
  },
  connections: {
    label: '接入与共享',
    icon: GitNetworkOutline,
    view: defineAsyncComponent(() => import('../features/Connections.vue')),
  },
  audit: {
    label: '调用记录',
    icon: ListOutline,
    view: defineAsyncComponent(() => import('../features/Audit.vue')),
  },
  backup: {
    label: '迁移与备份',
    icon: CloudDownloadOutline,
    view: defineAsyncComponent(() => import('../features/Backup.vue')),
  },
}
export const icon = (component: Component) => () => h(NIcon, { size: 19 }, () => h(component))
