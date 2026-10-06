import React, { useEffect, useState } from 'react'
import { Plus, BookOpen, Trash2, Clock, Sparkles } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'
import type { ProjectData } from '../../types'

export default function ProjectList() {
  const { setCurrentProject, user, logout } = useAppStore()
  const [projects, setProjects] = useState<ProjectData[]>([])
  const [loading, setLoading] = useState(true)
  const [newProjectName, setNewProjectName] = useState('')
  const [isCreating, setIsCreating] = useState(false)

  const loadProjects = async () => {
    try {
      const list = await api.listProjects()
      setProjects(list || [])
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadProjects()
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newProjectName.trim()) return
    try {
      const created = await api.createProject({ name: newProjectName.trim() })
      setProjects([created, ...projects])
      setNewProjectName('')
      setIsCreating(false)
      setCurrentProject(created.id, created.name)
    } catch (err: any) {
      alert(`创建项目失败: ${err.message}`)
    }
  }

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (!confirm('确定要删除此剧本项目吗？对应的项目数据库将同时被清空。')) return
    try {
      await api.deleteProject(id)
      setProjects(projects.filter((p) => p.id !== id))
    } catch (err: any) {
      alert(`删除失败: ${err.message}`)
    }
  }

  return (
    <div className="min-h-screen w-screen bg-canvas-bg overflow-y-auto p-8">
      <div className="mx-auto max-w-5xl space-y-8">
        {/* 顶部标题栏 */}
        <div className="flex items-center justify-between border-b border-canvas-border pb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-600 to-purple-600 text-white shadow-md">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-canvas-text">创作项目档案库</h1>
              <p className="text-xs text-canvas-muted">物理隔离的独立剧本工作区</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-canvas-muted">{user?.username}</span>
            <button
              onClick={logout}
              className="rounded-lg border border-canvas-border px-3 py-1.5 text-xs text-canvas-muted hover:text-red-400 hover:border-red-500/30 transition"
            >
              退出
            </button>
          </div>
        </div>

        {/* 新建项目卡片与项目列表 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {/* 新建入口 */}
          <div
            onClick={() => setIsCreating(true)}
            className="group flex min-h-[160px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-canvas-border hover:border-blue-500/50 hover:bg-blue-500/5 transition p-6 text-center"
          >
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-canvas-hover text-canvas-muted group-hover:bg-blue-600 group-hover:text-white transition">
              <Plus className="h-5 w-5" />
            </div>
            <span className="text-sm font-semibold text-canvas-text group-hover:text-blue-400 transition">
              新建故事剧本
            </span>
            <span className="mt-1 text-xs text-canvas-muted">创建独立的 SQLite 数据空间</span>
          </div>

          {/* 已有项目卡片 */}
          {projects.map((proj) => (
            <div
              key={proj.id}
              onClick={() => setCurrentProject(proj.id, proj.name)}
              className="group relative flex min-h-[160px] cursor-pointer flex-col justify-between rounded-2xl border border-canvas-border bg-canvas-panel/80 p-5 shadow-lg backdrop-blur-md hover:border-blue-500/50 hover:shadow-xl hover:-translate-y-0.5 transition duration-200"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
                    <BookOpen className="h-4 w-4" />
                  </div>
                  <h3 className="truncate text-sm font-bold text-canvas-text group-hover:text-blue-400 transition">
                    {proj.name}
                  </h3>
                </div>

                <button
                  onClick={(e) => handleDelete(e, proj.id)}
                  className="rounded p-1 text-canvas-muted opacity-0 group-hover:opacity-100 hover:bg-red-500/10 hover:text-red-400 transition"
                  title="删除此项目"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 flex items-center gap-1.5 text-[11px] text-canvas-muted">
                <Clock className="h-3.5 w-3.5" />
                <span>{proj.created_at || '最近活跃'}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 新建项目浮层 */}
      {isCreating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl border border-canvas-border bg-canvas-panel p-6 shadow-2xl">
            <h3 className="text-sm font-bold text-canvas-text mb-4">创建新剧本项目</h3>
            <form onSubmit={handleCreate} className="space-y-4">
              <input
                type="text"
                autoFocus
                required
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="例如：赛博朋克大纲第二季"
                className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-xs text-canvas-text placeholder-canvas-muted focus:border-blue-500 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  className="rounded-xl px-3 py-2 text-xs text-canvas-muted hover:bg-canvas-hover transition"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-md hover:bg-blue-500 transition"
                >
                  确认创建
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
