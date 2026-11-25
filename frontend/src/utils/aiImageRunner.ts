import type { Edge, Node } from 'reactflow'
import { api, comfyApi, type ComfyWorkflowData } from '../api'
import { useStore } from '../store'
import { extractWorkflowCapabilities } from './comfyWorkflow'
import { collectUpstreamContext } from '../components/nodes/ai-image/upstream'

export function parseAiNodeData(data: any): Record<string, any> {
  if (!data) return {}
  if (typeof data === 'string') {
    try {
      return JSON.parse(data || '{}')
    } catch {
      return {}
    }
  }
  return typeof data === 'object' ? data : {}
}

export function persistAiNodeData(
  nodeId: string,
  patch: Record<string, any>,
  getNode: (id: string) => Node | undefined,
  setNodes: React.Dispatch<React.SetStateAction<Node[]>>,
  extraNodeMeta?: { title?: string; width?: number; height?: number },
): Record<string, any> {
  const curNode = getNode(nodeId)
  const prevData = parseAiNodeData(curNode?.data)
  const nextData: Record<string, any> = {
    ...prevData,
    ...patch,
  }
  if (extraNodeMeta?.title !== undefined) {
    nextData.title = extraNodeMeta.title
  }
  // 清理 undefined 键，保持 JSON 干净
  for (const key of Object.keys(nextData)) {
    if (nextData[key] === undefined) {
      delete nextData[key]
    }
  }

  setNodes((nds) =>
    nds.map((n) => {
      if (n.id !== nodeId) return n
      const nextStyle =
        extraNodeMeta?.width !== undefined || extraNodeMeta?.height !== undefined
          ? {
              ...n.style,
              ...(extraNodeMeta.width !== undefined ? { width: extraNodeMeta.width } : {}),
              ...(extraNodeMeta.height !== undefined ? { height: extraNodeMeta.height } : {}),
            }
          : n.style
      return {
        ...n,
        style: nextStyle,
        data: nextData,
      }
    }),
  )

  const payload: Record<string, any> = { data: JSON.stringify(nextData) }
  if (extraNodeMeta?.title !== undefined) payload.title = extraNodeMeta.title
  if (extraNodeMeta?.width !== undefined) payload.width = extraNodeMeta.width
  if (extraNodeMeta?.height !== undefined) payload.height = extraNodeMeta.height
  api.updateNode(nodeId, payload).catch((err: any) => {
    console.error('[aiImageRunner] 节点数据落库失败:', err)
  })

  return nextData
}

export interface VideoMediaToggle {
  video?: boolean
  audio?: boolean
}

export interface RunAiImageGenOptions {
  nodeId: string
  prompt: string
  workflowId: string
  mediaMode?: 'image' | 'video'
  workflows?: ComfyWorkflowData[]
  excludedRefIds?: Set<string>
  videoMediaToggles?: Record<string, VideoMediaToggle>
  guideFrameSeconds?: number[]
  paramOverrides?: Record<string, Record<string, any>>
  ignoredNodes?: string[]
  seedLocked?: boolean
  lastSeed?: number | null
  aspectRatio?: string
  getEdges: () => Edge[]
  getNode: (id: string) => Node | undefined
  setNodes: React.Dispatch<React.SetStateAction<Node[]>>
}

export async function runAiImageGeneration(opts: RunAiImageGenOptions): Promise<boolean> {
  const {
    nodeId,
    prompt,
    workflowId,
    mediaMode = 'image',
    workflows: initialWorkflows,
    excludedRefIds = new Set<string>(),
    videoMediaToggles = {},
    guideFrameSeconds,
    paramOverrides = {},
    ignoredNodes = [],
    seedLocked = false,
    lastSeed = null,
    aspectRatio,
    getEdges,
    getNode,
    setNodes,
  } = opts

  const targetPrompt = prompt.trim()
  if (!targetPrompt) return false

  const store = useStore.getState()
  if (store.aiGenTasks[nodeId]?.running) return false

  const liveCtx = collectUpstreamContext(nodeId, getEdges, getNode)
  const liveActiveRefs = liveCtx.refImages.filter((r) => !excludedRefIds.has(r.nodeId))
  const refSrcs = liveActiveRefs.map((r) => r.src)
  const videoSpecs = liveCtx.refVideos
    .filter((r) => !excludedRefIds.has(r.nodeId))
    .map((r) => {
      const t = videoMediaToggles[r.nodeId]
      return {
        url: r.src,
        include_video: t?.video !== false,
        include_audio: t?.audio !== false,
      }
    })
    .filter((sp) => sp.include_video || sp.include_audio)
  const videoSrcs = videoSpecs.map((sp) => sp.url)
  const audioSrcs = liveCtx.refAudio.filter((r) => !excludedRefIds.has(r.nodeId)).map((r) => r.src)

  let workflows = initialWorkflows || []
  if (workflows.length === 0) {
    try {
      const list = await comfyApi.getWorkflows()
      if (Array.isArray(list)) workflows = list
    } catch {}
  }
  const caps = extractWorkflowCapabilities(workflows, workflowId, liveActiveRefs.length, mediaMode)
  const effectiveWorkflowId =
    workflowId === 'auto' && caps.workflow ? caps.workflow.id : workflowId

  const curNode = getNode(nodeId)
  const currentWidth = curNode?.style?.width ? Number(curNode.style.width) : 320
  const targetCardWidth = currentWidth >= 220 ? currentWidth : mediaMode === 'video' ? 360 : 320

  const taskId = `comfy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  store.setAiGenTask(nodeId, {
    running: true,
    progress: '提交任务到 ComfyUI...',
    error: '',
  })

  const cleanOverrides: Record<string, Record<string, any>> = {}
  for (const [nid, fm] of Object.entries(paramOverrides)) {
    if (fm && Object.keys(fm).length > 0) cleanOverrides[nid] = fm
  }
  const hasOverrides = Object.keys(cleanOverrides).length > 0
  const resolvedAspectRatio = aspectRatio && aspectRatio.trim() ? aspectRatio.trim() : 'workflow'

  try {
    const initialRes = await comfyApi.generate({
      task_id: taskId,
      async: true,
      node_id: nodeId,
      node_width: targetCardWidth,
      workflow_id: effectiveWorkflowId,
      prompt: targetPrompt,
      aspect_ratio: resolvedAspectRatio,
      seed: seedLocked && lastSeed ? lastSeed : -1,
      image_urls: refSrcs,
      video_urls: videoSrcs.length > 0 ? videoSrcs : undefined,
      video_specs: videoSpecs.length > 0 ? videoSpecs : undefined,
      audio_urls: audioSrcs.length > 0 ? audioSrcs : undefined,
      guide_frame_seconds: guideFrameSeconds && guideFrameSeconds.length > 0 ? guideFrameSeconds : undefined,
      media_mode: mediaMode,
      param_overrides: hasOverrides ? cleanOverrides : undefined,
      ignored_nodes: ignoredNodes.length > 0 ? ignoredNodes : undefined,
    })

    let res = initialRes
    if (initialRes.accepted && !initialRes.url) {
      let idleStreak = 0
      while (true) {
        await new Promise((r) => window.setTimeout(r, 700))
        try {
          const prog = await comfyApi.getProgress(taskId)
          if (prog.status === 'completed' && prog.result) {
            res = prog.result
            break
          }
          if (prog.status === 'error') {
            throw new Error(prog.error || prog.message || 'ComfyUI 生成失败')
          }
          if (prog.status === 'idle') {
            idleStreak += 1
            if (idleStreak >= 15) {
              throw new Error('后台任务状态丢失，请查看画布或 ComfyUI 队列')
            }
            continue
          }
          idleStreak = 0
          const progressText =
            prog.max_steps > 0 && prog.step > 0
              ? `ComfyUI 采样中 ${prog.step} / ${prog.max_steps} 步...`
              : prog.message || 'ComfyUI 处理中...'
          useStore.getState().setAiGenTask(nodeId, {
            running: true,
            progress: progressText,
            error: '',
          })
        } catch (pollErr: any) {
          if (pollErr?.message && !String(pollErr.message).includes('Failed to fetch')) {
            throw pollErr
          }
        }
      }
    }

    if (res && res.url) {
      const latestNode = getNode(nodeId)
      const prevData = parseAiNodeData(latestNode?.data)
      const existingTitle = String(prevData.title || '').trim()
      const isDefaultTitle =
        !existingTitle ||
        existingTitle === 'AI 生图' ||
        existingTitle === 'AI 生视频' ||
        existingTitle === 'AI 视频' ||
        existingTitle === '新图片' ||
        existingTitle.startsWith('融合：') ||
        existingTitle.startsWith('编辑：')
      const prefix = mediaMode === 'video' ? '视频：' : refSrcs.length > 0 ? '参考：' : ''
      const newTitle = isDefaultTitle
        ? prefix + targetPrompt.slice(0, 12) + (targetPrompt.length > 12 ? '...' : '')
        : existingTitle

      const isVideoOut = res.media_type === 'video' || /\.(mp4|webm|mov|mkv|gif)(?:[?#]|$)/i.test(res.url)
      const imgWidth = res.width || (isVideoOut ? 1280 : 1024)
      const imgHeight = res.height || (isVideoOut ? 720 : 1024)
      const adaptiveHeight = Math.max(120, Math.round(targetCardWidth / (imgWidth / imgHeight)))

      persistAiNodeData(
        nodeId,
        {
          prompt: targetPrompt,
          workflow_id: workflowId,
          workflow_name: res.workflow_name,
          seed_used: res.seed_used,
          seed_locked: seedLocked,
          media_type: isVideoOut ? 'video' : 'image',
          param_overrides: hasOverrides ? cleanOverrides : undefined,
          ignored_nodes: ignoredNodes.length > 0 ? ignoredNodes : undefined,
          autoGen: false,
          ref_count: refSrcs.length,
          width: imgWidth,
          height: imgHeight,
          url: res.url,
          asset_id: res.asset_id,
          base64: undefined,
        },
        getNode,
        setNodes,
        { title: newTitle, width: targetCardWidth, height: adaptiveHeight },
      )
      useStore.getState().clearAiGenTask(nodeId)
      return true
    }
    throw new Error('ComfyUI 未返回有效媒体')
  } catch (err: any) {
    useStore.getState().setAiGenTask(nodeId, {
      running: false,
      progress: '',
      error: err?.message || 'ComfyUI 生成失败，请检查本地 ComfyUI 服务与工作流设置',
    })
    return false
  }
}
