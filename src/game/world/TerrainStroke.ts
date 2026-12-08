import type { Position } from '+game/types'

import { createTerrainNoise, smooth } from './terrainNoise'
import {
    ForestTile,
    MeadowTile,
    OvergrownTile,
    RockTile,
    SandTile,
    StepTile,
    type Tile,
    WaterTile,
} from './Tile'
import { TileType } from './types'
import type { World } from './World'

const paintTiles = {
    grass: MeadowTile,
    forest: ForestTile,
    sand: SandTile,
    stone: StepTile,
    water: WaterTile,
}

export const MAX_TERRAIN_BRUSH_SIZE = 25

export interface TerrainBrush {
    tool: 'raise' | 'lower' | 'smooth' | keyof typeof paintTiles
    size: number
    noise: number
    strength: number
}

type SculptTool = Exclude<TerrainBrush['tool'], keyof typeof paintTiles>

export const isSculptBrush = (tool: TerrainBrush['tool']): tool is SculptTool =>
    tool === 'raise' || tool === 'lower' || tool === 'smooth'

function offsetTileHeight(tile: Tile, delta: number): Tile {
    return Object.assign(Object.create(Object.getPrototypeOf(tile)) as Tile, tile, {
        height: tile.height + delta,
        previousTile: tile.previousTile && offsetTileHeight(tile.previousTile, delta),
    })
}

const adjacent: Position[] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
]

export class TerrainStroke {
    private readonly originalTiles = new Map<number, Tile>()
    private readonly appliedWeights = new Map<number, number>()
    private readonly noise: ReturnType<typeof createTerrainNoise>
    private readonly width: number
    private readonly waterLevel: number
    private lastPosition?: Position

    constructor(
        private readonly world: World,
        private readonly brush: TerrainBrush,
        start: Position,
    ) {
        this.width = world.getSize()[0]
        this.noise = createTerrainNoise((world.seed ?? 0) ^ 0x23dad7)
        const tile = world.getTile(start)
        this.waterLevel =
            world.getTerrainWater(start) ??
            (tile.type === TileType.Water
                ? (world.getOriginalWaterLevel(start) ?? tile.height + 0.6)
                : tile.height - 0.3)
    }

    public apply(end: Position, protectedTiles: ReadonlySet<number> = new Set()) {
        const [startX, startY] = this.lastPosition ?? end
        const dx = end[0] - startX
        const dy = end[1] - startY
        const steps = Math.max(Math.abs(dx), Math.abs(dy), 1)
        const radius = this.brush.size / 2
        const { tool } = this.brush
        const sculpt = isSculptBrush(tool)
        const candidates = new Map<number, { position: Position; weight: number }>()
        const edgeVariation = radius >= 2.5 ? radius * this.brush.noise * 0.26 : 0
        const reach = Math.floor(radius + edgeVariation)
        for (let step = this.lastPosition ? 1 : 0; step <= steps; step++) {
            const cx = Math.round(startX + (dx * step) / steps)
            const cy = Math.round(startY + (dy * step) / steps)
            for (let y = cy - reach; y <= cy + reach; y++) {
                for (let x = cx - reach; x <= cx + reach; x++) {
                    const distance = Math.hypot(x - cx, y - cy)
                    if (distance >= radius + edgeVariation) continue
                    const tile = this.world.hasTile([x, y])
                    if (!tile || !this.canEdit(tile, sculpt)) continue
                    const index = this.index(x, y)
                    if (protectedTiles.has(index)) continue
                    const localRadius =
                        radius + edgeVariation * this.noise.layered(x / 4, y / 4)
                    if (distance >= localRadius) continue
                    const edge = smooth(1 - distance / localRadius)
                    const weight =
                        sculpt || tool === 'water'
                            ? Math.pow(edge, 1.45 - 1.125 * this.brush.strength)
                            : 1
                    if (
                        weight <= (this.appliedWeights.get(index) ?? 0) ||
                        weight <= (candidates.get(index)?.weight ?? 0)
                    )
                        continue
                    candidates.set(index, { position: [x, y], weight })
                    if (!this.originalTiles.has(index))
                        this.originalTiles.set(index, tile)
                }
            }
        }
        this.lastPosition = end
        this.world.batchTileUpdates(() => {
            const cliffCandidates = new Set<number>()
            for (const [index, { position, weight }] of candidates) {
                this.appliedWeights.set(index, weight)
                const original = this.originalTiles.get(index)!
                const oldHeight = this.world.getTile(position).height
                if (sculpt) this.sculpt(position, original, weight)
                else this.paint(position, original, tool, weight)
                if (oldHeight === this.world.getTile(position).height) continue
                cliffCandidates.add(index)
                for (const [dx, dy] of adjacent) {
                    const [x, y] = position
                    if (this.world.hasTile([x + dx, y + dy]))
                        cliffCandidates.add(this.index(x + dx, y + dy))
                }
            }
            this.updateCliffs(cliffCandidates, protectedTiles)
        })
    }

    public breakPath() {
        this.lastPosition = undefined
    }

    private canEdit(tile: Tile, sculpt: boolean) {
        if (
            tile.buildingId ||
            tile.type === TileType.Inside ||
            tile.type === TileType.Wall
        )
            return false
        if (tile instanceof RockTile)
            return !sculpt && tile.rockSize === 1 && !tile.previousTile
        // Large rock footprints also reserve the ground around their center.
        return tile.canWalk || (!sculpt && tile.type === TileType.Water)
    }

    private sculpt([x, y]: Position, tile: Tile, weight: number) {
        const variation = this.noise.layered(x / 4.5, y / 4.5)
        const noise = this.brush.noise * variation
        let delta: number
        if (this.brush.tool === 'smooth') {
            let total = 0
            let count = 0
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const neighbor = this.world.hasTile([x + dx, y + dy])
                    if (!neighbor || neighbor.type === TileType.Water) continue
                    const original = this.originalTiles.get(this.index(x + dx, y + dy))
                    total += (original ?? neighbor).height
                    count++
                }
            }
            delta =
                (total / count - tile.height) * Math.min(1, this.brush.strength * 1.75) +
                noise * 0.16
        } else {
            const direction = this.brush.tool === 'raise' ? 1 : -1
            delta = direction * 2 * this.brush.strength * (1 + noise * 0.75)
        }
        const offset = delta * weight
        if (tile.height + offset === this.world.getTile([x, y]).height) return
        this.world.setTile([x, y], offsetTileHeight(tile, offset))
    }

    private paint(
        position: Position,
        original: Tile,
        tool: keyof typeof paintTiles,
        weight: number,
    ) {
        const tile = new paintTiles[tool]()
        if (
            tile.type === original.type &&
            !(tile instanceof StepTile && original.previousTile)
        )
            return
        tile.height = original.height
        if (tile instanceof WaterTile) {
            const depth = 0.24 + weight * (0.25 + 0.95 * this.brush.strength)
            tile.height = Math.min(tile.height, this.waterLevel - depth)
            if (
                tile.height === this.world.getTile(position).height &&
                this.world.getTerrainWater(position) === this.waterLevel
            )
                return
            this.world.setTerrainTile(position, tile, this.waterLevel)
        } else {
            if (tile instanceof StepTile) this.colorStone(position, tile)
            const replacement =
                !(tile instanceof StepTile) &&
                original instanceof OvergrownTile &&
                original.previousTile
                    ? Object.assign(new OvergrownTile(tile), { color: tile.color })
                    : tile
            this.world.setTerrainTile(
                position,
                replacement,
                original.type === TileType.Water ? null : undefined,
            )
        }
    }

    private updateCliffs(
        indices: ReadonlySet<number>,
        protectedTiles: ReadonlySet<number>,
    ) {
        for (const index of indices) {
            if (protectedTiles.has(index)) continue
            const position: Position = [
                index % this.width,
                Math.floor(index / this.width),
            ]
            const tile = this.world.getTile(position)
            const automaticCliff = tile instanceof StepTile && tile.previousTile
            if (tile.buildingId || (!tile.canBuild && !automaticCliff)) continue
            if (tile instanceof StepTile && !automaticCliff) continue
            const [x, y] = position
            const threshold = 1.15 + this.noise.sample(x / 6, y / 6) * 0.2
            const steep = adjacent.some(([dx, dy]) => {
                const neighbor = this.world.hasTile([x + dx, y + dy])
                return (
                    neighbor &&
                    Math.abs(tile.height - neighbor.height) >
                        (automaticCliff ? threshold - 0.25 : threshold)
                )
            })
            if (steep && !automaticCliff) {
                const cliff = Object.assign(new StepTile(tile), { height: tile.height })
                this.colorStone(position, cliff)
                this.world.setTile(position, cliff)
            } else if (!steep && automaticCliff) {
                this.world.setTile(position, automaticCliff)
            }
        }
    }

    private colorStone([x, y]: Position, tile: StepTile) {
        const tint = Math.round(32 * (0.5 + 0.5 * this.noise.layered(x / 5, y / 5)))
        tile.color = ((63 + tint) << 16) | ((64 + tint) << 8) | (66 + tint)
        tile.treeChance = 0
    }

    private index(x: number, y: number) {
        return y * this.width + x
    }
}
