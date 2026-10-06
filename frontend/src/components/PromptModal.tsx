import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Brain, ClipboardList, Save, Rocket, Trash2, Wand2 } from 'lucide-react'

interface PresetItem {
  id: string
  name: string
  content: string
}

interface PromptModalProps {
  isOpen: boolean
  onClose: () => void
  nodeId: string
  currentPrompt: string
  onSave: (val: string) => void
}

export default function PromptModal({ isOpen, onClose, nodeId, currentPrompt, onSave }: PromptModalProps) {
  const [promptInput, setPromptInput] = useState('')
  const [presets, setPresets] = useState<PresetItem[]>([])
  const [showPresets, setShowPresets] = useState(false)

  // ── 自定义预设命名弹窗状态机 ──
  const [isNamingOpen, setIsNamingOpen] = useState(false)
  const [presetNameInput, setPresetNameInput] = useState('')

  // ── 自由缩放与绝对空间记忆状态机 ──
  const modalRef = useRef<HTMLDivElement>(null)
  const minWidth = 450
  const minHeight = 380
  const [bounds, setBounds] = useState({ left: 0, top: 0, width: 540, height: 480 })
  const isInitialized = useRef(false)

  const resizingRef = useRef<'nw' | 'se' | null>(null)
  const [isResizingState, setIsResizingState] = useState(false)
  
  const resizeStart = useRef({ x: 0, y: 0, left: 0, top: 0, width: 0, height: 0 })
  const currentBoundsRef = useRef({ left: 0, top: 0, width: 540, height: 480 })
  const rafId = useRef<number | null>(null)

  // 1. 监听打开状态：提取全量大小与绝对位置记忆，若无历史则兜底居中
  useEffect(() => {
    if (isOpen) {
      setPromptInput(currentPrompt || '')
      setShowPresets(false)
      setIsNamingOpen(false)
      setPresetNameInput('')
      
      try {
        const localData = localStorage.getItem('story_canvas_prompt_presets')
        setPresets(localData ? JSON.parse(localData) : [])
      } catch {
        setPresets([])
      }

      // 计算标准的几何居中像素作为首次降落兜底
      const defaultWidth = 540
      const defaultHeight = 520
      const defaultLeft = Math.max(0, (window.innerWidth - defaultWidth) / 2)
      const defaultTop = Math.max(0, (window.innerHeight - defaultHeight) / 2)

      let finalBounds = { left: defaultLeft, top: defaultTop, width: defaultWidth, height: defaultHeight }

      try {
        const savedBounds = localStorage.getItem('story_canvas_prompt_modal_bounds')
        if (savedBounds) {
          const parsed = JSON.parse(savedBounds)
          const w = parsed.width || defaultWidth
          const h = parsed.height || defaultHeight
          
          // 🛡️ 绝对地址读取 + 边界溢出防御：确保记住的位置不会因为屏幕意外缩小而飞到视口外面
          const l = parsed.left !== undefined ? Math.min(Math.max(0, parsed.left), window.innerWidth - w) : defaultLeft
          const t = parsed.top !== undefined ? Math.min(Math.max(0, parsed.top), window.innerHeight - h) : defaultTop
          
          finalBounds = { left: l, top: t, width: w, height: h }
        }
      } catch {}

      setBounds(finalBounds)
      currentBoundsRef.current = finalBounds
      isInitialized.current = true
    } else {
      isInitialized.current = false
    }
  }, [isOpen, currentPrompt])

  // 2. 🌟 窗口雷达升级：仅做边界溢出隐性防御，绝对尊重用户的绝对地址，不再强行居中
  useEffect(() => {
    if (!isOpen) return

    const handleWindowResize = () => {
      setBounds(prev => {
        // 当网页缩放或分辨率剧变时，保持尺寸，只在快要卡出视口时进行温柔的边缘往回稍一稍
        const nextLeft = Math.min(Math.max(0, prev.left), window.innerWidth - prev.width)
        const nextTop = Math.min(Math.max(0, prev.top), window.innerHeight - prev.height)
        
        const nextBounds = {
          left: nextLeft,
          top: nextTop,
          width: prev.width,
          height: prev.height
        }
        currentBoundsRef.current = nextBounds
        return nextBounds
      })
    }

    window.addEventListener('resize', handleWindowResize)
    return () => window.removeEventListener('resize', handleWindowResize)
  }, [isOpen])

  useEffect(() => {
    if (!resizingRef.current) {
      currentBoundsRef.current = bounds
    }
  }, [bounds])

  if (!isOpen) return null

  // ── 硬件加速自由缩放核心捕获 ──
  const onResizeStart = (e: React.PointerEvent, dir: 'nw' | 'se') => {
    if (e.button !== 0) return
    e.stopPropagation()
    resizingRef.current = dir
    setIsResizingState(true)
    resizeStart.current = {
      x: e.clientX, y: e.clientY,
      left: currentBoundsRef.current.left, top: currentBoundsRef.current.top,
      width: currentBoundsRef.current.width, height: currentBoundsRef.current.height,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onResizeMove = (e: React.PointerEvent) => {
    if (!resizingRef.current) return
    if (rafId.current === null) {
      rafId.current = requestAnimationFrame(() => {
        rafId.current = null
        const dir = resizingRef.current
        if (!dir || !modalRef.current) return
        const deltaX = e.clientX - resizeStart.current.x
        const deltaY = e.clientY - resizeStart.current.y
        let { left, top, width, height } = resizeStart.current
        if (dir === 'nw') {
          width = Math.max(minWidth, width - deltaX)
          height = Math.max(minHeight, height - deltaY)
          left = resizeStart.current.left + (resizeStart.current.width - width)
          top = resizeStart.current.top + (resizeStart.current.height - height)
        } else {
          width = Math.max(minWidth, width + deltaX)
          height = Math.max(minHeight, height + deltaY)
        }
        currentBoundsRef.current = { left, top, width, height }
        modalRef.current.style.left = `${left}px`
        modalRef.current.style.top = `${top}px`
        modalRef.current.style.width = `${width}px`
        modalRef.current.style.height = `${height}px`
      })
    }
  }

  const onResizeEnd = (e: React.PointerEvent) => {
    if (!resizingRef.current) return
    resizingRef.current = null
    setIsResizingState(false)
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    
    // 🛡️ 松手时全量持久化快照：完美锁死绝对物理坐标（left/top/width/height）
    const finalBounds = { ...currentBoundsRef.current }
    setBounds(finalBounds)
    localStorage.setItem('story_canvas_prompt_modal_bounds', JSON.stringify(finalBounds))
  }

  // 触发自定义命名窗口开关
  const handleOpenNamingModal = () => {
    if (!promptInput.trim()) return
    if (presets.length >= 15) {
      alert('军火库已满（上限 15 条），请先删除不常用的预设槽位！')
      return
    }
    setPresetNameInput('')
    setIsNamingOpen(true)
  }

  // 确认持久化新预设槽位
  const handleConfirmSavePreset = () => {
    if (!presetNameInput.trim()) return
    const newPreset = {
      id: `preset-${Date.now()}`,
      name: presetNameInput.trim(),
      content: promptInput.trim()
    }
    const updated = [...presets, newPreset]
    setPresets(updated)
    localStorage.setItem('story_canvas_prompt_presets', JSON.stringify(updated))
    setIsNamingOpen(false)
    setPresetNameInput('')
  }

  const handleDeletePreset = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const updated = presets.filter(p => p.id !== id)
    setPresets(updated)
    localStorage.setItem('story_canvas_prompt_presets', JSON.stringify(updated))
  }

  return createPortal(
    <div 
      style={{
        position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',
        backgroundColor: 'var(--mini-mask)', backdropFilter: 'blur(4px)',
        zIndex: 100003
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <style>{`
        /* 容器查询自适应引擎 (Container Queries) 与满载填充设计 */
        .pm-cabin {
          position: absolute;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 20px;
          box-shadow: 0 20px 50px var(--shadow);
          color: var(--text);
          display: flex;
          flex-direction: column;
          gap: 14px;
          overflow: hidden;
          will-change: width, height, left, top;
          
          container-type: inline-size;
          container-name: promptmodal;
        }

        /* 🤖 满载流体响应 */
        @container promptmodal (min-width: 1px) {
          .pm-title { font-size: max(14px, 2.3cqi) !important; }
          .pm-textarea { font-size: max(13px, 2.1cqi) !important; }
          .pm-weapon-row { font-size: max(13px, 2.1cqi) !important; }
          .pm-btn-base { font-size: max(12px, 1.8cqi) !important; }
          .pm-label { font-size: max(11px, 1.7cqi) !important; }
        }

        .pm-btn-base {
          padding: 6px 14px;
          border: 1px solid var(--border);
          background: var(--surface-2);
          color: var(--text-muted);
          font-family: var(--font-mono);
          border-radius: 6px;
          cursor: pointer;
          transition: background-color 0.1s linear, border-color 0.1s linear, color 0.1s linear;
          display: inline-flex; align-items: center; justify-content: center;
          user-select: none; outline: none;
        }
        .pm-btn-base:hover { border-color: var(--accent-dim); color: var(--text); background: var(--surface-3); }
        .pm-btn-base:active { background-color: var(--border); }

        .pm-btn-accent { background: var(--accent) !important; color: var(--text-on-accent) !important; font-weight: 500; border-color: var(--accent-dim) !important; }
        .pm-btn-accent:hover { background: var(--accent-dim) !important; color: var(--text-on-accent) !important; }

        .pm-weapon-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 7px 14px;
          border-bottom: 1px solid var(--border);
          cursor: pointer;
          color: var(--text);
          background-color: transparent;
          transition: background-color 0.1s linear;
          user-select: none;
        }
        .pm-weapon-row:hover { background-color: var(--surface-3); }
        .pm-weapon-row:active { background-color: var(--border); }
        .pm-weapon-row:last-child { border-bottom: none; }

        .pm-delete-btn {
          border-color: var(--danger) !important;
          color: var(--danger) !important;
          background: transparent !important;
          transition: background-color 0.1s linear, color 0.1s linear !important;
        }
        .pm-delete-btn:hover { background-color: var(--danger) !important; color: var(--text-on-accent) !important; }
        .pm-delete-btn:active { background-color: rgba(196, 92, 79, 0.7) !important; }

        .pm-full-width-wrapper {
          width: 100%;
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .pm-textarea-container {
          display: flex;
          flex-direction: column;
          gap: 6px;
          flex: 1;
          min-height: 0;
          width: 100%;
        }
        .pm-textarea {
          width: 100%; 
          flex: 1; 
          background: var(--bg); 
          border: 1px solid var(--border);
          color: var(--text); 
          padding: 12px; 
          border-radius: 6px;
          resize: none; 
          line-height: 1.6; 
          font-family: var(--font-mono); 
          outline: none;
        }
      `}</style>

      <div 
        ref={modalRef}
        className="pm-cabin"
        style={{
          left: `${bounds.left}px`, top: `${bounds.top}px`,
          width: `${bounds.width}px`, height: `${bounds.height}px`,
          border: isResizingState ? '1px solid var(--accent)' : '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 缩放把手 */}
        <div onPointerDown={(e) => onResizeStart(e, 'nw')} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} style={{ position: 'absolute', top: 0, left: 0, width: 20, height: 20, cursor: 'nwse-resize', zIndex: 10 }} />
        <div onPointerDown={(e) => onResizeStart(e, 'se')} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} style={{ position: 'absolute', bottom: 0, right: 0, width: 20, height: 20, cursor: 'nwse-resize', zIndex: 10 }} />

        {/* 顶栏标题 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0, width: '100%' }}>
          <strong className="pm-title" style={{ color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '6px' }}><Brain size={16} style={{ marginRight: '2px' }} />画布大脑 · 系统提示词军火库</strong>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '22px' }}>×</button>
        </div>

        {/* 满载拉伸工具栏 */}
        <div className="pm-full-width-wrapper" style={{ flexShrink: 0 }}>
          <button onClick={() => setShowPresets(!showPresets)} className="pm-btn-base" style={showPresets ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--surface-3)' } : {}}>
            <ClipboardList size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />预设武器库 ({presets.length}/15) {showPresets ? '▲' : '▼'}
          </button>
          <button onClick={handleOpenNamingModal} disabled={!promptInput.trim() || presets.length >= 15} className="pm-btn-base pm-btn-dashed" style={{ borderStyle: 'dashed', opacity: promptInput.trim() ? 1 : 0.4 }}>
            <Save size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />保存为预设
          </button>
        </div>

        {/* 预设列表显示区 */}
        {showPresets && (
          <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: '6px', maxHeight: '210px', overflowY: 'auto', flexShrink: 0, width: '100%' }}>
            {presets.length === 0 ? (
              <div style={{ padding: '15px', fontSize: '12px', color: 'var(--text-dim)', textAlign: 'center', fontStyle: 'italic' }}>武器库尚无存货</div>
            ) : (
              presets.map(p => (
                <div 
                  key={p.id} 
                  className="pm-weapon-row"
                  onClick={() => { setPromptInput(p.content); setShowPresets(false); }}
                >
                  <span style={{ fontWeight: 500, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><Rocket size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />{p.name}</span>
                  <button 
                    onClick={(e) => handleDeletePreset(p.id, e)}
                    className="pm-btn-base pm-delete-btn"
                    style={{ padding: '3px 8px', fontSize: '11px' }}
                  >
                    <Trash2 size={12} style={{ marginRight: '2px', verticalAlign: 'middle' }} />删除
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {/* 核心文本正文 */}
        <div className="pm-textarea-container">
          <span className="pm-label" style={{ color: 'var(--text-muted)' }}>系统提示词正文：</span>
          <textarea
            className="pm-textarea"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder="在此设定 AI 的文风、角色或输出逻辑..."
          />
        </div>

        {/* 底部功能栏 */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexShrink: 0, borderTop: '1px solid var(--border)', paddingTop: '12px', width: '100%' }}>
          <button onClick={onClose} className="pm-btn-base">取消</button>
          <button onClick={() => { onSave(promptInput); onClose(); }} className="pm-btn-base pm-btn-accent">保存</button>
        </div>

        {/* 自定义预设命名弹窗 */}
        {isNamingOpen && (
          <div style={{
            position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
            backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(3px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10
          }}>
            <div style={{
              width: '82%', background: 'var(--surface-2)', border: '1px solid var(--border)',
              borderRadius: '8px', padding: '16px', boxShadow: '0 10px 30px var(--shadow)',
              display: 'flex', flexDirection: 'column', gap: '12px'
            }}>
              <div style={{ fontSize: '12px', fontWeight: 'bold', color: 'var(--accent)' }}>
                <Wand2 size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />填装新武器槽 · 请输入预设代号
              </div>
              <input 
                type="text" 
                value={presetNameInput}
                onChange={(e) => setPresetNameInput(e.target.value)}
                placeholder="例如：赛博分镜精修、冷酷动作对白..."
                style={{
                  width: '100%', padding: '6px 10px', background: 'var(--bg)', 
                  border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text)',
                  fontFamily: 'var(--font-mono)', fontSize: '12px', outline: 'none'
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && presetNameInput.trim()) {
                    handleConfirmSavePreset();
                  }
                }}
                autoFocus
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button 
                  onClick={() => setIsNamingOpen(false)} 
                  className="pm-btn-base"
                  style={{ padding: '4px 12px', fontSize: '11px' }}
                >
                  取消
                </button>
                <button 
                  onClick={handleConfirmSavePreset}
                  disabled={!presetNameInput.trim()}
                  className="pm-btn-base pm-btn-accent"
                  style={{ padding: '4px 16px', fontSize: '11px', opacity: presetNameInput.trim() ? 1 : 0.5 }}
                >
                  确定
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>,
    document.body
  )
}