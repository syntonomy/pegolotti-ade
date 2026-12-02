const parisDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' })

export function gptDispatchCivilDate(date: Date): string {
  return parisDay.format(date)
}
