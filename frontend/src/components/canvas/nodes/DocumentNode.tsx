import React, { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { FileText, Sparkles, ExternalLink } from 'lucide-react'
import { useAppStore } from '../../../stores/appStore'

const DocumentNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const { openPanel } = useAppStore()
  const title = data.title || '未命名剧本文档'
  const preview = data.preview || '暂无正文内容...'

  return (
    <div
      className={`group relative min-w-[240px] max-w-[320px] rounded-xl border bg-canvas-panel/90 backdrop-blur-md p-3.5 shadow-lg transition-all duration-200 ${
        selected
          ? 'border-blue-500 shadow-blue-500/20 ring-2 ring-blue-500/30'
          : 'border-canvas-border hover:border-blue-400/60 hover:shadow-xl'
      }`}
    >
      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-blue-400 !border-2 !border-canvas-panel" />

      <div className="flex items-center justify-between pb-2 border-b border-canvas-border/50">
        <div className="flex items-center gap-2 overflow-hidden">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
            <FileText className="h-4 w-4" />
          </div>
          <span className="truncate text-xs font-semibold tracking-wide text-canvas-text">
            {title}
          </span>
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation()
            openPanel('doc', id, title)
          }}
          className="rounded p-1 text-canvas-muted hover:bg-canvas-hover hover:text-blue-400 transition"
          title="打开剧本编辑器"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2 text-[11px] leading-relaxed text-canvas-muted line-clamp-3 font-normal">
        {preview}
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-blue-400 !border-2 !border-canvas-panel" />
    </div>
  )
}

export default memo(DocumentNode)
