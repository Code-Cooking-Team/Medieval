import { type Material, MeshBasicMaterial, type Vector3, Vector4 } from 'three'
import { bayer16 } from 'three/addons/tsl/math/Bayer.js'
import {
    bool,
    cameraPosition,
    dot,
    float,
    Fn,
    int,
    Loop,
    max,
    positionWorld,
    screenCoordinate,
    smoothstep,
    uniform,
    uniformArray,
    vec4,
} from 'three/tsl'
import {
    MeshBasicNodeMaterial,
    MeshStandardNodeMaterial,
    NodeMaterial,
} from 'three/webgpu'

export const MAX_DITHER_TARGETS = 16
const MAX_DITHER_OPACITY_CUTOUT = 0.85

export interface OcclusionTarget {
    position: Vector3
    radius: number
    priority?: number
}

const targetBuffer: Vector4[] = Array.from(
    { length: MAX_DITHER_TARGETS },
    () => new Vector4(0, 0, 0, 0),
)

const ditherEnabledUniform = uniform(1)
const ditherTargetCountUniform = uniform(0)
const ditherTargetsUniform = uniformArray(targetBuffer, 'vec4')

const ditheredMaterialCache = new WeakMap<Material, NodeMaterial>()

/**
 * Packs up to `MAX_DITHER_TARGETS` world-space target spheres into the shared
 * uniform buffer, prioritizing higher-priority targets (e.g. selected units)
 * and breaking ties by proximity to the camera.
 */
export function packOcclusionTargets(
    targets: readonly OcclusionTarget[],
    cameraPos: Vector3,
    out: Vector4[],
    maxTargets = MAX_DITHER_TARGETS,
): number {
    if (targets.length === 0 || maxTargets <= 0) return 0

    const sorted = targets
        .map((target) => ({
            target,
            priority: target.priority ?? 0,
            distSq: target.position.distanceToSquared(cameraPos),
        }))
        .sort((a, b) => b.priority - a.priority || a.distSq - b.distSq)

    const count = Math.min(sorted.length, maxTargets, out.length)
    for (let i = 0; i < count; i++) {
        const { position, radius } = sorted[i]!.target
        out[i]!.set(position.x, position.y, position.z, radius)
    }
    return count
}

export function updateOcclusionDither(
    enabled: boolean,
    targets: readonly OcclusionTarget[],
    cameraPos: Vector3,
): number {
    ditherEnabledUniform.value = enabled ? 1 : 0
    if (!enabled) {
        ditherTargetCountUniform.value = 0
        return 0
    }
    const count = packOcclusionTargets(targets, cameraPos, targetBuffer)
    ditherTargetCountUniform.value = count
    return count
}

export function getOcclusionDitherState() {
    return {
        enabled: ditherEnabledUniform.value > 0.5,
        count: ditherTargetCountUniform.value,
        targets: targetBuffer,
    }
}

/**
 * TSL mask node that returns `true` to keep a fragment and `false` to discard it
 * using a 16x16 screen-space Bayer dither when the fragment occludes a tracked unit.
 */
const occlusionDitherMask = Fn(() => {
    const maxOcclusion = float(0).toVar()

    Loop(
        { start: int(0), end: ditherTargetCountUniform, type: 'int', condition: '<' },
        ({ i }) => {
            const target = vec4(ditherTargetsUniform.element(i) as unknown as Vector4)
            const targetPos = target.xyz
            const radius = target.w

            const camToTarget = targetPos.sub(cameraPosition)
            const distToTarget = camToTarget.length()
            const rayDir = camToTarget.div(distToTarget.max(0.0001))

            const camToFrag = positionWorld.sub(cameraPosition)
            const proj = dot(camToFrag, rayDir)

            const closest = cameraPosition.add(rayDir.mul(proj))
            const perpDist = positionWorld.sub(closest).length()

            const radial = float(1).sub(smoothstep(radius.mul(0.45), radius, perpDist))
            const inFront = smoothstep(
                distToTarget.sub(radius.mul(0.25)),
                distToTarget.sub(radius.mul(0.9)),
                proj,
            )
            const pastNear = smoothstep(float(0), float(0.15), proj)

            maxOcclusion.assign(max(maxOcclusion, radial.mul(inFront).mul(pastNear)))
        },
    )

    const threshold = bayer16(screenCoordinate).r
    const keepByDither = maxOcclusion
        .mul(MAX_DITHER_OPACITY_CUTOUT)
        .lessThanEqual(threshold)

    return ditherEnabledUniform.lessThan(0.5).or(keepByDither)
})

/**
 * Applies occlusion dithering to a `NodeMaterial` in the main color pass while
 * keeping shadow-map rendering solid via `maskShadowNode`.
 */
export function applyOcclusionDither<T extends NodeMaterial>(material: T): T {
    const existingMask = material.maskNode
    if (material.maskShadowNode === null) {
        material.maskShadowNode = existingMask ?? bool(true)
    }
    const ditherMask = occlusionDitherMask()
    material.maskNode = existingMask
        ? bool(existingMask as unknown as boolean).and(ditherMask)
        : ditherMask
    return material
}

/**
 * Returns a cached `NodeMaterial` copy of `source` with occlusion dithering applied,
 * leaving `source` untouched for non-occluding views such as `SelectionPortraitRenderer`.
 */
export function toOcclusionDitherMaterial(source: Material): NodeMaterial
export function toOcclusionDitherMaterial(source: Material[]): NodeMaterial[]
export function toOcclusionDitherMaterial(
    source: Material | Material[],
): NodeMaterial | NodeMaterial[]
export function toOcclusionDitherMaterial(
    source: Material | Material[],
): NodeMaterial | NodeMaterial[] {
    if (Array.isArray(source)) {
        return source.map((material) => toOcclusionDitherMaterial(material))
    }

    const cached = ditheredMaterialCache.get(source)
    if (cached) return cached

    const nodeMaterial =
        source instanceof NodeMaterial
            ? source.clone()
            : source instanceof MeshBasicMaterial
              ? new MeshBasicNodeMaterial().copy(source)
              : new MeshStandardNodeMaterial().copy(source)
    applyOcclusionDither(nodeMaterial)
    ditheredMaterialCache.set(source, nodeMaterial)
    return nodeMaterial
}
