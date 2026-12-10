import {
    AdditiveAnimationBlendMode,
    AnimationClip,
    PropertyBinding,
    Quaternion,
    QuaternionKeyframeTrack,
    Vector3,
    VectorKeyframeTrack,
} from 'three'

const pitch = new Vector3(1, 0, 0)
const yaw = new Vector3(0, 1, 0)
const bone = (name: string) => PropertyBinding.sanitizeNodeName(`mixamorig:${name}`)

function rotate(name: string, axis: Vector3, times: number[], angles: number[]) {
    const values = angles.flatMap((angle) =>
        new Quaternion().setFromAxisAngle(axis, angle).toArray(),
    )
    return new QuaternionKeyframeTrack(`${bone(name)}.quaternion`, times, values)
}

// The armature's +Z axis points down before the glTF parent rotation.
function lowerHips(times: number[], amounts: number[]) {
    return new VectorKeyframeTrack(
        `${bone('Hips')}.position`,
        times,
        amounts.flatMap((amount) => [0, 0, amount]),
    )
}

const pickup = [0, 0.24, 0.55, 0.77, 1]
export const pickupClip = new AnimationClip(
    'pickup',
    1,
    [
        lowerHips(pickup, [0, 35, 40, 35, 0]),
        rotate('LeftUpLeg', pitch, pickup, [0, -0.95, -1.02, -0.9, 0]),
        rotate('RightUpLeg', pitch, pickup, [0, -0.89, -0.95, -0.83, 0]),
        rotate('LeftLeg', pitch, pickup, [0, 1.75, 1.9, 1.65, 0]),
        rotate('RightLeg', pitch, pickup, [0, 1.63, 1.79, 1.57, 0]),
        rotate('LeftFoot', pitch, pickup, [0, -0.8, -0.88, -0.75, 0]),
        rotate('RightFoot', pitch, pickup, [0, -0.74, -0.84, -0.74, 0]),
        rotate('Spine', pitch, pickup, [0, 0.37, 0.57, 0.37, 0]),
        rotate('RightArm', yaw, pickup, [0, 0.42, 0.66, 0.53, 0]),
        rotate('LeftArm', yaw, pickup, [0, -0.42, -0.66, -0.53, 0]),
    ],
    AdditiveAnimationBlendMode,
)

const collapse = [0, 0.13, 0.27, 0.55, 0.75, 1]
export const collapseClip = new AnimationClip(
    'collapse',
    1,
    [
        lowerHips(collapse, [0, 2, 7, 42, 31, 8]),
        rotate('LeftUpLeg', pitch, collapse, [0, 0.55, -0.14, 0.02, -0.24, -0.09]),
        rotate('RightUpLeg', pitch, collapse, [0, -0.14, 0.2, -0.14, 0.17, 0.04]),
        rotate('LeftLeg', pitch, collapse, [0, 0.55, 0.22, 1.72, 1.17, 0.24]),
        rotate('RightLeg', pitch, collapse, [0, 0.18, 0.46, 1.63, 1.25, 0.31]),
        rotate('Spine', pitch, collapse, [0, -0.24, -0.14, 0.24, 0.36, 0.08]),
        rotate('RightArm', yaw, collapse, [0, 0.48, 0.16, 0.36, 0.76, 0.55]),
        rotate('LeftArm', yaw, collapse, [0, -0.35, -0.18, -0.41, -0.81, -0.65]),
    ],
    AdditiveAnimationBlendMode,
)
