import { config } from '+config'
import { TerrainStroke } from '+game/world/TerrainStroke'
import { MeadowTile, WaterTile } from '+game/world/Tile'
import type { RiverSample, RiverSection, WaterRegion } from '+game/world/water'
import { World } from '+game/world/World'

import { expect, test } from 'bun:test'
import { Float32BufferAttribute, type Mesh, Raycaster, Vector3 } from 'three'

import { WaterRenderer } from './WaterRenderer'

test.each([
    {
        region: { kind: 'lake', tiles: [[5, 5]], elevation: 0 } satisfies WaterRegion,
        submerged: [
            [6, 5],
            [6, 6],
        ],
        outside: [9, 5],
    },
    {
        region: {
            kind: 'river',
            sections: [4, 5, 6].map((y) => ({
                center: [5, y],
                halfWidth: 1,
                elevation: 0,
            })),
        } satisfies WaterRegion,
        submerged: [
            [7, 5],
            [3, 5],
        ],
        outside: [9, 5],
    },
    {
        region: {
            kind: 'river',
            axis: 'x',
            sections: [4, 5, 6].map((x) => ({
                center: [x, 5],
                halfWidth: 1,
                elevation: 0,
            })),
        } satisfies WaterRegion,
        submerged: [
            [5, 7],
            [5, 3],
        ],
        outside: [5, 9],
    },
])('covers the submerged bank of a $region.kind', ({ region, submerged, outside }) => {
    const tiles = Array.from({ length: 11 }, () =>
        Array.from({ length: 11 }, () => new MeadowTile()),
    )
    for (const [x, y] of submerged) tiles[y!]![x!]!.height = -0.3
    const renderer = new WaterRenderer(new World(tiles, [region]))
    const scale = config.renderer.tileSize
    const castsOntoWater = ([x, z]: readonly number[]) => {
        const ray = new Raycaster(
            new Vector3(x! * scale, 2, z! * scale),
            new Vector3(0, -1, 0),
        )
        return ray.intersectObjects(renderer.group.children).length > 0
    }

    expect(submerged.map(castsOntoWater)).toEqual([true, true])
    expect(castsOntoWater(outside)).toBe(false)
    renderer.destroy()
})

test.each(['x', 'y'] as const)(
    'shares waterfall seam vertices in a river along %s',
    (axis) => {
        const sections: RiverSection[] = [5, 4.9, 1.7, 1.6].map((elevation, i) => ({
            center: axis === 'x' ? [i + 3, 5] : [5, i + 3],
            halfWidth: 1 + i * 1.25,
            elevation,
        }))
        const tiles = Array.from({ length: 11 }, () =>
            Array.from({ length: 11 }, () => new MeadowTile()),
        )
        const renderer = new WaterRenderer(
            new World(tiles, [{ kind: 'river', axis, sections }]),
        )
        const geometry = (renderer.group.children[0] as Mesh).geometry
        const indices = Array.from(geometry.getIndex()!.array)
        const [upper, falls, lower] = geometry.groups
        expect(geometry.groups.map((group) => group.materialIndex)).toEqual([0, 1, 0])
        const sharedVertices = (a: typeof falls, b: typeof falls) => {
            const sheet = new Set(indices.slice(a!.start, a!.start + a!.count))
            return indices
                .slice(b!.start, b!.start + b!.count)
                .filter((index) => sheet.has(index))
        }
        expect(sharedVertices(falls, upper).length).toBeGreaterThan(2)
        expect(sharedVertices(falls, lower).length).toBeGreaterThan(2)

        const position = geometry.getAttribute('position')
        const stride = position.count / sections.length
        const cross =
            axis === 'x' ? position.getZ.bind(position) : position.getX.bind(position)
        for (let i = 1; i < position.count; i++) {
            if (i % stride !== 0) {
                expect(cross(i) - cross(i - 1)).toBeLessThanOrEqual(
                    0.801 * config.renderer.tileSize,
                )
            }
        }
        const falling = geometry.getAttribute('falling')
        expect(falling).toBeInstanceOf(Float32BufferAttribute)
        expect(falling.itemSize).toBe(1)
        expect(falling.count).toBe(position.count)
        for (let i = 0; i < falling.count; i++) {
            expect(falling.getX(i)).toBe(i >= stride && i < 3 * stride ? 1 : 0)
        }

        const base = position.array.slice()
        renderer.render({ elapsedTime: 1, deltaTime: 0.016 })
        expect(position.array).toEqual(base)
        renderer.destroy()
    },
)

test('trims a tributary to the edge of the main channel', () => {
    const sections: RiverSection[] = [0, 1, 2, 3].map((row) => ({
        center: [7, row + 3],
        halfWidth: 1,
        elevation: 4 - row * 0.1,
    }))
    const tributary = sections.map((section, index): RiverSection => ({
        ...section,
        center: [[15, 12, 10, 7][index]!, section.center[1]],
    }))
    const tiles = Array.from({ length: 20 }, () =>
        Array.from({ length: 20 }, () => new MeadowTile()),
    )
    const renderer = new WaterRenderer(
        new World(tiles, [{ kind: 'river', sections, tributaries: [tributary] }]),
    )
    const geometry = (renderer.group.children[0] as Mesh).geometry
    const position = geometry.getAttribute('position')
    const stride = position.count / (sections.length + tributary.length)
    const firstBranchVertex = (sections.length + 1) * stride
    const mainEdge = 2 * stride - 1

    expect(position.getX(firstBranchVertex)).toBe(position.getX(mainEdge))
    expect(position.getY(firstBranchVertex)).toBe(position.getY(mainEdge))
    expect(position.getZ(firstBranchVertex)).toBe(position.getZ(mainEdge))
    expect(position.getX(firstBranchVertex + 1)).toBeGreaterThan(position.getX(mainEdge))
    renderer.destroy()
})

test.each([false, true])(
    'renders waterfall material only at a marked channel drop (%s)',
    (marked) => {
        const tiles = Array.from({ length: 4 }, () =>
            Array.from({ length: 4 }, () => new MeadowTile()),
        )
        const samples: RiverSample[] = [0, 1, 2].flatMap((y) =>
            [0, 1, 2].map((x): RiverSample => [
                x,
                y,
                y === 0 ? 3 : 0,
                marked && x < 2 && y < 2 ? true : undefined,
            ]),
        )
        const renderer = new WaterRenderer(
            new World(tiles, [{ kind: 'drainage', samples }]),
        )
        const geometry = (renderer.group.children[0] as Mesh).geometry
        expect(geometry.getAttribute('position').count).toBe(9)
        expect(geometry.getIndex()!.count).toBe(24)
        expect(
            geometry.groups.map(({ materialIndex, count }) => [materialIndex, count]),
        ).toEqual(
            marked
                ? [
                      [0, 18],
                      [1, 6],
                  ]
                : [[0, 24]],
        )
        renderer.destroy()
    },
)

test('updates painted water geometry and masks drained water from the original mesh', async () => {
    const tiles = Array.from({ length: 8 }, () =>
        Array.from({ length: 10 }, () => new MeadowTile()),
    )
    const region: WaterRegion = { kind: 'lake', tiles: [[3, 5]], elevation: 1 }
    tiles[2]![7]!.height = 5
    const world = new World(tiles, [region])
    const renderer = new WaterRenderer(world)
    const generatedMesh = renderer.group.children[0]
    const mask = renderer['terrainWaterMask'].image.data as Uint8Array

    world.setTerrainTile([3, 5], new MeadowTile(), null)
    world.setTerrainTile([6, 2], Object.assign(new WaterTile(), { height: 1.5 }), 2)
    await Promise.resolve()

    expect(mask[5 * 10 + 3]).toBe(0)
    expect(mask[2 * 10 + 6]).toBe(0)
    expect(mask[5 * 10 + 4]).toBe(255)
    expect(renderer.group.children[0]).toBe(generatedMesh)
    const painted = renderer.group.children[1] as Mesh
    expect(painted.geometry.getAttribute('position').count).toBeGreaterThan(4)
    const positions = painted.geometry.getAttribute('position')
    const peak = Math.max(
        ...Array.from({ length: positions.count }, (_, i) => positions.getY(i)),
    )
    expect(peak).toBeCloseTo(2 * config.renderer.tileSize)

    const eastShore = (mesh: Mesh) => {
        const attribute = mesh.geometry.getAttribute('position')
        const scale = config.renderer.tileSize
        const points = Array.from({ length: attribute.count }, (_, i) => ({
            x: attribute.getX(i) / scale,
            y: attribute.getZ(i) / scale,
        }))
        return Math.max(
            ...points.filter(({ y }) => Math.abs(y - 2) < 0.001).map(({ x }) => x),
        )
    }
    const steepShore = eastShore(painted)
    expect(steepShore).toBeCloseTo(6 + 0.5 / 3.5)
    world.setTile([7, 2], Object.assign(new MeadowTile(), { height: 2.2 }))
    await Promise.resolve()
    expect(eastShore(renderer.group.children[1] as Mesh)).toBeGreaterThan(steepShore)

    world.setTerrainTile([6, 2], new MeadowTile(), null)
    await Promise.resolve()
    expect(renderer.group.children).toEqual([generatedMesh!])
    renderer.destroy()
})

test('caps suspended water from older saves and tucks a downhill shore into the bank', () => {
    const tiles = Array.from({ length: 5 }, () =>
        Array.from({ length: 7 }, () => Object.assign(new MeadowTile(), { height: 0 })),
    )
    const world = new World(tiles, [])
    world.setTerrainTile([2, 2], Object.assign(new WaterTile(), { height: 8 }), 9)
    world.setTerrainTile([3, 2], Object.assign(new WaterTile(), { height: 2 }), 9)
    const restored = World.fromJSON(world.toJSON())
    const renderer = new WaterRenderer(restored)
    const mesh = renderer.group.children[0] as Mesh
    const positions = mesh.geometry.getAttribute('position')
    const scale = config.renderer.tileSize
    const points = Array.from({ length: positions.count }, (_, i) => ({
        x: positions.getX(i) / scale,
        height: positions.getY(i) / scale,
        y: positions.getZ(i) / scale,
    }))
    const lowerChannel = points.find(
        ({ x, y }) => Math.abs(x - 3) < 0.001 && Math.abs(y - 2) < 0.001,
    )
    const downhillEdge = points.find(({ x, y }) => x > 3.001 && Math.abs(y - 2) < 0.001)
    expect(lowerChannel?.height).toBeCloseTo(3.5)
    expect(downhillEdge?.height).toBeLessThan(2)
    expect(mesh.geometry.groups.some(({ materialIndex }) => materialIndex === 1)).toBe(
        true,
    )
    renderer.destroy()
})

test.each([true, false])(
    'connects water with falls only when the levels differ (%s)',
    async (drop) => {
        const tiles = Array.from({ length: 10 }, () =>
            Array.from({ length: 12 }, () =>
                Object.assign(new MeadowTile(), { height: 1 }),
            ),
        )
        const level = drop ? 3 : 0.7
        if (drop) for (let x = 4; x < 7; x++) tiles[5]![x]!.height = 2
        tiles[5]![3] = Object.assign(new WaterTile(), { height: level - 0.5 })
        const world = new World(tiles, [
            { kind: 'lake', tiles: [[3, 5]], elevation: level },
        ])
        const brush = {
            tool: 'water',
            size: 1,
            strength: 0.4,
            noise: 0,
            followTerrain: false,
        } as const
        new TerrainStroke(world, brush, [7, 5]).apply([7, 5])
        const renderer = new WaterRenderer(world)
        expect(
            (renderer.group.children[1] as Mesh).geometry.groups.map(
                (group) => group.materialIndex,
            ),
        ).toEqual([0])

        const connection = new TerrainStroke(world, brush, [3, 5])
        connection.apply([3, 5])
        connection.apply([7, 5])
        await Promise.resolve()

        expect(world.getTerrainWater([5, 5])).toBe(level)
        expect(world.getTerrainWater([7, 5])).toBe(0.7)
        const painted = (renderer.group.children[1] as Mesh).geometry
        expect(painted.groups.map((group) => group.materialIndex)).toEqual(
            drop ? [0, 1] : [0],
        )
        expect(Array.from(painted.getAttribute('falling').array).includes(1)).toBe(drop)

        const restored = new WaterRenderer(World.fromJSON(world.toJSON()))
        expect((restored.group.children[1] as Mesh).geometry.groups).toEqual(
            painted.groups,
        )
        renderer.destroy()
        restored.destroy()
    },
)
