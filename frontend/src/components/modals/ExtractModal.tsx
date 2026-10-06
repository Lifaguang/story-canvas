import React, { useState } from 'react'
import { X, Sparkles, User, MapPin, Copy, Check, Loader2 } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'
import type { EntityExtractionData } from '../../types'

const PRESET_RULES = [
  { name: '默认全量', rule: '' },
  { name: '悬疑推演', rule: '重点挖掘每个人物的不在场证明、证词矛盾、微表情与潜在作案动机' },
  { name: '戏剧冲突', rule: '深度提炼角色之间的利益博弈、情感依附、秘密与潜台词交锋' },
  { name: '科幻构架', rule: '强化角色的技术装备、义体改造、组织阵营与势力背景' },
  { name: '仙侠因果', rule: '突出角色的门派传承、修为境界、法宝灵宠与命理因果' },
]

export default function ExtractModal() {
  const { extractModalNodeId, setExtractModalNodeId } = useAppStore()
  const [ruleInput, setRuleInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<EntityExtractionData | null>(null)
  const [copiedIdx, setCopiedIdx] = useState<string | null>(null)

  if (!extractModalNodeId) return null

  const handleExtract = async (rule: string) => {
    setLoading(true)
    try {
      const data = await api.aiExtractRoles(extractModalNodeId, rule)
      setResult(data)
    } catch (err: any) {
      alert(`实体提取失败: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  const handleCopyBio = (text: string, id: string) => {
    navigator.clipboard.writeText(text)
    setCopiedIdx(id)
    setTimeout(() => setCopiedIdx(null), 2000)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
      <div className="flex h-[80vh] w-full max-w-4xl flex-col rounded-3xl border border-canvas-border bg-canvas-panel shadow-2xl overflow-hidden">
        {/* 标题栏 */}
        <div className="flex items-center justify-between border-b border-canvas-border px-6 py-4 bg-canvas-bg/50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-500/10 text-purple-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-canvas-text">戏剧角色与场景母版清洗舱</h2>
              <p className="text-[11px] text-canvas-muted">
                依据 Production Master 规范，提炼高密度人物生态与登场状态
              </p>
            </div>
          </div>
          <button
            onClick={() => setExtractModalNodeId(null)}
            className="rounded-lg p-1.5 text-canvas-muted hover:bg-canvas-hover hover:text-canvas-text transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 题材滤镜与控制区 */}
        <div className="border-b border-canvas-border/60 bg-canvas-panel/60 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-canvas-muted">预设题材滤镜:</span>
            {PRESET_RULES.map((preset) => (
              <button
                key={preset.name}
                onClick={() => {
                  setRuleInput(preset.rule)
                  handleExtract(preset.rule)
                }}
                disabled={loading}
                className="rounded-lg border border-canvas-border bg-canvas-bg px-2.5 py-1 text-xs text-canvas-muted hover:border-purple-500/40 hover:text-purple-400 transition"
              >
                {preset.name}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={ruleInput}
              onChange={(e) => setRuleInput(e.target.value)}
              placeholder="键入自定义分析侧重或题材干预规则..."
              className="flex-1 rounded-xl border border-canvas-border bg-canvas-bg px-3.5 py-2 text-xs text-canvas-text placeholder-canvas-muted focus:border-purple-500 focus:outline-none"
            />
            <button
              onClick={() => handleExtract(ruleInput)}
              disabled={loading}
              className="flex items-center gap-2 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white shadow-md hover:bg-purple-500 transition disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>{loading ? '正在深度解析...' : '立即提炼'}</span>
            </button>
          </div>
        </div>

        {/* 结果展示区 */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {!result && !loading && (
            <div className="flex flex-col items-center justify-center h-full text-center text-canvas-muted space-y-2 py-16">
              <Sparkles className="h-10 w-10 text-purple-400/20" />
              <p className="text-xs">选择滤镜或点击“立即提炼”，AI 将自动提炼出角色卡与场景小传。</p>
            </div>
          )}

          {result && (
            <>
              {/* 角色卡阵列 */}
              <div>
                <h3 className="mb-3 text-xs font-bold text-canvas-muted uppercase tracking-wider flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-blue-400" />
                  <span>角色生态圈 ({result.roles?.length || 0})</span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {result.roles?.map((role, idx) => {
                    const statusColors: Record<string, string> = {
                      现场: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
                      对白: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
                      提及: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
                    }
                    const badgeClass = statusColors[role.status] || 'bg-canvas-hover text-canvas-muted border-canvas-border'

                    return (
                      <div
                        key={idx}
                        className="rounded-2xl border border-canvas-border bg-canvas-bg/80 p-4 shadow-sm hover:border-canvas-muted transition space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-canvas-text">{role.name}</span>
                            <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
                              {role.status}
                            </span>
                          </div>
                          <button
                            onClick={() => handleCopyBio(role.bio, `role-${idx}`)}
                            className="rounded p-1 text-canvas-muted hover:text-canvas-text transition"
                            title="复制小传"
                          >
                            {copiedIdx === `role-${idx}` ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                        <div className="whitespace-pre-wrap text-[11px] leading-relaxed text-canvas-muted font-normal">
                          {role.bio}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* 场景设定阵列 */}
              {result.scenes?.length > 0 && (
                <div>
                  <h3 className="mb-3 text-xs font-bold text-canvas-muted uppercase tracking-wider flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-purple-400" />
                    <span>场景空间设定 ({result.scenes.length})</span>
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {result.scenes.map((scene, idx) => (
                      <div
                        key={idx}
                        className="rounded-2xl border border-canvas-border bg-canvas-bg/80 p-4 shadow-sm space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-canvas-text">{scene.name}</span>
                          <button
                            onClick={() => handleCopyBio(scene.bio, `scene-${idx}`)}
                            className="rounded p-1 text-canvas-muted hover:text-canvas-text transition"
                          >
                            {copiedIdx === `scene-${idx}` ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                        <div className="whitespace-pre-wrap text-[11px] leading-relaxed text-canvas-muted">
                          {scene.bio}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
