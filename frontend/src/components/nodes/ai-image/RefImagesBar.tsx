import { memo } from 'react'
import { Palette, Plus, X } from 'lucide-react'
import type { RefImage } from './upstream'

interface RefImagesBarProps {
  refImages: RefImage[]
  excludedRefIds: Set<string>
  onToggleExclude: (nodeId: string) => void
  maxRefSlots?: number
  compact?: boolean
}

export default memo(function RefImagesBar({
  refImages,
  excludedRefIds,
  onToggleExclude,
  maxRefSlots,
  compact = false,
}: RefImagesBarProps) {
  if (refImages.length === 0) return null

  const activeCount = refImages.filter((r) => !excludedRefIds.has(r.nodeId)).length
  const hasSlotLimit = typeof maxRefSlots === 'number' && maxRefSlots > 0

  let activeCursor = 0
  const enriched = refImages.map((refImg) => {
    const isExcluded = excludedRefIds.has(refImg.nodeId)
    const activeOrder = isExcluded ? 0 : ++activeCursor
    const isOverflow = !isExcluded && hasSlotLimit && activeOrder > maxRefSlots
    return { refImg, isExcluded, activeOrder, isOverflow }
  })

  if (compact) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', padding: '2px 0' }}>
        {enriched.map(({ refImg, isExcluded, activeOrder, isOverflow }, i) => {
          const labelIdx = isExcluded ? i + 1 : activeOrder
          return (
            <div
              key={refImg.nodeId}
              title={
                isOverflow
                  ? `超出当前工作流 LoadImage 槽位数（最多注入 ${maxRefSlots} 张），本图不会传给 ComfyUI`
                  : refImg.title
              }
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                background: isExcluded
                  ? 'var(--surface-2)'
                  : isOverflow
                  ? 'var(--warning-bg)'
                  : 'var(--accent-soft)',
                border: isExcluded
                  ? '1px dashed var(--border)'
                  : isOverflow
                  ? '1px dashed var(--warning-border)'
                  : '1px solid var(--accent-border)',
                borderRadius: '4px',
                padding: '1px 5px 1px 2px',
                opacity: isExcluded ? 0.5 : isOverflow ? 0.72 : 1,
                flexShrink: 0,
              }}
            >
              <img
                src={refImg.thumbSrc || refImg.src}
                alt={refImg.title}
                loading="lazy"
                decoding="async"
                draggable={false}
                style={{ width: '22px', height: '22px', borderRadius: '2px', objectFit: 'cover' }}
              />
              <span
                style={{
                  fontSize: '9px',
                  fontWeight: 600,
                  color: isOverflow ? 'var(--warning-text)' : 'var(--accent)',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                &lt;image{labelIdx}&gt;{isOverflow ? '(超)' : ''}
              </span>
              <button
                onClick={() => onToggleExclude(refImg.nodeId)}
                title={isExcluded ? '点击启用该参考图' : '点击暂时排除该参考图'}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0, display: 'flex' }}
              >
                {isExcluded ? <Plus size={9} /> : <X size={9} />}
              </button>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div
      style={{
        background: 'var(--surface-2)',
        border: '1px solid var(--accent-border)',
        borderRadius: 'var(--radius)',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          <Palette size={12} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--accent)' }}>
            {`已连接 ${activeCount} 张参考图 (参考生图)`}
          </span>
        </div>
        <span style={{ fontSize: '11px', color: hasSlotLimit && activeCount > maxRefSlots ? 'var(--warning-text)' : 'var(--text-muted)' }}>
          {hasSlotLimit && activeCount > maxRefSlots
            ? `仅前 ${maxRefSlots}/${activeCount} 张可注入`
            : '可用 <image1> / 图1 指代'}
        </span>
      </div>

      <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
        {enriched.map(({ refImg, isExcluded, activeOrder, isOverflow }, i) => {
          const labelIdx = isExcluded ? i + 1 : activeOrder
          return (
            <div
              key={refImg.nodeId}
              title={
                isOverflow
                  ? `超出当前工作流 LoadImage 槽位数（最多注入 ${maxRefSlots} 张），本图不会传给 ComfyUI`
                  : refImg.title
              }
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: isExcluded
                  ? 'var(--surface-3)'
                  : isOverflow
                  ? 'var(--warning-bg)'
                  : 'var(--surface)',
                border: isExcluded
                  ? '1px dashed var(--border)'
                  : isOverflow
                  ? '1px dashed var(--warning-border)'
                  : '1px solid var(--accent-border)',
                borderRadius: 'var(--radius-sm)',
                padding: '3px 7px 3px 4px',
                opacity: isExcluded ? 0.5 : isOverflow ? 0.72 : 1,
                transition: 'all 0.15s ease',
                flexShrink: 0,
              }}
            >
              <img
                src={refImg.thumbSrc || refImg.src}
                alt={refImg.title}
                loading="lazy"
                decoding="async"
                draggable={false}
                style={{ width: '32px', height: '32px', borderRadius: '3px', objectFit: 'cover' }}
              />
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    color: isExcluded ? 'var(--text-muted)' : isOverflow ? 'var(--warning-text)' : 'var(--accent)',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  &lt;image{labelIdx}&gt;{isOverflow ? ' 超限' : ''}
                </span>
                <span
                  style={{
                    fontSize: '10.5px',
                    color: 'var(--text-muted)',
                    maxWidth: '80px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={refImg.title}
                >
                  {refImg.title}
                </span>
              </div>

              <button
                onClick={() => onToggleExclude(refImg.nodeId)}
                title={isExcluded ? '点击启用该参考图' : '点击暂时排除该参考图'}
                style={{
                  background: 'none',
                  border: 'none',
                  color: isExcluded ? 'var(--text-muted)' : 'var(--accent)',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginLeft: '2px',
                }}
              >
                {isExcluded ? <Plus size={11} /> : <X size={11} />}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
})
