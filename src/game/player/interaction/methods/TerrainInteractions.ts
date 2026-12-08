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

import { RaycastFinder } from './lib/RaycastFinder'

const RING_POINTS = 64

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
    private stroke?: TerrainStroke
    private pointer?: number
    private touchStart?: Position
    private lastDragPoint?: Position
    private pending?: PointerEvent
    private frame?: number

    constructor(
        private readonly game: Game,
        private readonly renderer: Renderer,
    ) {
        this.canvas = renderer.canvas
        this.finder = new RaycastFinder(game, renderer)
        this.ring.frustumCulled = false
        this.ring.renderOrder = 20
        this.ring.visible = false
    }

    public setBrush(brush?: TerrainBrush) {
        if (this.brush === brush) return
        const wasEnabled = this.brush !== undefined
        this.cancel()
        this.brush = brush
        if (wasEnabled === (brush !== undefined)) return

        if (brush) {
            this.canvas.style.cursor = 'crosshair'
            this.canvas.addEventListener('pointerdown', this.down, true)
            this.canvas.addEventListener('pointermove', this.move)
            this.canvas.addEventListener('pointerup', this.up)
            this.canvas.addEventListener('pointercancel', this.cancel)
            this.canvas.addEventListener('lostpointercapture', this.cancel)
            this.canvas.addEventListener('pointerleave', this.hideRing)
            this.canvas.addEventListener('wheel', this.hideRing)
            this.canvas.addEventListener(CAMERA_GESTURE_START, this.cancel)
            window.addEventListener('blur', this.cancel)
            this.renderer.scene.add(this.ring)
        } else {
            this.canvas.style.removeProperty('cursor')
            this.canvas.removeEventListener('pointerdown', this.down, true)
            this.canvas.removeEventListener('pointermove', this.move)
            this.canvas.removeEventListener('pointerup', this.up)
            this.canvas.removeEventListener('pointercancel', this.cancel)
            this.canvas.removeEventListener('lostpointercapture', this.cancel)
            this.canvas.removeEventListener('pointerleave', this.hideRing)
            this.canvas.removeEventListener('wheel', this.hideRing)
            this.canvas.removeEventListener(CAMERA_GESTURE_START, this.cancel)
            window.removeEventListener('blur', this.cancel)
            this.ring.removeFromParent()
        }
    }

    public destroy() {
        this.setBrush()
        this.ring.geometry.dispose()
        this.ring.material.dispose()
    }

    private down = (event: PointerEvent) => {
        if (
            !this.brush ||
            event.button !== 0 ||
            !event.isPrimary ||
            this.pointer !== undefined ||
            this.renderer.rtsCamera.isTouchGesturing
        )
            return
        const position = this.pick(event)
        if (!position) return
        event.stopImmediatePropagation()
        this.canvas.setPointerCapture(event.pointerId)
        this.pointer = event.pointerId
        this.stroke = new TerrainStroke(this.game.world, this.brush, position)
        if (event.pointerType === 'touch') this.touchStart = position
        else this.update(event, position)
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
        if (event.pointerId !== this.pointer || event.button !== 0) return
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
        this.stroke = undefined
        if (pointer !== undefined && this.canvas.hasPointerCapture(pointer)) {
            this.canvas.releasePointerCapture(pointer)
        }
    }

    private pick(event: PointerEvent) {
        const position = this.finder.findPositionByMouseEvent(event, true)
        return position && this.game.world.hasTile(position) ? position : undefined
    }

    private update(event: PointerEvent, position?: Position) {
        if (this.stroke) {
            const { clientX, clientY } = event
            if (this.lastDragPoint?.[0] === clientX && this.lastDragPoint[1] === clientY)
                return
            this.lastDragPoint = [clientX, clientY]
        }
        position ??= this.pick(event)
        if (!position || this.renderer.rtsCamera.isTouchGesturing) {
            this.stroke?.breakPath()
            this.hideRing()
            return
        }
        if (this.stroke) {
            const { world } = this.game
            const revision = world.tileRevision
            const protectedTiles = this.getProtectedTiles()
            if (this.touchStart) {
                this.stroke.apply(this.touchStart, protectedTiles)
                this.touchStart = undefined
            }
            this.stroke.apply(position, protectedTiles)
            if (!this.game.loop && world.tileRevision !== revision)
                this.game.refreshTerrain()
        }
        this.showRing(position)
    }

    private getProtectedTiles() {
        const [width] = this.game.world.getSize()
        const positions = this.game.getOccupiedBuildingTiles()
        const tool = this.brush?.tool
        for (const actor of this.game.actors) {
            const [x, y] = actor.position
            if (tool === 'water' || actor instanceof RockActor)
                positions.push([Math.round(x), Math.round(y)])
        }
        return new Set(positions.map(([x, y]) => y * width + x))
    }

    private hideRing = () => {
        this.ring.visible = false
    }

    private showRing([x, y]: Position) {
        if (!this.brush) return
        const { world } = this.game
        const [width, height] = world.getSize()
        const scale = config.renderer.tileSize
        const radius = this.brush.size / 2
        const attribute = this.ring.geometry.getAttribute('position')
        const elevationAt = (position: Position) =>
            Math.max(
                world.getTile(position).height,
                world.getTerrainWater(position) ?? -Infinity,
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
            this.brush.tool === 'water'
                ? 0x9fe0ff
                : isSculptBrush(this.brush.tool)
                  ? 0xffdf8b
                  : 0xe6f4bc,
        )
        this.ring.visible = true
    }
}
