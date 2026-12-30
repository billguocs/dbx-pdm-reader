import { t } from '../i18n.ts'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties } from 'react'

type Side = 'left' | 'right'
type Widths = Record<Side, number>
type Preferences = Partial<Widths>

const dividerWidth = 8
const minDiagramWidth = 300
const minimum: Widths = { left: 150, right: 190 }
const controls = {
  left: { name: t('调整模型浏览器宽度'), id: 'model-explorer' },
  right: { name: t('调整对象详情宽度'), id: 'object-inspector' },
}

function validWidth(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function readPreferences(): Preferences {
  try {
    const data = (host ? savedLayout : JSON.parse(localStorage.getItem(layoutKey) ?? '{}')) as Preferences | null
    return { left: validWidth(data?.left), right: validWidth(data?.right) }
  } catch {
    return {}
  }
}

function measureWidths(workspaceWidth: number, preferred: Preferences): Widths {
  const defaults = workspaceWidth <= 990 ? { left: 195, right: 235 } : { left: 250, right: 298 }
  const leftExtra = Math.max(0, (preferred.left ?? defaults.left) - minimum.left)
  const rightExtra = Math.max(0, (preferred.right ?? defaults.right) - minimum.right)
  const free = Math.max(0, workspaceWidth - minDiagramWidth - 2 * dividerWidth - minimum.left - minimum.right)
  const scale = Math.min(1, free / Math.max(1, leftExtra + rightExtra))
  return { left: minimum.left + Math.floor(leftExtra * scale), right: minimum.right + Math.floor(rightExtra * scale) }
}

export function usePaneWidths() {
  const workspace = useRef<HTMLElement>(null)
  const drag = useRef<{ id: number; side: Side; x: number; width: number } | null>(null)
  const [workspaceWidth, setWorkspaceWidth] = useState(0)
  const [preferred, setPreferred] = useState(readPreferences)
  const [dragging, setDragging] = useState<Side | null>(null)
  const availableWidth = workspaceWidth || window.innerWidth
  const widths = measureWidths(availableWidth, preferred)

  useLayoutEffect(() => {
    const element = workspace.current
    if (!element) return
    const measure = () => setWorkspaceWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (dragging) return
    try {
      if (host) storeLayout(preferred)
      else localStorage.setItem(layoutKey, JSON.stringify(preferred))
    } catch {
      // Resizing still works when browser storage is unavailable.
    }
  }, [preferred, dragging])

  function dividerProps(side: Side): ComponentPropsWithoutRef<'div'> {
    const { name, id } = controls[side]
    const direction = side === 'left' ? 1 : -1
    const other = side === 'left' ? 'right' : 'left'
    const max = Math.max(minimum[side], availableWidth - minDiagramWidth - 2 * dividerWidth - widths[other])

    function resize(requestedWidth: number) {
      const width = Math.min(max, Math.max(minimum[side], Math.round(requestedWidth)))
      setPreferred((current) => {
        const currentWidths = measureWidths(availableWidth, current)
        return width === currentWidths[side] ? current : { ...currentWidths, [side]: width }
      })
    }

    function finish(pointerId: number) {
      if (drag.current?.id !== pointerId) return
      drag.current = null
      setDragging(null)
    }

    return {
      className: `pane-divider ${dragging === side ? 'pane-divider-dragging' : ''}`,
      role: 'separator',
      tabIndex: 0,
      'aria-orientation': 'vertical',
      'aria-controls': id,
      'aria-label': name,
      'aria-valuemin': minimum[side],
      'aria-valuemax': max,
      'aria-valuenow': widths[side],
      'aria-valuetext': `${widths[side]} ${t('像素')}`,
      title: `${name} ${t('· 拖动或按方向键，双击恢复默认')}`,
      onPointerDown(event) {
        if (event.button !== 0 || drag.current) return
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, side, x: event.clientX, width: widths[side] }
        setDragging(side)
      },
      onPointerMove(event) {
        const start = drag.current
        if (start?.id !== event.pointerId || start.side !== side) return
        resize(start.width + direction * (event.clientX - start.x))
      },
      onPointerUp: (event) => finish(event.pointerId),
      onPointerCancel: (event) => finish(event.pointerId),
      onLostPointerCapture: (event) => finish(event.pointerId),
      onDoubleClick: () => setPreferred((current) => ({ ...current, [side]: undefined })),
      onKeyDown(event) {
        const step = event.shiftKey ? 48 : 16
        switch (event.key) {
          case 'ArrowLeft': resize(widths[side] - direction * step); break
          case 'ArrowRight': resize(widths[side] + direction * step); break
          case 'Home': resize(minimum[side]); break
          case 'End': resize(max); break
          default: return
        }
        event.preventDefault()
      },
    }
  }

  const style = {
    '--explorer-width': `${widths.left}px`,
    '--inspector-width': `${widths.right}px`,
    '--pane-divider-width': `${dividerWidth}px`,
  } as CSSProperties
  return { workspace, style, dividerProps, dragging: dragging !== null }
}
import { host, layoutKey, savedLayout, storeLayout } from '../dbx.ts'
