import React from 'react'
import { useAppStore } from './stores/appStore'
import LoginPage from './components/modals/LoginPage'
import ProjectList from './components/modals/ProjectList'
import CommandBar from './components/layout/CommandBar'
import Canvas from './components/canvas/Canvas'
import SidePanel from './components/sidepanel/SidePanel'
import ContextMenu from './components/canvas/ContextMenu'
import EdgeContextMenu from './components/canvas/EdgeContextMenu'
import ExtractModal from './components/modals/ExtractModal'
import PromptModal from './components/modals/PromptModal'
import SettingsModal from './components/modals/SettingsModal'
import SearchPanel from './components/modals/SearchPanel'

export default function App() {
  const { token, currentProjectId } = useAppStore()

  // 1. 未登录状态 -> 呈现登录/注册页
  if (!token) {
    return <LoginPage />
  }

  // 2. 已登录但未选择项目 -> 呈现项目管理档案库
  if (!currentProjectId) {
    return <ProjectList />
  }

  // 3. 项目白板工作台
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-canvas-bg font-sans">
      {/* 悬浮 HUD 顶栏 */}
      <CommandBar />

      {/* 主画布空间 */}
      <main className="h-full w-full">
        <Canvas />
      </main>

      {/* 侧边抽屉 / 独立浮窗面板 */}
      <SidePanel />

      {/* 交互右键菜单 */}
      <ContextMenu />
      <EdgeContextMenu />

      {/* 独立工具弹窗 */}
      <ExtractModal />
      <PromptModal />
      <SettingsModal />
      <SearchPanel />
    </div>
  )
}
