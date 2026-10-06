import React, { memo } from 'react'
import { NodeProps } from 'reactflow'
import { Layers } from 'lucide-react'

const GroupNode: React.FC<NodeProps> = ({ data, selected }) => {
  const title = data.title || '剧情分组'

  return (
    <div
      className={`relative h-full w-full rounded-2xl border border-dashed transition-all duration-200 pointer-events-none ${
        selected
          ? 'border-blue-400 bg-blue-500/5 ring-2 ring-blue-500/20'
          : 'border-canvas-border/80 bg-canvas-panel/20 hover:border-canvas-muted'
      }`}
    >
      <div className="absolute top-2 left-3 flex items-center gap-1.5 rounded-md bg-canvas-panel/80 px-2 py-1 text-[11px] font-medium text-canvas-muted backdrop-blur-sm pointer-events-auto">
        <Layers className="h-3.5 w-3.5" />
        <span>{title}</span>
      </div>
    </div>
  )
}

export default memo(GroupNode)
