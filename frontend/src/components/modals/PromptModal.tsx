import React, { useEffect, useState } from 'react'
import { X, SlidersHorizontal, Save, Sparkles } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'

const PRESET_PROMPTS = [
  {
    name: '编剧导演',
    prompt: '你是一位资深电影导演与编剧顾问。请基于上游设定的脉络，注重镜头感、节奏留白、声画蒙太奇与人物台词张力进行指导。',
  },
  {
    name: '毒舌审片人',
    prompt: '你是一位严苛、犀利的顶级影评人。请毫不留情地指出剧情中的套路化、设定漏洞、人设崩塌和缺乏说服力之处，并给出致命级破局方案。',
  },
  {
    name: '戏剧结构师',
    prompt: '你精通经典三幕剧、英雄之旅与多线叙事。请帮我梳理剧情的煽动点、中点危机、灵魂黑夜与高潮对决，确保戏剧张力层层递进。',
  },
  {
    name: '心理侧写师',
    prompt: '你是一位擅长深挖潜意识的心理分析编剧。请专注于人物的内在创伤、压抑情绪、防御机制与不合理行为的心理动机。',
  },
]

export default function PromptModal() {
  const { promptModalNodeId, setPromptModalNodeId } = useAppStore()
  const [promptText, setPromptText] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!promptModalNodeId) return
    api.getConversation(promptModalNodeId).then((conv) => {
      setPromptText(conv.system_prompt || '')
    })
  }, [promptModalNodeId])

  if (!promptModalNodeId) return null

  const handleSave = async () => {
    setLoading(true)
    try {
      const conv = await api.getConversation(promptModalNodeId)
      await api.updateConversation(promptModalNodeId, {
        title: conv.title || '',
        provider_id: conv.provider_id || '',
        system_prompt: promptText,
        messages: conv.messages || '[]',
      })
      setPromptModalNodeId(null)
    } catch (err: any) {
      alert(`保存提示词失败: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
      <div className="flex w-full max-w-2xl flex-col rounded-3xl border border-canvas-border bg-canvas-panel shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-canvas-border px-6 py-4 bg-canvas-bg/50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-500/10 text-purple-400">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-canvas-text">节点系统提示词军火库</h2>
              <p className="text-[11px] text-canvas-muted">定义该对话节点专有的 AI 角色设定与推演法则</p>
            </div>
          </div>
          <button
            onClick={() => setPromptModalNodeId(null)}
            className="rounded-lg p-1.5 text-canvas-muted hover:bg-canvas-hover hover:text-canvas-text transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <span className="block text-xs font-semibold text-canvas-muted mb-2">快速载入军火库预设：</span>
            <div className="grid grid-cols-2 gap-2">
              {PRESET_PROMPTS.map((item) => (
                <button
                  key={item.name}
                  onClick={() => setPromptText(item.prompt)}
                  className="flex items-center justify-between rounded-xl border border-canvas-border bg-canvas-bg/80 p-2.5 text-left text-xs text-canvas-text hover:border-purple-500/40 hover:bg-purple-500/5 transition"
                >
                  <span className="font-semibold">{item.name}</span>
                  <Sparkles className="h-3 w-3 text-purple-400" />
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-canvas-muted mb-2">当前生效的系统提示词：</label>
            <textarea
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              rows={6}
              placeholder="例如：你是一个中世纪奇幻小说的审校编辑..."
              className="w-full resize-none rounded-xl border border-canvas-border bg-canvas-bg p-3.5 text-xs text-canvas-text placeholder-canvas-muted focus:border-purple-500 focus:outline-none leading-relaxed"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              onClick={() => setPromptModalNodeId(null)}
              className="rounded-xl px-4 py-2 text-xs text-canvas-muted hover:bg-canvas-hover transition"
            >
              取消
            </button>
            <button
              onClick={handleSave}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-xl bg-purple-600 px-5 py-2 text-xs font-semibold text-white shadow-md hover:bg-purple-500 transition disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>保存配置</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
