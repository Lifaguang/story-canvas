import { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { MessageSquare } from 'lucide-react'
import { useStore } from '../../store'

function ChatNode({ id, data }: NodeProps) {
  const { isWindowMode, openPanel, openModal } = useStore()

  const title =
    typeof data?.title === 'string' && data.title.trim()
      ? data.title
      : '新对话'

  const preview =
    typeof data?.preview === 'string'
      ? data.preview.trim()
      : ''

  const handleDoubleClick = () => {
    if (isWindowMode) {
      openModal('chat', id, title)
    } else {
      openPanel('chat', id, title)
    }
  }

  return (
    <div className="node-box node-chat" onDoubleClick={handleDoubleClick}>
      <Handle type="target" position={Position.Left} />
      <div className="node-header">
        <span className="node-icon"><MessageSquare size={14} /></span>
        <span className="node-title">{title}</span>
      </div>
      {preview ? (
        <div className="node-preview">{preview}</div>
      ) : (
        <div className="node-preview empty">双击打开对话</div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

export default memo(ChatNode)