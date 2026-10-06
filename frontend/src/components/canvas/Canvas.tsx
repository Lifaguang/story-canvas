import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  addEdge,
  Connection,
  Edge,
  Node,
  useReactFlow,
  ReactFlowProvider,
  BackgroundVariant,
  MarkerType,
} from 'reactflow'
import 'reactflow/dist/style.css'

import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'
import DocumentNode from './nodes/DocumentNode'
import ChatNode from './nodes/ChatNode'
import ImageNode from './nodes/ImageNode'
import GroupNode from './nodes/GroupNode'
import ActionNode from './nodes/ActionNode'

const nodeTypes = {
  document: DocumentNode,
  chat: ChatNode,
  image: ImageNode,
  group: GroupNode,
  action: ActionNode,
}

const edgeStyles: Record<string, React.CSSProperties> = {
  inherit: { stroke: '#3b82f6', strokeWidth: 2 },
  reference: { stroke: '#10b981', strokeWidth: 2 },
  conflict: { stroke: '#ef4444', strokeWidth: 2 },
  weak: { stroke: '#64748b', strokeWidth: 1.5, strokeDasharray: '5 5' },
}

function FlowCanvas() {
  const { currentProjectId, mode, refreshKey, setContextMenu, setEdgeMenu, openPanel } = useAppStore()
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [edges, setEdges, onEdgesChange] = useEdgesState([])
  const { screenToFlowPosition, fitView } = useReactFlow()
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 1. 加载项目画布数据
  const loadCanvas = useCallback(async () => {
    if (!currentProjectId) return
    try {
      const data = await api.getCanvas()
      const flowNodes: Node[] = (data.nodes || []).map((n) => ({
        id: n.id,
        type: n.type,
        position: { x: n.x, y: n.y },
        data: {
          title: n.title,
          data: n.data,
          collapsed: n.collapsed,
        },
        style: n.type === 'group' ? { width: n.width, height: n.height } : undefined,
      }))

      const flowEdges: Edge[] = (data.edges || []).map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        style: edgeStyles[e.type] || edgeStyles.inherit,
        markerEnd: { type: MarkerType.ArrowClosed, color: (edgeStyles[e.type] || edgeStyles.inherit).stroke as string },
        data: { type: e.type, note: e.note },
      }))

      setNodes(flowNodes)
      setEdges(flowEdges)
      setTimeout(() => fitView({ padding: 0.2 }), 50)
    } catch (err) {
      console.error('加载画布失败:', err)
    }
  }, [currentProjectId, setNodes, setEdges, fitView])

  useEffect(() => {
    loadCanvas()
  }, [loadCanvas, refreshKey])

  // 2. 节点拖拽松手单次批处理落库（防御型写入）
  const onNodeDragStop = useCallback(
    async (_: React.MouseEvent, node: Node, allNodes: Node[]) => {
      const dragged = allNodes.filter((n) => n.selected || n.id === node.id)
      const updates = dragged.map((n) => ({
        id: n.id,
        x: n.position.x,
        y: n.position.y,
      }))
      try {
        await api.batchUpdateNodes(updates)
      } catch (err) {
        console.error('保存节点坐标失败:', err)
      }
    },
    []
  )

  // 3. 连线创建
  const onConnect = useCallback(
    async (params: Connection) => {
      if (!params.source || !params.target) return
      try {
        const newEdge = await api.createEdge({
          source: params.source,
          target: params.target,
          type: 'inherit',
        })
        setEdges((eds) =>
          addEdge(
            {
              ...params,
              id: newEdge.id,
              style: edgeStyles.inherit,
              markerEnd: { type: MarkerType.ArrowClosed, color: edgeStyles.inherit.stroke as string },
            },
            eds
          )
        )
      } catch (err) {
        console.error('创建连线失败:', err)
      }
    },
    [setEdges]
  )

  // 4. 右键菜单
  const onPaneContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      setContextMenu({ x: e.clientX, y: e.clientY, type: 'pane' })
    },
    [setContextMenu]
  )

  const onNodeContextMenu = useCallback(
    (e: React.MouseEvent, node: Node) => {
      e.preventDefault()
      e.stopPropagation()
      setContextMenu({ x: e.clientX, y: e.clientY, type: 'node', nodeId: node.id })
    },
    [setContextMenu]
  )

  const onEdgeContextMenu = useCallback(
    (e: React.MouseEvent, edge: Edge) => {
      e.preventDefault()
      e.stopPropagation()
      setEdgeMenu({
        x: e.clientX,
        y: e.clientY,
        edgeId: edge.id,
        edgeType: (edge.data?.type as string) || 'inherit',
        note: (edge.data?.note as string) || '',
      })
    },
    [setEdgeMenu]
  )

  // 5. 拖拽文件进入画布直接建点
  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }, [])

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      if (!e.dataTransfer.files || e.dataTransfer.files.length === 0) return

      const file = e.dataTransfer.files[0]
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY })

      const formData = new FormData()
      formData.append('file', file)
      formData.append('x', String(pos.x))
      formData.append('y', String(pos.y))

      try {
        const created = await api.uploadNode(formData)
        setNodes((nds) => [
          ...nds,
          {
            id: created.id,
            type: created.type,
            position: { x: created.x, y: created.y },
            data: { title: created.title, data: created.data },
          },
        ])
      } catch (err) {
        console.error('上传建点失败:', err)
      }
    },
    [screenToFlowPosition, setNodes]
  )

  return (
    <div className="relative h-full w-full bg-canvas-bg" onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        onNodeDoubleClick={(_, node) => {
          if (node.type === 'document') openPanel('doc', node.id, node.data?.title)
          else if (node.type === 'chat') openPanel('chat', node.id, node.data?.title)
        }}
        onPaneClick={() => {
          setContextMenu(null)
          setEdgeMenu(null)
        }}
        panOnDrag={mode === 'pan'}
        selectionOnDrag={mode === 'select'}
        onlyRenderVisibleElements={true} // 🌟 视口虚拟化：只渲染可见区域内的元素
        minZoom={0.1}
        maxZoom={2.5}
        className="touch-none"
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="#30363d" />
        <Controls className="!bg-canvas-panel !border-canvas-border !rounded-xl !shadow-xl [&>button]:!border-canvas-border [&>button]:!text-canvas-text hover:[&>button]:!bg-canvas-hover" />
        <MiniMap
          nodeColor={(n) => {
            if (n.type === 'document') return '#3b82f6'
            if (n.type === 'chat') return '#a855f7'
            if (n.type === 'image') return '#10b981'
            if (n.type === 'action') return '#f59e0b'
            return '#64748b'
          }}
          className="!bg-canvas-panel/90 !border-canvas-border !rounded-xl !overflow-hidden !shadow-2xl"
        />
      </ReactFlow>
    </div>
  )
}

export default function Canvas() {
  return (
    <ReactFlowProvider>
      <FlowCanvas />
    </ReactFlowProvider>
  )
}
