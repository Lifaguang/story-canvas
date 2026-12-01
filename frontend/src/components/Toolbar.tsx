import { useState, useRef, useEffect } from 'react'
import {
  Download,
  FolderDown,
  Upload,
  LogOut,
  ArrowLeft,
  Search,
  Settings,
  Hand,
  MousePointer,
  PanelRight,
  AppWindow,
  BookOpen,
  Sun,
  Moon,
  Coffee,
  Pin,
  PinOff,
  ChevronDown,
  SlidersHorizontal,
} from 'lucide-react'
import { useStore, Theme } from '../store'
import { api } from '../api'
import ImportDialog from './ImportDialog'
import WindowControls, { toggleMaximizeWindow } from './WindowControls'

export default function Toolbar() {
  const {
    toggleSettings,
    toggleSearch,
    settingsOpen,
    searchOpen,
    theme,
    setTheme,
    mode,
    setMode,
    isWindowMode,
    toggleWindowMode,
    toolbarAutoHide,
    toggleToolbarAutoHide,
    fontSize,
    setFontSize,
    user,
    logout,
    currentProjectTitle,
    setCurrentProject,
  } = useStore()

  const moreMenuRef = useRef<HTMLDivElement>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)

  // ── 菜单栏自动隐藏与展开控制 ──
  const [isRevealed, setIsRevealed] = useState(!toolbarAutoHide)
  const hideTimerRef = useRef<any>(null)
  const isHoveredRef = useRef(false)

  // 当外部弹窗打开（设置/搜索/导入/更多菜单）或非自动隐藏模式时，锁定保持展开
  const isLockedOpen = !toolbarAutoHide || settingsOpen || searchOpen || importOpen || moreMenuOpen

  useEffect(() => {
    if (!moreMenuOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [moreMenuOpen])

  const showToolbar = () => {
    isHoveredRef.current = true
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    setIsRevealed(true)
  }

  const hideToolbar = (delay = 280) => {
    isHoveredRef.current = false
    if (isLockedOpen) return
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => {
      if (!isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen && !moreMenuOpen) {
        setIsRevealed(false)
      }
    }, delay)
  }

  useEffect(() => {
    if (!toolbarAutoHide) {
      setIsRevealed(true)
      return
    }

    // 开启自动隐藏时，初始给用户短暂展示 1.2 秒后平滑收起
    const initTimer = setTimeout(() => {
      if (!isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen && !moreMenuOpen) {
        setIsRevealed(false)
      }
    }, 1200)

    const handleGlobalMouseMove = (e: MouseEvent) => {
      // 鼠标光标触碰屏幕最顶端（<= 16px）立即唤出菜单栏
      if (e.clientY <= 16) {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
        setIsRevealed(true)
      } else if (e.clientY > 64 && !isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen && !moreMenuOpen) {
        if (!hideTimerRef.current) {
          hideTimerRef.current = setTimeout(() => {
            if (!isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen && !moreMenuOpen) {
              setIsRevealed(false)
            }
          }, 280)
        }
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.closest('input, textarea, [contenteditable="true"]'))) {
        return
      }
      // 快捷键 Ctrl+H 快速切换菜单栏自动隐藏/固定锁定
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h' && !e.shiftKey) {
        e.preventDefault()
        toggleToolbarAutoHide()
      }
    }

    window.addEventListener('mousemove', handleGlobalMouseMove)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      clearTimeout(initTimer)
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
      window.removeEventListener('mousemove', handleGlobalMouseMove)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [toolbarAutoHide, settingsOpen, searchOpen, importOpen, moreMenuOpen, toggleToolbarAutoHide])

  const handleExportCanvas = async () => {
    try {
      const { currentProjectId, currentProjectTitle } = useStore.getState()
      const cleanName = (currentProjectTitle || '').trim().replace(/[\\/:*?"<>|]/g, '_') || 'smart-alliance'
      const filename = `${cleanName}.json`
      const appBridge = (window as any)?.go?.main?.App
      if (appBridge?.ExportProjectToFile) {
        await appBridge.ExportProjectToFile(currentProjectId || '', filename)
        return
      }
      const data = await api.exportCanvas()
      const json = JSON.stringify(data)
      const { saveJSONFile } = await import('../utils/export')
      await saveJSONFile(json, filename)
    } catch (err) {
      console.error('导出失败:', err)
    }
  }

  const handleExportBundle = async () => {
    try {
      const { currentProjectId, currentProjectTitle } = useStore.getState()
      const appBridge = (window as any)?.go?.main?.App
      if (appBridge?.ExportAssetsBundle) {
        await appBridge.ExportAssetsBundle(currentProjectId || '', currentProjectTitle || 'smart-alliance', [])
      } else {
        await handleExportCanvas()
      }
    } catch (err) {
      console.error('导出素材包失败:', err)
    }
  }

  return (
    <>
      <ImportDialog isOpen={importOpen} onClose={() => setImportOpen(false)} />

      {/* 顶部感应触发区（当自动隐藏生效且已收起时） */}
      {toolbarAutoHide && (
        <div
          className="toolbar-hover-sensor"
          onMouseEnter={showToolbar}
        />
      )}

      {/* 极简折叠微型指示器 + 永久可见右上角窗口控制三键（即使自动隐藏收起也不会丢失窗口控制） */}
      {toolbarAutoHide && !isRevealed && !isLockedOpen && (
        <>
          <div
            className="toolbar-peek-pill"
            onMouseEnter={showToolbar}
            onClick={showToolbar}
            title="菜单栏已自动折叠，悬停或点击展开 (快捷键 Ctrl+H)"
          >
            <ChevronDown size={13} strokeWidth={2.4} />
          </div>
          <div className="floating-window-controls">
            <WindowControls />
          </div>
        </>
      )}

      <header
        className={`toolbar-topbar ${toolbarAutoHide ? 'auto-hide-mode' : ''} ${
          isRevealed || isLockedOpen ? 'revealed' : 'collapsed'
        }`}
        onMouseEnter={showToolbar}
        onMouseLeave={() => hideToolbar(280)}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) toggleMaximizeWindow()
        }}
      >
        {/* ── 左侧：项目导航与模式切换 ── */}
        <div className="toolbar-left-group">
          <button
            className="tool-btn-pill secondary"
            onClick={() => setCurrentProject(null)}
            title="返回项目列表"
          >
            <ArrowLeft size={14} />
            <span className="btn-label">项目列表</span>
          </button>

          <div className="project-badge" title={`当前创作项目：${currentProjectTitle || '创作白板'}`}>
            <BookOpen size={14} className="project-badge-icon" />
            <span className="project-badge-title">
              {currentProjectTitle || '创作白板'}
            </span>
          </div>

          <div className="segmented-control" title="画布交互模式">
            <button
              className={`segmented-item ${mode === 'pan' ? 'active' : ''}`}
              onClick={() => setMode('pan')}
              title="平移画布 (空格 / 拖拽)"
            >
              <Hand size={13} />
              <span className="seg-label">平移</span>
            </button>
            <button
              className={`segmented-item ${mode === 'select' ? 'active' : ''}`}
              onClick={() => setMode('select')}
              title="框选节点 (拖拽拉框)"
            >
              <MousePointer size={13} />
              <span className="seg-label">框选</span>
            </button>
          </div>

          <div className="segmented-control" title="编辑器展示形式">
            <button
              className={`segmented-item ${!isWindowMode ? 'active' : ''}`}
              onClick={() => isWindowMode && toggleWindowMode()}
              title="右侧侧栏编辑"
            >
              <PanelRight size={13} />
              <span className="seg-label">侧栏</span>
            </button>
            <button
              className={`segmented-item ${isWindowMode ? 'active' : ''}`}
              onClick={() => !isWindowMode && toggleWindowMode()}
              title="多窗口浮动编辑"
            >
              <AppWindow size={13} />
              <span className="seg-label">多窗口</span>
            </button>
          </div>
        </div>

        {/* ── 中间：专属无遮挡窗口拖拽留白区（双击最大化/还原） ── */}
        <div
          className="toolbar-drag-spacer"
          onDoubleClick={toggleMaximizeWindow}
          title="按住此处拖动窗口 · 双击最大化或还原"
        >
          <div className="toolbar-drag-grip" />
        </div>

        {/* ── 右侧：全局工具、自适应收纳与固定窗口三键 ── */}
        <div className="toolbar-right-group">
          <button
            className="icon-tool-btn"
            onClick={toggleSearch}
            title="快速搜索节点与内容 (Ctrl+F)"
          >
            <Search size={15} />
          </button>

          <button
            className="icon-tool-btn"
            onClick={toggleSettings}
            title="项目与 AI 模型设置"
          >
            <Settings size={15} />
          </button>

          {/* 宽屏直接展开工具组（窗口收缩时自动折叠进右侧更多菜单） */}
          <div className="toolbar-collapsible-tools">
            <button
              className="icon-tool-btn"
              onClick={handleExportCanvas}
              title="导出整板数据 (JSON)"
            >
              <Download size={15} />
            </button>

            <button
              className="icon-tool-btn"
              onClick={handleExportBundle}
              title="导出分类素材包 (文档/图片/视频/音频 + JSON)"
            >
              <FolderDown size={15} />
            </button>

            <button
              className="icon-tool-btn"
              onClick={() => setImportOpen(true)}
              title="导入整板数据"
            >
              <Upload size={15} />
            </button>

            {/* 主题切换胶囊 */}
            <div className="segmented-control theme-switcher" title="切换视觉主题">
              <button
                className={`segmented-item ${theme === 'dark' ? 'active' : ''}`}
                onClick={() => setTheme('dark' as Theme)}
                title="暗黑模式"
              >
                <Moon size={13} />
              </button>
              <button
                className={`segmented-item ${theme === 'light' ? 'active' : ''}`}
                onClick={() => setTheme('light' as Theme)}
                title="纯白明亮模式"
              >
                <Sun size={13} />
              </button>
              <button
                className={`segmented-item ${theme === 'warm' ? 'active' : ''}`}
                onClick={() => setTheme('warm' as Theme)}
                title="羊皮纸暖色模式"
              >
                <Coffee size={13} />
              </button>
            </div>

            {/* 全局字号微调 */}
            <div className="font-size-stepper" title="调整编辑器全局字号">
              <button
                className="font-step-btn"
                onClick={() => setFontSize(Math.max(12, fontSize - 1))}
                title="减小字号"
              >
                -
              </button>
              <span className="font-step-val">{fontSize}px</span>
              <button
                className="font-step-btn"
                onClick={() => setFontSize(Math.min(24, fontSize + 1))}
                title="增大字号"
              >
                +
              </button>
            </div>
          </div>

          {/* 窄窗自适应收纳菜单（窗口收缩时自动显现，承载主题/字号/导入导出） */}
          <div className="toolbar-more-wrap" ref={moreMenuRef}>
            <button
              className={`icon-tool-btn ${moreMenuOpen ? 'active' : ''}`}
              onClick={() => setMoreMenuOpen((v) => !v)}
              title="外观、字号与数据导入导出"
            >
              <SlidersHorizontal size={15} />
            </button>
            {moreMenuOpen && (
              <div className="toolbar-more-popover">
                <div className="more-popover-row">
                  <span className="more-popover-label">视觉主题</span>
                  <div className="segmented-control">
                    <button
                      className={`segmented-item ${theme === 'dark' ? 'active' : ''}`}
                      onClick={() => setTheme('dark' as Theme)}
                      title="暗黑模式"
                    >
                      <Moon size={13} />
                      <span>暗黑</span>
                    </button>
                    <button
                      className={`segmented-item ${theme === 'light' ? 'active' : ''}`}
                      onClick={() => setTheme('light' as Theme)}
                      title="纯白模式"
                    >
                      <Sun size={13} />
                      <span>纯白</span>
                    </button>
                    <button
                      className={`segmented-item ${theme === 'warm' ? 'active' : ''}`}
                      onClick={() => setTheme('warm' as Theme)}
                      title="暖色模式"
                    >
                      <Coffee size={13} />
                      <span>暖色</span>
                    </button>
                  </div>
                </div>

                <div className="more-popover-row">
                  <span className="more-popover-label">全局字号</span>
                  <div className="font-size-stepper">
                    <button
                      className="font-step-btn"
                      onClick={() => setFontSize(Math.max(12, fontSize - 1))}
                    >
                      -
                    </button>
                    <span className="font-step-val">{fontSize}px</span>
                    <button
                      className="font-step-btn"
                      onClick={() => setFontSize(Math.min(24, fontSize + 1))}
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="more-popover-divider" />

                <div className="more-popover-actions">
                  <button
                    className="more-action-btn"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      handleExportCanvas()
                    }}
                  >
                    <Download size={14} />
                    <span>导出整板 JSON</span>
                  </button>
                  <button
                    className="more-action-btn"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      handleExportBundle()
                    }}
                  >
                    <FolderDown size={14} />
                    <span>导出分类素材包</span>
                  </button>
                  <button
                    className="more-action-btn"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      setImportOpen(true)
                    }}
                  >
                    <Upload size={14} />
                    <span>导入整板数据</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 菜单栏自动隐藏 / 锁定固定切换 */}
          <button
            className={`icon-tool-btn ${toolbarAutoHide ? 'active' : ''}`}
            onClick={() => {
              toggleToolbarAutoHide()
              showToolbar()
            }}
            title={
              toolbarAutoHide
                ? '菜单栏当前为【自动隐藏】模式，点击锁定固定 (快捷键 Ctrl+H)'
                : '菜单栏当前为【固定】模式，点击开启自动隐藏 (快捷键 Ctrl+H)'
            }
            style={
              toolbarAutoHide
                ? {
                    color: 'var(--accent)',
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent-border)',
                  }
                : undefined
            }
          >
            {toolbarAutoHide ? <PinOff size={15} /> : <Pin size={15} />}
          </button>

          {/* 用户与登出 */}
          {user && (
            <button
              className="user-pill-btn"
              onClick={logout}
              title={`已登录用户：${user.username}，点击退出登录`}
            >
              <span className="user-avatar">{user.username.slice(0, 1).toUpperCase()}</span>
              <span className="user-name">{user.username}</span>
              <LogOut size={13} className="logout-icon" />
            </button>
          )}

          {/* 桌面原生级窗口控制按钮（永久锁死最右端，绝不被挤压消失） */}
          <WindowControls />
        </div>
      </header>
    </>
  )
}
