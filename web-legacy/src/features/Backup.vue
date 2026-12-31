<script setup lang="ts">
import { ref } from 'vue'
import { useMessage, type UploadFileInfo } from 'naive-ui'
import {
  settings,
  pid,
  call,
  refresh,
  bootstrap,
  date,
  run,
  busy,
  type Project,
} from '../shared/workspace'
const message = useMessage(),
  mode = ref(''),
  name = ref(''),
  pass = ref(''),
  second = ref(''),
  file = ref(''),
  data = ref('')
function base64(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(text)
}
function download(format: string, b64: string) {
  if (window.niumarkDesktop) {
    window.ipc!.postMessage(JSON.stringify({ op: 'save', format, data: b64 }))
    return
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]))
  a.download = 'NiuMark.' + format
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
async function plain(markdown: boolean) {
  const result = await call<{ markdown: string }>('project.export', {
    format: markdown ? 'markdown' : 'json',
  })
  download(
    markdown ? 'md' : 'json',
    base64(new TextEncoder().encode(markdown ? result.markdown : JSON.stringify(result, null, 2)))
  )
}
async function upload({ file: entry }: { file: UploadFileInfo }) {
  const f = entry.file!
  if (f.size > 22 * 1024 * 1024) {
    message.error('导入文件上限为 22 MiB')
    return
  }
  const ext = f.name.toLowerCase().split('.').pop()!
  if (!['md', 'json', 'nmk'].includes(ext) || (!pid.value && ext === 'md')) {
    message.error('请检查文件类型')
    return
  }
  data.value = ext === 'nmk' ? base64(new Uint8Array(await f.arrayBuffer())) : await f.text()
  mode.value = ext
}
function clear() {
  mode.value = ''
  file.value = ''
  name.value = ''
  data.value = ''
  pass.value = ''
  second.value = ''
}
async function create() {
  await run(async () => {
    await call('backup.create')
    await refresh()
    message.success('加密备份已保存并回读校验')
  })
}
async function submit() {
  await run(async () => {
    if (mode.value === 'export') {
      if (pass.value !== second.value) throw new Error('两次口令不一致')
      const out = await call<{ data: string }>('backup.export', { password: pass.value })
      download('nmk', out.data)
    } else if (mode.value === 'md') {
      const r = await call<{ count: number }>('memory.import', { markdown: data.value })
      await refresh()
      message.success('已导入 ' + r.count + ' 条候选')
    } else {
      const op =
        mode.value === 'json'
          ? 'project.restore'
          : mode.value === 'nmk'
            ? 'backup.import'
            : 'backup.restore'
      const r = await call<Project>(op, {
        name: name.value,
        file: file.value,
        password: pass.value,
        backup: mode.value === 'json' ? JSON.parse(data.value) : undefined,
        data: mode.value === 'nmk' ? data.value : undefined,
      })
      await bootstrap(r.id)
      message.success('已恢复为独立项目')
    }
    clear()
  })
}
function selectBackup(value: string) {
  file.value = value
  mode.value = 'restore'
}
</script>
<template>
  <n-flex vertical size="large" class="panel">
    <n-h2 class="title">迁移与备份</n-h2>
    <n-card v-if="settings?.encrypted" title="本机加密备份">
      <template #header-extra
        ><n-button type="primary" :loading="busy" @click="create">立即备份</n-button></template
      >
      <n-alert v-if="settings.backupIssue" type="error"
        >上次备份检查失败，请检查磁盘空间及访问权限。</n-alert
      >
      <n-text depth="3">运行时每小时检查。非空项目每天备份一次，保留最近 14 份。</n-text>
      <n-list
        ><n-list-item v-for="f in settings.files" :key="f"
          ><n-flex justify="space-between" align="center">
            {{ date(new Date(Number(f.slice(pid.length + 1, pid.length + 14))).toISOString()) }}
            <n-button
              size="small"
              @click="selectBackup(f)"
              >恢复为新项目</n-button
            >
          </n-flex></n-list-item
        ></n-list
      >
    </n-card>
    <n-card v-if="pid" title="导出项目">
      <n-flex vertical size="large"
        ><n-text
          >加密文件需要单独设置口令。JSON 包含版本历史，Markdown
          只包含有效长期记忆。后两种文件均为明文。</n-text
        >
        <n-flex
          ><n-button type="primary" @click="mode = 'export'">导出加密文件</n-button
          ><n-button @click="plain(false)">导出 JSON</n-button
          ><n-button @click="plain(true)">导出 Markdown</n-button></n-flex
        ></n-flex
      >
    </n-card>
    <n-card title="导入与恢复">
      <n-flex vertical size="large"
        ><n-text
          >加密文件与 JSON 只恢复到新项目，不继承授权和共享关系。Markdown
          会作为内部候选导入当前项目。</n-text
        >
        <n-upload
          :accept="pid ? '.nmk,.json,.md' : '.nmk,.json'"
          :default-upload="false"
          :show-file-list="false"
          @change="upload"
          ><n-button>选择本地文件</n-button></n-upload
        >
      </n-flex>
    </n-card>
  </n-flex>
  <n-modal
    :show="!!mode"
    class="modal"
    preset="card"
    :title="mode === 'export' ? '导出加密文件' : mode === 'md' ? '导入待确认' : '恢复为新项目'"
    @close="clear"
    @esc="clear"
  >
    <n-flex vertical size="large">
      <n-input v-if="!['md', 'export'].includes(mode)" v-model:value="name" placeholder="新项目名称" />
      <n-alert v-if="mode === 'md'">导入的内容将逐条等待本人确认。</n-alert>
      <n-input
        v-if="['nmk', 'export'].includes(mode)"
        v-model:value="pass"
        type="password"
        placeholder="备份口令，至少 12 位"
      />
      <n-input
        v-if="mode === 'export'"
        v-model:value="second"
        type="password"
        placeholder="再次输入口令"
      />
      <n-flex justify="end"
        ><n-button @click="clear">取消</n-button
        ><n-button type="primary" :loading="busy" @click="submit">确认</n-button></n-flex
      >
    </n-flex>
  </n-modal>
</template>
