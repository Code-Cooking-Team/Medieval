import { config } from '+config'
import { Game } from '+game/Game'
import { HumanPlayer } from '+game/player/HumanPlayer'
import { type Position } from '+game/types'
import { MeadowTile } from '+game/world/Tile'
import { World } from '+game/world/World'

import { afterEach, describe, expect, it } from 'bun:test'
import { PerspectiveCamera, PointLight, SpotLight } from 'three'

import { GuildhallActor } from './GuildhallActor'
import { GuildhallRenderer } from './GuildhallRenderer'

function createTestSetup(positions: Position[]) {
    const player = new HumanPlayer()
    const tiles = Array.from({ length: 80 }, () =>
        Array.from({ length: 80 }, () => new MeadowTile()),
    )
    const world = new World(tiles)
    const game = new Game(world, [player])
    for (const position of positions) {
        game.spawnActor(GuildhallActor, player, position)
    }
    const renderer = new GuildhallRenderer(game, player)
    renderer.init()
    return { game, player, renderer }
}

function getHearthLights(renderer: GuildhallRenderer) {
    const spots: SpotLight[] = []
    const points: PointLight[] = []
    renderer.group.traverse((node) => {
        if (node instanceof SpotLight) spots.push(node)
        if (node instanceof PointLight) points.push(node)
    })
    return { spots, points }
}

describe('GuildhallRenderer hearth shadows', () => {
    const originalLight = config.renderer.light
    const originalShadowType = config.renderer.shadowType

    afterEach(() => {
        config.renderer.light = originalLight
        config.renderer.shadowType = originalShadowType
    })

    it('uses a fixed SpotLight shadow pool plus shadowless clustered PointLights without toggling castShadow', () => {
        config.renderer.light = true
        config.renderer.shadowType = 'single'
        const { renderer } = createTestSetup([[20, 20]])

        const ts = config.renderer.tileSize
        const camera = new PerspectiveCamera(60, 1, 0.1, 350)
        camera.position.set(20 * ts, 8 * ts, 32 * ts)
        camera.lookAt(20 * ts, 0, 20 * ts)
        camera.updateMatrixWorld()

        renderer.render({ deltaTime: 0.016, elapsedTime: 1 }, camera)

        const { spots, points } = getHearthLights(renderer)
        expect(points).toHaveLength(1)
        expect(points[0]!.castShadow).toBe(false)

        // Pool always has 2 SpotLights with constant castShadow=true to avoid shader recompilations.
        expect(spots).toHaveLength(2)
        expect(spots.every((spot) => spot.castShadow && spot.visible)).toBe(true)

        const active = spots.filter((spot) => spot.intensity > 0)
        const parked = spots.filter((spot) => spot.intensity === 0)
        expect(active).toHaveLength(1)
        expect(parked).toHaveLength(1)
        expect(active[0]!.shadow.autoUpdate).toBe(true)
        expect(active[0]!.shadow.camera.far).toBeLessThanOrEqual(16 * ts)
        expect(parked[0]!.shadow.autoUpdate).toBe(false)
        // Close up, fill light dims down while SpotLight carries the main courtyard beam.
        expect(points[0]!.intensity).toBeLessThan(75 * ts ** 2)

        // Move camera far away: castShadow stays true (no shader recompile), slot parks,
        // and the fast clustered PointLight takes over at full brightness.
        camera.position.set(70 * ts, 8 * ts, 70 * ts)
        camera.lookAt(70 * ts, 0, 60 * ts)
        camera.updateMatrixWorld()
        renderer.render({ deltaTime: 0.016, elapsedTime: 2 }, camera)

        expect(spots.every((spot) => spot.castShadow && spot.visible)).toBe(true)
        expect(spots.every((spot) => spot.intensity === 0)).toBe(true)
        expect(spots.every((spot) => !spot.shadow.autoUpdate)).toBe(true)
        expect(points[0]!.intensity).toBeCloseTo(75 * ts ** 2)

        renderer.destroy()
    })

    it('assigns at most 2 pooled shadow SpotLights to the closest visible Guildhalls', () => {
        config.renderer.light = true
        config.renderer.shadowType = 'single'
        const { renderer } = createTestSetup([
            [14, 20],
            [26, 20],
            [38, 20],
            [70, 70],
            [20, 60],
        ])

        const ts = config.renderer.tileSize
        const camera = new PerspectiveCamera(60, 1.5, 0.1, 350)
        camera.position.set(22 * ts, 8 * ts, 34 * ts)
        camera.lookAt(22 * ts, 0, 20 * ts)
        camera.updateMatrixWorld()

        renderer.render({ deltaTime: 0.016, elapsedTime: 1 }, camera)

        const { spots, points } = getHearthLights(renderer)
        expect(points).toHaveLength(5)
        expect(spots).toHaveLength(2)
        expect(spots.every((spot) => spot.intensity > 0 && spot.shadow.autoUpdate)).toBe(
            true,
        )

        renderer.destroy()
    })
})
