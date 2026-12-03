import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import App from './App'
import LoginGate from './components/LoginGate'
import { initDatabase } from './data/repository'

registerSW({ immediate: true })

initDatabase().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <LoginGate>
        <App />
      </LoginGate>
    </StrictMode>,
  )
})
