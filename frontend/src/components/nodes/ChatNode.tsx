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

  const roles: string[] = Array.isArray(data?.roles) ? data.roles.slice(0, 3) : []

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
        <span className="node-icon-badge chat">
          <MessageSquare size={12} />
        </span>
        <span className="node-title">{title}</span>
        <span className="node-type-pill chat">AI</span>
      </div>
      {preview ? (
        <div className="node-preview">{preview}</div>
      ) : (
        <div className="node-preview empty">双击开启灵感推演…</div>
      )}
      {roles.length > 0 && (
        <div className="node-card-tags">
          {roles.map((r, i) => (
            <span key={i} className="node-card-tag">{r}</span>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

export default memo(ChatNode)