import { useState, useEffect } from 'react'
import { Minus, Square, Copy, X } from 'lucide-react'

export function minimizeWindow() {
  try {
    if ((window as any).runtime?.WindowMinimise) {
      ;(window as any).runtime.WindowMinimise()
    }
  } catch (e) {
    console.error('Failed to minimize window:', e)
  }
}

export function toggleMaximizeWindow() {
  try {
    if ((window as any).runtime?.WindowToggleMaximise) {
      ;(window as any).runtime.WindowToggleMaximise()
    }
  } catch (e) {
    console.error('Failed to toggle maximize window:', e)
  }
}

export function closeWindow() {
  try {
    if ((window as any).runtime?.Quit) {
      ;(window as any).runtime.Quit()
    }
  } catch (e) {
    console.error('Failed to close window:', e)
  }
}

export default function WindowControls() {
  const [isMaximized, setIsMaximized] = useState(false)

  useEffect(() => {
    const updateMaxState = async () => {
      try {
        let isMax = false
        if ((window as any).runtime?.WindowIsMaximised) {
          isMax = Boolean(await (window as any).runtime.WindowIsMaximised())
        } else if (window.innerWidth >= window.screen.availWidth && window.innerHeight >= window.screen.availHeight) {
          isMax = true
        }
        setIsMaximized(isMax)
        document.documentElement.setAttribute('data-wails-maximized', isMax ? 'true' : 'false')
      } catch {}
    }

    updateMaxState()
    window.addEventListener('resize', updateMaxState)
    return () => window.removeEventListener('resize', updateMaxState)
  }, [])

  const handleToggle = () => {
    toggleMaximizeWindow()
    setTimeout(async () => {
      try {
        let isMax = false
        if ((window as any).runtime?.WindowIsMaximised) {
          isMax = Boolean(await (window as any).runtime.WindowIsMaximised())
        } else if (window.innerWidth >= window.screen.availWidth && window.innerHeight >= window.screen.availHeight) {
          isMax = true
        }
        setIsMaximized(isMax)
        document.documentElement.setAttribute('data-wails-maximized', isMax ? 'true' : 'false')
      } catch {}
    }, 120)
  }

  return (
    <div
      className="window-controls-bar"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: '100%',
        marginLeft: '4px',
        // 关键：确保窗口操作按钮不可拖拽，以响应点击
        ['WebkitAppRegion' as any]: 'no-drag',
        ['--wails-draggable' as any]: 'no-drag',
        userSelect: 'none',
      }}
    >
      <button
        type="button"
        className="win-ctrl-btn minimize"
        onClick={minimizeWindow}
        title="最小化"
        aria-label="最小化窗口"
      >
        <Minus size={13} strokeWidth={2.2} />
      </button>

      <button
        type="button"
        className="win-ctrl-btn maximize"
        onClick={handleToggle}
        title={isMaximized ? '还原' : '最大化'}
        aria-label={isMaximized ? '向下还原' : '最大化窗口'}
      >
        {isMaximized ? (
          <Copy size={11} strokeWidth={2.2} />
        ) : (
          <Square size={11} strokeWidth={2.2} />
        )}
      </button>

      <button
        type="button"
        className="win-ctrl-btn close"
        onClick={closeWindow}
        title="关闭"
        aria-label="关闭窗口"
      >
        <X size={14} strokeWidth={2.2} />
      </button>
    </div>
  )
}
