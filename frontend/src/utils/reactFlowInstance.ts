import type { ReactFlowInstance } from 'reactflow'

// reactflow 11 在当前 React/zustand 组合下，useReactFlow() 的视口方法可能是 noop
// （fitView 恒 false、setViewport 不生效、screenToFlowPosition 原样返回）。
// 这里保存 <ReactFlow onInit> 拿到的真实实例，供画布之外的组件（如右键菜单）使用。
let rfInstance: ReactFlowInstance | null = null

export function setReactFlowInstance(inst: ReactFlowInstance | null) {
  rfInstance = inst
}

export function getReactFlowInstance(): ReactFlowInstance | null {
  return rfInstance
}

export function toFlowPosition(position: { x: number; y: number }): { x: number; y: number } {
  return rfInstance?.screenToFlowPosition(position) ?? position
}