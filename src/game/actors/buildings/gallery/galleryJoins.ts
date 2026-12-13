import { MAX_STEP_HEIGHT, TIMBER_GALLERY_HEIGHT } from '+game/core/StandingSurfaces'
import { type BuildingPrimitive } from '+game/renderer/lib/BuildingModel'
import { ActorType, type Position } from '+game/types'

import { BoxGeometry, Matrix4, type MeshStandardMaterial, Vector3 } from 'three'

import { boards } from '../timberModel'
import {
    footingJoinGeometry,
    footingJoinMatrix,
    type FootingJoin,
} from '../walls/stoneFootingJoins'
import { type WallLink } from '../walls/wallLinks'
import {
    stoneWallBodyBottom,
    stoneDeckSurface,
    stoneWallBodyTop,
    stoneWallCopingTop,
    stoneWallCopingWidth,
    stoneWallMasonry,
    stoneWallSpanWidth,
    stoneWallWidth,
} from '../walls/wallLinkModels'

export const galleryJoinOffsets: Position[] = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
]

export const galleryDeckThickness = 0.16
export const stoneDeckThickness = stoneWallCopingTop - stoneWallBodyTop

export const isGalleryType = (type: ActorType) =>
    type === ActorType.Gallery || type === ActorType.StoneGallery

const isStoneWalkway = (type: ActorType) =>
    type === ActorType.StoneGallery ||
    type === ActorType.StoneGalleryStairs ||
    type === ActorType.StoneGate

export const galleryHeight = (type: ActorType) =>
    isStoneWalkway(type) ? stoneWallCopingTop : TIMBER_GALLERY_HEIGHT

export function findGalleryLinks(
    [x, z]: Position,
    height: number,
    neighborHeight: (position: Position) => number | undefined,
    ownsLink: (position: Position) => boolean,
): WallLink[] {
    return galleryJoinOffsets.flatMap(([dx, dz]) => {
        const neighbor: Position = [x + dx, z + dz]
        if (!ownsLink(neighbor)) return []
        const target = neighborHeight(neighbor)
        if (target === undefined || Math.abs(target - height) > MAX_STEP_HEIGHT) return []
        return [{ dx, dz, rise: target - height }]
    })
}

export function galleryAngle(links: readonly WallLink[]) {
    const first = links[0]
    if (!first) return
    const collinear = links.every(({ dx, dz }) => first.dx * dz === first.dz * dx)
    if (!collinear && !links.every(({ dx, dz }) => dx !== 0 && dz !== 0)) return
    const direction = first.dz < 0 || (first.dz === 0 && first.dx < 0) ? -1 : 1
    return Math.atan2(first.dx * direction, first.dz * direction)
}

const box = new BoxGeometry()
const deckMesh = (material: MeshStandardMaterial) => ({
    geometry: box,
    material,
    castShadow: true,
    receiveShadow: true,
})
const timberDeckMeshes = boards.map(deckMesh)
const stoneDeck = deckMesh(stoneDeckSurface)
const stoneBase = deckMesh(stoneWallMasonry)

const timberInfill = { ...timberDeckMeshes[1]!, geometry: footingJoinGeometry }

export function timberDeckJoinPiece(join: FootingJoin): BuildingPrimitive {
    return {
        mesh: timberInfill,
        matrix: footingJoinMatrix(
            join,
            TIMBER_GALLERY_HEIGHT - galleryDeckThickness,
            galleryDeckThickness - 0.002,
        ),
    }
}

export type GalleryConnection = WallLink & { neighborType: ActorType }

export function galleryJoinKind(
    type: ActorType,
    { dx, dz, rise, neighborType }: GalleryConnection,
    links: readonly GalleryConnection[],
) {
    const mixed = isGalleryType(type) && isGalleryType(neighborType) && type !== neighborType
    if (dx && dz && isGalleryType(neighborType)) {
        const hasRoute = links.some((side) =>
            (mixed ? isGalleryType(side.neighborType) : side.neighborType === type) &&
            ((side.dx === dx && side.dz === 0) || (side.dx === 0 && side.dz === dz)) &&
            Math.max(0, rise, side.rise) - Math.min(0, rise, side.rise) <= MAX_STEP_HEIGHT,
        )
        if (hasRoute) return 'covered'
    }
    if (mixed && (!dx || !dz)) {
        const parallel = links.some((side) =>
            side.neighborType === type && side.dx * dx + side.dz * dz === 0 &&
            links.some((far) =>
                far.neighborType === neighborType && far.dx === side.dx + dx &&
                far.dz === side.dz + dz,
            ),
        )
        if (parallel) return 'side'
    }
    return 'span'
}

export function galleryLinkPieces(
    { dx, dz, rise }: WallLink,
    type: ActorType,
    neighborType: ActorType,
    kind: ReturnType<typeof galleryJoinKind> = 'span',
): BuildingPrimitive[] {
    if (kind === 'covered') return []
    const stone = type === ActorType.StoneGallery
    const neighborStone = isStoneWalkway(neighborType)
    const stoneToStone = stone && neighborStone
    const thickness = stoneToStone ? stoneDeckThickness : galleryDeckThickness
    const deckHeight = galleryHeight(type)
    const deckWidth = stone || neighborStone ? stoneWallCopingWidth : 1
    const run = Math.hypot(dx, dz)
    const direction = new Matrix4().makeRotationY(-Math.atan2(dz, dx))
    if (kind === 'side') {
        const timberEdge = 0.5
        const stoneEdge = stoneWallWidth / 2
        const start = stone ? stoneEdge : timberEdge
        const width = run - timberEdge - stoneEdge + 0.004
        const timberHeight = deckHeight + (stone ? rise : 0)
        const matrix = new Matrix4().makeScale(width, galleryDeckThickness, 1)
        matrix.setPosition(start + width / 2 - 0.002, timberHeight - galleryDeckThickness / 2 - 0.001, 0)
        return [{ mesh: timberDeckMeshes[1]!, matrix: matrix.premultiply(direction) }]
    }
    if (stone && neighborType === ActorType.StoneGallery) {
        const height = stoneWallBodyTop - stoneWallBodyBottom
        const base = new Matrix4().makeScale(run, height, stoneWallSpanWidth)
        base.elements[1] = rise
        base.setPosition(run / 2, stoneWallBodyBottom + (height + rise) / 2, 0)
        // Shear the coping with the masonry so its ends meet the tile caps at the same grade.
        const coping = base.clone()
        coping.elements[5] = thickness - 0.001
        coping.elements[10] = deckWidth - 0.002
        coping.elements[13] = stoneWallBodyTop + (thickness + rise - 0.001) / 2
        return [
            { mesh: stoneBase, matrix: base.premultiply(direction) },
            { mesh: stoneDeck, matrix: coping.premultiply(direction) },
        ]
    }
    const pieces: BuildingPrimitive[] = []
    // Level cardinal decks already share an edge. A diagonal needs decking across
    // the whole corner so the walkable surface keeps its width through the join.
    if ((dx && dz) || rise || stone || neighborStone) {
        const tilt = Math.atan2(rise, run)
        const orientation = direction.clone().multiply(new Matrix4().makeRotationZ(tilt))
        const meshes = stoneToStone ? [stoneDeck] : timberDeckMeshes
        const length = (Math.hypot(run, rise) - (rise ? 0.36 : 0)) / meshes.length
        const lift = dx === dz ? 0.004 : 0.008
        const center = new Vector3(dx / 2, deckHeight + rise / 2 + lift, dz / 2)
        for (const [index, mesh] of meshes.entries()) {
            const station = (index + 0.5 - meshes.length / 2) * length
            const matrix = new Matrix4().makeScale(length, thickness, deckWidth)
            matrix.setPosition(station, -thickness / 2, 0)
            matrix.premultiply(orientation)
            matrix.setPosition(new Vector3().setFromMatrixPosition(matrix).add(center))
            pieces.push({ mesh, matrix })
        }
    }

    return pieces
}
