<script setup lang="ts">
import { ref } from 'vue'
import { useMessage } from 'naive-ui'
import { options, call, refresh, run, kinds, layers, busy, type Item } from './workspace'
const props = defineProps<{
  item?: Item
  kind?: string
  content?: string
  taskId?: string
  title?: string
  model?: string
}>()
const emit = defineEmits<{ close: []; saved: [row: Item] }>()
const message = useMessage()
const r = props.item,
  hand = props.kind === 'handoff' || r?.kind === 'handoff'
const kind = ref(r?.kind || props.kind || 'project'),
  layer = ref(r?.layer || (kind.value === 'profile' ? 'personal' : 'project'))
const title = ref(r?.title || props.title || ''),
  content = ref(r?.content || props.content || ''),
  external = ref(r?.visibility === 'external')
const until = ref<number | null>(
  r?.expiresAt ? Date.parse(r.expiresAt) : hand ? Date.now() + 604800000 : null
)
async function submit() {
  if (!title.value.trim() || !content.value.trim()) {
    message.warning('请填写标题和正文')
    return
  }
  if (hand && !until.value) {
    message.warning('请选择交接的到期时间')
    return
  }
  await run(async () => {
    const row = await call<Item>(r ? 'memory.update' : hand ? 'handoff.save' : 'memory.create', {
      id: r?.id,
      version: r?.version,
      title: title.value,
      content: content.value,
      kind: kind.value,
      layer: layer.value,
      visibility: external.value ? 'external' : 'internal',
      expiresAt: until.value ? new Date(until.value).toISOString() : null,
      taskId: props.taskId,
      savedFromCodex: props.model,
    })
    await refresh()
    message.success('已保存')
    emit('saved', row)
    emit('close')
  })
}
</script>
<template>
  <n-modal
    :show="true"
    preset="card"
    class="modal"
    :mask-closable="false"
    :title="r ? '编辑记忆' : taskId ? '续写交接' : hand ? '新增交接' : '新增记忆'"
    @close="emit('close')"
    @esc="emit('close')"
  >
    <n-form label-placement="top" :show-feedback="false">
      <n-flex vertical size="large">
        <n-grid v-if="!hand" :cols="2" :x-gap="16">
          <n-gi
            ><n-form-item label="记忆类型"
              ><n-select
                v-model:value="kind"
                :options="options(kinds).filter((i) => i.value !== 'handoff')"
                @update:value="
                  (v: string) => {
                    if (!r) layer = v === 'profile' ? 'personal' : 'project'
                  }
                " /></n-form-item
          ></n-gi>
          <n-gi
            ><n-form-item label="记忆层级"
              ><n-select
                v-model:value="layer"
                :options="options(layers).filter((i) => i.value !== 'session')" /></n-form-item
          ></n-gi>
        </n-grid>
        <n-form-item label="标题"
          ><n-input v-model:value="title" :maxlength="120" placeholder="例如 客户汇报方案"
        /></n-form-item>
        <n-form-item label="正文"
          ><n-input
            v-model:value="content"
            type="textarea"
            :autosize="{ minRows: 6, maxRows: 12 }"
            show-count
            :maxlength="12000"
            :placeholder="hand ? '记录进度、待处理事项和下一步' : '写下偏好、结论或决策原因'"
        /></n-form-item>
        <n-form-item :label="hand ? '到期时间（最多 30 天）' : '到期时间'"
          ><n-date-picker
            v-model:value="until"
            type="datetime"
            :clearable="!hand"
            placeholder="长期有效"
        /></n-form-item>
        <n-checkbox v-model:checked="external">允许本项目已授权的外部模型读取</n-checkbox>
        <n-alert v-if="r && ['personal', 'series'].includes(r.layer)" type="info"
          >修改后原项目共享失效，需重新指定共享项目。</n-alert
        >
      </n-flex></n-form
    >
    <template #footer
      ><n-flex justify="end"
        ><n-button @click="emit('close')">取消</n-button
        ><n-button type="primary" :loading="busy" @click="submit">保存</n-button></n-flex
      ></template
    >
  </n-modal>
</template>
