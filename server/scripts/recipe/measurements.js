const numbers = new Map(Object.entries({
  आधा: '0.5', आधी: '0.5', एक: '1', दो: '2', तीन: '3', चार: '4', पाँच: '5', पांच: '5',
  छह: '6', सात: '7', आठ: '8', नौ: '9', दस: '10', डेढ़: '1.5', ढाई: '2.5',
}))
const amount = [...numbers.keys(), '\\p{Nd}+(?:\\.\\p{Nd}+)?'].join('|')
const units = 'छोटी चम्मच|बड़ी चम्मच|चम्मच|कप|करछी|पैकेट|पिंच|ग्राम|किलो|मिलीलीटर|लीटर'
const vague = 'थोड़ा सा|थोड़ी सी|थोड़ा|थोड़ी|स्वादानुसार|टेस्ट के अकॉर्डिंग|चुटकी भर'
const preparation = 'बारीक कटा हुआ|बारीक कटी हुई|बारीक कटा|बारीक कटी|उबले हुए|उबला हुआ|कटा हुआ|कटी हुई'
// Match immediately before a name. Never carry a measure across another ingredient.
const prefix = new RegExp('(?:^|[\\s,।])((?:(लगभग|करीब)\\s+)?(?:(' + amount +
  ')(?:\\s+(' + units + '))?|(' + vague + '))(?:\\s+(?:' + preparation + '))?\\s+)$', 'u')

function numeric(value) {
  return numbers.get(value) ?? value.replace(/[०-९]/gu, digit => String(digit.charCodeAt(0) - 0x966))
}

function measurements(name, speech, conflicts) {
  const results = []
  for (const { id, description } of speech) {
    for (let i = description.indexOf(name); i >= 0; i = description.indexOf(name, i + name.length)) {
      if (/[\p{L}\p{M}\p{N}]/u.test(description.charAt(i + name.length))) continue
      const match = prefix.exec(description.slice(0, i))
      if (!match) continue
      const [, phrase, qualifier, count, unit, vague] = match
      const before = description.slice(0, i - phrase.length)
      if (/(?:^|\s)(?:साढ़े|पौने|से|या|एक|दो|तीन|चार|\p{N}+)\s+$/u.test(before)) continue
      const disputed = conflicts.some(c => c.speechId === id && c.spokenTerm === name)
      const approximate = qualifier || vague || unit === 'पिंच'
      results.push({
        evidenceId: id, quote: phrase + name,
        kind: disputed ? 'conflicting' : approximate ? 'approximate' : 'explicit',
        quantity: disputed || approximate ? null : numeric(count),
        unit: disputed || approximate ? null : unit ?? null,
      })
    }
  }
  return results
}

export function ingredientDetails(item, speech, conflicts) {
  const uses = measurements(item.name, speech, conflicts)
  if (item.quantity === null && item.unit !== null) throw new Error('Unit without quantity')
  if (item.quantity !== null && !uses.some(use =>
    item.evidenceIds.includes(use.evidenceId) && use.kind === 'explicit' &&
    numeric(item.quantity) === use.quantity && item.unit === use.unit)) {
    throw new Error('Unsupported measurement')
  }
  const single = uses.length === 1 ? uses[0] : null
  return {
    name: item.name, quantity: single?.quantity ?? null, unit: single?.unit ?? null,
    certainty: single?.kind === 'explicit' ? 'stated' : single?.kind ?? (uses.length ? 'multiple' : 'unknown'),
    measurements: uses,
    evidenceIds: [...new Set([...item.evidenceIds, ...uses.map(use => use.evidenceId)])],
  }
}

// Prefer matching actions over temporal proximity for adjacent, similar-sounding additions.
export function findConflicts(speech, frames) {
  const pairs = [['बटर', 'butter', 'batter'], ['बैटर', 'batter', 'butter']]
  const conflicts = []
  for (const [spokenTerm, spoken, visual] of pairs) {
    const matches = speech.filter(s => s.description.split(/[\s,।]+/u).includes(spokenTerm))
    for (const f of frames) {
      if (!new RegExp('\\b' + visual + '\\b', 'i').test(f.description)) continue
      const nearby = matches.filter(s => f.startSeconds >= s.startSeconds - 5 && f.startSeconds <= s.endSeconds + 5)
      const specific = nearby.filter(s => /ladle|spread/i.test(f.description) && /करछी|फैला/u.test(s.description))
      const candidates = specific.length ? specific : nearby.filter(s =>
        f.startSeconds >= s.startSeconds && f.startSeconds < s.endSeconds)
      for (const s of candidates) {
        let conflict = conflicts.find(c => c.speechId === s.id && c.spokenTerm === spokenTerm)
        if (!conflict) {
          conflict = { speechId: s.id, spokenTerm, frameIds: [],
            question: 'At ' + s.startSeconds + 's, speech suggests ' + spoken +
              ' and the images suggest ' + visual + '. Which was used?' }
          conflicts.push(conflict)
        }
        conflict.frameIds.push(f.id)
      }
    }
  }
  for (const conflict of conflicts) {
    const matching = frames.filter(f => conflict.frameIds.includes(f.id) && /ladle|spread/i.test(f.description))
    if (matching.length) conflict.frameIds = matching.map(f => f.id)
  }
  return conflicts
}
