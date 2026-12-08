import {
    attribute,
    Fn,
    If,
    normalLocal,
    positionLocal,
    positionPrevious,
    rotate,
    uniform,
    vec3,
} from 'three/tsl'
import type { Node } from 'three/webgpu'

export const swayAngle = 0.17

const rotateAroundAxis = Fn(
    ([v, axis, angle]: [Node<'vec3'>, Node<'vec3'>, Node<'float'>]) => {
        const cos = angle.cos().toVar()
        return v
            .mul(cos)
            .add(axis.cross(v).mul(angle.sin()))
            .add(axis.mul(axis.dot(v).mul(cos.oneMinus())))
    },
)

export function createTreeWind() {
    const time = uniform(1)
    const previousTime = uniform(1)
    const enabled = uniform(0)
    const wind = attribute('treeWind', 'vec4')
    const pivot = attribute('treeWindPivot', 'vec4')

    const sway = Fn(([v, axis, time]: [Node<'vec3'>, Node<'vec3'>, Node<'float'>]) => {
        const angles = wind.xy.mul(time).sin().mul(swayAngle).toVar()
        const tilted = rotateAroundAxis(v, axis, angles.x).toVar()
        return vec3(tilted.x, rotate(tilted.yz, angles.y))
    })

    const position = Fn((builder) => {
        const result = positionLocal.toVar()
        If(enabled.mul(wind.z).greaterThan(0), () => {
            // The CPU matrix already includes scale and standing lean. For XYZ Euler
            // angles, adding Z rotates about the base rotation's Z axis, then adding
            // X rotates about global X. Both rotations pivot at the trunk base.
            const yaw = wind.w
            const pitch = pivot.w
            const axis = vec3(
                yaw.sin(),
                pitch.sin().negate().mul(yaw.cos()),
                pitch.cos().mul(yaw.cos()),
            ).toVar()
            result.assign(sway(positionLocal.sub(pivot.xyz), axis, time).add(pivot.xyz))
            normalLocal.assign(sway(normalLocal, axis, time))
            if (builder.renderer.getMRT()?.has('velocity')) {
                positionPrevious.assign(
                    sway(positionPrevious.sub(pivot.xyz), axis, previousTime).add(
                        pivot.xyz,
                    ),
                )
            }
        })
        return result
    })()

    return { position, time, previousTime, enabled }
}
