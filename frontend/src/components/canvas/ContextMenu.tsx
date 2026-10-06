import React from 'react'
import { FilePlus, MessageSquarePlus, ImagePlus, Zap, Trash2, Edit3 } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'

export default function ContextMenu() {
  const { contextMenu, setContextMenu, triggerRefresh, openPanel } = useAppStore()

  if (!contextMenu) return null

  const { x, y, type, nodeId } = contextMenu

  const handleCreate = async (nodeType: 'document' | 'chat' | 'image' | 'action') => {
    setContextMenu(null)
    try {
      const titles = {
        document: '新建剧本段落',
        chat: '新建剧情探讨',
        image: '新建分镜参考',
        action: '新建转折动作',
      }
      await api.createNode({
        type: nodeType,
        title: titles[nodeType],
        x: x - 100,
        y: y - 50,
        width: nodeType === 'image' ? 300 : 260,
        height: nodeType === 'image' ? 220 : 160,
        data: '{}',
      })
      triggerRefresh()
    } catch (err) {
      console.error(err)
    }
  }

  const handleDelete = async () => {
    if (!nodeId) return
    setContextMenu(null)
    try {
      await api.deleteNode(nodeId)
      triggerRefresh()
    } catch (err) {
      console.error(err)
    }
  }

  return (
    <div
      style={{ left: x, top: y }}
      className="fixed z-50 min-w-[160px] rounded-2xl border border-canvas-border bg-canvas-panel/95 p-1.5 shadow-2xl backdrop-blur-xl text-xs space-y-0.5"
      onClick={(e) => e.stopPropagation()}
    >
      {type === 'pane' && (
        <>
          <button
            onClick={() => handleCreate('document')}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-canvas-text hover:bg-canvas-hover hover:text-blue-400 transition"
          >
            <FilePlus className="h-3.5 w-3.5 text-blue-400" />
            <span>新建剧本文档</span>
          </button>
          <button
            onClick={() => handleCreate('chat')}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-canvas-text hover:bg-canvas-hover hover:text-purple-400 transition"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 text-purple-400" />
            <span>新建剧情探讨</span>
          </button>
          <button
            onClick={() => handleCreate('image')}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-canvas-text hover:bg-canvas-hover hover:text-emerald-400 transition"
          >
            <ImagePlus className="h-3.5 w-3.5 text-emerald-400" />
            <span>新建视觉参考</span>
          </button>
          <button
            onClick={() => handleCreate('action')}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-canvas-text hover:bg-canvas-hover hover:text-amber-400 transition"
          >
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            <span>新建转折动作</span>
          </button>
        </>
      )}

      {type === 'node' && (
        <>
          <button
            onClick={() => {
              setContextMenu(null)
              if (nodeId) openPanel('doc', nodeId)
            }}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-canvas-text hover:bg-canvas-hover hover:text-blue-400 transition"
          >
            <Edit3 className="h-3.5 w-3.5 text-blue-400" />
            <span>编辑内容</span>
          </button>
          <button
            onClick={handleDelete}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-red-400 hover:bg-red-500/10 transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>删除节点</span>
          </button>
        </>
      )}
    </div>
  )
}
