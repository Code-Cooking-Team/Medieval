import {
    type BufferGeometry,
    type Group,
    InstancedBufferAttribute,
    InstancedMesh,
    type Matrix4,
    type Raycaster,
} from 'three'
import { type MeshStandardNodeMaterial } from 'three/webgpu'

import { type TreeActor } from './TreeActor'

export interface TreeSlot {
    index: number
    tree: TreeActor
}

export class TreeBatch {
    private mesh: InstancedMesh
    private slots: TreeSlot[] = []

    constructor(
        private parent: Group,
        private geometry: BufferGeometry,
        private material: MeshStandardNodeMaterial,
    ) {
        this.mesh = this.createMesh(16)
    }

    private createMesh(capacity: number) {
        const geometry = this.geometry.clone()
        for (const name of ['treeWind', 'treeWindPivot']) {
            geometry.setAttribute(
                name,
                new InstancedBufferAttribute(new Float32Array(capacity * 4), 4),
            )
        }
        const mesh = new InstancedMesh(geometry, this.material, capacity)
        // Three.js uploads DynamicDrawUsage attributes even when their version is unchanged.
        mesh.count = 0
        mesh.visible = false
        mesh.castShadow = true
        mesh.receiveShadow = true
        mesh.frustumCulled = false
        this.parent.add(mesh)
        return mesh
    }

    private get wind() {
        return this.mesh.geometry.getAttribute('treeWind') as InstancedBufferAttribute
    }

    private get pivot() {
        return this.mesh.geometry.getAttribute(
            'treeWindPivot',
        ) as InstancedBufferAttribute
    }

    private markChanged(attribute: InstancedBufferAttribute, index: number) {
        attribute.addUpdateRange(index * attribute.itemSize, attribute.itemSize)
        attribute.needsUpdate = true
    }

    public add(tree: TreeActor): TreeSlot {
        const index = this.slots.length
        if (index === this.mesh.instanceMatrix.count) {
            const previous = this.mesh
            this.mesh = this.createMesh(index * 2)
            this.mesh.instanceMatrix.array.set(previous.instanceMatrix.array)
            this.wind.array.set(previous.geometry.getAttribute('treeWind').array)
            this.pivot.array.set(previous.geometry.getAttribute('treeWindPivot').array)
            this.release(previous)
        }
        const slot = { index, tree }
        this.slots.push(slot)
        this.mesh.count = this.slots.length
        this.mesh.visible = true
        return slot
    }

    public remove(slot: TreeSlot) {
        const last = this.slots.pop()!
        if (last !== slot) {
            for (const attribute of [this.mesh.instanceMatrix, this.wind, this.pivot]) {
                attribute.copyAt(slot.index, attribute, last.index)
                this.markChanged(attribute, slot.index)
            }
            last.index = slot.index
            this.slots[last.index] = last
        }
        this.mesh.count = this.slots.length
        this.mesh.visible = this.mesh.count > 0
    }

    public setMatrix(slot: TreeSlot, matrix: Matrix4) {
        this.mesh.setMatrixAt(slot.index, matrix)
        this.mesh.boundingSphere = null
        this.markChanged(this.mesh.instanceMatrix, slot.index)
    }

    public pick(raycaster: Raycaster) {
        if (!this.mesh.visible) return
        this.mesh.updateWorldMatrix(true, false)
        for (const hit of raycaster.intersectObject(this.mesh, false)) {
            const tree =
                hit.instanceId === undefined
                    ? undefined
                    : this.slots[hit.instanceId]?.tree
            if (tree && !tree.isDead()) return { tree, distance: hit.distance }
        }
    }

    public setWind(slot: TreeSlot, phaseX: number, phaseZ: number, yaw: number) {
        this.wind.setXYZW(slot.index, phaseX, phaseZ, 1, yaw)
        this.markChanged(this.wind, slot.index)
    }

    public stopWind(slot: TreeSlot) {
        this.wind.setZ(slot.index, 0)
        this.markChanged(this.wind, slot.index)
    }

    public setWindPivot(slot: TreeSlot, x: number, y: number, z: number, pitch: number) {
        this.pivot.setXYZW(slot.index, x, y, z, pitch)
        this.markChanged(this.pivot, slot.index)
    }

    private release(mesh: InstancedMesh) {
        mesh.removeFromParent()
        mesh.dispose()
        mesh.geometry.dispose()
    }

    public destroy() {
        this.release(this.mesh)
        this.geometry.dispose()
    }
}
