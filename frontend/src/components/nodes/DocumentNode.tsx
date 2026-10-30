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

  const roles: string[] = Array.isArray(data?.roles) ? data.roles.slice(0, 3) : []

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
        <span className="node-icon-badge doc">
          <FileText size={12} />
        </span>
        <span className="node-title">{title}</span>
        <span className="node-type-pill">DOC</span>
      </div>
      {preview ? (
        <div className="node-preview">{preview}</div>
      ) : (
        <div className="node-preview empty">双击编辑文档内容…</div>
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

export default memo(DocumentNode)