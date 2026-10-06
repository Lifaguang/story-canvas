import { useState, useEffect, useRef, useCallback } from 'react'
import { useStore } from '../store'
import { DocEditor, ChatPanel } from './SidePanel'
import { api } from '../api'
import { useReactFlow } from 'reactflow'
import { FileText, MessageSquare } from 'lucide-react'

export default function NodeModal() {
  const { modalNode, closeModal } = useStore()
  const isOpen = modalNode.type !== null

  const modalRef = useRef<HTMLDivElement>(null)

  const minWidth = 450
  const minHeight = 350
  const [bounds, setBounds] = useState({ left: 0, top: 0, width: 900, height: 600 })
  const isInitialized = useRef(false)

  const resizingRef = useRef<'nw' | 'se' | null>(null)
  const [isResizingState, setIsResizingState] = useState(false)
  
  const resizeStart = useRef({ x: 0, y: 0, left: 0, top: 0, width: 0, height: 0 })
  const currentBoundsRef = useRef({ left: 0, top: 0, width: 900, height: 600 })
  const rafId = useRef<number | null>(null)

  // ── 自定义右键菜单状态机 ──
  const [menu, setMenu] = useState<{ x: number; y: number; selectedText?: string } | null>(null)
  const { setNodes } = useReactFlow()

  // 监听 Esc 键退出弹窗 & 点击任意处关闭自定义右键菜单
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        closeModal()
      }
    }
    const handleGlobalClick = () => {
      setMenu(null)
    }
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('click', handleGlobalClick)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('click', handleGlobalClick)
    }
  }, [isOpen, closeModal])

  useEffect(() => {
    if (isOpen && !isInitialized.current) {
      const defaultWidth = 900
      const defaultHeight = window.innerHeight * 0.82
      const initialBounds = {
        left: Math.max(20, (window.innerWidth - defaultWidth) / 2),
        top: Math.max(40, (window.innerHeight - defaultHeight) / 2),
        width: defaultWidth,
        height: defaultHeight,
      }
      setBounds(initialBounds)
      currentBoundsRef.current = initialBounds
      isInitialized.current = true
    } else if (!isOpen) {
      isInitialized.current = false
    }
  }, [isOpen])

  useEffect(() => {
    currentBoundsRef.current = bounds
  }, [bounds])

  const onResizeStart = (e: React.PointerEvent, dir: 'nw' | 'se') => {
    if (e.button !== 0) return
    e.stopPropagation()
    
    resizingRef.current = dir
    setIsResizingState(true)
    setMenu(null) // 缩放时关闭右键菜单

    resizeStart.current = {
      x: e.clientX,
      y: e.clientY,
      left: currentBoundsRef.current.left,
      top: currentBoundsRef.current.top,
      width: currentBoundsRef.current.width,
      height: currentBoundsRef.current.height,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onResizeMove = (e: React.PointerEvent) => {
    if (!resizingRef.current) return
    e.stopPropagation()

    if (rafId.current === null) {
      rafId.current = requestAnimationFrame(() => {
        rafId.current = null
        const dir = resizingRef.current
        if (!dir || !modalRef.current) return

        const deltaX = e.clientX - resizeStart.current.x
        const deltaY = e.clientY - resizeStart.current.y

        let nextLeft = resizeStart.current.left
        let nextTop = resizeStart.current.top
        let nextWidth = resizeStart.current.width
        let nextHeight = resizeStart.current.height

        if (dir === 'nw') {
          nextWidth = Math.max(minWidth, resizeStart.current.width - deltaX)
          nextHeight = Math.max(minHeight, resizeStart.current.height - deltaY)
          nextLeft = resizeStart.current.left + (resizeStart.current.width - nextWidth)
          nextTop = resizeStart.current.top + (resizeStart.current.height - nextHeight)
        } else if (dir === 'se') {
          nextWidth = Math.max(minWidth, resizeStart.current.width + deltaX)
          nextHeight = Math.max(minHeight, resizeStart.current.height + deltaY)
        }

        currentBoundsRef.current = { left: nextLeft, top: nextTop, width: nextWidth, height: nextHeight }

        modalRef.current.style.left = `${nextLeft}px`
        modalRef.current.style.top = `${nextTop}px`
        modalRef.current.style.width = `${nextWidth}px`
        modalRef.current.style.height = `${nextHeight}px`
      })
    }
  }

  const onResizeEnd = (e: React.PointerEvent) => {
    if (!resizingRef.current) return
    e.stopPropagation()
    
    resizingRef.current = null
    setIsResizingState(false)
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)

    if (rafId.current !== null) {
      cancelAnimationFrame(rafId.current)
      rafId.current = null
    }
    setBounds({ ...currentBoundsRef.current })
  }

  // ── 窗口拖拽移动（无标题栏时仍可在顶部区域按住平移浮窗） ──
  const isDraggingRef = useRef(false)
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, left: 0, top: 0 })

  const onWindowDragStart = (e: React.PointerEvent) => {
    if (e.button !== 0 || isResizingState) return
    const target = e.target as HTMLElement
    // 忽略按钮、输入框、下拉框、富文本等交互控件
    if (target.closest('button, input, textarea, select, a, .context-menu, [contenteditable="true"]')) {
      return
    }
    // 仅在浮窗顶部 48px 区域内按住触发窗口移动
    const rect = modalRef.current?.getBoundingClientRect()
    if (!rect || e.clientY - rect.top > 48) return

    isDraggingRef.current = true
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      left: currentBoundsRef.current.left,
      top: currentBoundsRef.current.top,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onWindowDragMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !modalRef.current) return
    const dx = e.clientX - dragStartRef.current.mouseX
    const dy = e.clientY - dragStartRef.current.mouseY
    const nextLeft = dragStartRef.current.left + dx
    const nextTop = dragStartRef.current.top + dy
    currentBoundsRef.current.left = nextLeft
    currentBoundsRef.current.top = nextTop
    modalRef.current.style.left = `${nextLeft}px`
    modalRef.current.style.top = `${nextTop}px`
  }

  const onWindowDragEnd = (e: React.PointerEvent) => {
    if (!isDraggingRef.current) return
    isDraggingRef.current = false
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {}
    setBounds({ ...currentBoundsRef.current })
  }

  // ── 拦截并调出自定义右键菜单 ──
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const selectedText = window.getSelection()?.toString().trim() || ''
    setMenu({ x: e.clientX, y: e.clientY, selectedText: selectedText || undefined })
  }

  // 执行纯文本复制
  const handleCustomCopy = async () => {
    const selectedText = window.getSelection()?.toString()
    if (selectedText) {
      await navigator.clipboard.writeText(selectedText)
    }
    setMenu(null)
  }

  // 执行纯文本粘贴，并完美同步底层 React 状态流
  const handleCustomPaste = async () => {
    if (modalNode.type !== 'doc') return
    try {
      const text = await navigator.clipboard.readText()
      const activeEl = document.activeElement as HTMLTextAreaElement | HTMLInputElement
      
      if (activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
        const start = activeEl.selectionStart || 0
        const end = activeEl.selectionEnd || 0
        const val = activeEl.value
        
        activeEl.value = val.slice(0, start) + text + val.slice(end)
        activeEl.selectionStart = activeEl.selectionEnd = start + text.length
        
        // 派发电核心 Input 事件，强行让绑定的 onChange 定时落库逻辑感知到变动
        activeEl.dispatchEvent(new Event('input', { bubbles: true }))
      }
    } catch (err) {
      console.error('无法读取剪贴板数据:', err)
    }
    setMenu(null)
  }

  // ── 从选中文本创建子节点 ──
  const handleCreateChildFromMenu = useCallback(async () => {
    if (!modalNode.nodeId || !menu?.selectedText) return
    const text = menu.selectedText
    setMenu(null)
    window.getSelection()?.removeAllRanges()

    let parentX = 400, parentY = 200, parentW = 250
    try {
      const canvas = await api.getCanvas()
      const parent = canvas.nodes.find((n: any) => n.id === modalNode.nodeId)
      if (parent) { parentX = parent.x; parentY = parent.y; parentW = parent.width || 250 }
    } catch {}

    const newId = 'doc-' + Date.now()
    const newX = parentX + parentW + 120
    const newY = parentY + Math.random() * 80 - 40
    const snippet = text.slice(0, 5).replace(/\n/g, ' ')
    const nodeTitle = '片段：' + snippet + (text.length > 15 ? '...' : '')

    setNodes((nds) => nds.concat({
      id: newId, type: 'document', position: { x: newX, y: newY },
      data: { title: nodeTitle, collapsed: false, group_id: '' },
      style: { width: 250, height: 100 }
    }))

    api.createNode({
      id: newId, type: 'document', x: newX, y: newY,
      width: 250, height: 100, title: nodeTitle, data: '{}',
      collapsed: false, group_id: '',
    }).then(() => {
      api.createDoc({ node_id: newId, title: nodeTitle, content: text, html: '' }).catch(() => {})
    }).catch(() => {})
  }, [modalNode.nodeId, menu?.selectedText, setNodes])

 if (!isOpen) return null

  return (
    <div 
      style={{
        position: 'fixed',
        top: 0, left: 0, width: '100vw', height: '100vh',
        backgroundColor: 'var(--mini-mask)', // 👈 统一使用主题遮罩
        backdropFilter: 'blur(4px)',
        zIndex: 9999,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeModal()
        }
      }}
      onPointerDown={(e) => e.stopPropagation()} 
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {/* ... style 标签原样保留 ... */}
      <style>{`
        .modal-content-wrapper { container-type: inline-size; container-name: modal; }
        .modal-content-wrapper .doc-textarea, .modal-content-wrapper .md-content, .modal-content-wrapper .chat-msg-content, .modal-content-wrapper .chat-input { font-size: var(--font-size-base) !important; }
        .modal-content-wrapper .md-h1 { font-size: calc(var(--font-size-base) + 6px) !important; }
        .modal-content-wrapper .md-h2 { font-size: calc(var(--font-size-base) + 4px) !important; }
        .modal-content-wrapper .md-h3 { font-size: calc(var(--font-size-base) + 2px) !important; }
        .modal-content-wrapper .panel-close { display: none !important; }
      `}</style>

      <div 
        ref={modalRef}
        style={{
          position: 'absolute',
          left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px`,
          backgroundColor: 'var(--surface)', // 👈 跟随主题主色
          border: isResizingState ? '1px solid var(--accent)' : '1px solid var(--border)', // 👈 跟随主题边框
          borderRadius: '12px',
          display: 'flex', flexDirection: 'column',
          boxShadow: '0 20px 50px var(--shadow)',
          overflow: 'hidden', willChange: 'width, height, left, top', contain: 'layout size paint',
          transition: isResizingState ? 'none' : 'border 0.2s',
          color: 'var(--text)', // 👈 保证字体可见
        }}
        onPointerDown={onWindowDragStart}
        onPointerMove={onWindowDragMove}
        onPointerUp={onWindowDragEnd}
        onContextMenu={handleContextMenu}
      >
        {/* ... resize 的 div 保留 ... */}
        <div onPointerDown={(e) => onResizeStart(e, 'nw')} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} style={{ position: 'absolute', top: 0, left: 0, width: 24, height: 24, cursor: 'nwse-resize', zIndex: 10 }} />
        <div onPointerDown={(e) => onResizeStart(e, 'se')} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} style={{ position: 'absolute', bottom: 0, right: 0, width: 24, height: 24, cursor: 'nwse-resize', zIndex: 10 }} />

        {/* ── 右上角极简悬浮关闭按钮（隐藏原本冗余的 42px 独立窗口顶栏） ── */}
        <button
          style={{
            position: 'absolute',
            top: '8px',
            right: '12px',
            width: '26px',
            height: '26px',
            borderRadius: '50%',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            color: 'var(--text-muted)',
            fontSize: '18px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'all 0.15s ease',
            zIndex: 40,
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
          }}
          onClick={closeModal}
          onMouseOver={(e) => {
            e.currentTarget.style.color = 'var(--danger)'
            e.currentTarget.style.borderColor = 'var(--danger)'
            e.currentTarget.style.transform = 'scale(1.08)'
          }}
          onMouseOut={(e) => {
            e.currentTarget.style.color = 'var(--text-muted)'
            e.currentTarget.style.borderColor = 'var(--border)'
            e.currentTarget.style.transform = 'scale(1)'
          }}
          title="关闭 (Esc)"
        >
          ×
        </button>

        {/* ... Modal Content 区域（获得全量垂直净空间） ... */}
        <div className="modal-content-wrapper" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', pointerEvents: isResizingState ? 'none' : 'auto', userSelect: isResizingState ? 'none' : 'auto' }}>
          {modalNode.type === 'doc' && modalNode.nodeId && <DocEditor nodeId={modalNode.nodeId} />}
          {modalNode.type === 'chat' && modalNode.nodeId && <ChatPanel nodeId={modalNode.nodeId} />}
        </div>
      </div>

      {/* ── 极简自定义交互右键菜单 ── */}
      {menu && (
        <div
          style={{
            position: 'fixed', top: `${menu.y}px`, left: `${menu.x}px`,
            backgroundColor: 'var(--surface-2)', // 👈 跟随主题
            border: '1px solid var(--border)',
            borderRadius: '6px', padding: '4px 0', zIndex: 10000,
            boxShadow: '0 6px 16px var(--shadow)',
            width: '150px', userSelect: 'none'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            onClick={handleCustomCopy}
            style={{ padding: '6px 16px', cursor: 'pointer', color: 'var(--text)', fontSize: '13px', transition: 'background 0.15s' }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--surface-3)')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            复制
          </div>
          <div
            onClick={modalNode.type === 'doc' ? handleCustomPaste : undefined}
            style={{ padding: '6px 16px', cursor: modalNode.type === 'doc' ? 'pointer' : 'not-allowed', color: modalNode.type === 'doc' ? 'var(--text)' : 'var(--text-dim)', fontSize: '13px', transition: 'background 0.15s' }}
            onMouseEnter={(e) => { if (modalNode.type === 'doc') e.currentTarget.style.backgroundColor = 'var(--surface-3)' }}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            粘贴
          </div>
          {menu.selectedText && menu.selectedText.length >= 2 && (
            <div
              onClick={handleCreateChildFromMenu}
              style={{ padding: '6px 16px', cursor: 'pointer', color: 'var(--accent)', fontSize: '13px', transition: 'background 0.15s' }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--surface-3)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            >
              <FileText size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />创建子节点
            </div>
          )}
        </div>
      )}
    </div>
  )
}