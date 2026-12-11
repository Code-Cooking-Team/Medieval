import { config } from '+config'
import { TREE_BARK_COLOR } from '+game/const'
import { type Actor } from '+game/core/Actor'
import { type Game } from '+game/Game'
import { applyOcclusionDither } from '+game/renderer/lib/occlusionDither'
import { ActorType, type ClockInfo, type Renderable } from '+game/types'
import { seededRandom } from '+helpers/random'
import { updateObjectPosition } from '+helpers/three'

import {
    type BufferGeometry,
    Color,
    CylinderGeometry,
    Euler,
    Group,
    LinearSRGBColorSpace,
    Object3D,
    Quaternion,
    type Raycaster,
    SphereGeometry,
    Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshStandardNodeMaterial } from 'three/webgpu'

import { type TreeActor } from './TreeActor'
import { TreeBatch, type TreeSlot } from './TreeBatch'
import { createTreeWind, swayAngle } from './treeWind'

// The crown props up the fallen trunk.
const fallenAngle = (80 * Math.PI) / 180
const fallDamage = 10
const fallDuration = 0.95
const standingLean = (18 * Math.PI) / 180
const treeSizes = [1, 0.85, 1.2]

const forks = [
    { start: 1.15, tip: new Vector3(1.5, 2.55, 0), radius: 0.85 },
    { start: 1.65, tip: new Vector3(0.75, 3.15, -1.55), radius: 0.75 },
    { start: 0.95, tip: new Vector3(0.9, 2.25, 1.5), radius: 0.8 },
]

function createTreeModel(branchCount: number) {
    const trunk = new CylinderGeometry(0.2, 0.4, 3, 3).translate(0, 1.5, 0)
    const crown = new SphereGeometry(1.5, 5, 4).translate(0, 3.6, 0)
    const detailedCrown = new SphereGeometry(1.5, 7, 5).translate(0, 3.6, 0)
    const leanAxis = new Vector3()
    if (branchCount === 0) return { trunk, crown, detailedCrown, leanAxis }

    const wood: BufferGeometry[] = [trunk]
    const foliage: BufferGeometry[] = [crown]
    const detailedFoliage: BufferGeometry[] = [detailedCrown]
    const up = new Vector3(0, 1, 0)
    for (const { start, tip, radius } of forks.slice(0, branchCount)) {
        const base = new Vector3(0, start, 0)
        const direction = tip.clone().sub(base)
        const rotation = new Quaternion().setFromUnitVectors(
            up,
            direction.clone().normalize(),
        )
        const midpoint = base.lerp(tip, 0.5)
        wood.push(
            new CylinderGeometry(0.09, 0.22, direction.length(), 3)
                .applyQuaternion(rotation)
                .translate(midpoint.x, midpoint.y, midpoint.z),
        )
        foliage.push(
            new SphereGeometry(radius, 5, 4).translate(tip.x, tip.y + 0.2, tip.z),
        )
        detailedFoliage.push(
            new SphereGeometry(radius, 7, 5).translate(tip.x, tip.y + 0.2, tip.z),
        )
        // Rotating around this axis tilts the trunk away from the branch tips.
        leanAxis.x -= tip.z
        leanAxis.z += tip.x
    }

    const model = {
        trunk: mergeGeometries(wood),
        crown: mergeGeometries(foliage),
        detailedCrown: mergeGeometries(detailedFoliage),
        leanAxis: leanAxis.normalize(),
    }
    for (const part of [...wood, ...foliage, ...detailedFoliage]) part.dispose()
    return model
}

interface TreeFall {
    axis: Vector3
    twist: number
    time: number
    swayX: number
    swayZ: number
}

interface TreeInstance {
    tree: TreeActor
    slots: [TreeBatch, TreeSlot][]
    rotation: Euler
    scale: Vector3
    leanAxis: Vector3
    phaseX: number
    phaseZ: number
    height: number
    fall?: TreeFall
}

export class TreeRenderer implements Renderable {
    public actorType: ActorType = ActorType.Tree

    // Both meshes share a pivot at the base of the trunk.
    private boughMaterial = applyOcclusionDither(
        new MeshStandardNodeMaterial({
            color: new Color().setHex(TREE_BARK_COLOR, LinearSRGBColorSpace),
            metalness: 0.8,
            roughness: 1,
        }),
    )

    private coronaMaterial = applyOcclusionDither(
        new MeshStandardNodeMaterial({
            color: new Color().setHex(0x2c420b, LinearSRGBColorSpace),
            metalness: 0.8,
            roughness: 0.9,
            flatShading: true,
        }),
    )

    public group = new Group()
    private dummy = new Object3D()
    private wind = createTreeWind()
    private batches = [0, 1, 2, 3].map((branchCount) => {
        const { trunk, crown, detailedCrown, leanAxis } = createTreeModel(branchCount)
        return {
            trunk: new TreeBatch(this.group, trunk, this.boughMaterial),
            crown: new TreeBatch(this.group, crown, this.coronaMaterial),
            detailedCrown: new TreeBatch(this.group, detailedCrown, this.coronaMaterial),
            leanAxis,
        }
    })
    private trees = new Map<TreeActor, TreeInstance>()
    private falling = new Set<TreeInstance>()
    private terrainDirty = false
    private unsubscribe: (() => void)[]

    constructor(public game: Game) {
        for (const material of [this.boughMaterial, this.coronaMaterial]) {
            material.positionNode = this.wind.position
            material.castShadowPositionNode = this.wind.position
        }
        for (const tree of game.findActorsByType(this.actorType)) this.addTree(tree)
        this.unsubscribe = [
            game.emitter.on('actorAdded', ({ data }) => this.addTree(data)),
            game.emitter.on('actorRemoved', ({ data }) => this.removeTree(data)),
            game.emitter.on('treeDamaged', ({ data }) => this.updateDamage(data)),
            game.world.emitter.on('tailUpdate', () => {
                this.terrainDirty = true
            }),
        ]
    }

    private addTree = (actor: Actor) => {
        if (actor.type !== this.actorType || actor.isDead()) return
        const tree = actor as TreeActor
        if (this.trees.has(tree)) return

        // Use separate digits of the saved seed for size and branch count.
        const seed = Math.floor(tree.seed)
        const size = treeSizes[seed % treeSizes.length]!
        const branchCount = Math.floor(seed / treeSizes.length) % this.batches.length
        const { trunk, crown, detailedCrown, leanAxis } = this.batches[branchCount]!
        const canopy = size > 1 ? detailedCrown : crown
        const rnd = seededRandom(tree.seed)
        const scale = size * config.renderer.tileSize
        const treeScale = new Vector3(
            rnd(0.8, 1.5) * scale,
            rnd(1, 1.5) * scale,
            rnd(0.8, 1.5) * scale,
        )
        const tilt = branchCount === 0 ? 1 / Math.PI : 0
        const rotation = new Euler(
            rnd(-0.5, 0.5) * tilt,
            rnd(-Math.PI, Math.PI),
            rnd(-0.5, 0.5) * tilt,
        )
        const instance: TreeInstance = {
            tree,
            slots: [
                [trunk, trunk.add(tree)],
                [canopy, canopy.add(tree)],
            ],
            rotation,
            scale: treeScale,
            leanAxis,
            phaseX: treeScale.z * rnd(-0.5, 0.5),
            phaseZ: treeScale.z * rnd(-0.5, 0.5),
            height: this.game.world.getTile(tree.position).height,
        }
        this.trees.set(tree, instance)
        this.updateDamage(tree)
        for (const [batch, slot] of instance.slots) {
            batch.setWind(slot, instance.phaseX, instance.phaseZ, rotation.y)
        }
        this.updateGroundPosition(instance)
        this.writePose(instance)
    }

    private removeTree = (actor: Actor) => {
        const tree = actor as TreeActor
        const instance = this.trees.get(tree)
        if (!instance) return

        this.falling.delete(instance)
        this.trees.delete(tree)
        for (const [batch, slot] of instance.slots) batch.remove(slot)
    }

    private updateDamage = (tree: TreeActor) => {
        if (tree.isDead()) {
            this.removeTree(tree)
            return
        }
        const instance = this.trees.get(tree)
        if (instance && !instance.fall && tree.maxHp - tree.hp >= fallDamage) {
            this.falling.add(instance)
        }
    }

    private updateGroundPosition(instance: TreeInstance) {
        updateObjectPosition(this.dummy, instance.tree.position, instance.height)
        const { x, y, z } = this.dummy.position
        for (const [batch, slot] of instance.slots) {
            batch.setWindPivot(slot, x, y, z, instance.rotation.x)
        }
    }

    public render({ elapsedTime, deltaTime }: ClockInfo) {
        const time = 1 + elapsedTime * Math.PI
        const previousEnabled = this.wind.enabled.value
        this.wind.previousTime.value = this.wind.time.value
        this.wind.time.value = time
        this.wind.enabled.value = Number(config.renderer.treeWaving)

        if (this.terrainDirty) {
            this.terrainDirty = false
            for (const instance of this.trees.values()) {
                const { height } = this.game.world.getTile(instance.tree.position)
                if (height === instance.height) continue

                instance.height = height
                this.updateGroundPosition(instance)
                if (!this.falling.has(instance)) this.writePose(instance)
            }
        }

        for (const instance of this.falling) {
            instance.fall ??= this.startFall(instance, previousEnabled)
            instance.fall.time = Math.min(instance.fall.time + deltaTime, fallDuration)
            this.writePose(instance)
            if (instance.fall.time === fallDuration) this.falling.delete(instance)
        }
    }

    private startFall(instance: TreeInstance, windStrength: number): TreeFall {
        const rnd = seededRandom(instance.tree.seed ^ 0x6a09e667)
        const direction = rnd(0, Math.PI * 2)
        for (const [batch, slot] of instance.slots) batch.stopWind(slot)
        // Start from the last standing pose and taper its tilt as the tree falls.
        const { previousTime } = this.wind
        return {
            axis: new Vector3(Math.sin(direction), 0, Math.cos(direction)),
            twist: rnd(-0.35, 0.35),
            time: 0,
            swayX:
                Math.sin(instance.phaseZ * previousTime.value) * swayAngle * windStrength,
            swayZ:
                Math.sin(instance.phaseX * previousTime.value) * swayAngle * windStrength,
        }
    }

    private writePose(instance: TreeInstance) {
        const { dummy } = this
        const { fall, leanAxis, rotation, scale, tree, height } = instance
        updateObjectPosition(dummy, tree.position, height)
        dummy.scale.copy(scale)
        dummy.rotation.copy(rotation)

        const progress = fall ? this.applyFall(fall) : 0
        if (leanAxis.lengthSq() > 0)
            dummy.rotateOnAxis(leanAxis, standingLean * (1 - progress))

        dummy.updateMatrix()
        for (const [batch, slot] of instance.slots) batch.setMatrix(slot, dummy.matrix)
    }

    private applyFall(fall: TreeFall) {
        const progress = (fall.time / fallDuration) ** 2
        this.dummy.rotation.x = (this.dummy.rotation.x + fall.swayX) * (1 - progress)
        this.dummy.rotation.z = (this.dummy.rotation.z + fall.swayZ) * (1 - progress)
        this.dummy.rotateOnWorldAxis(fall.axis, fallenAngle * progress)
        this.dummy.rotateY(fall.twist * progress)
        return progress
    }

    public pick(raycaster: Raycaster) {
        let closest: ReturnType<TreeBatch['pick']>
        for (const { trunk, crown, detailedCrown } of this.batches) {
            for (const batch of [trunk, crown, detailedCrown]) {
                const hit = batch.pick(raycaster)
                if (hit && (!closest || hit.distance < closest.distance)) closest = hit
            }
        }
        return closest?.tree
    }

    public destroy() {
        for (const off of this.unsubscribe) off()
        this.trees.clear()
        this.falling.clear()
        for (const { trunk, crown, detailedCrown } of this.batches) {
            trunk.destroy()
            crown.destroy()
            detailedCrown.destroy()
        }
        this.boughMaterial.dispose()
        this.coronaMaterial.dispose()
    }
}
