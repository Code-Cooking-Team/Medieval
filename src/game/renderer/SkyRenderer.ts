import { BufferGeometry, Color, Float32BufferAttribute, Mesh, Vector3 } from 'three'
import {
    asin,
    atan,
    cameraProjectionMatrixInverse,
    cameraWorldMatrix,
    Fn,
    If,
    mix,
    positionGeometry,
    smoothstep as shaderSmoothstep,
    step,
    uniform,
    vec2,
    vec3,
    vec4,
    vertexStage,
} from 'three/tsl'
import { type Node, NodeMaterial } from 'three/webgpu'

const dayZenith = new Color(0x518dcc)
const dayHorizon = new Color(0x9da99b)
const duskZenith = new Color(0x524975)
const dawnZenith = new Color(0x536b91)
const duskHorizon = new Color(0xbe8c71)
const dawnHorizon = new Color(0xc5a58b)
const nightZenith = new Color(0x101c39)
const nightHorizon = new Color(0x283842)
const nightGroundTint = new Color(0x222d2b)
const groundTint = new Color(0x56624f)
const warmSun = new Color(0xffad69)
const daySun = new Color(0xffffff)

export class SkyRenderer {
    private readonly geometry = new BufferGeometry().setAttribute(
        'position',
        new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )

    private readonly uniforms = {
        zenith: uniform(new Color()),
        horizon: uniform(new Color()),
        belowHorizon: uniform(new Color()),
        sunDirection: uniform(new Vector3()),
        sunColor: uniform(new Color()),
        starOpacity: uniform(0),
    }

    private readonly material = new NodeMaterial()

    public readonly mesh = new Mesh(this.geometry, this.material)
    public readonly zenith = this.uniforms.zenith.value
    public readonly horizon = this.uniforms.horizon.value

    constructor() {
        this.material.depthWrite = false
        this.material.toneMapped = false
        this.material.fog = false
        this.material.vertexNode = Fn(({ renderer }) =>
            vec4(positionGeometry.xy, renderer.reversedDepthBuffer ? 0 : 1, 1),
        )()
        // Keep NodeMaterial's fragment setup so the sky writes every scene MRT attachment.
        this.material.colorNode = this.skyColor()
        this.mesh.frustumCulled = false
        // Fill only pixels left by opaque geometry, before transparent water.
        this.mesh.renderOrder = Infinity
        this.mesh.raycast = () => {}
    }

    private skyColor() {
        const { zenith, horizon, belowHorizon, sunDirection, sunColor, starOpacity } =
            this.uniforms
        const worldRay = vertexStage(
            cameraWorldMatrix.mul(
                vec4(
                    cameraProjectionMatrixInverse.mul(vec4(positionGeometry.xy, 0.5, 1))
                        .xyz,
                    0,
                ),
            ).xyz,
        )

        return Fn(() => {
            const ray = worldRay.normalize().toVar()
            const skyElevation = ray.y.add(0.35)
            const color = mix(
                horizon,
                zenith,
                shaderSmoothstep(0.01, 0.65, skyElevation),
            ).toVar()
            color.assign(
                mix(
                    color,
                    belowHorizon,
                    shaderSmoothstep(0.16, 0.85, skyElevation.negate()),
                ),
            )

            const sunDistance = ray.dot(sunDirection).oneMinus().max(0).toVar()
            const halo = sunDistance
                .mul(-850)
                .exp()
                .mul(0.55)
                .add(sunDistance.mul(-75).exp().mul(0.24))
                .add(sunDistance.mul(-14).exp().mul(0.1))
            color.addAssign(
                sunColor.mul(halo).mul(shaderSmoothstep(-0.07, 0.035, sunDirection.y)),
            )

            const disc = shaderSmoothstep(0.000045, 0.000075, sunDistance)
                .oneMinus()
                .mul(shaderSmoothstep(0, 0.012, sunDirection.y))
                .mul(step(0, ray.y))
            const intensity = mix(1.4, 48, shaderSmoothstep(0.12, 0.32, sunDirection.y))
            color.assign(mix(color, sunColor.mul(intensity), disc))

            If(
                starOpacity
                    .greaterThan(0)
                    .and(ray.y.greaterThan(0))
                    .and(ray.y.lessThan(0.995)),
                () => {
                    const grid = vec2(
                        atan(ray.z, ray.x)
                            .div(2 * Math.PI)
                            .add(0.5),
                        asin(ray.y).div(Math.PI).add(0.5),
                    )
                        .mul(vec2(240, 120))
                        .toVar()
                    const cell = vec2(grid.x.floor().mod(240), grid.y.floor()).toVar()
                    const seed = starHash(cell)
                    const center = vec2(starHash(cell.add(17)), starHash(cell.add(31)))
                        .mul(0.5)
                        .add(0.25)
                    const star = shaderSmoothstep(
                        0.035,
                        0.12,
                        grid.fract().sub(center).length(),
                    )
                        .oneMinus()
                        .mul(shaderSmoothstep(0.92, 1, seed))
                    const visibility = shaderSmoothstep(0, 0.12, ray.y).mul(
                        shaderSmoothstep(0.96, 0.995, ray.y).oneMinus(),
                    )
                    color.addAssign(
                        vec3(0.65, 0.76, 1).mul(star).mul(visibility).mul(starOpacity),
                    )
                },
            )

            return vec4(color, 1)
        })()
    }

    public update(sun: Vector3, target: Vector3, phase?: number) {
        const { sunDirection, zenith, belowHorizon, sunColor, starOpacity } =
            this.uniforms
        sunDirection.value.subVectors(sun, target).normalize()
        const elevation = phase === undefined ? 1 : sunDirection.value.y
        const daylight = smoothstep(0.02, 0.48, elevation)
        const twilight = smoothstep(-0.26, 0.04, elevation)
        const dawn = phase === undefined ? 0 : smoothstep(-0.3, 0.3, -Math.sin(phase))

        zenith.value
            .copy(duskZenith)
            .lerp(dawnZenith, dawn)
            .lerp(nightZenith, 1 - twilight)
        zenith.value.lerp(dayZenith, daylight)
        this.horizon
            .copy(duskHorizon)
            .lerp(dawnHorizon, dawn)
            .lerp(nightHorizon, 1 - twilight)
        this.horizon.lerp(dayHorizon, daylight)
        belowHorizon.value.copy(nightGroundTint).lerp(groundTint, twilight)
        belowHorizon.value.lerp(this.horizon, 0.65)
        sunColor.value.copy(warmSun).lerp(daySun, smoothstep(0.03, 0.24, elevation))
        starOpacity.value = 1 - smoothstep(-0.23, -0.045, elevation)
    }

    public destroy() {
        this.mesh.removeFromParent()
        this.geometry.dispose()
        this.material.dispose()
    }
}

const starHash = Fn(([cell]: [Node<'vec2'>]) => {
    const p = vec3(cell.xyx).mul(0.1031).fract().toVar()
    p.addAssign(p.dot(p.yzx.add(33.33)))
    return p.x.add(p.y).mul(p.z).fract()
})

function smoothstep(min: number, max: number, value: number) {
    const t = Math.max(0, Math.min(1, (value - min) / (max - min)))
    return t * t * (3 - 2 * t)
}
