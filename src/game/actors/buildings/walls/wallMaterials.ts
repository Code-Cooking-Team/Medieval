import { config } from '+config'

import { type MeshStandardMaterial } from 'three'
import {
    cameraViewMatrix,
    fwidth,
    materialColor,
    mix,
    normalWorldGeometry,
    positionWorld,
    vec3,
} from 'three/tsl'

type WallSurface = 'wood' | 'masonry' | 'coping' | 'deck'

export function worldWallMaterial(source: MeshStandardMaterial, surface: WallSurface) {
    const p = positionWorld.div(config.renderer.tileSize)
    const broad = p.x
        .mul(0.57)
        .add(p.z.mul(0.43))
        .sin()
        .mul(0.06)
        .add(p.z.mul(0.21).sub(p.x.mul(0.31)).sin().mul(0.09))
    const grain = p.x
        .mul(9.7)
        .add(p.z.mul(7.5))
        .add(p.y.mul(6.7))
        .sin()
        .mul(p.x.mul(6.1).sub(p.z.mul(8.9)).add(p.y.mul(12.1)).sin())

    if (surface === 'wood') {
        const fibers = p.x.mul(57).add(p.z.mul(83)).add(p.y.mul(0.8).sin().mul(1.7))
        const strength = fwidth(fibers).smoothstep(0.4, 2).oneMinus()
        const variation = fibers.sin().mul(strength).mul(0.065).add(broad).add(1)
        return Object.assign(source.clone(), { colorNode: materialColor.mul(variation) })
    }

    // Stagger courses in world space. Filter the mortar and individual stone tint
    // as a course gets smaller than a pixel.
    const courses = p.y.mul(3.9).add(0.12)
    const row = courses.floor()
    const rowOffset = row.mod(2).mul(0.5).add(row.mul(16.7).sin().mul(0.17))
    const mortar = (coordinate: typeof courses, width: number, pixel: typeof courses) => {
        const fraction = coordinate.fract()
        const edge = fraction.min(fraction.oneMinus())
        return edge.smoothstep(width, pixel.add(width).min(0.5))
    }

    const coursePixel = fwidth(courses).max(0.001)
    const bed = mortar(courses, 0.045, coursePixel)
    const masonryFace = (horizontal: typeof p.x) => {
        const column = horizontal.mul(1.85)
        const columnPixel = fwidth(column).max(0.001)
        const shifted = column.add(rowOffset)
        const stoneTone = shifted.floor().mul(27.17).add(row.mul(37.13)).sin().mul(0.13)
        const joints = bed.mul(mortar(shifted, 0.027, columnPixel))
        const visible = columnPixel.max(coursePixel).smoothstep(0.2, 0.85).oneMinus()
        return mix(0.93, mix(0.64, stoneTone.add(1.06), joints), visible)
    }

    const normal = normalWorldGeometry.abs()
    const diagonal = normal.x.min(normal.z).greaterThan(normal.x.max(normal.z).mul(0.5))
    const oppositeSigns = normalWorldGeometry.x.mul(normalWorldGeometry.z).lessThan(0)
    const diagonalAxis = oppositeSigns.select(p.x.add(p.z), p.x.sub(p.z)).mul(Math.SQRT1_2)
    const straightAxis = normal.x.greaterThan(normal.z).select(p.z, p.x)
    const sides = masonryFace(diagonal.select(diagonalAxis, straightAxis))
    const pattern = surface === 'masonry' ? mix(sides, 1.03, normal.y.pow(3)) : 1
    const tone = broad.add(grain.mul(0.028)).add(1).mul(pattern)
    const material = Object.assign(source.clone(), { colorNode: materialColor.mul(tone) })
    if (surface === 'coping') {
        // The small differences in grade between adjoining slabs should not shade the triangulation.
        material.normalNode = normalWorldGeometry.y.greaterThan(0.9).select(
            vec3(0, 1, 0).transformDirection(cameraViewMatrix),
                )
    }
    return material
}
