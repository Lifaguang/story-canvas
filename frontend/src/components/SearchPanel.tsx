import { useState, useEffect, useRef } from 'react'
import { FileText, MessageSquare, ImageIcon } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'
import { SearchResultData } from '../types'

const typeIconMap: Record<string, React.ReactNode> = {
  document: <><FileText size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />文档</>,
  chat:     <><MessageSquare size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />对话</>,
  image:    <><ImageIcon size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />图片</>,
}

const fallbackIcon = <><MapPin size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />节点</>

import { MapPin } from 'lucide-react'

export default function SearchPanel() {
  const { searchOpen, toggleSearch, setHighlighted, closePanel } = useStore()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultData[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchOpen) {
      setQuery('')
      setResults([])
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [searchOpen])

// 修改 SearchPanel.tsx 中的 query 监听副作用

  useEffect(() => {
    if (!query.trim()) { setResults([]); return }
    const t = setTimeout(() => { 
      api.search(query)
        .then(setResults)
        .catch((err) => {
          // 🛡️ 筑起防御型护城河：安全吞掉并打印超时或异常，死锁住前端渲染树，决不让输入框失焦
          console.error("【安全防守】搜索接口异常，已拦截防止输入失焦: ", err)
        })
    }, 300)
    return () => clearTimeout(t)
  }, [query])



  const jumpTo = (r: SearchResultData) => {
    toggleSearch()           // 关闭搜索框
    closePanel()             // 关闭侧边栏
    setHighlighted(r.node_id) // 高亮 + 居中 + 选中该节点
  }

  if (!searchOpen) return null

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => { if (e.target === e.currentTarget) toggleSearch(); }}>
      <div className="modal" style={{ width: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-body" style={{ padding: 16 }}>
          <input
            ref={inputRef}
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索文档、对话和图片标题... (Ctrl+K)" // 👈 微调提示词，体验更好
          />
          <div className="search-results">
            {results.length === 0 && query.trim() && (
              <div className="search-empty">没有找到结果</div>
            )}
            {results.map((r, i) => (
              <button key={i} className="search-item" onClick={() => jumpTo(r)}>
                <span className="search-item-type">
                  {typeIconMap[r.type] || fallbackIcon}
                </span>
                <span className="search-item-title">{r.title || '未命名'}</span>
                <span className="search-item-preview">{r.preview}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}