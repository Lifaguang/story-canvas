import { useState, useRef, useEffect, useLayoutEffect, memo } from 'react'
import { Sparkles, ChevronDown, Check } from 'lucide-react'
import { IMAGE_RATIO_OPTIONS, getStoredRatio, setStoredRatio, getRatioConfig } from '../utils/imageGen'

interface Props {
  onGenerate: (ratio: string) => void
  disabled?: boolean
}

export default memo(function AiImageGenMenuButton({ onGenerate, disabled }: Props) {
  const [currentRatio, setCurrentRatio] = useState<string>(getStoredRatio())
  const [open, setOpen] = useState(false)
  const [flipUp, setFlipUp] = useState(false)
  const [flipLeft, setFlipLeft] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const activeConfig = getRatioConfig(currentRatio)

  // 展开面板时检测距离屏幕底部间距，偏底部时自动向上翻转弹出
  useLayoutEffect(() => {
    if (!open || !containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const popoverH = 265
    const popoverW = 220
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceRight = window.innerWidth - rect.left
    setFlipUp(spaceBelow < popoverH + 16 && rect.top > spaceBelow)
    setFlipLeft(spaceRight < popoverW + 16)
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        !containerRef.current?.contains(target)
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const handleSelectRatioAndGen = (ratioKey: string) => {
    setStoredRatio(ratioKey)
    setCurrentRatio(ratioKey)
    setOpen(false)
    onGenerate(ratioKey)
  }

  return (
    <div
      ref={containerRef}
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="bubble-capsule-island ai"
        style={{
          padding: 0,
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'stretch',
          borderRadius: '9999px',
        }}
      >
        {/* 左侧主按钮：直接以当前比例秒级生成 */}
        <button
          onClick={() => onGenerate(currentRatio)}
          disabled={disabled}
          title={`直接以当前偏好 (${activeConfig.ratio} · ${activeConfig.width}×${activeConfig.height}) 生成配图`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '0 10px 0 12px',
            background: 'transparent',
            border: 'none',
            color: 'inherit',
            cursor: disabled ? 'not-allowed' : 'pointer',
            fontSize: '12px',
            fontWeight: 500,
            height: '100%',
          }}
        >
          <Sparkles size={14} style={{ color: 'var(--accent)' }} />
          <span>生成配图</span>
          <span
            style={{
              fontSize: '10px',
              opacity: 0.8,
              padding: '1px 5px',
              borderRadius: '9999px',
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.1)',
              fontFamily: 'DM Mono, monospace',
            }}
          >
            {activeConfig.ratio}
          </span>
        </button>

        {/* 右侧下拉箭头：展开比例与分辨率面板 */}
        <button
          onClick={(e) => {
            e.stopPropagation()
            setOpen((v) => !v)
          }}
          disabled={disabled}
          title="选择画面比例与分辨率"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0 8px',
            background: open ? 'var(--surface-3)' : 'transparent',
            border: 'none',
            borderLeft: '1px solid var(--border)',
            color: 'inherit',
            cursor: disabled ? 'not-allowed' : 'pointer',
            height: '100%',
            transition: 'background 0.15s ease',
          }}
        >
          <ChevronDown
            size={13}
            style={{
              transform: open ? 'rotate(180deg)' : 'none',
              transition: 'transform 0.2s ease',
              opacity: 0.85,
            }}
          />
        </button>
      </div>

      {/* 比例与分辨率选择器弹层 */}
      {open && (
        <div
          ref={popoverRef}
          className="nodrag nopan"
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            ...(flipUp ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 6px)' }),
            ...(flipLeft ? { right: 0 } : { left: 0 }),
            minWidth: '220px',
            maxHeight: 'min(300px, calc(100vh - 24px))',
            overflowY: 'auto',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '10px',
            padding: '6px',
            boxShadow: '0 10px 30px var(--shadow)',
            zIndex: 10001,
            backdropFilter: 'blur(10px)',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
        >
          <div
            style={{
              padding: '4px 8px 6px',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--text-muted)',
              borderBottom: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>选择画面比例 & 分辨率</span>
            <span style={{ fontSize: '10px', fontWeight: 400, opacity: 0.7 }}>点击立即生成</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '4px' }}>
            {IMAGE_RATIO_OPTIONS.map((item) => {
              const isSelected = item.key === currentRatio
              return (
                <button
                  key={item.key}
                  onClick={() => handleSelectRatioAndGen(item.key)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '6px 8px',
                    borderRadius: '6px',
                    background: isSelected ? 'var(--accent-glow, rgba(200, 155, 94, 0.12))' : 'transparent',
                    border: isSelected ? '1px solid var(--accent)' : '1px solid transparent',
                    color: isSelected ? 'var(--accent)' : 'var(--text)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.12s ease',
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.background = 'var(--surface-2)'
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.background = 'transparent'
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        fontFamily: 'DM Mono, monospace',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        background: isSelected ? 'var(--accent)' : 'var(--surface-3)',
                        color: isSelected ? 'var(--text-on-accent)' : 'var(--text)',
                        minWidth: '32px',
                        textAlign: 'center',
                      }}
                    >
                      {item.ratio}
                    </span>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontSize: '11.5px', fontWeight: 500 }}>
                        {item.width} × {item.height}
                      </span>
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        {item.desc.split(' · ')[1] || item.label}
                      </span>
                    </div>
                  </div>

                  {isSelected && <Check size={14} style={{ color: 'var(--accent)' }} />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
})
