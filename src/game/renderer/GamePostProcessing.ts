import { config } from '+config'

import { type Object3D, type PerspectiveCamera, type Scene } from 'three'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'
import { outline } from 'three/addons/tsl/display/OutlineNode.js'
import { traa } from 'three/addons/tsl/display/TRAANode.js'
import {
    color,
    float,
    Fn,
    If,
    mix,
    mrt,
    pass,
    perspectiveDepthToViewZ,
    reference,
    renderOutput,
    rtt,
    output as sceneOutput,
    screenSize,
    smoothstep,
    uniform,
    uv,
    vec2,
    vec3,
    vec4,
    velocity,
} from 'three/tsl'
import {
    type Node,
    RenderPipeline,
    type TextureNode,
    type WebGPURenderer,
} from 'three/webgpu'

// Keep the previous BokehPass's outer radius, with fewer taps for depth-aware sampling.
const BOKEH_OUTER_RADIUS = 0.4
const BOKEH_RINGS = [
    [BOKEH_OUTER_RADIUS, 12, 0],
    [0.24, 8, Math.PI / 8],
] as const
const BOKEH_RING_START_PX = 0.25
const BOKEH_RING_FULL_PX = 0.5
const SILHOUETTE_RADIUS = 0.2
const SILHOUETTE_TAPS = 8

export class GamePostProcessing {
    private readonly pipeline: RenderPipeline
    private readonly effects: Node[] = []
    private readonly outline?: ReturnType<typeof outline>
    private readonly pulse = uniform(1)
    private readonly focus = uniform(5)
    private readonly aperture = uniform(0)
    private readonly maxBlur = uniform(0)
    public readonly depthOfFieldEnabled: boolean
    public readonly antiAliasing = config.postProcessing.antiAliasing
    public readonly enabled = config.postProcessing.postprocessingEnabled

    constructor(
        renderer: WebGPURenderer,
        scene: Scene,
        camera: PerspectiveCamera,
        showcase: boolean,
    ) {
        const settings = config.postProcessing
        const antiAliasing = this.enabled ? this.antiAliasing : undefined
        // TRAA copies scene depth to history, which requires a single-sampled
        // scene pass. PassNode supplies the reversed-depth attachment.
        const scenePass = pass(
            scene,
            camera,
            antiAliasing === 'traa' || antiAliasing === 'off' ? { samples: 0 } : {},
        )
        if (antiAliasing === 'traa')
            scenePass.setMRT(mrt({ output: sceneOutput, velocity }))
        const sceneColor = scenePass.getTextureNode()
        this.effects.push(scenePass)
        let output: Node<'vec4'> = sceneColor
        this.depthOfFieldEnabled = showcase || settings.bokehEnable

        // Keep outlines, bloom and depth of field outside the temporal history.
        if (antiAliasing === 'traa') {
            const temporal = traa(
                sceneColor,
                scenePass.getTextureNode('depth'),
                scenePass.getTextureNode('velocity'),
                camera,
            )
            this.effects.push(temporal)
            output = temporal
        }

        if (this.enabled && settings.outlineEnabled) {
            this.outline = outline(scene, camera, {
                edgeThickness: uniform(Math.max(settings.outlineEdgeThickness, 0.01)),
                edgeGlow: uniform(settings.outlineEdgeGlow),
            })
            this.effects.push(this.outline)
            const edge = this.outline.visibleEdge
                .add(this.outline.hiddenEdge)
                .mul(settings.outlineEdgeStrength)
                .mul(this.pulse)
            output = output.add(vec4(color(0x5eff64).mul(edge), 0))
        }

        if (this.enabled && settings.bloomEnabled) {
            const glow = bloom(
                output,
                settings.bloomStrength,
                settings.bloomRadius,
                settings.bloomThreshold,
            )
            this.effects.push(glow)
            output = output.add(vec4(glow.rgb, 0))
        }

        if (this.depthOfFieldEnabled) {
            const input = output === sceneColor ? sceneColor : rtt(output)
            if (input !== sceneColor) this.effects.push(input)
            output = this.createBokeh(
                input,
                scenePass.getTextureNode('depth'),
                camera,
                showcase,
            )
        }

        const useFXAA = antiAliasing === 'fxaa'
        if (useFXAA) {
            // FXAA samples the tone-mapped sRGB image.
            const input = rtt(renderOutput(output))
            const antialias = fxaa(input)
            this.effects.push(input, antialias)
            output = antialias as unknown as Node<'vec4'>
        }

        this.pipeline = new RenderPipeline(renderer, output)
        this.pipeline.outputColorTransform = !useFXAA
    }

    public setSelection(objects: Object3D[], elapsedTime: number) {
        if (!this.outline) return
        this.outline.selectedObjects = objects
        const period = config.postProcessing.outlinePulsePeriod
        this.pulse.value =
            period > 0 ? 0.625 + 0.375 * Math.cos((elapsedTime * 10) / period) : 1
    }

    private createBokeh(
        input: TextureNode,
        depth: TextureNode,
        camera: PerspectiveCamera,
        showcase: boolean,
    ) {
        const near = reference('near', 'float', camera)
        const far = reference('far', 'float', camera)
        const baseLevel = float(0)
        // Three.js decodes both depth conventions to negative view Z (-near through -far).
        const distanceAt = (position: Node<'vec2'>) =>
            perspectiveDepthToViewZ(
                depth.sample(position).level(baseLevel).r,
                near,
                far,
            ).negate()

        return Fn(() => {
            const center = uv()
            const distance = distanceAt(center).toVar()
            const rim = smoothstep(0.12, 0.52, center.sub(0.5).length())
            const blurAt = (depth: Node<'float'>) => {
                const blur = depth
                    .sub(this.focus)
                    .abs()
                    .mul(this.aperture)
                    .min(this.maxBlur)
                return showcase
                    ? mix(blur.mul(0.12), blur.max(this.maxBlur.mul(0.35)).mul(0.8), rim)
                    : blur
            }
            const aspect = vec2(1, screenSize.x.div(screenSize.y))
            const blur = blurAt(distance).toVar()
            const centerColor = input.sample(center).rgb.toVar()
            const blurred = centerColor.toVar()
            const tolerance = distance.mul(0.025).max(0.015).toVar()
            // Aspect correction makes both axes use the drawing buffer width.
            const radiusPx = blur.mul(BOKEH_OUTER_RADIUS).mul(screenSize.x).toVar()
            If(radiusPx.greaterThan(BOKEH_RING_START_PX), () => {
                const step = aspect.mul(blur).toVar()
                const sum = centerColor.toVar()
                const totalWeight = float(1).toVar()
                for (const [ringRadius, taps, phase] of BOKEH_RINGS) {
                    for (let tap = 0; tap < taps; tap++) {
                        const angle = phase + (tap * 2 * Math.PI) / taps
                        const direction = vec2(Math.cos(angle), Math.sin(angle))
                        const sampleUV = center.add(direction.mul(step).mul(ringRadius))
                        // The color tap is bilinear. Check its outer half-texel too.
                        const depthUV = sampleUV.add(direction.mul(0.5).div(screenSize))
                        const depthDifference = distanceAt(depthUV).sub(distance).abs()
                        const weight = smoothstep(
                            tolerance,
                            tolerance.mul(2),
                            depthDifference,
                        )
                            .oneMinus()
                            .toVar()
                        // Explicit LOD keeps sampling independent of derivatives in this branch.
                        sum.addAssign(
                            input.sample(sampleUV).level(baseLevel).rgb.mul(weight),
                        )
                        totalWeight.addAssign(weight)
                    }
                }
                const ringBlend = smoothstep(
                    BOKEH_RING_START_PX,
                    BOKEH_RING_FULL_PX,
                    radiusPx,
                )
                blurred.assign(mix(centerColor, sum.div(totalWeight), ringBlend))
            })

            // Let an unfocused foreground cover nearby pixels across a depth edge.
            const edgeRadius = this.maxBlur.mul(SILHOUETTE_RADIUS).toVar()
            const inverseEdgeRadius = edgeRadius.max(0.000001).reciprocal().toVar()
            const edgeStep = aspect.mul(edgeRadius).toVar()
            const edgeColor = vec3(0).toVar()
            const edgeCoverage = float(0).toVar()
            for (let tap = 0; tap < SILHOUETTE_TAPS; tap++) {
                const angle = ((tap + 0.5) * 2 * Math.PI) / SILHOUETTE_TAPS
                const direction = vec2(Math.cos(angle), Math.sin(angle))
                const sampleUV = center.add(direction.mul(edgeStep))
                const sampleDistance = distanceAt(sampleUV).toVar()
                const foregroundBlur = blurAt(distance.min(sampleDistance)).mul(
                    BOKEH_OUTER_RADIUS,
                )
                const separation = smoothstep(
                    tolerance,
                    tolerance.mul(2),
                    sampleDistance.sub(distance).abs(),
                )
                const coverage = smoothstep(
                    0.35,
                    1,
                    foregroundBlur.mul(inverseEdgeRadius),
                )
                    .mul(separation)
                    .toVar()
                edgeColor.addAssign(input.sample(sampleUV).rgb.mul(coverage))
                edgeCoverage.addAssign(coverage)
            }
            const originalCoverage = edgeCoverage.div(SILHOUETTE_TAPS).oneMinus()
            return vec4(
                blurred.mul(originalCoverage).add(edgeColor.div(SILHOUETTE_TAPS)),
                1,
            )
        })()
    }

    public setDepthOfField(focus: number, aperture: number, maxBlur: number) {
        this.focus.value = focus
        this.aperture.value = Math.max(0, aperture)
        this.maxBlur.value = Math.max(0, maxBlur)
    }

    public render() {
        this.pipeline.render()
    }

    public destroy() {
        this.pipeline.dispose()
        for (const effect of this.effects.reverse()) effect.dispose()
    }
}
