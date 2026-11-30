import { useEffect, useRef, useState } from 'react'
import { Play, Pause, Volume2, VolumeX } from 'lucide-react'

interface CanvasVideoPlayerProps {
  src: string
  defaultMuted?: boolean
  loop?: boolean
  onLoadedMetadata?: (e: React.SyntheticEvent<HTMLVideoElement>) => void
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const MAX_FRAME_CACHE = 64
const videoFrameCache = new Map<string, string>()
const videoDurationCache = new Map<string, number>()
const failedThumbUrls = new Set<string>()
const posterListeners = new Set<(src: string) => void>()

let prewarmGeneration = 0
let prewarmRunning = false

function shouldUseAnonymousCors(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url)
}

function getVideoThumbUrl(src: string): string {
  const u = (src || '').trim()
  if (!u || u.startsWith('data:')) return ''
  if (!/\/api\/projects\/[^/]+\/assets\//i.test(u)) return ''
  if (/[?&]type=thumb\b/i.test(u)) return u
  const thumbUrl = `${u}${u.includes('?') ? '&' : '?'}type=thumb`
  return failedThumbUrls.has(thumbUrl) ? '' : thumbUrl
}

/** 为本地资产视频附加轻量流标识，绕过历史版本曾写入 WebKit 磁盘缓存的截断分片 */
export function toPlayableVideoUrl(src: string): string {
  const u = (src || '').trim()
  if (!u || u.startsWith('data:')) return u
  if (!/\/api\/projects\/[^/]+\/assets\//i.test(u)) return u
  if (/[?&]stream=2\b/i.test(u)) return u
  return `${u}${u.includes('?') ? '&' : '?'}stream=2`
}

function setCachedFrame(src: string, dataUrl: string) {
  if (!src || !dataUrl) return
  if (videoFrameCache.size >= MAX_FRAME_CACHE) {
    const oldestKey = videoFrameCache.keys().next().value
    if (oldestKey !== undefined) videoFrameCache.delete(oldestKey)
  }
  videoFrameCache.set(src, dataUrl)
  posterListeners.forEach((cb) => cb(src))
}

function resolveInitialPoster(src: string): string {
  return videoFrameCache.get(src) || getVideoThumbUrl(src) || ''
}

function captureVideoPoster(src: string, video: HTMLVideoElement): string | null {
  if (!src) return null
  // 仅记录时长。不要在 WebKitGTK 里对 <video> 做 canvas.drawImage 抓帧：
  // 2.52.x 实测会在 drawImage 时直接令 WebProcess 崩溃（视频播放中/暂停都会），
  // 而封面已经由后端 ffmpeg 缩略图（?type=thumb）兜底，不再需要客户端抓帧。
  if (Number.isFinite(video.duration) && video.duration > 0) {
    videoDurationCache.set(src, video.duration)
  }
  return null
}

function preloadImageUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!url || failedThumbUrls.has(url)) {
      resolve(false)
      return
    }
    const img = new Image()
    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      if (!ok) failedThumbUrls.add(url)
      resolve(ok)
    }
    const timer = window.setTimeout(() => done(false), 5000)
    img.onload = () => done(img.naturalWidth > 0 && img.naturalHeight > 0)
    img.onerror = () => done(false)
    img.src = url
  })
}

export function releaseVideoElement(video: HTMLVideoElement | null) {
  if (!video) return
  try {
    video.pause()
    video.removeAttribute('src')
    video.load()
  } catch {
    // 忽略清理异常
  }
}

/**
 * 在视频结尾前提前 seek 回 0 实现循环。
 * 不调用 play()，因此不受 WebKit “带音轨播放需要用户手势” 的自动播放策略影响；
 * 这是节点视频（未静音）能稳定循环的关键。返回清理函数。
 */
export function startPreEndLoop(video: HTMLVideoElement): () => void {
  let rafId = 0
  let seeking = false
  const onSeeked = () => { seeking = false }
  const maybeWrap = () => {
    if (video.paused || seeking || !Number.isFinite(video.duration) || video.duration <= 0) return
    const margin = Math.min(0.35, Math.max(0.12, video.duration * 0.08))
    if (video.currentTime >= video.duration - margin) {
      seeking = true
      try {
        video.currentTime = 0
      } catch {
        seeking = false
      }
    }
  }
  const tick = () => {
    maybeWrap()
    rafId = requestAnimationFrame(tick)
  }
  video.addEventListener('seeked', onSeeked)
  video.addEventListener('timeupdate', maybeWrap)
  rafId = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(rafId)
    video.removeEventListener('seeked', onSeeked)
    video.removeEventListener('timeupdate', maybeWrap)
  }
}

/**
 * 让网络流视频从头重新播放。
 * 注意：WebKitGTK 2.52 对这类 ComfyUI 产出的 MP4 开启原生 loop 属性后，会在 0 秒处
 * 反复 seeking→playing→seeked 形成死循环；因此统一禁用原生 loop，改在 ended 后手动从头播放。
 * 若 play() 失败（GStreamer 管道 EOS 后偶发），自动重载 src 并在 loadeddata 后重试一次。
 */
export function restartVideoFromStart(video: HTMLVideoElement) {
  if (!video) return
  try {
    video.currentTime = 0
  } catch {
    // ignore
  }
  const reloadAndPlay = () => {
    try {
      const onReady = () => {
        video.removeEventListener('loadeddata', onReady)
        video.play().catch(() => {})
      }
      video.addEventListener('loadeddata', onReady)
      video.load()
    } catch {
      // ignore
    }
  }
  try {
    const p = video.play()
    if (p && typeof p.catch === 'function') p.catch(reloadAndPlay)
  } catch {
    reloadAndPlay()
  }
}

const releaseTempVideo = releaseVideoElement

// 全局单活跃解码器池：画布上同时只保留 1 个挂载的 <video> 解码管道，彻底杜绝 GStreamer 管道与显存/内存累积
let currentActivePlayerToken: symbol | null = null
const activePlayerDeactivators = new Map<symbol, () => void>()

function claimActiveVideoPlayer(token: symbol, deactivateSelf: () => void) {
  if (currentActivePlayerToken && currentActivePlayerToken !== token) {
    const prevDeactivate = activePlayerDeactivators.get(currentActivePlayerToken)
    activePlayerDeactivators.delete(currentActivePlayerToken)
    prevDeactivate?.()
  }
  currentActivePlayerToken = token
  activePlayerDeactivators.set(token, deactivateSelf)
}

function releaseActiveVideoPlayerClaim(token: symbol) {
  activePlayerDeactivators.delete(token)
  if (currentActivePlayerToken === token) {
    currentActivePlayerToken = null
  }
}

/** 供全屏预览等外部播放器调用：释放画布上唯一的活跃解码器，避免双解码器抢资源 */
export function deactivateActiveCanvasVideo() {
  const token = currentActivePlayerToken
  if (!token) return
  const prevDeactivate = activePlayerDeactivators.get(token)
  activePlayerDeactivators.delete(token)
  currentActivePlayerToken = null
  prevDeactivate?.()
}

function captureOffscreenPoster(src: string): Promise<void> {
  return new Promise((resolve) => {
    if (!src || videoFrameCache.has(src)) {
      resolve()
      return
    }
    const video = document.createElement('video')
    if (shouldUseAnonymousCors(src)) {
      video.crossOrigin = 'anonymous'
    }
    video.muted = true
    video.playsInline = true
    video.preload = 'metadata'

    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      video.onloadeddata = null
      video.onerror = null
      releaseTempVideo(video)
      resolve()
    }

    const timer = window.setTimeout(finish, 6000)

    video.onloadeddata = () => {
      captureVideoPoster(src, video)
      finish()
    }
    video.onerror = finish
    video.src = src
  })
}

/**
 * 在画布空闲时串行（并发=1）预热视野外视频首帧：
 * 1) 优先预加载后端轻量级 JPEG 缩略图 (?type=thumb)；
 * 2) 若后端暂未支持或外部 URL 失败，则回退为 CORS 离屏 <video> 抓帧并立即释放解码器。
 */
export function prewarmVideoPosters(urls: string[]) {
  const uniqueUrls: string[] = []
  const seen = new Set<string>()
  for (const raw of urls) {
    const u = (raw || '').trim()
    if (!u || seen.has(u) || videoFrameCache.has(u)) continue
    seen.add(u)
    uniqueUrls.push(u)
  }
  if (uniqueUrls.length === 0) return

  const gen = ++prewarmGeneration
  const limited = uniqueUrls.slice(0, MAX_FRAME_CACHE)

  const runQueue = async () => {
    prewarmRunning = true
    await new Promise((r) => window.setTimeout(r, 350))
    for (const url of limited) {
      if (gen !== prewarmGeneration) break
      if (!videoFrameCache.has(url)) {
        const thumbUrl = getVideoThumbUrl(url)
        if (thumbUrl && (await preloadImageUrl(thumbUrl))) {
          setCachedFrame(url, thumbUrl)
        } else if (gen === prewarmGeneration) {
          await captureOffscreenPoster(url)
        }
        if (gen !== prewarmGeneration) break
        await new Promise((r) => window.setTimeout(r, 40))
      }
    }
    if (gen === prewarmGeneration) {
      prewarmRunning = false
    }
  }

  // 若已有旧轮次正在收尾，gen 递增会让其主动退出，下一轮直接接管
  if (!prewarmRunning) {
    void runQueue()
  } else {
    window.setTimeout(() => {
      if (gen === prewarmGeneration) void runQueue()
    }, 80)
  }
}

export default function CanvasVideoPlayer({
  src,
  defaultMuted = false,
  loop = true,
  onLoadedMetadata,
}: CanvasVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerTokenRef = useRef<symbol>(Symbol('canvas-video-player'))
  const rafReadyRef = useRef<number | null>(null)
  const pendingPlayRef = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(defaultMuted)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState<number>(() => videoDurationCache.get(src) || 0)
  const [cachedPoster, setCachedPoster] = useState<string>(() => resolveInitialPoster(src))
  const [videoActivated, setVideoActivated] = useState(false)
  const [hasInteracted, setHasInteracted] = useState(false)
  const [frameReady, setFrameReady] = useState(false)
  const [posterHidden, setPosterHidden] = useState(false)

  // 仅在用户主动点击播放或拖动进度条时才挂载 <video>，平时静止态仅展示轻量级缩略图 <img>（零 GStreamer 管道开销）
  const shouldMountVideo = videoActivated

  const cancelPendingFrameReady = () => {
    if (rafReadyRef.current !== null) {
      cancelAnimationFrame(rafReadyRef.current)
      rafReadyRef.current = null
    }
  }

  const deactivateAndRelease = () => {
    cancelPendingFrameReady()
    pendingPlayRef.current = false
    if (videoRef.current) {
      if (!videoFrameCache.has(src)) {
        captureVideoPoster(src, videoRef.current)
      }
      releaseVideoElement(videoRef.current)
    }
    setPlaying(false)
    setVideoActivated(false)
    setHasInteracted(false)
    setFrameReady(false)
    setPosterHidden(false)
  }

  const activatePlayer = () => {
    claimActiveVideoPlayer(playerTokenRef.current, deactivateAndRelease)
    setVideoActivated(true)
  }

  const scheduleFrameReady = () => {
    cancelPendingFrameReady()
    rafReadyRef.current = requestAnimationFrame(() => {
      rafReadyRef.current = requestAnimationFrame(() => {
        rafReadyRef.current = null
        setFrameReady(true)
      })
    })
  }

  useEffect(() => {
    const token = playerTokenRef.current
    releaseActiveVideoPlayerClaim(token)
    if (videoRef.current) {
      releaseVideoElement(videoRef.current)
    }
    cancelPendingFrameReady()
    pendingPlayRef.current = false
    setPlaying(false)
    setCurrentTime(0)
    setDuration(videoDurationCache.get(src) || 0)
    const initialPoster = resolveInitialPoster(src)
    setCachedPoster(initialPoster)
    setVideoActivated(false)
    setHasInteracted(false)
    setFrameReady(false)
    setPosterHidden(false)
    if (!initialPoster && src) {
      void captureOffscreenPoster(src)
    }
    return () => {
      cancelPendingFrameReady()
      releaseActiveVideoPlayerClaim(token)
      if (videoRef.current) {
        releaseVideoElement(videoRef.current)
      }
    }
  }, [src])

  useEffect(() => {
    if (!hasInteracted || !frameReady) return
    const timer = window.setTimeout(() => setPosterHidden(true), 120)
    return () => window.clearTimeout(timer)
  }, [hasInteracted, frameReady])

  useEffect(() => {
    const onPosterReady = (posterSrc: string) => {
      if (posterSrc !== src) return
      const nextPoster = videoFrameCache.get(src) || ''
      if (nextPoster) {
        setCachedPoster((prev) => {
          if (!prev || nextPoster.startsWith('data:')) return nextPoster
          return prev
        })
      }
      const nextDur = videoDurationCache.get(src)
      if (nextDur && nextDur > 0) {
        setDuration((prev) => prev || nextDur)
      }
    }
    posterListeners.add(onPosterReady)
    return () => {
      posterListeners.delete(onPosterReady)
    }
  }, [src])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.muted = muted
  }, [muted, shouldMountVideo])

  useEffect(() => {
    if (!shouldMountVideo || !loop) return
    const v = videoRef.current
    if (!v) return
    return startPreEndLoop(v)
  }, [shouldMountVideo, loop])

  const triggerPlayIfPending = () => {
    if (!pendingPlayRef.current) return
    const v = videoRef.current
    if (!v) return
    pendingPlayRef.current = false
    v.play().catch(() => {})
  }

  useEffect(() => {
    if (shouldMountVideo && pendingPlayRef.current && videoRef.current && videoRef.current.readyState >= 3) {
      triggerPlayIfPending()
    }
  }, [shouldMountVideo])

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation()
    setHasInteracted(true)
    const v = videoRef.current
    if (!v || !shouldMountVideo) {
      pendingPlayRef.current = true
      activatePlayer()
      return
    }
    if (v.paused) {
      claimActiveVideoPlayer(playerTokenRef.current, deactivateAndRelease)
      if (v.ended) {
        restartVideoFromStart(v)
        return
      }
      if (v.readyState >= 3) {
        pendingPlayRef.current = false
        v.play().catch(() => {
          // GStreamer 管道 EOS 后无法原地重启：重载后再播
          try {
            v.load()
          } catch {}
          pendingPlayRef.current = true
        })
      } else {
        pendingPlayRef.current = true
      }
    } else {
      pendingPlayRef.current = false
      v.pause()
    }
  }

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation()
    setMuted((prev) => {
      const next = !prev
      if (videoRef.current) videoRef.current.muted = next
      return next
    })
  }

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation()
    const next = Number(e.target.value)
    setHasInteracted(true)
    activatePlayer()
    setCurrentTime(next)
    const v = videoRef.current
    if (v) {
      v.currentTime = next
    }
  }

  const showPosterOverlay = Boolean(cachedPoster) && !(hasInteracted && frameReady)

  return (
    <div
      className="canvas-video-player"
      onClick={togglePlay}
      style={{
        position: 'absolute',
        inset: 0,
        background: 'var(--surface-2)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
      }}
    >
      {shouldMountVideo && (
        <video
          ref={videoRef}
          src={toPlayableVideoUrl(src)}
          width={360}
          height={640}
          muted={muted}
          playsInline
          preload="metadata"
          onPlay={() => {
            setPlaying(true)
            setHasInteracted(true)
          }}
          onPlaying={() => {
            setPlaying(true)
            setHasInteracted(true)
            scheduleFrameReady()
          }}
          onPause={() => setPlaying(false)}
          onEnded={(e) => {
            // 禁用原生 loop（WebKitGTK 会卡在 0 秒无限 seek），统一在结束后手动重启。
            if (!loop) {
              setPlaying(false)
              return
            }
            restartVideoFromStart(e.currentTarget)
          }}
          onSeeked={() => {
            if (hasInteracted) scheduleFrameReady()
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedData={() => {
            if (!cachedPoster && !videoFrameCache.has(src)) {
              void captureOffscreenPoster(src)
            }
            if (hasInteracted) scheduleFrameReady()
          }}
          onCanPlay={() => {
            triggerPlayIfPending()
            if (hasInteracted) scheduleFrameReady()
          }}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration || 0
            if (dur > 0) videoDurationCache.set(src, dur)
            setDuration(dur)
            onLoadedMetadata?.(e)
          }}
          style={{
            position: 'relative',
            zIndex: 1,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
            cursor: 'pointer',
            opacity: !cachedPoster || (hasInteracted && frameReady) ? 1 : 0,
          }}
        />
      )}

      {cachedPoster && (
        <img
          src={cachedPoster}
          alt=""
          draggable={false}
          decoding="sync"
          onError={() => {
            if (cachedPoster) failedThumbUrls.add(cachedPoster)
            if (videoFrameCache.get(src) === cachedPoster) {
              videoFrameCache.delete(src)
            }
            setCachedPoster('')
            void captureOffscreenPoster(src)
          }}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 2,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            pointerEvents: 'none',
            display: posterHidden ? 'none' : 'block',
            opacity: showPosterOverlay ? 1 : 0,
            transition: hasInteracted && frameReady ? 'opacity 90ms ease-out' : undefined,
          }}
        />
      )}

      {/* 极简底部控制条：彻底替代原生 controls，消除左上/右上原生遮挡按钮 */}
      <div
        className="canvas-video-controls nodrag nopan"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="canvas-video-btn"
          onClick={togglePlay}
          title={playing ? '暂停' : '播放'}
        >
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </button>

        <span className="canvas-video-time">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>

        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.05}
          value={Math.min(currentTime, duration || 0)}
          onChange={handleSeek}
          className="canvas-video-seek"
        />

        <button
          type="button"
          className="canvas-video-btn"
          onClick={toggleMute}
          title={muted ? '取消静音' : '静音'}
        >
          {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
        </button>
      </div>
    </div>
  )
}
