import { config } from '+config'
import { Game } from '+game/Game'
import { NaturePlayer } from '+game/player/NaturePlayer'
import { MeadowTile, SandTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, spyOn, test } from 'bun:test'
import { type InstancedMesh, Matrix4, StaticDrawUsage } from 'three'

import { BushActor } from './BushActor'
import { BushRenderer } from './BushRenderer'

test('caches bush matrices until bush membership or terrain changes', async () => {
    const player = new NaturePlayer()
    const meadow = new MeadowTile()
    meadow.height = 1
    const game = new Game(new World([[meadow, new MeadowTile()]]), [])
    const bush = new BushActor(game, player, [0, 0])
    game.addActor(bush)

    const findActors = spyOn(game, 'findActorsByType')
    const getTile = spyOn(game.world, 'getTile')
    const renderer = new BushRenderer(game)
    try {
        renderer.render()
        const mesh = () => renderer.group.children[0] as InstancedMesh
        expect(mesh().count).toBe(1)
        const matrix = new Matrix4()
        mesh().getMatrixAt(0, matrix)
        expect(matrix.elements[13]).toBeCloseTo(config.renderer.tileSize)

        const initialVersion = mesh().instanceMatrix.version
        expect(mesh().instanceMatrix.usage).toBe(StaticDrawUsage)
        getTile.mockClear()
        renderer.render()
        renderer.render()
        expect(mesh().instanceMatrix.version).toBe(initialVersion)
        expect(getTile).not.toHaveBeenCalled()

        game.world.setTile([0, 0], new SandTile())
        await Promise.resolve()
        renderer.render()
        expect(mesh().count).toBe(0)

        const raised = new MeadowTile()
        raised.height = 3
        game.world.setTile([0, 0], raised)
        await Promise.resolve()
        renderer.render()
        expect(mesh().count).toBe(1)
        mesh().getMatrixAt(0, matrix)
        expect(matrix.elements[13]).toBeCloseTo(3 * config.renderer.tileSize)

        game.addActor(new BushActor(game, player, [1, 0]))
        await Promise.resolve()
        renderer.render()
        expect(mesh().count).toBe(2)

        game.removeActor(bush)
        await Promise.resolve()
        renderer.render()
        expect(mesh().count).toBe(1)
        mesh().getMatrixAt(0, matrix)
        expect(matrix.elements[12]).toBeCloseTo(config.renderer.tileSize)
        expect(findActors).toHaveBeenCalledTimes(1)
    } finally {
        renderer.destroy()
    }
    expect(game.emitter.listenerCount('actorAdded')).toBe(0)
    expect(game.emitter.listenerCount('actorRemoved')).toBe(0)
    expect(game.world.emitter.listenerCount('tailUpdate')).toBe(0)
})
