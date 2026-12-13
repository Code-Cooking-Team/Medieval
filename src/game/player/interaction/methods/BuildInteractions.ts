import { actorByType } from '+game/actors'
import { isConstructionType } from '+game/actors/buildings/construction/costs'
import {
    findGalleryLinks,
    galleryAngle,
    galleryHeight,
    galleryJoinKind,
    galleryLinkPieces,
    isGalleryType,
} from '+game/actors/buildings/gallery/galleryJoins'
import {
    palisadeLinkPieces,
    stakewallBlueprint,
} from '+game/actors/buildings/stakewall/StakewallBlueprint'
import { stoneWallLinkPieces } from '+game/actors/buildings/walls/wallLinkModels'
import {
    findMixedPalisadeLinks,
    findWallLinks,
    ownsWallLink,
    wallTileKey,
} from '+game/actors/buildings/walls/wallLinks'
import { isBuildingActor } from '+game/actors/helpers'
import { CAMERA_GESTURE_START } from '+game/core/RTSCamera'
import { type Game } from '+game/Game'
import { type HumanPlayer } from '+game/player/HumanPlayer'
import { type Renderer } from '+game/Renderer'
import { ActorType, type Position } from '+game/types'
import { rotationIndexToDeg } from '+helpers/math'
import { randomSeed } from '+helpers/random'
import { updateObjectPosition, updateScale } from '+helpers/three'

import { type UnsubscribeFunction } from 'emittery'
import { Mesh, MeshBasicMaterial, Object3D } from 'three'

import { RaycastFinder } from './lib/RaycastFinder'
import { snapWallLine } from './lib/snapWallLine'

interface Preview {
    root: Object3D
    seed?: number
}

const lineConnections = {
    [ActorType.Stakewall]: findWallLinks,
    [ActorType.StoneWall]: findWallLinks,
    [ActorType.Gallery]: findGalleryLinks,
    [ActorType.StoneGallery]: findGalleryLinks,
}

const supportsLinePlacement = (type?: ActorType): type is keyof typeof lineConnections =>
    type === ActorType.Stakewall ||
    type === ActorType.StoneWall ||
    type === ActorType.Gallery ||
    type === ActorType.StoneGallery

export class BuildInteractions {
    private finder: RaycastFinder
    private preview?: Preview
    private hoverPosition?: Position
    private previews = new Object3D()
    private wallPreviews: Preview[] = []
    private linkPreviews = new Object3D()
    private wallDrag?: { pointerId: number; start: Position; end: Position }
    private ignoreClick = false
    private el: HTMLCanvasElement
    private validMaterial = new MeshBasicMaterial({
        color: 0x5eff64,
        opacity: 0.5,
        transparent: true,
    })
    private invalidMaterial = new MeshBasicMaterial({
        color: 0xff0000,
        opacity: 0.5,
        transparent: true,
    })

    constructor(
        public game: Game,
        public renderer: Renderer,
        public player: HumanPlayer,
    ) {
        this.el = this.renderer.canvas
        this.finder = new RaycastFinder(game, renderer)
    }

    public rotatePlaceholder = (rotation: number) => {
        for (const preview of [this.preview, ...this.wallPreviews]) {
            if (preview) preview.root.rotation.y = rotationIndexToDeg(rotation)
        }
        if (this.wallDrag)
            this.showWallLine(snapWallLine(this.wallDrag.start, this.wallDrag.end))
        else this.updateHover(this.hoverPosition)
    }

    private subscriptions: UnsubscribeFunction[] = []

    public enable() {
        if (this.subscriptions.length) return

        if (this.player.selectedBuilding) {
            this.setPlaceholder(this.player.selectedBuilding)
        }

        this.subscriptions = [
            this.player.emitter.on('selectBuilding', ({ data }) =>
                this.setPlaceholder(data),
            ),
            this.player.emitter.on('unselectBuilding', this.removePlaceholder),
            this.player.emitter.on('rotateBuilding', ({ data }) =>
                this.rotatePlaceholder(data),
            ),
        ]

        this.el.addEventListener('click', this.handleClick)
        this.el.addEventListener('pointerdown', this.handleDown)
        this.el.addEventListener('pointermove', this.handleMove)
        this.el.addEventListener('pointerup', this.handleUp)
        this.el.addEventListener('pointercancel', this.handleCancel)
        this.el.addEventListener('lostpointercapture', this.handleCancel)
        this.el.addEventListener(CAMERA_GESTURE_START, this.cancelForCameraGesture)
        this.el.addEventListener('contextmenu', this.handleContextmenu)
        this.renderer.scene.add(this.previews)
    }

    public disable() {
        this.subscriptions.forEach((unsubscribe) => unsubscribe())
        this.subscriptions = []
        this.removePlaceholder()

        this.ignoreClick = false
        this.el.removeEventListener('click', this.handleClick)
        this.el.removeEventListener('pointerdown', this.handleDown)
        this.el.removeEventListener('pointermove', this.handleMove)
        this.el.removeEventListener('pointerup', this.handleUp)
        this.el.removeEventListener('pointercancel', this.handleCancel)
        this.el.removeEventListener('lostpointercapture', this.handleCancel)
        this.el.removeEventListener(CAMERA_GESTURE_START, this.cancelForCameraGesture)
        this.el.removeEventListener('contextmenu', this.handleContextmenu)
        this.renderer.scene.remove(this.previews)
    }

    private createPreview(type: ActorType, valid: boolean): Preview | undefined {
        const blueprint = actorByType[type].blueprint
        if (!blueprint) return

        const seed = type === ActorType.Stakewall ? randomSeed() : undefined
        const { model, promise } = blueprint.getPlaceholder(seed)
        const root = new Object3D()
        root.userData.valid = valid
        root.rotation.y = rotationIndexToDeg(this.player.selectedBuildingRotation)
        root.add(model)
        this.previews.add(root)

        void promise.then(async () => {
            model.traverse((object) => {
                if (object instanceof Mesh) {
                    object.castShadow = false
                    object.receiveShadow = false
                }
            })
            this.colorPreview(root, root.userData.valid)
            if (!supportsLinePlacement(type) || root !== this.preview?.root) return
            await stakewallBlueprint.buildingModel.ready
            if (root !== this.preview?.root) return
            if (this.wallDrag)
                this.showWallLine(snapWallLine(this.wallDrag.start, this.wallDrag.end))
            else this.updateHover(this.hoverPosition)
        })

        return { root, seed }
    }

    private colorPreview(root: Object3D, valid: boolean) {
        root.userData.valid = valid
        root.traverse((object) => {
            if (object instanceof Mesh) {
                object.material = valid ? this.validMaterial : this.invalidMaterial
            }
        })
    }

    private setPlaceholder = (type: ActorType) => {
        this.removePlaceholder()
        this.preview = this.createPreview(type, true)
        if (supportsLinePlacement(type)) this.previews.add(this.linkPreviews)
        if (this.preview) this.preview.root.visible = false
    }

    private removePlaceholder = () => {
        this.clearWallDrag()
        this.previews.clear()
        this.preview = undefined
        this.hoverPosition = undefined
    }

    private clearWallDrag() {
        const drag = this.wallDrag
        this.wallDrag = undefined
        if (drag && this.el.hasPointerCapture(drag.pointerId)) {
            this.el.releasePointerCapture(drag.pointerId)
        }
        for (const { root } of this.wallPreviews) this.previews.remove(root)
        this.wallPreviews = []
        this.linkPreviews.clear()
    }

    private canBuild(positions: Position[]) {
        const type = this.player.selectedBuilding
        const blueprint = type && actorByType[type].blueprint
        return (
            !!blueprint &&
            this.game.canPlaceBuildings(
                blueprint,
                positions,
                this.player.selectedBuildingRotation,
            )
        )
    }

    private place(positions: Position[], previews: (Preview | undefined)[]) {
        const type = this.player.selectedBuilding
        if (!type) return false
        const rotation = this.player.selectedBuildingRotation
        const builder = this.player.constructionBuilder
        if (builder) {
            return (
                isConstructionType(type) &&
                this.game.placeConstructionSites(
                    this.player.constructionBuilders,
                    type,
                    positions.map((position, index) => ({
                        position,
                        seed: previews[index]?.seed,
                    })),
                    rotation,
                )
            )
        }
        if (actorByType[type].blueprint && !this.canBuild(positions)) return false
        return this.game.spawnActors(
            actorByType[type].actorClass,
            this.player,
            positions.map((position, index) => ({
                position,
                seed: previews[index]?.seed,
            })),
            rotation,
        )
    }

    private showPreview(preview: Preview, position: Position, valid: boolean) {
        const { root } = preview
        root.visible = !!this.game.world.hasTile(position)
        if (!root.visible) return

        const [width, height] = this.game.world.getSize()
        updateObjectPosition(
            root,
            [position[0] - width / 2, position[1] - height / 2],
            this.game.world.getTile(position).height,
        )
        if (root.userData.valid !== valid) this.colorPreview(root, valid)
    }

    private showWallLine(positions: Position[]) {
        const type = this.player.selectedBuilding
        if (!this.preview || !type) return
        const valid = this.canBuild(positions)
        this.showPreview(this.preview, positions[0]!, valid)

        for (let i = 1; i < positions.length; i++) {
            const preview = (this.wallPreviews[i - 1] ??= this.createPreview(
                type,
                valid,
            )!)
            this.showPreview(preview, positions[i]!, valid)
        }
        this.showLineConnections(type, positions, valid)
        for (let i = positions.length - 1; i < this.wallPreviews.length; i++) {
            this.wallPreviews[i]!.root.visible = false
        }
    }

    private showLineConnections(type: ActorType, positions: Position[], valid: boolean) {
        this.linkPreviews.clear()
        if (!supportsLinePlacement(type)) return

        const gallery = isGalleryType(type)
        const planned = new Set(positions.map(wallTileKey))
        const world = this.game.world
        const [width, height] = world.getSize()
        const material = valid ? this.validMaterial : this.invalidMaterial
        const actorAt = (position: Position) => {
            const buildingId = world.hasTile(position)?.buildingId
            return buildingId ? this.game.getActorById(buildingId) : undefined
        }
        const neighborType = (position: Position) => {
            if (planned.has(wallTileKey(position))) return type
            const actor = actorAt(position)
            if (!actor) return
            if (gallery ? isGalleryType(actor.type) : actor.type === type && actor.player === this.player) {
                return actor.type
            }
        }
        const neighborHeight = (position: Position) => {
            const tile = world.hasTile(position)
            const adjacent = neighborType(position)
            if (!tile || adjacent === undefined) return
            return tile.height + (gallery ? galleryHeight(adjacent) : 0)
        }
        const wallAt = (position: Position) => {
            const tile = world.hasTile(position)
            if (!tile) return
            if (planned.has(wallTileKey(position))) return { type, height: tile.height }
            const actor = actorAt(position)
            if (actor?.player === this.player) {
                return { type: actor.type, height: tile.height }
            }
        }

        for (const [index, position] of positions.entries()) {
            const tile = world.hasTile(position)
            if (!tile) continue
            const links = lineConnections[type](
                position,
                tile.height + (gallery ? galleryHeight(type) : 0),
                neighborHeight,
                () => true,
            )
            const mixedLinks = findMixedPalisadeLinks(type, position, tile.height, wallAt)
            const galleryLinks = gallery
                ? links.map((link) => ({
                      ...link,
                      neighborType: neighborType([position[0] + link.dx, position[1] + link.dz])!,
                  }))
                : []
            if (gallery) {
                const sameMaterial = galleryLinks.filter((link) => link.neighborType === type)
                const preview = index === 0 ? this.preview : this.wallPreviews[index - 1]
                if (preview) {
                    preview.root.rotation.y =
                        galleryAngle(sameMaterial.length ? sameMaterial : links) ??
                        rotationIndexToDeg(this.player.selectedBuildingRotation)
                }
            }
            if (!links.length && !mixedLinks.length) continue

            const origin = new Object3D()
            updateObjectPosition(
                origin,
                [position[0] - width / 2, position[1] - height / 2],
                tile.height,
            )
            updateScale(origin)
            const pieces = links.flatMap((link, linkIndex) => {
                const neighbor: Position = [position[0] + link.dx, position[1] + link.dz]
                if (planned.has(wallTileKey(neighbor)) && !ownsWallLink(position, neighbor))
                    return []
                const galleryLink = galleryLinks[linkIndex]
                if (galleryLink) {
                    return galleryLinkPieces(
                        link,
                        type,
                        galleryLink.neighborType,
                        galleryJoinKind(type, galleryLink, galleryLinks),
                    )
                }
                return type === ActorType.Stakewall
                    ? palisadeLinkPieces(link)
                    : stoneWallLinkPieces(link)
            })
            pieces.push(...mixedLinks.flatMap((link) => palisadeLinkPieces(link)))
            for (const { mesh, matrix } of pieces) {
                const piece = new Mesh(mesh.geometry, material)
                piece.matrixAutoUpdate = false
                piece.matrix.copy(matrix)
                origin.add(piece)
            }
            this.linkPreviews.add(origin)
        }
    }

    private handleDown = (event: PointerEvent) => {
        if (event.pointerType === 'touch' && !event.isPrimary) return
        if (event.button !== 0 || this.wallDrag) return
        this.ignoreClick = false
        if (!supportsLinePlacement(this.player.selectedBuilding)) return

        this.ignoreClick = true
        const start = this.finder.findPositionByMouseEvent(event)
        if (!start || !this.game.world.hasTile(start)) return

        this.wallDrag = { pointerId: event.pointerId, start, end: start }
        this.el.setPointerCapture(event.pointerId)
        this.showWallLine([start])
    }

    private handleUp = (event: PointerEvent) => {
        const drag = this.wallDrag
        if (!drag || drag.pointerId !== event.pointerId || event.button !== 0) return

        const end = this.finder.findPositionByMouseEvent(event)
        const type = this.player.selectedBuilding
        if (end && type && supportsLinePlacement(type)) {
            const positions = snapWallLine(drag.start, end)
            if (this.place(positions, [this.preview, ...this.wallPreviews])) {
                this.setPlaceholder(type)
            }
        }
        this.clearWallDrag()
        this.updateHover(end)
    }

    private handleCancel = (event: PointerEvent) => {
        if (this.wallDrag?.pointerId !== event.pointerId) return
        this.clearWallDrag()
        this.updateHover(undefined)
    }

    private cancelForCameraGesture = () => {
        this.ignoreClick = true
        this.clearWallDrag()
        this.updateHover(undefined)
    }

    private handleClick = (event: MouseEvent) => {
        event.preventDefault()
        if (event.button !== 0) return

        if (this.ignoreClick) {
            this.ignoreClick = false
            return
        }

        if (this.player.removingBuildings) {
            const actor = this.finder
                .findActorsByMouseEvent(event)
                .find((actor) => isBuildingActor(actor) || actor.type === ActorType.Torch)
            if (actor) this.game.removeActor(actor)
            return
        }

        const selectedBuilding = this.player.selectedBuilding
        if (!selectedBuilding) return

        const position = this.finder.findPositionByMouseEvent(event)
        if (!position || !this.game.world.hasTile(position)) return

        if (this.place([position], [this.preview])) {
            if (this.player.singleBuildingPlacement) this.player.unselectBuilding()
            else if (supportsLinePlacement(selectedBuilding)) {
                this.setPlaceholder(selectedBuilding)
            }
        }
        this.updateHover(position)
    }

    private updateHover(position?: Position) {
        this.hoverPosition = position
        if (!this.preview) return
        if (position) {
            const valid = this.canBuild([position])
            this.showPreview(this.preview, position, valid)
            const type = this.player.selectedBuilding
            if (type) this.showLineConnections(type, [position], valid)
        } else {
            this.preview.root.visible = false
            this.linkPreviews.clear()
        }
    }

    private handleMove = (event: PointerEvent) => {
        if (event.pointerType === 'touch' && this.renderer.rtsCamera.isTouchGesturing)
            return
        if (!this.preview) return
        const drag = this.wallDrag
        if (drag && drag.pointerId !== event.pointerId) return

        const position = this.finder.findPositionByMouseEvent(event)
        if (drag) {
            if (!position || (position[0] === drag.end[0] && position[1] === drag.end[1]))
                return
            drag.end = position
            this.showWallLine(snapWallLine(drag.start, position))
        } else {
            this.updateHover(position)
        }
    }

    private handleContextmenu = (event: MouseEvent) => {
        event.preventDefault()
        this.clearWallDrag()
        this.player.setBuildingRemoval(false)
        this.player.unselectBuilding()
    }
}
