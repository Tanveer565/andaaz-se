import { useEffect, useState } from 'react'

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
    <main>
      <h1>Andaaz Se</h1>
      <p role="status">Server: {status}</p>
    </main>
  )
}
