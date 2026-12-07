import { config } from '+config'

import { type Object3D, type PerspectiveCamera, type Scene } from 'three'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'
import { outline } from 'three/addons/tsl/display/OutlineNode.js'
import {
    color,
    float,
    Fn,
    mix,
    pass,
    perspectiveDepthToViewZ,
    reference,
    renderOutput,
    rtt,
    screenSize,
    smoothstep,
    uniform,
    uv,
    vec2,
    vec4,
} from 'three/tsl'
import {
    type Node,
    PostProcessing,
    type TextureNode,
    type WebGPURenderer,
} from 'three/webgpu'

// Keep the previous BokehPass's outer radius, with fewer taps for depth-aware sampling.
const BOKEH_RINGS = [
    [0.4, 12, 0],
    [0.24, 8, Math.PI / 8],
] as const

export class GamePostProcessing {
    private readonly pipeline: PostProcessing
    private readonly effects: Node[] = []
    private readonly outline?: ReturnType<typeof outline>
    private readonly pulse = uniform(1)
    private readonly focus = uniform(5)
    private readonly aperture = uniform(0)
    private readonly maxBlur = uniform(0)
    public readonly depthOfFieldEnabled: boolean

    constructor(
        renderer: WebGPURenderer,
        scene: Scene,
        camera: PerspectiveCamera,
        showcase: boolean,
    ) {
        const settings = config.postProcessing
        const scenePass = pass(scene, camera)
        const sceneColor = scenePass.getTextureNode()
        this.effects.push(scenePass)
        let output: Node<'vec4'> = sceneColor
        this.depthOfFieldEnabled = showcase || settings.bokehEnable

        if (settings.postprocessingEnabled && settings.outlineEnabled) {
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

        if (settings.postprocessingEnabled && settings.bloomEnabled) {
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

        const useFXAA = settings.postprocessingEnabled && settings.FXAAEnabled
        if (useFXAA) {
            // FXAA samples the tone-mapped sRGB image.
            const input = rtt(renderOutput(output))
            const antialias = fxaa(input)
            this.effects.push(input, antialias)
            output = antialias as unknown as Node<'vec4'>
        }

        this.pipeline = new PostProcessing(renderer, output)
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
        // Three.js decodes both depth conventions to negative view Z (-near through -far).
        const distanceAt = (position: Node<'vec2'>) =>
            perspectiveDepthToViewZ(depth.sample(position).r, near, far).negate()

        return Fn(() => {
            const center = uv()
            const distance = distanceAt(center).toVar()
            const blur = distance
                .sub(this.focus)
                .abs()
                .mul(this.aperture)
                .min(this.maxBlur)
            const radius = showcase
                ? mix(
                      blur.mul(0.12),
                      blur.max(this.maxBlur.mul(0.4)).mul(0.8),
                      smoothstep(0.12, 0.52, center.sub(0.5).length()),
                  )
                : blur
            const step = vec2(1, screenSize.x.div(screenSize.y)).mul(radius).toVar()
            const sum = input.sample(center).rgb.toVar()
            const totalWeight = float(1).toVar()
            const tolerance = distance.mul(0.025).max(0.015).toVar()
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
                    sum.addAssign(input.sample(sampleUV).rgb.mul(weight))
                    totalWeight.addAssign(weight)
                }
            }
            return vec4(sum.div(totalWeight), 1)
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
