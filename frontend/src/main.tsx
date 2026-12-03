import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { operationsWorkspace, OPERATIONS_WORKSPACE_PATH } from './lib/operationsWorkspace'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter basename={operationsWorkspace ? OPERATIONS_WORKSPACE_PATH : undefined}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
