import { Node } from 'reactflow'

export const toNum = (value: any, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export const toBool = (value: any, fallback = false) => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (['true', '1', 'yes', 'y'].includes(normalized)) return true
    if (['false', '0', 'no', 'n', ''].includes(normalized)) return false
  }
  return fallback
}

export const parseNodeData = (raw: any) => {
  if (!raw) return {}
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

export const getStoredGroupId = (node: any) => {
  if (!node || node.type === 'group') return ''
  return String(node.parentNode || node.data?.group_id || '')
}

export const getNodeSize = (node: any) => {
  const style = node?.style || {}
  return {
    width: toNum(node?.width ?? style.width ?? node?.data?.width, 250),
    height: toNum(node?.height ?? style.height ?? node?.data?.height, 100),
  }
}

export const sortGroupsFirst = (list: Node[]) => {
  return [...list].sort((a: any, b: any) => {
    if (a.type === 'group' && b.type !== 'group') return -1
    if (a.type !== 'group' && b.type === 'group') return 1
    return 0
  })
}
