import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import './styles/dark-mode.css'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { registerServiceWorker } from './pwa/registerSW.js'

registerServiceWorker()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
