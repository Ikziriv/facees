import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte()],
  build: {
    // Three.js + GLTFLoader ship as one lazy chunk (~660 kB) that only loads when
    // a mask preset activates — the warning threshold tracks that known size.
    chunkSizeWarningLimit: 700,
  },
})
