import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'
import App from './App'

// set before first render so there's no light→dark flash on launch
const root = document.documentElement
root.dataset.theme = new URLSearchParams(location.search).get('theme') ?? undefined
window.api.onTheme((t) => (root.dataset.theme = t))

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
