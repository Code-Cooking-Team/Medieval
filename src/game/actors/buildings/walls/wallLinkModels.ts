import {
    BoxGeometry,
    type BufferGeometry,
    ConeGeometry,
    ExtrudeGeometry,
    Matrix4,
    MeshStandardMaterial,
    Shape,
} from 'three'

import { type WallLink } from './wallLinks'
import { worldWallMaterial } from './wallMaterials'

export type WallPiece = {
    mesh: {
        geometry: BufferGeometry
        material: MeshStandardMaterial
        castShadow: boolean
        receiveShadow: boolean
    }
    matrix: Matrix4
}

const timber = worldWallMaterial(
    new MeshStandardMaterial({ color: 0x59402f, roughness: 0.96 }),
    'wood',
)
const endGrain = worldWallMaterial(
    new MeshStandardMaterial({ color: 0x796250, roughness: 0.98 }),
    'coping',
)
const timberBody = {
    geometry: new BoxGeometry(1, 1, 0.27),
    material: timber,
    castShadow: true,
    receiveShadow: true,
}
const timberTip = {
    geometry: new ConeGeometry(0.23, 0.55, 5),
    material: endGrain,
    castShadow: true,
    receiveShadow: true,
}

export function palisadeLinkPieces({ dx, dz, rise }: WallLink): WallPiece[] {
    const length = Math.hypot(dx, dz)
    const frame = new Matrix4().makeRotationY(-Math.atan2(dz, dx))
    const body = new Matrix4().set(
        length,
        0,
        0,
        length / 2,
        rise,
        3.14,
        0,
        1.37 + rise / 2,
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1,
    )
    const stake = new Matrix4().makeScale(0.38, 3.18, 1.35)
    stake.setPosition(length / 2, 1.42 + rise / 2, 0)
    const tip = new Matrix4().makeTranslation(length / 2, 3.26 + rise / 2, 0)
    return [
        { mesh: timberBody, matrix: body.premultiply(frame) },
        { mesh: timberBody, matrix: stake.premultiply(frame) },
        { mesh: timberTip, matrix: tip.premultiply(frame) },
    ]
}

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

const straightStone = new BoxGeometry(1, 1, 0.61)

// The sides spread into two triangular shoulders across a diagonal tile corner.
const diagonalFootprint = new Shape()
diagonalFootprint.moveTo(-0.5, -0.2)
diagonalFootprint.lineTo(0, -0.32)
diagonalFootprint.lineTo(0.5, -0.2)
diagonalFootprint.lineTo(0.5, 0.2)
diagonalFootprint.lineTo(0, 0.32)
diagonalFootprint.lineTo(-0.5, 0.2)
diagonalFootprint.closePath()
const diagonalStone = new ExtrudeGeometry(diagonalFootprint, {
    depth: 1,
    bevelEnabled: false,
})
    .rotateX(Math.PI / 2)
    .translate(0, 0.5, 0)

export function stoneWallLinkPieces({ dx, dz, rise }: WallLink): WallPiece[] {
    const length = Math.hypot(dx, dz)
    const matrix = new Matrix4().makeScale(length, 3.38, 1)
    // Keep the masonry courses level. The lower span meets a taller block as a step.
    matrix.setPosition(length / 2, 1.49 + Math.min(0, rise), 0)
    matrix.premultiply(new Matrix4().makeRotationY(-Math.atan2(dz, dx)))
    return [
        {
            mesh: {
                geometry: dx && dz ? diagonalStone : straightStone,
                material: stoneWallMasonry,
                castShadow: true,
                receiveShadow: true,
            },
            matrix,
        },
    ]
}
