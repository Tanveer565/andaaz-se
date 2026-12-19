import { createContext, useContext, useState } from 'react'

export const Corrections = createContext(null)

export default function Confirmation({ measurement, target, action }) {
  const { changes, setChanges } = useContext(Corrections)
  const key = JSON.stringify(target)
  const saved = changes[key]?.saved
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')

  function update(value, editing = false) {
    setChanges(previous => {
      const next = { ...previous }
      if (value || editing) next[key] = { saved: value, editing }
      else delete next[key]
      return next
    })
  }

  function edit() {
    update(saved, true)
    setDraft(saved ?? {
      mode: measurement ? 'numeric' : 'answer',
      quantity: measurement?.quantity ?? '',
      unit: measurement?.unit ?? '',
      text: '',
    })
    setError('')
  }

  function change(field, value) {
    setDraft({ ...draft, [field]: value })
    setError('')
  }

  function confirm(event) {
    event.preventDefault()
    if (draft.mode === 'numeric') {
      const quantity = String(draft.quantity).trim()
      const unit = draft.unit.trim()
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(quantity) ||
          !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
        return setError('Enter a positive number, such as 0.5 or 2.')
      }
      if (!unit) return setError('Enter a unit.')
      update({ ...target, mode: 'numeric', quantity, unit, text: '' })
    } else {
      const text = draft.text.trim()
      if (!text) return setError(measurement ? 'Enter a description.' : 'Enter an answer.')
      if (measurement && !/\p{L}/u.test(text)) {
        return setError('Use words to describe the amount, or choose Number and unit.')
      }
      update({ ...target, mode: draft.mode, text, quantity: '', unit: '' })
    }
    setDraft(null)
  }

  return (
    <div className="confirmation" lang="en" role="group" aria-label={measurement ?
      target.ingredient + ', addition ' + target.addition : target.question}>
      {saved && <p className="confirmed" role="status">
        <strong>User confirmed</strong> · {saved.mode === 'numeric' ?
          saved.quantity + ' ' + saved.unit : saved.text}
      </p>}
      {draft ? (
        <form onSubmit={confirm}>
          {measurement && <label>Amount type
            <select value={draft.mode} onChange={e => change('mode', e.target.value)}>
              <option value="numeric">Number and unit</option>
              <option value="description">Descriptive amount</option>
            </select>
          </label>}
          {draft.mode === 'numeric' ? (
            <>
              <label>Quantity
                <input inputMode="decimal" value={draft.quantity}
                  onChange={e => change('quantity', e.target.value)} />
              </label>
              <label>Unit
                <input value={draft.unit} onChange={e => change('unit', e.target.value)} />
              </label>
            </>
          ) : (
            <label>{measurement ? 'Description' : 'Your answer'}
              <input value={draft.text} placeholder={measurement ? 'e.g. to taste' : undefined}
                onChange={e => change('text', e.target.value)} />
            </label>
          )}
          {error && <p role="alert" className="error">{error}</p>}
          <button type="submit">Confirm</button>
          <button type="button" onClick={() => { update(saved); setDraft(null) }}>Cancel</button>
        </form>
      ) : (
        <>
          <button type="button" onClick={edit}>
            {saved ? 'Edit' : action ?? 'Answer'}
          </button>
          {saved && <button type="button" onClick={() => update(null)}>Undo</button>}
        </>
      )}
    </div>
  )
}
