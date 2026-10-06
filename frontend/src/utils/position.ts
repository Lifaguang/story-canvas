import { toNum } from './parse'
import { getNodeSize } from './parse'
import { getStoredGroupId } from './parse'

export type NodeUpdatePayload = {
  id: string
  x?: number
  y?: number
  width?: number
  height?: number
  group_id?: string
}

export const getNodeAbsolutePosition = (
  node: any,
  allNodes: any[],
  positionMap?: Record<string, { x: number; y: number }>,
): { x: number; y: number } => {
  const ownPos = positionMap?.[node?.id] || node?.position || { x: 0, y: 0 }
  const own = { x: toNum(ownPos.x), y: toNum(ownPos.y) }

  const parentId = node?.parentNode || ''
  if (!parentId || node?.type === 'group') return own

  const parent = allNodes.find(n => n.id === parentId)
  if (!parent) return own

  const parentAbs = getNodeAbsolutePosition(parent, allNodes, positionMap)
  return {
    x: parentAbs.x + own.x,
    y: parentAbs.y + own.y,
  }
}

export const getNodeBounds = (
  node: any,
  allNodes: any[],
  positionMap?: Record<string, { x: number; y: number }>,
) => {
  const pos = getNodeAbsolutePosition(node, allNodes, positionMap)
  const size = getNodeSize(node)
  return {
    x: pos.x,
    y: pos.y,
    width: size.width,
    height: size.height,
  }
}

export const buildNodePersistPayload = (
  node: any,
  allNodes: any[],
  positionMap?: Record<string, { x: number; y: number }>,
): NodeUpdatePayload => {
  const pos = getNodeAbsolutePosition(node, allNodes, positionMap)
  const size = getNodeSize(node)
  return {
    id: node.id,
    x: pos.x,
    y: pos.y,
    width: size.width,
    height: size.height,
    group_id: getStoredGroupId(node),
  }
}
