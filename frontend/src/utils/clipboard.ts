/**
 * 跨平台安全读取系统剪贴板纯文本
 * 优先级：
 * 1. Wails 原生桌面 Runtime Clipboard (在 Linux WebKitGTK / Windows WebView2 桌面环境下无需权限弹窗，100% 成功)
 * 2. 现代 Web API navigator.clipboard.readText()
 */
export async function readClipboardText(): Promise<string> {
  // 1. 优先尝试 Wails 原生桌面 Runtime (直接读取系统 X11/Wayland/Win32 剪贴板)
  try {
    if (typeof (window as any).runtime?.ClipboardGetText === 'function') {
      const text = await (window as any).runtime.ClipboardGetText()
      if (typeof text === 'string' && text.length > 0) {
        return text
      }
    }
  } catch (err) {
    console.warn('[Clipboard] Wails ClipboardGetText failed:', err)
  }

  // 2. 尝试标准 Web API
  try {
    if (navigator.clipboard?.readText) {
      const text = await navigator.clipboard.readText()
      if (typeof text === 'string' && text.length > 0) {
        return text
      }
    }
  } catch (err) {
    console.warn('[Clipboard] navigator.clipboard.readText failed:', err)
  }

  return ''
}

/**
 * 跨平台安全写入系统剪贴板纯文本
 */
export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    if (typeof (window as any).runtime?.ClipboardSetText === 'function') {
      const ok = await (window as any).runtime.ClipboardSetText(text)
      if (ok) return true
    }
  } catch {}

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {}

  return false
}
