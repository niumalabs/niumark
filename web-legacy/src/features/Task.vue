<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDialog } from 'naive-ui'
import {
  ws,
  grants,
  active,
  canRead,
  call,
  route,
  run,
  refresh,
  busy,
  date,
  kinds,
  jump,
  page,
  type Item,
} from '../shared/workspace'
import Editor from '../shared/Editor.vue'
type Preview = {
  items: Item[]
  excluded: { private: number; expired: number; inactive: number }
  choices?: { taskId: string; title: string; summary: string; updatedAt: string }[]
  omitted: number
}
type Reply = {
  answer: string
  loadedAt: string
  launchedAt: string
  model: string
  sources: Item[]
  extraction: { created: unknown[] }
}
const models = ws.value!.codexModels
const model = ref(models[0]),
  extra = ref<string | null>(null),
  query = ref(''),
  taskId = ref<string>(),
  preview = ref<Preview>(),
  reply = ref<Reply>(),
  saving = ref('')
const dialog = useDialog()
const choices = computed(() => grants.value.filter((g) => active(g) && canRead(g)))
const grant = computed(() =>
  extra.value
    ? choices.value.find((g) => g.id === extra.value)
    : choices.value.find(
        (g) =>
          g.agent === 'Codex' &&
          g.model === model.value &&
          g.channel === 'ChatGPT' &&
          g.trust === 'external' &&
          g.access === 'read'
      )
)
function reset() {
  preview.value = undefined
  reply.value = undefined
  taskId.value = undefined
}
watch([model, extra, query, () => grant.value?.id], reset)
function enable() {
  dialog.info({
    title: '授权 Codex 读取记忆？',
    content: model.value + ' 将通过 ChatGPT 读取当前项目中明确允许外部读取的记忆。授权后仍需确认发送。',
    positiveText: '确认授权',
    negativeText: '取消',
    onPositiveClick: () =>
      run(async () => {
        await call('codex.enable', { model: model.value })
        await refresh()
      }),
  })
}
function request() {
  return { model: model.value, grantId: grant.value?.id, query: query.value, taskId: taskId.value }
}
async function load(id?: string) {
  await run(async () => {
    taskId.value = id
    preview.value = undefined
    reply.value = undefined
    preview.value = await call<Preview>('memory.preview', request())
  })
}
async function send() {
  await run(async () => {
    reply.value = undefined
    try {
      reply.value = await call<Reply>('codex.ask', {
        ...request(),
        expected: preview.value?.items.map((r) => ({ id: r.id, version: r.version })),
      })
      await refresh()
    } finally {
      preview.value = undefined
    }
  })
}
</script>
<template>
  <n-flex vertical size="large" class="panel">
    <n-h2 class="title">Codex 任务</n-h2>
    <n-card title="首轮预览">
      <n-flex vertical size="large">
        <n-radio-group v-if="models.length" v-model:value="model" :disabled="busy || !!extra">
          <n-radio-button v-for="m in models" :key="m" :value="m" :label="m" />
        </n-radio-group>
        <n-select
          v-model:value="extra"
          :disabled="busy"
          clearable
          :placeholder="models.length ? '使用上方模型，或选择其他授权仅预览' : '选择演示授权'"
          :options="choices.map((g) => ({ value: g.id, label: route(g) }))"
        />
        <n-alert v-if="!grant && !extra" type="info">
          {{ models.length ? '当前项目还未授权该模型。' : '演示工作区仅支持预览。' }}
          <n-button v-if="models.length" text type="primary" @click="enable">授权此模型</n-button>
        </n-alert>
        <n-input
          v-model:value="query"
          :disabled="busy"
          type="textarea"
          placeholder="继续昨天的客户汇报方案。"
          :autosize="{ minRows: 4, maxRows: 10 }"
          :maxlength="12000"
        />
        <n-flex justify="space-between" align="center">
          <n-text depth="3">{{ extra ? '仅预览，不会调用模型' : '每次发送都会开启独立会话。' }}</n-text>
          <n-button type="primary" :loading="busy" :disabled="!grant || !query.trim()" @click="load()"
            >读取并预览</n-button
          >
        </n-flex></n-flex
      >
    </n-card>
    <n-card
      v-if="preview"
      :title="preview.choices ? '请选择一份交接' : '本轮授权记忆 · ' + preview.items.length"
    >
      <n-flex vertical size="large">
        <n-text depth="3"
          >已排除 {{ preview.excluded.private }} 条内部记忆、{{
            preview.excluded.expired
          }}
          条过期记录、{{ preview.excluded.inactive }} 条待确认或已合并记录。预算外
          {{ preview.omitted }} 条。</n-text
        >
        <n-card
          v-for="choice in preview.choices"
          :key="choice.taskId"
          size="small"
          :title="choice.title"
        >
          <n-p>{{ choice.summary }}</n-p><n-flex align="center" justify="space-between"
            ><n-text depth="3">{{ date(choice.updatedAt) }}</n-text
            ><n-button size="small" @click="load(choice.taskId)">使用此交接</n-button></n-flex
          >
        </n-card>
        <template v-if="!preview.choices">
          <n-empty v-if="!preview.items.length" description="没有命中授权记忆，本轮仅发送任务。" />
          <n-list
            ><n-list-item v-for="item in preview.items" :key="item.id">
              <n-thing
                :title="item.title"
                :description="
                  [kinds[item.kind], 'v' + item.version, item.reason, item.truncated ? '已截断' : '']
                    .filter(Boolean)
                    .join(' · ')
                "
                ><div class="text">{{ item.content }}</div></n-thing
              >
            </n-list-item></n-list
          >
          <n-flex justify="end" v-if="!extra && models.length"
            ><n-button type="primary" :loading="busy" @click="send">确认发送至 ChatGPT</n-button></n-flex
          >
        </template>
      </n-flex>
    </n-card>
    <n-card title="本轮回复" v-if="reply">
      <n-text depth="3"
        >{{ reply.model }} · 先读取 {{ reply.sources.length }} 条记忆 ·
        {{ date(reply.launchedAt) }} 启动</n-text
      >
      <n-p class="text">{{ reply.answer }}</n-p>
      <n-flex
        ><n-button type="primary" @click="saving = 'handoff'">保存为交接</n-button
        ><n-button @click="saving = 'project'">保存为记忆</n-button
        ><n-button v-if="reply.extraction.created.length" text @click="page = 'pending'"
          >待确认 {{ reply.extraction.created.length }} 条</n-button
        ></n-flex
      >
    </n-card>
    <Editor
      v-if="saving && reply"
      :kind="saving"
      :content="reply.answer"
      :model="reply.model"
      @close="saving = ''"
      @saved="jump($event.id)"
    />
  </n-flex>
</template>
