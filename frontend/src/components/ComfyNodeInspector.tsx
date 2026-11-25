import { useState, useMemo } from 'react'
import { Pin, Link2, RotateCcw, Search, Sliders, Ban } from 'lucide-react'
import type { ComfyNodeInfo, ComfyNodeFieldInfo, ComfyWorkflowMapping, ComfyFieldRef } from '../api'

interface ComfyNodeInspectorProps {
  nodes: ComfyNodeInfo[]
  overrides?: Record<string, Record<string, any>>
  onChangeValue?: (nodeId: string, fieldName: string, value: any) => void
  onResetField?: (nodeId: string, fieldName: string) => void
  mapping?: ComfyWorkflowMapping
  onToggleExposed?: (ref: ComfyFieldRef) => void
  onQuickAssignRole?: (
    role: 'prompt' | 'negative_prompt' | 'seed' | 'steps' | 'cfg' | 'image' | 'output',
    ref: ComfyFieldRef,
  ) => void
  ignoredNodes?: string[]
  onToggleIgnoreNode?: (nodeId: string) => void
  maxHeight?: string
  fillHeight?: boolean
}

function isSameRef(a: ComfyFieldRef | undefined, nodeId: string, field: string): boolean {
  return Boolean(a && a.node_id === nodeId && a.field === field)
}

function getFieldRoleBadges(
  mapping: ComfyWorkflowMapping | undefined,
  nodeId: string,
  field: string,
): string[] {
  if (!mapping) return []
  const badges: string[] = []
  if (isSameRef(mapping.prompt, nodeId, field)) badges.push('Prompt')
  if (isSameRef(mapping.negative_prompt, nodeId, field)) badges.push('反向词')
  if (isSameRef(mapping.width, nodeId, field)) badges.push('Width')
  if (isSameRef(mapping.height, nodeId, field)) badges.push('Height')
  if (isSameRef(mapping.aspect_ratio, nodeId, field)) badges.push('比例')
  if (isSameRef(mapping.megapixels, nodeId, field)) badges.push('MP')
  if (isSameRef(mapping.seed, nodeId, field)) badges.push('Seed')
  if (isSameRef(mapping.steps, nodeId, field)) badges.push('Steps')
  if (isSameRef(mapping.cfg, nodeId, field)) badges.push('CFG')
  const imgIdx = (mapping.images || []).findIndex((im) => im.node_id === nodeId && im.field === field)
  if (imgIdx >= 0) badges.push(`参考图#${imgIdx + 1}`)
  return badges
}

export default function ComfyNodeInspector({
  nodes,
  overrides = {},
  onChangeValue,
  onResetField,
  mapping,
  onToggleExposed,
  onQuickAssignRole,
  ignoredNodes = [],
  onToggleIgnoreNode,
  maxHeight = '420px',
  fillHeight = false,
}: ComfyNodeInspectorProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [viewMode, setViewMode] = useState<'all' | 'editable'>('all')

  const exposedSet = useMemo(() => {
    const s = new Set<string>()
    for (const ref of mapping?.exposed_params || []) {
      s.add(`${ref.node_id}:::${ref.field}`)
    }
    return s
  }, [mapping?.exposed_params])

  const ignoredSet = useMemo(() => new Set(ignoredNodes), [ignoredNodes])

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return nodes.filter((node) => {
      const editableFields = node.fields.filter((f) => f.type !== 'link')
      if (viewMode === 'editable' && editableFields.length === 0) {
        return false
      }
      if (!q) return true
      const headerMatch =
        node.id.toLowerCase().includes(q) ||
        node.title.toLowerCase().includes(q) ||
        node.class_type.toLowerCase().includes(q) ||
        (node.display_name || '').toLowerCase().includes(q)
      const fieldMatch = node.fields.some(
        (f) => f.name.toLowerCase().includes(q) || String(f.value ?? '').toLowerCase().includes(q),
      )
      return headerMatch || fieldMatch
    })
  }, [nodes, searchQuery, viewMode])

  const handleFieldChange = (node: ComfyNodeInfo, fieldName: string, nextVal: any) => {
    onChangeValue?.(node.id, fieldName, nextVal)
    // 当父级动态分支下拉（如 format）切换时，自动将不合法的子字段（如 format.bit_depth / format.input_color_space）收敛到新分支的第一个合法选项
    const prefix = `${fieldName}.`
    const branchKey = String(nextVal)
    for (const sib of node.fields) {
      if (!sib.name.startsWith(prefix) || !sib.branch_options) continue
      const newOpts = sib.branch_options[branchKey]
      if (!Array.isArray(newOpts) || newOpts.length === 0) continue
      const sibHasOverride =
        overrides[node.id] !== undefined && Object.prototype.hasOwnProperty.call(overrides[node.id], sib.name)
      const curSibVal = sibHasOverride ? overrides[node.id][sib.name] : sib.value
      if (!newOpts.includes(String(curSibVal ?? ''))) {
        onChangeValue?.(node.id, sib.name, newOpts[0])
      }
    }
  }

  const renderFieldInput = (node: ComfyNodeInfo, field: ComfyNodeFieldInfo) => {
    const nodeId = node.id
    const hasOverride =
      overrides[nodeId] !== undefined && Object.prototype.hasOwnProperty.call(overrides[nodeId], field.name)
    const currentValue = hasOverride ? overrides[nodeId][field.name] : field.value

    let activeOptions = field.options
    if (field.branch_options && field.name.includes('.')) {
      const parentKey = field.name.slice(0, field.name.lastIndexOf('.'))
      const parentField = node.fields.find((f) => f.name === parentKey)
      const parentHasOverride =
        overrides[nodeId] !== undefined && Object.prototype.hasOwnProperty.call(overrides[nodeId], parentKey)
      const parentVal = parentHasOverride ? overrides[nodeId][parentKey] : parentField?.value
      if (parentVal !== undefined && parentVal !== null) {
        const branchOpts = field.branch_options[String(parentVal)]
        if (Array.isArray(branchOpts) && branchOpts.length > 0) {
          activeOptions = branchOpts
        }
      }
    }

    if (field.type === 'combo' && Array.isArray(activeOptions) && activeOptions.length > 0) {
      const strVal = currentValue !== undefined && currentValue !== null ? String(currentValue) : ''
      const optionsWithCurrent = activeOptions.includes(strVal) || !strVal
        ? activeOptions
        : [strVal, ...activeOptions]
      return (
        <select
          value={strVal}
          onChange={(e) => {
            const raw = e.target.value
            const nextVal =
              typeof field.value === 'number' && raw.trim() !== '' && Number.isFinite(Number(raw))
                ? Number(raw)
                : raw
            handleFieldChange(node, field.name, nextVal)
          }}
          disabled={!onChangeValue}
          style={{
            width: '100%',
            minWidth: 0,
            maxWidth: '100%',
            padding: '4px 6px',
            fontSize: '11.5px',
            backgroundColor: 'var(--surface-2)',
            border: `1px solid ${hasOverride ? 'var(--accent)' : 'var(--border)'}`,
            borderRadius: '4px',
            color: 'var(--text)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {optionsWithCurrent.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      )
    }

    if (field.type === 'boolean') {
      const checked = Boolean(currentValue)
      return (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: onChangeValue ? 'pointer' : 'default', fontSize: '11.5px', color: 'var(--text)' }}>
          <input
            type="checkbox"
            checked={checked}
            disabled={!onChangeValue}
            onChange={(e) => onChangeValue?.(nodeId, field.name, e.target.checked)}
          />
          <span>{checked ? '启用 (true)' : '关闭 (false)'}</span>
        </label>
      )
    }

    if (field.type === 'number') {
      const numVal = currentValue !== undefined && currentValue !== null ? String(currentValue) : ''
      return (
        <input
          type="number"
          value={numVal}
          min={field.min}
          max={field.max}
          step={field.step ?? 'any'}
          disabled={!onChangeValue}
          onChange={(e) => {
            const raw = e.target.value
            if (raw === '') return
            const parsed = Number(raw)
            if (Number.isFinite(parsed)) {
              onChangeValue?.(nodeId, field.name, parsed)
            }
          }}
          style={{
            width: '100%',
            minWidth: 0,
            padding: '4px 6px',
            fontSize: '11.5px',
            background: 'var(--surface-2)',
            border: `1px solid ${hasOverride ? 'var(--accent)' : 'var(--border)'}`,
            borderRadius: '4px',
            color: 'var(--text)',
            fontFamily: 'var(--font-mono)',
            boxSizing: 'border-box',
          }}
        />
      )
    }

    const strVal =
      typeof currentValue === 'string'
        ? currentValue
        : currentValue !== undefined && currentValue !== null
        ? JSON.stringify(currentValue)
        : ''
    const isLong = strVal.includes('\n') || strVal.length > 72

    if (isLong) {
      return (
        <textarea
          rows={3}
          value={strVal}
          disabled={!onChangeValue}
          onChange={(e) => onChangeValue?.(nodeId, field.name, e.target.value)}
          style={{
            width: '100%',
            minWidth: 0,
            padding: '5px 7px',
            fontSize: '11px',
            background: 'var(--surface-2)',
            border: `1px solid ${hasOverride ? 'var(--accent)' : 'var(--border)'}`,
            borderRadius: '4px',
            color: 'var(--text)',
            lineHeight: 1.4,
            resize: 'vertical',
            boxSizing: 'border-box',
          }}
        />
      )
    }

    return (
      <input
        type="text"
        value={strVal}
        disabled={!onChangeValue}
        onChange={(e) => onChangeValue?.(nodeId, field.name, e.target.value)}
        style={{
          width: '100%',
          minWidth: 0,
          padding: '4px 6px',
          fontSize: '11.5px',
          background: 'var(--surface-2)',
          border: `1px solid ${hasOverride ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: '4px',
          color: 'var(--text)',
          fontFamily: 'var(--font-mono)',
          boxSizing: 'border-box',
        }}
      />
    )
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        width: '100%',
        minWidth: 0,
        ...(fillHeight ? { flex: 1, minHeight: 0, height: '100%' } : {}),
      }}
    >
      {/* 顶部检索与过滤条 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flexShrink: 0 }}>
        <div
          style={{
            flex: '1 1 180px',
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: '5px',
            padding: '4px 8px',
          }}
        >
          <Search size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索节点名 / class_type / 参数名 (如 KSampler / euler / clip)..."
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              fontSize: '11.5px',
              color: 'var(--text)',
            }}
          />
        </div>

        <div style={{ display: 'inline-flex', borderRadius: '5px', border: '1px solid var(--border)', overflow: 'hidden', background: 'var(--surface-2)' }}>
          <button
            type="button"
            onClick={() => setViewMode('all')}
            style={{
              border: 'none',
              padding: '4px 8px',
              fontSize: '11px',
              cursor: 'pointer',
              background: viewMode === 'all' ? 'var(--accent)' : 'transparent',
              color: viewMode === 'all' ? 'var(--text-on-accent)' : 'var(--text-muted)',
              fontWeight: 600,
            }}
          >
            全部节点 ({nodes.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('editable')}
            style={{
              border: 'none',
              padding: '4px 8px',
              fontSize: '11px',
              cursor: 'pointer',
              background: viewMode === 'editable' ? 'var(--accent)' : 'transparent',
              color: viewMode === 'editable' ? 'var(--text-on-accent)' : 'var(--text-muted)',
              fontWeight: 600,
            }}
          >
            仅可调参数
          </button>
        </div>
      </div>

      {/* 完整 ComfyUI 节点卡片流 */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          ...(fillHeight ? { flex: 1, minHeight: 0 } : { maxHeight }),
          overflowY: 'auto',
          overflowX: 'hidden',
          paddingRight: '2px',
        }}
      >
        {filteredNodes.length === 0 && (
          <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
            未找到匹配的 ComfyUI 节点
          </div>
        )}

        {filteredNodes.map((node) => {
          const linkFields = node.fields.filter((f) => f.type === 'link')
          const scalarFields = node.fields.filter((f) => f.type !== 'link')
          const isOutputNode = mapping?.output_node_id === node.id
          const isIgnored = ignoredSet.has(node.id)

          return (
            <div
              key={node.id}
              style={{
                borderRadius: '6px',
                border: `1px solid ${isIgnored ? 'var(--danger-border)' : 'var(--border)'}`,
                background: isIgnored ? 'var(--danger-bg)' : 'var(--surface-subtle)',
                opacity: isIgnored ? 0.7 : 1,
                padding: '8px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                minWidth: 0,
              }}
            >
              {/* 节点头：#ID + 标题 + [class_type] + 分类/输出标记 */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 700,
                      fontFamily: 'var(--font-mono)',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    #{node.id}
                  </span>
                  <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text)', textDecoration: isIgnored ? 'line-through' : 'none' }}>
                    {node.title}
                  </span>
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    [{node.class_type}]
                  </span>
                  {node.category && (
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        background: 'var(--surface-2)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {node.category}
                    </span>
                  )}
                  {isOutputNode && (
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        background: 'var(--success-bg)',
                        color: 'var(--success-text)',
                        fontWeight: 600,
                      }}
                    >
                      输出图像
                    </span>
                  )}
                  {isIgnored && (
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        background: 'var(--danger-bg)',
                        color: 'var(--danger-text)',
                        fontWeight: 600,
                      }}
                    >
                      已忽略 (旁路)
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {onToggleIgnoreNode && (
                    <button
                      type="button"
                      onClick={() => onToggleIgnoreNode(node.id)}
                      title={isIgnored ? '取消忽略，恢复此节点参与生图' : '忽略(旁路)此节点：生图时自动透传上游连线并跳过该节点'}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        background: isIgnored ? 'var(--danger-bg)' : 'transparent',
                        border: `1px solid ${isIgnored ? 'var(--danger-border)' : 'var(--border)'}`,
                        borderRadius: '4px',
                        color: isIgnored ? 'var(--danger-text)' : 'var(--text-muted)',
                        fontSize: '10px',
                        padding: '1px 6px',
                        cursor: 'pointer',
                      }}
                    >
                      <Ban size={10} />
                      <span>{isIgnored ? '已忽略' : '忽略'}</span>
                    </button>
                  )}

                  {onQuickAssignRole && (
                    <button
                      type="button"
                      onClick={() => onQuickAssignRole('output', { node_id: node.id, field: '' })}
                      title="指定此节点为最终输出图像节点"
                      style={{
                        background: isOutputNode ? 'var(--success-bg)' : 'transparent',
                        border: `1px solid ${isOutputNode ? 'var(--success-border)' : 'var(--border)'}`,
                        borderRadius: '4px',
                        color: isOutputNode ? 'var(--success-text)' : 'var(--text-muted)',
                        fontSize: '10px',
                        padding: '1px 6px',
                        cursor: 'pointer',
                      }}
                    >
                      {isOutputNode ? '✓ 当前输出' : '设为输出'}
                    </button>
                  )}
                </div>
              </div>

              {/* 上游连线拓扑展示 */}
              {linkFields.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {linkFields.map((lf) => (
                    <span
                      key={lf.name}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '10px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border)',
                        color: 'var(--text-muted)',
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      <Link2 size={9} style={{ opacity: 0.75 }} />
                      <span>{lf.name}</span>
                      <span style={{ color: 'var(--accent)' }}>← {lf.link_target || lf.preview}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* 标量/可调 Widget 参数清单 */}
              {scalarFields.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '2px' }}>
                  {scalarFields.map((sf) => {
                    const hasOverride =
                      overrides[node.id] !== undefined &&
                      Object.prototype.hasOwnProperty.call(overrides[node.id], sf.name)
                    const isPinned = exposedSet.has(`${node.id}:::${sf.name}`)
                    const roleBadges = getFieldRoleBadges(mapping, node.id, sf.name)

                    return (
                      <div
                        key={sf.name}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '150px minmax(0, 1fr) auto',
                          gap: '6px 8px',
                          alignItems: 'start',
                          fontSize: '11.5px',
                          minWidth: 0,
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', paddingTop: '3px', minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                            <span
                              style={{
                                fontFamily: 'var(--font-mono)',
                                color: hasOverride ? 'var(--accent)' : 'var(--text-muted)',
                                fontWeight: hasOverride ? 600 : 400,
                                wordBreak: 'break-word',
                              }}
                              title={sf.options ? `可选值: ${sf.options.length} 项` : sf.type}
                            >
                              {sf.name}
                            </span>
                            {sf.type === 'combo' && (
                              <span style={{ fontSize: '9px', color: 'var(--accent)', opacity: 0.85 }}>▼</span>
                            )}
                          </div>
                          {roleBadges.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                              {roleBadges.map((b) => (
                                <span
                                  key={b}
                                  style={{
                                    fontSize: '9.5px',
                                    padding: '0px 4px',
                                    borderRadius: '3px',
                                    background: 'var(--accent-soft)',
                                    color: 'var(--accent)',
                                    fontWeight: 600,
                                  }}
                                >
                                  {b}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div style={{ minWidth: 0 }}>{renderFieldInput(node, sf)}</div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '3px', paddingTop: '2px' }}>
                          {hasOverride && onResetField && (
                            <button
                              type="button"
                              onClick={() => onResetField(node.id, sf.name)}
                              title="恢复模板默认值"
                              style={{
                                background: 'transparent',
                                border: '1px solid var(--border)',
                                borderRadius: '4px',
                                color: 'var(--text-muted)',
                                padding: '3px 5px',
                                fontSize: '10px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                              }}
                            >
                              <RotateCcw size={10} />
                            </button>
                          )}

                          {onToggleExposed && (
                            <button
                              type="button"
                              onClick={() => onToggleExposed({ node_id: node.id, field: sf.name })}
                              title={isPinned ? '取消固定到生图面板' : '📌 固定此参数到生图面板常用区'}
                              style={{
                                background: isPinned ? 'var(--accent-soft)' : 'transparent',
                                border: `1px solid ${isPinned ? 'var(--accent-border)' : 'var(--border)'}`,
                                borderRadius: '4px',
                                color: isPinned ? 'var(--accent)' : 'var(--text-muted)',
                                padding: '3px 5px',
                                fontSize: '10px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px',
                              }}
                            >
                              <Pin size={10} />
                            </button>
                          )}

                          {onQuickAssignRole &&
                            (sf.type === 'string' || sf.type === 'combo') &&
                            sf.name === 'image' && (
                            <button
                              type="button"
                              onClick={() => onQuickAssignRole('image', { node_id: node.id, field: sf.name })}
                              title="添加/移除为画布参考图注入槽位"
                              style={{
                                background: 'transparent',
                                border: '1px solid var(--border)',
                                borderRadius: '4px',
                                color: 'var(--text-muted)',
                                padding: '2px 5px',
                                fontSize: '10px',
                                cursor: 'pointer',
                              }}
                            >
                              +图槽
                            </button>
                          )}

                          {onQuickAssignRole && (sf.type === 'string' || sf.type === 'combo') && sf.name !== 'image' && (
                            <button
                              type="button"
                              onClick={() => onQuickAssignRole('prompt', { node_id: node.id, field: sf.name })}
                              title="设为画布正向提示词 (Prompt) 注入字段"
                              style={{
                                background: isSameRef(mapping?.prompt, node.id, sf.name)
                                  ? 'var(--success-bg)'
                                  : 'transparent',
                                border: `1px solid ${isSameRef(mapping?.prompt, node.id, sf.name) ? 'var(--success-border)' : 'var(--border)'}`,
                                borderRadius: '4px',
                                color: isSameRef(mapping?.prompt, node.id, sf.name)
                                  ? 'var(--success-text)'
                                  : 'var(--text-muted)',
                                padding: '2px 5px',
                                fontSize: '10px',
                                cursor: 'pointer',
                              }}
                            >
                              词
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                linkFields.length === 0 && (
                  <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Sliders size={10} />
                    <span>纯连线控制节点（无额外输入字段）</span>
                  </div>
                )
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
