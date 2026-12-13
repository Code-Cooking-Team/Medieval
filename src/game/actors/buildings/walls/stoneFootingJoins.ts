import { type BuildingActor } from '+game/core/BuildingActor'
import { MAX_STEP_HEIGHT } from '+game/core/StandingSurfaces'
import { type BuildingPrimitive } from '+game/renderer/lib/BuildingModel'
import { ActorType, type Position } from '+game/types'

import { ExtrudeGeometry, Matrix4, Shape } from 'three'

import {
    stoneWallBodyBottom,
    stoneWallBodyTop,
    stoneDeckSurface,
    stoneWallCopingTop,
    stoneWallMasonry,
    stoneWallSpanWidth,
} from './wallLinkModels'

type Corner = { x: number; z: number; rise: number }
type FootingCorner = Corner & { type: ActorType }
export type FootingJoin = [Corner, Corner, Corner]

const squareCorners: Position[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
const squareOrigins: Position[] = [[-1, -1], [0, -1], [-1, 0], [0, 0]]
const sides: Position[] = [[-1, 0], [1, 0], [0, -1], [0, 1]]

export function findStoneFootingJoins(actor: BuildingActor): FootingJoin[] {
    return findFootingJoins(actor, false)
}

export function findTimberDeckJoins(actor: BuildingActor): FootingJoin[] {
    return findFootingJoins(actor, true)
}

function findFootingJoins(actor: BuildingActor, timber: boolean): FootingJoin[] {
    const { game, position: [x, z] } = actor
    const base = game.world.getTile(actor.position).height
    const corners = new Map<string, FootingCorner | undefined>()
    const cornerAt = (dx: number, dz: number) => {
        const key = `${dx},${dz}`
        if (corners.has(key)) return corners.get(key)
        const tile = game.world.hasTile([x + dx, z + dz])
        const neighbor = tile?.buildingId ? game.getActorById(tile.buildingId) : undefined
        const type = neighbor?.type
        const corner =
            tile && type !== undefined && neighbor?.player === actor.player &&
            (timber
                ? type === ActorType.Gallery
                : type === ActorType.StoneWall || type === ActorType.StoneGallery)
                ? { x: dx, z: dz, rise: tile.height - base, type }
                : undefined
        corners.set(key, corner)
        return corner
    }

    const joins: FootingJoin[] = []
    const fullSquares = new Set<string>()
    // Cover cells enclosed by stone, including where two rows meet at an angle.
    for (const [left, top] of squareOrigins) {
        const square = squareCorners
            .map(([dx, dz]) => cornerAt(left + dx, top + dz))
            .filter((corner) => corner !== undefined)
        if (square.length < 3) continue
        const owner = square.find(({ type }) => type === ActorType.StoneGallery) ?? square[0]!
        const rises = square.map(({ rise }) => rise)
        if (Math.max(...rises) - Math.min(...rises) > MAX_STEP_HEIGHT) continue
        if (square.length === 4) fullSquares.add(`${left},${top}`)
        if (owner.x !== 0 || owner.z !== 0) continue
        joins.push([square[0]!, square[1]!, square[2]!])
        if (square.length === 4) {
            joins.push([square[0]!, square[2]!, square[3]!])
        } else if (!timber) {
            // Carry the exposed diagonal out to the post faces, covering the tooth between them.
            for (const [index, a] of square.entries()) {
                const b = square[(index + 1) % square.length]!
                const dx = b.x - a.x
                const dz = b.z - a.z
                if (!dx || !dz) continue
                const halfWidth = stoneWallSpanWidth / (2 * Math.SQRT2)
                const outerA = { ...a, x: a.x + dz * halfWidth, z: a.z - dx * halfWidth }
                const outerB = { ...b, x: b.x + dz * halfWidth, z: b.z - dx * halfWidth }
                joins.push([a, outerA, outerB], [a, outerB, b])
            }
        }
    }

    if (timber) {
        // Two diagonal rows can enclose an empty tile between four linked decks.
        const diamond: Position[] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
        for (const [dx, dz] of sides) {
            if (game.world.hasTile([x + dx, z + dz])?.buildingId) continue
            const [a, b, c, d] = diamond.map(([x, z]) => cornerAt(dx + x, dz + z))
            if (!a || !b || !c || !d || a.x !== 0 || a.z !== 0) continue
            const rises = [a.rise, b.rise, c.rise, d.rise]
            if (Math.max(...rises) - Math.min(...rises) > MAX_STEP_HEIGHT) continue
            joins.push([a, b, c], [a, c, d])
        }
        return joins
    }

    // Extend exposed edges to the ends of the posts, including a one-tile run.
    if (actor.type !== ActorType.StoneGallery) return joins

    const halfWidth = stoneWallSpanWidth / 2
    const origin = { x: 0, z: 0, rise: 0 }
    for (const [dx, dz] of sides) {
        const wall = cornerAt(dx, dz)
        if (wall?.type !== ActorType.StoneWall || Math.abs(wall.rise) > MAX_STEP_HEIGHT)
            continue
        for (const side of [-1, 1]) {
            const offsetX = side * dz
            const offsetZ = -side * dx
            const left = Math.min(0, dx, offsetX)
            const top = Math.min(0, dz, offsetZ)
            if (fullSquares.has(`${left},${top}`)) continue
            const x = offsetX * halfWidth
            const z = offsetZ * halfWidth
            const near = { x, z, rise: 0 }
            const far = { x: dx + x, z: dz + z, rise: wall.rise }
            if (side > 0) joins.push([origin, near, far], [origin, far, wall])
            else joins.push([near, origin, wall], [near, wall, far])
        }
    }
    return joins
}

const profile = new Shape().moveTo(0, 0).lineTo(1, 0).lineTo(0, -1).closePath()
export const footingJoinGeometry = new ExtrudeGeometry(profile, { depth: 1, bevelEnabled: false })
    .rotateX(-Math.PI / 2)
const masonry = { geometry: footingJoinGeometry, material: stoneWallMasonry, castShadow: true, receiveShadow: true }
const coping = { geometry: footingJoinGeometry, material: stoneDeckSurface, castShadow: true, receiveShadow: true }

export function footingJoinMatrix([a, b, c]: FootingJoin, bottom: number, height: number) {
    return new Matrix4().set(
        b.x - a.x, 0, c.x - a.x, a.x,
        b.rise - a.rise, height, c.rise - a.rise, a.rise + bottom,
        b.z - a.z, 0, c.z - a.z, a.z,
        0, 0, 0, 1,
    )
}

export function stoneFootingJoinPieces(join: FootingJoin): BuildingPrimitive[] {
    return [
        { mesh: masonry, matrix: footingJoinMatrix(join, stoneWallBodyBottom, stoneWallBodyTop - stoneWallBodyBottom) },
        { mesh: coping, matrix: footingJoinMatrix(join, stoneWallBodyTop, stoneWallCopingTop - stoneWallBodyTop - 0.002) },
    ]
}
