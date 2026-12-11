import { config } from '+config'
import { Game } from '+game/Game'
import { NaturePlayer } from '+game/player/NaturePlayer'
import { type Position } from '+game/types'
import { MeadowTile } from '+game/world/Tile'
import { World } from '+game/world/World'
import { seededRandom } from '+helpers/random'

import { expect, spyOn, test } from 'bun:test'
import { type InstancedMesh, Matrix4, Raycaster, StaticDrawUsage, Vector3 } from 'three'
import { type MeshStandardNodeMaterial } from 'three/webgpu'

import { TreeActor } from './TreeActor'
import { TreeRenderer } from './TreeRenderer'

function fixture() {
    const player = new NaturePlayer()
    const world = new World([
        [0, 1, 2, 3].map(() => Object.assign(new MeadowTile(), { height: 1 })),
    ])
    const game = new Game(world, [])

    return {
        game,
        addTree(seed: number, position: Position = [0, 0]) {
            const tree = new TreeActor(game, player, position)
            tree.seed = seed
            game.addActor(tree)
            return tree
        },
    }
}

function activeMeshes(renderer: TreeRenderer) {
    return (renderer.group.children as InstancedMesh[]).filter((mesh) => mesh.count > 0)
}

function matrixAt(mesh: InstancedMesh, index = 0) {
    const matrix = new Matrix4()
    mesh.getMatrixAt(index, matrix)
    return matrix
}

test.each([0, 3, 7, 11])(
    'tree %i supplies seeded GPU wind around a fixed trunk base',
    (seed) => {
        const { game, addTree } = fixture()
        addTree(seed, [2, 0])
        const renderer = new TreeRenderer(game)
        const previousTreeWaving = config.renderer.treeWaving

        try {
            config.renderer.treeWaving = true
            renderer.render({ elapsedTime: 0, deltaTime: 0 })
            const meshes = activeMeshes(renderer)
            expect(meshes).toHaveLength(2)
            const rnd = seededRandom(seed)
            for (let i = 0; i < 6; i++) rnd()
            const ground = new Vector3(2, 1, 0).multiplyScalar(config.renderer.tileSize)
            const [trunk] = meshes
            expect(
                new Vector3().applyMatrix4(matrixAt(trunk!)).distanceTo(ground),
            ).toBeCloseTo(0)
            const scaleZ = new Vector3().setFromMatrixScale(matrixAt(trunk!)).z
            const phaseX = scaleZ * rnd(-0.5, 0.5)
            const phaseZ = scaleZ * rnd(-0.5, 0.5)
            const versions = meshes.map((mesh) => mesh.instanceMatrix.version)
            for (const mesh of meshes) {
                const material = mesh.material as MeshStandardNodeMaterial
                expect(material.positionNode).toBeTruthy()
                expect(material.castShadowPositionNode).toBe(material.positionNode)
                expect(material.maskNode).toBeTruthy()
                expect(mesh.instanceMatrix.usage).toBe(StaticDrawUsage)
                const pivot = mesh.geometry.getAttribute('treeWindPivot')
                expect(
                    new Vector3().fromBufferAttribute(pivot, 0).distanceTo(ground),
                ).toBeCloseTo(0)
                const wind = mesh.geometry.getAttribute('treeWind')
                expect(wind.getX(0)).toBeCloseTo(phaseX, 6)
                expect(wind.getY(0)).toBeCloseTo(phaseZ, 6)
                expect(wind.getZ(0)).toBe(1)
            }

            renderer.render({ elapsedTime: 2, deltaTime: 2 })
            expect(renderer['wind'].time.value).toBeCloseTo(1 + 2 * Math.PI)
            expect(renderer['wind'].enabled.value).toBe(1)
            config.renderer.treeWaving = false
            renderer.render({ elapsedTime: 3, deltaTime: 1 })
            expect(renderer['wind'].enabled.value).toBe(0)
            expect(meshes.map((mesh) => mesh.instanceMatrix.version)).toEqual(versions)
        } finally {
            config.renderer.treeWaving = previousTreeWaving
            renderer.destroy()
        }
    },
)

test('picks the right tree after a removed instance is replaced by another', async () => {
    const { game, addTree } = fixture()
    const first = addTree(0, [0, 0])
    const target = addTree(0, [3, 0])
    const renderer = new TreeRenderer(game)
    const raycaster = new Raycaster(
        new Vector3(3 * config.renderer.tileSize, 3, 0),
        new Vector3(0, -1, 0),
    )
    try {
        expect(renderer.pick(raycaster)).toBe(target)
        game.removeActor(first)
        await Promise.resolve()
        expect(renderer.pick(raycaster)).toBe(target)
        game.removeActor(target)
        await Promise.resolve()
        expect(renderer.pick(raycaster)).toBeUndefined()
    } finally {
        renderer.destroy()
    }
})

test('tree additions, removals and height edits only write affected instance slots', async () => {
    const { game, addTree } = fixture()
    const first = addTree(0, [0, 0])
    const findActors = spyOn(game, 'findActorsByType')
    const renderer = new TreeRenderer(game)
    try {
        const [trunk, crown] = activeMeshes(renderer)
        for (const mesh of [trunk!, crown!]) mesh.instanceMatrix.clearUpdateRanges()

        addTree(12, [1, 0])
        const third = addTree(24, [2, 0])
        await Promise.resolve()
        expect(trunk!.count).toBe(3)
        expect(crown!.count).toBe(3)
        expect(trunk!.instanceMatrix.updateRanges).toEqual([
            { start: 16, count: 16 },
            { start: 32, count: 16 },
        ])

        const thirdMatrix = matrixAt(trunk!, 2)
        const thirdPhase = trunk!.geometry.getAttribute('treeWind').getX(2)
        trunk!.instanceMatrix.clearUpdateRanges()
        game.removeActor(first)
        await Promise.resolve()
        expect(trunk!.count).toBe(2)
        expect(matrixAt(trunk!)).toEqual(thirdMatrix)
        expect(trunk!.geometry.getAttribute('treeWind').getX(0)).toEqual(thirdPhase)
        expect(trunk!.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }])

        trunk!.instanceMatrix.clearUpdateRanges()
        game.world.setTile(third.position, Object.assign(new MeadowTile(), { height: 2 }))
        await Promise.resolve()
        renderer.render({ elapsedTime: 1, deltaTime: 1 })
        expect(matrixAt(trunk!).elements[13]).toBeCloseTo(2 * config.renderer.tileSize)
        expect(matrixAt(crown!).elements[13]).toBeCloseTo(2 * config.renderer.tileSize)
        expect(matrixAt(trunk!, 1).elements[13]).toBeCloseTo(config.renderer.tileSize)
        expect(trunk!.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }])
        expect(trunk!.geometry.getAttribute('treeWindPivot').getY(0)).toBeCloseTo(
            2 * config.renderer.tileSize,
        )

        const version = trunk!.instanceMatrix.version
        game.world.setTile([3, 0], new MeadowTile())
        await Promise.resolve()
        renderer.render({ elapsedTime: 2, deltaTime: 1 })
        renderer.render({ elapsedTime: 3, deltaTime: 1 })
        expect(trunk!.instanceMatrix.version).toBe(version)
        expect(findActors).toHaveBeenCalledTimes(1)
    } finally {
        renderer.destroy()
    }
    expect(game.emitter.listenerCount('actorAdded')).toBe(0)
    expect(game.emitter.listenerCount('actorRemoved')).toBe(0)
    expect(game.emitter.listenerCount('treeDamaged')).toBe(0)
    expect(game.world.emitter.listenerCount('tailUpdate')).toBe(0)
})

test('trees fall after losing ten HP and stop updating once propped up', async () => {
    const { game, addTree } = fixture()
    const trees = [addTree(9), addTree(21, [1, 0])]
    const renderer = new TreeRenderer(game)
    const previousTreeWaving = config.renderer.treeWaving

    try {
        config.renderer.treeWaving = false
        const [trunk, crown] = activeMeshes(renderer)
        const trunkAxis = (index: number) =>
            new Vector3(0, 1, 0).transformDirection(matrixAt(trunk!, index))

        renderer.render({ elapsedTime: 0, deltaTime: 0 })
        const standing = trunkAxis(0)
        trees.forEach((tree) => tree.hit(9))
        await Promise.resolve()
        renderer.render({ elapsedTime: 1, deltaTime: 1 })
        expect(standing.angleTo(trunkAxis(0))).toBeCloseTo(0)

        trees.forEach((tree) => tree.hit(1))
        await Promise.resolve()
        renderer.render({ elapsedTime: 1.2, deltaTime: 0.2 })
        for (const mesh of [trunk!, crown!]) {
            expect(mesh.geometry.getAttribute('treeWind').getZ(0)).toBe(0)
            expect(mesh.geometry.getAttribute('treeWind').getZ(1)).toBe(0)
        }
        const startingToFall = trunkAxis(0)
        const firstStep = standing.angleTo(startingToFall)
        expect(firstStep).toBeGreaterThan(0)
        renderer.render({ elapsedTime: 1.4, deltaTime: 0.2 })
        expect(startingToFall.angleTo(trunkAxis(0))).toBeGreaterThan(firstStep)

        renderer.render({ elapsedTime: 2, deltaTime: 0.6 })
        const fallen = trunkAxis(0)
        expect(fallen.y).toBeCloseTo(Math.cos((80 * Math.PI) / 180))
        const otherFallen = trunkAxis(1)
        expect(fallen.distanceTo(otherFallen)).toBeGreaterThan(0.1)

        const versions = [trunk!, crown!].map((mesh) => mesh.instanceMatrix.version)
        trees[0]!.hit(25)
        await Promise.resolve()
        renderer.render({ elapsedTime: 3, deltaTime: 1 })
        expect([trunk!, crown!].map((mesh) => mesh.instanceMatrix.version)).toEqual(
            versions,
        )
        expect(fallen.angleTo(trunkAxis(0))).toBeCloseTo(0)

        trees[0]!.hit(trees[0]!.hp)
        await Promise.resolve()
        expect(trunk!.count).toBe(1)
    } finally {
        config.renderer.treeWaving = previousTreeWaving
        renderer.destroy()
    }
})

test('growing a tree batch preserves matrices, wind attributes and live slots', async () => {
    const { game, addTree } = fixture()
    const first = addTree(0, [0, 0])
    const renderer = new TreeRenderer(game)
    try {
        const [originalTrunk] = activeMeshes(renderer)
        const originalMatrix = matrixAt(originalTrunk!)
        const originalPhase = originalTrunk!.geometry.getAttribute('treeWind').getX(0)
        for (let i = 0; i < 16; i++) addTree(12 * (i + 1), [1, 0])
        await Promise.resolve()

        const [trunk, crown] = activeMeshes(renderer)
        expect(trunk).not.toBe(originalTrunk)
        expect(trunk!.count).toBe(17)
        expect(crown!.count).toBe(17)
        expect(matrixAt(trunk!)).toEqual(originalMatrix)
        expect(trunk!.geometry.getAttribute('treeWind').getX(0)).toEqual(originalPhase)

        const lastMatrix = matrixAt(trunk!, 16)
        game.removeActor(first)
        await Promise.resolve()
        expect(trunk!.count).toBe(16)
        expect(crown!.count).toBe(16)
        expect(matrixAt(trunk!)).toEqual(lastMatrix)
        expect(matrixAt(crown!)).toEqual(lastMatrix)
    } finally {
        renderer.destroy()
    }
})
