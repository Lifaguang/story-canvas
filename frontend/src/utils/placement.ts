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

export interface GroupRect {
  x: number
  y: number
  width: number
  height: number
}

export const GROUP_PAD_X = 40
export const GROUP_PAD_TOP = 56
export const GROUP_PAD_BOTTOM = 40
export const GROUP_MIN_W = 280
export const GROUP_MIN_H = 180

/**
 * 判断节点中心点是否落在某个分组框内部；若多个分组框重叠，优先返回面积最小的最内层分组 ID。
 */
export function findEnclosingGroupId(
  nodeBox: GroupRect,
  groups: Array<GroupRect & { id: string }>,
): string {
  const cx = Number(nodeBox.x || 0) + Math.max(80, Number(nodeBox.width || DEFAULT_W)) / 2
  const cy = Number(nodeBox.y || 0) + Math.max(40, Number(nodeBox.height || DEFAULT_H)) / 2

  let bestId = ''
  let bestArea = Infinity

  for (const g of groups) {
    if (!g?.id) continue
    const gx = Number(g.x || 0)
    const gy = Number(g.y || 0)
    const gw = Math.max(GROUP_MIN_W, Number(g.width || GROUP_MIN_W))
    const gh = Math.max(GROUP_MIN_H, Number(g.height || GROUP_MIN_H))
    if (cx >= gx && cx <= gx + gw && cy >= gy && cy <= gy + gh) {
      const area = gw * gh
      if (area <= bestArea) {
        bestArea = area
        bestId = g.id
      }
    }
  }

  return bestId
}

/**
 * 计算包裹成员节点所需的分组边界。默认采用只扩不缩（与当前分组框取并集），
 * 仅在 shrinkToFit=true 时贴合所有成员节点收紧。若尺寸位置无明显变化返回 null。
 */
export function computeExpandedGroupRect(
  currentGroup: GroupRect,
  memberBoxes: GroupRect[],
  opts?: { shrinkToFit?: boolean; padX?: number; padTop?: number; padBottom?: number },
): GroupRect | null {
  if (!memberBoxes || memberBoxes.length === 0) return null

  const padX = opts?.padX ?? GROUP_PAD_X
  const padTop = opts?.padTop ?? GROUP_PAD_TOP
  const padBottom = opts?.padBottom ?? GROUP_PAD_BOTTOM

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const m of memberBoxes) {
    const mx = Number(m.x || 0)
    const my = Number(m.y || 0)
    const mw = Math.max(80, Number(m.width || DEFAULT_W))
    const mh = Math.max(40, Number(m.height || DEFAULT_H))
    minX = Math.min(minX, mx)
    minY = Math.min(minY, my)
    maxX = Math.max(maxX, mx + mw)
    maxY = Math.max(maxY, my + mh)
  }

  if (!Number.isFinite(minX)) return null

  const reqMinX = Math.round(minX - padX)
  const reqMinY = Math.round(minY - padTop)
  const reqMaxX = Math.round(maxX + padX)
  const reqMaxY = Math.round(maxY + padBottom)

  const curX = Math.round(Number(currentGroup.x || 0))
  const curY = Math.round(Number(currentGroup.y || 0))
  const curW = Math.round(Math.max(GROUP_MIN_W, Number(currentGroup.width || GROUP_MIN_W)))
  const curH = Math.round(Math.max(GROUP_MIN_H, Number(currentGroup.height || GROUP_MIN_H)))

  let nextX: number
  let nextY: number
  let nextW: number
  let nextH: number

  if (opts?.shrinkToFit) {
    nextX = reqMinX
    nextY = reqMinY
    nextW = Math.max(GROUP_MIN_W, reqMaxX - nextX)
    nextH = Math.max(GROUP_MIN_H, reqMaxY - nextY)
  } else {
    nextX = Math.min(curX, reqMinX)
    nextY = Math.min(curY, reqMinY)
    const nextRight = Math.max(curX + curW, reqMaxX)
    const nextBottom = Math.max(curY + curH, reqMaxY)
    nextW = Math.max(GROUP_MIN_W, nextRight - nextX)
    nextH = Math.max(GROUP_MIN_H, nextBottom - nextY)
  }

  if (
    Math.abs(nextX - curX) <= 1 &&
    Math.abs(nextY - curY) <= 1 &&
    Math.abs(nextW - curW) <= 1 &&
    Math.abs(nextH - curH) <= 1
  ) {
    return null
  }

  return { x: nextX, y: nextY, width: nextW, height: nextH }
}

export const GROUP_PRESET_COLORS = [
  '#c89b5e', // 琥珀金
  '#4a80d4', // 群青蓝
  '#3ea074', // 松石绿
  '#8b68c8', // 暮云紫
  '#d45d52', // 珊瑚红
  '#737984', // 极简灰
] as const

function hslToHex(h: number, s: number, l: number): string {
  const sNorm = s / 100
  const lNorm = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sNorm * Math.min(lNorm, 1 - lNorm)
  const f = (n: number) =>
    Math.round(255 * (lNorm - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
  const toHex = (v: number) => v.toString(16).padStart(2, '0')
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`
}

/**
 * 为新分组随机选择一个与当前画布上已有分组不重复的颜色。
 * 优先从预设色板中随机抽取未使用的颜色；若全部预设色都已占用，则生成不重复的和谐色。
 */
export function pickDistinctGroupColor(nodes: any[]): string {
  const used = new Set<string>()
  for (const n of nodes || []) {
    if (n?.type !== 'group') continue
    let rawColor = ''
    if (n.data && typeof n.data === 'object') {
      rawColor = String(n.data.color || '')
    } else if (typeof n.data === 'string') {
      try {
        rawColor = String(JSON.parse(n.data)?.color || '')
      } catch {}
    }
    const normalized = !rawColor || rawColor === 'var(--group-default)' ? '#c89b5e' : rawColor.trim().toLowerCase()
    if (normalized.startsWith('#')) {
      used.add(normalized)
    }
  }

  const unused = GROUP_PRESET_COLORS.filter((c) => !used.has(c.toLowerCase()))
  if (unused.length > 0) {
    return unused[Math.floor(Math.random() * unused.length)]
  }

  const baseHue = Math.floor(Math.random() * 360)
  for (let i = 0; i < 36; i++) {
    const hue = Math.round((baseHue + i * 137.508) % 360)
    const candidate = hslToHex(hue, 56, 56).toLowerCase()
    if (!used.has(candidate)) {
      return candidate
    }
  }

  return GROUP_PRESET_COLORS[Math.floor(Math.random() * GROUP_PRESET_COLORS.length)]
}
