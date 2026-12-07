import { config } from '+config'

import {
    DoubleSide,
    type Group,
    InstancedMesh,
    Mesh,
    MeshBasicMaterial,
    Vector3,
} from 'three'
import {
    color,
    float,
    Fn,
    instanceIndex,
    mix,
    positionGeometry,
    positionLocal,
    smoothstep,
    uniform,
    vec3,
    vertexStage,
} from 'three/tsl'

export const guildhallFlameTime = uniform(0)

function createFlameMaterial(base: number, span: number) {
    const height = positionGeometry.y.sub(base).div(span).saturate()
    const phase = Fn(({ object }) =>
        object instanceof InstancedMesh
            ? guildhallFlameTime.add(float(instanceIndex).mul(1.7))
            : guildhallFlameTime,
    )()
    const positionNode = Fn(({ object }) => {
        const tip = height.mul(height)
        const sway = vec3(
            phase.mul(3.2).sub(height.mul(4)).sin().mul(0.13),
            phase.mul(4.1).sin().mul(0.14),
            phase.mul(2.7).sub(height.mul(3)).sin().mul(0.11),
        )
        const scale = object instanceof InstancedMesh ? config.renderer.tileSize : 1
        return positionLocal.add(sway.mul(tip).mul(scale))
    })()

    const localPosition = vertexStage(positionGeometry)
    const flameHeight = vertexStage(height)
    const flamePhase = vertexStage(phase)
    const flow = flameHeight
        .mul(14)
        .sub(flamePhase.mul(5))
        .add(localPosition.x.mul(8).add(localPosition.z.mul(5)).sin().mul(1.2))
        .sin()
    const heat = float(1.05).sub(flameHeight).add(flow.mul(0.14)).saturate()
    const orange = mix(
        color(0xff681c).mul(1.8),
        color(0xff9124).mul(3.5),
        smoothstep(0.05, 0.56, heat),
    )
    const colorNode = mix(orange, color(0xfff0b5).mul(7), smoothstep(0.62, 1, heat))

    // The WebGPU node library copies these properties onto its MeshBasicNodeMaterial.
    // The separate WebGL portrait and benchmark can still use the base material.
    return Object.assign(
        new MeshBasicMaterial({ name: 'fire', side: DoubleSide, color: 0xff9124 }),
        { positionNode, colorNode },
    )
}

export function applyGuildhallFlame(model: Group) {
    let material: MeshBasicMaterial | undefined
    model.traverse((node) => {
        if (!(node instanceof Mesh) || node.material.name !== 'fire') return

        node.geometry.computeBoundingBox()
        const bounds = node.geometry.boundingBox!
        const { min, max } = bounds
        const scale = new Vector3(1.1, 1.15, 1.1)
        // Scale around the base so the flame stays seated in the hearth.
        const base = bounds.getCenter(new Vector3())
        base.y = min.y
        const offset = base.clone().multiply(scale).sub(base)
        node.position.sub(offset.multiply(node.scale).applyQuaternion(node.quaternion))
        node.scale.multiply(scale)

        material ??= createFlameMaterial(min.y, Math.max(max.y - min.y, 0.0001))
        node.material = material
        node.castShadow = false
        node.receiveShadow = false
    })
    return model
}
