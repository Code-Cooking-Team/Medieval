import { actorByType } from '+game/actors'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { ActorType, type Position } from '+game/types'
import { MeadowTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { expect, spyOn, test } from 'bun:test'
import { PointLight } from 'three'

import { TorchActor } from './TorchActor'
import { TorchRenderer } from './TorchRenderer'

function fixture() {
    const player = new HumanPlayer()
    const world = new World([[new MeadowTile(), new MeadowTile()]])
    return { player, game: new Game(world, [player]) }
}

test('spawns a non-blocking torch and restores it from game JSON', () => {
    const { game, player } = fixture()
    const position: Position = [1, 0]
    const tile = game.world.getTile(position)
    const torch = game.spawnActor(
        actorByType[ActorType.Torch].actorClass,
        player,
        position,
    )!

    expect(torch).toBeInstanceOf(TorchActor)
    expect(game.world.getTile(position)).toBe(tile)
    expect(tile.canWalk).toBe(true)

    const loaded = Game.fromJSON(JSON.parse(JSON.stringify(game.toJSON())))
    const restored = loaded.getActorById(torch.id)!

    expect(restored).toBeInstanceOf(TorchActor)
    expect(restored.player).toBe(loaded.players[0]!)
    expect(restored.toJSON()).toEqual(torch.toJSON())
    expect(loaded.world.getTile(position).canWalk).toBe(true)
})

test('attaches one point light per torch and disposes it on removal or renderer destruction', async () => {
    const { game, player } = fixture()
    const first = game.spawnActor(TorchActor, player, [0, 0])!
    const renderer = new TorchRenderer(game, player)
    const lights = () =>
        renderer.group
            .getObjectsByProperty('type', 'PointLight')
            .filter((object) => object instanceof PointLight)

    renderer.init()
    expect(lights()).toHaveLength(1)

    const added = game.emitter.once('actorAdded')
    game.spawnActor(TorchActor, player, [1, 0])
    await added
    expect(lights()).toHaveLength(2)

    const [firstLight, secondLight] = lights()
    const disposeFirst = spyOn(firstLight!, 'dispose')
    const disposeSecond = spyOn(secondLight!, 'dispose')
    const removed = game.emitter.once('actorRemoved')
    game.removeActor(first)
    await removed

    expect(disposeFirst).toHaveBeenCalledTimes(1)
    expect(lights()).toEqual([secondLight!])

    renderer.destroy()
    expect(disposeFirst).toHaveBeenCalledTimes(1)
    expect(disposeSecond).toHaveBeenCalledTimes(1)
    expect(lights()).toHaveLength(0)
})
