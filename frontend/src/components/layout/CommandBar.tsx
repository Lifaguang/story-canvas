import React from 'react'
import {
  MousePointer,
  Hand,
  FilePlus,
  MessageSquarePlus,
  ImagePlus,
  Search,
  Settings,
  Sparkles,
  FolderOpen,
  LogOut,
} from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'

export default function CommandBar() {
  const {
    currentProjectName,
    setCurrentProject,
    mode,
    setMode,
    setSearchOpen,
    setSettingsOpen,
    triggerRefresh,
    user,
    logout,
  } = useAppStore()

  const handleCreateNode = async (type: 'document' | 'chat' | 'image' | 'action') => {
    try {
      const titles = {
        document: '新建剧本段落',
        chat: '新建剧情探讨',
        image: '新建分镜参考',
        action: '新建转折动作',
      }
      await api.createNode({
        type,
        title: titles[type],
        x: 300 + Math.random() * 80,
        y: 200 + Math.random() * 80,
        width: type === 'image' ? 300 : 260,
        height: type === 'image' ? 220 : 160,
        data: '{}',
      })
      triggerRefresh()
    } catch (err) {
      console.error('新建节点失败:', err)
    }
  }

  return (
    <header className="absolute top-4 left-4 right-4 z-40 flex items-center justify-between rounded-2xl border border-canvas-border/80 bg-canvas-panel/80 px-4 py-2.5 shadow-2xl backdrop-blur-xl transition">
      {/* 左侧：项目切换与 Logo */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => setCurrentProject(null)}
          className="flex items-center gap-2 rounded-xl bg-canvas-hover/80 px-3 py-1.5 text-xs font-semibold text-canvas-text hover:bg-canvas-hover hover:text-blue-400 transition"
          title="返回项目列表"
        >
          <FolderOpen className="h-4 w-4 text-blue-400" />
          <span className="max-w-[160px] truncate">{currentProjectName || '剧本工作台'}</span>
        </button>

        <div className="h-4 w-[1px] bg-canvas-border" />

        {/* 模式切换 (选择 / 抓手平移) */}
        <div className="flex items-center gap-1 rounded-xl bg-canvas-bg/60 p-1 border border-canvas-border/50">
          <button
            onClick={() => setMode('pan')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              mode === 'pan'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-canvas-muted hover:text-canvas-text'
            }`}
            title="抓手拖拽画布 (快捷键: H 或空格)"
          >
            <Hand className="h-3.5 w-3.5" />
            <span>平移</span>
          </button>
          <button
            onClick={() => setMode('select')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              mode === 'select'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-canvas-muted hover:text-canvas-text'
            }`}
            title="指针框选模式 (快捷键: V)"
          >
            <MousePointer className="h-3.5 w-3.5" />
            <span>框选</span>
          </button>
        </div>
      </div>

      {/* 中间：快速新建节点胶囊 */}
      <div className="flex items-center gap-1.5 rounded-xl bg-canvas-bg/60 p-1 border border-canvas-border/50">
        <button
          onClick={() => handleCreateNode('document')}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-blue-400 hover:bg-blue-500/10 transition"
        >
          <FilePlus className="h-3.5 w-3.5" />
          <span>+ 文档</span>
        </button>
        <button
          onClick={() => handleCreateNode('chat')}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-purple-400 hover:bg-purple-500/10 transition"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          <span>+ 对话</span>
        </button>
        <button
          onClick={() => handleCreateNode('image')}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-emerald-400 hover:bg-emerald-500/10 transition"
        >
          <ImagePlus className="h-3.5 w-3.5" />
          <span>+ 图片</span>
        </button>
      </div>

      {/* 右侧：全局工具与设置 */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-2 rounded-xl bg-canvas-hover/60 px-3 py-1.5 text-xs text-canvas-muted hover:text-canvas-text hover:bg-canvas-hover transition border border-canvas-border/40"
          title="全局检索"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">搜索</span>
        </button>

        <button
          onClick={() => setSettingsOpen(true)}
          className="rounded-xl p-2 text-canvas-muted hover:bg-canvas-hover hover:text-canvas-text transition border border-canvas-border/40"
          title="设置与模型配置"
        >
          <Settings className="h-4 w-4" />
        </button>

        <div className="h-4 w-[1px] bg-canvas-border" />

        <div className="flex items-center gap-2 pl-1">
          <span className="text-xs font-medium text-canvas-muted">{user?.username || '创作者'}</span>
          <button
            onClick={logout}
            className="rounded-lg p-1.5 text-canvas-muted hover:text-red-400 hover:bg-red-500/10 transition"
            title="退出登录"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  )
}
