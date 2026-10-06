import React, { memo, useMemo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { Image as ImageIcon } from 'lucide-react'

const ImageNode: React.FC<NodeProps> = ({ data, selected }) => {
  const title = data.title || '视觉参考卡'

  const imageSrc = useMemo(() => {
    try {
      const parsed = typeof data.data === 'string' ? JSON.parse(data.data || '{}') : (data.data || {})
      if (parsed.url) return parsed.url
      if (parsed.base64) {
        return parsed.base64.startsWith('data:') ? parsed.base64 : `data:image/png;base64,${parsed.base64}`
      }
    } catch {}
    return ''
  }, [data.data])

  return (
    <div
      className={`group relative min-w-[220px] max-w-[320px] rounded-xl border bg-canvas-panel/90 backdrop-blur-md overflow-hidden shadow-lg transition-all duration-200 ${
        selected
          ? 'border-emerald-500 shadow-emerald-500/20 ring-2 ring-emerald-500/30'
          : 'border-canvas-border hover:border-emerald-400/60 hover:shadow-xl'
      }`}
    >
      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-emerald-400 !border-2 !border-canvas-panel" />

      {imageSrc ? (
        <div className="relative aspect-video w-full bg-black/40 overflow-hidden">
          <img
            src={imageSrc}
            alt={title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            loading="lazy"
          />
        </div>
      ) : (
        <div className="flex aspect-video w-full items-center justify-center bg-canvas-hover text-canvas-muted">
          <ImageIcon className="h-8 w-8 opacity-40" />
        </div>
      )}

      <div className="p-2.5 border-t border-canvas-border/50">
        <span className="truncate block text-xs font-semibold text-canvas-text">{title}</span>
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-emerald-400 !border-2 !border-canvas-panel" />
    </div>
  )
}

export default memo(ImageNode)
