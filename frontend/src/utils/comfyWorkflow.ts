import type { ComfyWorkflowData, ComfyFieldRef, ComfyNodeInfo, ComfyNodeFieldInfo } from '../api'

export interface ActiveWorkflowCapabilities {
  workflow?: ComfyWorkflowData
  hasPixelSize: boolean
  hasAspectRatio: boolean
  hasMegapixels: boolean
  hasSteps: boolean
  hasCfg: boolean
  hasSeed: boolean
  hasNegativePrompt: boolean
  defaultSteps?: number
  defaultCfg?: number
  defaultWidth?: number
  defaultHeight?: number
  defaultMegapixels?: number
  defaultAspectRatio?: string
  defaultNegativePrompt?: string
}

function isBuiltinPresetId(id: string): boolean {
  return id.startsWith('preset-')
}

/**
 * 与后端 selectComfyWorkflowForTask 完全一致的自动工作流选择逻辑：
 * 1. 用户自定义精确分类默认模板
 * 2. 用户自定义全能通用 (universal) 默认模板（一套工作流通吃无图/单图/多图）
 * 3. 精确分类或全能默认模板（含内置预设）
 * 4. 兜底匹配列表
 */
export function resolveActiveWorkflow(
  workflows: ComfyWorkflowData[],
  workflowId: string,
  refImageCount: number,
): ComfyWorkflowData | undefined {
  if (!workflows || workflows.length === 0) return undefined

  const trimmedId = (workflowId || '').trim()
  if (trimmedId && trimmedId !== 'auto') {
    const matched = workflows.find((w) => w.id === trimmedId)
    if (matched) return matched
  }

  const primaryCat = refImageCount >= 2 ? 'multi' : refImageCount === 1 ? 'edit' : 't2i'
  const preferredCategories =
    refImageCount >= 2
      ? ['multi', 'universal', 'edit', 't2i']
      : refImageCount === 1
      ? ['edit', 'universal', 'multi', 't2i']
      : ['t2i', 'universal']

  // 1. 用户自定义精确分类默认模板
  const userExactDef = workflows.find(
    (w) => !isBuiltinPresetId(w.id) && w.category === primaryCat && w.is_default,
  )
  if (userExactDef) return userExactDef

  // 2. 用户自定义全能通用默认模板（有参考图时要求至少含 1 个 LoadImage 槽位）
  const userUniDef = workflows.find(
    (w) =>
      !isBuiltinPresetId(w.id) &&
      w.category === 'universal' &&
      w.is_default &&
      (refImageCount === 0 || (w.mapping?.images?.length || 0) > 0),
  )
  if (userUniDef) return userUniDef

  // 2.5 若连接了 >= 3 张参考图且无自定义 multi 默认模板，优先选用槽位数量足够承载全部参考图的模板（如 10 槽编辑模板）
  if (refImageCount >= 3) {
    const defWithSlots = workflows.find(
      (w) => w.is_default && (w.mapping?.images?.length || 0) >= refImageCount,
    )
    if (defWithSlots) return defWithSlots
    const anyWithSlots = workflows.find((w) => (w.mapping?.images?.length || 0) >= refImageCount)
    if (anyWithSlots) return anyWithSlots
  }

  // 3. 精确分类默认模板（含内置）或可用 universal 默认模板
  for (const cat of preferredCategories) {
    const def = workflows.find(
      (w) =>
        w.category === cat &&
        w.is_default &&
        !(cat === 'universal' && refImageCount > 0 && (w.mapping?.images?.length || 0) === 0),
    )
    if (def) return def
  }

  // 4. 兜底任意可用模板
  for (const cat of preferredCategories) {
    const anyMatch = workflows.find((w) => w.category === cat)
    if (anyMatch) return anyMatch
  }

  return workflows[0]
}

function readNodeInputValue(graph: Record<string, any> | null, ref?: ComfyFieldRef): unknown {
  if (!graph || !ref || !ref.node_id || !ref.field) return undefined
  const node = graph[ref.node_id]
  if (!node || typeof node !== 'object' || !node.inputs || typeof node.inputs !== 'object') {
    return undefined
  }
  const val = node.inputs[ref.field]
  if (Array.isArray(val)) return undefined
  return val
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

export function extractWorkflowCapabilities(
  workflows: ComfyWorkflowData[],
  workflowId: string,
  refImageCount: number,
): ActiveWorkflowCapabilities {
  const wf = resolveActiveWorkflow(workflows, workflowId, refImageCount)
  if (!wf) {
    return {
      hasPixelSize: true,
      hasAspectRatio: false,
      hasMegapixels: false,
      hasSteps: true,
      hasCfg: true,
      hasSeed: true,
      hasNegativePrompt: false,
    }
  }

  const m = wf.mapping || {}
  let graph: Record<string, any> | null = null
  try {
    graph = JSON.parse(wf.workflow_json || '{}')
  } catch {
    graph = null
  }

  return {
    workflow: wf,
    hasPixelSize: Boolean(m.width || m.height),
    hasAspectRatio: Boolean(m.aspect_ratio),
    hasMegapixels: Boolean(m.megapixels),
    hasSteps: Boolean(m.steps),
    hasCfg: Boolean(m.cfg),
    hasSeed: Boolean(m.seed),
    hasNegativePrompt: Boolean(m.negative_prompt),
    defaultSteps: asNumber(readNodeInputValue(graph, m.steps)),
    defaultCfg: asNumber(readNodeInputValue(graph, m.cfg)),
    defaultWidth: asNumber(readNodeInputValue(graph, m.width)),
    defaultHeight: asNumber(readNodeInputValue(graph, m.height)),
    defaultMegapixels: asNumber(readNodeInputValue(graph, m.megapixels)),
    defaultAspectRatio: asString(readNodeInputValue(graph, m.aspect_ratio)),
    defaultNegativePrompt: asString(readNodeInputValue(graph, m.negative_prompt)),
  }
}

/**
 * 本地快速解析工作流 JSON 为完整的节点列表（在 /inspect /object_info 返回前提供零延迟兜底视图）
 */
export function parseNodesLocally(workflowJson?: string): ComfyNodeInfo[] {
  if (!workflowJson) return []
  let graph: Record<string, any>
  try {
    graph = JSON.parse(workflowJson)
  } catch {
    return []
  }
  if (!graph || typeof graph !== 'object' || Array.isArray(graph.nodes)) return []

  const ids = Object.keys(graph)
    .filter((id) => graph[id] && typeof graph[id] === 'object' && graph[id].class_type)
    .sort((a, b) => {
      const na = Number(a)
      const nb = Number(b)
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
      return a.localeCompare(b)
    })

  return ids.map((id) => {
    const node = graph[id]
    const inputs = node.inputs && typeof node.inputs === 'object' ? node.inputs : {}
    const fields: ComfyNodeFieldInfo[] = Object.keys(inputs)
      .sort()
      .map((fk) => {
        const val = inputs[fk]
        if (Array.isArray(val) && val.length === 2) {
          return {
            name: fk,
            type: 'link',
            preview: `-> 节点 #${val[0]}`,
            link_target: `#${val[0]}[${val[1]}]`,
          }
        }
        if (typeof val === 'boolean') {
          return { name: fk, type: 'boolean', value: val, preview: String(val) }
        }
        if (typeof val === 'number') {
          return { name: fk, type: 'number', value: val, preview: String(val) }
        }
        if (typeof val === 'string') {
          return {
            name: fk,
            type: 'string',
            value: val,
            preview: val.length > 36 ? val.slice(0, 36) + '...' : val,
          }
        }
        return { name: fk, type: 'other', value: val, preview: JSON.stringify(val) }
      })

    return {
      id,
      class_type: String(node.class_type),
      title: String(node._meta?.title || node.class_type),
      fields,
    }
  })
}
