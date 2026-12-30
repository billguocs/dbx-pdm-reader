import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import App from './App.tsx'
import './styles.css'
import { host, initialize } from './dbx.ts'
import { restoreSession, type Session } from './session.ts'
import { locale, t, useLocale } from './i18n.ts'

const root = createRoot(document.getElementById('root')!)
const dark = window.matchMedia('(prefers-color-scheme: dark)')

let initial: Session | undefined
let restoreFailed = false

function render() {
  useLocale(host?.locale ?? navigator.language)
  const html = document.documentElement
  html.lang = locale
  html.dataset.dbxTheme = host?.theme?.appearance ?? (dark.matches ? 'dark' : 'light')
  document.title = 'PDM Reader · ' + t('数据模型查看器')
  root.render(<App initial={initial} restoreFailed={restoreFailed} />)
  initial = undefined
}

initialize().then(async () => {
  try { initial = await restoreSession() } catch { restoreFailed = true }
  render()
  if (host) {
    // Desktop dispatches on document, the CLI dev host dispatches on window.
    document.addEventListener('dbx-plugin-env', render)
    window.addEventListener('dbx-plugin-env', render)
  } else {
    dark.addEventListener('change', render)
    window.addEventListener('languagechange', render)
  }
}).catch(() => {
  useLocale(host?.locale ?? navigator.language)
  root.render(<p>{t('DBX 工作台初始化失败，请重新打开插件。')}</p>)
})
