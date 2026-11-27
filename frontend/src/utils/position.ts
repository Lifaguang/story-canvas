import { toNum } from './parse'
import { getNodeSize } from './parse'
import { getStoredGroupId } from './parse'
import {
  findEnclosingGroupId,
  computeExpandedGroupRect,
  GroupRect,
} from './placement'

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

export const resolveEnclosingGroupId = (
  box: GroupRect,
  allNodes: any[],
  positionMap?: Record<string, { x: number; y: number }>,
): string => {
  const groups = (allNodes || [])
    .filter(n => n?.type === 'group')
    .map(g => ({ id: g.id, ...getNodeBounds(g, allNodes, positionMap) }))
  return findEnclosingGroupId(box, groups)
}

export const computeGroupExpansionUpdates = (
  allNodes: any[],
  targetGroupIds: Iterable<string>,
  positionMap?: Record<string, { x: number; y: number }>,
  opts?: { shrinkToFit?: boolean },
): Record<string, GroupRect> => {
  const result: Record<string, GroupRect> = {}
  const uniqueIds = Array.from(new Set(Array.from(targetGroupIds).filter(Boolean)))
  for (const gid of uniqueIds) {
    const groupNode = allNodes.find(n => n.id === gid && n.type === 'group')
    if (!groupNode) continue
    const groupBounds = getNodeBounds(groupNode, allNodes, positionMap)
    const memberBoxes = allNodes
      .filter(n => n.type !== 'group' && getStoredGroupId(n) === gid)
      .map(m => getNodeBounds(m, allNodes, positionMap))
    const nextRect = computeExpandedGroupRect(groupBounds, memberBoxes, opts)
    if (nextRect) {
      result[gid] = nextRect
    }
  }
  return result
}

export const applyGroupRectMap = (
  nodes: any[],
  rectMap: Record<string, GroupRect>,
) => {
  if (!rectMap || Object.keys(rectMap).length === 0) return nodes
  return nodes.map(n => {
    const r = rectMap[n.id]
    if (!r) return n
    return {
      ...n,
      position: { x: r.x, y: r.y },
      style: { ...n.style, width: r.width, height: r.height },
      width: r.width,
      height: r.height,
    }
  })
}
