import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { NaiveUiResolver } from 'unplugin-vue-components/resolvers'
export default defineConfig({
  plugins: [vue(), Components({ resolvers: [NaiveUiResolver()], dts: 'src/components.d.ts' })],
  build: {
    target: 'safari16',
    cssCodeSplit: false,
    rollupOptions: { output: { manualChunks: { vue: ['vue'] } } },
  },
})
