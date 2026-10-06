import React, { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { Zap } from 'lucide-react'

const ActionNode: React.FC<NodeProps> = ({ data, selected }) => {
  const title = data.title || '剧情事件/动作'

  return (
    <div
      className={`group relative min-w-[200px] max-w-[260px] rounded-xl border bg-canvas-panel/90 backdrop-blur-md p-3 shadow-lg transition-all duration-200 ${
        selected
          ? 'border-amber-500 shadow-amber-500/20 ring-2 ring-amber-500/30'
          : 'border-canvas-border hover:border-amber-400/60 hover:shadow-xl'
      }`}
    >
      <Handle type="target" position={Position.Top} className="!w-2.5 !h-2.5 !bg-amber-400 !border-2 !border-canvas-panel" />

      <div className="flex items-center gap-2">
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400">
          <Zap className="h-3.5 w-3.5" />
        </div>
        <span className="truncate text-xs font-semibold text-canvas-text">{title}</span>
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2.5 !h-2.5 !bg-amber-400 !border-2 !border-canvas-panel" />
    </div>
  )
}

export default memo(ActionNode)
