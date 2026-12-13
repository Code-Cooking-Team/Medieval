import { TIMBER_GALLERY_HEIGHT } from '+game/core/StandingSurfaces'
import { type BuildingPrimitive } from '+game/renderer/lib/BuildingModel'

import { BoxGeometry, CylinderGeometry, Matrix4, MeshStandardMaterial } from 'three'

import { type WallLink } from './wallLinks'
import { worldWallMaterial } from './wallMaterials'

export const stoneWallMasonry = worldWallMaterial(
    new MeshStandardMaterial({
        color: 0x918b77,
        roughness: 0.96,
    }),
    'masonry',
)
export const stoneWallCoping = worldWallMaterial(
    new MeshStandardMaterial({
        color: 0xada58c,
        roughness: 0.94,
    }),
    'coping',
)

export const stoneDeckSurface = worldWallMaterial(stoneWallCoping, 'deck')

export const stoneWallBodyTop = TIMBER_GALLERY_HEIGHT + 0.36
export const stoneWallBodyBottom = -0.2

export const stoneWallCopingTop = stoneWallBodyTop + 0.14
export const stoneWallHeight = stoneWallBodyTop + 0.72
export const stoneWallWidth = 0.67
export const stoneWallCopingWidth = 0.72
export const stoneWallSpanWidth = stoneWallWidth - 0.002

export function stoneFootingGeometry(width: number, height: number) {
    // Chamfer the corners so each face lines up with a cardinal or diagonal span.
    const bevelAngle = Math.PI / 8
    const radius = width / (2 * Math.cos(bevelAngle))
    const geometry = new CylinderGeometry(radius, radius, height, 8, 1, false, bevelAngle).toNonIndexed()
    geometry.computeVertexNormals()
    return geometry
}

const stoneSpan = new BoxGeometry(1, 1, stoneWallSpanWidth)
const copingSpan = new BoxGeometry(1, 1, stoneWallCopingWidth - 0.002)

export function stoneWallLinkPieces({ dx, dz, rise }: WallLink): BuildingPrimitive[] {
    const length = Math.hypot(dx, dz)
    const height = stoneWallBodyTop - stoneWallBodyBottom
    const matrix = new Matrix4().makeScale(length, height, 1)
    // Keep the masonry courses level. The lower span meets a taller block as a step.
    matrix.setPosition(length / 2, stoneWallBodyBottom + height / 2 + Math.min(0, rise), 0)
    const orientation = new Matrix4().makeRotationY(-Math.atan2(dz, dx))
    matrix.premultiply(orientation)
    const copingHeight = stoneWallCopingTop - stoneWallBodyTop - 0.001
    const coping = new Matrix4().makeScale(length, copingHeight, 1)
    coping.setPosition(length / 2, stoneWallBodyTop + copingHeight / 2 + Math.min(0, rise), 0)
    coping.premultiply(orientation)
    return [
        {
            mesh: {
                geometry: stoneSpan,
                material: stoneWallMasonry,
                castShadow: true,
                receiveShadow: true,
            },
            matrix,
        },
        {
            mesh: {
                geometry: copingSpan,
                material: stoneDeckSurface,
                castShadow: true,
                receiveShadow: true,
            },
            matrix: coping,
        },
    ]
}
