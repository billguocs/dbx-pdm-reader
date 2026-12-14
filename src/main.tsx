import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import App from './App.tsx'
import './styles.css'

import { initialize } from './dbx.ts'

const root = createRoot(document.getElementById('root')!)
initialize().then(() => root.render(<App />)).catch(() => root.render(<p>DBX 工作台初始化失败，请重新打开插件。</p>))
