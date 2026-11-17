#!/usr/bin/env node
/**
 * Story Canvas — Antigravity Local Agent Bridge CLI
 * Communicates directly with http://127.0.0.1:8088/api using X-Local-Agent: antigravity
 */
import fs from 'node:fs'
import path from 'node:path'

const BASE_URL = process.env.SC_BASE_URL || 'http://127.0.0.1:8088/api'

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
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
    throw new Error(`HTTP ${res.status} ${endpoint}: ${errText}`)
  }
  return res.json()
}

async function resolveProjectId(explicitId) {
  if (explicitId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(explicitId)) {
    return explicitId
  }
  const projects = await req('GET', '/projects')
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('No projects found in Story Canvas')
  }
  if (explicitId) {
    const q = String(explicitId).trim().toLowerCase()
    const exact = projects.find((p) => p.id === explicitId || String(p.name).trim().toLowerCase() === q)
    if (exact) return exact.id
    const partial = projects.find((p) => String(p.name).toLowerCase().includes(q))
    if (partial) return partial.id
    throw new Error(`Project "${explicitId}" not found. Available: ${projects.map((p) => `${p.name} (${p.id})`).join(', ')}`)
  }
  return projects[0].id
}

async function calcPosition(projectId, fromNodeId, flags, canvasCache = null, batchIndex = 0, batchTotal = 1) {
  if (flags.x !== undefined && flags.y !== undefined) {
    return { x: Number(flags.x), y: Number(flags.y) + batchIndex * 240 }
  }
  const canvas = canvasCache || (await req('GET', '/canvas', { projectId }))
  const nodes = canvas.nodes || []
  if (fromNodeId) {
    const parent = nodes.find((n) => n.id === fromNodeId)
    if (parent) {
      const outEdges = (canvas.edges || []).filter((e) => e.source === fromNodeId)
      const siblingOffset = (outEdges.length + batchIndex) * 210
      return {
        x: Math.round((parent.x || 0) + (parent.width || 260) + 120),
        y: Math.round((parent.y || 0) + siblingOffset),
      }
    }
  }
  if (nodes.length === 0) return { x: 180, y: 180 + batchIndex * 240 }
  const maxX = Math.max(...nodes.map((n) => (n.x || 0) + (n.width || 260)))
  const rightCluster = nodes.filter((n) => (n.x || 0) + (n.width || 260) >= maxX - 800)
  const refNodes = rightCluster.length > 0 ? rightCluster : nodes
  const avgY = Math.round(refNodes.reduce((s, n) => s + (n.y || 0), 0) / refNodes.length)
  const startY = avgY - Math.floor((batchTotal - 1) * 120)
  return { x: Math.round(maxX + 140), y: Math.round(startY + batchIndex * 240) }
}

const RATIO_SIZES = {
  '1:1': { w: 280, h: 280 },
  '16:9': { w: 360, h: 202 },
  '9:16': { w: 220, h: 391 },
  '4:3': { w: 320, h: 240 },
  '3:4': { w: 240, h: 320 },
}

async function createSingleDoc(projectId, item, canvasCache, batchIndex = 0, batchTotal = 1) {
  const title = item.title || '新文档'
  const content = item.content || ''
  const fromId = item.from || ''
  const pos = await calcPosition(projectId, fromId, item, canvasCache, batchIndex, batchTotal)
  const nodeId = item.id || `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

  const summary = item.summary || ''
  const roles = Array.isArray(item.roles)
    ? item.roles
    : item.roles
      ? String(item.roles).split(',').map((s) => s.trim()).filter(Boolean)
      : []
  const flatPreview = summary || content.replace(/\s+/g, ' ').trim().slice(0, 60)
  const nodeData = { title, preview: flatPreview }
  if (summary) nodeData.summary = summary
  if (roles.length > 0) nodeData.roles = roles

  await req('POST', '/nodes', {
    projectId,
    body: {
      id: nodeId,
      type: 'document',
      x: pos.x,
      y: pos.y,
      width: Number(item.width || 260),
      height: Number(item.height || 150),
      title,
      data: JSON.stringify(nodeData),
      collapsed: false,
      group_id: item.group || '',
    },
  })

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

  if (fromId) {
    await req('POST', '/edges', {
      projectId,
      highlightNodeId: nodeId,
      body: {
        id: `e-${fromId}-${nodeId}-${Date.now()}`,
        source: fromId,
        target: nodeId,
        type: item['edge-type'] || item.edgeType || 'inherit',
        note: item['edge-note'] || item.edgeNote || '',
      },
    })
  }

  return { node_id: nodeId, title, x: pos.x, y: pos.y }
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const cmd = positional[0]

  if (!cmd || cmd === 'help' || flags.help) {
    console.log(`Usage:
  node scripts/sc-agent.mjs projects
  node scripts/sc-agent.mjs create-project "<name>"
  node scripts/sc-agent.mjs canvas [--project <nameOrId>]
  node scripts/sc-agent.mjs get-doc <nodeId> [--project <nameOrId>]
  node scripts/sc-agent.mjs context <nodeId> [--mode static|dynamic] [--message "<query>"] [--project <nameOrId>]
  node scripts/sc-agent.mjs add-doc --title "<title>" --content "<md>" [--summary "<sum>"] [--roles "r1,r2"] [--from <nodeId>] [--edge-type inherit|reference|conflict|weak] [--edge-note "<note>"] [--x <num> --y <num>] [--project <nameOrId>]
  node scripts/sc-agent.mjs batch-add-doc --json '<jsonArray>' [--project <nameOrId>]
  node scripts/sc-agent.mjs update-doc <nodeId> [--title "<title>"] [--content "<md>"] [--summary "<sum>"] [--roles "r1,r2"] [--project <nameOrId>]
  node scripts/sc-agent.mjs add-image --file <path> [--title "<title>"] [--from <nodeId>] [--edge-type reference|inherit] [--edge-note "<note>"] [--x <num> --y <num>] [--project <nameOrId>]
  node scripts/sc-agent.mjs add-ai-image --prompt "<prompt>" [--ratio 16:9|9:16|1:1|4:3|3:4] [--title "<title>"] [--from <nodeId>] [--auto-gen] [--project <nameOrId>]
  node scripts/sc-agent.mjs link <sourceId> <targetId> [--type inherit|reference|conflict|weak] [--note "<note>"] [--project <nameOrId>]
  node scripts/sc-agent.mjs focus <nodeId> [--project <nameOrId>]`)
    return
  }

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

  const projectId = await resolveProjectId(flags.project)

  if (cmd === 'canvas') {
    const data = await req('GET', '/canvas', { projectId })
    console.log(JSON.stringify({ project_id: projectId, ...data }, null, 2))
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
      const parsed = node?.data ? JSON.parse(node.data || '{}') : {}
      if (flags.title) parsed.title = flags.title
      if (flags.summary !== undefined) {
        parsed.summary = flags.summary
        parsed.preview = flags.summary
      }
      if (flags.roles !== undefined) {
        parsed.roles = String(flags.roles).split(',').map((s) => s.trim()).filter(Boolean)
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

  if (cmd === 'add-image') {
    const filePath = flags.file || positional[1]
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error(`Image file not found: ${filePath}`)
    }
    const fromId = flags.from || ''
    const pos = await calcPosition(projectId, fromId, flags)
    const nodeId = flags.id || `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const filename = path.basename(filePath)
    const title = flags.title || filename.replace(/\.[^.]+$/, '')

    const buf = fs.readFileSync(filePath)
    const ext = path.extname(filename).toLowerCase()
    const mime =
      ext === '.png' ? 'image/png' :
      ext === '.webp' ? 'image/webp' :
      ext === '.gif' ? 'image/gif' : 'image/jpeg'

    const form = new FormData()
    form.append('file', new Blob([buf], { type: mime }), filename)
    form.append('id', nodeId)
    form.append('title', title)
    form.append('x', String(pos.x))
    form.append('y', String(pos.y))
    if (flags.width) form.append('width', String(flags.width))
    if (flags.height) form.append('height', String(flags.height))

    const created = await req('POST', '/nodes/upload', {
      projectId,
      highlightNodeId: nodeId,
      body: form,
      isForm: true,
    })

    if (fromId) {
      await req('POST', '/edges', {
        projectId,
        highlightNodeId: nodeId,
        body: {
          id: `e-${fromId}-${nodeId}-${Date.now()}`,
          source: fromId,
          target: nodeId,
          type: flags['edge-type'] || 'reference',
          note: flags['edge-note'] || '',
        },
      })
    }

    console.log(JSON.stringify({ ok: true, project_id: projectId, node: created }, null, 2))
    return
  }

  if (cmd === 'add-ai-image') {
    const prompt = flags.prompt || ''
    if (!prompt) throw new Error('Missing --prompt')
    const ratio = flags.ratio || '16:9'
    const size = RATIO_SIZES[ratio] || RATIO_SIZES['16:9']
    const fromId = flags.from || ''
    const pos = await calcPosition(projectId, fromId, flags)
    const nodeId = flags.id || `ai_img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const title = flags.title || `AI 配图：${prompt.slice(0, 10)}`
    const autoGen = Boolean(flags['auto-gen'])

    const nodeData = {
      title,
      prompt,
      aspect_ratio: ratio,
      autoGen: fromId ? false : autoGen,
    }

    await req('POST', '/nodes', {
      projectId,
      highlightNodeId: fromId && autoGen ? '' : nodeId,
      body: {
        id: nodeId,
        type: 'ai_image',
        x: pos.x,
        y: pos.y,
        width: size.w,
        height: size.h,
        title,
        data: JSON.stringify(nodeData),
        collapsed: false,
        group_id: flags.group || '',
      },
    })

    if (fromId) {
      await req('POST', '/edges', {
        projectId,
        highlightNodeId: autoGen ? '' : nodeId,
        body: {
          id: `e-${fromId}-${nodeId}-${Date.now()}`,
          source: fromId,
          target: nodeId,
          type: flags['edge-type'] || 'reference',
          note: flags['edge-note'] || 'AI 配图',
        },
      })
    }

    if (fromId && autoGen) {
      await req('PUT', `/nodes/${encodeURIComponent(nodeId)}`, {
        projectId,
        highlightNodeId: nodeId,
        body: {
          data: JSON.stringify({ ...nodeData, autoGen: true }),
        },
      })
    }

    console.log(JSON.stringify({ ok: true, project_id: projectId, node_id: nodeId, auto_gen: autoGen }, null, 2))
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

  if (cmd === 'focus') {
    const nodeId = positional[1] || flags.id || ''
    await req('POST', '/canvas/notify', {
      projectId,
      body: { project_id: projectId, highlight_node_id: nodeId },
    })
    console.log(JSON.stringify({ ok: true, project_id: projectId, highlight_node_id: nodeId }, null, 2))
    return
  }

  throw new Error(`Unknown command: ${cmd}`)
}

main().catch((err) => {
  console.error('[sc-agent error]', err.message)
  process.exit(1)
})
