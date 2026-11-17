import { memo } from 'react'
import { Layers, Loader2, Palette, RefreshCw, Sparkles, Wand2, Lock, Dices } from 'lucide-react'
import { IMAGE_RATIO_OPTIONS, getRatioDimensions, type ResolutionTier } from '../../../utils/imageGen'
import type { ComfyWorkflowData } from '../../../api'

interface PromptControlsProps {
  aspectRatio: string
  onAspectRatioChange: (ratio: string) => void
  resolutionTier: ResolutionTier
  onResolutionTierChange: (tier: ResolutionTier) => void
  workflowId?: string
  onWorkflowIdChange?: (wfId: string) => void
  workflows?: ComfyWorkflowData[]
  seedLocked?: boolean
  onToggleSeedLock?: () => void
  lastSeed?: number | null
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
  workflowId = 'auto',
  onWorkflowIdChange,
  workflows = [],
  seedLocked = false,
  onToggleSeedLock,
  lastSeed = null,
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

  const autoModeHint =
    activeRefCount > 1 ? '多图融合默认' : activeRefCount === 1 ? '单图编辑默认' : '文生图默认'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
      {/* 工作流选择栏（当存在可选工作流时显示） */}
      {onWorkflowIdChange && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <select
            value={workflowId || 'auto'}
            onChange={(e) => onWorkflowIdChange(e.target.value)}
            disabled={generating || polishing}
            title="选择要执行的 ComfyUI 工作流模板（默认根据连线参考图数量自动匹配）"
            style={{
              flex: 1,
              minWidth: 0,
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
            <option value="auto">⚡ 自动匹配工作流 ({autoModeHint})</option>
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id}>
                [{wf.category === 'multi' ? '多图' : wf.category === 'edit' ? '编辑' : '文生图'}] {wf.name}
                {wf.is_default ? ' ★' : ''}
              </option>
            ))}
          </select>

          {onToggleSeedLock && (
            <button
              type="button"
              disabled={generating || !lastSeed}
              onClick={onToggleSeedLock}
              title={
                !lastSeed
                  ? '生成一次后可锁定随机种子微调提示词'
                  : seedLocked
                  ? `已锁定种子: ${lastSeed}（点击切换为随机抽卡）`
                  : `当前随机抽卡（点击锁定上次种子: ${lastSeed}）`
              }
              style={{
                background: seedLocked ? 'rgba(200, 155, 94, 0.18)' : 'var(--surface-2)',
                border: `1px solid ${seedLocked ? 'var(--accent)' : 'var(--border)'}`,
                color: seedLocked ? 'var(--accent)' : 'var(--text-muted)',
                borderRadius: '4px',
                padding: '3px 6px',
                fontSize: '10px',
                cursor: generating || !lastSeed ? 'not-allowed' : 'pointer',
                opacity: !lastSeed ? 0.5 : 1,
                display: 'flex',
                alignItems: 'center',
                gap: '3px',
                whiteSpace: 'nowrap',
              }}
            >
              {seedLocked ? <Lock size={10} /> : <Dices size={10} />}
              <span>{seedLocked ? '锁种' : '随机'}</span>
            </button>
          )}
        </div>
      )}

      {/* 第二行：比例 + 1K/2K 清晰度 */}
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

        {/* 1K 标准 vs 2K 高清切换（ComfyUI 自带 Tiled VAE 防爆显存） */}
        <div
          style={{
            display: 'inline-flex',
            borderRadius: '4px',
            border: '1px solid var(--border)',
            overflow: 'hidden',
            background: 'var(--surface-2)',
          }}
          title="1K 标准分辨率 / 2K 高清大图（由 ComfyUI 自动管理显存与 Tiled VAE 解码）"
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
                  padding: '2px 7px',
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
      </div>

      {/* 第三行：AI 润色提示词 + 返回/生成主按钮 */}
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
                <span>{activeRefCount > 0 ? 'ComfyUI 编辑中...' : 'ComfyUI 采样中...'}</span>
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
