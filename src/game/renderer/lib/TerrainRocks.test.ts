import { MeadowTile, RockTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, it } from 'bun:test'
import { BatchedMesh, Matrix3, Matrix4, Raycaster, Vector3 } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'

import { TerrainRocks } from './TerrainRocks'

function createWorld(width: number, height: number) {
    return new World(
        Array.from({ length: height }, () =>
            Array.from({ length: width }, () => new MeadowTile()),
        ),
        [],
        18,
    )
}

it('batches all rock variants into a single BatchedMesh and raycasts rock tops', () => {
    const world = createWorld(8, 8)
    const smallRock = new RockTile()
    smallRock.rockSize = 1
    world.setTile([2, 3], smallRock)

    const largeRock = new RockTile()
    largeRock.rockSize = 2
    world.setTile([5, 5], largeRock)

    const material = new MeshStandardNodeMaterial({ vertexColors: true })
    const tileSize = 0.25
    const rocks = new TerrainRocks(world, tileSize, material)
    rocks.group.position.set(-1, 0, -1)
    rocks.update(true)

    const batchedMeshes = rocks.group.children.filter(
        (child): child is BatchedMesh => child instanceof BatchedMesh,
    )
    expect(batchedMeshes).toHaveLength(1)
    const batch = batchedMeshes[0]!
    expect(batch.castShadow).toBe(true)
    expect(batch.receiveShadow).toBe(true)
    expect(batch.instanceCount).toBe(2)

    const raycaster = new Raycaster(
        new Vector3(-1 + 2 * tileSize, 5, -1 + 3 * tileSize),
        new Vector3(0, -1, 0),
    )
    const hits = rocks.raycast(raycaster)
    expect(hits.length).toBeGreaterThan(0)
    const hit = hits[0]!
    expect(hit.object).toBe(batch)
    expect(hit.batchId).toBeDefined()
    expect(hit.face).toBeDefined()

    const transform = hit.object.matrixWorld.clone()
    const instance = new Matrix4()
    batch.getMatrixAt(hit.batchId!, instance)
    transform.multiply(instance)
    const normal = hit
        .face!.normal.clone()
        .applyNormalMatrix(new Matrix3().getNormalMatrix(transform))
    expect(normal.y).toBeGreaterThan(0.55)

    // Removing the rock hides its instance and excludes it from raycasts.
    world.setTile([2, 3], new MeadowTile())
    rocks.update(true)
    expect(rocks.raycast(raycaster)).toHaveLength(0)

    rocks.dispose()
    material.dispose()
})

it('grows BatchedMesh capacity cleanly when rock count exceeds initial capacity', () => {
    const world = createWorld(16, 16)
    let placed = 0
    for (let y = 0; y < 16 && placed < 140; y++) {
        for (let x = 0; x < 16 && placed < 140; x++) {
            const rock = new RockTile()
            rock.rockSize = 1
            world.setTile([x, y], rock)
            placed++
        }
    }

    const material = new MeshStandardNodeMaterial({ vertexColors: true })
    const rocks = new TerrainRocks(world, 0.25, material)
    rocks.update(true)

    const batch = rocks.group.children.find(
        (child): child is BatchedMesh => child instanceof BatchedMesh,
    )!
    expect(batch.instanceCount).toBe(140)
    expect(batch.maxInstanceCount).toBeGreaterThanOrEqual(140)

    rocks.dispose()
    material.dispose()
})
