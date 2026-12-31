import { createApp } from 'vue'
import { createDiscreteApi } from 'naive-ui'
import App from './App.vue'
import './layout.css'
const app = createApp(App)
const { message } = createDiscreteApi(['message'])
app.config.errorHandler = (error) =>
  message.error(error instanceof Error ? error.message : '操作失败，请重试')
app.mount('#app')
