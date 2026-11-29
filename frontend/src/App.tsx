import React, { useEffect } from 'react'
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

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: any) {
    console.error('[Smart Alliance ErrorBoundary]', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#0c0b09',
          color: '#e4ddd0',
          padding: '24px',
          textAlign: 'center',
        }}>
          <h2 style={{ fontSize: '20px', marginBottom: '12px', color: '#c89b5e' }}>界面渲染遇到异常</h2>
          <p style={{ color: '#7a7468', marginBottom: '24px', maxWidth: '500px', fontSize: '13px' }}>
            {this.state.error?.message || '未知错误'}
          </p>
          <button
            onClick={() => {
              this.setState({ hasError: false, error: null })
              window.location.reload()
            }}
            style={{
              padding: '8px 20px',
              backgroundColor: '#c89b5e',
              border: 'none',
              borderRadius: '6px',
              color: '#ffffff',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            重新加载
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function MainApp() {
  const theme = useStore((s) => s.theme)
  const toolbarAutoHide = useStore((s) => s.toolbarAutoHide)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  return (
    <ReactFlowProvider>
      <div
        className={`app ${toolbarAutoHide ? 'toolbar-auto-hide' : ''}`}
        onContextMenu={(e) => e.preventDefault()}
      >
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

  return (
    <ErrorBoundary>
      {!token ? (
        <LoginPage />
      ) : !currentProjectId ? (
        <ReactFlowProvider>
          <ProjectList />
        </ReactFlowProvider>
      ) : (
        <MainApp />
      )}
    </ErrorBoundary>
  )
}
