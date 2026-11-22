import type { Edge, Node } from 'reactflow'

export interface RefImage {
  nodeId: string
  title: string
  src: string
  thumbSrc?: string
  index: number
}

export interface RefMedia {
  nodeId: string
  title: string
  src: string
  index: number
}

export interface UpstreamContext {
  refImages: RefImage[]
  refVideos: RefMedia[]
  refAudio: RefMedia[]
  textUpstreamNodeId: string
  textUpstreamTitle: string
}

export function resolveNodeAssetUrl(rawUrl: string): string {
  const cleanUrl = (rawUrl || '').trim().replace(/[?&]type=thumb\b/g, '').replace(/\?$/, '')
  if (!cleanUrl) return ''
  return cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://') || cleanUrl.startsWith('data:')
    ? cleanUrl
    : `http://127.0.0.1:8088${cleanUrl.startsWith('/') ? '' : '/'}${cleanUrl}`
}

export function resolveNodeImageUrls(rawUrl: string, rawBase64 = ''): { fullUrl: string; thumbUrl: string } {
  const cleanUrl = (rawUrl || '').trim().replace(/[?&]type=thumb\b/g, '').replace(/\?$/, '')
  if (!cleanUrl) {
    return { fullUrl: rawBase64 || '', thumbUrl: rawBase64 || '' }
  }
  const fullUrl = resolveNodeAssetUrl(cleanUrl)

  const thumbUrl =
    cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')
      ? cleanUrl.includes('?')
        ? `${cleanUrl}&type=thumb`
        : `${cleanUrl}?type=thumb`
      : `http://127.0.0.1:8088${cleanUrl.startsWith('/') ? '' : '/'}${cleanUrl}?type=thumb`

  return { fullUrl, thumbUrl }
}

/**
 * 同步收集指定节点的直接上游参考图、视频、音频与文本节点，避免首帧挂载时 React state 异步未就绪导致的竞态
 */
export function collectUpstreamContext(
  nodeId: string,
  getEdges: () => Edge[],
  getNode: (id: string) => Node | undefined,
): UpstreamContext {
  const inEdges = getEdges().filter((e) => e.target === nodeId)
  const refImages: RefImage[] = []
  const refVideos: RefMedia[] = []
  const refAudio: RefMedia[] = []
  let textUpstreamNodeId = ''
  let textUpstreamTitle = ''

  for (const edge of inEdges) {
    const upNode = getNode(edge.source)
    if (!upNode) continue

    const upData =
      typeof upNode.data === 'string'
        ? (() => {
            try {
              return JSON.parse(upNode.data || '{}')
            } catch {
              return {}
            }
          })()
        : upNode.data || {}
    const upTitle = upData.title || '上游节点'

    if (upNode.type === 'image' || upNode.type === 'ai_image') {
      const { fullUrl, thumbUrl } = resolveNodeImageUrls(upData.url || '', upData.base64 || '')
      if (fullUrl) {
        refImages.push({
          nodeId: upNode.id,
          title: upTitle,
          src: fullUrl,
          thumbSrc: thumbUrl || fullUrl,
          index: refImages.length + 1,
        })
      }
    } else if (upNode.type === 'video' || upNode.type === 'ai_video') {
      const assetUrl = resolveNodeAssetUrl(upData.url || '')
      if (assetUrl) {
        refVideos.push({
          nodeId: upNode.id,
          title: upTitle,
          src: assetUrl,
          index: refVideos.length + 1,
        })
      }
    } else if (upNode.type === 'audio') {
      const assetUrl = resolveNodeAssetUrl(upData.url || '')
      if (assetUrl) {
        refAudio.push({
          nodeId: upNode.id,
          title: upTitle,
          src: assetUrl,
          index: refAudio.length + 1,
        })
      }
    } else if (upNode.type === 'document' || upNode.type === 'chat') {
      if (!textUpstreamNodeId) {
        textUpstreamNodeId = upNode.id
        textUpstreamTitle = upTitle
      }
    }
  }

  return { refImages, refVideos, refAudio, textUpstreamNodeId, textUpstreamTitle }
}
