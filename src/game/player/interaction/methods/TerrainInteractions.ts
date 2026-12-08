import { config } from '+config'
import { RockActor } from '+game/actors/RockActor'
import { CAMERA_GESTURE_START } from '+game/core/RTSCamera'
import type { Game } from '+game/Game'
import type { Renderer } from '+game/Renderer'
import type { Position } from '+game/types'
import { mix } from '+game/world/terrainNoise'
import {
    isSculptBrush,
    type TerrainBrush,
    TerrainStroke,
} from '+game/world/TerrainStroke'

import { BufferAttribute, BufferGeometry, Line, LineBasicMaterial } from 'three'

import type { ControlHints } from '../ControlHints'
import { RaycastFinder } from './lib/RaycastFinder'

const RING_POINTS = 64
type TerrainTool = TerrainBrush['tool']

export interface TerrainHeightPicker {
    armed: boolean
    onPick(height: number): void
}

export class TerrainInteractions {
    private readonly canvas: HTMLCanvasElement
    private readonly finder: RaycastFinder
    private readonly ring = new Line(
        new BufferGeometry().setAttribute(
            'position',
            new BufferAttribute(new Float32Array((RING_POINTS + 1) * 3), 3),
        ),
        new LineBasicMaterial({ color: 0xffdf8b, depthTest: false, depthWrite: false }),
    )
    private brush?: TerrainBrush
    private heightPicker?: TerrainHeightPicker
    private readonly shortcutKeys = new Set<string>()
    private shortcutPress?: Position
    private stroke?: { tool: TerrainTool; operation: TerrainStroke }
    private lastStrokePosition?: Position
    private pointer?: number
    private touchStart?: Position
    private lastDragPoint?: Position
    private pending?: PointerEvent
    private frame?: number
    private hints?: Extract<ControlHints, { mode: 'terrain' }>

    public get controlHints() {
        return this.hints
    }

    constructor(
        private readonly game: Game,
        private readonly renderer: Renderer,
        private readonly onHintsChanged?: (hints?: ControlHints) => void,
    ) {
        this.canvas = renderer.canvas
        this.finder = new RaycastFinder(game, renderer)
        this.ring.frustumCulled = false
        this.ring.renderOrder = 20
        this.ring.visible = false
    }

    public setBrush(brush?: TerrainBrush, heightPicker?: TerrainHeightPicker) {
        if (this.brush === brush && this.heightPicker === heightPicker) return
        const wasEnabled = this.brush !== undefined
        this.cancel()
        this.brush = brush
        this.heightPicker = heightPicker
        if (!brush) this.shortcutKeys.clear()
        this.updatePickerCursor()
        if (wasEnabled === (brush !== undefined)) return

        if (brush) {
            this.canvas.addEventListener('pointerdown', this.down, true)
            this.canvas.addEventListener('pointermove', this.move)
            this.canvas.addEventListener('pointerup', this.up)
            this.canvas.addEventListener('pointercancel', this.cancel)
            this.canvas.addEventListener('lostpointercapture', this.cancel)
            this.canvas.addEventListener('pointerleave', this.hideRing)
            this.canvas.addEventListener('contextmenu', this.contextMenu)
            this.canvas.addEventListener('wheel', this.hideRing)
            this.canvas.addEventListener(CAMERA_GESTURE_START, this.cancel)
            window.addEventListener('keydown', this.shortcutDown, true)
            window.addEventListener('keyup', this.shortcutUp, true)
            window.addEventListener('blur', this.blur)
            this.renderer.scene.add(this.ring)
        } else {
            this.canvas.style.removeProperty('cursor')
            this.canvas.removeEventListener('pointerdown', this.down, true)
            this.canvas.removeEventListener('pointermove', this.move)
            this.canvas.removeEventListener('pointerup', this.up)
            this.canvas.removeEventListener('pointercancel', this.cancel)
            this.canvas.removeEventListener('lostpointercapture', this.cancel)
            this.canvas.removeEventListener('pointerleave', this.hideRing)
            this.canvas.removeEventListener('contextmenu', this.contextMenu)
            this.canvas.removeEventListener('wheel', this.hideRing)
            this.canvas.removeEventListener(CAMERA_GESTURE_START, this.cancel)
            window.removeEventListener('keydown', this.shortcutDown, true)
            window.removeEventListener('keyup', this.shortcutUp, true)
            window.removeEventListener('blur', this.blur)
            this.ring.removeFromParent()
        }
    }

    public destroy() {
        this.setBrush()
        this.ring.geometry.dispose()
        this.ring.material.dispose()
    }

    private down = (event: PointerEvent) => {
        const { brush, heightPicker } = this
        if (
            !brush ||
            !event.isPrimary ||
            this.pointer !== undefined ||
            this.renderer.rtsCamera.isTouchGesturing
        )
            return
        this.shortcutPress = undefined
        const shortcut = this.hasShortcutModifier(event) && !event.shiftKey
        const tool = this.toolForPointer(brush.tool, event)
        const usesShortcut =
            shortcut && (heightPicker !== undefined || tool !== brush.tool)
        // A control-click can arrive as a secondary mouse press.
        if (
            event.button !== 0 &&
            !(usesShortcut && event.button === 2 && event.pointerType === 'mouse')
        )
            return
        const position = this.pick(event, tool)
        if (!position) return
        event.stopImmediatePropagation()
        this.setHints()
        if (usesShortcut) {
            event.preventDefault()
            this.shortcutPress = [event.clientX, event.clientY]
        }
        if (heightPicker && (heightPicker.armed || shortcut)) {
            heightPicker.onPick(this.game.world.getTile(position).height)
            return
        }
        this.canvas.setPointerCapture(event.pointerId)
        this.pointer = event.pointerId
        if (event.pointerType === 'touch') this.touchStart = position
        else this.update(event, position)
    }

    private contextMenu = (event: MouseEvent) => {
        if (!this.hasShortcutModifier(event)) return
        event.preventDefault()
        const { brush, heightPicker, shortcutPress } = this
        this.shortcutPress = undefined
        if (
            !brush ||
            event.shiftKey ||
            this.pointer !== undefined ||
            this.renderer.rtsCamera.isTouchGesturing ||
            (shortcutPress?.[0] === event.clientX && shortcutPress[1] === event.clientY)
        )
            return
        const tool = this.toolForPointer(brush.tool, event)
        if (!heightPicker && tool === brush.tool) return
        const position = this.pick(event, tool)
        if (!position) return
        this.canvas.focus({ preventScroll: true })
        this.setHints()
        if (heightPicker) {
            heightPicker.onPick(this.game.world.getTile(position).height)
        } else {
            this.applyStroke(
                new TerrainStroke(this.game.world, { ...brush, tool }, position),
                tool,
                position,
            )
        }
    }

    private hasShortcutModifier(event: MouseEvent) {
        return event.ctrlKey || event.metaKey || this.shortcutKeys.size > 0
    }

    private toolForPointer(tool: TerrainTool, event: MouseEvent): TerrainTool {
        if (event.shiftKey) return 'smooth'
        if (this.hasShortcutModifier(event)) {
            if (tool === 'raise') return 'lower'
            if (tool === 'lower') return 'raise'
        }
        return tool
    }

    private shortcutDown = (event: KeyboardEvent) => {
        if ((event.key !== 'Control' && event.key !== 'Meta') || event.repeat) return
        this.shortcutKeys.add(event.code)
        this.updatePickerCursor()
    }

    private shortcutUp = (event: KeyboardEvent) => {
        if (!this.shortcutKeys.delete(event.code)) return
        this.updatePickerCursor()
    }

    private blur = () => {
        this.shortcutKeys.clear()
        this.shortcutPress = undefined
        this.updatePickerCursor()
        this.cancel()
    }

    private updatePickerCursor() {
        if (!this.brush) return
        const picking =
            this.heightPicker && (this.heightPicker.armed || this.shortcutKeys.size > 0)
        this.canvas.style.cursor = picking ? 'copy' : 'crosshair'
    }

    private move = (event: PointerEvent) => {
        if (
            !event.isPrimary ||
            (this.pointer !== undefined && this.pointer !== event.pointerId)
        )
            return
        this.pending = event
        this.frame ??= requestAnimationFrame(() => {
            this.frame = undefined
            if (this.pending) this.update(this.pending)
            this.pending = undefined
        })
    }

    private up = (event: PointerEvent) => {
        if (event.pointerId !== this.pointer || event.buttons !== 0) return
        if (this.pending) this.update(this.pending)
        this.update(event)
        this.finish()
    }

    private cancel = () => {
        this.finish()
        this.hideRing()
    }

    private finish() {
        if (this.frame !== undefined) cancelAnimationFrame(this.frame)
        this.frame = undefined
        this.pending = undefined
        const pointer = this.pointer
        this.pointer = undefined
        this.touchStart = undefined
        this.lastDragPoint = undefined
        this.lastStrokePosition = undefined
        this.stroke = undefined
        if (pointer !== undefined && this.canvas.hasPointerCapture(pointer)) {
            this.canvas.releasePointerCapture(pointer)
        }
    }

    private pick(event: MouseEvent, tool: TerrainTool) {
        const position = this.finder.findPositionByMouseEvent(event, !isSculptBrush(tool))
        return position && this.game.world.hasTile(position) ? position : undefined
    }

    private update(event: PointerEvent, position?: Position) {
        const { brush } = this
        if (!brush) return
        const tool = this.toolForPointer(brush.tool, event)
        if (this.pointer !== undefined) {
            const { clientX, clientY } = event
            if (this.lastDragPoint?.[0] === clientX && this.lastDragPoint[1] === clientY)
                return
            this.lastDragPoint = [clientX, clientY]
        }
        position ??= this.pick(event, tool)
        if (!position || this.renderer.rtsCamera.isTouchGesturing) {
            this.stroke?.operation.breakPath()
            this.lastStrokePosition = undefined
            this.hideRing()
            return
        }
        if (this.pointer !== undefined) {
            const { world } = this.game
            if (this.stroke?.tool !== tool) {
                this.stroke = {
                    tool,
                    operation: new TerrainStroke(
                        world,
                        { ...brush, tool },
                        this.touchStart ?? position,
                        this.lastStrokePosition,
                    ),
                }
            }
            this.applyStroke(this.stroke.operation, tool, position, this.touchStart)
            this.touchStart = undefined
            this.lastStrokePosition = position
        }
        this.showRing(position, tool)
        if (
            this.pointer === undefined &&
            event.pointerType !== 'touch' &&
            !event.buttons &&
            !this.heightPicker?.armed &&
            brush.tool !== 'smooth'
        ) {
            this.setHints({
                mode: 'terrain',
                ctrl: this.heightPicker
                    ? 'pick-height'
                    : brush.tool === 'raise' || brush.tool === 'lower'
                      ? 'invert'
                      : undefined,
            })
        } else {
            this.setHints()
        }
    }

    private applyStroke(
        stroke: TerrainStroke,
        tool: TerrainTool,
        position: Position,
        touchStart?: Position,
    ) {
        const { world } = this.game
        const revision = world.tileRevision
        const protectedTiles = this.getProtectedTiles(tool)
        if (touchStart) stroke.apply(touchStart, protectedTiles)
        stroke.apply(position, protectedTiles)
        if (!this.game.loop && world.tileRevision !== revision) this.game.refreshTerrain()
    }

    private getProtectedTiles(tool: TerrainTool) {
        const [width] = this.game.world.getSize()
        const positions = this.game.getOccupiedBuildingTiles()
        for (const actor of this.game.actors) {
            const [x, y] = actor.position
            if (tool === 'water' || actor instanceof RockActor)
                positions.push([Math.round(x), Math.round(y)])
        }
        return new Set(positions.map(([x, y]) => y * width + x))
    }

    private hideRing = () => {
        this.pending = undefined
        this.ring.visible = false
        this.setHints()
    }

    private setHints(hints?: Extract<ControlHints, { mode: 'terrain' }>) {
        if (this.hints?.mode === hints?.mode && this.hints?.ctrl === hints?.ctrl) return
        this.hints = hints
        this.onHintsChanged?.(hints)
    }

    private showRing([x, y]: Position, tool: TerrainTool) {
        if (!this.brush) return
        const { world } = this.game
        const [width, height] = world.getSize()
        const scale = config.renderer.tileSize
        const radius = this.brush.size / 2
        const attribute = this.ring.geometry.getAttribute('position')
        const elevationAt = (position: Position) =>
            Math.max(
                world.getTile(position).height,
                world.getPaintedWaterLevel(position) ?? -Infinity,
            )

        for (let i = 0; i <= RING_POINTS; i++) {
            const angle = (i / RING_POINTS) * Math.PI * 2
            const px = Math.max(0, Math.min(width - 1, x + Math.cos(angle) * radius))
            const py = Math.max(0, Math.min(height - 1, y + Math.sin(angle) * radius))
            const left = Math.floor(px)
            const right = Math.ceil(px)
            const top = Math.floor(py)
            const bottom = Math.ceil(py)
            const upper = mix(
                elevationAt([left, top]),
                elevationAt([right, top]),
                px - left,
            )
            const lower = mix(
                elevationAt([left, bottom]),
                elevationAt([right, bottom]),
                px - left,
            )
            attribute.setXYZ(
                i,
                (px - width / 2) * scale,
                (mix(upper, lower, py - top) + 0.06) * scale,
                (py - height / 2) * scale,
            )
        }
        attribute.needsUpdate = true
        this.ring.material.color.setHex(
            tool === 'water' ? 0x9fe0ff : isSculptBrush(tool) ? 0xffdf8b : 0xe6f4bc,
        )
        this.ring.visible = true
    }
}
