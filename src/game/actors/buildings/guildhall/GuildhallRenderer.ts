import { config } from '+config'
import { actorByType } from '+game/actors'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { ActorType, type ClockInfo } from '+game/types'
import { type Tile } from '+game/world/Tile'

import {
    AxesHelper,
    type Camera,
    Frustum,
    MathUtils,
    Matrix4,
    Object3D,
    type PointLight,
    Sphere,
    SpotLight,
    Vector3,
} from 'three'

import { type GuildhallActor } from './GuildhallActor'
import { type GuildhallBlueprint } from './GuildhallBlueprint'
import { guildhallFlameTime } from './guildhallFlame'

const HEARTH_COLOR = 0xff982f
const HEARTH_POSITION: [number, number, number] = [0, 0.9, 3]
const HEARTH_SPOT_TARGET: [number, number, number] = [0, 0, 7]
const HEARTH_CLUSTERED_INTENSITY = 75
const HEARTH_FILL_INTENSITY = 22
const HEARTH_SPOT_INTENSITY = 55
const HEARTH_CLUSTERED_RANGE_TILES = 24
const HEARTH_SPOT_RANGE_TILES = 24
const HEARTH_SHADOW_RANGE_TILES = 16
const HEARTH_SHADOW_MAP_SIZE = 256
const MAX_SHADOW_CASTERS = 2
const SHADOW_FADE_START_TILES = 34
const SHADOW_FADE_END_TILES = 44
const HEARTH_BOUNDS_RADIUS_TILES = 12

interface PooledShadowSpot {
    light: SpotLight
    target: Object3D
    owner: GuildhallActor | null
}

export class GuildhallRenderer extends InstancedBuildingRenderer<GuildhallActor> {
    public actorType = ActorType.Guildhall

    // Fixed pool of shadow-casting SpotLights so `castShadow` never toggles at runtime
    // (toggling castShadow changes the LightsNode shader key and causes a shader-compile stutter).
    private shadowPool: PooledShadowSpot[] = []
    private fillLights = new Map<GuildhallActor, PointLight>()
    private frustum = new Frustum()
    private frustumMatrix = new Matrix4()
    private cameraWorldPosition = new Vector3()
    private hearthLocalOffset = new Vector3(...HEARTH_POSITION)
    private targetLocalOffset = new Vector3(...HEARTH_SPOT_TARGET)
    private hearthLocalPosition = new Vector3()
    private targetLocalPosition = new Vector3()
    private hearthWorldPosition = new Vector3()
    private hearthSphere = new Sphere()

    protected get buildingModel() {
        return (actorByType[ActorType.Guildhall].blueprint as GuildhallBlueprint)
            .buildingModel
    }

    public init() {
        super.init()
        this.initShadowPool()
    }

    public render(clockInfo: ClockInfo, camera?: Camera) {
        guildhallFlameTime.value = clockInfo.elapsedTime
        super.render(clockInfo, camera)
        this.updateHearthShadows(camera)
    }

    public createActorModel(actor: GuildhallActor, tile: Tile) {
        const { group, interactionShape } = super.createActorModel(actor, tile)

        const ts = config.renderer.tileSize

        // Shadowless clustered PointLight carries full hearth brightness when far away
        // and cross-fades down to a warm 360-degree fill when a shadow SpotLight takes over.
        const fill = this.addLocalLight(group, {
            color: HEARTH_COLOR,
            intensity: HEARTH_CLUSTERED_INTENSITY,
            range: HEARTH_CLUSTERED_RANGE_TILES,
            position: HEARTH_POSITION,
            nightOnly: false,
        })
        this.fillLights.set(actor, fill)

        if (config.debug.wireModel) {
            const lightHelper = new AxesHelper(ts)
            lightHelper.position.set(...HEARTH_POSITION).multiplyScalar(ts)
            group.add(lightHelper)

            const midlePointHelper = new AxesHelper(ts * 5)
            group.add(midlePointHelper)
        }

        return { group, interactionShape }
    }

    protected onRemoveActor(actor: GuildhallActor) {
        this.fillLights.delete(actor)
        for (const slot of this.shadowPool) {
            if (slot.owner === actor) this.parkShadowSlot(slot)
        }
        super.onRemoveActor(actor)
    }

    public destroy() {
        this.fillLights.clear()
        for (const slot of this.shadowPool) {
            slot.light.shadow.dispose()
            slot.light.dispose()
            slot.light.removeFromParent()
            slot.target.removeFromParent()
        }
        this.shadowPool = []
        super.destroy()
    }

    private initShadowPool() {
        if (this.shadowPool.length > 0) return
        const ts = config.renderer.tileSize
        for (let i = 0; i < MAX_SHADOW_CASTERS; i++) {
            // Single-pass SpotLight casts shadows across the front courtyard (6x cheaper than a PointLight cubemap).
            const light = new SpotLight(
                HEARTH_COLOR,
                0,
                HEARTH_SPOT_RANGE_TILES * ts,
                Math.PI * 0.44,
                0.6,
            )
            light.castShadow = config.renderer.shadowType !== 'off'
            light.visible = true
            light.shadow.autoUpdate = false
            light.shadow.mapSize.setScalar(HEARTH_SHADOW_MAP_SIZE)
            light.shadow.camera.near = 0.35 * ts
            light.shadow.camera.far = HEARTH_SHADOW_RANGE_TILES * ts
            light.shadow.bias = -0.0001 * ts
            light.shadow.normalBias = 0.12 * ts

            const target = new Object3D()
            light.target = target
            this.group.add(light, target)
            const slot: PooledShadowSpot = { light, target, owner: null }
            this.parkShadowSlot(slot)
            this.shadowPool.push(slot)
        }
    }

    private parkShadowSlot(slot: PooledShadowSpot) {
        slot.owner = null
        slot.light.intensity = 0
        slot.light.shadow.autoUpdate = false
        slot.light.shadow.needsUpdate = false
    }

    private updateHearthShadows(camera?: Camera) {
        const ts = config.renderer.tileSize
        const fullClusteredIntensity = HEARTH_CLUSTERED_INTENSITY * ts ** 2
        const enabled = config.renderer.light && config.renderer.shadowType !== 'off'

        // Default every Guildhall's clustered PointLight to full brightness;
        // active shadow slots below smoothly cross-fade it down so total light stays constant.
        for (const fill of this.fillLights.values()) {
            fill.intensity = fullClusteredIntensity
        }

        if (!enabled || !camera || this.actorGroupMap.size === 0) {
            for (const slot of this.shadowPool) this.parkShadowSlot(slot)
            return
        }

        camera.updateMatrixWorld()
        this.group.updateWorldMatrix(true, false)
        camera.getWorldPosition(this.cameraWorldPosition)
        this.frustumMatrix.multiplyMatrices(
            camera.projectionMatrix,
            camera.matrixWorldInverse,
        )
        this.frustum.setFromProjectionMatrix(
            this.frustumMatrix,
            camera.coordinateSystem,
            camera.reversedDepth,
        )

        const fadeStart = SHADOW_FADE_START_TILES * ts
        const fadeEnd = SHADOW_FADE_END_TILES * ts
        const maxDistSq = fadeEnd ** 2
        const sphereRadius = HEARTH_BOUNDS_RADIUS_TILES * ts

        const candidates: {
            actor: GuildhallActor
            distSq: number
            weight: number
            hearthLocal: Vector3
            targetLocal: Vector3
        }[] = []

        for (const [actor, group] of this.actorGroupMap) {
            group.updateMatrix()
            this.hearthLocalPosition
                .copy(this.hearthLocalOffset)
                .multiplyScalar(ts)
                .applyMatrix4(group.matrix)
            this.hearthWorldPosition
                .copy(this.hearthLocalPosition)
                .applyMatrix4(this.group.matrixWorld)

            const distSq = this.hearthWorldPosition.distanceToSquared(
                this.cameraWorldPosition,
            )
            if (distSq >= maxDistSq) continue

            this.hearthSphere.set(this.hearthWorldPosition, sphereRadius)
            if (!this.frustum.intersectsSphere(this.hearthSphere)) continue

            const dist = Math.sqrt(distSq)
            const weight = 1 - MathUtils.smoothstep(dist, fadeStart, fadeEnd)
            if (weight <= 0) continue

            this.targetLocalPosition
                .copy(this.targetLocalOffset)
                .multiplyScalar(ts)
                .applyMatrix4(group.matrix)

            candidates.push({
                actor,
                distSq,
                weight,
                hearthLocal: this.hearthLocalPosition.clone(),
                targetLocal: this.targetLocalPosition.clone(),
            })
        }

        candidates.sort((a, b) => a.distSq - b.distSq)
        const chosen = candidates.slice(0, MAX_SHADOW_CASTERS)
        const chosenByActor = new Map(chosen.map((entry) => [entry.actor, entry]))
        const assignedActors = new Set<GuildhallActor>()

        // Keep existing pool assignments stable so slots don't swap between Guildhalls.
        for (const slot of this.shadowPool) {
            if (slot.owner && chosenByActor.has(slot.owner)) {
                const entry = chosenByActor.get(slot.owner)!
                this.assignShadowSlot(
                    slot,
                    entry.actor,
                    entry.hearthLocal,
                    entry.targetLocal,
                    entry.weight,
                )
                assignedActors.add(entry.actor)
            } else {
                this.parkShadowSlot(slot)
            }
        }

        for (const entry of chosen) {
            if (assignedActors.has(entry.actor)) continue
            const freeSlot = this.shadowPool.find((slot) => slot.owner === null)
            if (!freeSlot) break
            this.assignShadowSlot(
                freeSlot,
                entry.actor,
                entry.hearthLocal,
                entry.targetLocal,
                entry.weight,
            )
        }
    }

    private assignShadowSlot(
        slot: PooledShadowSpot,
        actor: GuildhallActor,
        hearthLocal: Vector3,
        targetLocal: Vector3,
        weight: number,
    ) {
        const ts = config.renderer.tileSize
        slot.owner = actor
        slot.light.position.copy(hearthLocal)
        slot.target.position.copy(targetLocal)
        slot.light.intensity = HEARTH_SPOT_INTENSITY * weight * ts ** 2
        slot.light.shadow.autoUpdate = true

        const fill = this.fillLights.get(actor)
        if (fill) {
            fill.intensity =
                MathUtils.lerp(
                    HEARTH_CLUSTERED_INTENSITY,
                    HEARTH_FILL_INTENSITY,
                    weight,
                ) *
                ts ** 2
        }
    }
}
