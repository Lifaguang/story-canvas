import { useState, useEffect, useRef, useCallback } from 'react'
import { useStore } from '../store'
import { DocEditor, ChatPanel } from './SidePanel'
import { api } from '../api'
import { useReactFlow, MarkerType } from 'reactflow'
import { FileText, MessageSquare, ClipboardList, ClipboardPaste, Sparkles } from 'lucide-react'
import AiImageGenMenuButton from './AiImageGenMenuButton'
import AiImageEditor from './AiImageEditor'
import { getStoredRatio, getRatioConfig } from '../utils/imageGen'
import { readClipboardText, writeClipboardText } from '../utils/clipboard'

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
  const isMouseDownOnMaskRef = useRef(false)

  // ── 自定义右键菜单状态机 ──
  const [menu, setMenu] = useState<{ x: number; y: number; selectedText?: string } | null>(null)
  const { setNodes, setEdges } = useReactFlow()

  // 监听 Esc 键退出弹窗 & 点击任意处关闭自定义右键菜单
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menu) {
          setMenu(null)
        } else if (isOpen) {
          closeModal()
        }
      }
    }
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest('.context-menu')) {
        setMenu(null)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mousedown', handleGlobalClick)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mousedown', handleGlobalClick)
    }
  }, [isOpen, closeModal, menu])

  useEffect(() => {
    if (isOpen && !isInitialized.current) {
      const targetWidth = modalNode.type === 'ai_image' || modalNode.type === 'ai_video' ? 1740 : 900
      const defaultWidth = Math.min(targetWidth, window.innerWidth - 48)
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
  }, [isOpen, modalNode.type])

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
    let selectedText = window.getSelection()?.toString().trim() || ''
    const activeEl = document.activeElement as HTMLTextAreaElement | HTMLInputElement
    if (!selectedText && activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
      selectedText = (activeEl.value || '').slice(activeEl.selectionStart || 0, activeEl.selectionEnd || 0).trim()
    }
    setMenu({ x: e.clientX, y: e.clientY, selectedText: selectedText || undefined })
  }

  // 执行纯文本复制
  const handleCustomCopy = async () => {
    const selectedText = window.getSelection()?.toString()
    if (selectedText) {
      await writeClipboardText(selectedText)
    }
    setMenu(null)
  }

  // 执行纯文本粘贴，并完美同步底层 React 状态流
  const handleCustomPaste = async () => {
    if (modalNode.type !== 'doc' && modalNode.type !== 'ai_image') return
    try {
      const text = await readClipboardText()
      const activeEl = document.activeElement as HTMLTextAreaElement | HTMLInputElement
      
      if (activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
        const start = activeEl.selectionStart || 0
        const end = activeEl.selectionEnd || 0
        const val = activeEl.value
        const nextVal = val.slice(0, start) + text + val.slice(end)

        const proto = activeEl.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
        if (setter) {
          setter.call(activeEl, nextVal)
        } else {
          activeEl.value = nextVal
        }
        
        activeEl.selectionStart = activeEl.selectionEnd = start + text.length
        // 派发原生与 React 兼容的 input 事件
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

    const edgeId = `e-${modalNode.nodeId}-${newId}-${Date.now()}`
    const edgeType = 'inherit'
    const edgeNote = '从正文片段创建'

    setEdges((eds) => eds.concat({
      id: edgeId,
      source: modalNode.nodeId!,
      target: newId,
      data: { edgeType, note: edgeNote },
      style: { stroke: 'var(--edge-inherit)', strokeWidth: 2 },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16, height: 16,
        color: 'var(--edge-inherit)',
      },
      label: edgeNote,
      labelStyle: { fill: 'var(--text-muted)', fontSize: 11, fontFamily: 'DM Mono' },
      labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.9 },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 3,
    }))

    api.createNode({
      id: newId, type: 'document', x: newX, y: newY,
      width: 250, height: 100, title: nodeTitle, data: '{}',
      collapsed: false, group_id: '',
    }).then(() => {
      api.createDoc({ node_id: newId, title: nodeTitle, content: text, html: '' }).catch(() => {})
      api.createEdge({
        id: edgeId,
        source: modalNode.nodeId!,
        target: newId,
        type: edgeType,
        note: edgeNote,
      }).catch(() => {})
    }).catch(() => {})
  }, [modalNode.nodeId, menu?.selectedText, setNodes, setEdges])

  const isCreatingImageRef = useRef(false)
  // ── 从选中文本创建配图节点 ──
  const handleCreateImageFromMenu = useCallback(async (chosenRatio?: string) => {
    if (isCreatingImageRef.current || !modalNode.nodeId || !menu?.selectedText) return
    isCreatingImageRef.current = true
    try {
      const text = menu.selectedText
      setMenu(null)
      window.getSelection()?.removeAllRanges()

      const targetRatio = chosenRatio || getStoredRatio()
      const ratioCfg = getRatioConfig(targetRatio)

      let parentX = 400, parentY = 200, parentW = 250
      try {
        const canvas = await api.getCanvas()
        const parent = canvas.nodes.find((n: any) => n.id === modalNode.nodeId)
        if (parent) { parentX = parent.x; parentY = parent.y; parentW = parent.width || 250 }
      } catch {}

      const newId = 'ai_img-' + Date.now()
      const newX = parentX + parentW + 120
      const newY = parentY + Math.random() * 80 - 40
      const snippet = text.slice(0, 6).replace(/\n/g, ' ')
      const nodeTitle = '配图：' + snippet + (text.length > 6 ? '...' : '')
      const nodeDataObj = {
        prompt: text,
        autoGen: true,
        aspect_ratio: targetRatio,
        title: nodeTitle,
      }

      setNodes((nds) => nds.concat({
        id: newId, type: 'ai_image', position: { x: newX, y: newY },
        data: nodeDataObj,
        style: { width: ratioCfg.nodeWidth, height: ratioCfg.nodeHeight }
      }))

      const edgeId = `e-${modalNode.nodeId}-${newId}-${Date.now()}`
      const edgeType = 'reference'
      const edgeNote = '划选生成配图'

      setEdges((eds) => eds.concat({
        id: edgeId,
        source: modalNode.nodeId!,
        target: newId,
        data: { edgeType, note: edgeNote },
        style: { stroke: 'var(--edge-reference)', strokeWidth: 2 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16, height: 16,
          color: 'var(--edge-reference)',
        },
        label: edgeNote,
        labelStyle: { fill: 'var(--text-muted)', fontSize: 11, fontFamily: 'DM Mono' },
        labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.9 },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 3,
      }))

      // 落库时存 autoGen: false，只有当前挂载实例执行生图
      api.createNode({
        id: newId, type: 'ai_image', x: newX, y: newY,
        width: ratioCfg.nodeWidth, height: ratioCfg.nodeHeight, title: nodeTitle, data: JSON.stringify({ ...nodeDataObj, autoGen: false }),
        collapsed: false, group_id: '',
      }).then(() => {
        api.createEdge({
          id: edgeId,
          source: modalNode.nodeId!,
          target: newId,
          type: edgeType,
          note: edgeNote,
        }).catch(() => {})
      }).catch(() => {})
    } finally {
      setTimeout(() => { isCreatingImageRef.current = false }, 1000)
    }
  }, [modalNode.nodeId, menu?.selectedText, setNodes, setEdges])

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
      onMouseDown={(e) => {
        // 只有鼠标按下的目标就是遮罩层本身时，才标记可能要关闭
        isMouseDownOnMaskRef.current = (e.target === e.currentTarget)
      }}
      onClick={(e) => {
        // 必须按下的起点和松开的终点都是遮罩本身，才触发关闭！
        // 如果是从弹窗内部框选文本划出窗外松开鼠标，绝不误关闭弹窗
        if (isMouseDownOnMaskRef.current && e.target === e.currentTarget) {
          closeModal()
        }
        isMouseDownOnMaskRef.current = false
      }}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) {
          isMouseDownOnMaskRef.current = false
        }
        e.stopPropagation()
      }} 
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
          {(modalNode.type === 'ai_image' || modalNode.type === 'ai_video') && modalNode.nodeId && (
            <AiImageEditor nodeId={modalNode.nodeId} mediaMode={modalNode.type === 'ai_video' ? 'video' : 'image'} />
          )}
        </div>
      </div>

      {/* ── 极简自定义交互右键菜单 ── */}
      {menu && (() => {
        const hasExtra = Boolean(menu.selectedText && menu.selectedText.length >= 2)
        const menuH = hasExtra ? 168 : 86
        const menuW = 150
        const pad = 12
        let top = menu.y + 2
        let left = menu.x + 4

        if (top + menuH > window.innerHeight - pad) {
          top = menu.y - menuH - 4
        }
        if (left + menuW > window.innerWidth - pad) {
          left = menu.x - menuW - 4
        }
        top = Math.max(pad, Math.min(top, window.innerHeight - menuH - pad))
        left = Math.max(pad, Math.min(left, window.innerWidth - menuW - pad))

        return (
          <div
            key={`${menu.x}_${menu.y}`}
            className="context-menu bubble-menu"
            style={{
              position: 'fixed',
              top: `${top}px`,
              left: `${left}px`,
              zIndex: 10000,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              className="bubble-capsule-island copy"
              onClick={handleCustomCopy}
            >
              <ClipboardList size={15} />
              <span>复制</span>
            </button>
            <button
              className={`bubble-capsule-island paste ${modalNode.type !== 'doc' && modalNode.type !== 'ai_image' && modalNode.type !== 'ai_video' ? 'disabled' : ''}`}
              onClick={modalNode.type === 'doc' || modalNode.type === 'ai_image' || modalNode.type === 'ai_video' ? handleCustomPaste : undefined}
              disabled={modalNode.type !== 'doc' && modalNode.type !== 'ai_image' && modalNode.type !== 'ai_video'}
              title={modalNode.type === 'doc' || modalNode.type === 'ai_image' || modalNode.type === 'ai_video' ? '粘贴' : '当前节点类型不可粘贴'}
            >
              <ClipboardPaste size={15} />
              <span>粘贴</span>
            </button>
            {hasExtra && (
              <>
                <button
                  className="bubble-capsule-island doc"
                  onClick={handleCreateChildFromMenu}
                >
                  <FileText size={15} />
                  <span>创建子节点</span>
                </button>
                <AiImageGenMenuButton onGenerate={(ratio) => handleCreateImageFromMenu(ratio)} />
              </>
            )}
          </div>
        )
      })()}
    </div>
  )
}