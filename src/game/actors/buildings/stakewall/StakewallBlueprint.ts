import { BuildingModel, type BuildingPrimitive } from '+game/renderer/lib/BuildingModel'
import { type ActorBlueprint } from '+game/types'
import { type TileCodeGrid } from '+game/world/tileCodes'
import { seededRandom } from '+helpers/random'
import { loadGLTF } from '+helpers/three'

import { type Material, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from 'three'

import { type WallLink } from '../walls/wallLinks'
import { worldWallMaterial } from '../walls/wallMaterials'
import stakewallUrl from './models/wall.gltf'

const mainPosts: BuildingPrimitive[][] = []

const stakewallModel = loadGLTF(stakewallUrl).then((model) => {
    const materials = new Map<MeshStandardMaterial, MeshStandardMaterial>()
    const applyWoodGrain = (material: Material) => {
        if (!(material instanceof MeshStandardMaterial)) return material
        const existing = materials.get(material)
        if (existing) return existing
        // The glTF separates the bark from the exposed faces of the sharpened tip.
        const isBark = material.name === 'wood'
        const textured = worldWallMaterial(material, 'wood')
        textured.color.setHex(isBark ? 0x98704e : 0xe7c497)
        textured.roughness = 0.88
        materials.set(material, textured)
        return textured
    }
    // Keep decorative posts within the blocked tile, even when the model rotates.
    model.traverse((node) => {
        if (!(node instanceof Mesh)) return
        node.material = Array.isArray(node.material)
            ? node.material.map(applyWoodGrain)
            : applyWoodGrain(node.material)
        const positions = node.geometry.getAttribute('position')
        let radius = 0
        for (let i = 0; i < positions.count; i++) {
            radius = Math.max(
                radius,
                Math.hypot(
                    positions.getX(i) * node.scale.x,
                    positions.getZ(i) * node.scale.z,
                ),
            )
        }
        if (radius <= 0.49) return
        node.scale.x *= 0.49 / radius
        node.scale.z *= 0.49 / radius
    })
    model.updateMatrixWorld(true)
    for (const name of ['Main', 'Main_far', 'Main_very_far']) {
        const parts: BuildingPrimitive[] = []
        model.getObjectByName(name)?.traverse((node) => {
            if (!(node instanceof Mesh)) return
            const { geometry, material, castShadow, receiveShadow } = node
            parts.push({
                mesh: { geometry, material, castShadow, receiveShadow },
                matrix: node.matrixWorld.clone(),
            })
        })
        mainPosts.push(parts)
    }
    return model
})

export function palisadeLinkPieces({ dx, dz, rise }: WallLink, level = 0) {
    const parts = mainPosts[level]
    if (!parts?.length) return []

    const count = dx && dz ? 2 : 1
    const forward = dz > 0 || (dz === 0 && dx > 0)
    const heading = Math.atan2(forward ? dz : -dz, forward ? dx : -dx)
    const pieces: BuildingPrimitive[] = []
    for (let i = 0; i < count; i++) {
        const along = (i + 1) / (count + 1)
        const variant = forward ? i : count - 1 - i
        const transform = new Matrix4()
            .makeRotationY(-heading + 0.25 + variant * 0.73)
            .scale(new Vector3(1, 0.9 + variant * 0.07, 1))
            .setPosition(dx * along, rise * along, dz * along)
        for (const { mesh, matrix } of parts) {
            pieces.push({
                mesh,
                matrix: new Matrix4().multiplyMatrices(transform, matrix),
            })
        }
    }
    return pieces
}

export class StakewallBlueprint implements ActorBlueprint {
    public readonly grid: TileCodeGrid = [['🧱']]

    public height = 4

    public readonly buildingModel = new BuildingModel(
        stakewallModel,
        [
            { node: 'lod_near', distanceInTiles: 0 },
            { node: 'lod_far', distanceInTiles: 100 },
            { node: 'lod_very_far', distanceInTiles: 160 },
        ],
        (seed) => {
            const random = seededRandom(seed)
            const yaw = random(0, Math.PI * 2)
            const height = random(0.94, 1.06)
            return (node) => {
                if (!/^Main(?:_(?:very_)?far)?$/.test(node.name)) return false
                node.rotateY(yaw)
                node.scale.y *= height
                return true
            }
        },
    )

    public getPlaceholder(seed?: number) {
        return this.buildingModel.createModel(seed)
    }

    public getGrid() {
        return this.grid
    }
}

export const stakewallBlueprint = new StakewallBlueprint()
