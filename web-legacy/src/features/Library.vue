<script setup lang="ts">
import { computed, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import { NCard, NDrawer as Drawer, NDrawerContent, useDialog, useMessage } from 'naive-ui'
import {
  SearchOutline,
  AddOutline,
  CreateOutline,
  EllipsisHorizontal,
  ArrowForwardOutline,
} from '@vicons/ionicons5'
import {
  call,
  items,
  wide,
  busy,
  date,
  page,
  kinds,
  focusId,
  grants,
  jump,
  refresh,
  run,
  active,
  canRead,
  route,
  layers,
  projectOptions,
  pid,
  status,
  type Item,
} from '../shared/workspace'
import { features, icon } from '../shared/registry'
import Editor from '../shared/Editor.vue'
type Info = { targets: string[]; conflicts: Item[]; duplicate?: string; related: Item[] }
const dialog = useDialog(),
  msg = useMessage()
const search = ref(''),
  found = shallowRef<Item[]>(),
  selected = ref(focusId.value)
const tab = ref('any'),
  open = ref(!!focusId.value),
  panel = ref(''),
  editor = ref(false),
  editing = ref(false),
  continueTask = ref(false)
const info = shallowRef<Info>(),
  history = shallowRef<Item[]>([]),
  targets = ref<string[]>([]),
  otherId = ref<string>(),
  extract = ref('')
focusId.value = ''
const hand = page.value === 'handoff',
  pending = page.value === 'pending'
const heading = features[page.value].label
const rows = computed(() =>
  (found.value ?? items.value).filter((r) => {
    if (page.value === 'archive') return r.expired || r.state === 'superseded'
    if (r.expired) return false
    if (hand || pending) return r.state === page.value
    return (
      r.state === 'active' &&
      (page.value === 'all' || r.kind === page.value) &&
      (tab.value === 'any' || r.visibility === tab.value)
    )
  })
)
const current = computed(() => rows.value.find((i) => i.id === selected.value) ?? rows.value[0])
const pageSize = 24
const pageIndex = computed(
  () =>
    Math.floor(
      Math.max(
        0,
        rows.value.findIndex((r) => r.id === current.value?.id)
      ) / pageSize
    ) + 1
)
const shown = computed(() =>
  rows.value.slice((pageIndex.value - 1) * pageSize, pageIndex.value * pageSize)
)
function choosePage(index: number) {
  const first = rows.value[(index - 1) * pageSize]
  if (first) selected.value = first.id
}
const previousHandoff = computed(
  () =>
    current.value?.kind === 'handoff' &&
    items.value.find((i) => i.taskId === current.value?.taskId)?.id !== current.value?.id
)
const more = computed(() => {
  const r = current.value
  if (!r) return []
  const editable = r.state !== 'superseded'
  const opts = [{ label: '版本历史', key: 'history' }]
  if (editable && r.state === 'handoff') opts.push({ label: '续写交接', key: 'continue' })
  if (r.state === 'active' && !r.expired) {
    opts.push({ label: '合并记忆', key: 'merge' })
    if (['personal', 'series'].includes(r.layer)) opts.push({ label: '跨项目共享', key: 'share' })
  }
  opts.push({ label: r.state === 'pending' ? '拒绝候选' : '删除记忆', key: 'forget' })
  return opts
})
const visible = computed(() =>
  grants.value.filter(
    (g) =>
      active(g) && canRead(g) && (g.trust === 'internal' || current.value?.visibility === 'external')
  )
)
let timer: number,
  seq = 0
watch([search, items], () => {
  clearTimeout(timer)
  const rev = ++seq
  if (!search.value.trim()) {
    found.value = undefined
    return
  }
  timer = window.setTimeout(async () => {
    try {
      const result = await call<Item[]>('memory.search', { query: search.value })
      if (seq === rev) found.value = result
    } catch (e) {
      if (seq === rev) msg.error((e as Error).message)
    }
  }, 180)
})
onBeforeUnmount(() => {
  seq++
  clearTimeout(timer)
})
watch(
  current,
  async (row, _, cancel) => {
    info.value = undefined
    if (!row) return
    let stale = false
    cancel(() => (stale = true))
    const details = await call<Info>('memory.inspect', { id: row.id })
    if (!stale) info.value = details
  },
  { immediate: true }
)
watch(focusId, (id) => {
  if (id) {
    search.value = ''
    tab.value = 'any'
    selected.value = id
    open.value = true
    focusId.value = ''
  }
})
function edit(mode: string) {
  editing.value = mode === 'edit'
  continueTask.value = mode === 'continue'
  editor.value = true
}
function saved(row: Item) {
  search.value = ''
  tab.value = 'any'
  selected.value = row.id
  open.value = true
  if (!editing.value) jump(row.id)
}
async function change(op: string, data: object = {}, row = current.value) {
  if (!row) return
  await run(async () => {
    const result = await call<Item>('memory.' + op, { ...data, id: row.id, version: row.version })
    panel.value = ''
    open.value = false
    await refresh()
    msg.success('操作已完成')
    if (['confirm', 'replace', 'restore'].includes(op)) jump(result.id)
  })
}
function confirmAction(op: string, title: string, content: string, extra: object = {}) {
  const row = current.value
  dialog.warning({
    title,
    content,
    positiveText: '确认',
    negativeText: '取消',
    onPositiveClick: async () => {
      await change(op, extra, row)
    },
  })
}
async function menu(key: string) {
  const row = current.value!
  if (key === 'forget')
    return confirmAction(key, '删除这条记录？', '正文、共享与全部版本会一起删除。已生成的备份不受影响。')
  if (key === 'continue') return edit(key)
  if (key === 'history') history.value = await call<Item[]>('memory.history', { id: row.id })
  if (key === 'share') {
    const data = await call<Info>('memory.inspect', { id: row.id })
    targets.value = [...data.targets]
  }
  otherId.value = undefined
  panel.value = key
}
const otherOptions = computed(() =>
  items.value.filter((r) => r.id !== current.value?.id && r.state === 'active' && !r.expired)
)
async function submit() {
  if (panel.value === 'extract') {
    await run(async () => {
      const out = await call<{ created: { id: string }[]; skipped: number }>('memory.extract', {
        text: extract.value,
      })
      panel.value = ''
      extract.value = ''
      await refresh()
      msg.info('新增 ' + out.created.length + ' 条候选，跳过 ' + out.skipped + ' 条重复')
      if (out.created.length) jump(out.created[0].id)
    })
  } else if (panel.value === 'share') await change('share', { targets: targets.value })
  else if (panel.value === 'merge') {
    const other = otherOptions.value.find((r) => r.id === otherId.value)
    if (other) await change('merge', { otherId: other.id, otherVersion: other.version })
  }
}
function selectRow(row: Item) {
  selected.value = row.id
  open.value = true
}
</script>
<template>
  <n-flex align="center" justify="space-between">
    <n-flex align="center"
      ><n-h2 class="title">{{ heading }}</n-h2
      ><n-tag round :bordered="false">{{ rows.length }}</n-tag></n-flex
    >
    <n-flex>
      <n-button v-if="wide" @click="page = 'codex'">首轮预览</n-button>
      <n-button v-if="pending" type="primary" @click="panel = 'extract'">提炼候选</n-button>
      <n-button
        v-else-if="page !== 'archive'"
        type="primary"
        :render-icon="icon(AddOutline)"
        @click="edit('new')"
        >{{ hand ? '新增交接' : '新增记忆' }}</n-button
      >
    </n-flex>
  </n-flex>
  <n-grid class="stack" :cols="wide ? 12 : 1" :x-gap="18">
    <n-gi :span="wide ? 5 : 1">
      <n-card :content-style="{ padding: '16px' }">
        <n-input v-model:value="search" placeholder="搜索标题、正文或相关概念" clearable
          ><template #prefix><n-icon :component="SearchOutline" /></template
        ></n-input>
        <n-tabs
          v-if="!hand && !pending && page !== 'archive'"
          v-model:value="tab"
          size="small"
          justify-content="space-evenly"
        >
          <n-tab name="any">全部</n-tab><n-tab name="internal">仅内部</n-tab
          ><n-tab name="external">可对外</n-tab>
        </n-tabs>
        <n-scrollbar
          :key="pageIndex"
          :style="wide ? 'max-height:calc(100vh - 285px)' : ''"
          class="records"
        >
          <n-empty
            v-if="!rows.length"
            style="padding: 45px 0"
            :description="search ? '没有匹配记录' : pending ? '没有待确认的候选' : '当前范围暂无记忆'"
          />
          <n-list v-else>
            <n-list-item
              v-for="row in shown"
              :key="row.id"
              :class="{ chosen: wide && row.id === current?.id }"
              role="button"
              tabindex="0"
              @click="selectRow(row)"
              @keyup.enter="selectRow(row)"
            >
              <n-thing :title="row.title"
                ><template #description>
                  <n-ellipsis :line-clamp="2" :tooltip="false">{{ row.content }}</n-ellipsis>
                </template>
                <n-flex align="center" justify="space-between">
                  <n-tag
                    size="small"
                    :bordered="false"
                    :type="
                      row.kind === 'profile' ? 'success' : row.kind === 'experience' ? 'info' : 'primary'
                    "
                    >{{ page === 'archive' ? status(row) : kinds[row.kind] }}</n-tag
                  >
                  <n-text depth="3" class="small">{{ date(row.updatedAt).slice(5) }}</n-text>
                </n-flex></n-thing
              >
            </n-list-item>
          </n-list>
        </n-scrollbar>
        <n-pagination
          v-if="rows.length > pageSize"
          :page="pageIndex"
          :page-size="pageSize"
          :item-count="rows.length"
          simple
          class="stack"
          @update:page="choosePage"
        />
      </n-card>
    </n-gi>
    <n-gi v-if="current" :span="wide ? 7 : 1">
      <component
        :is="wide ? 'div' : Drawer"
        v-bind="wide ? {} : { show: open, width: '100%' }"
        @update:show="open = $event"
      >
        <component :is="wide ? NCard : NDrawerContent" :closable="!wide" @close="open = false">
          <template #header
            ><n-flex justify="space-between" align="center"
              ><n-tag size="small" :bordered="false" type="primary">{{ kinds[current.kind] }}</n-tag>
              <n-flex align="center">
                <n-button
                  v-if="current.state !== 'superseded'"
                  :render-icon="icon(CreateOutline)"
                  quaternary
                  @click="edit('edit')"
                  >编辑</n-button
                >
                <n-dropdown :options="more" trigger="click" @select="menu"
                  ><n-button aria-label="更多操作" quaternary :render-icon="icon(EllipsisHorizontal)"
                /></n-dropdown> </n-flex></n-flex
          ></template>
          <n-h2 class="title">{{ current.title }}</n-h2>
          <n-flex class="meta" align="center" size="small">
            <n-text depth="3"
              >{{ layers[current.layer] }}层 · v{{ current.version }} ·
              {{ date(current.updatedAt) }}</n-text
            >
            <n-tag
              :bordered="false"
              size="small"
              :type="current.visibility === 'external' ? 'success' : 'default'"
              >{{ current.visibility === 'external' ? '允许外部读取' : '仅内部' }}</n-tag
            >
          </n-flex>
          <n-p class="text">{{ current.content }}</n-p>
          <n-flex v-if="pending" vertical>
            <n-alert v-if="info?.duplicate" type="warning"
              >存在相同正文。<n-button text @click="jump(info.duplicate)">查看原记录</n-button></n-alert
            >
            <n-alert
              v-for="other in info?.conflicts"
              :key="other.id"
              type="warning"
              :title="'同名记录 · v' + other.version"
            >
              <n-p>{{ other.content }}</n-p>
              <n-button
                v-if="otherOptions.some((r) => r.id === other.id)"
                size="small"
                @click="
                  confirmAction(
                    'replace',
                    '更新原记录？',
                    '保留旧版本，并采用两条记录中较严格的可见范围和有效期。',
                    { otherId: other.id, otherVersion: other.version }
                  )
                "
                >更新原记录</n-button
              >
            </n-alert>
            <n-flex
              ><n-button type="primary" :loading="busy" @click="change('confirm')">{{
                info?.conflicts.length ? '保留两条' : '确认长期保存'
              }}</n-button
              ><n-button @click="menu('forget')">拒绝候选</n-button></n-flex
            >
          </n-flex>
          <n-divider />
          <n-descriptions
            :column="1"
            label-placement="left"
            :label-style="{ color: '#81869b', width: '84px' }"
          >
            <n-descriptions-item label="记录来源">{{ current.source }}</n-descriptions-item>
            <n-descriptions-item label="有效期限">{{ date(current.expiresAt) }}</n-descriptions-item>
            <n-descriptions-item label="记录状态"
              >{{ status(current) }} ·
              <n-button text type="primary" @click="menu('history')"
                >版本历史</n-button
              ></n-descriptions-item
            >
          </n-descriptions>
          <template v-if="!current.expired && ['active', 'handoff'].includes(current.state)">
            <n-divider />
            <n-flex justify="space-between"
              ><n-text strong>授权范围</n-text
              ><n-button text type="primary" @click="page = 'grants'">管理授权</n-button></n-flex
            >
            <n-alert v-if="previousHandoff" type="info">已有更新的交接，本条不再提供给模型。</n-alert>
            <n-flex v-else class="meta"
              ><n-tag v-for="g in visible" :key="g.id" :bordered="false">{{ route(g) }}</n-tag
              ><n-text depth="3" v-if="!visible.length">当前没有可读取此内容的授权。</n-text></n-flex
            >
            <n-button
              v-if="['personal', 'series'].includes(current.layer)"
              size="small"
              @click="menu('share')"
              >跨项目共享 · {{ info?.targets.length || 0 }}</n-button
            >
            <n-button v-if="hand" size="small" @click="edit('continue')">续写交接</n-button>
          </template>
          <template v-if="info?.related.length"
            ><n-divider /><n-flex vertical align="start"
              ><n-text strong>关联记忆</n-text>
              <n-button
                v-for="r in info.related"
                :key="r.id"
                text
                type="primary"
                icon-placement="right"
                :render-icon="icon(ArrowForwardOutline)"
                @click="jump(r.id)"
                >{{ r.title }}</n-button
              ></n-flex
            ></template
          >
        </component>
      </component>
    </n-gi>
    <n-gi v-else-if="wide" span="7"
      ><n-card><n-empty style="padding: 80px 0" description="选择一条记忆查看详情" /></n-card
    ></n-gi>
  </n-grid>
  <Editor
    v-if="editor"
    :item="editing ? current : undefined"
    :title="continueTask ? current?.title : undefined"
    :task-id="continueTask ? current?.taskId : undefined"
    :kind="kinds[page] ? page : 'project'"
    @saved="saved"
    @close="editor = false"
  />
  <n-modal
    :show="!!panel"
    preset="card"
    class="modal"
    :title="
      (
        { share: '跨项目共享', history: '版本历史', extract: '提炼候选', merge: '合并记忆' } as Record<
          string,
          string
        >
      )[panel]
    "
    @close="panel = ''"
    @esc="panel = ''"
    @mask-click="panel = ''"
  >
    <n-flex vertical size="large">
      <template v-if="panel === 'share'"
        ><n-text>仅共享当前版本。修改正文后需要重新授权。</n-text>
        <n-select
          v-model:value="targets"
          multiple
          clearable
          :options="projectOptions.filter((p) => p.value !== pid)"
          placeholder="选择项目，清空可撤销全部共享"
      /></template>
      <template v-if="panel === 'extract'"
        ><n-text>本机提取明确的偏好、决定、经验和下一步。提交后逐条确认。</n-text
        ><n-input type="textarea" v-model:value="extract" :rows="8" placeholder="粘贴要整理的文字"
      /></template>
      <template v-if="panel === 'merge'"
        ><n-text>合并后保留较严格的可见范围和较早的到期时间，来源记录归档。</n-text>
        <n-select
          v-model:value="otherId"
          filterable
          placeholder="选择另一条记忆"
          :options="
            otherOptions.map((i) => ({ label: i.title + ' · ' + i.content.slice(0, 28), value: i.id }))
          "
      /></template>
      <n-timeline v-if="panel === 'history'"
        ><n-timeline-item
          v-for="v in history.slice().reverse()"
          :key="v.version"
          :title="'v' + v.version + ' · ' + v.action"
          :time="date(v.updatedAt)"
        >
          <n-text strong>{{ v.title }}</n-text><n-p class="text">{{ v.content }}</n-p>
          <n-button
            v-if="current && v.version !== current.version && current.state !== 'superseded'"
            size="small"
            @click="
              confirmAction('restore', '恢复此版本？', '将正文恢复为所选版本，保留现有历史。', {
                targetVersion: v.version,
              })
            "
            >恢复此版本</n-button
          >
        </n-timeline-item></n-timeline
      >
      <n-flex v-else justify="end"
        ><n-button @click="panel = ''">取消</n-button
        ><n-button
          type="primary"
          :loading="busy"
          :disabled="panel === 'merge' && !otherId"
          @click="submit"
          >{{ panel === 'extract' ? '提炼' : '保存' }}</n-button
        ></n-flex
      >
    </n-flex>
  </n-modal>
</template>
<style>
.records {
  margin-top: 12px;
}
.records .n-list .n-list-item {
  cursor: pointer;
  border-radius: 9px;
  margin-top: 3px;
  padding: 14px;
  transition: background 0.15s;
}
.records .n-list .n-list-item:hover {
  background: #f7f7fc;
}
.records .n-list .n-list-item.chosen {
  background: #efedff;
  box-shadow: inset 3px 0 #6552d6;
}
.records .n-thing .n-thing-main .n-thing-header {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 5px;
}
.meta {
  margin: 12px 0 20px;
}
.small {
  font-size: 12px;
}
</style>
