<script setup lang="ts">
import { ref, watch } from 'vue'
import { call, grants, date } from '../shared/workspace'
type Entry = {
  seq: number
  at: string
  event: string
  agent: string
  channel: string
  model: string
  detail: {
    method?: string
    status?: number
    items?: { title: string; reason: string; version: number }[]
    excluded?: { private: number; inactive: number; expired: number }
  }
}
const entries = ref<Entry[]>([])
const labels: Record<string, string> = {
  'codex.ask': 'Codex 授权读取',
  'memory.bootstrap': '会话授权读取',
  'hook.load': '钩子授权读取',
  denied: '已拒绝',
  'memory.get': '查看详情',
  'memory.search': '授权检索',
  'grant.create': '创建授权',
  'grant.revoke': '撤销授权',
  'project.create': '新建项目',
  'memory.forget': '删除记忆',
  'memory.extract': '提炼候选',
  'memory.share': '更新共享',
  'project.map': '绑定目录',
  'project.unmap': '解除绑定',
  'project.automation': '自动提炼设置',
  'backup.create': '创建备份',
  'memory.propose': '提交候选',
  'handoff.save': '保存交接',
  'product.propose': '接收产品资料',
}
watch(
  grants,
  async () => {
    entries.value = await call<Entry[]>('audit.list')
  },
  { immediate: true }
)
</script>
<template>
  <n-flex vertical size="large" class="panel">
    <n-h2 class="title">调用记录</n-h2>
    <n-card title="最近 200 次操作">
      <n-timeline>
        <n-timeline-item
          v-for="e in entries"
          :key="e.seq"
          :time="date(e.at)"
          :type="e.event === 'denied' ? 'error' : e.detail.items ? 'success' : 'default'"
          :title="labels[e.event] || e.event"
        >
          <n-flex vertical>
            <n-text v-if="e.agent">{{ [e.agent, e.channel, e.model].join(' · ') }}</n-text>
            <n-text v-if="e.detail.status" type="error"
              >{{ e.detail.method }} · {{ e.detail.status }}</n-text
            >
            <n-text v-if="e.detail.excluded" depth="3"
              >排除内部 {{ e.detail.excluded.private }} 条，过期
              {{ e.detail.excluded.expired }} 条，未生效 {{ e.detail.excluded.inactive }} 条。</n-text
            >
            <n-text v-for="(i, index) in e.detail.items" :key="index"
              >{{ i.title }} · v{{ i.version }} {{ i.reason }}</n-text
            >
          </n-flex>
        </n-timeline-item>
      </n-timeline>
    </n-card>
  </n-flex>
</template>
