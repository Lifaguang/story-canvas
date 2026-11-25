import { memo } from 'react'
import { Layers, Loader2, Palette, RefreshCw, Sparkles, Wand2, Lock, Dices, Sliders } from 'lucide-react'
import type { ComfyWorkflowData } from '../../../api'
import type { ActiveWorkflowCapabilities } from '../../../utils/comfyWorkflow'

interface PromptControlsProps {
  workflowId?: string
  onWorkflowIdChange?: (wfId: string) => void
  workflows?: ComfyWorkflowData[]
  workflowCaps?: ActiveWorkflowCapabilities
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
  workflowId = 'auto',
  onWorkflowIdChange,
  workflows = [],
  workflowCaps,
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
  const hasSeed = workflowCaps ? workflowCaps.hasSeed : true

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
              backgroundColor: 'var(--surface-2)',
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
                [{wf.category === 'universal' ? '全能' : wf.category === 'multi' || wf.category === 'edit' ? '参考生图' : '文生图'}] {wf.name}
                {wf.is_default ? ' ★' : ''}
              </option>
            ))}
          </select>

          {onToggleSeedLock && hasSeed && (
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
                background: seedLocked ? 'var(--accent-soft)' : 'var(--surface-2)',
                border: `1px solid ${seedLocked ? 'var(--accent-border)' : 'var(--border)'}`,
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

      {/* 第二行：AI 润色 + 完整节点参数 + 返回/生成主按钮 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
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
              padding: '3px 7px',
              fontSize: '10.5px',
              cursor: generating || polishing || promptEmpty ? 'not-allowed' : 'pointer',
              opacity: generating || promptEmpty ? 0.55 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: '3px',
              whiteSpace: 'nowrap',
            }}
          >
            {polishing ? <Loader2 size={11} className="spin-animate" /> : <Wand2 size={11} style={{ color: 'var(--accent)' }} />}
            <span>{polishing ? '润色中...' : 'AI 润色'}</span>
          </button>

          {onOpenNodeInspector && (
            <button
              type="button"
              disabled={generating || polishing}
              onClick={onOpenNodeInspector}
              title="展开查看并设置当前 ComfyUI 工作流的全部节点参数（比例、尺寸、步数、CFG、采样器、反向词等）"
              style={{
                background: overrideCount > 0 ? 'var(--accent-soft)' : 'var(--surface-2)',
                border: `1px solid ${overrideCount > 0 ? 'var(--accent-border)' : 'var(--border)'}`,
                color: overrideCount > 0 ? 'var(--accent)' : 'var(--text-muted)',
                borderRadius: '4px',
                padding: '3px 7px',
                fontSize: '10.5px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                whiteSpace: 'nowrap',
              }}
            >
              <Sliders size={10.5} />
              <span>节点参数{overrideCount > 0 ? ` (${overrideCount})` : ''}</span>
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: 'auto' }}>
          {onCancelPanel && (
            <button
              type="button"
              onClick={onCancelPanel}
              style={{
                background: 'transparent',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                color: 'var(--text-muted)',
                padding: '3px 7px',
                fontSize: '10.5px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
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
              padding: '4px 11px',
              fontSize: '10.5px',
              fontWeight: 600,
              cursor: generating || polishing || promptEmpty ? 'not-allowed' : 'pointer',
              opacity: generating || polishing || promptEmpty ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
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
