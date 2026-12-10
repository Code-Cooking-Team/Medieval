import { config } from '+config'
import { isBuildingActor, isWalkableActor } from '+game/actors/helpers'
import { ACTOR_MODEL_OBJECT3D_NAME } from '+game/const'
import { type Actor } from '+game/core/Actor'
import { type Game } from '+game/Game'
import { type HumanPlayer } from '+game/player/HumanPlayer'
import { ActorType, type ClockInfo, Position } from '+game/types'
import { type Tile } from '+game/world/Tile'
import { multiplyPosition, rotationIndexToDeg } from '+helpers/math'
import { updateObjectPosition } from '+helpers/three'

import {
    BoxGeometry,
    type Camera,
    CircleGeometry,
    EdgesGeometry,
    Group,
    LineBasicMaterial,
    LineSegments,
    Mesh,
    MeshBasicMaterial,
    NotEqualDepth,
    type Object3D,
    PointLight,
    Sprite,
    SpriteMaterial,
} from 'three'

import { BasicRenderer } from './BasicRenderer'

export abstract class ActorRenderer<TActor extends Actor> extends BasicRenderer {
    public actorType = ActorType.Empty

    private hpMaterial = new SpriteMaterial({ color: 0xff0e00 })
    private hpBgMaterial = new SpriteMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.5,
    })

    protected actorGroupMap = new Map<TActor, Group>()
    private actorInteractionShapeMap = new Map<Mesh, TActor>()
    private localLights = new Map<Group, { light: PointLight; nightOnly: boolean }>()

    constructor(
        public game: Game,
        public player: HumanPlayer,
    ) {
        super()
    }

    public init() {
        this.game.emitter.on('actorAdded', this.handleActorAdded)
        this.game.emitter.on('actorRemoved', this.handleActorRemoved)

        const currentActors = this.game.findActorsByType(this.actorType) as TActor[]

        currentActors.forEach((actor) => {
            this.onAddActor(actor)
        })
    }

    public destroy() {
        this.game.emitter.off('actorAdded', this.handleActorAdded)
        this.game.emitter.off('actorRemoved', this.handleActorRemoved)
        for (const { light } of this.localLights.values()) {
            light.removeFromParent()
            light.dispose()
        }
        this.localLights.clear()
    }

    public createActorModel(
        actor: TActor,
        tile: Tile,
    ): { group: Group; interactionShape: Mesh } {
        const group = new Group()
        const hp = new Sprite(this.hpMaterial.clone())
        const hpBg = new Sprite(this.hpBgMaterial)
        hpBg.renderOrder = 1
        hp.renderOrder = 2

        // hp.center.set(0, 0.5)
        // Transform origin to left middle in screen space
        // hpBg.center.set(0, 0.5)
        // hpBg.translateX(-0.55)
        // hpBg.center.set(0, 0.5)

        hp.scale.x = 2 * config.renderer.tileSize
        hp.scale.y = 0.2 * config.renderer.tileSize

        hpBg.scale.x = 2.1 * config.renderer.tileSize
        hpBg.scale.y = 0.3 * config.renderer.tileSize

        hp.name = 'hp'
        hpBg.name = 'hpBg'
        hp.position.y = 3 * config.renderer.tileSize
        hpBg.position.y = hp.position.y
        group.add(hpBg)
        group.add(hp)

        const interactionShape = this.createInteractionMesh(actor)
        group.add(interactionShape)

        const height =
            isWalkableActor(actor) && actor.surface
                ? (this.game.pf.surfaces.height(actor.standingPosition) ?? tile.height)
                : tile.height
        updateObjectPosition(group, actor.position, height)

        group.rotation.y = rotationIndexToDeg(actor.rotation)

        return { group, interactionShape }
    }

    public render(clockInfo: ClockInfo, camera?: Camera) {
        this.updatePosition(clockInfo)
        this.updateHP()
        this.updateSelect()
        for (const { light, nightOnly } of this.localLights.values()) {
            light.visible =
                config.renderer.light &&
                (!nightOnly || (config.renderer.dayAndNightMode && this.game.isNight))
        }
    }

    protected addLocalLight(
        group: Group,
        {
            color,
            intensity,
            range,
            position,
            nightOnly = true,
        }: {
            color: number
            intensity: number
            range: number
            position: [x: number, y: number, z: number]
            nightOnly?: boolean
        },
    ) {
        const { tileSize } = config.renderer
        // Scale intensity with distance squared to preserve falloff in tile units.
        const light = new PointLight(color, intensity * tileSize ** 2, range * tileSize)
        light.castShadow = false
        light.position.set(...position).multiplyScalar(tileSize)
        this.localLights.set(group, { light, nightOnly })
        group.add(light)
        return light
    }

    public getPortraitModel(actor: TActor) {
        return this.actorGroupMap.get(actor)?.getObjectByName(ACTOR_MODEL_OBJECT3D_NAME)
    }

    public getSelectedGroups() {
        const selected: Object3D[] = []
        this.actorGroupMap.forEach((group, actor) => {
            if (this.player.selectedActors.includes(actor)) {
                selected.push(group)
            }
        })
        return selected
    }

    public getSolidMeshes(): Mesh[] {
        return []
    }

    public getInteractionShapes(): Object3D[] {
        return Array.from(this.actorInteractionShapeMap.keys())
    }

    private handleActorAdded = ({ data: actor }: { data: Actor }) => {
        if (actor.type === this.actorType) this.onAddActor(actor as TActor)
    }

    private handleActorRemoved = ({ data: actor }: { data: Actor }) => {
        if (actor.type === this.actorType) this.onActorRemoved(actor as TActor)
    }

    protected onActorRemoved(actor: TActor) {
        this.onRemoveActor(actor)
    }

    protected getActorGroup(actor: TActor) {
        return this.actorGroupMap.get(actor)
    }

    protected onAddActor(actor: TActor) {
        if (this.getActorGroup(actor)) return
        const tile = this.game.world.getTile(actor.position)

        const { group, interactionShape } = this.createActorModel(actor, tile)

        this.actorGroupMap.set(actor, group)
        this.actorInteractionShapeMap.set(interactionShape, actor)
        this.group.add(group)
    }

    protected detachActorUI(actor: TActor, group: Group) {
        for (const child of group.children.slice()) {
            if (
                child instanceof Mesh &&
                this.actorInteractionShapeMap.get(child) === actor
            ) {
                this.actorInteractionShapeMap.delete(child)
                child.removeFromParent()
                child.geometry.dispose()
                ;(child.material as MeshBasicMaterial).dispose()
                for (const marker of child.children) {
                    if (marker instanceof LineSegments) {
                        marker.geometry.dispose()
                        ;(marker.material as LineBasicMaterial).dispose()
                    }
                }
            } else if (
                child instanceof Sprite &&
                (child.name === 'hp' || child.name === 'hpBg')
            ) {
                child.removeFromParent()
                if (child.name === 'hp') child.material.dispose()
            }
        }
    }

    protected onRemoveActor(actor: TActor) {
        const group = this.getActorGroup(actor)
        if (!group) return

        this.detachActorUI(actor, group)
        const localLight = this.localLights.get(group)
        if (localLight) {
            localLight.light.removeFromParent()
            localLight.light.dispose()
            this.localLights.delete(group)
        }
        this.group.remove(group)
        this.actorGroupMap.delete(actor)
    }

    protected createInteractionMesh(actor: TActor) {
        let width = 1
        let height = 1
        let depth = 1

        const ts = config.renderer.tileSize

        if (isBuildingActor(actor)) {
            ;[width, depth, height] = actor.getSize()
        }

        width *= ts
        height *= ts
        depth *= ts

        const interactionShape = new Mesh(
            new BoxGeometry(width, height, depth),
            new MeshBasicMaterial({
                color: 0xffffff,
                wireframe: true,
                visible: config.debug.wireModel,
            }),
        )

        interactionShape.position.y = height / 2

        interactionShape.userData = { actor }

        const circle = new CircleGeometry((width + height / 2.2) / 2.2, 64)
        const ring = new EdgesGeometry(circle)
        circle.dispose()
        ring.rotateX(Math.PI / 2)

        const interactionSelect = new LineSegments(
            ring,
            new LineBasicMaterial({
                color: 0x5eff64,
                linewidth: 2 * window.devicePixelRatio,
                depthFunc: NotEqualDepth,
            }),
        )

        const offset = 0.2 * ts

        interactionSelect.position.x = 0
        interactionSelect.position.z = 0
        interactionSelect.position.y = offset - height / 2

        interactionShape.add(interactionSelect)

        return interactionShape
    }

    protected updatePosition(clockInfo: ClockInfo) {
        this.actorGroupMap.forEach((group, actor) => {
            const tile = this.game.world.getTile(actor.position)
            updateObjectPosition(group, actor.position, tile.height)
        })
    }

    protected updateHP() {
        this.actorGroupMap.forEach((group, actor) => {
            const hpMesh = group.getObjectByName('hp') as Mesh
            const hpBgMesh = group.getObjectByName('hpBg') as Mesh
            hpMesh.scale.x = (actor.hp / actor.maxHp) * 2 * config.renderer.tileSize

            if (hpMesh.material instanceof SpriteMaterial) {
                // Green to red larp based on hp
                const healthPercent = actor.hp / actor.maxHp
                const red = 1 * (1 - healthPercent) * 2
                const green = 1 * healthPercent - 0.5
                const blue = 0.2 * healthPercent
                hpMesh.material.color.setRGB(red, green, blue)
            }
            hpMesh.visible = actor.hp < actor.maxHp
            hpBgMesh.visible = hpMesh.visible
        })
    }

    protected updateSelect() {
        this.actorInteractionShapeMap.forEach((actor, shape) => {
            shape.visible = this.player.selectedActors.includes(actor)
        })
    }
}
