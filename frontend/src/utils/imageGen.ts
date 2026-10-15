export interface ImageRatioOption {
  key: string
  label: string
  ratio: string
  width: number
  height: number
  desc: string
  shortDesc: string
  nodeWidth: number
  nodeHeight: number
}

export const IMAGE_RATIO_OPTIONS: ImageRatioOption[] = [
  {
    key: '1:1',
    label: '1:1 正方',
    ratio: '1:1',
    width: 1024,
    height: 1024,
    desc: '1024×1024 · 方形插画/头像',
    shortDesc: '方形 1024²',
    nodeWidth: 280,
    nodeHeight: 280,
  },
  {
    key: '16:9',
    label: '16:9 横版',
    ratio: '16:9',
    width: 1344,
    height: 768,
    desc: '1344×768 · 横屏壁纸/电影画幅',
    shortDesc: '横屏 1344×768',
    nodeWidth: 340,
    nodeHeight: 220,
  },
  {
    key: '9:16',
    label: '9:16 竖版',
    ratio: '9:16',
    width: 768,
    height: 1344,
    desc: '768×1344 · 手机壁纸/立绘海报',
    shortDesc: '竖屏 768×1344',
    nodeWidth: 230,
    nodeHeight: 340,
  },
  {
    key: '4:3',
    label: '4:3 标准',
    ratio: '4:3',
    width: 1152,
    height: 896,
    desc: '1152×896 · 传统构图/故事插图',
    shortDesc: '标准 1152×896',
    nodeWidth: 320,
    nodeHeight: 260,
  },
  {
    key: '3:4',
    label: '3:4 肖像',
    ratio: '3:4',
    width: 896,
    height: 1152,
    desc: '896×1152 · 人物特写/半身立绘',
    shortDesc: '肖像 896×1152',
    nodeWidth: 250,
    nodeHeight: 330,
  },
  {
    key: '3:2',
    label: '3:2 相机',
    ratio: '3:2',
    width: 1248,
    height: 832,
    desc: '1248×832 · 单反相机/经典画幅',
    shortDesc: '相机 1248×832',
    nodeWidth: 330,
    nodeHeight: 235,
  },
  {
    key: '2:3',
    label: '2:3 立绘',
    ratio: '2:3',
    width: 832,
    height: 1248,
    desc: '832×1248 · 竖版画幅/全身立绘',
    shortDesc: '立绘 832×1248',
    nodeWidth: 240,
    nodeHeight: 335,
  },
]

export const DEFAULT_RATIO_KEY = '1:1'
const STORAGE_KEY = 'story_canvas_ai_image_ratio'

export function getStoredRatio(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_RATIO_KEY
  } catch {
    return DEFAULT_RATIO_KEY
  }
}

export function setStoredRatio(ratio: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, ratio)
  } catch {}
}

export function getRatioConfig(ratio: string): ImageRatioOption {
  return IMAGE_RATIO_OPTIONS.find((r) => r.key === ratio) || IMAGE_RATIO_OPTIONS[0]
}
