import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './api/client'
import { AuthProvider } from './app/AuthProvider'
import { AppShell } from './app/AppShell'
import { ToastProvider } from './design-system'
import { paper } from './design-system/paper'
import './style.css'
import './qa-layout.css'
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <ToastProvider>
        <div className="container-app">
          <AuthProvider>
            <AppShell />
          </AuthProvider>
        </div>
      </ToastProvider>
    </BrowserRouter>
  </QueryClientProvider>,
)
requestAnimationFrame(paper)
