import { useState, useEffect, useRef } from 'react'
import { FileText, MessageSquare, ImageIcon, MapPin, Search, CornerDownLeft, Sparkles } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'
import { SearchResultData } from '../types'

const typeMetaMap: Record<string, { label: string; icon: React.ReactNode; cls: string }> = {
  document: { label: '文档', icon: <FileText size={13} />, cls: 'doc' },
  chat:     { label: '对话', icon: <MessageSquare size={13} />, cls: 'chat' },
  image:    { label: '图片', icon: <ImageIcon size={13} />, cls: 'image' },
  ai_image: { label: 'AI配图', icon: <Sparkles size={13} />, cls: 'ai' },
}

export default function SearchPanel() {
  const { searchOpen, toggleSearch, setHighlighted, closePanel } = useStore()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultData[]>([])
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchOpen) {
      setQuery('')
      setResults([])
      setActiveIndex(0)
      setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [searchOpen])

  useEffect(() => {
    if (!query.trim()) {
      setResults([])
      setActiveIndex(0)
      return
    }
    const t = setTimeout(() => {
      api.search(query)
        .then((res) => {
          const list = Array.isArray(res) ? res : []
          setResults(list)
          setActiveIndex(0)
        })
        .catch((err) => {
          console.error('【安全防守】搜索接口异常，已拦截防止输入失焦: ', err)
        })
    }, 240)
    return () => clearTimeout(t)
  }, [query])

  const jumpTo = (r: SearchResultData) => {
    toggleSearch()
    closePanel()
    setHighlighted(r.node_id)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      toggleSearch()
      return
    }
    if (results.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = results[activeIndex] || results[0]
      if (target) jumpTo(target)
    }
  }

  if (!searchOpen) return null

  return (
    <div
      className="modal-backdrop spotlight-backdrop"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) toggleSearch()
      }}
    >
      <div className="spotlight-palette" onClick={(e) => e.stopPropagation()}>
        <div className="spotlight-input-row">
          <Search size={16} className="spotlight-search-icon" />
          <input
            ref={inputRef}
            className="spotlight-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="检索画布中的文档、对话、图片与正文内容…"
          />
          <kbd className="spotlight-kbd" onClick={toggleSearch} title="按 ESC 关闭">
            ESC
          </kbd>
        </div>

        <div className="spotlight-results">
          {!query.trim() && (
            <div className="spotlight-empty">
              输入关键词快速定位画布节点，支持标题与全文匹配
            </div>
          )}
          {results.length === 0 && query.trim() && (
            <div className="spotlight-empty">未找到与「{query}」相关的节点</div>
          )}
          {results.map((r, i) => {
            const meta = typeMetaMap[r.type] || {
              label: '节点',
              icon: <MapPin size={13} />,
              cls: 'default',
            }
            const isActive = i === activeIndex
            return (
              <button
                key={`${r.node_id}-${i}`}
                className={`spotlight-item ${isActive ? 'active' : ''}`}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => jumpTo(r)}
              >
                <span className={`spotlight-type-badge ${meta.cls}`}>
                  {meta.icon}
                  <span>{meta.label}</span>
                </span>
                <div className="spotlight-item-main">
                  <span className="spotlight-item-title">{r.title || '未命名节点'}</span>
                  {r.preview && (
                    <span className="spotlight-item-preview">{r.preview}</span>
                  )}
                </div>
                <CornerDownLeft size={13} className="spotlight-enter-icon" />
              </button>
            )
          })}
        </div>

        <div className="spotlight-footer">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span>
          <span><kbd>↵</kbd> 定位节点</span>
          <span><kbd>ESC</kbd> 关闭</span>
        </div>
      </div>
    </div>
  )
}
