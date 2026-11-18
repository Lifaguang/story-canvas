import { memo, useState } from 'react'
import { Layers, Loader2, Palette, RefreshCw, Sparkles, Wand2, Lock, Dices, Sliders } from 'lucide-react'
import { IMAGE_RATIO_OPTIONS, getRatioDimensions, type ResolutionTier } from '../../../utils/imageGen'
import type { ComfyWorkflowData } from '../../../api'
import type { ActiveWorkflowCapabilities } from '../../../utils/comfyWorkflow'

interface PromptControlsProps {
  aspectRatio: string
  onAspectRatioChange: (ratio: string) => void
  resolutionTier: ResolutionTier
  onResolutionTierChange: (tier: ResolutionTier) => void
  workflowId?: string
  onWorkflowIdChange?: (wfId: string) => void
  workflows?: ComfyWorkflowData[]
  workflowCaps?: ActiveWorkflowCapabilities
  stepsInput: string
  onStepsInputChange: (val: string) => void
  cfgInput: string
  onCfgInputChange: (val: string) => void
  negativePrompt: string
  onNegativePromptChange: (val: string) => void
  seedLocked?: boolean
  onToggleSeedLock?: () => void
  lastSeed?: number | null
  overrideCount?: number
  onOpenNodeInspector?: () => void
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
  workflowCaps,
  stepsInput,
  onStepsInputChange,
  cfgInput,
  onCfgInputChange,
  negativePrompt,
  onNegativePromptChange,
  seedLocked = false,
  onToggleSeedLock,
  lastSeed = null,
  overrideCount = 0,
  onOpenNodeInspector,
  activeRefCount,
  promptEmpty,
  generating,
  polishing,
  isRegen = false,
  onPolishPrompt,
  onGenerate,
  onCancelPanel,
}: PromptControlsProps) {
  const [showNegInput, setShowNegInput] = useState(Boolean(negativePrompt))

  const caps: ActiveWorkflowCapabilities = workflowCaps || {
    hasPixelSize: true,
    hasAspectRatio: false,
    hasMegapixels: false,
    hasSteps: true,
    hasCfg: true,
    hasSeed: true,
    hasNegativePrompt: false,
  }

  const hasAnySizeControl = caps.hasPixelSize || caps.hasAspectRatio || caps.hasMegapixels
  const canSelectRatio = caps.hasPixelSize || caps.hasAspectRatio
  const canSelectTier = caps.hasPixelSize || caps.hasMegapixels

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

  const numberInputStyle: React.CSSProperties = {
    width: '44px',
    background: 'var(--surface-2)',
    border: '1px solid var(--border)',
    color: 'var(--text)',
    borderRadius: '4px',
    fontSize: '10px',
    padding: '2px 4px',
    outline: 'none',
    fontFamily: 'DM Mono, monospace',
  }

  const mutedBadgeStyle: React.CSSProperties = {
    fontSize: '9.5px',
    padding: '2px 5px',
    borderRadius: '4px',
    background: 'var(--surface-2)',
    border: '1px solid var(--border)',
    color: 'var(--text-muted)',
    whiteSpace: 'nowrap',
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
      {/* 第一行：工作流模板选择 + 锁种控制 */}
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
            <option value="auto">⚡ 自动匹配 ({autoModeHint})</option>
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id}>
                [{wf.category === 'universal' ? '全能' : wf.category === 'multi' ? '多图' : wf.category === 'edit' ? '编辑' : '文生图'}] {wf.name}
                {wf.is_default ? ' ★' : ''}
              </option>
            ))}
          </select>

          {onToggleSeedLock && caps.hasSeed && (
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

      {/* 第二行：自适应尺寸控制（支持固定宽高 / 动态比例+MP / 纯工作流内置尺寸） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
        {!hasAnySizeControl ? (
          <div
            style={{
              flex: 1,
              fontSize: '10px',
              padding: '3px 6px',
              borderRadius: '4px',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              color: 'var(--text-muted)',
            }}
            title="当前工作流未暴露外部 width/height 或 Aspect Ratio 接口，尺寸由工作流内部节点自动控制"
          >
            📐 宽高尺寸由工作流内置控制
          </div>
        ) : (
          <>
            {canSelectRatio ? (
              <select
                value={aspectRatio}
                onChange={(e) => onAspectRatioChange(e.target.value)}
                disabled={generating || polishing}
                style={{
                  flex: 1,
                  minWidth: '104px',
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
                {caps.hasAspectRatio && (
                  <option value="auto">🤖 自动比例 (模型决定)</option>
                )}
                {activeRefCount > 0 && <option value="original">保持参考图比例</option>}
                {IMAGE_RATIO_OPTIONS.map((opt) => {
                  const dims = getRatioDimensions(opt.key, resolutionTier)
                  return (
                    <option key={opt.key} value={opt.key}>
                      {caps.hasPixelSize
                        ? `${opt.label} (${dims.width}×${dims.height})`
                        : opt.label}
                    </option>
                  )
                })}
              </select>
            ) : (
              <span style={{ ...mutedBadgeStyle, flex: 1 }}>📐 比例由工作流决定</span>
            )}

            {canSelectTier && (
              <div
                style={{
                  display: 'inline-flex',
                  borderRadius: '4px',
                  border: '1px solid var(--border)',
                  overflow: 'hidden',
                  background: 'var(--surface-2)',
                }}
                title={
                  caps.hasMegapixels && !caps.hasPixelSize
                    ? '1K (~1.0 MP) / 2K (~2.3 MP) 动态百万像素档位'
                    : '1K 标准分辨率 / 2K 高清大图（由 ComfyUI 自动管理显存与 Tiled VAE 解码）'
                }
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
            )}
          </>
        )}
      </div>

      {/* 第三行：采样步数 (Steps) + 引导系数 (CFG) + 可选反向词开关 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
        {caps.hasSteps ? (
          <label
            style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', color: 'var(--text-muted)' }}
            title={`采样步数（留空则沿用工作流内置默认值${caps.defaultSteps ? `: ${caps.defaultSteps}` : ''}）`}
          >
            <span>步数</span>
            <input
              type="number"
              className="nodrag nopan"
              min={1}
              max={150}
              step={1}
              disabled={generating || polishing}
              value={stepsInput}
              onChange={(e) => onStepsInputChange(e.target.value)}
              placeholder={caps.defaultSteps ? String(caps.defaultSteps) : '默认'}
              style={numberInputStyle}
            />
          </label>
        ) : (
          <span
            style={mutedBadgeStyle}
            title="当前工作流未映射 Steps 字段，将沿用工作流内部预设步数"
          >
            步数: 内置
          </span>
        )}

        {caps.hasCfg ? (
          <label
            style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '10px', color: 'var(--text-muted)' }}
            title={`CFG 引导系数（留空则沿用工作流内置默认值${caps.defaultCfg !== undefined ? `: ${caps.defaultCfg}` : ''}）`}
          >
            <span>CFG</span>
            <input
              type="number"
              className="nodrag nopan"
              min={0.1}
              max={30}
              step={0.5}
              disabled={generating || polishing}
              value={cfgInput}
              onChange={(e) => onCfgInputChange(e.target.value)}
              placeholder={caps.defaultCfg !== undefined ? String(caps.defaultCfg) : '默认'}
              style={numberInputStyle}
            />
          </label>
        ) : (
          <span
            style={mutedBadgeStyle}
            title="当前工作流未映射 CFG 字段，将沿用工作流内部预设 CFG"
          >
            CFG: 内置
          </span>
        )}

        {(caps.hasNegativePrompt || onOpenNodeInspector) && (
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '4px' }}>
            {caps.hasNegativePrompt && (
              <button
                type="button"
                disabled={generating || polishing}
                onClick={() => setShowNegInput((v) => !v)}
                title="展开或收起反向提示词输入框"
                style={{
                  background: showNegInput || negativePrompt.trim() ? 'rgba(200, 155, 94, 0.14)' : 'var(--surface-2)',
                  border: `1px solid ${negativePrompt.trim() ? 'var(--accent)' : 'var(--border)'}`,
                  color: negativePrompt.trim() ? 'var(--accent)' : 'var(--text-muted)',
                  borderRadius: '4px',
                  padding: '2px 6px',
                  fontSize: '9.5px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                反向词{negativePrompt.trim() ? ' •' : ''}
              </button>
            )}
            {onOpenNodeInspector && (
              <button
                type="button"
                disabled={generating || polishing}
                onClick={onOpenNodeInspector}
                title="展开查看并自由修改当前 ComfyUI 工作流的全部节点与参数"
                style={{
                  background: overrideCount > 0 ? 'rgba(99, 102, 241, 0.18)' : 'var(--surface-2)',
                  border: `1px solid ${overrideCount > 0 ? 'var(--accent)' : 'var(--border)'}`,
                  color: overrideCount > 0 ? 'var(--accent)' : 'var(--text-muted)',
                  borderRadius: '4px',
                  padding: '2px 6px',
                  fontSize: '9.5px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  whiteSpace: 'nowrap',
                }}
              >
                <Sliders size={9.5} />
                <span>节点参数{overrideCount > 0 ? ` (${overrideCount})` : ''}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 可选反向提示词单行输入框 */}
      {caps.hasNegativePrompt && showNegInput && (
        <input
          type="text"
          className="nodrag nopan"
          disabled={generating || polishing}
          value={negativePrompt}
          onChange={(e) => onNegativePromptChange(e.target.value)}
          placeholder={
            caps.defaultNegativePrompt
              ? `反向词（工作流默认: ${caps.defaultNegativePrompt.slice(0, 24)}）`
              : '输入反向提示词（留空沿用工作流默认）'
          }
          style={{
            width: '100%',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: '4px',
            color: 'var(--text)',
            fontSize: '10.5px',
            padding: '3px 6px',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
      )}

      {/* 第四行：AI 润色提示词 + 返回/生成主按钮 */}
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
