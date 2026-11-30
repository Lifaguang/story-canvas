import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ReactFlow, {
  Node,
  Edge,
  addEdge,
  useNodesState,
  useEdgesState,
  Connection,
  Background,
  BackgroundVariant,
  MiniMap,
  useReactFlow,
  MarkerType,
  Viewport,
  ReactFlowInstance,
} from 'reactflow'
import 'reactflow/dist/style.css'
import { FileText, Upload, MessageSquare } from 'lucide-react'
import { api, comfyApi } from '../api'
import { useStore } from '../store'
import DocumentNode from './nodes/DocumentNode'
import ChatNode from './nodes/ChatNode'
import GroupNode from './nodes/GroupNode'
import ImageNode from './nodes/ImageNode'
import VideoNode from './nodes/VideoNode'
import AudioNode from './nodes/AudioNode'
import AiImageNode from './nodes/AiImageNode'
import { prewarmVideoPosters, toPlayableVideoUrl, releaseVideoElement, restartVideoFromStart, deactivateActiveCanvasVideo, startPreEndLoop } from './nodes/CanvasVideoPlayer'
import { resolveNodeAssetUrl } from './nodes/ai-image/upstream'
import { sleep, isBusyLikeError, retryWrite } from '../utils/retry'
import { toNum, toBool, parseNodeData, getStoredGroupId, getNodeSize, sortGroupsFirst } from '../utils/parse'
import { getNodeAbsolutePosition, getNodeBounds, buildNodePersistPayload, resolveEnclosingGroupId, computeGroupExpansionUpdates, applyGroupRectMap } from '../utils/position'
import { setReactFlowInstance } from '../utils/reactFlowInstance'
import type { NodeUpdatePayload } from '../utils/position'

const edgeStyles: Record<string, React.CSSProperties> = {
  inherit:   { stroke: 'var(--edge-inherit)', strokeWidth: 2 },
  reference: { stroke: 'var(--edge-reference)', strokeWidth: 2 },
  conflict:  { stroke: 'var(--edge-conflict)', strokeWidth: 2 },
  weak:      { stroke: 'var(--edge-weak)',    strokeWidth: 1, strokeDasharray: '6 4' },
}

// 节点快捷创建：与右键菜单六个按钮完全一致（Q/W/E 上排，A/S/D 下排）
const NODE_SHORTCUTS: Record<string, string> = {
  KeyQ: 'ai_image',
  KeyW: 'ai_video',
  KeyE: 'upload',
  KeyA: 'document',
  KeyS: 'chat',
  KeyD: 'group',
}

// 判断保存的视口是否仍能看到至少一个节点；看不到（例如来自其他项目/窗口尺寸变化）则改用 fitView，避免打开项目一片空白
function viewportShowsAnyNode(vp: Viewport, nodes: Node[], width: number, height: number): boolean {
  if (!nodes.length) return true
  if (!Number.isFinite(vp.zoom) || vp.zoom <= 0) return false
  const pad = 24
  return nodes.some((n) => {
    const nw = toNum(n.style?.width, 250)
    const nh = toNum(n.style?.height, 100)
    const x = n.position.x * vp.zoom + vp.x
    const y = n.position.y * vp.zoom + vp.y
    const w = nw * vp.zoom
    const h = nh * vp.zoom
    return x + w > pad && x < width - pad && y + h > pad && y < height - pad
  })
}

function readSavedViewport(pid?: string | null): Viewport | null {
  if (!pid) return null
  try {
    const raw = localStorage.getItem(`sc-viewport:${pid}`)
    if (!raw) return null
    const vp = JSON.parse(raw)
    if (vp && Number.isFinite(vp.x) && Number.isFinite(vp.y) && Number.isFinite(vp.zoom) && vp.zoom > 0) {
      return { x: vp.x, y: vp.y, zoom: vp.zoom }
    }
  } catch {}
  return null
}

// 🛡️ 模块级共享历史 API：向 ContextMenu 等外部组件暴露
export const canvasHistoryApi: {
  pushHistory: () => void
  pushHistoryWithContent: (ids: string[]) => Promise<void>
} = {
  pushHistory: () => {},
  pushHistoryWithContent: async () => {},
}

export default function Canvas() {
  const {
    mode, theme, setContextMenu, openPanel, closePanel,
    refreshKey, highlightedNodeId, setHighlighted,
    boxSelection, setBoxSelection,
    pendingSelectNodeIds, setPendingSelectNodeIds,
    refresh,
  } = useStore()

  const [scissorsPopup, setScissorsPopup] = useState<{ id: string, x: number, y: number } | null>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [edges, setEdges, onEdgesChange] = useEdgesState([])
  const { getNode, getNodes } = useReactFlow()

  // 注意：reactflow 11 在当前 React/zustand 组合下，useReactFlow() 返回的视口方法可能是
  // viewportInitialized=false 的 noop（fitView 直接返回 false，setViewport 不生效）。
  // 因此所有视口操作改用 onInit 拿到的真实实例，否则打开项目/高亮聚焦/适配视口全部会失效。
  const rfInstanceRef = useRef<ReactFlowInstance | null>(null)
  const fitView = useCallback((options?: any) => {
    rfInstanceRef.current?.fitView(options)
  }, [])
  const setViewport = useCallback((vp: Viewport) => {
    rfInstanceRef.current?.setViewport(vp)
  }, [])
  const getViewport = useCallback((): Viewport => {
    return rfInstanceRef.current?.getViewport() ?? { x: 0, y: 0, zoom: 1 }
  }, [])
  const setCenter = useCallback((x: number, y: number, options?: any) => {
    rfInstanceRef.current?.setCenter(x, y, options)
  }, [])
  const screenToFlowPosition = useCallback((position: { x: number; y: number }) => {
    return rfInstanceRef.current?.screenToFlowPosition(position) ?? position
  }, [])

  const groupMembersMapRef = useRef<Record<string, string[]>>({})
  const lastLoadedAtRef = useRef<number>(0)
  const pendingExpandGroupIdsRef = useRef<Set<string>>(new Set())
  const groupExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const restoringRef = useRef(false)
  const loadedProjectRef = useRef<string | null>(null)
  const pendingFitRef = useRef(false)
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null)
  const nodesRef = useRef<Node[]>([])
  const edgesRef = useRef<Edge[]>([])

  const [boxRender, setBoxRender] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const rightDragOccurred = useRef(false)
  const spacePressed = useRef(false)
  const [previewLines, setPreviewLines] = useState<{ x1: number; y1: number }[]>([])
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null)
  const outputDragging = useRef(false)
  const connectingNodeId = useRef<string | null>(null)
  const connectingHandleType = useRef<string | null>(null)
  const didConnectRef = useRef(false)
  const [edgeDropMenu, setEdgeDropMenu] = useState<{ x: number; y: number; targetNodeId: string } | null>(null)
  const edgeDropFileRef = useRef<HTMLInputElement>(null)
  const savedInitialViewport = useMemo(
    () => readSavedViewport(useStore.getState().currentProjectId),
    [],
  )
  const [currentViewport, setCurrentViewport] = useState<Viewport>(() => savedInitialViewport ?? { x: 0, y: 0, zoom: 1 })
  const lastBgZoomRef = useRef<number>(savedInitialViewport?.zoom ?? 1)
  // 有上次视口时首帧就已正确，不需要遮；没有时先隐藏，等 fitView 完成再淡入，避免默认视口→适配的闪跳
  const [viewportSettled, setViewportSettled] = useState<boolean>(() => Boolean(savedInitialViewport))

  useEffect(() => {
    if (viewportSettled) return
    const t = setTimeout(() => setViewportSettled(true), 1500)
    return () => clearTimeout(t)
  }, [viewportSettled])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.code === 'Space' && target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA' && !target.isContentEditable) {
        spacePressed.current = true
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spacePressed.current = false
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  const historyStack = useRef<{ nodes: Node[], edges: Edge[], contentSnapshots?: Record<string, { type: string; docContent?: string; docHtml?: string; convMessages?: string; convSystemPrompt?: string; convProviderId?: string; base64?: string }> }[]>([])
  const preDragState = useRef<{ nodes: Node[], edges: Edge[] } | null>(null)

  const pushCanvasHistory = useCallback(() => {
    const { maxUndoSteps } = useStore.getState()
    const currentNodes = nodesRef.current.map(n => ({ ...n, selected: false, position: { ...n.position } }))
    const currentEdges = edgesRef.current.map(e => ({ ...e, selected: false }))
    
    historyStack.current.push({ nodes: currentNodes, edges: currentEdges })
    if (historyStack.current.length > maxUndoSteps) {
      historyStack.current.shift()
    }
  }, [])

  // 🛡️ 带内容快照的历史压栈：删除节点前先抓取其文档/对话完整内容
  const pushCanvasHistoryWithContent = useCallback(async (nodeIds: string[]) => {
    const { maxUndoSteps } = useStore.getState()
    const currentNodes = nodesRef.current.map(n => ({ ...n, selected: false, position: { ...n.position } }))
    const currentEdges = edgesRef.current.map(e => ({ ...e, selected: false }))
    
    const contentSnapshots: Record<string, any> = {}
    for (const nid of nodeIds) {
      const node = nodesRef.current.find(n => n.id === nid)
      if (!node) continue
      if (node.type === 'document') {
        try {
          const doc = await api.getDoc(nid)
          if (doc) {
            contentSnapshots[nid] = { type: 'document', docContent: doc.content, docHtml: doc.html }
          }
        } catch {}
      } else if (node.type === 'chat') {
        try {
          const conv = await api.getConversation(nid)
          if (conv) {
            contentSnapshots[nid] = { type: 'chat', convMessages: conv.messages, convSystemPrompt: conv.system_prompt, convProviderId: conv.provider_id }
          }
        } catch {}
      } else if (node.type === 'image' || node.type === 'ai_image') {
        // 🛡️ 图片节点：从节点 data 中直接提取 base64（已在前端状态中）
        const parsedData = typeof node.data === 'string' ? JSON.parse(node.data || '{}') : (node.data || {})
        if (parsedData.base64) {
          contentSnapshots[nid] = { type: 'image', base64: parsedData.base64 }
        }
      }
    }
    
    historyStack.current.push({ nodes: currentNodes, edges: currentEdges, contentSnapshots })
    if (historyStack.current.length > maxUndoSteps) {
      historyStack.current.shift()
    }
  }, [])

  // 把真函数挂到模块级共享对象上，供 ContextMenu 等外部组件调用
  canvasHistoryApi.pushHistory = pushCanvasHistory
  canvasHistoryApi.pushHistoryWithContent = pushCanvasHistoryWithContent

  const handleUndo = useCallback(async () => {
    if (historyStack.current.length === 0) return
    const targetState = historyStack.current.pop()!
    
    const prevNodes = targetState.nodes
    const prevEdges = targetState.edges
    const currNodes = nodesRef.current
    const currEdges = edgesRef.current

    useStore.getState().setBoxSelection(null)
    useStore.getState().setGroupEditMode(null)

    const newPosMap: Record<string, {x: number, y: number}> = {}
    prevNodes.forEach(n => { newPosMap[n.id] = { ...n.position } })
    latestPositionsRef.current = newPosMap

    setNodes(prevNodes)
    setEdges(prevEdges)

    const nodesToDelete = currNodes.filter(cn => !prevNodes.find(pn => pn.id === cn.id))
    const nodesToAdd = prevNodes.filter(pn => !currNodes.find(cn => cn.id === pn.id))
    const nodesToUpdate = prevNodes.filter(pn => {
      const cn = currNodes.find(n => n.id === pn.id)
      return cn && (cn.position.x !== pn.position.x || cn.position.y !== pn.position.y)
    })
    
    const edgesToDelete = currEdges.filter(ce => !prevEdges.find(pe => pe.id === ce.id))
    const edgesToAdd = prevEdges.filter(pe => !currEdges.find(ce => ce.id === pe.id))

    for (const n of nodesToDelete) { await api.deleteNode(n.id).catch(()=>{}) }
    
    // 🛡️ 从历史快照中取出完整内容快照，撤销恢复时一并还原文档/对话数据
    const snapshots = targetState.contentSnapshots || {}
    for (const n of nodesToAdd) {
       const title = n.data?.title || '恢复的节点'
       // ✅ handleCreateNode 后端已自动为 document/chat 类型创建 docs/conversations 记录
       await retryWrite(() => api.createNode({
         id: n.id, type: n.type as string, x: n.position.x, y: n.position.y,
         width: n.style?.width || 250, height: n.style?.height || 100,
         title, data: JSON.stringify(n.data || {}),
         group_id: n.data?.group_id || ''
       } as any), 3).catch(()=>{})
       const snap = snapshots[n.id]
       if (n.type === 'document' && snap?.docContent !== undefined) {
         // 后端 createNode 会创建空 Doc，这里用快照内容覆写
         await retryWrite(() => api.createDoc({ node_id: n.id, title, content: snap.docContent ?? '', html: snap.docHtml ?? '' } as any), 3).catch(()=>{})
       } else if (n.type === 'chat') {
         const convMessages = snap?.convMessages ?? '[]'
         const convSystemPrompt = snap?.convSystemPrompt ?? ''
         const convProviderId = snap?.convProviderId ?? ''
         // 后端 createNode 已自动创建 Conversation 记录，这里回填消息内容
         if (convMessages !== '[]' || convSystemPrompt || convProviderId) {
           const convUp: Record<string, any> = {}
           if (convMessages !== '[]') convUp.messages = convMessages
           if (convSystemPrompt) convUp.system_prompt = convSystemPrompt
           if (convProviderId) convUp.provider_id = convProviderId
           if (Object.keys(convUp).length > 0) {
             await retryWrite(() => api.updateConversation(n.id, convUp as any), 3).catch(()=>{})
           }
         }
       } else if ((n.type === 'image' || n.type === 'ai_image') && snap?.base64 !== undefined) {
         // 🛡️ 图片节点：用快照中的 base64 还原图片内容
         const parsedData = typeof n.data === 'string' ? JSON.parse(n.data || '{}') : (n.data || {})
         parsedData.base64 = snap.base64
         await retryWrite(() => api.updateNode(n.id, { data: JSON.stringify(parsedData) } as any), 3).catch(()=>{})
       }
   }

    if (nodesToUpdate.length > 0) {
       const updates = nodesToUpdate.map(n => ({
          id: n.id, x: n.position.x, y: n.position.y,
          width: n.style?.width as number, height: n.style?.height as number,
          group_id: n.data?.group_id || ''
       }))
       await persistNodeUpdates(updates).catch(()=>{})
    }

    for (const e of edgesToDelete) { await api.deleteEdge(e.id).catch(()=>{}) }
    
    if (edgesToAdd.length > 0) {
       const edgePayloads = edgesToAdd.map(e => ({
          id: e.id, source: e.source, target: e.target,
          type: (e.data as any)?.edgeType || 'inherit', note: (e.data as any)?.note || ''
       }))
       await persistEdgesSequentially(edgePayloads).catch(()=>{})
    }

  }, [setNodes, setEdges]) // persistNodeUpdates removed from dependencies here as it causes scope issues, it's defined below

  const isPointCoveredByNode = useCallback((clientX: number, clientY: number) => {
    const els = document.elementsFromPoint(clientX, clientY)
    return els.some((el) => {
      if (!(el instanceof HTMLElement)) return false
      if (el.closest('.react-flow__handle')) return false
      return Boolean(el.closest('.react-flow__node:not(.react-flow__node-group)'))
    })
  }, [])

  const onEdgeClick = useCallback((event: React.MouseEvent, edge: Edge) => {
    if (isPointCoveredByNode(event.clientX, event.clientY)) return
    event.stopPropagation();
    event.preventDefault();
    setScissorsPopup({
      id: edge.id,
      x: event.clientX,
      y: event.clientY,
    });
  }, [isPointCoveredByNode]);

  const closeScissors = useCallback(() => {
    if (scissorsPopup) setScissorsPopup(null);
  }, [scissorsPopup]);

  useEffect(() => {
    if (!scissorsPopup) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('.edge-delete-button')) return
      setScissorsPopup(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [scissorsPopup])

  const handleDeleteEdge = useCallback((id: string) => {
    pushCanvasHistory() 
    setEdges((eds) => eds.filter((e) => e.id !== id));
    api.deleteEdge(id).catch(err => console.error('Delete edge failed:', err));
    setScissorsPopup(null); 
  }, [setEdges, pushCanvasHistory]);

  const latestPositionsRef = useRef<Record<string, { x: number; y: number }>>({})

  const [previewImg, setPreviewImg] = useState<{
    src: string;
    title: string;
    scale: number;
    offsetX: number; 
    offsetY: number; 
  } | null>(null);

  const isDragging = useRef(false);
  const didDragPreview = useRef(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const currentViewX = useRef(0);
  const currentViewY = useRef(0);

  const previewIsVideo = Boolean(previewImg && /\.(mp4|webm|mov|mkv)(\?|$)/i.test(previewImg.src))
  const modalVideoRef = useRef<HTMLVideoElement | null>(null)

  // 稳定的 ref 回调：内联箭头函数会导致 React 每次重渲染都先卸下并重新挂载 ref，
  // 而卸下时的 releaseVideoElement 会移除 src，使预览视频播放一次后直接变黑。
  const setModalPreviewVideoRef = useCallback((el: HTMLVideoElement | null) => {
    modalVideoRef.current = el
    const prev = (window as any).__scModalPreviewVideo as HTMLVideoElement | undefined
    if (prev && prev !== el) {
      releaseVideoElement(prev)
    }
    ;(window as any).__scModalPreviewVideo = el || undefined
  }, [])

  // 与节点播放器一致：结尾前提前 seek 回 0，避免带音轨的自动 play() 被 WebKit 拒绝
  useEffect(() => {
    if (!previewIsVideo) return
    const v = modalVideoRef.current
    if (!v) return
    return startPreEndLoop(v)
  }, [previewIsVideo, previewImg?.src])

  const rightClickStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    document.documentElement.style.setProperty('--vp-zoom', currentViewport.zoom.toString())
  }, [currentViewport.zoom])

  useEffect(() => {
    const onOpenPreview = (e: Event) => {
      const detail = (e as CustomEvent<{ src?: string; title?: string }>).detail
      if (detail?.src) {
        if (/\.(mp4|webm|mov|mkv)(\?|$)/i.test(detail.src)) {
          // 全屏预览前先释放画布上唯一的节点解码器，避免两个 GStreamer 管道抢显存/互相卡死
          deactivateActiveCanvasVideo()
        }
        setPreviewImg({
          src: detail.src,
          title: detail.title || '图片预览',
          scale: 1,
          offsetX: 0,
          offsetY: 0,
        })
      }
    }
    window.addEventListener('open-image-preview', onOpenPreview)
    return () => window.removeEventListener('open-image-preview', onOpenPreview)
  }, [])

  useEffect(() => {
    if (!previewImg) return
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setPreviewImg(null)
      }
    }
    document.addEventListener('keydown', onEsc, true)
    return () => document.removeEventListener('keydown', onEsc, true)
  }, [previewImg])

  useLayoutEffect(() => { nodesRef.current = nodes }, [nodes])
  useLayoutEffect(() => { edgesRef.current = edges }, [edges])

  const nodeTypes = useMemo(() => ({
    document: DocumentNode,
    chat:     ChatNode,
    group:    GroupNode,
    image:    ImageNode,
    video:    VideoNode,
    audio:    AudioNode,
    ai_image: AiImageNode,
    ai_video: AiImageNode,
  }), [])

  const displayNodes = nodes

  const persistNodeUpdatesRef = useRef<((updates: NodeUpdatePayload[]) => Promise<void>) | null>(null)

  const scheduleExpandGroups = useCallback((groupIds: string[]) => {
    groupIds.forEach(gid => { if (gid) pendingExpandGroupIdsRef.current.add(gid) })
    if (pendingExpandGroupIdsRef.current.size === 0) return
    if (groupExpandTimerRef.current) clearTimeout(groupExpandTimerRef.current)
    groupExpandTimerRef.current = setTimeout(async () => {
      groupExpandTimerRef.current = null
      const targetIds = Array.from(pendingExpandGroupIdsRef.current)
      pendingExpandGroupIdsRef.current.clear()
      if (targetIds.length === 0) return

      const currentNodes = getNodes()
      const rectMap = computeGroupExpansionUpdates(currentNodes, targetIds, latestPositionsRef.current)
      const changedIds = Object.keys(rectMap)
      if (changedIds.length === 0) return

      setNodes(nds => applyGroupRectMap(nds, rectMap))
      const updates: NodeUpdatePayload[] = changedIds.map(gid => ({
        id: gid,
        x: rectMap[gid].x,
        y: rectMap[gid].y,
        width: rectMap[gid].width,
        height: rectMap[gid].height,
      }))
      if (persistNodeUpdatesRef.current) {
        await persistNodeUpdatesRef.current(updates).catch(() => {})
      }
    }, 160)
  }, [getNodes, setNodes])

  useEffect(() => {
    return () => {
      if (groupExpandTimerRef.current) clearTimeout(groupExpandTimerRef.current)
    }
  }, [])

  const wrappedOnNodesChange = useCallback((changes: any[]) => {
    const finalChanges: any[] = []
    const selectMap = new Map<string, boolean>()
    const grewGroupIds: string[] = []

    for (const c of changes) {
      if (c.type === 'select') {
        selectMap.set(c.id, c.selected)
        continue
      }

      if (c.type === 'dimensions' && c.dimensions) {
        const node = nodesRef.current.find(n => n.id === c.id)
        if (node && node.type !== 'group') {
          const gid = getStoredGroupId(node)
          if (gid) {
            const prevSize = getNodeSize(node)
            const grew = c.dimensions.width > prevSize.width + 2 || c.dimensions.height > prevSize.height + 2
            if (c.resizing === false || (grew && Date.now() - lastLoadedAtRef.current > 1200)) {
              grewGroupIds.push(gid)
            }
          }
        }
        finalChanges.push(c)
        continue
      }

      if (c.type === 'position' && c.position) {
        const oldPos = latestPositionsRef.current[c.id] || { x: c.position.x, y: c.position.y }
        const dx = c.position.x - oldPos.x
        const dy = c.position.y - oldPos.y

        latestPositionsRef.current[c.id] = { x: c.position.x, y: c.position.y }
        finalChanges.push(c)

        const node = nodesRef.current.find(n => n.id === c.id)
        if (node?.type === 'group') {
          if (dx !== 0 || dy !== 0) {
            if (!groupMembersMapRef.current[node.id]) {
              groupMembersMapRef.current[node.id] = nodesRef.current
                .filter(n => getStoredGroupId(n) === node.id)
                .map(n => n.id)
            }
            const memberIds = groupMembersMapRef.current[node.id] || []
            const members = nodesRef.current.filter(n => memberIds.includes(n.id))

            members.forEach(member => {
              const isNativelyMoving = changes.some(ch => ch.id === member.id && ch.type === 'position')

              if (!isNativelyMoving) {
                const mOldPos = latestPositionsRef.current[member.id] || { x: member.position.x, y: member.position.y }
                const newX = mOldPos.x + dx
                const newY = mOldPos.y + dy

                latestPositionsRef.current[member.id] = { x: newX, y: newY }

                finalChanges.push({
                  id: member.id,
                  type: 'position',
                  position: { x: newX, y: newY },
                  dragging: c.dragging,
                })
              }
            })
          }
          continue
        }
      }

      finalChanges.push(c)
    }

    if (selectMap.size > 0) {
      setBoxSelection(null)
      for (const [id, selected] of selectMap) {
        finalChanges.push({ id, type: 'select', selected })
      }
    }

    onNodesChange(finalChanges)

    if (grewGroupIds.length > 0) {
      scheduleExpandGroups(grewGroupIds)
    }
  }, [onNodesChange, setBoxSelection, scheduleExpandGroups])

  const loadCanvas = useCallback(() => {
    return api.getCanvas().then((data) => {
      const rawNodes = data.nodes || []

      const rfNodes: Node[] = rawNodes.map((n: any) => {
        const parsed = parseNodeData(n.data)
        const width = toNum(n.width, n.type === 'group' ? 360 : (n.type === 'image' || n.type === 'ai_image') ? 320 : 250)
        const height = toNum(n.height, n.type === 'group' ? 240 : (n.type === 'image' || n.type === 'ai_image') ? 240 : 100)
        const groupId = n.type === 'group' ? '' : String(n.group_id || parsed.group_id || '')
        const title =
          typeof parsed.title === 'string' && parsed.title.trim()
            ? parsed.title
            : n.title
        const collapsed =
          n.collapsed === undefined || n.collapsed === null
            ? toBool(parsed.collapsed, false)
            : toBool(n.collapsed, false)

        return {
          id: n.id,
          type: n.type,
          position: {
            x: toNum(n.x),
            y: toNum(n.y),
          },
          data: {
            ...parsed,
            title,
            collapsed,
            group_id: groupId,
          },
          style: { width, height },
          zIndex: n.type === 'group' ? -10 : undefined,
        }
      })

      const sortedNodes = sortGroupsFirst(rfNodes)

      const rfEdges: Edge[] = data.edges.map((e: any) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        data: { edgeType: e.type, note: e.note },
        style: edgeStyles[e.type] || edgeStyles.inherit,
        animated: e.type === 'weak',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16, height: 16,
          color: (edgeStyles[e.type] || edgeStyles.inherit).stroke as string,
        },
        label: e.note || undefined,
        labelStyle: { fill: 'var(--text-muted)', fontSize: 11, fontFamily: 'DM Mono' },
        labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.9 },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 3,
      }))

      setNodes(sortedNodes)
      setEdges(rfEdges)

      const posMap: Record<string, { x: number; y: number }> = {}
      sortedNodes.forEach(n => {
        posMap[n.id] = { x: n.position.x, y: n.position.y }
      })
      latestPositionsRef.current = posMap
      groupMembersMapRef.current = {}
      lastLoadedAtRef.current = Date.now()

      const videoUrls = sortedNodes
        .filter((n) => {
          const url = typeof n.data?.url === 'string' ? n.data.url : ''
          if (!url) return false
          if (n.type === 'video') return true
          if (n.type === 'ai_video' || n.type === 'ai_image') {
            return n.data?.media_type === 'video' || /\.(mp4|webm|mov|mkv)(\?|$)/i.test(url)
          }
          return false
        })
        .map((n) => resolveNodeAssetUrl(n.data.url))
        .filter(Boolean)
      prewarmVideoPosters(videoUrls)
      return sortedNodes

    }).catch(err => {
      console.error('[Canvas] load error:', err)
      return [] as Node[]
    })
  }, [setNodes, setEdges])

  useEffect(() => {
    const pid = useStore.getState().currentProjectId || ''
    loadCanvas().then((loadedNodes) => {
      // 加载期间已切到其他项目：丢弃这次结果，避免用旧项目节点覆盖新项目
      if (!pid || (useStore.getState().currentProjectId || '') !== pid) return
      comfyApi.getActiveTasks(pid).then((tasks) => {
        if (!Array.isArray(tasks)) return
        const st = useStore.getState()
        for (const t of tasks) {
          if (!t.canvas_node_id) continue
          const progressText =
            t.max_steps > 0 && t.step > 0
              ? `ComfyUI 采样中 ${t.step} / ${t.max_steps} 步...`
              : t.message || 'ComfyUI 处理中...'
          st.setAiGenTask(t.canvas_node_id, {
            running: true,
            progress: progressText,
            error: '',
          })
        }
      }).catch(() => {})

      const isProjectSwitch = loadedProjectRef.current !== pid
      loadedProjectRef.current = pid
      // 只有切换项目/首次打开才重置视口；同项目的 SSE 刷新保持用户当前视角
      if (!isProjectSwitch) {
        // 安全网：同项目刷新时若当前视口已看不到任何节点（例如旧的默认视口），也补一次 fit
        const rect = containerRef.current?.getBoundingClientRect()
        if (rect && !viewportShowsAnyNode(getViewport(), loadedNodes, rect.width, rect.height)) {
          pendingFitRef.current = true
        } else {
          return
        }
      }

      // ReactFlow 初始化可能晚于接口返回，等 onInit 拿到实例后再应用视口
      const start = (attempt: number) => {
        if ((useStore.getState().currentProjectId || '') !== pid) return
        if (!rfInstanceRef.current) {
          if (attempt < 50) setTimeout(() => start(attempt + 1), 100)
          return
        }
        setTimeout(() => {
          if ((useStore.getState().currentProjectId || '') !== pid) return
          let restored = false
          if (isProjectSwitch && savedInitialViewport) {
            const rect = containerRef.current?.getBoundingClientRect()
            if (rect && viewportShowsAnyNode(savedInitialViewport, loadedNodes, rect.width, rect.height)) {
              // 已在 <ReactFlow defaultViewport> 首帧应用，无需再 setViewport（避免闪跳）
              restored = true
              lastBgZoomRef.current = savedInitialViewport.zoom || 1
              setCurrentViewport(savedInitialViewport)
            }
          }
          if (!restored) {
            const rect = containerRef.current?.getBoundingClientRect()
            const vp = getViewport()
            const needFit = isProjectSwitch || pendingFitRef.current || !rect || !viewportShowsAnyNode(vp, loadedNodes, rect.width, rect.height)
            pendingFitRef.current = false
            if (needFit) {
              try { fitView({ padding: 0.15, duration: 0 }) } catch {}
              // 首次 fitView 可能早于 ReactFlow 完成节点测量；若仍看不到任何节点，稍后重试一次
              setTimeout(() => {
                if ((useStore.getState().currentProjectId || '') !== pid) return
                const r = containerRef.current?.getBoundingClientRect()
                if (!r) return
                const v = getViewport()
                if (!viewportShowsAnyNode(v, loadedNodes, r.width, r.height)) {
                  try { fitView({ padding: 0.15, duration: 0 }) } catch {}
                }
              }, 350)
            }
          }
          setTimeout(() => setViewportSettled(true), 60)
        }, 80)
      }
      start(0)
    })
  }, [loadCanvas, refreshKey, setViewport, fitView, getViewport, savedInitialViewport])

  useEffect(() => {
    const es = new EventSource('http://127.0.0.1:8088/api/canvas/events')
    es.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data || '{}')
        const curPid = useStore.getState().currentProjectId
        if (!msg.project_id || msg.project_id === curPid || msg.project_id === '*') {
          if (msg.type === 'comfy_progress') {
            if (msg.node_id) {
              const st = useStore.getState()
              if (msg.status === 'queued' || msg.status === 'running') {
                const progressText =
                  msg.max_steps > 0 && msg.step > 0
                    ? `ComfyUI 采样中 ${msg.step} / ${msg.max_steps} 步...`
                    : msg.message || 'ComfyUI 处理中...'
                st.setAiGenTask(msg.node_id, {
                  running: true,
                  progress: progressText,
                  error: '',
                })
              } else if (msg.status === 'error') {
                st.setAiGenTask(msg.node_id, {
                  running: false,
                  progress: '',
                  error: msg.error || msg.message || 'ComfyUI 生成失败',
                })
              } else if (msg.status === 'completed') {
                st.clearAiGenTask(msg.node_id)
              }
            }
            return
          }
          useStore.getState().refresh()
          if (msg.highlight_node_id) {
            setTimeout(() => useStore.getState().setHighlighted(msg.highlight_node_id), 120)
          }
        }
      } catch {}
    }
    return () => es.close()
  }, [])

  useEffect(() => {
    if (!highlightedNodeId) return
    const focusTimer = setTimeout(() => {
      const node = getNode(highlightedNodeId)
      if (!node) return
      const bounds = getNodeBounds(node, nodesRef.current)
      const cx = bounds.x + bounds.width / 2
      const cy = bounds.y + bounds.height / 2
      setCenter(cx, cy, { zoom: 1.2, duration: 400 })
      setNodes(nds => nds.map(n => ({ ...n, selected: n.id === highlightedNodeId })))
    }, 150)
    const clearTimer = setTimeout(() => setHighlighted(null), 3000)
    return () => { clearTimeout(focusTimer); clearTimeout(clearTimer) }
  }, [highlightedNodeId, getNode, setCenter, setNodes, setHighlighted])

  useEffect(() => {
    let rafId = 0
    let lastX = 0
    let lastY = 0

    const updateProximity = () => {
      rafId = 0
      const x = lastX
      const y = lastY
      const NODE_PROXIMITY = 44
      const HANDLE_GROW_DIST = 56

      document.querySelectorAll('.react-flow__node').forEach(el => {
        const nodeEl = el as HTMLElement
        if (nodeEl.classList.contains('react-flow__node-group')) {
          nodeEl.classList.remove('node-near')
          return
        }
        const nr = nodeEl.getBoundingClientRect()
        const near =
          x >= nr.left - NODE_PROXIMITY &&
          x <= nr.right + NODE_PROXIMITY &&
          y >= nr.top - NODE_PROXIMITY &&
          y <= nr.bottom + NODE_PROXIMITY
        nodeEl.classList.toggle('node-near', near)
      })

      document.querySelectorAll('.react-flow__handle').forEach(h => {
        const handle = h as HTMLElement
        const r = handle.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) {
          handle.classList.remove('handle-grow')
          return
        }
        const dist = Math.hypot(
          x - (r.left + r.width / 2),
          y - (r.top + r.height / 2),
        )
        handle.classList.toggle('handle-grow', dist <= HANDLE_GROW_DIST)
      })
    }

    const onMove = (e: MouseEvent) => {
      lastX = e.clientX
      lastY = e.clientY
      if (!rafId) {
        rafId = requestAnimationFrame(updateProximity)
      }
    }
    const onLeave = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      document.querySelectorAll('.react-flow__node.node-near').forEach(n => n.classList.remove('node-near'))
      document.querySelectorAll('.handle-grow').forEach(h => h.classList.remove('handle-grow'))
    }
    document.addEventListener('mousemove', onMove)
    document.documentElement.addEventListener('mouseleave', onLeave)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      document.removeEventListener('mousemove', onMove)
      document.documentElement.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  useEffect(() => {
    if (!pendingSelectNodeIds) return
    setNodes(nds => nds.map(n => ({ ...n, selected: pendingSelectNodeIds.includes(n.id) })))
    setPendingSelectNodeIds(null)
  }, [pendingSelectNodeIds, setNodes, setPendingSelectNodeIds])

  const onMove = useCallback((_: any, vp: Viewport) => {
    document.documentElement.style.setProperty('--vp-zoom', vp.zoom.toString())
    const zoomDelta = Math.abs(vp.zoom - lastBgZoomRef.current) / Math.max(lastBgZoomRef.current, 0.05)
    if (useStore.getState().boxSelection || zoomDelta >= 0.05) {
      lastBgZoomRef.current = vp.zoom
      setCurrentViewport(vp)
    }
  }, [])

  const persistNodeUpdates = useCallback(async (updates: NodeUpdatePayload[]) => {
    const cleanUpdates = updates
      .filter(update => update && update.id)
      .map(update => ({ ...update }))

    if (cleanUpdates.length === 0) return

    const batchUpdateNodes = (api as any).batchUpdateNodes
    if (typeof batchUpdateNodes === 'function') {
      await retryWrite(() => batchUpdateNodes(cleanUpdates))
      return
    }

    for (const update of cleanUpdates) {
      const { id, ...body } = update
      await retryWrite(() => api.updateNode(id, body as any))
      await sleep(15)
    }
  }, [])

  persistNodeUpdatesRef.current = persistNodeUpdates

  const persistEdgesSequentially = useCallback(async (edgePayloads: Array<{ id: string; source: string; target: string; type: string; note: string }>) => {
    for (const edge of edgePayloads) {
      await retryWrite(() => api.createEdge(edge as any), 4)
      await sleep(10)
    }
  }, [])

  useEffect(() => {
    const dragState = {
      startX: 0,
      startY: 0,
      button: 0,
      active: false,
      isPaneDrag: false,
    }

    const onDown = (e: MouseEvent) => {
      const currentMode = useStore.getState().mode

      if (e.button === 2) {
        rightClickStart.current = { x: e.clientX, y: e.clientY }
        rightDragOccurred.current = false
        // 🌟 平移模式下，彻底禁用右键框选，避免与右键菜单冲突
        if (currentMode === 'pan') {
          dragState.isPaneDrag = false
          return
        }
      }

      // 仅处理鼠标左键 (0) 与鼠标右键 (2)
      if (e.button !== 0 && e.button !== 2) return

      const target = e.target as HTMLElement
      if (!target.closest('.canvas-wrap')) return

      // 若点击在节点、连线端点、边线、小地图、连接球、浮动岛、右键菜单等交互元素上，不触发框选
      if (
        target.closest('.react-flow__node') ||    
        target.closest('.react-flow__handle') ||  
        target.closest('.react-flow__edge') ||    
        target.closest('.react-flow__minimap') || 
        target.closest('.box-output-dot') ||
        target.closest('.selection-popup') ||
        target.closest('.group-action-island') ||
        target.closest('.bubble-capsule-island') ||
        target.closest('.context-menu') ||
        target.closest('.edge-menu')
      ) {
        dragState.isPaneDrag = false
        return
      }

      // 平移模式或按住空格键时，左键用于画布平移，不触发框选
      if (e.button === 0 && (currentMode === 'pan' || spacePressed.current)) {
        dragState.isPaneDrag = false
        return
      }

      // 如果右键点击已有的框选区域内部，保留给框选右键菜单处理，不重新开始框选
      if (e.button === 2) {
        const bs = useStore.getState().boxSelection
        if (bs && bs.nodeIds.length > 0) {
          const selectedNodes = nodesRef.current.filter(n => bs.nodeIds.includes(n.id))
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
          selectedNodes.forEach(n => {
            const b = getNodeBounds(n, nodesRef.current, latestPositionsRef.current)
            minX = Math.min(minX, b.x)
            minY = Math.min(minY, b.y)
            maxX = Math.max(maxX, b.x + b.width)
            maxY = Math.max(maxY, b.y + b.height)
          })
          if (minX !== Infinity) {
            const flowClickPos = screenToFlowPosition({ x: e.clientX, y: e.clientY })
            const pad = 16
            if (
              flowClickPos.x >= minX - pad && flowClickPos.x <= maxX + pad &&
              flowClickPos.y >= minY - pad && flowClickPos.y <= maxY + pad
            ) {
              dragState.isPaneDrag = false
              return
            }
          }
        }
      }

      dragState.startX = e.clientX
      dragState.startY = e.clientY
      dragState.button = e.button
      dragState.isPaneDrag = true
      dragState.active = false
    }

    const onMoveHandler = (e: MouseEvent) => {
      if (!dragState.isPaneDrag) return

      const isButtonHeld = dragState.button === 2 ? ((e.buttons & 2) !== 0) : ((e.buttons & 1) !== 0)
      if (!isButtonHeld) {
        if (dragState.active) {
          setBoxRender(null)
        }
        dragState.isPaneDrag = false
        dragState.active = false
        return
      }

      const dx = e.clientX - dragState.startX
      const dy = e.clientY - dragState.startY

      if (!dragState.active && Math.hypot(dx, dy) > 5) {
        dragState.active = true
        if (dragState.button === 2) {
          rightDragOccurred.current = true
        }
        setContextMenu(null)
        useStore.getState().closeEdgeMenu()
      }

      if (dragState.active) {
        const wrap = containerRef.current || document.querySelector('.canvas-wrap')
        const rect = wrap?.getBoundingClientRect() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }

        // 精确减去容器视口偏移（顶部导航栏、侧边栏等），保证虚线框起点与鼠标点击点 100% 像素级对齐，彻底消除漂移感
        const startLocalX = dragState.startX - rect.left
        const startLocalY = dragState.startY - rect.top
        const currLocalX = e.clientX - rect.left
        const currLocalY = e.clientY - rect.top

        setBoxRender({
          x: Math.min(startLocalX, currLocalX),
          y: Math.min(startLocalY, currLocalY),
          w: Math.abs(currLocalX - startLocalX),
          h: Math.abs(currLocalY - startLocalY),
        })
      }
    }

    const onUp = (e: MouseEvent) => {
      if (dragState.isPaneDrag && e.button === dragState.button) {
        if (dragState.active) {
          if (dragState.button === 2) {
            rightDragOccurred.current = true
          }

          const flowStart = screenToFlowPosition({
            x: Math.min(dragState.startX, e.clientX),
            y: Math.min(dragState.startY, e.clientY),
          })
          const flowEnd = screenToFlowPosition({
            x: Math.max(dragState.startX, e.clientX),
            y: Math.max(dragState.startY, e.clientY),
          })

          const selectedIds: string[] = []
          nodesRef.current.forEach(n => {
            const b = getNodeBounds(n, nodesRef.current, latestPositionsRef.current)
            if (b.x + b.width > flowStart.x && b.x < flowEnd.x &&
                b.y + b.height > flowStart.y && b.y < flowEnd.y) {
              selectedIds.push(n.id)
            }
          })

          if (selectedIds.length > 0) {
            setTimeout(() => {
              setNodes(nds => nds.map(n => ({ ...n, selected: selectedIds.includes(n.id) })))
              
              if (selectedIds.length > 1) {
                setBoxSelection({
                  rect: { x: 0, y: 0, w: 0, h: 0 },
                  nodeIds: selectedIds,
                })
              } else {
                setBoxSelection(null)
              }
            }, 10)
          } else {
            setNodes(nds => nds.map(n => ({ ...n, selected: false })))
            setBoxSelection(null)
          }
          setBoxRender(null)
        }
        dragState.isPaneDrag = false
        dragState.active = false
      }
    }

    document.addEventListener('mousedown', onDown)
    document.addEventListener('mousemove', onMoveHandler)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('mousemove', onMoveHandler)
      document.removeEventListener('mouseup', onUp)
    }
  }, [screenToFlowPosition, setBoxSelection, setNodes, setContextMenu])

  const onPaneContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    
    const currentMode = useStore.getState().mode
    
    // 如果刚刚发生了右键框选拖拽，阻止弹出右键菜单
    if (rightDragOccurred.current) {
      rightDragOccurred.current = false
      return
    }

    if (rightClickStart.current) {
      const dx = e.clientX - rightClickStart.current.x
      const dy = e.clientY - rightClickStart.current.y
      // 容差值：平移模式下放宽到 35px（完全不触发框选，防止稍微手抖导致右键菜单出不来）；框选模式下限制为 10px 区分点击与拖拽
      const tolerance = currentMode === 'pan' ? 35 : 10
      if (Math.hypot(dx, dy) > tolerance) {
        rightClickStart.current = null
        return 
      }
    }
    rightClickStart.current = null

    const bs = useStore.getState().boxSelection

    if (bs) {
      const selectedNodes = nodesRef.current.filter(n => bs.nodeIds.includes(n.id))
      const hasGroup = selectedNodes.some(n => n.type === 'group')

      if (!hasGroup) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
        selectedNodes.forEach(n => {
          const b = getNodeBounds(n, nodesRef.current, latestPositionsRef.current)
          minX = Math.min(minX, b.x)
          minY = Math.min(minY, b.y)
          maxX = Math.max(maxX, b.x + b.width)
          maxY = Math.max(maxY, b.y + b.height)
        })

        if (minX !== Infinity) {
          const flowClickPos = screenToFlowPosition({ x: e.clientX, y: e.clientY })
          const pad = 16
          if (
            flowClickPos.x >= minX - pad && flowClickPos.x <= maxX + pad &&
            flowClickPos.y >= minY - pad && flowClickPos.y <= maxY + pad
          ) {
            setContextMenu({ x: e.clientX, y: e.clientY, type: 'boxSelect', boxNodeIds: bs.nodeIds })
            return
          }
        }
      }
    }

    setContextMenu({ x: e.clientX, y: e.clientY, type: 'pane' })
  }, [setContextMenu, screenToFlowPosition])

  const onNodeContextMenu = useCallback((e: React.MouseEvent, node: Node) => {
    e.preventDefault()
    e.stopPropagation()
    const bs = useStore.getState().boxSelection

    if (bs && bs.nodeIds.includes(node.id)) {
      const selectedNodes = nodesRef.current.filter(n => bs.nodeIds.includes(n.id))
      const hasGroup = selectedNodes.some(n => n.type === 'group')
      if (!hasGroup) {
        setContextMenu({ x: e.clientX, y: e.clientY, type: 'boxSelect', boxNodeIds: bs.nodeIds })
        return
      }
    }

    setContextMenu({ x: e.clientX, y: e.clientY, type: 'node', nodeId: node.id, nodeType: node.type })
  }, [setContextMenu])

  const onOutputDotMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    outputDragging.current = true

    const sel = useStore.getState().boxSelection
    if (!sel) return

    const vp = getViewport()
    const lines: { x1: number; y1: number }[] = []
    nodesRef.current.forEach(n => {
      if (!sel.nodeIds.includes(n.id) || n.type === 'group') return
      const b = getNodeBounds(n, nodesRef.current, latestPositionsRef.current)
      const sx = b.x * vp.zoom + vp.x + b.width * vp.zoom
      const sy = b.y * vp.zoom + vp.y + (b.height / 2) * vp.zoom
      lines.push({ x1: sx, y1: sy })
    })
    setPreviewLines(lines)
    setMousePos({ x: e.clientX, y: e.clientY })
  }, [getViewport])

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!outputDragging.current) return
      setMousePos({ x: e.clientX, y: e.clientY })
    }

    const onUp = async (e: MouseEvent) => {
      if (!outputDragging.current) return
      outputDragging.current = false

      const target = e.target as HTMLElement
      const nodeEl = target.closest('.react-flow__node')
      let targetNodeId: string | null = null

      if (nodeEl) {
        const nid = nodeEl.getAttribute('data-id') || ''
        const n = nodesRef.current.find(nd => nd.id === nid)
        if (n && (n.type === 'chat' || n.type === 'document')) {
          targetNodeId = nid
        }
      }

      const sel = useStore.getState().boxSelection
      if (!sel) { setPreviewLines([]); setMousePos(null); return }

      const sourceIds = sel.nodeIds.filter(id => {
        const n = nodesRef.current.find(nd => nd.id === id)
        return n && n.type !== 'group'
      })

      const posUpdates = nodesRef.current
        .filter(n => sel.nodeIds.includes(n.id))
        .map(n => buildNodePersistPayload(n, nodesRef.current, latestPositionsRef.current))

      if (targetNodeId) {
        const newEdges: Edge[] = []
        const edgePayloads: Array<{ id: string; source: string; target: string; type: string; note: string }> = []

        for (const srcId of sourceIds) {
          if (srcId === targetNodeId) continue
          const edgeId = `e-${srcId}-${targetNodeId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          newEdges.push({
            id: edgeId, source: srcId, target: targetNodeId,
            data: { edgeType: 'inherit', note: '' }, style: edgeStyles.inherit,
            markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--edge-inherit)' }
          })
          edgePayloads.push({ id: edgeId, source: srcId, target: targetNodeId, type: 'inherit', note: '' })
        }
        
        if (newEdges.length > 0) setEdges(eds => eds.concat(newEdges))
        try {
          await persistNodeUpdates(posUpdates)
          await persistEdgesSequentially(edgePayloads)
        } catch (err) {
          console.error('[Canvas] save selected edge drop failed:', err)
        }

      } else {
        const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY })
        const newId = `chat-${Date.now()}`
        const targetGroupId = resolveEnclosingGroupId(
          { x: flowPos.x, y: flowPos.y, width: 250, height: 100 },
          nodesRef.current,
          latestPositionsRef.current,
        )
        const edgeSpecs = sourceIds.map(srcId => ({
          srcId,
          edgeId: `e-${srcId}-${newId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        }))

        const newNode: Node = {
          id: newId, type: 'chat', position: { x: flowPos.x, y: flowPos.y },
          data: { title: '新对话', collapsed: false, group_id: targetGroupId },
          style: { width: 250, height: 100 }
        }

        const newEdges: Edge[] = edgeSpecs.map(({ edgeId, srcId }) => ({
          id: edgeId, source: srcId, target: newId,
          data: { edgeType: 'inherit', note: '' }, style: edgeStyles.inherit,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--edge-inherit)' }
        }))

        setNodes(nds => nds.concat(newNode))
        if (targetGroupId) scheduleExpandGroups([targetGroupId])
        if (newEdges.length > 0) setEdges(eds => eds.concat(newEdges))

        const newNodePayload = {
          id: newId, type: 'chat', x: flowPos.x, y: flowPos.y,
          width: 250, height: 100, title: '新对话', data: '{}',
          collapsed: false, group_id: targetGroupId,
        }
        const edgePayloads = edgeSpecs.map(({ edgeId, srcId }) => ({
          id: edgeId, source: srcId, target: newId, type: 'inherit', note: '',
        }))

        try {
          await persistNodeUpdates(posUpdates)
          await retryWrite(() => api.createNode(newNodePayload as any), 4)
          await persistEdgesSequentially(edgePayloads)
        } catch (err) {
          console.error('[Canvas] create chat from box output failed:', err)
        }
      }

      setPreviewLines([])
      setMousePos(null)
      setBoxSelection(null)
    }

    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [screenToFlowPosition, setBoxSelection, setNodes, setEdges, persistNodeUpdates, persistEdgesSequentially])

  const onConnect = useCallback((conn: Connection) => {
    if (!conn.source || !conn.target) return
    didConnectRef.current = true

    pushCanvasHistory();

    const id = `e-${conn.source}-${conn.target}-${Date.now()}`
    const newEdge: Edge = {
      id,
      source: conn.source,
      target: conn.target,
      sourceHandle: conn.sourceHandle,
      targetHandle: conn.targetHandle,
      data: { edgeType: 'inherit', note: '' },
      style: edgeStyles.inherit,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16,
        height: 16,
        color: 'var(--edge-inherit)',
      },
    }

    setEdges((eds) => addEdge(newEdge, eds))

    retryWrite(() => api.createEdge({
      id,
      source: conn.source,
      target: conn.target,
      type: 'inherit',
      note: '',
    } as any), 4).catch(err => console.error('[Canvas] create edge failed:', err))
  }, [setEdges, pushCanvasHistory])

  // ⚡ 极致性能模式切换：通过直接操作 DOM 类名，在平移/拖拽/连线期间剥离阴影与毛玻璃，0 React 重绘开销
  const enablePerfMode = useCallback(() => {
    containerRef.current?.classList.add('canvas-interacting')
  }, [])

  const disablePerfMode = useCallback(() => {
    containerRef.current?.classList.remove('canvas-interacting')
  }, [])

  const onConnectStart = useCallback((_event: any, params: any) => {
    enablePerfMode()
    didConnectRef.current = false
    connectingNodeId.current = params?.nodeId || null
    connectingHandleType.current = params?.handleType || null
    const wrap = containerRef.current
    if (wrap) {
      wrap.classList.remove('connecting-from-source', 'connecting-from-target')
      if (params?.handleType === 'target') {
        wrap.classList.add('connecting-from-target')
      } else if (params?.handleType === 'source') {
        wrap.classList.add('connecting-from-source')
      }
    }
  }, [enablePerfMode])

  const onConnectEnd = useCallback((e: MouseEvent | TouchEvent) => {
    disablePerfMode()
    containerRef.current?.classList.remove('connecting-from-source', 'connecting-from-target')
    if (didConnectRef.current) {
      didConnectRef.current = false
      connectingNodeId.current = null
      connectingHandleType.current = null
      return
    }  
    
    const target = e.target as HTMLElement
    const isPane = target.classList.contains('react-flow__pane') || !!target.closest('.react-flow__pane')

    if (isPane && connectingNodeId.current && connectingHandleType.current) {
      const clientX = 'clientX' in e ? e.clientX : (e as TouchEvent).changedTouches?.[0]?.clientX
      const clientY = 'clientY' in e ? e.clientY : (e as TouchEvent).changedTouches?.[0]?.clientY
      if (clientX === undefined || clientY === undefined) return

      if (connectingHandleType.current === 'source') {
        const flowPos = screenToFlowPosition({ x: clientX, y: clientY })
        const newId = `chat-${Date.now()}`
        const edgeId = `e-${connectingNodeId.current}-${newId}-${Date.now()}`
        const srcId = connectingNodeId.current
        const targetGroupId = resolveEnclosingGroupId(
          { x: flowPos.x, y: flowPos.y - 50, width: 250, height: 100 },
          nodesRef.current,
          latestPositionsRef.current,
        )

        setNodes(nds => nds.concat({
          id: newId,
          type: 'chat',
          position: { x: flowPos.x, y: flowPos.y - 50 },
          data: { title: '新对话', collapsed: false, group_id: targetGroupId },
          style: { width: 250, height: 100 },
        }))
        if (targetGroupId) scheduleExpandGroups([targetGroupId])

        setEdges(eds => addEdge({
          id: edgeId,
          source: srcId,
          target: newId,
          data: { edgeType: 'inherit', note: '' },
          style: edgeStyles.inherit,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: 'var(--edge-inherit)',
          },
        }, eds))

        setTimeout(async () => {
          try {
            await retryWrite(() => api.createNode({
              id: newId,
              type: 'chat',
              x: flowPos.x,
              y: flowPos.y - 50,
              width: 250,
              height: 100,
              title: '新对话',
              data: '{}',
              collapsed: false,
              group_id: targetGroupId,
            } as any), 4)

            await retryWrite(() => api.createEdge({
              id: edgeId,
              source: srcId,
              target: newId,
              type: 'inherit',
              note: '',
            } as any), 4)
          } catch (err) {
            console.error('[Canvas] create chat from loose edge failed:', err)
          }
        }, 10)

      } else if (connectingHandleType.current === 'target') {
        setEdgeDropMenu({
          x: clientX,
          y: clientY,
          targetNodeId: connectingNodeId.current,
        })
      }
    }

    connectingNodeId.current = null
    connectingHandleType.current = null
  }, [screenToFlowPosition, setNodes, setEdges, scheduleExpandGroups])

  const handleEdgeDropCreate = async (type: string) => {
    if (!edgeDropMenu) return
    const flowPos = screenToFlowPosition({ x: edgeDropMenu.x, y: edgeDropMenu.y })
    const newId = `${type}-${Date.now()}`
    const edgeId = `e-${newId}-${edgeDropMenu.targetNodeId}-${Date.now()}`
    const title = type === 'document' ? '新文档' : '新对话'
    const targetId = edgeDropMenu.targetNodeId
    const targetGroupId = resolveEnclosingGroupId(
      { x: flowPos.x, y: flowPos.y - 50, width: 250, height: 100 },
      nodesRef.current,
      latestPositionsRef.current,
    )

    setNodes(nds => nds.concat({
      id: newId, type, position: { x: flowPos.x, y: flowPos.y - 50 },
      data: { title, collapsed: false, group_id: targetGroupId },
      style: { width: 250, height: 100 }
    }))
    if (targetGroupId) scheduleExpandGroups([targetGroupId])
    setEdges(eds => addEdge({
      id: edgeId, source: newId, target: targetId,
      data: { edgeType: 'inherit', note: '' }, style: edgeStyles.inherit,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--edge-inherit)' }
    }, eds))
    setEdgeDropMenu(null)

    await retryWrite(() => api.createNode({
      id: newId, type, x: flowPos.x, y: flowPos.y - 50,
      width: 250, height: 100, title, data: '{}',
      collapsed: false, group_id: targetGroupId,
    } as any), 4)
    if (type === 'document') {
      await retryWrite(() => api.createDoc({ node_id: newId, title, content: '', html: '' } as any), 4)
    }
    await retryWrite(() => api.createEdge({ id: edgeId, source: newId, target: targetId, type: 'inherit', note: '' } as any), 4)
  }

  const handleEdgeDropUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!edgeDropMenu) return
    const file = e.target.files?.[0]
    if (!file) return

    const text = await file.text()
    const name = file.name.replace(/\.[^/.]+$/, "")
    const flowPos = screenToFlowPosition({ x: edgeDropMenu.x, y: edgeDropMenu.y })
    const newId = `document-${Date.now()}`
    const edgeId = `e-${newId}-${edgeDropMenu.targetNodeId}-${Date.now()}`
    const targetId = edgeDropMenu.targetNodeId
    const targetGroupId = resolveEnclosingGroupId(
      { x: flowPos.x, y: flowPos.y - 50, width: 250, height: 100 },
      nodesRef.current,
      latestPositionsRef.current,
    )

    setNodes(nds => nds.concat({
      id: newId, type: 'document', position: { x: flowPos.x, y: flowPos.y - 50 },
      data: { title: name, collapsed: false, group_id: targetGroupId },
      style: { width: 250, height: 100 }
    }))
    if (targetGroupId) scheduleExpandGroups([targetGroupId])
    setEdges(eds => addEdge({
      id: edgeId, source: newId, target: targetId,
      data: { edgeType: 'inherit', note: '' }, style: edgeStyles.inherit,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--edge-inherit)' }
    }, eds))
    setEdgeDropMenu(null)

    await retryWrite(() => api.createNode({
      id: newId, type: 'document', x: flowPos.x, y: flowPos.y - 50,
      width: 250, height: 100, title: name, data: '{}',
      collapsed: false, group_id: targetGroupId,
    } as any), 4)
    await retryWrite(() => api.createDoc({ node_id: newId, title: name, content: text, html: '' } as any), 4)
    await retryWrite(() => api.createEdge({ id: edgeId, source: newId, target: targetId, type: 'inherit', note: '' } as any), 4)

    e.target.value = ''
  }

  const onMiniMapClick = useCallback((e: React.MouseEvent, position: { x: number; y: number }) => {
    const currentZoom = getViewport().zoom
    setCenter(position.x, position.y, { zoom: currentZoom, duration: 400 })
  }, [getViewport, setCenter])

  const onMiniMapNodeClick = useCallback((e: React.MouseEvent, node: Node) => {
    e.preventDefault()
    const b = getNodeBounds(node, nodesRef.current, latestPositionsRef.current)
    const cx = b.x + b.width / 2
    const cy = b.y + b.height / 2
    setCenter(cx, cy, { zoom: 1.2, duration: 400 })
    setNodes(nds => nds.map(n => ({ ...n, selected: n.id === node.id })))
  }, [setCenter, setNodes])

  const onNodeDragStart = useCallback((_: any, node: Node) => {
    enablePerfMode()
    setContextMenu(null)
    preDragState.current = {
      nodes: nodesRef.current.map(n => ({ ...n, position: { ...n.position } })),
      edges: edgesRef.current.map(e => ({ ...e }))
    }
    
    if (node.type === 'group') {
      groupMembersMapRef.current[node.id] = nodesRef.current
        .filter(member => (member.data as any)?.group_id === node.id)
        .map(member => member.id)
    }
  }, [setContextMenu, enablePerfMode])

  const onNodeDragStop = useCallback(async (_: any, node: Node, draggedNodes: Node[]) => {
    disablePerfMode()
    if (preDragState.current) {
      const changed = nodesRef.current.some(n => {
        const pre = preDragState.current!.nodes.find(p => p.id === n.id)
        return pre && (pre.position.x !== n.position.x || pre.position.y !== n.position.y)
      })
      if (changed) {
         const { maxUndoSteps } = useStore.getState()
         historyStack.current.push(preDragState.current)
         if (historyStack.current.length > maxUndoSteps) historyStack.current.shift()
      }
      preDragState.current = null
    }

    const allNodes = getNodes()
    const savedIds = new Set<string>()
    const finalNodesToSave: Node[] = []
    const draggedGroupIds = new Set<string>()
    const membershipChanges = new Map<string, string>()
    const affectedGroupIds = new Set<string>()

    const nativeDragged = (draggedNodes && draggedNodes.length > 0) ? draggedNodes : [node]
    nativeDragged.forEach(n => {
      const latest = allNodes.find(item => item.id === n.id) || n
      if (latest.type === 'group') {
        draggedGroupIds.add(latest.id)
      }
      if (!savedIds.has(latest.id)) {
        savedIds.add(latest.id)
        finalNodesToSave.push(latest)
      }
    })

    nativeDragged.forEach(n => {
      const latestGroup = allNodes.find(item => item.id === n.id) || n
      if (latestGroup.type === 'group') {
        const memberIds = groupMembersMapRef.current[latestGroup.id] || []
        const members = allNodes.filter(member =>
          memberIds.includes(member.id) ||
          member.parentNode === latestGroup.id ||
          getStoredGroupId(member) === latestGroup.id
        )

        members.forEach(member => {
          if (!savedIds.has(member.id)) {
            savedIds.add(member.id)
            finalNodesToSave.push(member)
          }
        })
      }
    })

    // 自由分组：非组节点拖拽停止时，按中心点判断归属（拖入进组、拖出解组）并按需自动扩框
    nativeDragged.forEach(n => {
      const latest = allNodes.find(item => item.id === n.id) || n
      if (latest.type === 'group') return

      const prevGroupId = getStoredGroupId(latest)
      if (prevGroupId && draggedGroupIds.has(prevGroupId)) {
        return
      }

      const box = getNodeBounds(latest, allNodes, latestPositionsRef.current)
      const nextGroupId = resolveEnclosingGroupId(box, allNodes, latestPositionsRef.current)

      if (nextGroupId !== prevGroupId) {
        membershipChanges.set(latest.id, nextGroupId)
      }
      if (nextGroupId) {
        affectedGroupIds.add(nextGroupId)
      }
    })

    let workingNodes = allNodes
    if (membershipChanges.size > 0) {
      workingNodes = workingNodes.map(item => {
        if (!membershipChanges.has(item.id)) return item
        const nextGroupId = membershipChanges.get(item.id)!
        return { ...item, data: { ...item.data, group_id: nextGroupId } }
      })
      for (let i = 0; i < finalNodesToSave.length; i++) {
        const fn = finalNodesToSave[i]
        if (membershipChanges.has(fn.id)) {
          finalNodesToSave[i] = {
            ...fn,
            data: { ...fn.data, group_id: membershipChanges.get(fn.id)! },
          }
        }
      }
    }

    const expandedRects = affectedGroupIds.size > 0
      ? computeGroupExpansionUpdates(workingNodes, affectedGroupIds, latestPositionsRef.current)
      : {}
    const expandedGroupIds = Object.keys(expandedRects)

    if (expandedGroupIds.length > 0) {
      workingNodes = applyGroupRectMap(workingNodes, expandedRects)
      expandedGroupIds.forEach(gid => {
        latestPositionsRef.current[gid] = {
          x: expandedRects[gid].x,
          y: expandedRects[gid].y,
        }
        const updatedGroup = workingNodes.find(item => item.id === gid)
        if (updatedGroup && !savedIds.has(gid)) {
          savedIds.add(gid)
          finalNodesToSave.push(updatedGroup)
        }
      })
    }

    if (membershipChanges.size > 0 || expandedGroupIds.length > 0) {
      setNodes(nds => nds.map(item => {
        let next = item
        if (membershipChanges.has(item.id)) {
          next = {
            ...next,
            data: { ...next.data, group_id: membershipChanges.get(item.id)! },
          }
        }
        const rect = expandedRects[item.id]
        if (rect) {
          next = {
            ...next,
            position: { x: rect.x, y: rect.y },
            style: { ...next.style, width: rect.width, height: rect.height },
            width: rect.width,
            height: rect.height,
          }
        }
        return next
      }))
    }

    const updates = finalNodesToSave.map(n =>
      buildNodePersistPayload(n, workingNodes, latestPositionsRef.current)
    )

    try {
      await persistNodeUpdates(updates)
    } catch (err) {
      console.error('[Canvas] save node positions failed:', err)
    } finally {
      groupMembersMapRef.current = {}
    }
  }, [getNodes, setNodes, persistNodeUpdates])

  const onNodeDoubleClick = useCallback((_: any, node: Node) => {
    if (node.type === 'group') return

    if (node.type === 'image' || node.type === 'video') {
      const parsedData = typeof node.data === 'string' ? JSON.parse(node.data || '{}') : node.data
      const mediaSrc = parsedData.url ? `http://127.0.0.1:8088${parsedData.url}` : parsedData.base64
      if (mediaSrc) {
        setPreviewImg({
          src: mediaSrc,
          title: node.data?.title || (node.type === 'video' ? '未命名视频' : '未命名图片'),
          scale: 1,
          offsetX: 0,
          offsetY: 0,
        })
      }
      return
    }

    if (node.type === 'document') openPanel('doc', node.id, node.data?.title || '')
    else if (node.type === 'chat') openPanel('chat', node.id, node.data?.title || '')
    else if (node.type === 'ai_image') openPanel('ai_image', node.id, node.data?.title || '')
    else if (node.type === 'ai_video') openPanel('ai_video', node.id, node.data?.title || '')
  }, [openPanel])

  const onNodeClick = useCallback((_: any, _node: Node) => {
    setContextMenu(null)
  }, [setContextMenu])

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (target.closest('.context-menu')) return
      if (target.closest('.edge-menu')) return

      // 只要在菜单外部按下鼠标，立即关闭右键菜单及边线菜单
      setContextMenu(null)
      useStore.getState().closeEdgeMenu()
      setEdgeDropMenu(null)

      if (!target.closest('.canvas-wrap')) return
      if (target.closest('.react-flow__node')) return
      if (target.closest('.react-flow__edge')) return
      if (target.closest('.react-flow__minimap')) return
      if (target.closest('.side-panel')) return
      if (target.closest('.divider')) return
      if (target.closest('.toolbar-wrap')) return
      if (target.closest('.box-output-dot')) return

      useStore.getState().closePanel()
      setBoxSelection(null)
    }
    document.addEventListener('pointerdown', handleClick)
    return () => document.removeEventListener('pointerdown', handleClick)
  }, [setContextMenu, setBoxSelection])

  const onEdgeContextMenu = useCallback((e: React.MouseEvent, edge: Edge) => {
    if (isPointCoveredByNode(e.clientX, e.clientY)) return
    e.preventDefault()
    e.stopPropagation()
    const { openEdgeMenu } = useStore.getState()
    openEdgeMenu({
      x: e.clientX, y: e.clientY,
      edgeId: edge.id,
      edgeType: (edge.data as any)?.edgeType || 'inherit',
      note: (edge.data as any)?.note || '',
    })
  }, [isPointCoveredByNode])

  // 📋 节点剪贴板状态（用于快捷键 Ctrl+C / Ctrl+V）
  const clipboardRef = useRef<{
    nodes: Array<{
      id: string
      type: string
      x: number
      y: number
      width: number
      height: number
      title: string
      data: any
      group_id: string
      docContent?: string
      docHtml?: string
      convMessages?: string
      convSystemPrompt?: string
      convProviderId?: string
    }>
    edges: Array<{
      source: string
      target: string
      type: string
      note: string
    }>
    pasteCount: number
  } | null>(null)

  const handleCopyNodes = useCallback(async () => {
    const bs = useStore.getState().boxSelection
    const selNodes = nodesRef.current.filter(n => n.selected || (bs && bs.nodeIds.includes(n.id)))
    if (selNodes.length === 0) return

    // 如果选中的包含分组节点，将分组内所有成员节点一并加入复制列表
    let nodesToCopy = [...selNodes]
    selNodes.forEach(n => {
      if (n.type === 'group') {
        const members = nodesRef.current.filter(m => (m.data as any)?.group_id === n.id)
        members.forEach(m => {
          if (!nodesToCopy.some(exist => exist.id === m.id)) {
            nodesToCopy.push(m)
          }
        })
      }
    })

    const copiedNodeIds = new Set(nodesToCopy.map(n => n.id))

    // 抓取复制节点之间相互连接的连线
    const copiedEdges = edgesRef.current
      .filter(e => copiedNodeIds.has(e.source) && copiedNodeIds.has(e.target))
      .map(e => ({
        source: e.source,
        target: e.target,
        type: (e.data as any)?.edgeType || 'inherit',
        note: (e.data as any)?.note || '',
      }))

    // 抓取各个节点的完整内容
    const copiedItems = await Promise.all(
      nodesToCopy.map(async (n) => {
        const parsedData = typeof n.data === 'string' ? JSON.parse(n.data || '{}') : (n.data || {})
        const item: any = {
          id: n.id,
          type: n.type,
          x: n.position.x,
          y: n.position.y,
          width: Number(n.style?.width) || 250,
          height: Number(n.style?.height) || 100,
          title: n.data?.title || '',
          data: { ...parsedData },
          group_id: (n.data as any)?.group_id || '',
        }

        if (n.type === 'document') {
          try {
            const doc = await api.getDoc(n.id)
            if (doc) {
              item.docContent = doc.content
              item.docHtml = doc.html
            }
          } catch {}
        } else if (n.type === 'chat') {
          try {
            const conv = await api.getConversation(n.id)
            if (conv) {
              item.convMessages = conv.messages
              item.convSystemPrompt = conv.system_prompt
              item.convProviderId = conv.provider_id
            }
          } catch {}
        }

        return item
      })
    )

    clipboardRef.current = {
      nodes: copiedItems,
      edges: copiedEdges,
      pasteCount: 0,
    }
  }, [])

  const handlePasteNodes = useCallback(async () => {
    if (!clipboardRef.current || clipboardRef.current.nodes.length === 0) return

    clipboardRef.current.pasteCount += 1
    const offset = clipboardRef.current.pasteCount * 40
    const now = Date.now()

    // 1. 生成旧 ID -> 新 ID 的映射表
    const idMap = new Map<string, string>()
    clipboardRef.current.nodes.forEach((item, index) => {
      const newId = `${item.type}-${now}-${index}`
      idMap.set(item.id, newId)
    })

    // 2. 构建新节点列表
    const newNodes: Node[] = clipboardRef.current.nodes.map((item) => {
      const newId = idMap.get(item.id)!
      const newGroupId = item.group_id && idMap.has(item.group_id) ? idMap.get(item.group_id)! : ''
      const nodeData = {
        ...item.data,
        group_id: newGroupId,
        title: item.title,
        autoGen: false,
      }

      return {
        id: newId,
        type: item.type,
        position: { x: item.x + offset, y: item.y + offset },
        data: nodeData,
        style: { width: item.width, height: item.height },
        selected: true,
        zIndex: item.type === 'group' ? -10 : undefined,
      }
    })

    // 3. 构建新连线列表
    const newEdges: Edge[] = []
    clipboardRef.current.edges.forEach((e, index) => {
      const newSource = idMap.get(e.source)
      const newTarget = idMap.get(e.target)
      if (newSource && newTarget) {
        const edgeId = `e-${newSource}-${newTarget}-${now}-${index}`
        newEdges.push({
          id: edgeId,
          source: newSource,
          target: newTarget,
          data: { edgeType: e.type, note: e.note },
          style: edgeStyles[e.type] || edgeStyles.inherit,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: (edgeStyles[e.type] || edgeStyles.inherit).stroke as string,
          },
          label: e.note || undefined,
          labelStyle: { fill: 'var(--text-muted)', fontSize: 11, fontFamily: 'DM Mono' },
          labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.9 },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 3,
        })
      }
    })

    // 4. 压入历史栈以支持 Ctrl+Z 撤销
    pushCanvasHistory()

    // 5. 更新最新位置映射表
    newNodes.forEach(n => {
      latestPositionsRef.current[n.id] = { x: n.position.x, y: n.position.y }
    })

    // 6. 立即更新前端状态（UI 零延迟呈现）
    setNodes((prev) => [...prev.map(n => ({ ...n, selected: false })), ...newNodes])
    if (newEdges.length > 0) {
      setEdges((prev) => prev.concat(newEdges))
    }

    // 7. 异步持久化到后端 SQLite
    for (const n of newNodes) {
      const orig = clipboardRef.current.nodes.find(o => idMap.get(o.id) === n.id)!
      await retryWrite(() => api.createNode({
        id: n.id,
        type: n.type as any,
        x: n.position.x,
        y: n.position.y,
        width: n.style?.width as number,
        height: n.style?.height as number,
        title: n.data.title,
        data: JSON.stringify(n.data),
        collapsed: false,
        group_id: n.data.group_id || '',
      }), 3).catch(() => {})

      if (n.type === 'document' && orig.docContent !== undefined) {
        await retryWrite(() => api.createDoc({
          node_id: n.id,
          title: n.data.title,
          content: orig.docContent,
          html: orig.docHtml || '',
        }), 3).catch(() => {})
      } else if (n.type === 'chat' && orig.convMessages !== undefined) {
        const convUp: Record<string, any> = {}
        if (orig.convMessages) convUp.messages = orig.convMessages
        if (orig.convSystemPrompt) convUp.system_prompt = orig.convSystemPrompt
        if (orig.convProviderId) convUp.provider_id = orig.convProviderId
        if (Object.keys(convUp).length > 0) {
          await retryWrite(() => api.updateConversation(n.id, convUp as any), 3).catch(() => {})
        }
      }
    }

    for (const e of newEdges) {
      await retryWrite(() => api.createEdge({
        id: e.id,
        source: e.source,
        target: e.target,
        type: (e.data as any)?.edgeType || 'inherit',
        note: (e.data as any)?.note || '',
      }), 3).catch(() => {})
    }
  }, [setNodes, setEdges, pushCanvasHistory])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // 🛡️ 当侧边栏、节点弹窗、搜索或设置开启时，全面禁止画布快捷键（防止打字/粘贴/删除误伤画布）
      const st = useStore.getState()
      if (st.sidePanel.type !== null || st.modalNode.type !== null || st.settingsOpen || st.searchOpen) {
        return
      }

      const target = e.target as HTMLElement | null
      if (!target) return
      const tag = target.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable ||
        Boolean(target.closest('input, textarea, select, [contenteditable="true"], .side-panel, .node-modal, .doc-body, .doc-editor, .modal-content-wrapper, .modal-backdrop, .context-menu, .canvas-video-player, .react-flow__controls, .react-flow__minimap'))
      ) {
        return
      }

      // 节点快捷创建：Q/W/E + A/S/D，只在画布上下文生效；对应右键菜单六个按钮
      if (
        !e.repeat &&
        !e.isComposing &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        !spacePressed.current &&
        !useStore.getState().contextMenu
      ) {
        const nodeAction = NODE_SHORTCUTS[e.code]
        if (nodeAction) {
          e.preventDefault()
          const pointer = lastPointerRef.current || {
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          }
          if (nodeAction === 'upload') {
            window.dispatchEvent(new CustomEvent('canvas:request-upload', { detail: pointer }))
          } else {
            window.dispatchEvent(new CustomEvent('canvas:create-node', {
              detail: { type: nodeAction, x: pointer.x, y: pointer.y },
            }))
          }
          return
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        const selNodes = nodesRef.current.filter(n => n.selected)
        const selEdgeIds = edgesRef.current.filter(ed => ed.selected).map(ed => ed.id)
        if (selNodes.length === 0 && selEdgeIds.length === 0) return

        const selNodeIds = Array.from(new Set(selNodes.map(n => n.id)))
        const deletedIdSet = new Set(selNodeIds)
        const deletedGroupIdSet = new Set(selNodes.filter(n => n.type === 'group').map(n => n.id))
        const survivingFormerMembers = deletedGroupIdSet.size > 0
          ? nodesRef.current.filter(n =>
              n.type !== 'group' &&
              !deletedIdSet.has(n.id) &&
              deletedGroupIdSet.has(getStoredGroupId(n))
            )
          : []

        // 🛡️ 先异步抓取即将删除节点的完整内容快照，再压入历史栈（删除组框时保留未选中的组成员并清空 group_id）
        pushCanvasHistoryWithContent(selNodeIds).then(() => {
          if (selNodeIds.length > 0 || survivingFormerMembers.length > 0) {
            setNodes(prev => prev
              .filter(n => !deletedIdSet.has(n.id))
              .map(n => deletedGroupIdSet.has(getStoredGroupId(n))
                ? { ...n, data: { ...n.data, group_id: '' } }
                : n
              )
            )
            setEdges(prev => prev.filter(ed => !deletedIdSet.has(ed.source) && !deletedIdSet.has(ed.target)))
          }
          if (selEdgeIds.length > 0) {
            const s = new Set(selEdgeIds)
            setEdges(prev => prev.filter(ed => !s.has(ed.id)))
          }
          if (survivingFormerMembers.length > 0) {
            const ungroupUpdates = survivingFormerMembers.map(m => ({
              ...buildNodePersistPayload(m, nodesRef.current, latestPositionsRef.current),
              group_id: '',
            }))
            persistNodeUpdates(ungroupUpdates).catch(() => {})
          }
          selNodeIds.forEach((id, i) => { setTimeout(() => { api.deleteNode(id).catch(() => {}) }, i * 20) })
          selEdgeIds.forEach((id, i) => { setTimeout(() => { api.deleteEdge(id).catch(() => {}) }, i * 20) })
        })
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const sel = window.getSelection()
        if (sel && sel.toString().trim().length > 0) return
        e.preventDefault()
        handleCopyNodes()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        handlePasteNodes()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        handleUndo()
        return
      }

      if (e.key === 'Escape') {
        setContextMenu(null)
        closePanel()
        setBoxSelection(null)
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault()
        useStore.getState().toggleSearch()
      }
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [setNodes, setEdges, setContextMenu, closePanel, setBoxSelection, pushCanvasHistory, handleUndo, handleCopyNodes, handlePasteNodes, persistNodeUpdates])

  const boxSelectionScreenRect = useMemo(() => {
    if (!boxSelection) return null
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    nodes.forEach(n => {
      if (!boxSelection.nodeIds.includes(n.id)) return
      const b = getNodeBounds(n, nodes, latestPositionsRef.current)
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width)
      maxY = Math.max(maxY, b.y + b.height)
    })
    if (minX === Infinity) return null
    const pad = 16
    const vp = currentViewport
    return {
      x: minX * vp.zoom + vp.x - pad,
      y: minY * vp.zoom + vp.y - pad,
      w: (maxX - minX) * vp.zoom + pad * 2,
      h: (maxY - minY) * vp.zoom + pad * 2,
    }
  }, [boxSelection, nodes, currentViewport])

  const bgGrid = useMemo(() => {
    const z = Math.max(currentViewport.zoom || 1, 0.05)
    let worldGap = 32
    while (worldGap * z < 24) {
      worldGap *= 2
    }
    while (worldGap * z > 60 && worldGap > 16) {
      worldGap /= 2
    }
    const screenGap = worldGap * z
    const lineWidth = z >= 0.5 ? 2 : 1.5
    const armPx = Math.max(lineWidth + 1, screenGap * 0.08)
    return {
      gap: worldGap,
      size: (armPx * 2) / z,
      lineWidth,
    }
  }, [currentViewport.zoom])

  const selectedNodeKey = useMemo(
    () => nodes.filter((n) => n.selected).map((n) => n.id).join(','),
    [nodes],
  )

  const displayEdges = useMemo(() => {
    if (!selectedNodeKey) return edges
    const activeColor = theme === 'dark' ? '#ffffff' : '#7c65a8'
    const selectedSet = new Set(selectedNodeKey.split(','))
    return edges.map((e) => {
      if (!selectedSet.has(e.source) && !selectedSet.has(e.target)) return e
      const baseStyle = e.style || {}
      const markerObj =
        e.markerEnd && typeof e.markerEnd === 'object'
          ? { ...e.markerEnd, color: activeColor }
          : e.markerEnd
      return {
        ...e,
        style: {
          ...baseStyle,
          stroke: activeColor,
          strokeWidth: Math.max(Number(baseStyle.strokeWidth || 2), 2.4),
        },
        markerEnd: markerObj,
      }
    })
  }, [edges, selectedNodeKey, theme])

  return (
    <div
      className={`canvas-wrap mode-${mode}`}
      ref={containerRef}
      onPointerMove={(e) => { lastPointerRef.current = { x: e.clientX, y: e.clientY } }}
      onPointerDown={(e) => { lastPointerRef.current = { x: e.clientX, y: e.clientY } }}
    >
      <ReactFlow
        onInit={(inst) => { rfInstanceRef.current = inst; setReactFlowInstance(inst) }}
        defaultViewport={savedInitialViewport ?? { x: 0, y: 0, zoom: 1 }}
        style={{ opacity: viewportSettled ? 1 : 0, transition: 'opacity 140ms ease' }}
        nodes={displayNodes}
        edges={displayEdges}
        connectionRadius={32}
        onNodesChange={wrappedOnNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onEdgeClick={onEdgeClick}
        onPaneClick={() => {
          closeScissors()
          setContextMenu(null)
        }}
        onMoveStart={() => {
          enablePerfMode()
          closeScissors()
          setContextMenu(null)
        }}
        onMoveEnd={(_: any, vp: Viewport) => {
          disablePerfMode()
          if (!restoringRef.current && vp) {
            try {
              const pid = useStore.getState().currentProjectId
              if (pid) localStorage.setItem(`sc-viewport:${pid}`, JSON.stringify(vp))
            } catch {}
          }
          if (vp) {
            lastBgZoomRef.current = vp.zoom
            setCurrentViewport(vp)
          }
        }}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onNodeDragStop={onNodeDragStop}
        onNodeDragStart={onNodeDragStart}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeClick={onNodeClick}
        onMove={onMove}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        nodeTypes={nodeTypes}
        selectionOnDrag={false} 
        panOnDrag={mode === 'pan' ? [0, 1] : [1]} 
        deleteKeyCode={null}
        zoomOnDoubleClick={false} 
        minZoom={0.02} 
        maxZoom={5}    
        proOptions={{ hideAttribution: true }}
        onlyRenderVisibleElements={true}


/* 🌟 核心新增：拖拽多文件导入逻辑 */
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy' // 给鼠标加个表示复制的"+"号小图标
        }}
        onDrop={(e) => {
          e.preventDefault()
          
          const files = Array.from(e.dataTransfer.files)
          if (files.length === 0) return

          // 利用 ReactFlow 自带的顶级函数，将屏幕鼠标坐标转换为画布真实坐标
          const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY })

          files.forEach(async (file, index) => {
            // 给 Y 轴加偏移量，防止多个文件叠在一起变成千层饼
            const dropY = flowPos.y + (index * 120)
            
            // 🔍 智能判别节点类型
            const isImage = file.type.startsWith('image/')
            const nodeType = isImage ? 'image' : 'document'
            // 取文件名作为默认标题（去掉后缀名）
            const defaultTitle = file.name.replace(/\.[^/.]+$/, "")

            try {
              let targetWidth = 320
              let targetHeight = 240
              if (nodeType === 'image') {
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
                    const ratio = img.naturalWidth / img.naturalHeight
                    targetHeight = Math.round(targetWidth / ratio)
                  }
                } catch {}
              }

              const boxW = nodeType === 'image' ? targetWidth : 250
              const boxH = nodeType === 'image' ? targetHeight : 100
              const targetGroupId = resolveEnclosingGroupId(
                { x: flowPos.x, y: dropY, width: boxW, height: boxH },
                nodesRef.current,
                latestPositionsRef.current,
              )

              // 📦 组装混合载荷
              const formData = new FormData()
              formData.append('file', file)
              formData.append('x', flowPos.x.toString())
              formData.append('y', dropY.toString())
              formData.append('type', nodeType)
              formData.append('title', defaultTitle)
              if (nodeType === 'image') {
                formData.append('width', targetWidth.toString())
                formData.append('height', targetHeight.toString())
              }

              // 🚀 发送给后端落库存盘
              const newNode = await api.uploadAndCreateNode(formData)

              // ✨ 驱动画布即时渲染
              if (newNode) {
                const rfNode: Node = {
                  id: newNode.id,
                  type: newNode.type,
                  position: { x: newNode.x, y: newNode.y },
                  data: {
                    ...(typeof newNode.data === 'string' ? JSON.parse(newNode.data || '{}') : (newNode.data || {})),
                    title: newNode.title,
                    collapsed: false,
                    group_id: targetGroupId,
                  },
                  style: {
                    width: newNode.width || targetWidth,
                    height: newNode.height || (nodeType === 'image' ? targetHeight : 100)
                  }
                }
                setNodes((nds) => nds.concat(rfNode))
                if (targetGroupId) {
                  scheduleExpandGroups([targetGroupId])
                  api.updateNode(newNode.id, { group_id: targetGroupId }).catch(() => {})
                }
              }
            } catch (err) {
              console.error(`导入 ${file.name} 失败:`, err)
            }
          })
        }}
      >
        <Background
          variant={BackgroundVariant.Cross}
          gap={bgGrid.gap}
          size={bgGrid.size}
          lineWidth={bgGrid.lineWidth}
          color="var(--bg-pattern)"
        />
        <MiniMap
          nodeColor={(n) => {
            if (n.type === 'document') return 'var(--mini-node-doc)'
            if (n.type === 'chat') return 'var(--mini-node-chat)'
            return 'var(--text-dim)'
          }}
          maskColor="var(--mini-mask)"
          style={{ width: 160, height: 100 }}
          pannable 
          zoomable 
          onClick={onMiniMapClick}
          onNodeClick={onMiniMapNodeClick}
         />
      </ReactFlow>

      {scissorsPopup && (
        <div
          style={{
            position: 'fixed',
            left: scissorsPopup.x,
            top: scissorsPopup.y,
            transform: 'translate(-50%, -50%)',
            zIndex: 10000,
          }}
        >
          <button
            className="edge-delete-button"
            style={{ 
              opacity: 1,
              transform: 'scale(1.2)',
              backgroundColor: 'var(--surface)', 
              boxShadow: '0 4px 12px var(--shadow)',
              color: 'var(--danger)',
              borderColor: 'var(--danger)',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              width: '24px',
              height: '24px',
              border: '1px solid var(--danger)',
              borderRadius: '50%',
              cursor: 'pointer'
            }} 
            onClick={(e) => {
              e.stopPropagation();
              handleDeleteEdge(scissorsPopup.id);
            }}
          >
            <svg 
              xmlns="http://www.w3.org/2000/svg" 
              viewBox="0 0 24 24" 
              fill="none" 
              stroke="currentColor" 
              strokeWidth="2" 
              strokeLinecap="round" 
              strokeLinejoin="round"
              width="14" height="14"
            >
              <circle cx="6" cy="6" r="3"></circle>
              <circle cx="6" cy="18" r="3"></circle>
              <line x1="20" y1="4" x2="8.12" y2="15.88"></line>
              <line x1="14.47" y1="14.48" x2="20" y2="20"></line>
              <line x1="8.12" y1="8.12" x2="12" y2="12"></line>
            </svg>
          </button>
        </div>
      )}

      {edgeDropMenu && (() => {
        const h = 124
        const w = 140
        const pad = 12
        let top = edgeDropMenu.y + 4
        let left = edgeDropMenu.x + 4
        if (top + h > window.innerHeight - pad) top = edgeDropMenu.y - h - 4
        if (left + w > window.innerWidth - pad) left = edgeDropMenu.x - w - 4
        top = Math.max(pad, Math.min(top, window.innerHeight - h - pad))
        left = Math.max(pad, Math.min(left, window.innerWidth - w - pad))

        return (
          <div className="context-menu bubble-menu" style={{ left, top, zIndex: 100 }}>
            <button className="bubble-capsule-island doc" onClick={() => handleEdgeDropCreate('document')}>
              <FileText size={15} /><span>新建文档</span>
            </button>
            <button className="bubble-capsule-island chat" onClick={() => handleEdgeDropCreate('chat')}>
              <MessageSquare size={15} /><span>新建对话</span>
            </button>
            <button className="bubble-capsule-island upload" onClick={() => {
              setEdgeDropMenu(null)
              edgeDropFileRef.current?.click()
            }}>
              <Upload size={15} /><span>上传文档</span>
            </button>
          </div>
        )
      })()}
      <input ref={edgeDropFileRef} type="file" accept=".txt,.md,.text" style={{ display: 'none' }} onChange={handleEdgeDropUpload} />

      {boxRender && (
        <div className="box-selection-rect" style={{ left: boxRender.x, top: boxRender.y, width: boxRender.w, height: boxRender.h }} />
      )}

      {boxSelection && boxSelectionScreenRect && (
        <>
          <div className="box-selection-rect" style={{ left: boxSelectionScreenRect.x, top: boxSelectionScreenRect.y, width: boxSelectionScreenRect.w, height: boxSelectionScreenRect.h }} />
          <div
            className="box-output-dot"
            style={{ left: boxSelectionScreenRect.x + boxSelectionScreenRect.w - 7, top: boxSelectionScreenRect.y + boxSelectionScreenRect.h / 2 - 7 }}
            onMouseDown={onOutputDotMouseDown}
          />
        </>
      )}

      {previewLines.length > 0 && mousePos && (
        <svg className="preview-line">
          {previewLines.map((l, i) => (
            <line key={i} x1={l.x1} y1={l.y1} x2={mousePos.x} y2={mousePos.y} stroke="var(--accent)" strokeWidth={1.5} strokeDasharray="6 4" opacity={0.6} />
          ))}
        </svg>
      )}

      {previewImg && createPortal(
        <div 
          className="modal-backdrop" 
          onClick={() => {
            if (!didDragPreview.current) setPreviewImg(null);
            didDragPreview.current = false;
          }}
          style={{ position: 'fixed', inset: 0, zIndex: 20000, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', cursor: previewIsVideo ? 'default' : 'grab' }}
          
          onMouseDown={(e) => {
            if (e.button === 2) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }

            // 视频预览交给原生 controls 处理，禁止遮罩层劫持 mousedown/preventDefault，否则播放条会点不动
            if (previewIsVideo) return
            
            if (e.button === 0) {
              e.preventDefault(); 
              e.stopPropagation();
              isDragging.current = true;
              didDragPreview.current = false;
              startX.current = e.clientX;
              startY.current = e.clientY;
              currentViewX.current = previewImg.offsetX;
              currentViewY.current = previewImg.offsetY;
            }
          }}
          
          onMouseMove={(e) => {
            if (!isDragging.current) return;
            e.preventDefault();
            e.stopPropagation();
            const dx = e.clientX - startX.current;
            const dy = e.clientY - startY.current;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
              didDragPreview.current = true;
            }
            
            setPreviewImg(prev => prev ? ({
              ...prev,
              offsetX: currentViewX.current + dx,
              offsetY: currentViewY.current + dy
            }) : null);
          }}
          
          onMouseUp={(e) => {
            if (e.button === 0) isDragging.current = false;
          }}
          onMouseLeave={() => isDragging.current = false}

          onWheel={(e) => {
            e.preventDefault(); 
            setPreviewImg(prev => {
              if (!prev) return null;
              const delta = e.deltaY < 0 ? 1.1 : 0.9;
              const newScale = Math.max(0.1, Math.min(10, prev.scale * delta));
              return { ...prev, scale: newScale };
            });
          }}
          
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPreviewImg(null);
            }}
            title="关闭预览 (Esc)"
            style={{
              position: 'fixed',
              top: '18px',
              right: '22px',
              zIndex: 20001,
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              border: '1px solid rgba(255, 255, 255, 0.25)',
              background: 'rgba(0, 0, 0, 0.55)',
              color: '#ffffff',
              fontSize: '20px',
              lineHeight: 1,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            ×
          </button>
          {previewIsVideo ? (
            <video
              key={previewImg.src}
              ref={setModalPreviewVideoRef}
              src={toPlayableVideoUrl(previewImg.src)}
              preload="metadata"
              controls
              autoPlay
              playsInline
              onMouseDown={(e) => e.stopPropagation()}
              onEnded={(e) => restartVideoFromStart(e.currentTarget)}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              style={{
                display: 'block',
                width: 'auto',
                height: 'auto',
                maxWidth: '90vw',
                maxHeight: '86vh',
                objectFit: 'contain',
                boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
                borderRadius: '6px',
                pointerEvents: 'auto',
                transform: `translate(${previewImg.offsetX}px, ${previewImg.offsetY}px) scale(${previewImg.scale})`,
                transition: 'transform 0.05s linear',
              }}
            />
          ) : (
            <img 
              src={previewImg.src} 
              alt="preview-big" 
              onClick={(e) => e.stopPropagation()} 
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              style={{ 
                maxWidth: '90%', 
                maxHeight: '90%', 
                objectFit: 'contain', 
                transform: `translate(${previewImg.offsetX}px, ${previewImg.offsetY}px) scale(${previewImg.scale})`,
                transition: 'transform 0.05s linear', 
                boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
                borderRadius: '4px',
                userSelect: 'none',
                pointerEvents: 'auto', 
              }} 
            />
          )}
        </div>,
        document.body
      )}
    </div> 
  )
}