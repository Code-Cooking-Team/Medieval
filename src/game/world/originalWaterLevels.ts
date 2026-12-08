import { SHORE_OVERLAP } from './water'
import type { World } from './World'

export function createOriginalWaterLevels(world: World) {
    const [width, height] = world.getSize()
    const levels = new Map<number, number>()
    for (const region of world.waterRegions) {
        if (region.kind === 'drainage') {
            for (const [x, y, elevation] of region.samples)
                levels.set(y * width + x, elevation)
        } else if (region.kind === 'lake') {
            for (const [x, y] of region.tiles) levels.set(y * width + x, region.elevation)
        } else {
            const along = region.axis === 'x' ? 0 : 1
            const cross = 1 - along
            const limit = (along === 0 ? height : width) - 1
            for (const sections of [region.sections, ...(region.tributaries ?? [])]) {
                for (const { center, halfWidth, elevation } of sections) {
                    const reach = halfWidth + SHORE_OVERLAP
                    const start = Math.max(0, Math.ceil(center[cross]! - reach))
                    const end = Math.min(limit, Math.floor(center[cross]! + reach))
                    for (let offset = start; offset <= end; offset++) {
                        const x = along === 0 ? center[along] : offset
                        const y = along === 0 ? offset : center[along]
                        const index = Math.round(y) * width + Math.round(x)
                        if (!levels.has(index)) levels.set(index, elevation)
                    }
                }
            }
        }
    }
    return levels
}
