import { mount } from 'svelte'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource-variable/montserrat'
import '@fontsource-variable/cormorant-garamond/wght-italic.css'
import './app.css'
import App from './App.svelte'

const app = mount(App, {
  target: document.getElementById('app')!,
})

if ('__TAURI_INTERNALS__' in window) {
  import('@tauri-apps/plugin-updater')
    .then(({ check }) => check())
    .then((update) => update?.downloadAndInstall())
    .catch(() => {})
}

export default app
