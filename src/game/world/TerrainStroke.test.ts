import { expect, test } from 'bun:test'

import { TerrainStroke } from './TerrainStroke'
import { MeadowTile, OvergrownTile, WaterTile } from './Tile'
import { TileType } from './types'
import { World } from './World'

function flatWorld() {
    return new World(
        Array.from({ length: 15 }, () =>
            Array.from({ length: 15 }, () =>
                Object.assign(new MeadowTile(), { height: 2 }),
            ),
        ),
        [],
        18,
    )
}

test('drags a continuous falloff brush and applies each height change once per stroke', async () => {
    const world = flatWorld()
    let batches = 0
    world.emitter.on('tailUpdate', () => {
        batches++
    })
    const brush = new TerrainStroke(
        world,
        { tool: 'raise', size: 3, noise: 0, strength: 0.4 },
        [2, 4],
    )
    brush.apply([2, 4])
    brush.apply([8, 4])
    brush.apply([8, 4])

    for (let x = 2; x <= 8; x++) expect(world.getTile([x, 4]).height).toBeCloseTo(2.8)
    expect(world.getTile([5, 5]).height).toBeGreaterThan(2)
    expect(world.getTile([5, 5]).height).toBeLessThan(2.8)
    expect(world.getTile([5, 6]).height).toBe(2)
    await Promise.resolve()
    expect(batches).toBe(2)

    new TerrainStroke(
        world,
        { tool: 'lower', size: 1, noise: 0, strength: 0.4 },
        [5, 4],
    ).apply([5, 4])
    expect(world.getTile([5, 4]).height).toBeCloseTo(2)
})

test('smooths with pre-stroke neighbor heights and protects reserved ground', () => {
    const world = flatWorld()
    world.getTile([6, 6]).height = 8
    world.getTile([5, 6]).buildingId = 'building'
    new TerrainStroke(
        world,
        { tool: 'smooth', size: 7, noise: 0, strength: 0.4 },
        [6, 6],
    ).apply([6, 6], new Set([7 + 7 * 15]))

    expect(world.getTile([6, 6]).height).toBeLessThan(8)
    expect(world.getTile([6, 5]).height).toBeCloseTo(world.getTile([7, 6]).height)
    expect(world.getTile([6, 5]).height).toBeGreaterThan(2)
    expect(world.getTile([5, 6]).height).toBe(2)
    expect(world.getTile([7, 7]).height).toBe(2)
})

test('height noise adds seeded variation without reversing the sculpt direction', () => {
    const world = flatWorld()
    const brush = new TerrainStroke(
        world,
        { tool: 'lower', size: 1, noise: 1, strength: 0.4 },
        [0, 0],
    )
    brush.apply([0, 0])
    brush.apply([14, 0])

    const heights = world.tiles[0]!.map((tile) => tile.height)
    expect(new Set(heights).size).toBeGreaterThan(4)
    expect(heights.every((height) => height < 2)).toBe(true)
    expect(world.tiles[1]!.every((tile) => tile.height === 2)).toBe(true)
})

test('preserves sculpting and paint underneath vegetation that can be removed', () => {
    const world = flatWorld()
    const position: [number, number] = [4, 4]
    world.setTile(position, new OvergrownTile(world.getTile(position)))
    new TerrainStroke(
        world,
        { tool: 'raise', size: 1, noise: 0, strength: 0.4 },
        position,
    ).apply(position)
    expect(world.getTile(position).previousTile?.height).toBeCloseTo(2.8)

    new TerrainStroke(
        world,
        { tool: 'sand', size: 1, noise: 0, strength: 0.4 },
        position,
    ).apply(position)
    const vegetation = world.getTile(position)
    expect(vegetation.canBuild).toBe(false)
    expect(vegetation.previousTile?.type).toBe(TileType.Sand)
    expect(vegetation.previousTile?.height).toBeCloseTo(2.8)
})

test('strong strokes steepen brush edges and form cliffs that can be smoothed away', () => {
    const position: [number, number] = [7, 7]
    const soft = flatWorld()
    const strong = flatWorld()
    new TerrainStroke(
        soft,
        { tool: 'raise', size: 3, strength: 0.15, noise: 0 },
        position,
    ).apply(position)
    new TerrainStroke(
        strong,
        { tool: 'raise', size: 3, strength: 1, noise: 0 },
        position,
    ).apply(position)
    const edgeRatio = (world: World) =>
        (world.getTile([8, 7]).height - 2) / (world.getTile(position).height - 2)
    expect(edgeRatio(strong)).toBeGreaterThan(edgeRatio(soft))
    expect(soft.tiles.flat().some(({ type }) => type === TileType.Step)).toBe(false)
    expect(strong.tiles.flat().some(({ type }) => type === TileType.Step)).toBe(true)

    const restored = World.fromJSON(strong.toJSON())
    for (let pass = 0; pass < 3; pass++) {
        new TerrainStroke(
            restored,
            { tool: 'smooth', size: 7, strength: 1, noise: 0 },
            position,
        ).apply(position)
    }
    expect(restored.tiles.flat().some(({ type }) => type === TileType.Step)).toBe(false)
})

test('saves painted water, drained generated water, rocks, and dry paint together', () => {
    const flat = flatWorld()
    const existing = new WaterTile()
    flat.tiles[6]![6] = existing
    const world = new World(flat.tiles)
    new TerrainStroke(
        world,
        { tool: 'grass', size: 1, noise: 0, strength: 0.4 },
        [6, 6],
    ).apply([6, 6])
    new TerrainStroke(
        world,
        { tool: 'water', size: 3, noise: 0, strength: 0.4 },
        [8, 8],
    ).apply([8, 8])
    new TerrainStroke(
        world,
        { tool: 'stone', size: 1, noise: 0, strength: 0.4 },
        [10, 10],
    ).apply([10, 10])
    new TerrainStroke(
        world,
        { tool: 'sand', size: 1, noise: 0, strength: 0.4 },
        [1, 1],
    ).apply([1, 1])
    new TerrainStroke(
        world,
        { tool: 'forest', size: 1, noise: 0, strength: 0.4 },
        [0, 0],
    ).apply([0, 0])

    const restored = World.fromJSON(JSON.parse(JSON.stringify(world.toJSON())))
    expect(restored.waterRegions).toEqual(world.waterRegions)
    expect(restored.getTerrainWater([6, 6])).toBeNull()
    expect(restored.getTile([6, 6]).type).toBe(TileType.Meadow)
    expect(restored.getTile([8, 8]).canWalk).toBe(false)
    expect(restored.getTerrainWater([8, 8])).toBe(restored.getTerrainWater([8, 9]))
    expect(restored.getTerrainWater([8, 8])).toBeGreaterThan(
        restored.getTile([8, 8]).height,
    )
    expect(restored.getTile([10, 10]).type).toBe(TileType.Step)
    expect(restored.getTile([10, 10]).canBuild).toBe(false)
    expect(restored.getTile([1, 1]).type).toBe(TileType.Sand)
    expect(restored.getTile([0, 0]).type).toBe(TileType.Forest)
})

test('a water stroke descends with the terrain and cuts a bed at each level', () => {
    const world = flatWorld()
    for (let x = 2; x <= 10; x++) {
        world.getTile([x, 7]).height = x < 5 ? 12 : x < 8 ? 7 : 2
    }
    const stroke = new TerrainStroke(
        world,
        { tool: 'water', size: 1, noise: 0, strength: 0.4 },
        [2, 7],
    )
    stroke.apply([2, 7])
    stroke.apply([10, 7])
    const levels = [2, 5, 8].map((x) => world.getTerrainWater([x, 7]))
    expect(levels).toEqual([11.7, 6.7, 1.7])
    for (const [i, x] of [2, 5, 8].entries()) {
        const depth = levels[i]! - world.getTile([x, 7]).height
        expect(depth).toBeGreaterThan(0.5)
        expect(depth).toBeLessThan(1.5)
    }
})

test('fixed-level water crosses shallow terrain and leaves deep drops dry', () => {
    const world = flatWorld()
    for (let x = 2; x <= 8; x++) {
        world.getTile([x, 7]).height = x < 5 ? 7 : x < 7 ? 6 : 1
    }
    const stroke = new TerrainStroke(
        world,
        {
            tool: 'water',
            size: 1,
            noise: 0,
            strength: 0.4,
            followTerrain: false,
        },
        [2, 7],
    )
    stroke.apply([2, 7])
    stroke.apply([8, 7])
    expect(world.getTerrainWater([5, 7])).toBe(6.7)
    expect(world.getTerrainWater([7, 7])).toBeUndefined()
    expect(world.getTile([7, 7]).height).toBe(1)
})

test('flattens high and low ground to the chosen elevation while retaining cliffs at steep edges', () => {
    const world = flatWorld()
    world.getTile([5, 7]).height = 10
    world.getTile([6, 7]).height = -4
    const stroke = new TerrainStroke(
        world,
        {
            tool: 'flatten',
            size: 5,
            noise: 1,
            strength: 1,
            targetHeight: 6.25,
        },
        [5, 7],
    )
    stroke.apply([5, 7])
    stroke.apply([9, 7])
    for (let x = 5; x <= 9; x++) expect(world.getTile([x, 7]).height).toBe(6.25)
    expect(world.getTile([5, 5]).type).toBe(TileType.Step)
    expect(world.getTile([5, 3]).height).toBe(2)
})
