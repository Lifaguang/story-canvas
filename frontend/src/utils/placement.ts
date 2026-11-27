export interface CanvasNodeBox {
  id?: string
  type?: string
  x: number
  y: number
  width?: number
  height?: number
}

const DEFAULT_W = 260
const DEFAULT_H = 150
const GAP_X = 64
const GAP_Y = 36
const MAX_COL_SPAN = 1400

function overlaps(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  const halfGapX = GAP_X / 2
  return (
    ax < bx + bw + halfGapX &&
    ax + aw + halfGapX > bx &&
    ay < by + bh + GAP_Y &&
    ay + ah + GAP_Y > by
  )
}

/**
 * 从首选锚点出发查找不与现有实体节点（排除 group 背景框）重叠的空位：
 * 优先在同一列向下对齐排布，超出单列高度上限后再向右换列。
 */
export function findFreeCanvasSlot(
  nodes: CanvasNodeBox[],
  anchorX: number,
  anchorY: number,
  targetW = DEFAULT_W,
  targetH = DEFAULT_H,
): { x: number; y: number } {
  const boxes = (nodes || [])
    .filter((n) => n.type !== 'group')
    .map((n) => ({
      x: Number(n.x || 0),
      y: Number(n.y || 0),
      w: Math.max(80, Number(n.width || DEFAULT_W)),
      h: Math.max(60, Number(n.height || DEFAULT_H)),
    }))

  let colX = Math.round(anchorX)
  const baseY = Math.round(anchorY)

  for (let col = 0; col < 24; col++) {
    let y = baseY
    for (let step = 0; step < 64; step++) {
      const colliders = boxes.filter((b) => overlaps(colX, y, targetW, targetH, b.x, b.y, b.w, b.h))
      if (colliders.length === 0) {
        return { x: colX, y }
      }
      const nextY = Math.max(...colliders.map((b) => b.y + b.h)) + GAP_Y
      y = nextY > y ? Math.round(nextY) : y + targetH + GAP_Y
      if (y - baseY > MAX_COL_SPAN) break
    }
    colX += Math.round(targetW + GAP_X)
  }

  return { x: Math.round(anchorX), y: baseY }
}
