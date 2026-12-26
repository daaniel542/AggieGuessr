import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Home } from './screens/Home'
import './styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')

createRoot(root).render(
  <StrictMode>
    <Home />
  </StrictMode>,
)
