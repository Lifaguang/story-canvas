import { useEffect } from 'react'
import { ReactFlowProvider } from 'reactflow'
import Canvas from './components/Canvas'
import Toolbar from './components/Toolbar'
import ContextMenu from './components/ContextMenu'
import SidePanel from './components/SidePanel'
import SettingsPanel from './components/SettingsPanel'
import SearchPanel from './components/SearchPanel'
import { useStore } from './store'
import EdgeContextMenu from './components/EdgeContextMenu'
import NodeModal from './components/NodeModal'
import LoginPage from './components/LoginPage'
import ProjectList from './components/ProjectList'

function MainApp() {
  const theme = useStore((s) => s.theme)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  return (
    <ReactFlowProvider>
      <div className="app" onContextMenu={(e) => e.preventDefault()}>
        <Toolbar />
        <div className="main-area">
          <Canvas />
          <SidePanel />
        </div>
        <ContextMenu />
        <EdgeContextMenu />
        <SettingsPanel />
        <SearchPanel />
        <NodeModal />
      </div>
    </ReactFlowProvider>
  )
}

export default function App() {
  const theme = useStore((s) => s.theme)
  const token = useStore((s) => s.token)
  const currentProjectId = useStore((s) => s.currentProjectId)

  // 确保 LoginPage 渲染时也设置了 data-theme，否则 CSS 变量失效导致白底白字
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  if (!token) return <LoginPage />
  if (!currentProjectId) return <ReactFlowProvider><ProjectList /></ReactFlowProvider>
  return <MainApp />
}
