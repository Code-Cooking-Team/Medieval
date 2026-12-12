import { MAX_STEP_HEIGHT, TIMBER_GALLERY_HEIGHT } from '+game/core/StandingSurfaces'
import { type BuildingPrimitive } from '+game/renderer/lib/BuildingModel'
import { type Position } from '+game/types'

import { BoxGeometry, Matrix4, Vector3 } from 'three'

import { boards } from '../timberModel'
import { type WallLink } from '../walls/wallLinks'

const diagonals: Position[] = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
]

export const galleryJoinOffsets: Position[] = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
    ...diagonals,
]

export function findGalleryLinks(
    [x, z]: Position,
    height: number,
    neighborHeight: (position: Position) => number | undefined,
    ownsLink: (position: Position) => boolean,
): WallLink[] {
    return diagonals.flatMap(([dx, dz]) => {
        const neighbor: Position = [x + dx, z + dz]
        if (!ownsLink(neighbor)) return []
        const target = neighborHeight(neighbor)
        if (target === undefined || Math.abs(target - height) > MAX_STEP_HEIGHT) return []
        return [{ dx, dz, rise: target - height }]
    })
}

const boardGeometry = new BoxGeometry()
const linkBoards = boards.map((material) => ({
    geometry: boardGeometry,
    material,
    castShadow: true,
    receiveShadow: true,
}))

export function galleryLinkPieces({ dx, dz, rise }: WallLink): BuildingPrimitive[] {
    const run = Math.hypot(dx, dz)
    const span = Math.hypot(run, rise)
    const tilt = Math.atan2(rise, run)
    const orientation = new Matrix4()
        .makeRotationY(-Math.atan2(dz, dx))
        .multiply(new Matrix4().makeRotationZ(tilt))
    const thickness = 0.16
    // A small lift keeps the connector clear of coplanar decking. The two
    // diagonal directions can overlap when four galleries form a square.
    const lift = dx === dz ? 0.014 : 0.025
    const center = new Vector3(dx / 2, TIMBER_GALLERY_HEIGHT + rise / 2 + lift, dz / 2)
    const boardLength = (span * 0.47) / linkBoards.length
    return linkBoards.map((mesh, index) => {
        const station = (index + 0.5 - linkBoards.length / 2) * boardLength
        const local = new Matrix4().makeScale(boardLength - 0.004, thickness, 0.7)
        local.setPosition(station, -thickness / 2, 0)
        const matrix = local.premultiply(orientation)
        matrix.setPosition(new Vector3().setFromMatrixPosition(matrix).add(center))
        return { mesh, matrix }
    })
}
