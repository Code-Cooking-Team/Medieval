import { createTerrainNoise, mix } from '+game/world/terrainNoise'
import { TileType } from '+game/world/types'
import type { World } from '+game/world/World'

import type { createDiagonalPicker } from './DiagonalsPlaneGeometry'

interface Corner {
    x: number
    y: number
    bed: number
    level?: number
}

export function createTerrainWaterSurface(
    world: World,
    mask: Uint8Array,
    pickDiagonal: ReturnType<typeof createDiagonalPicker>,
) {
    const [width, height] = world.getSize()
    const shoreNoise = createTerrainNoise((world.seed ?? 0) ^ 0x7cac5d)
    const squares = new Set<number>()
    for (const [x, y] of world.terrainWaterEdits()) {
        for (let top = Math.max(0, y - 1); top <= Math.min(height - 2, y); top++) {
            for (let left = Math.max(0, x - 1); left <= Math.min(width - 2, x); left++) {
                squares.add(top * width + left)
            }
        }
    }

    const vertices: number[] = []
    const indices: number[] = []
    const falls: number[] = []
    const fallingVertices: number[] = []
    const shoreVertices: number[] = []
    const vertexIds = new Map<string, number>()
    const addVertex = (key: string, x: number, level: number, y: number) => {
        const existing = vertexIds.get(key)
        if (existing !== undefined) return existing
        const index = vertices.length / 3
        vertexIds.set(key, index)
        vertices.push(x, level, y)
        return index
    }

    const cornerAt = (x: number, y: number): Corner => {
        const tile = world.getTile([x, y])
        const edit = world.getTerrainWater([x, y])
        const original =
            tile.type === TileType.Water ? world.getOriginalWaterLevel([x, y]) : undefined
        return {
            x,
            y,
            bed: tile.height,
            level: edit === undefined ? original : world.getPaintedWaterLevel([x, y]),
        }
    }
    const cornerVertex = ({ x, y, level }: Corner) => addVertex(`${x},${y}`, x, level!, y)

    const shoreVertex = (wet: Corner, dry: Corner) => {
        const level = wet.level!
        const depth = Math.max(0.06, level - wet.bed)
        const exposed = dry.bed - level
        // At natural banks the interpolated edge meets the terrain. On banks below
        // the waterline, use spatial noise to stagger the reach of adjacent edges.
        const margin = 0.26 + shoreNoise.layered(dry.x / 3, dry.y / 3) * 0.16
        const reach = depth / (depth + Math.max(margin, Math.abs(exposed)))
        const edgeHeight = Math.min(level, mix(wet.bed, dry.bed, reach))
        const index = addVertex(
            `${wet.x},${wet.y}:${dry.x},${dry.y}`,
            mix(wet.x, dry.x, reach),
            edgeHeight,
            mix(wet.y, dry.y, reach),
        )
        shoreVertices[index] = 1
        return index
    }

    const addTriangle = (triangle: [Corner, Corner, Corner]) => {
        const wetLevels = triangle.flatMap(({ level }) =>
            level === undefined ? [] : [level],
        )
        if (!wetLevels.length) return
        const falling = Math.max(...wetLevels) - Math.min(...wetLevels) > 0.45
        const polygon: number[] = []
        for (let i = 0; i < 3; i++) {
            const from = triangle[i]!
            const to = triangle[(i + 1) % 3]!
            if (from.level !== undefined) {
                polygon.push(cornerVertex(from))
                if (to.level === undefined) polygon.push(shoreVertex(from, to))
            } else if (to.level !== undefined) {
                polygon.push(shoreVertex(to, from))
            }
        }
        const target = falling ? falls : indices
        for (let i = 1; i < polygon.length - 1; i++) {
            target.push(polygon[0]!, polygon[i]!, polygon[i + 1]!)
        }
        if (falling) for (const index of polygon) fallingVertices[index] = 1
    }

    for (const square of squares) {
        mask[square] = 0
        const x = square % width
        const y = Math.floor(square / width)
        const a = cornerAt(x, y)
        const b = cornerAt(x, y + 1)
        const c = cornerAt(x + 1, y + 1)
        const d = cornerAt(x + 1, y)
        if (pickDiagonal(x, y) === 'right') {
            addTriangle([a, b, d])
            addTriangle([b, c, d])
        } else {
            addTriangle([a, b, c])
            addTriangle([a, c, d])
        }
    }
    return { vertices, indices, falls, fallingVertices, shoreVertices }
}

export type TerrainWaterSurface = ReturnType<typeof createTerrainWaterSurface>
