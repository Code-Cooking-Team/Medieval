import { MAX_STEP_HEIGHT } from '+game/core/StandingSurfaces'
import { type Position } from '+game/types'

export type WallLink = { dx: number; dz: number; rise: number }

const directions: readonly Position[] = [
    [1, 0],
    [0, 1],
    [1, 1],
    [-1, 1],
    [-1, 0],
    [0, -1],
    [-1, -1],
    [1, -1],
]

export const wallTileKey = (position: Position) => position.join(',')

export function findWallLinks(
    [x, z]: Position,
    height: number,
    neighborHeight: (position: Position) => number | undefined,
    ownsLink: (position: Position) => boolean,
): WallLink[] {
    const hasCornerRoute = (dx: number, dz: number, endHeight: number) => {
        if (!dx || !dz) return false
        return [neighborHeight([x + dx, z]), neighborHeight([x, z + dz])].some(
            (sideHeight) =>
                sideHeight !== undefined &&
                Math.abs(sideHeight - height) <= MAX_STEP_HEIGHT &&
                Math.abs(sideHeight - endHeight) <= MAX_STEP_HEIGHT,
        )
    }

    return directions.flatMap(([dx, dz]) => {
        const neighbor: Position = [x + dx, z + dz]
        if (!ownsLink(neighbor)) return []
        const endHeight = neighborHeight(neighbor)
        if (
            endHeight === undefined ||
            Math.abs(endHeight - height) > MAX_STEP_HEIGHT * Math.hypot(dx, dz)
        )
            return []
        // The two orthogonal joins already close this corner.
        if (hasCornerRoute(dx, dz, endHeight)) return []
        return [{ dx, dz, rise: endHeight - height }]
    })
}

export const ownsWallLink = ([x, z]: Position, [endX, endZ]: Position) =>
    endZ > z || (endZ === z && endX > x)
