<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { zhCN, dateZhCN, NDrawer } from 'naive-ui'
import { AddOutline, MenuOutline, LogOutOutline, RefreshOutline } from '@vicons/ionicons5'
import {
  ws,
  project,
  pid,
  projectOptions,
  items,
  page,
  wide,
  bootstrap,
  busy,
  switchTo,
  call,
  refresh,
  reopen,
  login,
  logout,
  run,
  type Project,
} from './shared/workspace'
import { features, icon } from './shared/registry'
const open = ref(false),
  create = ref(false),
  name = ref(''),
  ticket = ref(''),
  ready = ref(false)
const desktop = window.niumarkDesktop
const theme = {
  common: {
    primaryColor: '#5947ce',
    primaryColorHover: '#6956df',
    primaryColorPressed: '#4332ae',
    primaryColorSuppl: '#6552d6',
    borderRadius: '8px',
    textColorBase: '#192039',
    fontFamily: '-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif',
  },
  Menu: { itemColorActive: '#ece9fc', itemColorActiveHover: '#e9e4fe', itemHeight: '39px' },
}
const menu = computed(() =>
  Object.entries(features).flatMap(([key, f]) => {
    const n =
      key === 'pending' ? items.value.filter((r) => r.state === 'pending' && !r.expired).length : 0
    const item = { key, label: n ? f.label + '   ' + n : f.label, icon: icon(f.icon) }
    return ['codex', 'grants'].includes(key)
      ? [{ type: 'divider' as const, key: 'before-' + key }, item]
      : [item]
  })
)
function navigate(key: string) {
  page.value = key
  open.value = false
}
async function add() {
  await run(async () => {
    const p = await call<Project>('project.create', { name: name.value })
    create.value = false
    name.value = ''
    open.value = false
    await bootstrap(p.id)
  })
}
async function exit() {
  try {
    await call('session.end')
  } finally {
    logout()
  }
}
onMounted(async () => {
  try {
    await bootstrap()
  } finally {
    ready.value = true
  }
})
</script>
<template>
  <n-config-provider :locale="zhCN" :date-locale="dateZhCN" :theme-overrides="theme">
    <n-global-style /><n-message-provider :max="1"
      ><n-dialog-provider>
        <n-layout v-if="ws" has-sider class="frame">
          <component
            :is="wide ? 'div' : NDrawer"
            v-bind="wide ? {} : { show: open, width: 256 }"
            @update:show="open = $event"
          >
            <n-layout-sider bordered :width="wide ? 224 : 256" :native-scrollbar="false" class="sidebar">
              <div class="brand" title="见微知著 · 长期记忆与知识复用">
                <img src="/mark.svg" width="36" alt="" /><strong>牛马知微</strong><span>NiuMark</span>
              </div>
              <n-flex vertical class="projects">
                <n-flex justify="space-between" align="center"
                  ><n-text depth="3">当前项目</n-text>
                  <n-button
                    quaternary
                    size="small"
                    :render-icon="icon(AddOutline)"
                    :disabled="busy"
                    @click="create = true"
                    >新建项目</n-button
                  ></n-flex
                >
                <n-select
                  :value="pid || null"
                  placeholder="选择项目"
                  filterable
                  :disabled="busy"
                  :options="projectOptions"
                  @update:value="
                    (id: string) => {
                      open = false
                      switchTo(id)
                    }
                  "
                />
              </n-flex>
              <n-menu
                :value="page"
                :disabled="busy"
                :options="menu"
                :indent="19"
                @update:value="navigate"
              />
              <n-flex class="identity" justify="space-between" align="center"
                ><n-text depth="3">{{ ws.user.name }} · 1.0</n-text
                ><n-button quaternary size="small" :render-icon="icon(LogOutOutline)" @click="exit"
                  >退出</n-button
                ></n-flex
              >
            </n-layout-sider>
          </component>
          <n-layout :native-scrollbar="false" class="work">
            <n-layout-header bordered
              ><n-flex align="center" justify="space-between" :wrap="false">
                <n-flex align="center" :wrap="false"
                  ><n-button
                    v-if="!wide"
                    :render-icon="icon(MenuOutline)"
                    aria-label="展开导航"
                    quaternary
                    @click="open = true"
                  />
                  <n-breadcrumb
                    ><n-breadcrumb-item>{{ project?.name || '牛马知微' }}</n-breadcrumb-item
                    ><n-breadcrumb-item>{{ features[page].label }}</n-breadcrumb-item></n-breadcrumb
                  ></n-flex
                >
                <n-flex align="center" :wrap="false"
                  ><n-button v-if="pid" size="small" quaternary tag="a" :href="'/review/?project=' + encodeURIComponent(pid)" :disabled="busy">记忆审阅</n-button>
                  <n-tag v-if="wide" size="small" :bordered="false" :type="ws.demo ? 'warning' : 'success'">{{
                    ws.demo ? '演示' : '本机加密'
                  }}</n-tag>
                  <n-button
                    quaternary
                    :render-icon="icon(RefreshOutline)"
                    :disabled="busy"
                    aria-label="刷新"
                    @click="refresh"
                /></n-flex> </n-flex
            ></n-layout-header>
            <main v-if="pid"><component :is="features[page].view" :key="pid + page" /></main>
            <n-result
              v-else
              title="创建第一个项目"
              description="按客户或工作范围分开存放记忆，每个项目独立授权。"
              class="welcome"
            >
              <template #icon><img src="/mark.svg" width="64" alt="" /></template>
              <template #footer
                ><n-flex justify="center"
                  ><n-button type="primary" @click="create = true">新建项目</n-button
                  ><n-button @click="page = 'backup'">恢复备份</n-button></n-flex
                ></template
              >
            </n-result>
            <main v-if="!pid && page === 'backup'"><component :is="features.backup.view" /></main>
          </n-layout>
        </n-layout>
        <n-card v-else-if="ready" title="牛马知微 · NiuMark" class="signin">
          <n-flex vertical
            ><n-text depth="3">管理会话已结束，请重新打开私密入口。</n-text>
            <n-button v-if="desktop" type="primary" @click="reopen">重新打开工作区</n-button>
            <template v-else
              ><n-input
                v-model:value="ticket"
                type="password"
                placeholder="私密链接或管理凭据"
              /><n-button type="primary" @click="login(ticket)">打开记忆中心</n-button></template
            ></n-flex
          >
        </n-card>
        <n-modal
          v-model:show="create"
          preset="dialog"
          title="新建项目"
          :show-icon="false"
          positive-text="创建项目"
          negative-text="取消"
          :loading="busy"
          @positive-click="add"
        >
          <n-input
            v-model:value="name"
            placeholder="输入客户或项目名称"
            :maxlength="64"
            @keyup.enter="add"
          />
        </n-modal> </n-dialog-provider
    ></n-message-provider>
  </n-config-provider>
</template>
