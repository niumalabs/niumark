<script setup lang="ts">
import { reactive, ref, computed } from 'vue'
import { useDialog, useMessage } from 'naive-ui'
import {
  ws,
  pid,
  grants,
  active,
  call,
  date,
  refresh,
  run,
  busy,
  canRead,
  type Grant,
} from '../shared/workspace'
const props = defineProps<{ connection?: boolean }>()
const message = useMessage(),
  dialog = useDialog()
const mode = ref(''),
  config = ref(''),
  until = ref<number | null>(null)
const form = reactive({
  agent: '',
  model: '',
  channel: '',
  trust: 'external',
  access: 'read',
  origin: '',
  product: 'NiuMastra',
})
const hook = computed(() => mode.value === 'hook')
const entries = computed(() => grants.value.filter((g) => !props.connection || g.product))
const adapter = computed(() => ws.value?.products.find((p) => p.value === form.product))
function start(next: string) {
  mode.value = next
  until.value = null
  Object.assign(form, {
    agent: hook.value ? 'Codex' : '',
    channel: hook.value ? 'Codex Hook' : '',
    model: hook.value ? ws.value?.codexModels[0] || '' : '',
    trust: 'external',
    access: 'read',
    origin: '',
    product: 'NiuMastra',
  })
}
async function submit() {
  await run(async () => {
    const data = { ...form, expiresAt: until.value ? new Date(until.value).toISOString() : null }
    const result = await call<{ secret: string }>(
      props.connection ? 'connection.create' : 'grant.create',
      data
    )
    if (!hook.value)
      config.value = JSON.stringify(
        props.connection
          ? result
          : {
              projectId: pid.value,
              agent: form.agent.trim(),
              model: form.model.trim(),
              channel: form.channel.trim(),
              trust: form.trust,
              secret: result.secret,
            },
        null,
        2
      )
    mode.value = ''
    await refresh()
    message.success('已授权')
  })
}
function revoke(id: string) {
  dialog.warning({
    title: '撤销此授权？',
    content: '新请求将被拒绝。已经发送的内容无法撤回。',
    positiveText: '撤销授权',
    negativeText: '取消',
    onPositiveClick: async () => {
      await call('grant.revoke', { id })
      await refresh()
      message.success('已撤销')
    },
  })
}
</script>
<template>
  <n-flex vertical size="large" class="panel">
    <n-flex align="center" justify="space-between"
      ><component :is="connection ? 'strong' : 'h2'" class="title">{{
        connection ? '产品连接' : '授权管理'
      }}</component>
      <n-flex>
        <n-button v-if="!connection && !ws?.demo" @click="start('hook')">配置 Codex Hook</n-button>
        <n-button type="primary" @click="start('new')">{{
          connection ? '添加连接' : '新增授权'
        }}</n-button>
      </n-flex></n-flex
    >
    <n-card v-if="entries.length">
      <n-list
        ><n-list-item v-for="g in entries" :key="g.id">
          <n-flex justify="space-between" align="center">
            <n-thing
              :title="g.agent + ' · ' + g.model"
              :description="
                [
                  g.channel,
                  g.origin,
                  g.trust === 'external' ? '外部' : '内部',
                  !canRead(g) ? '仅提交候选' : g.access === 'read' ? '只读' : '可提议',
                ]
                  .filter(Boolean)
                  .join(' · ')
              "
            >
              <n-text depth="3"
                >有效期 {{ date(g.expiresAt) }}　最近读取
                {{ g.lastLoad ? date(g.lastLoad) : '暂无' }}</n-text
              >
            </n-thing>
            <n-flex align="center"
              ><n-tag :type="active(g) ? 'success' : 'default'" :bordered="false">{{
                g.revokedAt ? '已撤销' : g.expired ? '已过期' : '已授权'
              }}</n-tag
              ><n-button v-if="active(g)" @click="revoke(g.id)" size="small">撤销</n-button></n-flex
            >
          </n-flex></n-list-item
        ></n-list
      >
    </n-card>
    <n-empty v-else :description="connection ? '暂无产品连接' : '尚未授权任何模型'" />
  </n-flex>
  <n-modal
    :show="!!mode"
    preset="card"
    class="modal"
    :title="connection ? '添加连接' : hook ? '配置 Codex Hook' : '新增授权'"
    @close="mode = ''"
    @esc="mode = ''"
  >
    <n-form :show-feedback="false"
      ><n-flex vertical size="large">
        <template v-if="connection">
          <n-form-item label="产品"
            ><n-select v-model:value="form.product" :options="ws?.products"
          /></n-form-item>
          <n-form-item :label="adapter?.originLabel"
            ><n-input v-model:value="form.origin" placeholder="来源系统的唯一标识"
          /></n-form-item>
        </template>
        <template v-else>
          <n-form-item label="Agent"
            ><n-input v-model:value="form.agent" :disabled="hook" placeholder="应用或助手名称"
          /></n-form-item>
          <n-form-item label="渠道"
            ><n-input v-model:value="form.channel" :disabled="hook" placeholder="模型渠道名称"
          /></n-form-item>
        </template>
        <n-form-item v-if="!connection || adapter?.reads" label="模型"
          ><n-input v-model:value="form.model" placeholder="模型编号"
        /></n-form-item>
        <template v-if="!connection && !hook">
          <n-radio-group v-model:value="form.trust"
            ><n-radio value="external">外部</n-radio
            ><n-radio value="internal">内部</n-radio></n-radio-group
          >
          <n-alert type="warning" v-if="form.trust === 'internal'"
            >内部渠道可读取本项目内部资料，仅限受信任的本地系统。</n-alert
          >
          <n-radio-group v-model:value="form.access"
            ><n-radio value="read">只读</n-radio
            ><n-radio value="contribute">读取与提议</n-radio></n-radio-group
          >
        </template>
        <n-form-item label="到期时间"
          ><n-date-picker type="datetime" v-model:value="until" clearable placeholder="长期有效"
        /></n-form-item>
        <n-flex justify="end"
          ><n-button @click="mode = ''">取消</n-button
          ><n-button type="primary" :loading="busy" @click="submit">确认授权</n-button></n-flex
        >
      </n-flex></n-form
    >
  </n-modal>
  <n-modal
    :show="!!config"
    preset="card"
    class="modal"
    title="一次性接入配置"
    :mask-closable="false"
    @close="config = ''"
  >
    <n-flex vertical size="large"
      ><n-alert type="warning"
        >此配置含密钥，仅显示一次。请保存在仅本人可读的文件中，不要发送给模型。</n-alert
      >
      <n-input type="textarea" readonly :value="config" :rows="11" /><n-button
        type="primary"
        @click="config = ''"
        >已妥善保存</n-button
      ></n-flex
    >
  </n-modal>
</template>
