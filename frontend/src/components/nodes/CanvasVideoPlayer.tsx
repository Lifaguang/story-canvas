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

function captureVideoPoster(src: string, video: HTMLVideoElement): string | null {
  if (!src || video.videoWidth <= 0 || video.videoHeight <= 0) return null
  try {
    const maxW = 480
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1
    const w = Math.max(1, Math.round(video.videoWidth * scale))
    const h = Math.max(1, Math.round(video.videoHeight * scale))
    const cvs = document.createElement('canvas')
    cvs.width = w
    cvs.height = h
    const ctx = cvs.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, w, h)
    const dataUrl = cvs.toDataURL('image/jpeg', 0.84)
    if (videoFrameCache.size >= MAX_FRAME_CACHE) {
      const oldestKey = videoFrameCache.keys().next().value
      if (oldestKey !== undefined) videoFrameCache.delete(oldestKey)
    }
    videoFrameCache.set(src, dataUrl)
    return dataUrl
  } catch {
    return null
  }
}

export default function CanvasVideoPlayer({
  src,
  defaultMuted = false,
  loop = true,
  onLoadedMetadata,
}: CanvasVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(defaultMuted)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [cachedPoster, setCachedPoster] = useState<string>(() => videoFrameCache.get(src) || '')
  const [frameReady, setFrameReady] = useState(false)

  useEffect(() => {
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setCachedPoster(videoFrameCache.get(src) || '')
    setFrameReady(false)
  }, [src])

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation()
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      v.play().catch(() => {})
    } else {
      v.pause()
    }
  }

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation()
    const v = videoRef.current
    if (!v) return
    v.muted = !v.muted
    setMuted(v.muted)
  }

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation()
    const v = videoRef.current
    if (!v) return
    const next = Number(e.target.value)
    v.currentTime = next
    setCurrentTime(next)
  }

  return (
    <div
      className="canvas-video-player"
      style={{
        position: 'absolute',
        inset: 0,
        background: 'var(--surface-2)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {cachedPoster && !frameReady && (
        <img
          src={cachedPoster}
          alt=""
          draggable={false}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            pointerEvents: 'none',
            display: 'block',
          }}
        />
      )}

      <video
        ref={videoRef}
        src={src}
        poster={cachedPoster || undefined}
        muted={muted}
        loop={loop}
        playsInline
        preload="metadata"
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedData={(e) => {
          setFrameReady(true)
          if (!videoFrameCache.has(src)) {
            const captured = captureVideoPoster(src, e.currentTarget)
            if (captured) setCachedPoster(captured)
          }
        }}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration || 0)
          onLoadedMetadata?.(e)
        }}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          display: 'block',
          cursor: 'pointer',
          opacity: frameReady || !cachedPoster ? 1 : 0,
        }}
      />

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
