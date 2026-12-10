import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@capra/theme/base.css'
import '@capra/core/styles.css'
import '@capra/icons/styles.css'
import { Toast } from '@capra/core'
import App from './App'
import { installThemeBridge, setHostTheme } from './host-theme'
import './App.css'

// First-paint guess only: the host points prefers-color-scheme at the Cribl theme. The
// CRIBL_APP_LAYOUT message arrives moments later and is the source of truth from then on.
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
document.body.classList.toggle('dark', prefersDark)
setHostTheme(prefersDark ? 'dark' : 'light')

installThemeBridge(setHostTheme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Toast.Provider />
    <App />
  </StrictMode>,
)
