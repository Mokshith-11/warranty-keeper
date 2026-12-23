interface ClaudeHost {
  use(name: 'downloads'): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null>
}
const host = (globalThis as { claude?: ClaudeHost }).claude

/** True in the copy that runs inside Claude, where downloads go through the host page. */
export const isTrialCopy = !!host

export async function saveFile(filename: string, data: Blob): Promise<void> {
  if (host) {
    const downloads = await host.use('downloads')
    if (!downloads) throw new Error('Saving files isn’t available in this trial copy.')
    await downloads.save({ filename, data })
    return
  }
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export const fileName = (text: string, ext: string) =>
  `${text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'bill'}.${ext}`
