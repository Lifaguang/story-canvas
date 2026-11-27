import { useState, useEffect, useRef, useCallback } from 'react'
import { useStore } from '../store'
import { api } from '../api'
import { ChatMessage, ConversationData, DocData } from '../types'
import { useReactFlow, MarkerType } from 'reactflow'
import { createPortal } from 'react-dom'
import { ClipboardList, ClipboardPaste, FileText, Wand2, Brain, Eye, RefreshCw, Zap, StopCircle, Sparkles } from 'lucide-react'
import PromptModal from './PromptModal' // 🌟 挂载新划分的军火库弹窗
import ExtractModal from './ExtractModal' // 🌟 挂载独立提炼舱弹窗
import AiImageGenMenuButton from './AiImageGenMenuButton'
import AiImageEditor from './AiImageEditor'
import { getStoredRatio, getRatioConfig } from '../utils/imageGen'
import { readClipboardText, writeClipboardText } from '../utils/clipboard'
import { findFreeCanvasSlot } from '../utils/placement'

// ═══════════════════════════════════════════
// 简易 Markdown 渲染
// ═══════════════════════════════════════════

function inlineMarkdown(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/`(.+?)`/g, '<code class="md-inline-code">$1</code>')
}

function renderMarkdown(text: string): string {
  if (!text) return ''
  const lines = text.split('\n')
  const out: string[] = []
  let inCode = false
  let inList = false
  
  let currentPara: string[] = []

  const flushPara = () => {
    if (currentPara.length > 0) {
      out.push('<p class="md-p">' + currentPara.join('<br />') + '</p>')
      currentPara = []
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        out.push('</code></pre>')
        inCode = false
      } else {
        if (inList) { out.push('</ul>'); inList = false }
        flushPara() 
        out.push('<pre class="md-code-block"><code>')
        inCode = true
      }
      continue
    }
    if (inCode) {
      out.push(line.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
      continue
    }

    const t = line.trim()

    if (!t) {
      if (inList) { out.push('</ul>'); inList = false }
      flushPara() 
      continue
    }

    if (t.startsWith('### ')) {
      if (inList) { out.push('</ul>'); inList = false }
      flushPara()
      out.push('<h3 class="md-h">' + inlineMarkdown(t.slice(4)) + '</h3>')
      continue
    }
    if (t.startsWith('## ')) {
      if (inList) { out.push('</ul>'); inList = false }
      flushPara()
      out.push('<h2 class="md-h">' + inlineMarkdown(t.slice(3)) + '</h2>')
      continue
    }
    if (t.startsWith('# ')) {
      if (inList) { out.push('</ul>'); inList = false }
      flushPara()
      out.push('<h1 class="md-h">' + inlineMarkdown(t.slice(2)) + '</h1>')
      continue
    }
    if (t === '---' || t === '***') {
      if (inList) { out.push('</ul>'); inList = false }
      flushPara()
      out.push('<hr class="md-hr">')
      continue
    }
    if (t.startsWith('> ')) {
      if (inList) { out.push('</ul>'); inList = false }
      flushPara()
      out.push('<blockquote class="md-quote">' + inlineMarkdown(t.slice(2)) + '</blockquote>')
      continue
    }
    if (t.startsWith('- ') || t.startsWith('* ')) {
      if (!inList) { 
        flushPara() 
        out.push('<ul class="md-list">')
        inList = true 
      }
      out.push('<li>' + inlineMarkdown(t.slice(2)) + '</li>')
      continue
    }

    if (inList) { out.push('</ul>'); inList = false }
    
    currentPara.push(inlineMarkdown(line))
  }

  if (inList) out.push('</ul>')
  if (inCode) out.push('</code></pre>')
  flushPara() 
  
  return out.join('\n')
}

function readNodeData(data: any): any {
  if (!data) return {}
  if (typeof data === 'string') {
    try {
      return JSON.parse(data || '{}')
    } catch {
      return {}
    }
  }
  return data || {}
}

// ═══════════════════════════════════════════
// SidePanel 主体
// ═══════════════════════════════════════════

export default function SidePanel() {
  const { sidePanel, closePanel, panelWidth, setPanelWidth } = useStore()
  const open = sidePanel.type !== null
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ startX: number; startW: number } | null>(null)

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragging(true)
    dragRef.current = { startX: e.clientX, startW: panelWidth }
  }, [panelWidth])

  useEffect(() => {
    if (!dragging) return
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return
      const diff = dragRef.current.startX - e.clientX
      const maxW = Math.floor(window.innerWidth * 0.5)
      const newW = Math.min(Math.max(dragRef.current.startW + diff, 300), maxW)
      setPanelWidth(newW)
    }
    const onUp = () => {
      setDragging(false)
      dragRef.current = null
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [dragging, setPanelWidth])

  return (
    <>
      {open && (
        <div className={`divider ${dragging ? 'dragging' : ''}`} onMouseDown={onMouseDown} />
      )}
      <div
        className="side-panel"
        style={{
          width: open ? panelWidth : 0,
          minWidth: open ? panelWidth : 0,
          maxWidth: open ? panelWidth : 0,
          borderLeft: open ? '1px solid var(--border)' : 'none',
        }}
      >
        {sidePanel.type === 'doc' && sidePanel.nodeId && (
          <DocEditor nodeId={sidePanel.nodeId} />
        )}
        {sidePanel.type === 'chat' && sidePanel.nodeId && (
          <ChatPanel nodeId={sidePanel.nodeId} />
        )}
        {(sidePanel.type === 'ai_image' || sidePanel.type === 'ai_video') && sidePanel.nodeId && (
          <AiImageEditor nodeId={sidePanel.nodeId} mediaMode={sidePanel.type === 'ai_video' ? 'video' : 'image'} />
        )}
      </div>
    </>
  )
}

// ═══════════════════════════════════════════
// Doc Editor
// ═══════════════════════════════════════════

type ViewMode = 'edit' | 'preview' | 'split'
type SaveStatus = 'saved' | 'saving' | 'unsaved'

export function DocEditor({ nodeId }: { nodeId: string }) {
  const [doc, setDoc] = useState<DocData | null>(null)
  const { closePanel, refresh, refreshKey } = useStore() 
  const { setNodes, setEdges } = useReactFlow()
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('preview')
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [aiLoading, setAiLoading] = useState(false)
  const [roles, setRoles] = useState<string[]>([])
  const [summary, setSummary] = useState('')
  // 🌟 提炼弹窗状态开关
  const [isExtractOpen, setIsExtractOpen] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const contentTimer = useRef<any>(null)
  const latestContentRef = useRef(content)
  const docRef = useRef(doc)
  const summaryRef = useRef(summary)
  useEffect(() => { latestContentRef.current = content }, [content])
  useEffect(() => { docRef.current = doc }, [doc])
  useEffect(() => { summaryRef.current = summary }, [summary])

  const cursorPosRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 })
  const isCreatingImageRef = useRef(false)

  const [menu, setMenu] = useState<{ x: number; y: number; selectedText?: string; source: 'edit' | 'preview' } | null>(null)

  // 🛡️ 兼容清理历史遗留的 <!--ai-summary--> 标记（支持多重嵌套剥离），确保正文始终纯净无代码标签
  const stripSummaryTag = (raw: string): { body: string; summary: string } => {
    const markerStart = '\x3c!--ai-summary--\x3e'
    const markerEnd = '\x3c!--/ai-summary--\x3e'
    let body = raw
    let extracted = ''
    while (true) {
      const sIdx = body.indexOf(markerStart)
      const eIdx = body.indexOf(markerEnd)
      if (sIdx >= 0 && eIdx > sIdx) {
        const s = body.slice(sIdx + markerStart.length, eIdx).trim()
        if (s) extracted = s
        body = body.slice(0, sIdx) + body.slice(eIdx + markerEnd.length)
        body = body.replace(/^\r?\n\r?\n/, '').replace(/^\r?\n/, '')
      } else {
        break
      }
    }
    return { body, summary: extracted }
  }

  const scheduleSave = useCallback((newContent: string) => {
    clearTimeout(contentTimer.current)
    setSaveStatus('unsaved')

    contentTimer.current = setTimeout(() => {
      const d = docRef.current
      const targetId = d?.id || nodeId
      const { body: cleanContent } = stripSummaryTag(newContent)

      setSaveStatus('saving')
      api.updateDoc(targetId, { content: cleanContent })
        .then(() => {
          setSaveStatus('saved')

          // 本地优先：有摘要用摘要，无摘要取正文前60字
          const previewText = summaryRef.current.trim() || (cleanContent.replace(/\n/g, ' ').slice(0, 60) + (cleanContent.length > 60 ? '...' : ''))

          setNodes((nds) =>
            nds.map((n) =>
              n.id === nodeId
                ? { ...n, data: { ...n.data, preview: previewText } }
                : n
            )
          )
        })
        .catch(() => setSaveStatus('unsaved'))
    }, 800)
  }, [nodeId, setNodes])

  const onContentChange = useCallback((val: string) => {
    setContent(val)
    scheduleSave(val)
  }, [scheduleSave])

  // 清理 menu
  useEffect(() => {
    const closeAll = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest('.context-menu')) {
        setMenu(null)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', closeAll)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', closeAll)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const isTa = (e.currentTarget as HTMLElement).classList.contains('doc-textarea')
    const source: 'edit' | 'preview' = isTa ? 'edit' : 'preview'
    let selectedText = window.getSelection()?.toString().trim() || undefined
    if (isTa) {
      const ta = e.currentTarget as HTMLTextAreaElement
      const s = ta.selectionStart || 0
      const end = ta.selectionEnd || 0
      cursorPosRef.current = { start: s, end }
      if (!selectedText && end > s) {
        selectedText = ta.value.slice(s, end).trim() || undefined
      }
    }
    setMenu({ x: e.clientX, y: e.clientY, selectedText, source })
  }, [])

  const handleCustomCopy = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation()
    const text = window.getSelection()?.toString()
    if (text) await writeClipboardText(text)
    setMenu(null)
  }, [])

  const createChildFromSelection = useCallback(async (text: string) => {
    setMenu(null)
    window.getSelection()?.removeAllRanges()

    let parentX = 400
    let parentY = 200
    let parentW = 250
    try {
      const canvas = await api.getCanvas()
      const parent = canvas.nodes.find((n: any) => n.id === nodeId)
      if (parent) {
        parentX = parent.x
        parentY = parent.y
        parentW = parent.width || 250
      }
    } catch {}

    const newId = 'doc-' + Date.now()
    const newX = parentX + parentW + 120
    const newY = parentY + Math.random() * 80 - 40

    const snippet = text.slice(0, 5).replace(/\n/g, ' ')
    const nodeTitle = '片段：' + snippet + (text.length > 15 ? '...' : '')

    await api.createNode({
      id: newId,
      type: 'document',
      x: newX,
      y: newY,
      width: 250,
      height: 100,
      title: nodeTitle,
      data: '{}',  
      collapsed: false,
      group_id: '',
    })

    await api.createDoc({
      node_id: newId,
      title: nodeTitle,
      content: text,
      html: '',
    })

    const edgeId = `e-${nodeId}-${newId}-${Date.now()}`
    await api.createEdge({
      id: edgeId,
      source: nodeId,
      target: newId,
      type: 'inherit',
      note: '从正文片段创建',
    })

    refresh()
  }, [nodeId, refresh])

  const createImageFromSelection = useCallback(async (text: string, chosenRatio?: string) => {
    if (isCreatingImageRef.current) return
    isCreatingImageRef.current = true
    try {
      setMenu(null)
      window.getSelection()?.removeAllRanges()

      const targetRatio = chosenRatio || getStoredRatio()
      const ratioCfg = getRatioConfig(targetRatio)

      let parentX = 400
      let parentY = 200
      let parentW = 250
      let canvasNodes: any[] = []
      try {
        const canvas = await api.getCanvas()
        canvasNodes = canvas.nodes || []
        const parent = canvasNodes.find((n: any) => n.id === nodeId)
        if (parent) {
          parentX = parent.x
          parentY = parent.y
          parentW = parent.width || 250
        }
      } catch {}

      const newId = 'ai_img-' + Date.now()
      const { x: newX, y: newY } = findFreeCanvasSlot(
        canvasNodes,
        parentX + parentW + 120,
        parentY,
        ratioCfg.nodeWidth,
        ratioCfg.nodeHeight,
      )

      const snippet = text.slice(0, 6).replace(/\n/g, ' ')
      const nodeTitle = '配图：' + snippet + (text.length > 6 ? '...' : '')
      const nodeDataObj = {
        prompt: text,
        autoGen: true,
        aspect_ratio: targetRatio,
        title: nodeTitle,
      }

      setNodes((nds) => nds.concat({
        id: newId,
        type: 'ai_image',
        position: { x: newX, y: newY },
        data: nodeDataObj,
        style: { width: ratioCfg.nodeWidth, height: ratioCfg.nodeHeight },
      }))

      const edgeId = `e-${nodeId}-${newId}-${Date.now()}`
      const edgeType = 'reference'
      const edgeNote = '划选生成配图'

      setEdges((eds) => eds.concat({
        id: edgeId,
        source: nodeId,
        target: newId,
        data: { edgeType, note: edgeNote },
        style: { stroke: 'var(--edge-reference)', strokeWidth: 2 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16, height: 16,
          color: 'var(--edge-reference)',
        },
        label: edgeNote,
        labelStyle: { fill: 'var(--text-muted)', fontSize: 11, fontFamily: 'DM Mono' },
        labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.9 },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 3,
      }))

      // 注意：落库时存 autoGen: false，只有当前内存挂载节点会触发一次生成，避免刷新时重复生成
      await api.createNode({
        id: newId,
        type: 'ai_image',
        x: newX,
        y: newY,
        width: ratioCfg.nodeWidth,
        height: ratioCfg.nodeHeight,
        title: nodeTitle,
        data: JSON.stringify({ ...nodeDataObj, autoGen: false }),
        collapsed: false,
        group_id: '',
      })

      await api.createEdge({
        id: edgeId,
        source: nodeId,
        target: newId,
        type: edgeType,
        note: edgeNote,
      })
    } finally {
      setTimeout(() => { isCreatingImageRef.current = false }, 1000)
    }
  }, [nodeId, setNodes, setEdges])

  const handleCreateChildFromMenu = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation()
    let text = menu?.selectedText || window.getSelection()?.toString().trim()
    if (!text && textareaRef.current) {
      const ta = textareaRef.current
      const s = ta.selectionStart || 0
      const end = ta.selectionEnd || 0
      if (end > s) text = ta.value.slice(s, end).trim()
    }
    setMenu(null)
    if (text && text.length >= 2) {
      window.getSelection()?.removeAllRanges()
      createChildFromSelection(text)
    }
  }, [menu, createChildFromSelection])

  const handleCreateImageFromMenu = useCallback((ratio?: string) => {
    let text = menu?.selectedText || window.getSelection()?.toString().trim()
    if (!text && textareaRef.current) {
      const ta = textareaRef.current
      const s = ta.selectionStart || 0
      const end = ta.selectionEnd || 0
      if (end > s) text = ta.value.slice(s, end).trim()
    }
    setMenu(null)
    if (text && text.length >= 2) {
      window.getSelection()?.removeAllRanges()
      createImageFromSelection(text, ratio)
    }
  }, [menu, createImageFromSelection])

  const handleCustomPaste = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation()
    const ta = textareaRef.current
    if (ta) {
      ta.focus()
      try {
        const text = await readClipboardText()
        if (text) {
          const start = cursorPosRef.current.start ?? ta.selectionStart ?? 0
          const end = cursorPosRef.current.end ?? ta.selectionEnd ?? 0
          const val = latestContentRef.current
          const newText = val.slice(0, start) + text + val.slice(end)
          onContentChange(newText)
          requestAnimationFrame(() => {
            ta.focus()
            ta.setSelectionRange(start + text.length, start + text.length)
          })
        }
      } catch (err) {
        console.warn('Clipboard paste failed:', err)
      }
    }
    setMenu(null)
  }, [onContentChange])

  useEffect(() => {
    return () => {
      clearTimeout(contentTimer.current)
      // 组件卸载时串行 flush 未保存纯净正文（不向正文拼接任何 <!--ai-summary--> 标签）
      const d = docRef.current
      const c = latestContentRef.current
      const s = summaryRef.current
      if (d && c) {
        const { body: cleanContent } = stripSummaryTag(c)
        api.updateDoc(d.id || nodeId, { content: cleanContent })
          .then(() => {
            const previewText = s.trim() || (cleanContent.replace(/\n/g, ' ').slice(0, 60) + (cleanContent.length > 60 ? '...' : ''))
            setNodes((nds) =>
              nds.map((n) =>
                n.id === nodeId
                  ? { ...n, data: { ...n.data, preview: previewText } }
                  : n
              )
            )
          })
          .catch(() => {})
      }
    }
  }, [nodeId, setNodes])

  useEffect(() => {
    setSummary('')
    api.getDoc(nodeId).then((d) => {
      if (d) {
        setDoc(d)
        setTitle(d.title || '')
        const { body, summary: s } = stripSummaryTag(d.content || '')
        setContent(body)
        if (s) setSummary(s)
        setSaveStatus('saved')
      }
    })
    setViewMode('preview')
  }, [nodeId])

  useEffect(() => {
    if (!refreshKey || saveStatus !== 'saved') return
    api.getDoc(nodeId).then((d) => {
      if (d) {
        setDoc(d)
        setTitle(d.title || '')
        const { body, summary: s } = stripSummaryTag(d.content || '')
        setContent(body)
        if (s) setSummary(s)
      }
    }).catch(() => {})
  }, [refreshKey, nodeId, saveStatus])

  useEffect(() => {
    api.getCanvas().then((canvas) => {
      const node = canvas.nodes.find((n: any) => n.id === nodeId)
      if (node) {
        try {
          const data = JSON.parse(node.data || '{}')
          setRoles(data.roles || [])
          if (data.summary) setSummary(data.summary)
        } catch { setRoles([]) }
      }
    })
  }, [nodeId, refreshKey])

  const commitTitle = useCallback((newTitle: string) => {
    if (!newTitle.trim()) return

    setNodes((nds) =>
      nds.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              title: newTitle,
              data: {
                ...(n.data || {}),
                title: newTitle,
              },
            }
          : n
      )
    )

    api.updateNode(nodeId, { title: newTitle }).catch(() => {})
    if (doc) api.updateDoc(doc.id || nodeId, { title: newTitle }).catch(() => {})
  }, [nodeId, doc, setNodes])

  const switchMode = useCallback((mode: ViewMode) => {
    setViewMode(mode)
    if (mode === 'edit' || mode === 'split') {
      setTimeout(() => {
        const ta = textareaRef.current
        if (ta) {
          ta.focus()
          const len = ta.value.length
          ta.setSelectionRange(len, len)
        }
      }, 30)
    }
  }, [])

  const toggleWrap = useCallback((marker: string) => {
    const ta = textareaRef.current
    if (!ta) return
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const selected = content.slice(start, end)
    const mLen = marker.length
    const beforeStart = Math.max(0, start - mLen)
    const afterEnd = Math.min(content.length, end + mLen)
    if (content.slice(beforeStart, start) === marker && content.slice(end, afterEnd) === marker) {
      const newText = content.slice(0, beforeStart) + selected + content.slice(afterEnd)
      setContent(newText)
      scheduleSave(newText)
      requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(beforeStart, beforeStart + selected.length) })
    } else {
      const newText = content.slice(0, start) + marker + selected + marker + content.slice(end)
      setContent(newText)
      scheduleSave(newText)
      requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(start + mLen, start + mLen + selected.length) })
    }
  }, [content, scheduleSave])

  const toggleLinePrefix = useCallback((prefix: string) => {
    const ta = textareaRef.current
    if (!ta) return
    const start = ta.selectionStart
    const lineStart = content.lastIndexOf('\n', start - 1) + 1
    const lineEnd = content.indexOf('\n', start)
    const line = content.slice(lineStart, lineEnd === -1 ? content.length : lineEnd)
    let newText: string
    let newCursor: number
    if (line.startsWith(prefix)) {
      newText = content.slice(0, lineStart) + line.slice(prefix.length) + content.slice(lineEnd === -1 ? content.length : lineEnd)
      newCursor = start - prefix.length
    } else {
      const otherPrefixes = ['## ', '# ']
      let replaced = false
      for (const op of otherPrefixes) {
        if (op !== prefix && line.startsWith(op)) {
          newText = content.slice(0, lineStart) + prefix + line.slice(op.length) + content.slice(lineEnd === -1 ? content.length : lineEnd)
          newCursor = start - op.length + prefix.length
          replaced = true
          break
        }
      }
      if (!replaced) {
        newText = content.slice(0, lineStart) + prefix + line + content.slice(lineEnd === -1 ? content.length : lineEnd)
        newCursor = start + prefix.length
      }
    }
    setContent(newText!)
    scheduleSave(newText!)
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(Math.max(0, newCursor!), Math.max(0, newCursor!)) })
  }, [content, scheduleSave])

  const toggleDivider = useCallback(() => {
    const ta = textareaRef.current
    if (!ta) return
    const start = ta.selectionStart
    const lineStart = content.lastIndexOf('\n', start - 1) + 1
    const lineEnd = content.indexOf('\n', start)
    const line = content.slice(lineStart, lineEnd === -1 ? content.length : lineEnd)
    if (line.trim() === '---') {
      const newEnd = lineEnd === -1 ? content.length : lineEnd
      const newText = content.slice(0, lineStart) + content.slice(newEnd + 1)
      setContent(newText)
      scheduleSave(newText)
    } else {
      const newText = content.slice(0, start) + '\n---\n' + content.slice(start)
      setContent(newText)
      scheduleSave(newText)
    }
  }, [content, scheduleSave])

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'b') { e.preventDefault(); toggleWrap('**'); return }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      clearTimeout(contentTimer.current)
      if (doc) {
        setSaveStatus('saving')
        const { body: cleanContent } = stripSummaryTag(content)
        api.updateDoc(doc.id || nodeId, { content: cleanContent }).then(() => setSaveStatus('saved')).catch(() => setSaveStatus('unsaved'))
      }
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const ta = textareaRef.current
      if (ta) {
        const start = ta.selectionStart
        const newText = content.slice(0, start) + '  ' + content.slice(start)
        setContent(newText)
        scheduleSave(newText)
        requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(start + 2, start + 2) })
      }
    }
  }, [content, doc, toggleWrap, scheduleSave])

  const doAISummary = useCallback(async () => {
    const { body: cleanBody } = stripSummaryTag(content)
    if (!cleanBody.trim() || aiLoading) return
    if (cleanBody !== content) {
      setContent(cleanBody)
      latestContentRef.current = cleanBody
    }
    setAiLoading(true)
    try {
      const resp = await api.aiSummary(nodeId, { content: cleanBody, title })
      if (resp.summary) {
        setSummary(resp.summary)
        const nextTitle = resp.title?.trim() || ''
        if (nextTitle) {
          setTitle(nextTitle)
          if (docRef.current) {
            setDoc({ ...docRef.current, title: nextTitle })
          }
        }

        // 即时刷新画布节点：更新书面提要 preview / summary，若为新文档则同步更新自动生成的标题
        setNodes((nds) =>
          nds.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  ...(nextTitle ? { title: nextTitle } : {}),
                  data: {
                    ...(n.data || {}),
                    ...(nextTitle ? { title: nextTitle } : {}),
                    summary: resp.summary,
                    preview: resp.summary,
                  },
                }
              : n
          )
        )
      }
    } catch (err: any) {
      alert('AI 摘要失败：' + err.message)
    }
    setAiLoading(false)
  }, [nodeId, content, title, aiLoading, setNodes])

  // 🌟 重构提炼功能：由弹窗回调临时触发词传入，保持功能不变，不保存落库
  const doExtractRoles = useCallback(async (ruleText: string) => {
    if (!content.trim() || aiLoading) return
    setAiLoading(true)
    try {
      const resp = await api.aiExtractRoles(nodeId, ruleText)
      
      const canvas = await api.getCanvas()
      const parentNode = canvas.nodes.find((n: any) => n.id === nodeId)
      
      const parentX = parentNode ? parentNode.x : 400
      const parentY = parentNode ? parentNode.y : 200
      const parentW = parentNode ? parentNode.width || 250 : 250

      const gapX = 160
      const gapY = 140
      const nodeWidth = 250

      const tasks: Array<{ type: 'role' | 'scene'; name: string; status: string; bio: string; x: number; y: number }> = []

      if (resp.roles && resp.roles.length > 0) {
        resp.roles.forEach((item: any, index) => {
          const entityName = typeof item === 'string' ? item : (item?.name || '未知角色');
          const entityStatus = typeof item === 'string' ? '' : (item?.status || '');
          const entityBio = typeof item === 'string' ? '暂无小传' : (item?.bio || '暂无详细设定');

          tasks.push({
            type: 'role',
            name: entityName,
            status: entityStatus,
            bio: entityBio,
            x: parentX + parentW + gapX,
            y: parentY + index * gapY,
          })
        })
      }

      if (resp.scenes && resp.scenes.length > 0) {
        resp.scenes.forEach((item: any, index) => {
          tasks.push({
            type: 'scene',
            name: item?.name || '未知设定',
            status: '',
            bio: item?.bio || '暂无详细描述',
            x: parentX + parentW + gapX + nodeWidth + gapX,
            y: parentY + index * gapY,
          })
        })
      }

      let counter = 0
      for (const task of tasks) {
        counter++
        const newId = `entity-doc-${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 6)}`
        
        let fullTitle = '';
        if (task.type === 'role') {
          const statusText = task.status ? task.status.trim() : '角色';
          fullTitle = `${statusText} · ${task.name}`;
        } else {
          fullTitle = `设定 · ${task.name}`;
        }

        await api.createNode({
          id: newId,
          type: 'document',
          x: task.x,
          y: task.y,
          width: nodeWidth,
          height: 110,
          title: fullTitle,
          data: '{}',
          collapsed: false,
          group_id: '',
        })

        await api.createDoc({
          node_id: newId,
          title: fullTitle,
          content: `### ${task.name}\n\n${task.bio}`,
          html: '',
        })

        const edgeId = `edge-entity-${Date.now()}-${counter}`
        await api.createEdge({
          id: edgeId,
          source: nodeId,
          target: newId,
          type: 'inherit',
          note: task.type === 'role' ? '提炼角色' : '提炼设定',
        })
      }

      if (resp.roles) {
        setRoles(resp.roles.map(r => r.name))
      }

      refresh()
    } catch (err: any) {
      alert('智能世界观设定生成失败：' + err.message)
    }
    setAiLoading(false)
  }, [nodeId, content, aiLoading, refresh])


  const charCount = content.length
  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0
  const cjkCount = (content.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length

  return (
    <>
      <div className="panel-header">
        <span className="node-icon-badge doc" style={{ flexShrink: 0 }}>
          <FileText size={12} />
        </span>
        <input
          className="panel-title-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => commitTitle(title)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTitle(title) } }}
          placeholder="未命名文档..."
        />
        <div className="panel-header-actions">
          <span className={`save-status ${saveStatus}`}>
            {saveStatus === 'saved' && '已保存'}
            {saveStatus === 'saving' && '保存中'}
            {saveStatus === 'unsaved' && '未保存'}
          </span>
          <button className="panel-close" onClick={closePanel} title="关闭面板">×</button>
        </div>
      </div>

      <div className="doc-editor">
        <div className="doc-toolbar">
          <div className="doc-toolbar-group">
            <button
              className={`doc-tool-btn mode ${viewMode === 'preview' ? 'active' : ''}`}
              onClick={() => switchMode('preview')}
            >
              阅读
            </button>
            <button
              className={`doc-tool-btn mode ${viewMode === 'edit' ? 'active' : ''}`}
              onClick={() => switchMode('edit')}
            >
              编辑
            </button>
            <button
              className={`doc-tool-btn mode ${viewMode === 'split' ? 'active' : ''}`}
              onClick={() => switchMode('split')}
            >
              分屏
            </button>
          </div>

          {(viewMode === 'edit' || viewMode === 'split') && (
            <>
              <span className="doc-tool-sep" />
              <div className="doc-toolbar-group">
                <button className="doc-tool-btn" title="加粗" onPointerDown={(e) => { e.preventDefault(); toggleWrap('**') }}>
                  <strong>B</strong>
                </button>
                <button className="doc-tool-btn" title="删除线" onPointerDown={(e) => { e.preventDefault(); toggleWrap('~~') }}>
                  <del>S</del>
                </button>
              </div>
              <span className="doc-tool-sep" />
              <div className="doc-toolbar-group">
                <button className="doc-tool-btn" title="一级标题" onPointerDown={(e) => { e.preventDefault(); toggleLinePrefix('# ') }}>
                  H1
                </button>
                <button className="doc-tool-btn" title="二级标题" onPointerDown={(e) => { e.preventDefault(); toggleLinePrefix('## ') }}>
                  H2
                </button>
              </div>
              <span className="doc-tool-sep" />
              <div className="doc-toolbar-group">
                <button className="doc-tool-btn" title="分隔线" onPointerDown={(e) => { e.preventDefault(); toggleDivider() }}>
                  —
                </button>
              </div>
            </>
          )}

          <span className="doc-tool-sep" />

          {/* 🌟 提炼按钮做上来：与摘要按钮并列，干净清爽 */}
          <div className="doc-toolbar-group">
            <button
              className="doc-tool-btn ai"
              title="AI 生成摘要"
              disabled={aiLoading || !content.trim()}
              onPointerDown={(e) => { e.preventDefault(); doAISummary() }}
            >
              {aiLoading ? '...' : 'AI摘要'}
            </button>
            <button
              className="doc-tool-btn ai"
              style={{ color: 'var(--accent)', marginLeft: '4px' }}
              title="呼出智能世界观设定提炼舱"
              disabled={aiLoading || !content.trim()}
              onPointerDown={(e) => { e.preventDefault(); setIsExtractOpen(true) }}
            >
              <Wand2 size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />提取设定
            </button>
          </div>
        </div>

        {roles.length > 0 && (
          <div className="doc-roles">
            {roles.map((role, i) => (
              <span key={i} className="doc-role-tag">{role}</span>
            ))}
          </div>
        )}

        {summary && (
          <div className="doc-summary">
            <div className="doc-summary-label">
              <span>内容提要</span>
              <button
                className="doc-summary-clear"
                title="清除内容提要"
                onClick={() => {
                  setSummary('')
                  const previewText = content.replace(/\n/g, ' ').slice(0, 60) + (content.length > 60 ? '...' : '')
                  setNodes((nds) =>
                    nds.map((n) =>
                      n.id === nodeId
                        ? { ...n, data: { ...(n.data || {}), summary: '', preview: previewText } }
                        : n
                    )
                  )
                  api.getCanvas().then((canvas) => {
                    const node = canvas.nodes.find((n: any) => n.id === nodeId)
                    if (node) {
                      try {
                        const data = JSON.parse(node.data || '{}')
                        delete data.summary
                        data.preview = previewText
                        api.updateNode(nodeId, { data: JSON.stringify(data) })
                      } catch {}
                    }
                  })
                }}
              >
                ×
              </button>
            </div>
            <div className="doc-summary-text">{summary}</div>
          </div>
        )}

        {/* ⚠️ 旧输入框行全量切除，消除臃肿白边 */}

        <div
          className={`doc-body ${viewMode}`}
          onClick={(e) => {
            if (e.target === e.currentTarget && (viewMode === 'edit' || viewMode === 'split')) {
              textareaRef.current?.focus()
            }
          }}
        >
          {(viewMode === 'edit' || viewMode === 'split') && (
            <textarea
              ref={textareaRef}
              autoFocus
              className="doc-textarea"
              value={content}
              onChange={(e) => onContentChange(e.target.value)}
              onKeyDown={onKeyDown}
              onContextMenu={handleContextMenu}
              onPaste={(e) => {
                const text = e.clipboardData?.getData('text')
                if (text) {
                  e.preventDefault()
                  const ta = e.currentTarget
                  const start = ta.selectionStart || 0
                  const end = ta.selectionEnd || 0
                  const val = latestContentRef.current
                  const nextVal = val.slice(0, start) + text + val.slice(end)
                  onContentChange(nextVal)
                  requestAnimationFrame(() => {
                    ta.focus()
                    ta.selectionStart = ta.selectionEnd = start + text.length
                  })
                }
              }}
              placeholder="开始写作..."
            />
          )}

          {(viewMode === 'preview' || viewMode === 'split') && (
          <div
            ref={previewRef}
            className="doc-preview md-content"
            onContextMenu={handleContextMenu}
            dangerouslySetInnerHTML={{ __html: renderMarkdown(content) }}
          />
        )}
        </div>

        <div className="doc-statusbar">
          <span>
            {cjkCount > 0
              ? `${cjkCount} 字 · ${wordCount} 词`
              : `${wordCount} 词 · ${charCount} 字符`
            }
          </span>
        </div>

        {menu && createPortal(
          (() => {
            const hasExtra = Boolean(menu.selectedText && menu.selectedText.length >= 2)
            const menuH = hasExtra ? 168 : 86
            const menuW = 150
            const pad = 12
            let top = menu.y + 2
            let left = menu.x + 4

            if (top + menuH > window.innerHeight - pad) {
              top = menu.y - menuH - 4
            }
            if (left + menuW > window.innerWidth - pad) {
              left = menu.x - menuW - 4
            }
            top = Math.max(pad, Math.min(top, window.innerHeight - menuH - pad))
            left = Math.max(pad, Math.min(left, window.innerWidth - menuW - pad))

            return (
              <div
                key={`${menu.x}_${menu.y}`}
                className="context-menu bubble-menu"
                style={{
                  position: 'fixed',
                  top: `${top}px`,
                  left: `${left}px`,
                  zIndex: 10000,
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  className="bubble-capsule-island copy"
                  onClick={handleCustomCopy}
                >
                  <ClipboardList size={15} />
                  <span>复制</span>
                </button>
                <button
                  className={`bubble-capsule-island paste ${menu.source !== 'edit' ? 'disabled' : ''}`}
                  onClick={menu.source === 'edit' ? handleCustomPaste : undefined}
                  disabled={menu.source !== 'edit'}
                  title={menu.source === 'edit' ? '粘贴' : '只读预览区域不可粘贴'}
                >
                  <ClipboardPaste size={15} />
                  <span>粘贴</span>
                </button>
                {hasExtra && (
                  <>
                    <button
                      className="bubble-capsule-island doc"
                      onClick={handleCreateChildFromMenu}
                    >
                      <FileText size={15} />
                      <span>创建子节点</span>
                    </button>
                    <AiImageGenMenuButton onGenerate={(ratio) => handleCreateImageFromMenu(ratio)} />
                  </>
                )}
              </div>
            )
          })(),
          document.body
        )}

      </div>

      {/* 🌟 独立设定提炼 Portal */}
      <ExtractModal 
        isOpen={isExtractOpen}
        onClose={() => setIsExtractOpen(false)}
        onExtract={doExtractRoles}
        loading={aiLoading}
      />
    </>
  )
}

// ═══════════════════════════════════════════
// Chat Panel — 联动无损对齐版
// ═══════════════════════════════════════════

export function ChatPanel({ nodeId }: { nodeId: string }) {
  // 🌟 核心修改 3：默认状态无损锁死为 'dynamic' 动态检索
  const [contextMode, setContextMode] = useState<'static' | 'dynamic'>('dynamic') 
  
  const [autoMode, setAutoMode] = useState(false)
  const [loopCount, setLoopCount] = useState(3)
  const [presetPrompt, setPresetPrompt] = useState('继续往下写')
  
  const [isCabinOpen, setIsCabinOpen] = useState(false)
  const [cabinSeedInput, setCabinSeedInput] = useState('')

  const [isPromptOpen, setIsPromptOpen] = useState(false)
  // 🌟 提炼弹窗状态开关
  const [isExtractOpen, setIsExtractOpen] = useState(false)

  const [conv, setConv] = useState<ConversationData | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [providers, setProviders] = useState<any[]>([])
  const [selectedProvider, setSelectedProvider] = useState('')
  const [title, setTitle] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [roles, setRoles] = useState<string[]>([])
  const [summary, setSummary] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [showXRay, setShowXRay] = useState(false) 
  const [xRayContent, setXRayContent] = useState('') 
  const msgEndRef = useRef<HTMLDivElement>(null)

  const autoModeRef = useRef(autoMode)
  const loopCountRef = useRef(loopCount)
  const presetPromptRef = useRef(presetPrompt)

  const { closePanel, refresh, theme } = useStore()
  const { setNodes, setEdges, getNode } = useReactFlow()
  
  const isFirstScrollRef = useRef(true)
  const abortControllerRef = useRef<AbortController | null>(null)

  const [menu, setMenu] = useState<{ x: number; y: number; selectedText?: string; isInput?: boolean } | null>(null)

  useEffect(() => { autoModeRef.current = autoMode }, [autoMode])
  useEffect(() => { loopCountRef.current = loopCount }, [loopCount])
  useEffect(() => { presetPromptRef.current = presetPrompt }, [presetPrompt])

  useEffect(() => {
    const closeAll = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest('.context-menu')) {
        setMenu(null)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', closeAll)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', closeAll)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const handleContextMenu = useCallback((e: React.MouseEvent, isInput: boolean = false) => {
    e.preventDefault()
    e.stopPropagation()
    let text = window.getSelection()?.toString().trim() || ''
    if (!text && isInput) {
      const activeEl = document.activeElement as HTMLTextAreaElement
      if (activeEl && activeEl.tagName === 'TEXTAREA') {
        const s = activeEl.selectionStart || 0
        const end = activeEl.selectionEnd || 0
        if (end > s) {
          text = activeEl.value.slice(s, end).trim()
        }
      }
    }
    setMenu({ x: e.clientX, y: e.clientY, selectedText: text || undefined, isInput })
  }, [])

  const handleCustomCopy = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation()
    const text = window.getSelection()?.toString()
    if (text) await writeClipboardText(text)
    setMenu(null)
  }, [])

  const handleCustomPaste = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const text = await readClipboardText()
      const activeEl = document.activeElement as HTMLTextAreaElement
      if (activeEl && activeEl.tagName === 'TEXTAREA') {
        const start = activeEl.selectionStart || 0
        const end = activeEl.selectionEnd || 0
        const val = activeEl.value
        
        if (activeEl.classList.contains('chat-input')) {
          setInput(val.slice(0, start) + text + val.slice(end))
        }
        
        requestAnimationFrame(() => {
          activeEl.focus()
          activeEl.setSelectionRange(start + text.length, start + text.length)
        })
      }
    } catch (err) { console.error('Paste failed', err) }
    setMenu(null)
  }, [input])

  const handleCreateChildFromMenu = useCallback(async () => {
    if (!menu?.selectedText) return
    const text = menu.selectedText
    setMenu(null)
    window.getSelection()?.removeAllRanges()

    let parentX = 400, parentY = 200, parentW = 250
    let canvasNodes: any[] = []
    try {
      const canvas = await api.getCanvas()
      canvasNodes = canvas.nodes || []
      const parent = canvasNodes.find((n: any) => n.id === nodeId)
      if (parent) { parentX = parent.x; parentY = parent.y; parentW = parent.width || 250 }
    } catch {}

    const newId = 'doc-' + Date.now()
    const { x: newX, y: newY } = findFreeCanvasSlot(canvasNodes, parentX + parentW + 120, parentY, 250, 100)
    const snippet = text.slice(0, 5).replace(/\n/g, ' ')
    const nodeTitle = '片段：' + snippet + (text.length > 15 ? '...' : '')

    setNodes((nds) => nds.concat({
      id: newId, type: 'document', position: { x: newX, y: newY },
      data: { title: nodeTitle, collapsed: false, group_id: '' },
      style: { width: 250, height: 100 }
    }))

    api.createNode({
      id: newId, type: 'document', x: newX, y: newY,
      width: 250, height: 100, title: nodeTitle, data: '{}',
      collapsed: false, group_id: '',
    }).then(() => {
      api.createDoc({ node_id: newId, title: nodeTitle, content: text, html: '' }).catch(() => {})
    }).catch(() => {})
  }, [nodeId, menu?.selectedText, setNodes])

  const isCreatingImageRef = useRef(false)
  const handleCreateImageFromMenu = useCallback(async (chosenRatio?: string) => {
    if (isCreatingImageRef.current || !menu?.selectedText) return
    isCreatingImageRef.current = true
    try {
      const text = menu.selectedText
      setMenu(null)
      window.getSelection()?.removeAllRanges()

      const targetRatio = chosenRatio || getStoredRatio()
      const ratioCfg = getRatioConfig(targetRatio)

      let parentX = 400, parentY = 200, parentW = 250
      let canvasNodes: any[] = []
      try {
        const canvas = await api.getCanvas()
        canvasNodes = canvas.nodes || []
        const parent = canvasNodes.find((n: any) => n.id === nodeId)
        if (parent) { parentX = parent.x; parentY = parent.y; parentW = parent.width || 250 }
      } catch {}

      const newId = 'ai_img-' + Date.now()
      const { x: newX, y: newY } = findFreeCanvasSlot(
        canvasNodes,
        parentX + parentW + 120,
        parentY,
        ratioCfg.nodeWidth,
        ratioCfg.nodeHeight,
      )
      const snippet = text.slice(0, 6).replace(/\n/g, ' ')
      const nodeTitle = '配图：' + snippet + (text.length > 6 ? '...' : '')
      const nodeDataObj = {
        prompt: text,
        autoGen: true,
        aspect_ratio: targetRatio,
        title: nodeTitle,
      }

      setNodes((nds) => nds.concat({
        id: newId, type: 'ai_image', position: { x: newX, y: newY },
        data: nodeDataObj,
        style: { width: ratioCfg.nodeWidth, height: ratioCfg.nodeHeight }
      }))

      const edgeId = `e-${nodeId}-${newId}-${Date.now()}`
      const edgeType = 'reference'
      const edgeNote = '划选生成配图'

      setEdges((eds) => eds.concat({
        id: edgeId,
        source: nodeId,
        target: newId,
        data: { edgeType, note: edgeNote },
        style: { stroke: 'var(--edge-reference)', strokeWidth: 2 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16, height: 16,
          color: 'var(--edge-reference)',
        },
        label: edgeNote,
        labelStyle: { fill: 'var(--text-muted)', fontSize: 11, fontFamily: 'DM Mono' },
        labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.9 },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 3,
      }))

      // 落库时存 autoGen: false，只有当前挂载实例执行生图
      api.createNode({
        id: newId, type: 'ai_image', x: newX, y: newY,
        width: ratioCfg.nodeWidth, height: ratioCfg.nodeHeight, title: nodeTitle, data: JSON.stringify({ ...nodeDataObj, autoGen: false }),
        collapsed: false, group_id: '',
      }).then(() => {
        api.createEdge({
          id: edgeId,
          source: nodeId,
          target: newId,
          type: edgeType,
          note: edgeNote,
        }).catch(() => {})
      }).catch(() => {})
    } finally {
      setTimeout(() => { isCreatingImageRef.current = false }, 1000)
    }
  }, [nodeId, menu?.selectedText, setNodes, setEdges])

  useEffect(() => {
    let alive = true

    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }

    setLoading(false)
    isFirstScrollRef.current = true

    const localNode = getNode(nodeId)
    if (localNode) {
      const data = (localNode.data || {}) as any
      setTitle(data.title || (localNode as any).title || '新对话')
      setRoles(data.roles || [])
      setSummary(data.summary || '')
    } else {
      setTitle('新对话')
      setRoles([])
      setSummary('')
    }

    api.getCanvas().then((canvas) => {
      if (!alive) return

      const node = canvas.nodes.find((n: any) => n.id === nodeId)
      if (node) {
        setTitle(node.title || '新对话')

        try {
          const data = JSON.parse(node.data || '{}')
          setRoles(data.roles || [])
          setSummary(data.summary || '')
        } catch {
          setRoles([])
          setSummary('')
        }
      }
    }).catch(() => {})

    api.getConversation(nodeId).then((c) => {
      if (!alive) return

      if (c) {
        setConv(c)
        try {
          setMessages(JSON.parse(c.messages || '[]'))
        } catch {
          setMessages([])
        }
        setSelectedProvider(c.provider_id || '')
        setContextMode((c.context_mode as 'static' | 'dynamic') || 'dynamic') // 保持数据态一致
        setSystemPrompt(c.system_prompt || '')
      } else {
        setConv(null)
        setMessages([])
        setSelectedProvider('')
        setSystemPrompt('')
      }
    }).catch(() => {
      if (!alive) return
      setConv(null)
      setMessages([])
    })

    api.getProviders()
      .then((list) => {
        if (alive) setProviders(list)
      })
      .catch(() => {})

    return () => {
      alive = false
    }
  }, [nodeId, getNode])

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
    }
  }, [])

  useEffect(() => {
    if (messages.length > 0 && msgEndRef.current) {
      if (isFirstScrollRef.current) {
        msgEndRef.current.scrollIntoView({ behavior: 'auto' }) 
        isFirstScrollRef.current = false 
      } else {
        msgEndRef.current.scrollIntoView({ behavior: 'smooth' }) 
      }
    }
  }, [messages])

  const commitTitle = useCallback((rawTitle: string) => {
    const newTitle = rawTitle.trim()
    if (!newTitle) return

    setTitle(newTitle)

    setNodes((nds) =>
      nds.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              title: newTitle,
              data: {
                ...(n.data || {}),
                title: newTitle,
              },
            }
          : n
      )
    )

    api.getCanvas()
      .then((canvas) => {
        const node = canvas.nodes.find((n: any) => n.id === nodeId)
        const oldData = readNodeData(node?.data)

        return api.updateNode(nodeId, {
          title: newTitle,
          data: JSON.stringify({
            ...oldData,
            title: newTitle,
          }),
        })
      })
      .catch(() => {
        api.updateNode(nodeId, { title: newTitle }).catch(() => {})
      })

    api.updateConversation(nodeId, { title: newTitle }).catch(() => {})
  }, [nodeId, setNodes])

  const commitSystemPrompt = useCallback((val: string) => {
    setSystemPrompt(val)
    api.updateConversation(nodeId, { system_prompt: val })
  }, [nodeId])

  const commitProvider = useCallback((pid: string) => {
    setSelectedProvider(pid)
    api.updateConversation(nodeId, { provider_id: pid })
  }, [nodeId])

  const [xRayLoading, setXRayLoading] = useState(false) 

  const handleRefreshXRay = async () => {
    setXRayLoading(true)
    setXRayContent('正在读取画布拓扑，现场拼装 XML 数据中...')
    try {
      const res = await api.previewContext(nodeId, input, contextMode)
      setXRayContent(res.xml || '（空）当前连线或检索条件下，没有命中任何文本设定。')
    } catch (err: any) {
      setXRayContent(`透视失败: ${err.message}`)
    }
    setXRayLoading(false)
  }

  const toggleXRay = () => {
    if (showXRay) {
      setShowXRay(false)
    } else {
      setShowXRay(true)
      setXRayLoading(true)
      api.previewContext(nodeId, input, contextMode)
        .then(res => setXRayContent(res.xml || '（空）当前连线或检索条件下，没有命中任何文本设定。'))
        .catch(err => setXRayContent(`透视失败: ${err.message}`))
        .finally(() => setXRayLoading(false))
    }
  }

  const send = async (overrideMsg?: string) => {
    const targetMsg = overrideMsg !== undefined ? overrideMsg : input.trim()
    if (!targetMsg || loading) return
    if (overrideMsg === undefined) setInput('')
    
    const activeNodeId = nodeId 
    setMessages(prev => [...prev, { role: 'user', content: targetMsg }])
    setLoading(true)

    if (abortControllerRef.current) abortControllerRef.current.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const resp = await api.chat(nodeId, targetMsg, contextMode, controller.signal) 
      if (!resp.ok) {
        if (nodeId === activeNodeId) {
          setMessages(prev => [...prev, { role: 'system', content: `错误: ${resp.status}` }])
          setLoading(false)
        }
        setAutoMode(false)
        return
      }
      
      const reader = resp.body!.getReader()
      const decoder = new TextDecoder()
      let assistantContent = ''
      if (nodeId === activeNodeId) setMessages(prev => [...prev, { role: 'assistant', content: '' }])

      let buffer = ''
      while (true) {
        if (controller.signal.aborted || nodeId !== activeNodeId) break
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() || ''

        for (const evt of events) {
          const line = evt.split('\n').find((l) => l.startsWith('data: '))
          if (!line) continue
          const raw = line.slice(6)
          try { assistantContent += JSON.parse(raw) } catch { assistantContent += raw }
        }

        if (nodeId === activeNodeId) {
          setMessages(prev => {
            const updated = [...prev]
            if (updated.length > 0 && updated[updated.length - 1].role === 'assistant') {
              updated[updated.length - 1] = { role: 'assistant', content: assistantContent }
            }
            return updated
          })
        }
      }

      if (!controller.signal.aborted && nodeId === activeNodeId) {
        const previewText = assistantContent.slice(0, 60) + (assistantContent.length > 60 ? '...' : '')
        let oldData = {}
        setNodes((nds) =>
          nds.map((n) => {
            if (n.id === activeNodeId) {
              oldData = n.data || {} 
              return { ...n, data: { ...n.data, preview: previewText } }
            }
            return n
          })
        )

        await api.updateNode(activeNodeId, { data: JSON.stringify({ ...oldData, preview: previewText }) }).catch(() => {})

        if (autoModeRef.current) {
          const realNextCount = loopCountRef.current - 1
          loopCountRef.current = realNextCount
          setLoopCount(realNextCount)
          
          if (realNextCount <= 0) {
            autoModeRef.current = false
            setAutoMode(false)
            console.log('[挂机舱] 任务完美完成，安全熄火。')
          } else {
            setTimeout(() => {
              if (nodeId === activeNodeId && autoModeRef.current) send(presetPromptRef.current)
            }, 1200) 
          }
        }
      }

    } catch (err: any) {
      if (nodeId === activeNodeId) setMessages(prev => [...prev, { role: 'system', content: err.message }])
      setAutoMode(false) 
    }
    if (nodeId === activeNodeId) setLoading(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  const insertMessageAsNode = useCallback(async (msg: ChatMessage, index: number) => {
    const canvas = await api.getCanvas()
    const parent = canvas.nodes.find((n: any) => n.id === nodeId)
    const px = parent?.x || 400
    const py = parent?.y || 200
    const pw = parent?.width || 250

    const newId = 'chat-' + Date.now()
    const newX = px + pw + 120
    const newY = py + (index * 30)

    const snippet = msg.content.slice(0, 5).replace(/\n/g, ' ')
    const nodeTitle = (msg.role === 'user' ? '问：' : '答：') + snippet + (msg.content.length > 5 ? '...' : '')

    await api.createNode({
      id: newId, type: 'document', x: newX, y: newY, width: 250, height: 100, title: nodeTitle, data: '{}', collapsed: false, group_id: '',
    })
    await api.createDoc({
      node_id: newId, title: nodeTitle, content: msg.content, html: '',
    })
    await api.createEdge({
      id: `e-${nodeId}-${newId}-${Date.now()}`, source: nodeId, target: newId, type: 'inherit', note: '从对话提取',
    })
    refresh()
  }, [nodeId, refresh])

  // 🌟 重构提炼功能：接收临时规则，保持功能不变，不保存落库
  const doExtractRoles = useCallback(async (ruleText: string) => {
    if (messages.length === 0 || aiLoading) return
    setAiLoading(true)
    try {
      const resp = await api.aiExtractRoles(nodeId, ruleText)
      
      const canvas = await api.getCanvas()
      const parentNode = canvas.nodes.find((n: any) => n.id === nodeId)
      
      const parentX = parentNode ? parentNode.x : 400
      const parentY = parentNode ? parentNode.y : 200
      const parentX_offset = parentNode ? parentNode.width || 250 : 250

      const gapX = 160
      const gapY = 140
      const nodeWidth = 250

      const tasks: Array<{ type: 'role' | 'scene'; name: string; status: string; bio: string; x: number; y: number }> = []

      if (resp.roles && resp.roles.length > 0) {
        resp.roles.forEach((item: any, index) => {
          const entityName = typeof item === 'string' ? item : (item?.name || '未知角色');
          const entityStatus = typeof item === 'string' ? '' : (item?.status || '');
          const entityBio = typeof item === 'string' ? '暂无详细描述' : (item?.bio || '暂无详细设定');

          tasks.push({
            type: 'role', name: entityName, status: entityStatus, bio: entityBio,
            x: parentX + parentX_offset + gapX, y: parentY + index * gapY,
          })
        })
      }

      if (resp.scenes && resp.scenes.length > 0) {
        resp.scenes.forEach((item: any, index) => {
          tasks.push({
            type: 'scene', name: item?.name || '未知设定', status: '', bio: item?.bio || '暂无详细描述',
            x: parentX + parentX_offset + gapX + nodeWidth + gapX, y: parentY + index * gapY,
          })
        })
      }

      let counter = 0
      for (const task of tasks) {
        counter++
        const newId = `entity-doc-${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 6)}`
        let fullTitle = task.type === 'role' ? `${task.status || '未知'} · ${task.name}` : `设定 · ${task.name}`

        await api.createNode({
          id: newId, type: 'document', x: task.x, y: task.y, width: nodeWidth, height: 110, title: fullTitle, data: '{}', collapsed: false, group_id: '',
        })
        await api.createDoc({
          node_id: newId, title: fullTitle, content: `### ${task.name}\n\n${task.bio}`, html: '',
        })
        await api.createEdge({
          id: `edge-entity-${Date.now()}-${counter}`, source: nodeId, target: newId, type: 'inherit', note: task.type === 'role' ? '提炼角色' : '提炼设定',
        })
      }

      if (resp.roles) setRoles(resp.roles.map(r => r.name))
      refresh()
    } catch (err: any) { alert('智能世界观设定生成失败：' + err.message) }
    setAiLoading(false)
  }, [nodeId, messages, aiLoading, refresh])

  const doSummary = useCallback(async () => {
    if (messages.length === 0 || aiLoading) return
    setAiLoading(true)
    try {
      const resp = await api.aiSummary(nodeId)
      if (resp.summary) {
        setSummary(resp.summary)
        // 🛡️ 即时本地刷新画布节点 preview → 摘要内容
        setNodes((nds) =>
          nds.map((n) =>
            n.id === nodeId
              ? { ...n, data: { ...(n.data || {}), preview: resp.summary, summary: resp.summary } }
              : n
          )
        )
        // 后台异步落库（再次点击摘要可覆盖更新）
        api.getCanvas().then((canvas) => {
          const node = canvas.nodes.find((n: any) => n.id === nodeId)
          if (node) {
            try {
              const data = JSON.parse(node.data || '{}')
              data.summary = resp.summary
              api.updateNode(nodeId, { data: JSON.stringify(data) })
            } catch {}
          }
          refresh()
        })
      }
    } catch (err: any) { alert('摘要失败：' + err.message) }
    setAiLoading(false)
  }, [nodeId, messages, aiLoading, refresh, setNodes])

  return (
    <>
      <div className="panel-header">
        <span className="node-icon-badge chat" style={{ flexShrink: 0 }}>
          <Sparkles size={12} />
        </span>
        <input
          className="panel-title-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => commitTitle(title)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTitle(title) } }}
          placeholder="对话标题..."
        />
        <button className="panel-close" onClick={closePanel} title="关闭面板">×</button>
      </div>

      <div className="chat-panel">
        <div className="chat-settings-bar">
          {/* ── 🌟 修改点 1：下拉框紧凑合流控制舱 ── */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <select
              value={selectedProvider}
              onChange={(e) => commitProvider(e.target.value)}
              style={{ width: '132px', flexShrink: 0, margin: 0 }}
            >
              <option value="">默认模型</option>
              {providers.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.model || '未设置'})
                </option>
              ))}
            </select>

            <select
              value={contextMode}
              onChange={(e) => setContextMode(e.target.value as 'static' | 'dynamic')}
              style={{ width: '124px', flexShrink: 0, margin: 0 }}
              title="切换上下文检索模式"
            >
              <option value="static">精准推演 (Y轴)</option>
              <option value="dynamic">动态检索 (语义)</option>
            </select>
          </div>

          <div style={{ flex: 1 }} />

          <button
            className={`chat-bar-btn ${autoMode ? 'active' : ''}`}
            onClick={() => {
              if (autoMode) {
                autoModeRef.current = false
                setAutoMode(false)
              } else {
                setIsCabinOpen(true)
              }
            }}
            style={{ color: autoMode ? 'var(--danger)' : 'inherit', fontWeight: autoMode ? 'bold' : 'normal' }}
          >
            {autoMode ? <><StopCircle size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />停止 ({loopCount}轮)</> : <><Zap size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />自动挂机</>}
          </button>

          <button className={`chat-bar-btn ${isPromptOpen ? 'active' : ''}`} onClick={() => setIsPromptOpen(true)}>
            提示词
          </button>
          
          <button className="chat-bar-btn" onClick={doSummary} disabled={aiLoading || messages.length === 0}>
            {aiLoading ? '...' : '摘要'}
          </button>

          {/* 🌟 核心修改 2：提炼设定并入顶部功能按钮，高对比度高亮突显 */}
          <button 
            className="chat-bar-btn" 
            style={{ color: 'var(--accent)', fontWeight: 500 }} 
            onClick={() => setIsExtractOpen(true)}
            disabled={aiLoading || messages.length === 0}
          >
            <Wand2 size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />提取设定
          </button>
        </div>

        {roles.length > 0 && (
          <div className="doc-roles">
            {roles.map((role, i) => (
              <span key={i} className="doc-role-tag">{role}</span>
            ))}
          </div>
        )}

        {/* ⚠️ 旧输入框行全量切除，释放大量高度空间 */}

        {summary && (
          <div className="doc-summary">
            <div className="doc-summary-label">
              摘要
              <button
                onClick={() => {
                  setSummary('')
                  api.getCanvas().then((canvas) => {
                    const node = canvas.nodes.find((n: any) => n.id === nodeId)
                    if (node) {
                      try {
                        const data = JSON.parse(node.data || '{}')
                        delete data.summary
                        api.updateNode(nodeId, { data: JSON.stringify(data) })
                      } catch {}
                    }
                  })
                }}
              >
                ×
              </button>
            </div>
            <div className="doc-summary-text">{summary}</div>
          </div>
        )}

        <div className="chat-messages" onContextMenu={(e) => handleContextMenu(e, false)}>
          {messages.length === 0 && <div className="chat-empty">发送消息开始对话</div>}
          {messages.map((m, i) => {
            let displayContent = m.content
            let thinkText = ""
            if (m.role === 'assistant') {
              const thinkMatch = displayContent.match(/<think>([\s\S]*?)(?:<\/think>|$)/)
              if (thinkMatch) {
                thinkText = thinkMatch[1].trim()
                displayContent = displayContent.replace(/<think>[\s\S]*?(?:<\/think>|$)/, '').trim()
              }
            }

            return (
              <div key={i} className={`chat-msg ${m.role}`}>
                <div className="chat-msg-content" style={m.role === 'user' && (theme === 'light' || theme === 'warm') ? { color: 'var(--text)', fontWeight: 500 } : {}}>
                  {thinkText && (
                    <details className="ai-thought-process" open={i === messages.length - 1} style={{ marginBottom: '8px', padding: '6px 10px', background: 'var(--surface-3)', borderLeft: '3px solid var(--primary)', borderRadius: '4px', fontSize: '12px', color: 'var(--text-muted)' }}>
                      <summary style={{ cursor: 'pointer', fontWeight: 'bold', outline: 'none' }}><Brain size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />AI 战术推演中...</summary>
                      <div style={{ marginTop: '6px', whiteSpace: 'pre-wrap', opacity: 0.8, fontFamily: 'var(--font-mono)' }}>{thinkText}</div>
                    </details>
                  )}
                  {m.role === 'assistant' ? <div className="md-content" dangerouslySetInnerHTML={{ __html: renderMarkdown(displayContent) }} /> : <>{displayContent}</>}
                </div>
                {(m.role === 'user' || m.role === 'assistant') && (
                  <div className="chat-msg-actions">
                    <button className="chat-msg-action" title="插入到画布" onClick={() => insertMessageAsNode(m, i)}>↗</button>
                  </div>
                )}
              </div>
            )
          })}
          <div ref={msgEndRef} />
        </div>

        {showXRay && (
          <div className="chat-xray-panel" style={{ margin: '0 12px 8px', padding: '10px', background: 'var(--surface-3)', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '12px', color: 'var(--text-muted)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <strong style={{ color: 'var(--text-muted)' }}><Eye size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />即将发给大模型的 XML 知识库上下文</strong>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button onClick={handleRefreshXRay} disabled={xRayLoading} style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', padding: '2px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', color: xRayLoading ? 'var(--text-muted)' : 'var(--primary)', fontWeight: 'bold' }}>
                  {xRayLoading ? <><RefreshCw size={12} style={{ marginRight: '3px', verticalAlign: 'middle' }} />拼装中...</> : <><RefreshCw size={12} style={{ marginRight: '3px', verticalAlign: 'middle' }} />刷新语义</>}
                </button>
                <button onClick={() => setShowXRay(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: '14px' }}>×</button>
              </div>
            </div>
            <textarea readOnly value={xRayContent} style={{ width: '100%', height: '160px', background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)', padding: '6px', resize: 'vertical', fontFamily: 'var(--font-mono)', fontSize: '11px', borderRadius: '4px', opacity: xRayLoading ? 0.5 : 1 }} />
          </div>
        )}

        <div className="chat-xray-bar" style={{ padding: '0 12px 4px', display: 'flex', justifyContent: 'flex-end' }}>
           <button onClick={toggleXRay} style={{ background: 'none', border: 'none', fontSize: '12px', cursor: 'pointer', color: showXRay ? 'var(--primary)' : 'var(--text-muted)' }}>
             {showXRay ? <><Eye size={12} style={{ marginRight: '3px', verticalAlign: 'middle' }} />隐藏透视</> : <><Eye size={12} style={{ marginRight: '3px', verticalAlign: 'middle' }} />预览上下文</>}
           </button>
        </div>

        <div className="chat-input-area">
          <textarea className="chat-input" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown} onContextMenu={(e) => handleContextMenu(e, true)} placeholder="输入消息... (Enter 发送)" rows={1} />
          <button className="chat-send" onClick={() => send()} disabled={loading || !input.trim()}>{loading ? '...' : '发送'}</button>
        </div>
        
        {menu && createPortal(
          (() => {
            const hasExtra = Boolean(menu.selectedText && menu.selectedText.length >= 2)
            const menuH = hasExtra ? 168 : 86
            const menuW = 150
            const pad = 12
            let top = menu.y + 2
            let left = menu.x + 4

            if (top + menuH > window.innerHeight - pad) {
              top = menu.y - menuH - 4
            }
            if (left + menuW > window.innerWidth - pad) {
              left = menu.x - menuW - 4
            }
            top = Math.max(pad, Math.min(top, window.innerHeight - menuH - pad))
            left = Math.max(pad, Math.min(left, window.innerWidth - menuW - pad))

            return (
              <div
                key={`${menu.x}_${menu.y}`}
                className="context-menu bubble-menu"
                style={{
                  position: 'fixed',
                  top: `${top}px`,
                  left: `${left}px`,
                  zIndex: 10000,
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <button
                  className="bubble-capsule-island copy"
                  onClick={handleCustomCopy}
                >
                  <ClipboardList size={15} />
                  <span>复制</span>
                </button>
                <button
                  className={`bubble-capsule-island paste ${!menu.isInput ? 'disabled' : ''}`}
                  onClick={menu.isInput ? handleCustomPaste : undefined}
                  disabled={!menu.isInput}
                  title={menu.isInput ? '粘贴' : '消息内容区域不可编辑'}
                >
                  <ClipboardPaste size={15} />
                  <span>粘贴</span>
                </button>
                {hasExtra && (
                  <>
                    <button
                      className="bubble-capsule-island doc"
                      onClick={handleCreateChildFromMenu}
                    >
                      <FileText size={15} />
                      <span>创建子节点</span>
                    </button>
                    <AiImageGenMenuButton onGenerate={(ratio) => handleCreateImageFromMenu(ratio)} />
                  </>
                )}
              </div>
            )
          })(),
          document.body
        )}

        {isCabinOpen && createPortal(
          <div 
            style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', backgroundColor: 'rgba(0, 0, 0, 0.45)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100002 }}
            onPointerDown={(e) => e.stopPropagation()}
            /* 🛡️ 核心修复：自动挂机配置舱同步换装 onMouseDown 边缘判定 */
            onMouseDown={(e) => { if (e.target === e.currentTarget) setIsCabinOpen(false); }}
          >
            <div style={{ width: '430px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: '10px', padding: '18px', boxShadow: '0 16px 40px var(--shadow)', color: 'var(--text)', display: 'flex', flexDirection: 'column', gap: '14px' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '13px', color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '5px' }}><Zap size={14} /> 自动挂机控制舱配置中心</strong>
                <button onClick={() => setIsCabinOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '20px', lineHeight: 1 }}>×</button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)', width: '85px' }}>连击轮数:</span>
                <input type="number" min={1} value={loopCount} onChange={(e) => setLoopCount(Math.max(1, parseInt(e.target.value) || 1))} style={{ width: '65px', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', padding: '4px 6px', borderRadius: '4px', fontSize: '12px' }} />
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>轮连续追问</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>后续追加触发词（自动化驱动指令）:</span>
                <textarea value={presetPrompt} onChange={(e) => setPresetPrompt(e.target.value)} placeholder="例如：继续深入推演后续情节与人物走向，保持丰富细节..." rows={2} style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', padding: '6px', fontSize: '12px', borderRadius: '4px', resize: 'none', lineHeight: '1.4' }} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', borderTop: '1px dashed var(--border)', paddingTop: '12px', marginTop: '4px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 'bold' }}>首发正常信息输入框（启动种子）:</span>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end' }}>
                  <textarea value={cabinSeedInput} onChange={(e) => setCabinSeedInput(e.target.value)} placeholder="在此输入第一轮发送的内容，点击发送后系统将进入静默无人值守连击模式..." rows={3} style={{ flex: 1, background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', padding: '8px', fontSize: '12px', borderRadius: '4px', resize: 'none', lineHeight: '1.4' }} />
                  <button onClick={() => { if (!cabinSeedInput.trim()) return; autoModeRef.current = true; setAutoMode(true); setIsCabinOpen(false); send(cabinSeedInput.trim()); setCabinSeedInput(''); }} disabled={!cabinSeedInput.trim() || loading} style={{ background: 'var(--primary)', color: 'var(--text-on-accent)', border: 'none', padding: '0 18px', borderRadius: '4px', cursor: cabinSeedInput.trim() ? 'pointer' : 'not-allowed', fontSize: '12px', fontWeight: 'bold', height: '38px', whiteSpace: 'nowrap', opacity: cabinSeedInput.trim() ? 1 : 0.6, transition: 'opacity 0.2s' }}>发送</button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

        <PromptModal 
          isOpen={isPromptOpen}
          onClose={() => setIsPromptOpen(false)}
          nodeId={nodeId}
          currentPrompt={systemPrompt}
          onSave={commitSystemPrompt}
        />

        {/* 🌟 对话详情专用独立提炼 Portal */}
        <ExtractModal 
          isOpen={isExtractOpen}
          onClose={() => setIsExtractOpen(false)}
          onExtract={doExtractRoles}
          loading={aiLoading}
        />
        
      </div>
    </>
  )
}