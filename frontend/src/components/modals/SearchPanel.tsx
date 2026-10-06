import React, { useState } from 'react'
import { Search, X, FileText, Bot, Layers } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'
import type { SearchResultData } from '../../types'

export default function SearchPanel() {
  const { searchOpen, setSearchOpen, openPanel } = useAppStore()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultData[]>([])
  const [loading, setLoading] = useState(false)

  if (!searchOpen) return null

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    setLoading(true)
    try {
      const list = await api.search(query.trim())
      setResults(list || [])
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  const handleSelect = (r: SearchResultData) => {
    setSearchOpen(false)
    if (r.type === 'document') {
      openPanel('doc', r.node_id, r.title)
    } else if (r.type === 'chat') {
      openPanel('chat', r.node_id, r.title)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-sm p-4 pt-20">
      <div className="w-full max-w-xl rounded-2xl border border-canvas-border bg-canvas-panel shadow-2xl overflow-hidden">
        <form onSubmit={handleSearch} className="flex items-center border-b border-canvas-border px-4 py-3">
          <Search className="h-4 w-4 text-canvas-muted mr-3 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索节点、章节正文、剧情人物或对白..."
            className="flex-1 bg-transparent text-xs text-canvas-text placeholder-canvas-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="rounded p-1 text-canvas-muted hover:text-canvas-text transition"
          >
            <X className="h-4 w-4" />
          </button>
        </form>

        <div className="max-h-96 overflow-y-auto p-2">
          {loading && <div className="p-4 text-center text-xs text-canvas-muted">正在全局检索...</div>}
          {!loading && results.length === 0 && query && (
            <div className="p-4 text-center text-xs text-canvas-muted">未找到匹配项</div>
          )}
          {results.map((r, i) => (
            <div
              key={i}
              onClick={() => handleSelect(r)}
              className="flex cursor-pointer items-start gap-3 rounded-xl p-3 hover:bg-canvas-hover transition"
            >
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
                {r.type === 'document' ? <FileText className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
              </div>
              <div className="overflow-hidden space-y-0.5">
                <span className="block text-xs font-semibold text-canvas-text truncate">{r.title}</span>
                <p className="text-[11px] text-canvas-muted leading-relaxed line-clamp-2">{r.preview}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
