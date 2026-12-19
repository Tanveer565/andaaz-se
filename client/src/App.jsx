import { useEffect, useState } from 'react'
import UploadForm from './components/UploadForm.jsx'
import kitchen from './kitchen.svg'
import './styles.css'

export default function App() {
  const [status, setStatus] = useState('Checking connection...')

  useEffect(() => {
    async function checkHealth() {
      try {
        const response = await fetch('/api/health')
        const data = await response.json()
        setStatus(response.ok && data.status === 'ok' ? 'Connected' : 'Unavailable')
      } catch {
        setStatus('Unavailable')
      }
    }

    checkHealth()
  }, [])

  return (
    <>
      <header>
        <div className="brand">
          <svg viewBox="0 0 44 44" width="42" aria-hidden="true">
            <path fill="currentColor" d="M2 21h40q-2 14-15 16v3H17v-3Q4 34 2 21"/>
            <path d="M14 16c4-5-5-6 0-11m8 11c5-6-5-8 1-14m7 14c4-5-4-6 1-10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>
          </svg>
          Andaaz Se
        </div>
        <span className="connection" role="status" data-state={status}>{status}</span>
      </header>
      <main>
        <section className="intro">
          <h1>Your video,<br/><em>your recipe.</em></h1>
          <p>Upload a cooking video in Hindi to see the ingredients, quantities and cooking steps in one place.</p>
          <img src={kitchen} alt="" />
        </section>
        <UploadForm />
      </main>
    </>
  )
}
