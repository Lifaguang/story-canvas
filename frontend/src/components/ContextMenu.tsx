import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReactFlow } from 'reactflow'
import { Download, FileText, Upload, MessageSquare, Film, FolderOpen, Save, Pencil, Trash2, ExternalLink, Sparkles, Ungroup } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'
import { canvasHistoryApi } from './Canvas'
import { getStoredGroupId, sortGroupsFirst } from '../utils/parse'
import { GROUP_PAD_X, GROUP_PAD_TOP, GROUP_PAD_BOTTOM, GROUP_MIN_W, GROUP_MIN_H, pickDistinctGroupColor, findFreeCanvasSlot } from '../utils/placement'
import { getNodeBounds, resolveEnclosingGroupId, computeGroupExpansionUpdates, applyGroupRectMap } from '../utils/position'
import { toFlowPosition } from '../utils/reactFlowInstance'
import type { CanvasNodeData } from '../types'

function classifyUploadedFile(file: File): 'image' | 'video' | 'audio' | 'document' | 'unsupported' {
  const mime = (file.type || '').toLowerCase()
  const name = file.name.toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|exr)$/.test(name)) return 'image'
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi|m4v)$/.test(name)) return 'video'
  if (mime.startsWith('audio/') || /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/.test(name)) return 'audio'
  if (mime.startsWith('text/') || /\.(txt|md|text|markdown|json|csv)$/.test(name)) return 'document'
  return 'unsupported'
}

export default function ContextMenu() {
  const { contextMenu, setContextMenu, openPanel, setBoxSelection, setPendingSelectNodeIds, setRenamingNodeId } = useStore()
  const { getNodes, setNodes, setEdges } = useReactFlow()
  const ref = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadPosRef = useRef<{ x: number; y: number } | null>(null)
  const [coords, setCoords] = useState<{ x: number; y: number } | null>(null)

  // 点击或在外部按下鼠标/开始拖拽时立即关闭
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setContextMenu(null)
      }
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('mousedown', close, true)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('mousedown', close, true)
    }
  }, [setContextMenu])

  // Esc 键快速关闭 & 窗口变化自动关闭
  useEffect(() => {
    if (!contextMenu) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    const handleResize = () => setContextMenu(null)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
    }
  }, [contextMenu, setContextMenu])

  // 🌟 记录每次右键动作的唯一特征，确保每次右键都拥有全新 key 重新触发进场弹出动效
  const menuKey = contextMenu ? `${contextMenu.x}_${contextMenu.y}_${contextMenu.type}` : 'closed'

  // 🌟 计算安全坐标：精准避让屏幕底部与右侧边缘，支持向上/向左智能翻转
  const calcCoords = (menu: NonNullable<typeof contextMenu>, el?: HTMLDivElement | null) => {
    const isMediaNode = menu.nodeType === 'image' || menu.nodeType === 'video' || menu.nodeType === 'audio' || menu.nodeType === 'ai_image' || menu.nodeType === 'ai_video'
    const estH = menu.type === 'pane' ? 246 : menu.type === 'boxSelect' ? 82 : isMediaNode ? 124 : 82
    const estW = 145
    // 采用实际 offsetHeight / scrollHeight，避免 CSS scale 动效缩放导致高度低估
    const menuHeight = el ? Math.max(el.offsetHeight || 0, el.scrollHeight || 0, estH) : estH
    const menuWidth = el ? Math.max(el.offsetWidth || 0, el.scrollWidth || 0, estW) : estW

    const padding = 12
    let x = menu.x + 4
    let y = menu.y + 4

    // 底部超界：向上翻转弹出
    if (y + menuHeight > window.innerHeight - padding) {
      y = menu.y - menuHeight - 4
    }

    // 右侧超界：向左翻转弹出
    if (x + menuWidth > window.innerWidth - padding) {
      x = menu.x - menuWidth - 4
    }

    // 严密视口双向兜底（确保无论向上还是向下翻转，都不超出屏幕可视区域）
    y = Math.max(padding, Math.min(y, window.innerHeight - menuHeight - padding))
    x = Math.max(padding, Math.min(x, window.innerWidth - menuWidth - padding))

    return { x, y }
  }

  // 🌟 智能视口边缘避让与气泡纵向定位
  useLayoutEffect(() => {
    if (!contextMenu) {
      setCoords(null)
      return
    }
    const computed = calcCoords(contextMenu, ref.current)
    setCoords(computed)
  }, [contextMenu])

  const insertNodeWithGroupExpansion = useCallback((insertedNode: any, groupId: string, sortGroups = false) => {
    if (!insertedNode) return
    const allWithNew = getNodes().filter(n => n.id !== insertedNode.id).concat(insertedNode)
    const rectMap = groupId ? computeGroupExpansionUpdates(allWithNew, [groupId]) : {}
    const hasRect = Object.keys(rectMap).length > 0

    // ReactFlow 11 的 useReactFlow().setNodes 每次从当前 store 快照读取 nodes；
    // 必须合并为单次 setNodes，避免连续两次调用导致后一次覆盖前一次的新增节点
    setNodes(nds => {
      const next = nds.filter(n => n.id !== insertedNode.id).concat(insertedNode)
      const ordered = sortGroups ? sortGroupsFirst(next) : next
      return hasRect ? applyGroupRectMap(ordered, rectMap) : ordered
    })

    if (groupId && rectMap[groupId]) {
      api.updateNode(groupId, rectMap[groupId]).catch(() => {})
    }
  }, [getNodes, setNodes])

  // 🌟 新建节点：0ms UI先行闪现（落入分组内时自动归组并按需自动撑开组框）
  //    at 用于快捷键：直接传屏幕坐标，不依赖右键菜单是否打开
  const createNode = useCallback((type: string, at?: { x: number; y: number }) => {
    const screen = at ?? (contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null)
    if (!screen) return
    const rawPos = toFlowPosition(screen)
    const existingNodes = getNodes()

    // 组内禁止快捷键/触发新建分组，防止组套组
    const pointerGroupId = resolveEnclosingGroupId(
      { x: rawPos.x - 40, y: rawPos.y - 20, width: 80, height: 40 },
      existingNodes,
    )
    if (type === 'group' && pointerGroupId) {
      setContextMenu(null)
      return
    }

    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

    const titles: Record<string, string> = {
      document: '新文档', chat: '新对话', group: '新分组', image: '新图片', video: '新视频', audio: '新音频', ai_image: 'AI 生图', ai_video: 'AI 视频'
    }

    const groupColor = type === 'group' ? pickDistinctGroupColor(existingNodes) : ''

    const dataStr = type === 'group'
      ? JSON.stringify({ color: groupColor, opacity: 0.12 })
      : type === 'image'
      ? JSON.stringify({ base64: '' })
      : type === 'video' || type === 'audio'
      ? JSON.stringify({ url: '' })
      : type === 'ai_image'
      ? JSON.stringify({ prompt: '', autoGen: false, media_mode: 'image' })
      : type === 'ai_video'
      ? JSON.stringify({ prompt: '', autoGen: false, media_mode: 'video' })
      : '{}'

    const width = type === 'group' ? 400 : type === 'image' ? 320 : type === 'video' ? 360 : type === 'audio' ? 300 : 250
    const height = type === 'group' ? 250 : type === 'image' ? 180 : type === 'video' ? 235 : type === 'audio' ? 118 : 100

    const existingBoxes = existingNodes
      .filter(n => n.type !== 'group')
      .map(n => {
        const b = getNodeBounds(n, existingNodes)
        return { id: n.id, type: n.type, x: b.x, y: b.y, width: b.width, height: b.height }
      })

    const hitNode = existingBoxes.find(
      b => rawPos.x >= b.x && rawPos.x <= b.x + b.width && rawPos.y >= b.y && rawPos.y <= b.y + b.height
    )

    const centeredX = Math.round(rawPos.x - width / 2)
    const centeredY = Math.round(rawPos.y - height / 2)

    let pos: { x: number; y: number }
    if (type === 'group') {
      pos = { x: centeredX, y: centeredY }
    } else if (hitNode) {
      pos = findFreeCanvasSlot(existingBoxes, hitNode.x, hitNode.y, width, height)
    } else {
      const hasOverlap = existingBoxes.some(
        b =>
          centeredX < b.x + b.width &&
          centeredX + width > b.x &&
          centeredY < b.y + b.height &&
          centeredY + height > b.y,
      )
      pos = hasOverlap
        ? findFreeCanvasSlot(existingBoxes, centeredX, centeredY, width, height)
        : { x: centeredX, y: centeredY }
    }

    const targetGroupId = type === 'group'
      ? ''
      : (pointerGroupId || resolveEnclosingGroupId({ x: pos.x, y: pos.y, width, height }, existingNodes))

    const newNode = {
      id,
      type,
      position: { x: pos.x, y: pos.y },
      data: {
        title: titles[type] || '',
        collapsed: false,
        group_id: targetGroupId,
        color: type === 'group' ? groupColor : undefined,
        opacity: type === 'group' ? 0.12 : undefined,
        base64: type === 'image' ? '' : undefined,
        prompt: type === 'ai_image' ? '' : undefined,
      },
      style: { width, height },
      zIndex: type === 'group' ? -10 : undefined,
    }

    insertNodeWithGroupExpansion(newNode, targetGroupId, type === 'group')
    setContextMenu(null)

    api.createNode({
      id, type: type as CanvasNodeData['type'], x: pos.x, y: pos.y,
      width, height, title: titles[type], data: dataStr,
      collapsed: false, group_id: targetGroupId,
    }).catch(() => {})
  }, [contextMenu, setContextMenu, insertNodeWithGroupExpansion, getNodes])

  // 🌟 删除节点（如果是分组，则连带组框及组内所有成员节点一块删除）
  const deleteNode = useCallback(() => {
    if (!contextMenu?.nodeId) return
    const nid = contextMenu.nodeId
    setContextMenu(null)

    const allNodes = getNodes()
    const targetNode = allNodes.find(n => n.id === nid)

    let idsToDelete = [nid]
    if (targetNode?.type === 'group') {
      const memberIds = allNodes
        .filter(n => (n.data as any)?.group_id === nid)
        .map(n => n.id)
      idsToDelete = Array.from(new Set([nid, ...memberIds]))
    }

    const idsSet = new Set(idsToDelete)

    // 🛡️ 先抓取这批被删除节点的内容快照压入历史栈（确保撤销能完整恢复整组及内容）
    canvasHistoryApi.pushHistoryWithContent(idsToDelete).then(() => {
      setNodes((nds) => nds.filter((n) => !idsSet.has(n.id)))
      setEdges((eds) => eds.filter((e) => !idsSet.has(e.source) && !idsSet.has(e.target)))
      idsToDelete.forEach(id => {
        api.deleteNode(id).catch(() => {})
      })
    })
  }, [contextMenu, getNodes, setContextMenu, setNodes, setEdges])


  const uploadFilesAtRef = useRef<(files: File[], clickPos: { x: number; y: number }) => Promise<void>>(async () => {})

  const openUploadAt = useCallback(async (x: number, y: number) => {
    uploadPosRef.current = { x, y }
    const appBridge = (window as any)?.go?.main?.App
    if (appBridge?.SelectUploadFiles && appBridge?.ReadLocalFileBase64) {
      try {
        const paths: string[] = await appBridge.SelectUploadFiles()
        if (!paths || paths.length === 0) return
        const files: File[] = []
        for (const p of paths) {
          const b64: string = await appBridge.ReadLocalFileBase64(p)
          const bin = atob(b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          const fileName = p.split(/[\\/]/).pop() || 'upload'
          files.push(new File([bytes], fileName))
        }
        await uploadFilesAtRef.current(files, { x, y })
      } catch (err) {
        console.error('[ContextMenu] 原生文件选择上传失败:', err)
      }
      return
    }
    if (fileRef.current) {
      fileRef.current.value = ''
      fileRef.current.click()
    }
  }, [])

  const startUpload = useCallback(() => {
    if (!contextMenu) return
    const { x, y } = contextMenu
    setContextMenu(null)
    openUploadAt(x, y)
  }, [contextMenu, setContextMenu, openUploadAt])

  // 快捷键入口：复用右键菜单同一套创建/上传逻辑
  useEffect(() => {
    const onCreate = (e: Event) => {
      const d = (e as CustomEvent<{ type?: string; x?: number; y?: number }>).detail
      if (!d?.type || typeof d.x !== 'number' || typeof d.y !== 'number') return
      createNode(d.type, { x: d.x, y: d.y })
    }
    const onUpload = (e: Event) => {
      const d = (e as CustomEvent<{ x?: number; y?: number }>).detail
      openUploadAt(
        typeof d?.x === 'number' ? d.x : window.innerWidth / 2,
        typeof d?.y === 'number' ? d.y : window.innerHeight / 2,
      )
    }
    window.addEventListener('canvas:create-node', onCreate)
    window.addEventListener('canvas:request-upload', onUpload)
    return () => {
      window.removeEventListener('canvas:create-node', onCreate)
      window.removeEventListener('canvas:request-upload', onUpload)
    }
  }, [createNode, openUploadAt])

  const uploadSingleFile = async (file: File, pos: { x: number; y: number }) => {
    const kind = classifyUploadedFile(file)
    if (kind === 'unsupported') {
      alert(`暂不支持该文件格式: ${file.name}\n请上传文档（TXT/MD）、图片、视频或音频。`)
      return
    }

    const defaultTitle = file.name.replace(/\.[^/.]+$/, '')

    if (kind === 'document') {
      const text = await file.text()
      const id = `document-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const targetGroupId = resolveEnclosingGroupId({ x: pos.x, y: pos.y, width: 250, height: 100 }, getNodes())
      const docNode = {
        id, type: 'document', position: { x: pos.x, y: pos.y },
        data: { title: defaultTitle, collapsed: false, group_id: targetGroupId },
        style: { width: 250, height: 100 }
      }
      insertNodeWithGroupExpansion(docNode, targetGroupId)
      api.createNode({
        id, type: 'document', x: pos.x, y: pos.y,
        width: 250, height: 100, title: defaultTitle, data: '{}',
        collapsed: false, group_id: targetGroupId,
      }).then(() => {
        api.createDoc({ node_id: id, title: defaultTitle, content: text, html: '' }).catch(() => {})
      }).catch(() => {})
      return
    }

    let w = kind === 'video' ? 360 : kind === 'audio' ? 300 : 320
    let h = kind === 'video' ? 203 : kind === 'audio' ? 68 : 240

    if (kind === 'video') {
      try {
        const videoEl = document.createElement('video')
        const objUrl = URL.createObjectURL(file)
        videoEl.preload = 'metadata'
        await new Promise<void>((resolve) => {
          videoEl.onloadedmetadata = () => resolve()
          videoEl.onerror = () => resolve()
          videoEl.src = objUrl
        })
        if (videoEl.videoWidth && videoEl.videoHeight) {
          h = Math.round(w / (videoEl.videoWidth / videoEl.videoHeight))
        }
        videoEl.pause()
        videoEl.removeAttribute('src')
        videoEl.load()
        URL.revokeObjectURL(objUrl)
      } catch {}
    } else if (kind === 'image') {
      try {
        const img = new Image()
        const objUrl = URL.createObjectURL(file)
        await new Promise((resolve) => {
          img.onload = resolve
          img.onerror = resolve
          img.src = objUrl
        })
        URL.revokeObjectURL(objUrl)
        if (img.naturalWidth && img.naturalHeight) {
          h = Math.round(w / (img.naturalWidth / img.naturalHeight))
        }
      } catch {}
    }

    const id = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const targetGroupId = resolveEnclosingGroupId({ x: pos.x, y: pos.y, width: w, height: h }, getNodes())
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('id', id)
      formData.append('title', defaultTitle)
      formData.append('x', pos.x.toString())
      formData.append('y', pos.y.toString())
      formData.append('width', w.toString())
      formData.append('height', h.toString())
      formData.append('type', kind)

      const createdNode = await api.uploadAndCreateNode(formData)
      if (createdNode) {
        const parsedData = typeof createdNode.data === 'string' ? JSON.parse(createdNode.data || '{}') : (createdNode.data || {})
        const finalId = createdNode.id || id
        const mediaNode = {
          id: finalId,
          type: createdNode.type || kind,
          position: { x: createdNode.x ?? pos.x, y: createdNode.y ?? pos.y },
          data: { ...parsedData, title: createdNode.title || defaultTitle, collapsed: false, group_id: targetGroupId },
          style: { width: createdNode.width || w, height: createdNode.height || h },
        }
        // 新素材首次上传时先预热并解码 ?type=thumb 到 WebKit 缓存，避免节点挂载后空白闪一帧再出图
        if ((kind === 'image' || kind === 'video') && typeof parsedData.url === 'string' && parsedData.url) {
          const rawUrl = parsedData.url
          const baseUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
            ? rawUrl
            : `http://127.0.0.1:8088${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
          const thumbUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}type=thumb`
          await new Promise<void>((resolve) => {
            const preImg = new Image()
            const timer = setTimeout(resolve, 1500)
            const done = () => { clearTimeout(timer); resolve() }
            preImg.onload = () => {
              if (typeof preImg.decode === 'function') {
                preImg.decode().then(done).catch(done)
              } else {
                done()
              }
            }
            preImg.onerror = done
            preImg.src = thumbUrl
          })
        }
        insertNodeWithGroupExpansion(mediaNode, targetGroupId)
        if (targetGroupId) {
          api.updateNode(finalId, { group_id: targetGroupId }).catch(() => {})
        }
        return
      }
    } catch (err) {
      if (kind !== 'image') {
        console.error(`[ContextMenu] 上传${kind === 'video' ? '视频' : '音频'}失败:`, err)
        return
      }
      console.warn('[ContextMenu] 后端 uploadAndCreateNode 异常，转为前端 fallback 创建:', err)
    }

    // 图片节点前端 FileReader Base64 兜底
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const b64 = ev.target?.result as string
      const fallbackNode = {
        id,
        type: 'image',
        position: { x: pos.x, y: pos.y },
        data: { base64: b64, title: defaultTitle, collapsed: false, group_id: targetGroupId },
        style: { width: w, height: h },
      }
      insertNodeWithGroupExpansion(fallbackNode, targetGroupId)
      await api.createNode({
        id,
        type: 'image',
        x: pos.x,
        y: pos.y,
        width: w,
        height: h,
        title: defaultTitle,
        data: JSON.stringify({ base64: b64 }),
        collapsed: false,
        group_id: targetGroupId,
      }).catch((err) => console.error('[ContextMenu] 创建图片节点失败:', err))
    }
    reader.readAsDataURL(file)
  }

  // 🌟 统一上传文件（自动识别文档 / 图片 / 视频 / 音频并生成对应节点，支持多选）
  const uploadFilesAt = async (files: File[], clickPos: { x: number; y: number }) => {
    if (files.length === 0) return
    const basePos = toFlowPosition({ x: clickPos.x, y: clickPos.y })
    for (let i = 0; i < files.length; i++) {
      await uploadSingleFile(files[i], {
        x: basePos.x + i * 36,
        y: basePos.y + i * 36,
      })
    }
  }
  uploadFilesAtRef.current = uploadFilesAt

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    setContextMenu(null)
    if (files.length === 0) {
      e.target.value = ''
      return
    }

    const clickPos = uploadPosRef.current || { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    uploadPosRef.current = null
    await uploadFilesAt(files, clickPos)

    e.target.value = ''
  }

  // 🌟 多选打组（彻底斩断类型死穴）
  const handleGroup = useCallback(() => {
    if (!contextMenu?.boxNodeIds?.length) return
    const ids = contextMenu.boxNodeIds
    setContextMenu(null)

    const currentNodes = getNodes()
    const selected = currentNodes.filter(n => {
      return ids.includes(n.id) && n.type !== 'group'
    })
    if (selected.length === 0) return

    canvasHistoryApi.pushHistory()

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const n of selected) {
      const b = getNodeBounds(n, currentNodes)
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width)
      maxY = Math.max(maxY, b.y + b.height)
    }

    const groupId = `group-${Date.now()}`
    const groupColor = pickDistinctGroupColor(currentNodes)
    const groupX = Math.round(minX - GROUP_PAD_X)
    const groupY = Math.round(minY - GROUP_PAD_TOP)
    const groupW = Math.max(GROUP_MIN_W, Math.round((maxX - minX) + GROUP_PAD_X * 2))
    const groupH = Math.max(GROUP_MIN_H, Math.round((maxY - minY) + GROUP_PAD_TOP + GROUP_PAD_BOTTOM))

    const newGroupNode = {
      id: groupId, type: 'group', position: { x: groupX, y: groupY },
      style: { width: groupW, height: groupH },
      data: { title: '新分组', color: groupColor, opacity: 0.12 },
      zIndex: -10
    }

    const selectedIdSet = new Set(selected.map(s => s.id))
    setNodes(nds => sortGroupsFirst(
      nds.map(n => selectedIdSet.has(n.id)
        ? { ...n, data: { ...n.data, group_id: groupId } }
        : n
      ).concat(newGroupNode)
    ))
    setBoxSelection(null)

    api.createNode({
      id: groupId, type: 'group', x: groupX, y: groupY,
      width: groupW, height: groupH, title: '新分组',
      data: JSON.stringify({ color: groupColor, opacity: 0.12 }),
      collapsed: false, group_id: '',
    }).then(() => {
      Promise.all(Array.from(selectedIdSet).map(id => api.updateNode(id, { group_id: groupId }))).catch(() => {})
    }).catch(() => {})

  }, [contextMenu, setContextMenu, setBoxSelection, getNodes, setNodes])

  const handleMove = useCallback(() => {
    if (!contextMenu?.boxNodeIds?.length) return
    const ids = contextMenu.boxNodeIds
    setPendingSelectNodeIds(ids)
    setContextMenu(null)
    setBoxSelection(null)
  }, [contextMenu, setContextMenu, setPendingSelectNodeIds, setBoxSelection])

  // 🌟 安全解组（删除组框但保留所有成员节点，支持撤销）
  const handleUngroup = useCallback(() => {
    const gid = contextMenu?.groupId || (contextMenu?.type === 'node' && contextMenu.nodeType === 'group' ? contextMenu.nodeId : '')
    if (!gid) return

    canvasHistoryApi.pushHistory()

    const currentNodes = getNodes()
    const members = currentNodes.filter(n => getStoredGroupId(n) === gid)

    setNodes(nds => {
      return nds.filter(n => n.id !== gid).map(n => {
        if (getStoredGroupId(n) === gid) {
          return { ...n, data: { ...n.data, group_id: '' } }
        }
        return n
      })
    })
    setContextMenu(null)
    setBoxSelection(null)

    const memberPromises = members.map(m => {
      return api.updateNode(m.id, { group_id: '', x: m.position.x, y: m.position.y }).catch(() => {})
    })

    Promise.all([...memberPromises, api.deleteNode(gid).catch(() => {})]).catch(() => {})
  }, [contextMenu, getNodes, setNodes, setContextMenu, setBoxSelection])

  // 🌟 图片节点重命名
  const handleRenameImage = useCallback(() => {
    if (!contextMenu?.nodeId) return
    const nid = contextMenu.nodeId
    setContextMenu(null)
    // 通过 store 信号触发对应 ImageNode 进入重命名模式
    setRenamingNodeId(nid)
  }, [contextMenu, setContextMenu, setRenamingNodeId])

  const isGroup = contextMenu?.nodeType === 'group'
  const currentCoords = contextMenu ? (coords || calcCoords(contextMenu)) : { x: 0, y: 0 }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="text/plain,text/markdown,text/csv,application/json,image/*,video/*,audio/*,.txt,.md,.text,.markdown,.json,.csv,.mp4,.webm,.mov,.mkv,.mp3,.wav,.flac,.ogg,.m4a,.aac"
        style={{ display: 'none' }}
        onChange={handleFileUpload}
      />
      {contextMenu && (
        <div
          ref={ref}
          key={menuKey}
          className="context-menu bubble-menu"
          style={{
            left: currentCoords.x,
            top: currentCoords.y,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
        {contextMenu.type === 'pane' && (
          <>
            <button className="bubble-capsule-island doc" onClick={() => createNode('document')}>
              <FileText size={15} />
              <span>新建文档</span>
            </button>
            <button className="bubble-capsule-island chat" onClick={() => createNode('chat')}>
              <MessageSquare size={15} />
              <span>新建对话</span>
            </button>
            <button className="bubble-capsule-island group" onClick={() => createNode('group')}>
              <FolderOpen size={15} />
              <span>新建分组</span>
            </button>
            <button className="bubble-capsule-island upload" onClick={startUpload}>
              <Upload size={15} />
              <span>上传文件</span>
            </button>
            <button className="bubble-capsule-island ai-image" onClick={() => createNode('ai_image')}>
              <Sparkles size={15} />
              <span>AI 生图</span>
            </button>
            <button className="bubble-capsule-island ai-image" onClick={() => createNode('ai_video')}>
              <Film size={15} />
              <span>AI 生视频</span>
            </button>
          </>
        )}

        {contextMenu.type === 'node' && (
          <>
            {!isGroup &&
              contextMenu.nodeType !== 'image' &&
              contextMenu.nodeType !== 'video' &&
              contextMenu.nodeType !== 'audio' &&
              contextMenu.nodeType !== 'ai_image' &&
              contextMenu.nodeType !== 'ai_video' && (
              <button
                className="bubble-capsule-island open"
                onClick={() => {
                  setContextMenu(null)
                  openPanel(contextMenu.nodeType === 'chat' ? 'chat' : 'doc', contextMenu.nodeId!)
                }}
              >
                <ExternalLink size={15} />
                <span>打开详情</span>
              </button>
            )}

            {(contextMenu.nodeType === 'image' ||
              contextMenu.nodeType === 'video' ||
              contextMenu.nodeType === 'audio' ||
              contextMenu.nodeType === 'ai_image' ||
              contextMenu.nodeType === 'ai_video') && (
              <>
                <button className="bubble-capsule-island rename" onClick={handleRenameImage}>
                  <Pencil size={15} />
                  <span>重命名</span>
                </button>
                <button
                  className="bubble-capsule-island save"
                  onClick={async () => {
                    const nid = contextMenu.nodeId
                    setContextMenu(null)
                    const node = getNodes().find(n => n.id === nid)
                    if (!node) return
                    const parsedData = typeof node.data === 'string' ? JSON.parse(node.data || '{}') : (node.data || {})
                    const rawUrl: string = parsedData.url || ''
                    const rawB64: string = parsedData.base64 || ''
                    if (!rawUrl && !rawB64) {
                      alert('暂无媒体内容')
                      return
                    }
                    const rawTitle = String(parsedData.title || node.data?.title || 'download').trim() || 'download'

                    // 1. 优先调用后端原生系统保存对话框接口（支持 PNG / EXR / JPG / WebP 原始无损文件落盘，不依赖前端跨域 <a download>）
                    try {
                      const token = useStore.getState().token || ''
                      const res = await fetch('http://127.0.0.1:8088/api/assets/save-dialog', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ url: rawUrl, base64: rawB64, title: rawTitle }),
                      })
                      if (res.ok) {
                        return
                      }
                    } catch (err) {
                      console.warn('[ContextMenu] /api/assets/save-dialog 调用异常，转为浏览器 Blob 下载:', err)
                    }

                    // 2. 浏览器端 Fallback：通过 fetch 拉取原始字节流转同源 Blob URL 下载，解决跨域 <a download> 失效问题
                    const extMatch = rawUrl.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/)
                    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.png'
                    const safeName = rawTitle.replace(/[\\/:*?"<>|]/g, '_').trim() || 'download'
                    const filename = safeName.toLowerCase().endsWith(ext) ? safeName : `${safeName}${ext}`

                    if (rawUrl) {
                      const fullUrl = rawUrl.startsWith('http')
                        ? rawUrl
                        : `http://127.0.0.1:8088${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
                      const downloadUrl = `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}download=1`
                      try {
                        const resp = await fetch(downloadUrl)
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
                        const blob = await resp.blob()
                        const blobUrl = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = blobUrl
                        a.download = filename
                        document.body.appendChild(a)
                        a.click()
                        document.body.removeChild(a)
                        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000)
                        return
                      } catch (err) {
                        console.error('[ContextMenu] Blob 下载图片失败:', err)
                      }
                    }

                    if (rawB64) {
                      const a = document.createElement('a')
                      a.href = rawB64
                      a.download = filename
                      document.body.appendChild(a)
                      a.click()
                      document.body.removeChild(a)
                    }
                  }}
                >
                  <Save size={15} />
                  <span>保存图片</span>
                </button>
              </>
            )}

            {isGroup && (
              <>
                <button className="bubble-capsule-island ungroup" onClick={handleUngroup}>
                  <Ungroup size={15} />
                  <span>仅解散分组</span>
                </button>
                {(window as any)?.go?.main?.App?.ExportAssetsBundle && (
                  <button
                    className="bubble-capsule-island export"
                    onClick={async () => {
                      const gid = contextMenu.nodeId
                      if (!gid) return
                      setContextMenu(null)
                      const allNodes = getNodes()
                      const memberIds = allNodes
                        .filter(n => getStoredGroupId(n) === gid)
                        .map(n => n.id)
                      const exportIds = Array.from(new Set([gid, ...memberIds]))
                      const { currentProjectId, currentProjectTitle } = useStore.getState()
                      await (window as any).go.main.App.ExportAssetsBundle(
                        currentProjectId || '',
                        currentProjectTitle || 'smart-alliance',
                        exportIds,
                      )
                    }}
                  >
                    <FolderOpen size={15} />
                    <span>导出选中</span>
                  </button>
                )}
              </>
            )}

            <button className="bubble-capsule-island danger" onClick={deleteNode}>
              <Trash2 size={15} />
              <span>{isGroup ? '删除整组（含成员）' : '删除'}</span>
            </button>
          </>
        )}

        {contextMenu.type === 'boxSelect' && (
          <>
            <button className="bubble-capsule-island group" onClick={handleGroup}>
              <FolderOpen size={15} />
              <span>组合为组</span>
            </button>
            {(window as any)?.go?.main?.App?.ExportAssetsBundle && (
              <button
                className="bubble-capsule-island export"
                onClick={async () => {
                  const ids = contextMenu.boxNodeIds || []
                  if (ids.length === 0) return
                  setContextMenu(null)
                  const { currentProjectId, currentProjectTitle } = useStore.getState()
                  await (window as any).go.main.App.ExportAssetsBundle(
                    currentProjectId || '',
                    currentProjectTitle || 'smart-alliance',
                    ids,
                  )
                }}
              >
                <FolderOpen size={15} />
                <span>导出选中 ({contextMenu.boxNodeIds?.length || 0})</span>
              </button>
            )}
          </>
        )}
      </div>
      )}
    </>
  )
}
