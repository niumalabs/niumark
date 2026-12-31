<script setup lang="ts">
import { ref, computed } from 'vue'
import { useMessage } from 'naive-ui'
import { call, refresh, settings, ws, busy, run, page } from '../shared/workspace'
import Grants from './Grants.vue'
const message = useMessage(),
  path = ref(''),
  product = ref('NiuMastra'),
  input = ref('')
type Fact = { ref: string; origin: string; title: string; content: string }
const preview = ref<Fact>()
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
const commands = computed(
  () => settings.value?.roots.map((r) => ws.value?.hookCommand + ' ' + quote(r)).join('\n') || ''
)
async function update(key: string, data: object) {
  await run(async () => {
    await call('project.' + key, data)
    await refresh()
    path.value = ''
    message.success('已更新')
  })
}
async function propose(save: boolean) {
  await run(async () => {
    let raw
    try {
      raw = JSON.parse(input.value)
    } catch {
      throw new Error('请粘贴有效 JSON')
    }
    const data = { product: product.value, input: raw }
    if (save) {
      const r = await call<{ duplicate: boolean }>('product.propose', data)
      message.success(r.duplicate ? '已跳过重复项' : '已提交待确认')
      preview.value = undefined
      input.value = ''
      await refresh()
    } else preview.value = await call<Fact>('product.preview', data)
  })
}
</script>
<template>
  <n-flex vertical size="large" class="panel">
    <n-h2 class="title">接入与共享</n-h2>
    <n-card title="本机 Codex">
      <n-flex vertical size="large">
        <n-flex justify="space-between" align="center"
          ><n-thing
            title="自动提炼候选"
            description="仅处理本项目中接入知微的 Codex 回复。候选需要本人确认。" />
          <n-switch
            :value="settings?.extract"
            :loading="busy"
            aria-label="自动提炼候选"
            @update:value="(extract: boolean) => update('automation', { extract })"
        /></n-flex>
        <n-divider style="margin: 0" />
        <n-text strong>按工作目录选择项目</n-text>
        <n-input-group
          ><n-input v-model:value="path" placeholder="项目绝对路径，例如 /Users/me/client-a" /><n-button
            :disabled="!path.trim()"
            @click="update('map', { path })"
            >绑定目录</n-button
          ></n-input-group
        >
        <n-flex v-for="dir in settings?.roots" :key="dir" justify="space-between"
          ><n-text>{{ dir }}</n-text
          ><n-popconfirm @positive-click="update('unmap', { path: dir })"
            ><template #trigger><n-button text type="error">解除绑定</n-button></template
            >解除后，已有项目钩子将停止读取。</n-popconfirm
          ></n-flex
        >
        <template v-if="commands && !ws?.demo">
          <n-alert type="info" title="为普通 Codex 会话启用钩子"
            >请先在<n-button text type="primary" @click="page = 'grants'">授权管理</n-button>配置 Codex
            Hook。仅在受信任的项目中执行对应命令，再到 Codex 审阅钩子并新建会话。</n-alert
          >
          <n-input readonly type="textarea" :autosize="true" :value="commands" />
        </template>
      </n-flex>
    </n-card>
    <n-card title="从其他项目共享给我">
      <n-empty v-if="!settings?.incoming.length" description="仅接收显式共享的个人或产品系列记忆" />
      <n-list v-else
        ><n-list-item v-for="r in settings.incoming" :key="r.id"
          ><n-thing :title="r.title" :description="r.name + ' · v' + r.version">{{
            r.content
          }}</n-thing></n-list-item
        ></n-list
      >
    </n-card>
    <n-card><Grants connection /></n-card>
    <n-card title="预览产品资料">
      <n-flex vertical size="large">
        <n-select v-model:value="product" :options="ws?.products" @update:value="preview = undefined" />
        <n-input
          type="textarea"
          v-model:value="input"
          @update:value="preview = undefined"
          :rows="4"
          placeholder="粘贴一条已选定的 JSON 记录"
        />
        <n-button v-if="!preview" @click="propose(false)">预览资料</n-button>
        <template v-else
          ><n-thing :title="preview.title" :description="preview.origin + ' · ' + preview.ref">{{
            preview.content
          }}</n-thing
          ><n-button type="primary" :loading="busy" @click="propose(true)">提交候选</n-button></template
        >
      </n-flex>
    </n-card>
  </n-flex>
</template>
