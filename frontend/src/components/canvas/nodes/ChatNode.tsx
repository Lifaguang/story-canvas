import React, { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { MessageSquare, Bot, ExternalLink } from 'lucide-react'
import { useAppStore } from '../../../stores/appStore'

const ChatNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const { openPanel } = useAppStore()
  const title = data.title || 'AI 对话节点'
  const preview = data.preview || '点击打开溯源对话面板...'

  return (
    <div
      className={`group relative min-w-[240px] max-w-[320px] rounded-xl border bg-canvas-panel/90 backdrop-blur-md p-3.5 shadow-lg transition-all duration-200 ${
        selected
          ? 'border-purple-500 shadow-purple-500/20 ring-2 ring-purple-500/30'
          : 'border-canvas-border hover:border-purple-400/60 hover:shadow-xl'
      }`}
    >
      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-purple-400 !border-2 !border-canvas-panel" />

      <div className="flex items-center justify-between pb-2 border-b border-canvas-border/50">
        <div className="flex items-center gap-2 overflow-hidden">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-purple-500/10 text-purple-400">
            <Bot className="h-4 w-4" />
          </div>
          <span className="truncate text-xs font-semibold tracking-wide text-canvas-text">
            {title}
          </span>
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation()
            openPanel('chat', id, title)
          }}
          className="rounded p-1 text-canvas-muted hover:bg-canvas-hover hover:text-purple-400 transition"
          title="打开对话面板"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2 text-[11px] leading-relaxed text-canvas-muted line-clamp-3 font-normal">
        {preview}
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-purple-400 !border-2 !border-canvas-panel" />
    </div>
  )
}

export default memo(ChatNode)
