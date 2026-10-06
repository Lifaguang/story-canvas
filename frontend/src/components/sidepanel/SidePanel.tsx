import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  X,
  Maximize2,
  Minimize2,
  Sparkles,
  Send,
  Bot,
  User,
  Wand2,
  BrainCircuit,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  FileText,
} from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api, API_BASE } from '../../api'
import type { ChatMessage } from '../../types'

export default function SidePanel() {
  const {
    sidePanel,
    closePanel,
    toggleWindowMode,
    triggerRefresh,
    setExtractModalNodeId,
    setPromptModalNodeId,
  } = useAppStore()

  const { type, nodeId, title: initialTitle, isWindow } = sidePanel

  // ── 文档状态 ──
  const [docTitle, setDocTitle] = useState('')
  const [docContent, setDocContent] = useState('')
  const [isSavingDoc, setIsSavingDoc] = useState(false)

  // ── 对话状态 ──
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputMessage, setInputMessage] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [contextMode, setContextMode] = useState<'static' | 'dynamic'>('static')
  const [streamingText, setStreamingText] = useState('')
  const chatScrollRef = useRef<HTMLDivElement>(null)

  // 加载节点内容
  useEffect(() => {
    if (!nodeId || !type) return

    if (type === 'doc') {
      api.getDoc(nodeId).then((doc) => {
        setDocTitle(doc.title || initialTitle || '')
        setDocContent(doc.content || '')
      })
    } else if (type === 'chat') {
      api.getConversation(nodeId).then((conv) => {
        try {
          const list = JSON.parse(conv.messages || '[]')
          setMessages(list)
        } catch {
          setMessages([])
        }
      })
    }
  }, [nodeId, type, initialTitle])

  // 文档自动防抖保存
  useEffect(() => {
    if (!nodeId || type !== 'doc') return
    const timer = setTimeout(async () => {
      setIsSavingDoc(true)
      try {
        await api.updateDoc(nodeId, { title: docTitle, content: docContent })
        triggerRefresh()
      } finally {
        setIsSavingDoc(false)
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [docTitle, docContent, nodeId, type, triggerRefresh])

  // 对话滚动到底部
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
    }
  }, [messages, streamingText])

  // 发送 AI 对话（SSE 流式）
  const handleSendMessage = async () => {
    if (!inputMessage.trim() || isStreaming || !nodeId) return
    const userText = inputMessage.trim()
    setInputMessage('')

    const updated: ChatMessage[] = [...messages, { role: 'user', content: userText }]
    setMessages(updated)
    setIsStreaming(true)
    setStreamingText('')

    try {
      const response = await fetch(`${API_BASE}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Project-ID': useAppStore.getState().currentProjectId || '',
          Authorization: `Bearer ${useAppStore.getState().token}`,
        },
        body: JSON.stringify({
          node_id: nodeId,
          message: userText,
          context_mode: contextMode,
        }),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      let fullAssistant = ''

      if (reader) {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const chunk = decoder.decode(value, { stream: true })
          const lines = chunk.split('\n')
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              try {
                const text = JSON.parse(line.slice(6))
                fullAssistant += text
                setStreamingText(fullAssistant)
              } catch {}
            }
          }
        }
      }

      setMessages([...updated, { role: 'assistant', content: fullAssistant }])
      setStreamingText('')
    } catch (err: any) {
      setMessages([...updated, { role: 'assistant', content: `[生成出错]: ${err?.message || '网络连接异常'}` }])
    } finally {
      setIsStreaming(false)
    }
  }

  // AI 摘要
  const handleAISummary = async () => {
    if (!nodeId) return
    try {
      const res = await api.aiSummary(nodeId)
      if (res.summary) {
        setDocTitle(res.summary)
      }
    } catch (err: any) {
      alert(`AI 摘要生成失败: ${err.message}`)
    }
  }

  if (!type || !nodeId) return null

  // 渲染思考块 helper
  const renderMessageContent = (content: string) => {
    if (content.includes('<think>') && content.includes('</think>')) {
      const parts = content.split('</think>')
      const thinkText = parts[0].replace('<think>', '').trim()
      const answerText = parts.slice(1).join('</think>').trim()

      return (
        <div className="space-y-2">
          <details className="rounded-lg bg-canvas-bg/80 border border-canvas-border/60 p-2 text-xs">
            <summary className="cursor-pointer font-medium text-purple-400 select-none flex items-center gap-1.5">
              <BrainCircuit className="h-3.5 w-3.5" />
              <span>查看深度思考推理过程</span>
            </summary>
            <div className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-canvas-muted pl-2 border-l border-purple-500/30">
              {thinkText}
            </div>
          </details>
          <div className="whitespace-pre-wrap text-sm leading-relaxed">{answerText}</div>
        </div>
      )
    }
    return <div className="whitespace-pre-wrap text-sm leading-relaxed">{content}</div>
  }

  return (
    <aside
      className={`z-50 flex flex-col border border-canvas-border/80 bg-canvas-panel/95 backdrop-blur-2xl shadow-2xl transition-all duration-300 ${
        isWindow
          ? 'fixed top-20 right-20 w-[600px] h-[720px] rounded-2xl'
          : 'fixed top-0 right-0 bottom-0 w-[480px] border-l'
      }`}
    >
      {/* 顶栏控制条 */}
      <div className="flex items-center justify-between border-b border-canvas-border/60 px-4 py-3">
        <div className="flex items-center gap-2 overflow-hidden">
          {type === 'doc' ? (
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-500/10 text-blue-400">
              <FileText className="h-3.5 w-3.5" />
            </div>
          ) : (
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-purple-500/10 text-purple-400">
              <Bot className="h-3.5 w-3.5" />
            </div>
          )}
          <span className="truncate text-xs font-semibold text-canvas-text">
            {type === 'doc' ? '剧本章节编辑器' : '剧情溯源探讨室'}
          </span>
          {type === 'doc' && isSavingDoc && (
            <span className="text-[10px] text-canvas-muted animate-pulse">正在保存...</span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={toggleWindowMode}
            className="rounded p-1.5 text-canvas-muted hover:bg-canvas-hover hover:text-canvas-text transition"
            title={isWindow ? '嵌入到右侧' : '浮动窗口模式'}
          >
            {isWindow ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            onClick={closePanel}
            className="rounded p-1.5 text-canvas-muted hover:bg-canvas-hover hover:text-red-400 transition"
            title="关闭面板"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 主体内容 */}
      {type === 'doc' ? (
        <div className="flex flex-1 flex-col overflow-hidden p-4 space-y-3">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              placeholder="请输入章节标题..."
              className="flex-1 rounded-xl border border-canvas-border bg-canvas-bg px-3 py-2 text-sm font-medium text-canvas-text placeholder-canvas-muted focus:border-blue-500 focus:outline-none"
            />
            <button
              onClick={handleAISummary}
              className="flex items-center gap-1 rounded-xl bg-blue-500/10 border border-blue-500/30 px-3 py-2 text-xs font-medium text-blue-400 hover:bg-blue-500/20 transition"
              title="根据正文一键提炼标题"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>AI 摘要</span>
            </button>
            <button
              onClick={() => setExtractModalNodeId(nodeId)}
              className="flex items-center gap-1 rounded-xl bg-purple-500/10 border border-purple-500/30 px-3 py-2 text-xs font-medium text-purple-400 hover:bg-purple-500/20 transition"
              title="清洗本章节的角色与场景生态"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>角色提炼</span>
            </button>
          </div>

          <textarea
            value={docContent}
            onChange={(e) => setDocContent(e.target.value)}
            placeholder="在此键入文学正文或剧本段落（支持 Markdown 语法）..."
            className="flex-1 resize-none rounded-xl border border-canvas-border bg-canvas-bg p-3.5 text-sm leading-relaxed text-canvas-text placeholder-canvas-muted focus:border-blue-500 focus:outline-none font-normal"
          />
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* 对话配置快捷栏 */}
          <div className="flex items-center justify-between border-b border-canvas-border/50 px-4 py-2 bg-canvas-bg/40 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-canvas-muted">溯源模式:</span>
              <button
                onClick={() => setContextMode((m) => (m === 'static' ? 'dynamic' : 'static'))}
                className={`rounded-md px-2 py-0.5 font-medium border transition ${
                  contextMode === 'dynamic'
                    ? 'border-purple-500/50 bg-purple-500/10 text-purple-400'
                    : 'border-canvas-border text-canvas-muted hover:text-canvas-text'
                }`}
              >
                {contextMode === 'dynamic' ? '⚡ 智能动态撞库' : '🌲 全景拓扑关联'}
              </button>
            </div>

            <button
              onClick={() => setPromptModalNodeId(nodeId)}
              className="flex items-center gap-1 text-canvas-muted hover:text-purple-400 transition"
              title="配置当前节点的系统提示词"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>提示词军火库</span>
            </button>
          </div>

          {/* 对话消息流 */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 && !streamingText && (
              <div className="flex flex-col items-center justify-center h-full text-center text-canvas-muted text-xs space-y-2 py-10">
                <Bot className="h-8 w-8 text-purple-400/40" />
                <p>已准备好接管当前剧情脉络。</p>
                <p className="text-[11px] text-canvas-muted/70">
                  输入你的问题，AI 将自动向上溯源依赖节点作为外挂知识库。
                </p>
              </div>
            )}

            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'assistant' && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-purple-500/20 text-purple-400">
                    <Bot className="h-4 w-4" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs ${
                    m.role === 'user'
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-canvas-bg border border-canvas-border/80 text-canvas-text shadow-sm'
                  }`}
                >
                  {renderMessageContent(m.content)}
                </div>
                {m.role === 'user' && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/20 text-blue-400">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))}

            {streamingText && (
              <div className="flex gap-2.5 justify-start">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-purple-500/20 text-purple-400 animate-pulse">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="max-w-[85%] rounded-2xl px-4 py-2.5 text-xs bg-canvas-bg border border-purple-500/30 text-canvas-text shadow-sm">
                  {renderMessageContent(streamingText)}
                </div>
              </div>
            )}
          </div>

          {/* 底部输入框 */}
          <div className="border-t border-canvas-border/60 p-3 bg-canvas-bg/40">
            <div className="relative flex items-center">
              <textarea
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleSendMessage()
                  }
                }}
                placeholder="提问剧情进展、人物动机或推演结局 (Enter 发送)..."
                rows={2}
                disabled={isStreaming}
                className="w-full resize-none rounded-xl border border-canvas-border bg-canvas-bg py-2.5 pl-3 pr-10 text-xs text-canvas-text placeholder-canvas-muted focus:border-purple-500 focus:outline-none"
              />
              <button
                onClick={handleSendMessage}
                disabled={isStreaming || !inputMessage.trim()}
                className="absolute right-2.5 bottom-2.5 rounded-lg bg-purple-600 p-1.5 text-white disabled:opacity-40 hover:bg-purple-500 transition"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
