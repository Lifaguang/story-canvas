import { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { FileText } from 'lucide-react'
import { useStore } from '../../store'

function DocumentNode({ id, data }: NodeProps) {
  const { isWindowMode, openPanel, openModal } = useStore()

  const title =
    typeof data?.title === 'string' && data.title.trim()
      ? data.title
      : '未命名文档'

  const preview =
    typeof data?.preview === 'string'
      ? data.preview.trim()
      : ''

  const handleDoubleClick = () => {
    if (isWindowMode) {
      openModal('doc', id, title)
    } else {
      openPanel('doc', id, title)
    }
  }

  return (
    <div className="node-box node-document" onDoubleClick={handleDoubleClick}>
      <Handle type="target" position={Position.Left} />
      <div className="node-header">
        <span className="node-icon"><FileText size={14} /></span>
        <span className="node-title">{title}</span>
      </div>
      {preview ? (
        <div className="node-preview">{preview}</div>
      ) : (
        <div className="node-preview empty">双击打开编辑</div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

export default memo(DocumentNode)