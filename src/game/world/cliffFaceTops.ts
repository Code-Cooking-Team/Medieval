import { forEachCliffFace } from './cliffFaces'
import { type CliffTop } from './cliffProfile'
import { type World } from './World'

// Anchor blocks align with the four-tile spacing in forEachCliffFace.
const FACE_BLOCK_SIZE = 32
const cache = new WeakMap<
    World,
    Map<string, { revision: number; tops: Map<string, CliffTop> }>
>()

export function getCliffFaceTops(world: World, occupied: ReadonlySet<string>) {
    let blocks = cache.get(world)
    if (!blocks) cache.set(world, (blocks = new Map()))
    const [width, height] = world.getSize()
    const tops = new Map<string, CliffTop>()
    for (let top = 5; top < height - 5; top += FACE_BLOCK_SIZE) {
        for (let left = 5; left < width - 5; left += FACE_BLOCK_SIZE) {
            const right = Math.min(left + FACE_BLOCK_SIZE, width - 5)
            const bottom = Math.min(top + FACE_BLOCK_SIZE, height - 5)
            const key = `${left},${top}`
            const revision = world.getCliffRevisionForArea(
                left,
                top,
                right - 1,
                bottom - 1,
            )
            let block = blocks.get(key)
            if (block?.revision !== revision) {
                block = {
                    revision,
                    tops: getBlockTops(world, { left, top, right, bottom }),
                }
                blocks.set(key, block)
            }
            for (const [key, top] of block.tops) {
                if (
                    !occupied.has(key) &&
                    (tops.get(key)?.height ?? -Infinity) < top.height
                )
                    tops.set(key, top)
            }
        }
    }
    return [...tops.values()]
}

function getBlockTops(
    world: World,
    bounds: NonNullable<Parameters<typeof forEachCliffFace>[2]>,
) {
    const tops = new Map<string, CliffTop>()
    forEachCliffFace(
        world,
        (vertices, shelf, triangles) => {
            if (!shelf) return
            for (let index = 0; index < triangles.length; index += 3) {
                const [ax, ay, az] = vertices[triangles[index]!]!
                const [bx, by, bz] = vertices[triangles[index + 1]!]!
                const [cx, cy, cz] = vertices[triangles[index + 2]!]!
                const determinant = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
                const area = Math.hypot(
                    (by - ay) * (cz - az) - (bz - az) * (cy - ay),
                    determinant,
                    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax),
                )
                if (determinant >= -0.55 * area) continue
                for (
                    let z = Math.ceil(Math.min(az, bz, cz));
                    z <= Math.max(az, bz, cz);
                    z++
                ) {
                    for (
                        let x = Math.ceil(Math.min(ax, bx, cx));
                        x <= Math.max(ax, bx, cx);
                        x++
                    ) {
                        const u =
                            ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / determinant
                        const v =
                            ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / determinant
                        if (u < 0 || v < 0 || u + v > 1) continue
                        const key = `${x},${z}`
                        const height = ay + u * (by - ay) + v * (cy - ay)
                        const tile = world.hasTile([x, z])
                        if (!tile || tile.buildingId || height - tile.height < 0.15)
                            continue
                        if ((tops.get(key)?.height ?? -Infinity) >= height) continue
                        tops.set(key, { position: [x, z], height })
                    }
                }
            }
        },
        bounds,
    )
    return tops
}
