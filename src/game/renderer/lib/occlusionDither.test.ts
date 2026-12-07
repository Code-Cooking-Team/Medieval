import { describe, expect, it } from 'bun:test'
import { MeshBasicMaterial, MeshStandardMaterial, Vector3, Vector4 } from 'three'
import { color, positionLocal } from 'three/tsl'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'

import {
    applyOcclusionDither,
    getOcclusionDitherState,
    MAX_DITHER_TARGETS,
    type OcclusionTarget,
    packOcclusionTargets,
    toOcclusionDitherMaterial,
    updateOcclusionDither,
} from './occlusionDither'

describe('occlusionDither', () => {
    it('packs targets by priority first, then distance to camera, clamped to MAX_DITHER_TARGETS', () => {
        const camera = new Vector3(0, 0, 0)
        const targets: OcclusionTarget[] = [
            { position: new Vector3(1, 0, 0), radius: 0.14, priority: 0 },
            { position: new Vector3(10, 0, 0), radius: 0.2, priority: 1 },
            { position: new Vector3(3, 0, 0), radius: 0.14, priority: 0 },
            { position: new Vector3(4, 0, 0), radius: 0.2, priority: 1 },
        ]
        const out = Array.from({ length: 3 }, () => new Vector4())

        const count = packOcclusionTargets(targets, camera, out, 3)

        expect(count).toBe(3)
        expect(out[0]).toEqual(new Vector4(4, 0, 0, 0.2))
        expect(out[1]).toEqual(new Vector4(10, 0, 0, 0.2))
        expect(out[2]).toEqual(new Vector4(1, 0, 0, 0.14))
    })

    it('updates live uniform state and clears active count when disabled', () => {
        const camera = new Vector3(0, 2, 2)
        const targets: OcclusionTarget[] = Array.from(
            { length: MAX_DITHER_TARGETS + 4 },
            (_, i) => ({
                position: new Vector3(i, 0, 0),
                radius: 0.14,
                priority: i === MAX_DITHER_TARGETS + 3 ? 1 : 0,
            }),
        )

        const enabledCount = updateOcclusionDither(true, targets, camera)
        const enabledState = getOcclusionDitherState()

        expect(enabledCount).toBe(MAX_DITHER_TARGETS)
        expect(enabledState.enabled).toBe(true)
        expect(enabledState.count).toBe(MAX_DITHER_TARGETS)
        expect(enabledState.targets[0]?.x).toBe(MAX_DITHER_TARGETS + 3)

        const disabledCount = updateOcclusionDither(false, targets, camera)
        const disabledState = getOcclusionDitherState()

        expect(disabledCount).toBe(0)
        expect(disabledState.enabled).toBe(false)
        expect(disabledState.count).toBe(0)
    })

    it('sets maskNode and keeps shadow pass solid via maskShadowNode', () => {
        const material = applyOcclusionDither(new MeshStandardNodeMaterial())
        expect(material.maskNode).not.toBeNull()
        expect(material.maskShadowNode).not.toBeNull()
        expect(material.maskShadowNode).not.toBe(material.maskNode)
    })

    it('converts and caches standard materials without mutating the source', () => {
        const source = new MeshStandardMaterial({ color: 0x885533, roughness: 0.7 })
        const converted = toOcclusionDitherMaterial(source)
        const cached = toOcclusionDitherMaterial(source)

        expect(converted).toBe(cached)
        expect(converted).not.toBe(source)
        expect(converted).toBeInstanceOf(MeshStandardNodeMaterial)
        expect(converted.maskNode).not.toBeNull()
        expect(converted.maskShadowNode).not.toBeNull()
    })

    it('keeps unlit MeshBasicMaterial emissive with its custom TSL nodes', () => {
        const positionNode = positionLocal
        const colorNode = color(0xff9124).mul(3.5)
        const source = Object.assign(
            new MeshBasicMaterial({ name: 'fire', color: 0xff9124 }),
            { positionNode, colorNode },
        )

        const converted = toOcclusionDitherMaterial(source)

        expect(converted).toBeInstanceOf(MeshBasicNodeMaterial)
        expect(converted.positionNode).toBe(positionNode)
        expect(converted.colorNode).toBe(colorNode)
        expect(converted.maskNode).not.toBeNull()
        expect(converted.maskShadowNode).not.toBeNull()
    })
})
