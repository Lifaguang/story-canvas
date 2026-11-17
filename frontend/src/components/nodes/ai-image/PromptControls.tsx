import { memo } from 'react'
import { Layers, Loader2, Palette, RefreshCw, Sparkles, Wand2 } from 'lucide-react'
import { IMAGE_RATIO_OPTIONS, getRatioDimensions, type ResolutionTier } from '../../../utils/imageGen'

interface PromptControlsProps {
  aspectRatio: string
  onAspectRatioChange: (ratio: string) => void
  resolutionTier: ResolutionTier
  onResolutionTierChange: (tier: ResolutionTier) => void
  customSteps: number
  onCustomStepsChange: (steps: number) => void
  isTurbo: boolean | null
  defaultSteps: number
  activeRefCount: number
  promptEmpty: boolean
  generating: boolean
  polishing: boolean
  isRegen?: boolean
  onPolishPrompt: () => void
  onGenerate: () => void
  onCancelPanel?: () => void
}

export default memo(function PromptControls({
  aspectRatio,
  onAspectRatioChange,
  resolutionTier,
  onResolutionTierChange,
  customSteps,
  onCustomStepsChange,
  isTurbo,
  defaultSteps,
  activeRefCount,
  promptEmpty,
  generating,
  polishing,
  isRegen = false,
  onPolishPrompt,
  onGenerate,
  onCancelPanel,
}: PromptControlsProps) {
  const actionLabel =
    activeRefCount > 1
      ? isRegen
        ? '多图融合'
        : '多图融合生成'
      : activeRefCount === 1
      ? isRegen
        ? '重新编辑'
        : '编辑生成'
      : isRegen
      ? '重新生成'
      : '生成图片'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
      {/* 第一行：比例 + 1K/2K 清晰度 + 步数(非Turbo时) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
        <select
          value={aspectRatio}
          onChange={(e) => onAspectRatioChange(e.target.value)}
          disabled={generating || polishing}
          style={{
            flex: 1,
            minWidth: '108px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            color: 'var(--text)',
            borderRadius: '4px',
            fontSize: '10.5px',
            padding: '3px 4px',
            outline: 'none',
            cursor: 'pointer',
          }}
        >
          {activeRefCount > 0 && <option value="original">保持参考图比例</option>}
          {IMAGE_RATIO_OPTIONS.map((opt) => {
            const dims = getRatioDimensions(opt.key, resolutionTier)
            return (
              <option key={opt.key} value={opt.key}>
                {opt.label} ({dims.width}×{dims.height})
              </option>
            )
          })}
        </select>

        {/* 1K 快速 vs 2K 高精切换 */}
        <div
          style={{
            display: 'inline-flex',
            borderRadius: '4px',
            border: '1px solid var(--border)',
            overflow: 'hidden',
            background: 'var(--surface-2)',
          }}
          title="1K 快速预览 / 2K 原生高清（2K 显存与耗时约 3~4 倍）"
        >
          {(['1k', '2k'] as ResolutionTier[]).map((tier) => {
            const active = resolutionTier === tier
            return (
              <button
                key={tier}
                type="button"
                disabled={generating}
                onClick={() => onResolutionTierChange(tier)}
                style={{
                  border: 'none',
                  padding: '2px 6px',
                  fontSize: '10px',
                  fontWeight: 600,
                  fontFamily: 'DM Mono, monospace',
                  cursor: generating ? 'not-allowed' : 'pointer',
                  background: active ? 'var(--accent)' : 'transparent',
                  color: active ? 'var(--text-on-accent)' : 'var(--text-muted)',
                }}
              >
                {tier.toUpperCase()}
              </button>
            )
          })}
        </div>

        {/* 标准版模型开放步数档位；Turbo 模型显示锁定的 8 步标识 */}
        {isTurbo === false ? (
          <select
            value={customSteps}
            onChange={(e) => onCustomStepsChange(Number(e.target.value))}
            disabled={generating}
            title="标准版 Qwen-Image-2.1 支持自定义推理步数（默认 40 步）"
            style={{
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              color: 'var(--text)',
              borderRadius: '4px',
              fontSize: '10px',
              padding: '3px 4px',
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value={20}>20步</option>
            <option value={28}>28步</option>
            <option value={40}>40步(标准)</option>
            <option value={50}>50步(精绘)</option>
          </select>
        ) : isTurbo === true ? (
          <span
            title={`Turbo 蒸馏模型使用内置 ${defaultSteps} 步调度`}
            style={{
              fontSize: '9.5px',
              padding: '2px 5px',
              borderRadius: '4px',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              color: 'var(--text-muted)',
              fontFamily: 'DM Mono, monospace',
            }}
          >
            {defaultSteps}步
          </span>
        ) : null}
      </div>

      {/* 第二行：AI 润色提示词 + 返回/生成主按钮 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
        <button
          type="button"
          onClick={onPolishPrompt}
          disabled={generating || polishing || promptEmpty}
          title="调用默认 LLM 将短句扩写润色为高细节画面描述"
          style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: '4px',
            color: polishing ? 'var(--accent)' : 'var(--text)',
            padding: '3px 8px',
            fontSize: '10.5px',
            cursor: generating || polishing || promptEmpty ? 'not-allowed' : 'pointer',
            opacity: generating || promptEmpty ? 0.55 : 1,
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          {polishing ? <Loader2 size={11} className="spin-animate" /> : <Wand2 size={11} style={{ color: 'var(--accent)' }} />}
          <span>{polishing ? '润色中...' : 'AI 润色'}</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {onCancelPanel && (
            <button
              type="button"
              onClick={onCancelPanel}
              style={{
                background: 'transparent',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                color: 'var(--text-muted)',
                padding: '3px 8px',
                fontSize: '10.5px',
                cursor: 'pointer',
              }}
            >
              返回图片
            </button>
          )}
          <button
            type="button"
            onClick={onGenerate}
            disabled={generating || polishing || promptEmpty}
            style={{
              background: 'var(--accent)',
              border: 'none',
              borderRadius: '4px',
              color: 'var(--text-on-accent)',
              padding: '4px 12px',
              fontSize: '10.5px',
              fontWeight: 600,
              cursor: generating || polishing || promptEmpty ? 'not-allowed' : 'pointer',
              opacity: generating || polishing || promptEmpty ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            {generating ? (
              <>
                <Loader2 size={11} className="spin-animate" />
                <span>{activeRefCount > 0 ? '编辑中...' : '生图中...'}</span>
              </>
            ) : (
              <>
                {isRegen ? (
                  <RefreshCw size={10} />
                ) : activeRefCount > 1 ? (
                  <Layers size={11} />
                ) : activeRefCount === 1 ? (
                  <Palette size={11} />
                ) : (
                  <Sparkles size={11} />
                )}
                <span>{actionLabel}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
})
