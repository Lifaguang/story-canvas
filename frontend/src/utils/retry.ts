export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export const isBusyLikeError = (err: any) => {
  const msg = String(err?.message || err || '').toLowerCase()
  return msg.includes('database is locked') || msg.includes('sqlite_busy') || msg.includes('busy')
}

export const retryWrite = async <T,>(fn: () => Promise<T>, maxRetries = 5): Promise<T> => {
  let lastErr: any
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (!isBusyLikeError(err) || i === maxRetries - 1) break
      await sleep(80 * (i + 1))
    }
  }
  throw lastErr
}
