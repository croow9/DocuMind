import '@fontsource-variable/onest'
import '@fontsource-variable/literata'
import '@fontsource-variable/jetbrains-mono'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import './motion.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
)
