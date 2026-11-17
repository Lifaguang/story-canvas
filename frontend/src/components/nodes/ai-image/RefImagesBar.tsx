import { memo } from 'react'
import { Palette, Plus, X } from 'lucide-react'
import type { RefImage } from './upstream'

interface RefImagesBarProps {
  refImages: RefImage[]
  excludedRefIds: Set<string>
  onToggleExclude: (nodeId: string) => void
  compact?: boolean
}

export default memo(function RefImagesBar({
  refImages,
  excludedRefIds,
  onToggleExclude,
  compact = false,
}: RefImagesBarProps) {
  if (refImages.length === 0) return null

  const activeCount = refImages.filter((r) => !excludedRefIds.has(r.nodeId)).length

  if (compact) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', padding: '2px 0' }}>
        {refImages.map((refImg, i) => {
          const isExcluded = excludedRefIds.has(refImg.nodeId)
          return (
            <div
              key={refImg.nodeId}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                background: isExcluded ? 'var(--surface-2)' : 'rgba(200, 155, 94, 0.12)',
                border: isExcluded ? '1px dashed var(--border)' : '1px solid var(--accent)',
                borderRadius: '4px',
                padding: '1px 5px 1px 2px',
                opacity: isExcluded ? 0.5 : 1,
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
              <span style={{ fontSize: '9px', fontWeight: 600, color: 'var(--accent)', fontFamily: 'DM Mono' }}>
                &lt;image{i + 1}&gt;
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
        border: '1px solid rgba(200, 155, 94, 0.35)',
        borderRadius: '6px',
        padding: '6px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: '5px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <Palette size={11} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: '10.5px', fontWeight: 600, color: 'var(--accent)' }}>
            {activeCount > 1 ? `已连接 ${activeCount} 张参考图 (多图融合)` : `已连接 1 张参考图 (图片编辑)`}
          </span>
        </div>
        <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
          可用 &lt;image1&gt; / 图1 指代
        </span>
      </div>

      <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
        {refImages.map((refImg, i) => {
          const isExcluded = excludedRefIds.has(refImg.nodeId)
          return (
            <div
              key={refImg.nodeId}
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                background: isExcluded ? 'var(--surface-3)' : 'rgba(0,0,0,0.25)',
                border: isExcluded ? '1px dashed var(--border)' : '1px solid var(--accent)',
                borderRadius: '4px',
                padding: '2px 6px 2px 3px',
                opacity: isExcluded ? 0.45 : 1,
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
                style={{ width: '28px', height: '28px', borderRadius: '3px', objectFit: 'cover' }}
              />
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 700,
                    color: isExcluded ? 'var(--text-muted)' : 'var(--accent)',
                    fontFamily: 'DM Mono, monospace',
                  }}
                >
                  &lt;image{i + 1}&gt;
                </span>
                <span
                  style={{
                    fontSize: '9px',
                    color: 'var(--text-muted)',
                    maxWidth: '65px',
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
                {isExcluded ? <Plus size={10} /> : <X size={10} />}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
})
