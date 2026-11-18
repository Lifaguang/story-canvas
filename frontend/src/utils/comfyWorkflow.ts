import type { ComfyWorkflowData, ComfyFieldRef } from '../api'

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

/**
 * 与后端 selectComfyWorkflowForTask 完全一致的自动工作流选择逻辑：
 * 无参考图 -> t2i；1 张参考图 -> edit/multi/t2i；>=2 张参考图 -> multi/edit/t2i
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

  const preferredCategories =
    refImageCount >= 2 ? ['multi', 'edit', 't2i'] : refImageCount === 1 ? ['edit', 'multi', 't2i'] : ['t2i']

  for (const cat of preferredCategories) {
    const def = workflows.find((w) => w.category === cat && w.is_default)
    if (def) return def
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
  // 忽略连线数组 ["nodeId", slot]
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
