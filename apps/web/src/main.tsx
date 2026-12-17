import '@fontsource-variable/manrope'
import '@fontsource-variable/newsreader'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { installPerf } from './lib/perf'
import './styles/tokens.css'
import './styles/base.css'
import './styles/auth.css'
import './styles/app.css'
import './styles/overlays.css'
import './styles/redesign.css'
import './styles/features.css'
import './styles/workspace.css'

function applyInitialPreferences() {
  try {
    const savedTheme = localStorage.getItem('nexo.theme')
    const theme =
      savedTheme === 'light' || savedTheme === 'dark'
        ? savedTheme
        : window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
    document.documentElement.dataset.theme = theme
    const density = localStorage.getItem('nexo.density') === 'compact' ? 'compact' : 'comfortable'
    document.documentElement.dataset.density = density
  } catch {
    document.documentElement.dataset.theme = 'light'
    document.documentElement.dataset.density = 'comfortable'
  }
}

applyInitialPreferences()
installPerf()

const container = document.getElementById('root')
if (!container) throw new Error('No se encontró el contenedor principal de Nexo.')
createRoot(container).render(<App />)
