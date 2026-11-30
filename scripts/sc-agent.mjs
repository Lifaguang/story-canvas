#!/usr/bin/env node
/**
 * Smart Alliance 2.0 — Antigravity × ComfyUI Local Agent Bridge CLI
 *
 * Communicates directly with Smart Alliance (http://127.0.0.1:8088/api) via the
 * loopback channel `X-Local-Agent: antigravity`, triggering instant SSE canvas
 * synchronization on every mutation.
 *
 * Zero external npm dependencies (pure Node.js built-ins).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const BASE_URL = process.env.SC_BASE_URL || 'http://127.0.0.1:8088/api'
// 项目根目录由脚本自身位置推导（<project>/scripts/sc-agent.mjs），不绑定任何绝对路径
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA_DIR = process.env.SC_DATA_DIR || path.join(PROJECT_ROOT, 'data')

const CATEGORY_ORDER = { t2i: 0, edit: 1, multi: 2, universal: 3, video: 4 }

const RATIO_SIZES = {
  '1:1': { w: 280, h: 280 },
  '16:9': { w: 360, h: 202 },
  '9:16': { w: 220, h: 391 },
  '4:3': { w: 320, h: 240 },
  '3:4': { w: 240, h: 320 },
  '3:2': { w: 330, h: 220 },
  '2:3': { w: 220, h: 330 },
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=')
      if (eqIdx > 2) {
        const key = arg.slice(2, eqIdx)
        flags[key] = arg.slice(eqIdx + 1)
        continue
      }
      const key = arg.slice(2)
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
    } else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

function parseCSV(val) {
  if (!val || val === true) return []
  if (Array.isArray(val)) return val.map((s) => String(s).trim()).filter(Boolean)
  return String(val)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function parseNumberCSV(val) {
  return parseCSV(val)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n) && n >= 0)
}

function safeJSONParse(raw, fallback = {}) {
  if (!raw) return fallback
  if (typeof raw === 'object') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

async function req(method, endpoint, { projectId, highlightNodeId, body, isForm } = {}) {
  const headers = { 'X-Local-Agent': 'antigravity' }
  if (projectId) headers['X-Project-ID'] = projectId
  if (highlightNodeId) headers['X-Highlight-Node'] = highlightNodeId
  if (body && !isForm) headers['Content-Type'] = 'application/json'

  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status} ${method} ${endpoint}: ${errText}`)
  }
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) return res.json()
  return res.text()
}

async function resolveProjectId(explicitId) {
  if (explicitId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(explicitId)) {
    return explicitId
  }
  const projects = await req('GET', '/projects')
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('No projects found in Smart Alliance')
  }
  if (explicitId) {
    const q = String(explicitId).trim().toLowerCase()
    const exact = projects.find((p) => p.id === explicitId || String(p.name).trim().toLowerCase() === q)
    if (exact) return exact.id
    const partial = projects.find((p) => String(p.name).toLowerCase().includes(q))
    if (partial) return partial.id
    throw new Error(
      `Project "${explicitId}" not found. Available: ${projects.map((p) => `${p.name} (${p.id})`).join(', ')}`,
    )
  }
  return projects[0].id
}

async function resolveWorkflow(nameOrId) {
  if (!nameOrId || nameOrId === 'auto') return { id: 'auto', workflow: null }
  const list = await req('GET', '/comfy/workflows')
  if (!Array.isArray(list)) throw new Error('Failed to list ComfyUI workflows')
  const q = String(nameOrId).trim().toLowerCase()
  const exact = list.find((w) => w.id === nameOrId || String(w.name).trim().toLowerCase() === q)
  if (exact) return { id: exact.id, workflow: exact }
  const partial = list.find((w) => String(w.name).toLowerCase().includes(q))
  if (partial) return { id: partial.id, workflow: partial }
  throw new Error(
    `Workflow "${nameOrId}" not found. Available: ${list.map((w) => `[${w.category}] ${w.name} (${w.id})`).join(', ')}`,
  )
}

function classifyFile(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const imageMimes = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.exr': 'image/x-exr',
  }
  const videoMimes = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.m4v': 'video/x-m4v',
  }
  const audioMimes = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.opus': 'audio/opus',
  }
  if (imageMimes[ext]) return { kind: 'image', mime: imageMimes[ext] }
  if (videoMimes[ext]) return { kind: 'video', mime: videoMimes[ext] }
  if (audioMimes[ext]) return { kind: 'audio', mime: audioMimes[ext] }
  if (['.txt', '.md', '.text', '.markdown', '.json', '.csv'].includes(ext)) {
    return { kind: 'document', mime: 'text/plain; charset=utf-8' }
  }
  return { kind: 'unsupported', mime: 'application/octet-stream' }
}

function assetDiskPath(projectId, assetIdOrUrl) {
  if (!assetIdOrUrl) return ''
  let filename = assetIdOrUrl
  const idx = String(assetIdOrUrl).indexOf('/assets/')
  if (idx !== -1) {
    filename = String(assetIdOrUrl).slice(idx + '/assets/'.length).split('?')[0]
  }
  if (!filename) return ''
  const full = path.join(DATA_DIR, 'projects', projectId, 'assets', path.basename(filename))
  return fs.existsSync(full) ? full : full
}

const QA_PREVIEW_DIR = path.join(os.tmpdir(), 'sc-qa')

// 返回可供 view_file 直接查看的轻量审图路径：
// - 视频保持原路径（供 ffmpeg 抽帧或子代理检查，切勿在主对话直接 view_file 视频）
// - 图片（含 .exr 对应的 _preview.png）自动转成缓存的长边 <=960px JPG（约 30-250 KB），避免几 MB PNG 拖慢多轮对话
function assetViewPath(fullPath) {
  if (!fullPath) return ''
  const ext = path.extname(fullPath).toLowerCase()
  if (['.mp4', '.webm', '.mov'].includes(ext)) return fullPath

  let srcPath = ''
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    srcPath = fullPath
  } else {
    const base = fullPath.slice(0, -ext.length)
    for (const suffix of ['_preview.png', '_thumb.jpg']) {
      if (fs.existsSync(base + suffix)) {
        srcPath = base + suffix
        break
      }
    }
  }
  if (!srcPath || !fs.existsSync(srcPath)) return fullPath

  try {
    const srcStat = fs.statSync(srcPath)
    const srcExt = path.extname(srcPath).toLowerCase()
    if ((srcExt === '.jpg' || srcExt === '.jpeg') && srcStat.size <= 300 * 1024) {
      return srcPath
    }

    fs.mkdirSync(QA_PREVIEW_DIR, { recursive: true })
    const projectTag = path.basename(path.dirname(path.dirname(srcPath))) || 'asset'
    const stem = path.basename(srcPath, srcExt)
    const qaPath = path.join(QA_PREVIEW_DIR, `${projectTag}_${stem}_960.jpg`)

    if (fs.existsSync(qaPath)) {
      const qaStat = fs.statSync(qaPath)
      if (qaStat.size > 0 && qaStat.mtimeMs >= srcStat.mtimeMs) {
        return qaPath
      }
    }

    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-i',
        srcPath,
        '-vf',
        "scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease",
        '-q:v',
        '3',
        qaPath,
      ],
      { stdio: 'ignore', timeout: 15000 },
    )
    if (fs.existsSync(qaPath) && fs.statSync(qaPath).size > 0) {
      return qaPath
    }
  } catch {
    // Fallback to full preview if ffmpeg is unavailable or fails
  }
  return srcPath
}

function findFreeCanvasSlot(nodes, anchorX, anchorY, targetW = 260, targetH = 150) {
  const GAP_X = 64
  const GAP_Y = 36
  const MAX_COL_SPAN = 1400
  const halfGapX = GAP_X / 2

  const boxes = (nodes || [])
    .filter((n) => n.type !== 'group')
    .map((n) => ({
      x: Number(n.x || 0),
      y: Number(n.y || 0),
      w: Math.max(80, Number(n.width || 260)),
      h: Math.max(60, Number(n.height || 150)),
    }))

  let colX = Math.round(anchorX)
  const baseY = Math.round(anchorY)

  for (let col = 0; col < 24; col++) {
    let y = baseY
    for (let step = 0; step < 64; step++) {
      const colliders = boxes.filter(
        (b) =>
          colX < b.x + b.w + halfGapX &&
          colX + targetW + halfGapX > b.x &&
          y < b.y + b.h + GAP_Y &&
          y + targetH + GAP_Y > b.y,
      )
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

const GROUP_PAD_X = 40
const GROUP_PAD_TOP = 56
const GROUP_PAD_BOTTOM = 40
const GROUP_MIN_W = 280
const GROUP_MIN_H = 180
const GROUP_PRESET_COLORS = ['#c89b5e', '#4a80d4', '#3ea074', '#8b68c8', '#d45d52', '#737984']

function hslToHex(h, s, l) {
  const sNorm = s / 100
  const lNorm = l / 100
  const k = (n) => (n + h / 30) % 12
  const a = sNorm * Math.min(lNorm, 1 - lNorm)
  const f = (n) => Math.round(255 * (lNorm - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
  const toHex = (v) => v.toString(16).padStart(2, '0')
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`
}

function pickDistinctGroupColor(nodes) {
  const used = new Set()
  for (const n of nodes || []) {
    if (n?.type !== 'group') continue
    let rawColor = ''
    if (n.data && typeof n.data === 'object') {
      rawColor = String(n.data.color || '')
    } else if (typeof n.data === 'string') {
      rawColor = String(safeJSONParse(n.data, {})?.color || '')
    }
    const normalized = !rawColor || rawColor === 'var(--group-default)' ? '#c89b5e' : rawColor.trim().toLowerCase()
    if (normalized.startsWith('#')) used.add(normalized)
  }
  const unused = GROUP_PRESET_COLORS.filter((c) => !used.has(c.toLowerCase()))
  if (unused.length > 0) {
    return unused[Math.floor(Math.random() * unused.length)]
  }
  const baseHue = Math.floor(Math.random() * 360)
  for (let i = 0; i < 36; i++) {
    const candidate = hslToHex(Math.round((baseHue + i * 137.508) % 360), 56, 56).toLowerCase()
    if (!used.has(candidate)) return candidate
  }
  return GROUP_PRESET_COLORS[Math.floor(Math.random() * GROUP_PRESET_COLORS.length)]
}

async function resolveOrCreateGroup(projectId, groupRef, canvasCache = null, hintPos = null, color = '') {
  const ref = String(groupRef || '').trim()
  if (!ref) return ''
  const canvas = canvasCache || (await req('GET', '/canvas', { projectId }))
  if (!canvas.nodes) canvas.nodes = []

  const existing =
    canvas.nodes.find((n) => n.type === 'group' && n.id === ref) ||
    canvas.nodes.find((n) => n.type === 'group' && String(n.title || '').trim() === ref)
  if (existing) return existing.id

  const resolvedColor = color || pickDistinctGroupColor(canvas.nodes)
  const anchor = hintPos || findFreeCanvasSlot(canvas.nodes, 180, 180, 400, 260)
  const gx = Math.round(Number(anchor.x || 180) - GROUP_PAD_X)
  const gy = Math.round(Number(anchor.y || 180) - GROUP_PAD_TOP)
  const gw = Math.max(400, GROUP_MIN_W)
  const gh = Math.max(260, GROUP_MIN_H)
  const groupId = ref.startsWith('group-') ? ref : `group-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`

  await req('POST', '/nodes', {
    projectId,
    highlightNodeId: groupId,
    body: {
      id: groupId,
      type: 'group',
      x: gx,
      y: gy,
      width: gw,
      height: gh,
      title: ref,
      data: JSON.stringify({ color: resolvedColor, opacity: 0.12 }),
      collapsed: false,
      group_id: '',
    },
  })

  canvas.nodes.push({
    id: groupId,
    type: 'group',
    x: gx,
    y: gy,
    width: gw,
    height: gh,
    title: ref,
    data: JSON.stringify({ color: resolvedColor, opacity: 0.12 }),
    group_id: '',
  })

  return groupId
}

async function expandGroupToFit(projectId, groupId, canvasCache = null, opts = {}) {
  const gid = String(groupId || '').trim()
  if (!gid) return null
  const canvas = canvasCache || (await req('GET', '/canvas', { projectId }))
  const nodes = canvas.nodes || []
  const groupNode = nodes.find((n) => n.id === gid && n.type === 'group')
  if (!groupNode) return null
  const members = nodes.filter((n) => n.type !== 'group' && n.group_id === gid)
  if (members.length === 0) return null

  const minX = Math.min(...members.map((m) => Number(m.x || 0)))
  const minY = Math.min(...members.map((m) => Number(m.y || 0)))
  const maxX = Math.max(...members.map((m) => Number(m.x || 0) + Math.max(80, Number(m.width || 260))))
  const maxY = Math.max(...members.map((m) => Number(m.y || 0) + Math.max(40, Number(m.height || 140))))

  const reqMinX = Math.round(minX - GROUP_PAD_X)
  const reqMinY = Math.round(minY - GROUP_PAD_TOP)
  const reqMaxX = Math.round(maxX + GROUP_PAD_X)
  const reqMaxY = Math.round(maxY + GROUP_PAD_BOTTOM)

  const curX = Math.round(Number(groupNode.x || 0))
  const curY = Math.round(Number(groupNode.y || 0))
  const curW = Math.round(Math.max(GROUP_MIN_W, Number(groupNode.width || GROUP_MIN_W)))
  const curH = Math.round(Math.max(GROUP_MIN_H, Number(groupNode.height || GROUP_MIN_H)))

  let nextX, nextY, nextW, nextH
  if (opts.shrinkToFit) {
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

  groupNode.x = nextX
  groupNode.y = nextY
  groupNode.width = nextW
  groupNode.height = nextH

  await req('PUT', `/nodes/${encodeURIComponent(gid)}`, {
    projectId,
    body: { x: nextX, y: nextY, width: nextW, height: nextH },
  })

  return { x: nextX, y: nextY, width: nextW, height: nextH }
}

async function calcPosition(
  projectId,
  fromNodeIds,
  flags,
  canvasCache = null,
  batchIndex = 0,
  batchTotal = 1,
  targetW = 260,
  targetH = 150,
) {
  const w = Number(flags.width || targetW || 260)
  const h = Number(flags.height || targetH || 150)
  const canvas = canvasCache || (await req('GET', '/canvas', { projectId }))
  if (!canvas.nodes) canvas.nodes = []
  const nodes = canvas.nodes
  const entityNodes = nodes.filter((n) => n.type !== 'group')

  const validParents = fromNodeIds
    .map((id) => entityNodes.find((n) => n.id === id) || nodes.find((n) => n.id === id))
    .filter(Boolean)

  const computeWorkspaceSlot = () => {
    if (validParents.length > 0) {
      const rightMostX = Math.max(...validParents.map((p) => (p.x || 0) + (p.width || 260)))
      const rightCluster = validParents.filter((p) => (p.x || 0) + (p.width || 260) >= rightMostX - 240)
      const anchorY = Math.min(...rightCluster.map((p) => p.y || 0))
      return findFreeCanvasSlot(nodes, rightMostX + 120, anchorY, w, h)
    }

    if (entityNodes.length === 0) {
      const col = batchIndex % 4
      const row = Math.floor(batchIndex / 4)
      return { x: 180 + col * (w + 64), y: 180 + row * (h + 48) }
    }

    const minX = Math.min(...entityNodes.map((n) => n.x || 0))
    const maxX = Math.max(...entityNodes.map((n) => (n.x || 0) + (n.width || 260)))
    const maxY = Math.max(...entityNodes.map((n) => (n.y || 0) + (n.height || 150)))
    const WORKSPACE_MAX_W = 2200

    if (batchTotal > 1 || maxX - minX > WORKSPACE_MAX_W) {
      const col = batchIndex % 4
      const row = Math.floor(batchIndex / 4)
      const anchorX = minX + col * (w + 64)
      const anchorY = maxY + 100 + row * (h + 48)
      return findFreeCanvasSlot(nodes, anchorX, anchorY, w, h)
    }

    const rightCluster = entityNodes.filter((n) => (n.x || 0) + (n.width || 260) >= maxX - 600)
    const refNodes = rightCluster.length > 0 ? rightCluster : entityNodes
    const topY = Math.min(...refNodes.map((n) => n.y || 0))
    return findFreeCanvasSlot(nodes, maxX + 100, topY, w, h)
  }

  const groupRef = String(flags.group || '').trim()

  // 指定了显式坐标
  if (flags.x !== undefined && flags.y !== undefined) {
    const pos = { x: Number(flags.x), y: Number(flags.y) + batchIndex * (h + 36) }
    const groupId = groupRef ? await resolveOrCreateGroup(projectId, groupRef, canvas, pos) : ''
    return { ...pos, groupId, canvas }
  }

  // 指定了 --group 时，优先按标题/ID 匹配或新建组，并将节点放入组内空位（即使用 --from 也不跑出组外）
  if (groupRef) {
    const existingGroup =
      nodes.find((n) => n.type === 'group' && n.id === groupRef) ||
      nodes.find((n) => n.type === 'group' && String(n.title || '').trim() === groupRef)

    if (existingGroup) {
      const members = entityNodes.filter((n) => n.group_id === existingGroup.id)
      let pos
      if (members.length > 0) {
        const sameGroupParents = validParents.filter((p) => p.group_id === existingGroup.id)
        if (sameGroupParents.length > 0) {
          const rightMostX = Math.max(...sameGroupParents.map((p) => (p.x || 0) + (p.width || 260)))
          const topY = Math.min(...sameGroupParents.map((p) => p.y || 0))
          pos = findFreeCanvasSlot(nodes, rightMostX + 64, topY, w, h)
        } else {
          const gMinX = Math.min(...members.map((m) => m.x || 0))
          const gMinY = Math.min(...members.map((m) => m.y || 0))
          const gMaxX = Math.max(...members.map((m) => (m.x || 0) + (m.width || 260)))
          const gMaxY = Math.max(...members.map((m) => (m.y || 0) + (m.height || 150)))
          if (gMaxX - gMinX < 1400) {
            pos = findFreeCanvasSlot(nodes, gMaxX + 64, gMinY, w, h)
          } else {
            pos = findFreeCanvasSlot(nodes, gMinX, gMaxY + 64, w, h)
          }
        }
      } else {
        pos = findFreeCanvasSlot(nodes, (existingGroup.x || 0) + GROUP_PAD_X, (existingGroup.y || 0) + GROUP_PAD_TOP, w, h)
      }
      return { ...pos, groupId: existingGroup.id, canvas }
    }

    // 组尚不存在：先找自由区锚点并围绕它创建新组
    const hintPos = computeWorkspaceSlot()
    const createdGroupId = await resolveOrCreateGroup(projectId, groupRef, canvas, hintPos)
    return { ...hintPos, groupId: createdGroupId, canvas }
  }

  const pos = computeWorkspaceSlot()
  return { ...pos, groupId: '', canvas }
}

async function ensureEdges(projectId, sourceIds, targetId, edgeType = 'reference', note = '', existingEdges = []) {
  const uniqueSources = Array.from(new Set(sourceIds.filter((s) => s && s !== targetId)))
  for (const srcId of uniqueSources) {
    const already = existingEdges.some((e) => e.source === srcId && e.target === targetId)
    if (already) continue
    await req('POST', '/edges', {
      projectId,
      body: {
        id: `e-${srcId}-${targetId}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        source: srcId,
        target: targetId,
        type: edgeType,
        note,
      },
    })
  }
}

async function createSingleDoc(projectId, item, canvasCache, batchIndex = 0, batchTotal = 1) {
  const title = item.title || '新文档'
  const content = item.content || ''
  const fromIds = parseCSV(item.from)
  const targetW = Number(item.width || 260)
  const targetH = Number(item.height || 150)
  const placed = await calcPosition(projectId, fromIds, item, canvasCache, batchIndex, batchTotal, targetW, targetH)
  const resolvedCanvas = placed.canvas || canvasCache
  const groupId = placed.groupId || ''
  const nodeId = item.id || `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

  const summary = item.summary || ''
  const roles = parseCSV(item.roles)
  const flatPreview = summary || content.replace(/\s+/g, ' ').trim().slice(0, 60)
  const nodeData = { title, preview: flatPreview }
  if (summary) nodeData.summary = summary
  if (roles.length > 0) nodeData.roles = roles

  await req('POST', '/nodes', {
    projectId,
    body: {
      id: nodeId,
      type: 'document',
      x: placed.x,
      y: placed.y,
      width: targetW,
      height: targetH,
      title,
      data: JSON.stringify(nodeData),
      collapsed: false,
      group_id: groupId,
    },
  })

  if (resolvedCanvas?.nodes) {
    resolvedCanvas.nodes.push({
      id: nodeId,
      type: 'document',
      x: placed.x,
      y: placed.y,
      width: targetW,
      height: targetH,
      group_id: groupId,
    })
  }

  await req('POST', '/docs', {
    projectId,
    highlightNodeId: nodeId,
    body: { node_id: nodeId, title, content, html: '' },
  })

  if (summary || roles.length > 0) {
    await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
      projectId,
      highlightNodeId: nodeId,
      body: { title, data: JSON.stringify(nodeData) },
    })
  }

  if (fromIds.length > 0) {
    await ensureEdges(
      projectId,
      fromIds,
      nodeId,
      item['edge-type'] || item.edgeType || 'inherit',
      item['edge-note'] || item.edgeNote || '',
      resolvedCanvas?.edges || [],
    )
  }

  if (groupId) {
    await expandGroupToFit(projectId, groupId, resolvedCanvas)
  }

  return { node_id: nodeId, title, x: placed.x, y: placed.y, group_id: groupId }
}

async function uploadMediaNode(projectId, filePath, opts = {}, canvasCache = null) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`)
  }
  const detected = classifyFile(filePath)
  const kind = opts.type && opts.type !== 'auto' ? opts.type : detected.kind
  if (kind === 'unsupported') {
    throw new Error(`Unsupported file type: ${filePath}`)
  }

  const filename = path.basename(filePath)
  const title = opts.title || filename.replace(/\.[^.]+$/, '')

  if (kind === 'document') {
    const content = fs.readFileSync(filePath, 'utf8')
    return createSingleDoc(projectId, { ...opts, title, content }, canvasCache)
  }

  const fromIds = parseCSV(opts.from)
  const buf = fs.readFileSync(filePath)

  if (!opts['no-dedup'] && !opts.id) {
    const targetHash = crypto.createHash('sha256').update(buf).digest('hex')
    const dedupCanvas = canvasCache || (await req('GET', '/canvas', { projectId }))
    for (const n of dedupCanvas?.nodes || []) {
      if (n.type !== kind) continue
      const ref = getNodeMediaRef(n)
      const diskPath = assetDiskPath(projectId, ref?.assetId || ref?.url || '')
      if (!diskPath || !fs.existsSync(diskPath)) continue
      if (!n._sha256) {
        n._sha256 = crypto.createHash('sha256').update(fs.readFileSync(diskPath)).digest('hex')
      }
      if (n._sha256 === targetHash) {
        if (fromIds.length > 0) {
          await ensureEdges(
            projectId,
            fromIds,
            n.id,
            opts['edge-type'] || 'reference',
            opts['edge-note'] || '',
            dedupCanvas?.edges || [],
          )
        }
        return {
          node_id: n.id,
          type: n.type,
          title: n.title || title,
          group_id: n.group_id || '',
          url: ref?.url || '',
          asset_id: ref?.assetId || '',
          asset_path: diskPath,
          view_path: assetViewPath(diskPath),
          width: n.width,
          height: n.height,
          deduplicated: true,
          node: n,
        }
      }
    }
    canvasCache = dedupCanvas
  }

  const defaultW = kind === 'video' ? 360 : kind === 'audio' ? 280 : 320
  const defaultH = kind === 'video' ? 203 : kind === 'audio' ? 120 : 240
  const placed = await calcPosition(projectId, fromIds, opts, canvasCache, 0, 1, defaultW, defaultH)
  const resolvedCanvas = placed.canvas || canvasCache
  const groupId = placed.groupId || ''
  const nodeId = opts.id || `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

  const form = new FormData()
  form.append('file', new Blob([buf], { type: detected.mime }), filename)
  form.append('id', nodeId)
  form.append('type', kind)
  form.append('title', title)
  form.append('x', String(placed.x))
  form.append('y', String(placed.y))
  if (opts.width) form.append('width', String(opts.width))
  if (opts.height) form.append('height', String(opts.height))

  const created = await req('POST', '/nodes/upload', {
    projectId,
    highlightNodeId: nodeId,
    body: form,
    isForm: true,
  })

  const finalId = created.id || nodeId
  if (groupId) {
    await req('PUT', `/nodes/${encodeURIComponent(finalId)}`, {
      projectId,
      highlightNodeId: finalId,
      body: { group_id: groupId },
    })
  }

  if (resolvedCanvas?.nodes) {
    resolvedCanvas.nodes.push({
      id: finalId,
      type: created.type || kind,
      x: created.x ?? placed.x,
      y: created.y ?? placed.y,
      width: created.width || defaultW,
      height: created.height || defaultH,
      group_id: groupId,
    })
  }

  if (groupId) {
    await expandGroupToFit(projectId, groupId, resolvedCanvas)
  }

  if (fromIds.length > 0) {
    await ensureEdges(
      projectId,
      fromIds,
      finalId,
      opts['edge-type'] || 'reference',
      opts['edge-note'] || '',
      resolvedCanvas?.edges || [],
    )
  }

  const parsedData = safeJSONParse(created.data, {})
  return {
    node_id: finalId,
    type: created.type || kind,
    title: created.title || title,
    group_id: groupId,
    url: parsedData.url || '',
    asset_id: parsedData.asset_id || '',
    asset_path: assetDiskPath(projectId, parsedData.asset_id || parsedData.url),
    view_path: assetViewPath(assetDiskPath(projectId, parsedData.asset_id || parsedData.url)),
    width: created.width,
    height: created.height,
    node: groupId ? { ...created, group_id: groupId } : created,
  }
}

function getNodeMediaRef(node) {
  if (!node) return null
  const d = safeJSONParse(node.data, {})
  const url = d.url || d.base64 || ''
  if (!url) return null
  const isVideo =
    node.type === 'video' ||
    (node.type === 'ai_video' && (d.media_type === 'video' || /\.(mp4|webm|mov|mkv)(\?|$)/i.test(url))) ||
    (node.type === 'ai_image' && (d.media_type === 'video' || /\.(mp4|webm|mov|mkv)(\?|$)/i.test(url)))
  const isAudio = node.type === 'audio'
  const isImage = !isVideo && !isAudio && (node.type === 'image' || node.type === 'ai_image' || node.type === 'ai_video')
  return {
    nodeId: node.id,
    title: node.title || d.title || node.id,
    url,
    kind: isVideo ? 'video' : isAudio ? 'audio' : isImage ? 'image' : 'other',
    y: node.y || 0,
    x: node.x || 0,
  }
}

function parseVideoSpecArg(rawEntry) {
  // Supports: "nodeId", "nodeId:video", "nodeId:audio", "nodeId:both", "/abs/path.mp4:video", "/api/projects/.../assets/x.mp4:audio"
  const m = rawEntry.match(/^(.*):(video|audio|both)$/i)
  if (m) {
    const mode = m[2].toLowerCase()
    return {
      ref: m[1].trim(),
      include_video: mode === 'both' || mode === 'video',
      include_audio: mode === 'both' || mode === 'audio',
    }
  }
  return { ref: rawEntry.trim(), include_video: true, include_audio: true }
}

async function resolveMediaInput(projectId, ref, expectedKind, canvas) {
  const nodes = canvas.nodes || []
  // 1. Direct URL or data URI
  if (ref.startsWith('/api/') || ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('data:')) {
    return { url: ref, nodeId: null }
  }
  // 2. Existing canvas node ID
  const node = nodes.find((n) => n.id === ref)
  if (node) {
    const media = getNodeMediaRef(node)
    if (!media) throw new Error(`Node "${ref}" has no media url/base64`)
    return { url: media.url, nodeId: node.id }
  }
  // 3. Existing local file path -> auto-upload as canvas media node
  if (fs.existsSync(ref)) {
    const uploaded = await uploadMediaNode(projectId, ref, { type: expectedKind }, canvas)
    if (uploaded.node) nodes.push(uploaded.node)
    return { url: uploaded.url, nodeId: uploaded.node_id }
  }
  throw new Error(`Reference media "${ref}" is neither a canvas node ID, asset URL, nor existing file path`)
}

async function handleGenerateMedia(projectId, mediaMode, flags) {
  const isVideo = mediaMode === 'video'
  const prompt = (flags.prompt || '').trim()
  if (!prompt) throw new Error(`Missing --prompt for gen-${mediaMode}`)

  const canvas = await req('GET', '/canvas', { projectId })
  const nodes = canvas.nodes || []
  const edges = canvas.edges || []

  const existingNodeId = flags.node || ''
  const existingNode = existingNodeId ? nodes.find((n) => n.id === existingNodeId) : null
  const existingData = existingNode ? safeJSONParse(existingNode.data, {}) : {}

  const wfRes = await resolveWorkflow(flags.workflow || existingData.workflow_id || 'auto')
  const fromIds = parseCSV(flags.from)

  // Parse explicit overrides / ignored nodes / guide frame seconds
  const paramOverrides = flags.overrides
    ? safeJSONParse(flags.overrides, {})
    : existingData.param_overrides || {}
  const ignoredNodes = flags['ignore-nodes']
    ? parseCSV(flags['ignore-nodes'])
    : Array.isArray(existingData.ignored_nodes)
      ? existingData.ignored_nodes
      : []
  const guideFrameSeconds = flags['guide-seconds']
    ? parseNumberCSV(flags['guide-seconds'])
    : Array.isArray(existingData.guide_frame_seconds)
      ? existingData.guide_frame_seconds
      : []

  // Resolve explicit ref inputs if supplied
  const explicitImageRefs = parseCSV(flags['ref-images'])
  const explicitVideoRefs = parseCSV(flags['ref-videos'])
  const explicitAudioRefs = parseCSV(flags['ref-audio'])

  const imageUrls = []
  const videoSpecs = []
  const audioUrls = []
  const videoMediaToggles = { ...(existingData.video_media_toggles || {}) }
  const extraLinkNodeIds = [...fromIds]

  for (const r of explicitImageRefs) {
    const resolved = await resolveMediaInput(projectId, r, 'image', canvas)
    imageUrls.push(resolved.url)
    if (resolved.nodeId) extraLinkNodeIds.push(resolved.nodeId)
  }
  for (const raw of explicitVideoRefs) {
    const spec = parseVideoSpecArg(raw)
    const resolved = await resolveMediaInput(projectId, spec.ref, 'video', canvas)
    videoSpecs.push({
      url: resolved.url,
      include_video: spec.include_video,
      include_audio: spec.include_audio,
    })
    if (resolved.nodeId) {
      extraLinkNodeIds.push(resolved.nodeId)
      videoMediaToggles[resolved.nodeId] = {
        video: spec.include_video,
        audio: spec.include_audio,
      }
    }
  }
  for (const r of explicitAudioRefs) {
    const resolved = await resolveMediaInput(projectId, r, 'audio', canvas)
    audioUrls.push(resolved.url)
    if (resolved.nodeId) extraLinkNodeIds.push(resolved.nodeId)
  }

  // If no explicit ref-* flags were passed for a modality, auto-collect from --from & existing incoming edges
  const upstreamCandidateIds = new Set(fromIds)
  if (existingNodeId) {
    for (const e of edges) {
      if (e.target === existingNodeId) upstreamCandidateIds.add(e.source)
    }
  }
  const upstreamMedia = Array.from(upstreamCandidateIds)
    .map((id) => getNodeMediaRef(nodes.find((n) => n.id === id)))
    .filter(Boolean)
    .sort((a, b) => a.y - b.y || a.x - b.x)

  if (explicitImageRefs.length === 0) {
    for (const m of upstreamMedia) {
      if (m.kind === 'image') imageUrls.push(m.url)
    }
  }
  if (explicitVideoRefs.length === 0) {
    for (const m of upstreamMedia) {
      if (m.kind === 'video') {
        const t = videoMediaToggles[m.nodeId] || {}
        const incV = t.video !== false
        const incA = t.audio !== false
        if (incV || incA) {
          videoSpecs.push({ url: m.url, include_video: incV, include_audio: incA })
        }
      }
    }
  }
  if (explicitAudioRefs.length === 0) {
    for (const m of upstreamMedia) {
      if (m.kind === 'audio') audioUrls.push(m.url)
    }
  }

  // Create or reuse canvas node BEFORE running ComfyUI so the user sees it appear immediately
  const ratio = flags.ratio || existingData.aspectRatio || 'workflow'
  const cardDefaultSize = RATIO_SIZES[ratio] || (isVideo ? { w: 360, h: 203 } : { w: 320, h: 240 })
  const nodeType = isVideo ? 'ai_video' : 'ai_image'
  const nodeId = existingNodeId || `${nodeType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const title =
    flags.title ||
    existingNode?.title ||
    existingData.title ||
    `${isVideo ? 'AI 视频' : 'AI 配图'}：${prompt.slice(0, 14)}`

  const preNodeData = {
    ...existingData,
    title,
    prompt,
    media_mode: mediaMode,
    workflow_id: wfRes.id,
    ...(wfRes.workflow ? { workflow_name: wfRes.workflow.name } : {}),
    ...(Object.keys(paramOverrides).length > 0 ? { param_overrides: paramOverrides } : {}),
    ...(ignoredNodes.length > 0 ? { ignored_nodes: ignoredNodes } : {}),
    ...(Object.keys(videoMediaToggles).length > 0 ? { video_media_toggles: videoMediaToggles } : {}),
    ...(guideFrameSeconds.length > 0 ? { guide_frame_seconds: guideFrameSeconds } : {}),
  }

  let targetGroupId = existingNode ? String(existingNode.group_id || '') : ''
  if (!existingNode) {
    const placed = await calcPosition(projectId, extraLinkNodeIds, flags, canvas, 0, 1, cardDefaultSize.w, cardDefaultSize.h)
    targetGroupId = placed.groupId || ''
    await req('POST', '/nodes', {
      projectId,
      highlightNodeId: nodeId,
      body: {
        id: nodeId,
        type: nodeType,
        x: placed.x,
        y: placed.y,
        width: cardDefaultSize.w,
        height: cardDefaultSize.h,
        title,
        data: JSON.stringify(preNodeData),
        collapsed: false,
        group_id: targetGroupId,
      },
    })
    canvas.nodes.push({
      id: nodeId,
      type: nodeType,
      x: placed.x,
      y: placed.y,
      width: cardDefaultSize.w,
      height: cardDefaultSize.h,
      group_id: targetGroupId,
    })
    if (targetGroupId) {
      await expandGroupToFit(projectId, targetGroupId, canvas)
    }
  } else {
    if (flags.group) {
      targetGroupId = await resolveOrCreateGroup(projectId, flags.group, canvas, {
        x: existingNode.x || 180,
        y: existingNode.y || 180,
      })
      existingNode.group_id = targetGroupId
    }
    await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
      projectId,
      highlightNodeId: nodeId,
      body: {
        title,
        data: JSON.stringify(preNodeData),
        ...(flags.group ? { group_id: targetGroupId } : {}),
      },
    })
    if (targetGroupId) {
      await expandGroupToFit(projectId, targetGroupId, canvas)
    }
  }

  if (extraLinkNodeIds.length > 0) {
    await ensureEdges(
      projectId,
      extraLinkNodeIds,
      nodeId,
      flags['edge-type'] || 'reference',
      flags['edge-note'] || '',
      edges,
    )
  }

  // Submit async ComfyUI generation (backend detaches from HTTP ctx, saves asset, updates canvas node, and pushes SSE)
  const taskId = `agent_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const finalW = isVideo ? 360 : 320

  const submitRes = await req('POST', '/comfy/generate', {
    projectId,
    body: {
      task_id: taskId,
      async: true,
      node_id: nodeId,
      title,
      node_width: finalW,
      workflow_id: wfRes.id,
      prompt,
      negative_prompt: flags.negative || '',
      aspect_ratio: ratio,
      size: flags.size || '',
      width: flags.width ? Number(flags.width) : 0,
      height: flags.height ? Number(flags.height) : 0,
      steps: flags.steps ? Number(flags.steps) : 0,
      cfg: flags.cfg ? Number(flags.cfg) : 0,
      seed: flags.seed !== undefined ? Number(flags.seed) : -1,
      image_urls: imageUrls,
      video_urls: videoSpecs.map((s) => s.url),
      video_specs: videoSpecs.length > 0 ? videoSpecs : undefined,
      audio_urls: audioUrls.length > 0 ? audioUrls : undefined,
      guide_frame_seconds: guideFrameSeconds.length > 0 ? guideFrameSeconds : undefined,
      media_mode: mediaMode,
      param_overrides: Object.keys(paramOverrides).length > 0 ? paramOverrides : undefined,
      ignored_nodes: ignoredNodes.length > 0 ? ignoredNodes : undefined,
    },
  })

  if (flags['no-wait']) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          accepted: true,
          async: true,
          task_id: submitRes.task_id || taskId,
          project_id: projectId,
          node_id: nodeId,
          node_type: nodeType,
          title,
          status: submitRes.status || 'queued',
        },
        null,
        2,
      ),
    )
    return
  }

  // Poll /comfy/progress locally inside Node (0 LLM tokens, no 5m headersTimeout)
  let genRes = submitRes
  if (submitRes.accepted && !submitRes.url) {
    let lastProgressMsg = ''
    let consecutiveErrors = 0
    let idleStreak = 0
    while (true) {
      try {
        const prog = await req('GET', `/comfy/progress/${encodeURIComponent(taskId)}`)
        consecutiveErrors = 0
        const msg =
          prog.max_steps > 0 && prog.step > 0
            ? `[comfy] ${prog.step}/${prog.max_steps} steps`
            : prog.message
              ? `[comfy] ${prog.message}`
              : ''
        if (msg && msg !== lastProgressMsg) {
          lastProgressMsg = msg
          console.error(msg)
        }
        if (prog.status === 'completed' && prog.result) {
          genRes = prog.result
          break
        }
        if (prog.status === 'error') {
          throw new Error(prog.error || prog.message || 'ComfyUI generation failed')
        }
        if (prog.status === 'idle') {
          idleStreak += 1
          if (idleStreak >= 15) {
            throw new Error(`Task ${taskId} disappeared from backend progress tracker`)
          }
        } else {
          idleStreak = 0
        }
      } catch (err) {
        consecutiveErrors += 1
        if (err.message?.includes('ComfyUI') || err.message?.includes('disappeared') || consecutiveErrors >= 10) {
          throw err
        }
      }
      await new Promise((r) => setTimeout(r, 2000))
    }
  } else {
    const finalH =
      genRes.width > 0 && genRes.height > 0
        ? Math.round(finalW / (genRes.width / genRes.height))
        : cardDefaultSize.h
    await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
      projectId,
      highlightNodeId: nodeId,
      body: {
        title,
        width: finalW,
        height: finalH,
        data: JSON.stringify({
          ...preNodeData,
          url: genRes.url,
          asset_id: genRes.asset_id,
          media_type: genRes.media_type || mediaMode,
          width: genRes.width || finalW,
          height: genRes.height || finalH,
          seed_used: genRes.seed_used,
          workflow_id: genRes.workflow_id || wfRes.id,
          workflow_name: genRes.workflow_name || preNodeData.workflow_name || '',
        }),
      },
    })
  }

  if (targetGroupId) {
    await expandGroupToFit(projectId, targetGroupId)
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        task_id: taskId,
        project_id: projectId,
        node_id: nodeId,
        node_type: nodeType,
        group_id: targetGroupId,
        title,
        url: genRes.url,
        asset_id: genRes.asset_id,
        asset_path: assetDiskPath(projectId, genRes.asset_id || genRes.url),
        view_path: assetViewPath(assetDiskPath(projectId, genRes.asset_id || genRes.url)),
        media_type: genRes.media_type || mediaMode,
        width: genRes.width,
        height: genRes.height,
        seed_used: genRes.seed_used,
        workflow_id: genRes.workflow_id,
        workflow_name: genRes.workflow_name,
        ref_counts: {
          images: imageUrls.length,
          videos: videoSpecs.length,
          audios: audioUrls.length,
        },
      },
      null,
      2,
    ),
  )
}

function printUsage() {
  console.log(`Smart Alliance 2.0 — Antigravity × ComfyUI CLI Bridge

Projects & Canvas:
  projects
  create-project "<name>"
  canvas [--project <nameOrId>] [--summary]
  search "<query>" [--project <nameOrId>]
  get-doc <nodeId> [--project <nameOrId>]
  context <nodeId> [--mode static|dynamic] [--message "<query>"] [--project <nameOrId>]

Documents, Media & Graph Editing:
  add-doc --title "<t>" --content "<md>" [--summary "<s>"] [--roles "r1,r2"] [--from "id1,id2"] [--edge-type inherit|reference|conflict|weak] [--edge-note "<n>"] [--x <n> --y <n>] [--project <p>]
  batch-add-doc --json '<jsonArray>' | --file <path> [--project <p>]
  update-doc <nodeId> [--title "<t>"] [--content "<md>"] [--summary "<s>"] [--roles "r1,r2"] [--project <p>]
  add-media --file <path> [--type auto|image|video|audio|document] [--title "<t>"] [--from "id1,id2"] [--edge-type reference] [--x <n> --y <n>] [--project <p>]
  add-image / add-video / add-audio (aliases of add-media)
  update-node <nodeId> [--title "<t>"] [--x <n> --y <n> --width <n> --height <n>] [--data '<json>'] [--project <p>]
  delete-node <nodeId> [--project <p>]
  link <sourceId> <targetId> [--type inherit|reference|conflict|weak] [--note "<n>"] [--project <p>]
  group --title "<name>" --nodes "id1,id2,..." [--color "#c89b5e"] [--project <p>]
  focus <nodeId> [--project <p>]
  assets-gc [--project <p>]

ComfyUI Engine & Workflows:
  comfy-status
  comfy-tasks [--project <p>]
  comfy-progress <taskId>
  comfy-workflows [--category t2i|edit|multi|universal|video]
  comfy-import --file <apiJsonPath> [--name "<name>"] [--category auto|t2i|edit|multi|universal|video] [--default]
  comfy-inspect <workflowNameOrId>
  comfy-preview <workflowNameOrId> [--images <n>] [--videos "both,video"] [--audios <n>] [--guide-seconds "1.5,3.0"]
  rewrite-prompt --text "<scene>" [--ref-count <n>] [--project <p>]

AI Image & AI Video Generation (Async ComfyUI → Smart Alliance):
  gen-image --prompt "<prompt>" [--project <p>] [--node <existingId>] [--workflow <nameOrId|auto>]
            [--from "id1,id2"] [--ref-images "idOrPath1,idOrPath2"]
            [--ratio 16:9|9:16|1:1|4:3|3:4|workflow] [--size 1k|2k] [--seed <n>] [--steps <n>] [--cfg <n>]
            [--negative "<neg>"] [--overrides '<json>'] [--ignore-nodes "id1,id2"] [--title "<t>"] [--no-wait]

  gen-video --prompt "<prompt>" [--project <p>] [--node <existingId>] [--workflow <nameOrId|auto>]
            [--from "id1,id2"] [--ref-images "idOrPath1,idOrPath2"]
            [--ref-videos "id1:both,id2:video,id3:audio"] [--ref-audio "idOrPath1"]
            [--guide-seconds "1.5,3.0,4.5"] [--ratio 16:9|9:16|workflow] [--seed <n>]
            [--overrides '<json>'] [--ignore-nodes "id1,id2"] [--title "<t>"] [--no-wait]

  add-ai-image / add-ai-video --prompt "<prompt>" [--workflow <nameOrId|auto>] [--from "id1,id2"] [--auto-gen] [--project <p>]`)
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const cmd = positional[0]

  if (!cmd || cmd === 'help' || flags.help) {
    printUsage()
    return
  }

  // ── Global (project-independent) commands ──
  if (cmd === 'projects') {
    const list = await req('GET', '/projects')
    console.log(JSON.stringify(list, null, 2))
    return
  }

  if (cmd === 'create-project') {
    const name = positional[1] || flags.name || '新故事创作项目'
    const p = await req('POST', '/projects', { body: { name, x: 100, y: 100 } })
    console.log(JSON.stringify(p, null, 2))
    return
  }

  if (cmd === 'comfy-status') {
    const cfg = await req('GET', '/comfy/config')
    console.log(
      JSON.stringify(
        {
          online: Boolean(cfg.online),
          status: cfg.status,
          base_url: cfg.base_url,
          gpu_name: cfg.gpu_name || cfg.gpu || '',
          vram_free_gb: cfg.vram_free_gb,
          vram_total_gb: cfg.vram_total_gb,
          comfy_version: cfg.comfy_version,
          workflow_count: Array.isArray(cfg.workflows) ? cfg.workflows.length : 0,
        },
        null,
        2,
      ),
    )
    return
  }

  if (cmd === 'comfy-tasks') {
    let qs = ''
    if (flags.project) {
      const pid = await resolveProjectId(flags.project)
      qs = `?project_id=${encodeURIComponent(pid)}`
    }
    const list = await req('GET', `/comfy/tasks${qs}`)
    console.log(JSON.stringify(list, null, 2))
    return
  }

  if (cmd === 'comfy-progress') {
    const taskId = positional[1] || flags.task
    if (!taskId) throw new Error('Missing <taskId>')
    const prog = await req('GET', `/comfy/progress/${encodeURIComponent(taskId)}`)
    console.log(JSON.stringify(prog, null, 2))
    return
  }

  if (cmd === 'comfy-workflows') {
    const list = await req('GET', '/comfy/workflows')
    const filterCat = flags.category ? String(flags.category).trim().toLowerCase() : ''
    const sorted = (Array.isArray(list) ? list : [])
      .filter((w) => !filterCat || String(w.category).toLowerCase() === filterCat)
      .sort((a, b) => {
        const diff = (CATEGORY_ORDER[a.category] ?? 9) - (CATEGORY_ORDER[b.category] ?? 9)
        if (diff !== 0) return diff
        if (a.is_default !== b.is_default) return a.is_default ? -1 : 1
        return String(a.name).localeCompare(String(b.name), 'zh-CN')
      })
      .map((w) => ({
        id: w.id,
        name: w.name,
        category: w.category,
        is_default: w.is_default,
        image_slots: w.mapping?.images?.length || 0,
        has_add_guide: Boolean(w.workflow_json && w.workflow_json.includes('AddGuide')),
        has_ref_to_video: Boolean(w.workflow_json && w.workflow_json.includes('ReferenceToVideo')),
        prompt_ref: w.mapping?.prompt || null,
        output_node_id: w.mapping?.output_node_id || '',
      }))
    console.log(JSON.stringify(sorted, null, 2))
    return
  }

  if (cmd === 'comfy-import') {
    const filePath = flags.file || positional[1]
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error(`Workflow API JSON file not found: ${filePath}`)
    }
    const rawJson = fs.readFileSync(filePath, 'utf8')
    const parsed = await req('POST', '/comfy/parse-workflow', {
      body: { workflow_json: rawJson },
    })
    const name = flags.name || path.basename(filePath, path.extname(filePath))
    const category =
      flags.category && flags.category !== 'auto'
        ? flags.category
        : parsed.suggested_category || 't2i'
    const created = await req('POST', '/comfy/workflows', {
      body: {
        name,
        category,
        workflow_json: rawJson,
        mapping: parsed.suggested_mapping || {},
        is_default: Boolean(flags.default),
      },
    })
    console.log(
      JSON.stringify(
        {
          ok: true,
          workflow: {
            id: created.id,
            name: created.name,
            category: created.category,
            is_default: created.is_default,
            mapping: created.mapping,
          },
          node_count: Array.isArray(parsed.nodes) ? parsed.nodes.length : 0,
        },
        null,
        2,
      ),
    )
    return
  }

  if (cmd === 'comfy-inspect') {
    const wfRef = positional[1] || flags.workflow
    if (!wfRef) throw new Error('Usage: comfy-inspect <workflowNameOrId>')
    const { id } = await resolveWorkflow(wfRef)
    const res = await req('GET', `/comfy/workflows/${encodeURIComponent(id)}/inspect`)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === 'comfy-preview') {
    const wfRef = positional[1] || flags.workflow
    if (!wfRef) throw new Error('Usage: comfy-preview <workflowNameOrId> [--images 3] [--videos "both,video"] [--audios 1] [--guide-seconds "1.5,3.0"]')
    const { id } = await resolveWorkflow(wfRef)
    const videoSpecs = parseCSV(flags.videos).map((mode) => {
      const m = mode.toLowerCase()
      return {
        include_video: m === 'both' || m === 'video' || m === '1' || m === 'true',
        include_audio: m === 'both' || m === 'audio' || m === '1' || m === 'true',
      }
    })
    const res = await req('POST', '/comfy/preview-nodes', {
      body: {
        workflow_id: id,
        image_count: flags.images ? Number(flags.images) : 0,
        video_specs: videoSpecs,
        audio_count: flags.audios ? Number(flags.audios) : 0,
        guide_frame_seconds: parseNumberCSV(flags['guide-seconds']),
      },
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  // ── Project-scoped commands ──
  const projectId = await resolveProjectId(flags.project)

  if (cmd === 'canvas') {
    const data = await req('GET', '/canvas', { projectId })
    if (flags.summary) {
      const nodes = (data.nodes || []).map((n) => {
        const d = safeJSONParse(n.data, {})
        const item = {
          id: n.id,
          type: n.type,
          title: n.title || d.title || '',
          x: Math.round(n.x || 0),
          y: Math.round(n.y || 0),
          width: Math.round(n.width || 0),
          height: Math.round(n.height || 0),
        }
        if (d.url) {
          item.url = d.url
          item.asset_path = assetDiskPath(projectId, d.asset_id || d.url)
          item.view_path = assetViewPath(item.asset_path)
        }
        if (d.media_type) item.media_type = d.media_type
        if (d.prompt) item.prompt = String(d.prompt).slice(0, 120)
        if (d.summary || d.preview) item.preview = String(d.summary || d.preview).slice(0, 100)
        if (d.workflow_name) item.workflow_name = d.workflow_name
        if (d.seed_used) item.seed_used = d.seed_used
        return item
      })
      const edges = (data.edges || []).map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type,
        note: e.note || '',
      }))
      console.log(JSON.stringify({ project_id: projectId, node_count: nodes.length, edge_count: edges.length, nodes, edges }, null, 2))
      return
    }
    console.log(JSON.stringify({ project_id: projectId, ...data }, null, 2))
    return
  }

  if (cmd === 'search') {
    const q = positional[1] || flags.q || flags.query || ''
    if (!q) throw new Error('Usage: search "<query>" [--project <nameOrId>]')
    const res = await req('GET', `/search?q=${encodeURIComponent(q)}`, { projectId })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === 'get-doc') {
    const nodeId = positional[1] || flags.id
    if (!nodeId) throw new Error('Missing <nodeId>')
    const doc = await req('GET', `/docs?nodeId=${encodeURIComponent(nodeId)}`, { projectId })
    console.log(JSON.stringify(doc, null, 2))
    return
  }

  if (cmd === 'context') {
    const nodeId = positional[1] || flags.id
    if (!nodeId) throw new Error('Missing <nodeId>')
    const res = await req('POST', '/chat/preview', {
      projectId,
      body: {
        node_id: nodeId,
        context_mode: flags.mode || 'static',
        message: flags.message || '',
      },
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === 'rewrite-prompt') {
    const text = flags.text || flags.prompt || positional[1] || ''
    if (!text) throw new Error('Missing --text')
    const res = await req('POST', '/ai/rewrite-image-prompt', {
      projectId,
      body: {
        text,
        ref_count: flags['ref-count'] ? Number(flags['ref-count']) : 0,
      },
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === 'add-doc') {
    const created = await createSingleDoc(projectId, flags, null, 0, 1)
    console.log(JSON.stringify({ ok: true, project_id: projectId, ...created }, null, 2))
    return
  }

  if (cmd === 'batch-add-doc') {
    const rawJson = flags.json || (flags.file ? fs.readFileSync(flags.file, 'utf8') : '')
    if (!rawJson) throw new Error('Missing --json or --file for batch-add-doc')
    const items = JSON.parse(rawJson)
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('batch-add-doc expects a non-empty JSON array')
    }
    const canvasCache = await req('GET', '/canvas', { projectId })
    const results = []
    for (let i = 0; i < items.length; i++) {
      const created = await createSingleDoc(projectId, items[i], canvasCache, i, items.length)
      results.push(created)
    }
    console.log(JSON.stringify({ ok: true, project_id: projectId, created: results }, null, 2))
    return
  }

  if (cmd === 'update-doc') {
    const nodeId = positional[1] || flags.id
    if (!nodeId) throw new Error('Missing <nodeId>')
    const docBody = {}
    if (flags.title !== undefined) docBody.title = flags.title
    if (flags.content !== undefined) docBody.content = flags.content
    await req('PUT', `/docs/${encodeURIComponent(nodeId)}`, {
      projectId,
      highlightNodeId: nodeId,
      body: docBody,
    })

    if (flags.summary !== undefined || flags.roles !== undefined) {
      const canvas = await req('GET', '/canvas', { projectId })
      const node = (canvas.nodes || []).find((n) => n.id === nodeId)
      const parsed = safeJSONParse(node?.data, {})
      if (flags.title) parsed.title = flags.title
      if (flags.summary !== undefined) {
        parsed.summary = flags.summary
        parsed.preview = flags.summary
      }
      if (flags.roles !== undefined) {
        parsed.roles = parseCSV(flags.roles)
      }
      await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
        projectId,
        highlightNodeId: nodeId,
        body: {
          ...(flags.title ? { title: flags.title } : {}),
          data: JSON.stringify(parsed),
        },
      })
    }
    console.log(JSON.stringify({ ok: true, project_id: projectId, node_id: nodeId }, null, 2))
    return
  }

  if (cmd === 'add-media' || cmd === 'add-image' || cmd === 'add-video' || cmd === 'add-audio') {
    const filePath = flags.file || positional[1]
    const forcedType =
      cmd === 'add-image' ? 'image' : cmd === 'add-video' ? 'video' : cmd === 'add-audio' ? 'audio' : flags.type || 'auto'
    const res = await uploadMediaNode(projectId, filePath, { ...flags, type: forcedType })
    console.log(JSON.stringify({ ok: true, project_id: projectId, ...res }, null, 2))
    return
  }

  if (cmd === 'gen-image') {
    await handleGenerateMedia(projectId, 'image', flags)
    return
  }

  if (cmd === 'gen-video') {
    await handleGenerateMedia(projectId, 'video', flags)
    return
  }

  if (cmd === 'add-ai-image' || cmd === 'add-ai-video') {
    const mediaMode = cmd === 'add-ai-video' ? 'video' : 'image'
    const prompt = flags.prompt || ''
    if (!prompt) throw new Error(`Missing --prompt for ${cmd}`)
    const ratio = flags.ratio || '16:9'
    const size = RATIO_SIZES[ratio] || RATIO_SIZES['16:9']
    const fromIds = parseCSV(flags.from)
    const canvas = await req('GET', '/canvas', { projectId })
    const placed = await calcPosition(projectId, fromIds, flags, canvas, 0, 1, size.w, size.h)
    const groupId = placed.groupId || ''
    const nodeType = mediaMode === 'video' ? 'ai_video' : 'ai_image'
    const nodeId = flags.id || `${nodeType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const title = flags.title || `${mediaMode === 'video' ? 'AI 视频' : 'AI 配图'}：${prompt.slice(0, 12)}`
    const autoGen = Boolean(flags['auto-gen'])
    const wfRes = await resolveWorkflow(flags.workflow || 'auto')
    const guideSecs = parseNumberCSV(flags['guide-seconds'])
    const overrides = flags.overrides ? safeJSONParse(flags.overrides, {}) : {}

    const nodeData = {
      title,
      prompt,
      media_mode: mediaMode,
      workflow_id: wfRes.id,
      ...(wfRes.workflow ? { workflow_name: wfRes.workflow.name } : {}),
      aspectRatio: ratio,
      ...(guideSecs.length > 0 ? { guide_frame_seconds: guideSecs } : {}),
      ...(Object.keys(overrides).length > 0 ? { param_overrides: overrides } : {}),
      autoGen: fromIds.length > 0 ? false : autoGen,
    }

    await req('POST', '/nodes', {
      projectId,
      highlightNodeId: fromIds.length > 0 && autoGen ? '' : nodeId,
      body: {
        id: nodeId,
        type: nodeType,
        x: placed.x,
        y: placed.y,
        width: size.w,
        height: size.h,
        title,
        data: JSON.stringify(nodeData),
        collapsed: false,
        group_id: groupId,
      },
    })

    if (!canvas.nodes) canvas.nodes = []
    canvas.nodes.push({
      id: nodeId,
      type: nodeType,
      x: placed.x,
      y: placed.y,
      width: size.w,
      height: size.h,
      group_id: groupId,
    })

    if (fromIds.length > 0) {
      await ensureEdges(
        projectId,
        fromIds,
        nodeId,
        flags['edge-type'] || 'reference',
        flags['edge-note'] || '',
        canvas.edges || [],
      )
    }

    if (groupId) {
      await expandGroupToFit(projectId, groupId, canvas)
    }

    if (fromIds.length > 0 && autoGen) {
      await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
        projectId,
        highlightNodeId: nodeId,
        body: { data: JSON.stringify({ ...nodeData, autoGen: true }) },
      })
    }

    console.log(JSON.stringify({ ok: true, project_id: projectId, node_id: nodeId, node_type: nodeType, group_id: groupId, auto_gen: autoGen }, null, 2))
    return
  }

  if (cmd === 'update-node') {
    const nodeId = positional[1] || flags.id
    if (!nodeId) throw new Error('Missing <nodeId>')
    const body = {}
    if (flags.title !== undefined) body.title = flags.title
    if (flags.x !== undefined) body.x = Number(flags.x)
    if (flags.y !== undefined) body.y = Number(flags.y)
    if (flags.width !== undefined) body.width = Number(flags.width)
    if (flags.height !== undefined) body.height = Number(flags.height)
    if (flags.group !== undefined) {
      const gRef = String(flags.group).trim()
      body.group_id = gRef ? await resolveOrCreateGroup(projectId, gRef) : ''
    }
    if (flags.data !== undefined) {
      body.data = typeof flags.data === 'string' ? flags.data : JSON.stringify(flags.data)
    }
    const updated = await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
      projectId,
      highlightNodeId: nodeId,
      body,
    })
    if (body.group_id || flags.x !== undefined || flags.y !== undefined || flags.width !== undefined || flags.height !== undefined) {
      const targetGid = body.group_id !== undefined ? body.group_id : updated?.group_id
      if (targetGid) await expandGroupToFit(projectId, targetGid)
    }
    console.log(JSON.stringify({ ok: true, project_id: projectId, node: updated }, null, 2))
    return
  }

  if (cmd === 'delete-node') {
    const nodeId = positional[1] || flags.id
    if (!nodeId) throw new Error('Missing <nodeId>')
    await req('DELETE', `/nodes/${encodeURIComponent(nodeId)}`, { projectId })
    console.log(JSON.stringify({ ok: true, project_id: projectId, deleted: nodeId }, null, 2))
    return
  }

  if (cmd === 'link') {
    const source = positional[1] || flags.source
    const target = positional[2] || flags.target
    if (!source || !target) throw new Error('Usage: link <sourceId> <targetId>')
    const edge = await req('POST', '/edges', {
      projectId,
      highlightNodeId: target,
      body: {
        id: `e-${source}-${target}-${Date.now()}`,
        source,
        target,
        type: flags.type || 'inherit',
        note: flags.note || '',
      },
    })
    console.log(JSON.stringify(edge, null, 2))
    return
  }

  if (cmd === 'group') {
    const nodeIds = parseCSV(flags.nodes)
    if (nodeIds.length === 0) throw new Error('Usage: group --title "<name>" --nodes "id1,id2" [--project <p>]')
    const canvas = await req('GET', '/canvas', { projectId })
    const members = (canvas.nodes || []).filter((n) => nodeIds.includes(n.id) && n.type !== 'group')
    if (members.length === 0) throw new Error('No valid member nodes found')

    const minX = Math.min(...members.map((m) => m.x || 0))
    const minY = Math.min(...members.map((m) => m.y || 0))
    const maxX = Math.max(...members.map((m) => (m.x || 0) + (m.width || 260)))
    const maxY = Math.max(...members.map((m) => (m.y || 0) + (m.height || 140)))
    const gx = Math.round(minX - GROUP_PAD_X)
    const gy = Math.round(minY - GROUP_PAD_TOP)
    const gw = Math.max(GROUP_MIN_W, Math.round(maxX - minX + GROUP_PAD_X * 2))
    const gh = Math.max(GROUP_MIN_H, Math.round(maxY - minY + GROUP_PAD_TOP + GROUP_PAD_BOTTOM))
    const title = flags.title || '新分组'
    const replaceRef = String(flags.replace || '').trim()
    const existingGroup = (canvas.nodes || []).find(
      (n) =>
        n.type === 'group' &&
        (replaceRef ? n.id === replaceRef || String(n.title || '').trim() === replaceRef : String(n.title || '').trim() === title),
    )

    let groupId
    if (existingGroup) {
      groupId = existingGroup.id
      const putBody = { x: gx, y: gy, width: gw, height: gh, title }
      if (flags.color) putBody.data = JSON.stringify({ color: flags.color, opacity: 0.12 })
      await req('PUT', `/nodes/${encodeURIComponent(groupId)}`, {
        projectId,
        highlightNodeId: groupId,
        body: putBody,
      })
    } else {
      groupId = `group-${Date.now()}`
      const color = flags.color || pickDistinctGroupColor(canvas.nodes || [])
      await req('POST', '/nodes', {
        projectId,
        highlightNodeId: groupId,
        body: {
          id: groupId,
          type: 'group',
          x: gx,
          y: gy,
          width: gw,
          height: gh,
          title,
          data: JSON.stringify({ color, opacity: 0.12 }),
          collapsed: false,
          group_id: '',
        },
      })
    }
    for (const m of members) {
      await req('PUT', `/nodes/${encodeURIComponent(m.id)}`, {
        projectId,
        body: { group_id: groupId },
      })
    }
    console.log(JSON.stringify({ ok: true, project_id: projectId, group_id: groupId, title, updated: Boolean(existingGroup), member_count: members.length }, null, 2))
    return
  }

  if (cmd === 'focus') {
    const nodeId = positional[1] || flags.id || ''
    await req('POST', '/canvas/notify', {
      projectId,
      body: { project_id: projectId, highlight_node_id: nodeId },
    })
    console.log(JSON.stringify({ ok: true, project_id: projectId, highlight_node_id: nodeId }, null, 2))
    return
  }

  if (cmd === 'assets-gc') {
    const res = await req('POST', '/assets/gc', { projectId })
    console.log(JSON.stringify(res, null, 2))
    return
  }

  throw new Error(`Unknown command: ${cmd}. Run with --help to see available commands.`)
}

main().catch((err) => {
  console.error('[sc-agent error]', err.message)
  process.exit(1)
})
