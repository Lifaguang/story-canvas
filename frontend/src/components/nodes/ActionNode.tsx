import { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { Plus } from 'lucide-react'

// ActionNode — 纯图标节点，无文字。
// 用于项目列表画布上的"新建项目"操作。
function ActionNode({ data }: NodeProps) {
  const handleDoubleClick = () => {
    if (typeof data?.onAction === 'function') {
      data.onAction()
    }
  }

  return (
    <div className="node-box node-action" onDoubleClick={handleDoubleClick}>
      <Handle type="target" position={Position.Left} />
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        height: '100%',
      }}>
        <Plus size={data?.iconSize || 28} color="var(--accent)" />
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

export default memo(ActionNode)
