import { config } from '+config'
import { type Game } from '+game/Game'
import { type ClockInfo } from '+game/types'

import {
    AmbientLight,
    type DepthTexture,
    DirectionalLight,
    type DirectionalLightShadow,
    EquirectangularReflectionMapping,
    Fog,
    MathUtils,
    Object3D,
    type PerspectiveCamera,
    Plane,
    Raycaster,
    type Scene,
    type Texture,
    TextureLoader,
    UnsignedShortType,
    Vector2,
    Vector3,
} from 'three'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'
import { TileShadowNode } from 'three/addons/tsl/shadows/TileShadowNode.js'
import { float, mix, PCFShadowFilter, vec2 } from 'three/tsl'
import { type Node } from 'three/webgpu'

import { type GroundRenderer } from './GroundRenderer'
import { BasicRenderer } from './lib/BasicRenderer'
import { SkyRenderer } from './SkyRenderer'
import hdrUrl from './textures/bg.jpg'

const SHADOW_SCALE = 1.8
const MAX_SINGLE_SHADOW_HALF_SIZE = 11
const SHADOW_CASCADES = 2
const SHADOW_TILES_PER_AXIS = 2
const MAX_CASCADE_RESOLUTION = 2048
const SHADOW_MAX_FAR = 20
const SHADOW_LIGHT_MARGIN = 8
const SHADOW_LIGHT_DISTANCE = 50
const DAY_MINUTES = 24 * 60
const CROSSFADE_STEP_MINUTES = 2
const NIGHT_ENVIRONMENT_INTENSITY = 0.12
const GROUND_PLANE = new Plane(new Vector3(0, 1, 0), 0)
const VIEW_CENTER = new Vector2()

type ShadowMode = 'off' | 'single' | 'csm' | 'tile'

function sunAngle(minutes: number) {
    return (minutes / DAY_MINUTES - 0.5) * 2 * Math.PI
}

function setSunOffset(offset: Vector3, angle: number) {
    return offset.set(Math.sin(angle), Math.cos(angle), -Math.cos(angle))
}

function createBorderFadeShadowFilter(tilesPerAxis: number) {
    // At runtime r187's PCFShadowFilter takes the filter input object; @types/three lags behind.
    const runPcfFilter = PCFShadowFilter as unknown as (input: {
        depthTexture: DepthTexture
        shadowCoord: Node<'vec3'>
        shadow: DirectionalLightShadow
        depthLayer: Node<'int'>
    }) => Node<'float'>

    return ({
        depthTexture,
        shadowCoord,
        shadow,
        depthLayer,
    }: {
        depthTexture: DepthTexture
        shadowCoord: Node<'vec3'>
        shadow: DirectionalLightShadow
        depthLayer: Node<'int'>
    }) => {
        const visibility = runPcfFilter({
            depthTexture,
            shadowCoord,
            shadow,
            depthLayer,
        })
        let grid = shadowCoord.xy
        if (tilesPerAxis > 1) {
            const layer = float(depthLayer)
            const row = layer.div(tilesPerAxis).floor()
            grid = grid.add(vec2(layer.sub(row.mul(tilesPerAxis)), row))
        }
        const edge = grid.min(vec2(tilesPerAxis).sub(grid))
        const fade = edge.x.min(edge.y).smoothstep(0, 0.14 * tilesPerAxis)
        return mix(1, visibility, fade)
    }
}

export class EnvironmentRenderer extends BasicRenderer {
    // Three.js used to multiply these light intensities by PI.
    private sun = new DirectionalLight(0xfff2c7, 3.2 * Math.PI)
    private crossfadeSun?: DirectionalLight
    // The portrait keeps full sunlight as the two scene lights trade intensity.
    private readonly unblendedSun = new DirectionalLight()
    private readonly sky = new SkyRenderer()
    public readonly skyColors = {
        zenith: this.sky.zenith,
        horizon: this.sky.horizon,
    }
    private readonly fog = new Fog(this.sky.horizon)
    private readonly sunTarget = new Object3D()
    private readonly sunOffset = new Vector3()
    private readonly skySunOffset = new Vector3()
    private readonly skySunPosition = new Vector3()
    private readonly sunFocus = new Vector3()
    private readonly shadowRight = new Vector3()
    private readonly shadowUp = new Vector3()
    private readonly focusRay = new Raycaster()
    private maxTextureSize = 0
    private activeShadowKey = ''
    private shadowMode?: ShadowMode
    private csm?: CSMShadowNode
    private tileShadow?: TileShadowNode
    private lastAspect = 0
    private smoothTimeOfDay: number
    private environmentMap?: Texture
    public readonly ambient = new AmbientLight(0xdae6e8, 0.1 * Math.PI)

    constructor(
        public game: Game,
        private scene: Scene,
        private camera: PerspectiveCamera,
        private ground: GroundRenderer,
    ) {
        super()
        this.smoothTimeOfDay = game.timeOfDay

        this.sun.position.set(4, 10, 1)
        this.sun.target = this.sunTarget
        this.scene.add(this.sky.mesh, this.sun, this.sunTarget, this.ambient)

        const loader = new TextureLoader()

        this.environmentMap = loader.load(hdrUrl, (texture) => {
            if (this.environmentMap !== texture) return
            texture.mapping = EquirectangularReflectionMapping
            this.scene.environment = texture
        })
    }

    public initShadows(maxTextureSize: number) {
        this.maxTextureSize = maxTextureSize
        this.applyShadowConfig(false)
    }

    public get portraitSun() {
        return this.crossfadeSun ? this.unblendedSun : this.sun
    }

    private getShadowConfigKey() {
        return `${config.renderer.shadowType}:${config.renderer.shadowResolution}`
    }

    private applyShadowConfig(replaceLight: boolean) {
        const key = this.getShadowConfigKey()
        if (key === this.activeShadowKey) return
        this.activeShadowKey = key
        this.removeCrossfadeSun()

        this.csm?.dispose()
        this.csm = undefined
        this.tileShadow?.dispose()
        this.tileShadow = undefined
        this.shadowMode = undefined

        if (replaceLight) {
            // AnalyticLightNode caches its shadowColorNode per light instance,
            // so swapping shadow modes live requires a fresh DirectionalLight.
            const prev = this.sun
            prev.dispose()
            this.scene.remove(prev)

            const next = new DirectionalLight(prev.color.getHex(), prev.intensity)
            next.position.copy(prev.position)
            next.target = this.sunTarget
            this.scene.add(next)
            this.sun = next
        }

        const mode = config.renderer.shadowType as ShadowMode
        if (mode === 'off') {
            this.sun.castShadow = false
            return
        }

        const shadow = this.sun.shadow
        const configured = Number(config.renderer.shadowResolution)
        this.shadowMode = mode

        // Scale bias up at lower shadow resolutions (e.g. 512) so larger texels
        // don't cause self-shadowing lines along terrain triangle edges.
        const lowResScale = Math.max(1, 1024 / configured)
        // ShadowNode subtracts bias under reversed depth, so a negative value
        // moves the comparison toward the sun.
        shadow.bias = -0.0001 * lowResScale
        shadow.normalBias = 0.24 * config.renderer.tileSize * lowResScale
        shadow.radius = 2.5

        if (mode === 'csm') {
            const cascadeResolution = Math.min(
                Math.round(configured / 2),
                this.maxTextureSize,
                MAX_CASCADE_RESOLUTION,
            )
            shadow.mapSize.setScalar(cascadeResolution)
            const csm = new CSMShadowNode(this.sun, {
                cascades: SHADOW_CASCADES,
                maxFar: SHADOW_MAX_FAR,
                mode: 'practical',
                lightMargin: SHADOW_LIGHT_MARGIN,
            })
            csm.fade = true
            this.csm = csm
            this.lastAspect = this.camera.aspect
            Object.assign(shadow, { shadowNode: csm })
        } else if (mode === 'tile') {
            const tileResolution = Math.min(
                Math.round(configured / SHADOW_TILES_PER_AXIS),
                this.maxTextureSize,
                MAX_CASCADE_RESOLUTION,
            )
            shadow.mapSize.setScalar(tileResolution)
            shadow.camera.far = 2 * SHADOW_LIGHT_DISTANCE
            shadow.camera.updateProjectionMatrix()
            Object.assign(shadow, {
                filterNode: createBorderFadeShadowFilter(SHADOW_TILES_PER_AXIS),
            })
            this.tileShadow = new TileShadowNode(this.sun, {
                tilesX: SHADOW_TILES_PER_AXIS,
                tilesY: SHADOW_TILES_PER_AXIS,
                resolution: shadow.mapSize,
                depthType: UnsignedShortType,
            })
            Object.assign(shadow, { shadowNode: this.tileShadow })
        } else {
            this.configureSingleShadow(shadow, Math.min(configured, this.maxTextureSize))
        }

        this.sun.castShadow = true
    }

    private configureSingleShadow(shadow: DirectionalLightShadow, resolution: number) {
        shadow.mapSize.setScalar(resolution)
        shadow.camera.near = 0.5
        shadow.camera.far = 2 * SHADOW_LIGHT_DISTANCE
        shadow.camera.updateProjectionMatrix()
        Object.assign(shadow, { filterNode: createBorderFadeShadowFilter(1) })
    }

    private updateCrossfadeSun(enabled: boolean) {
        if (!enabled) {
            this.removeCrossfadeSun()
        } else if (!this.crossfadeSun) {
            const light = new DirectionalLight()
            const { bias, radius, mapSize } = this.sun.shadow
            light.shadow.bias = bias
            light.shadow.radius = radius
            this.configureSingleShadow(light.shadow, mapSize.x)
            light.castShadow = true
            this.crossfadeSun = light
            this.scene.add(light, light.target)
        }
    }

    private removeCrossfadeSun() {
        const light = this.crossfadeSun
        if (!light) return
        this.scene.remove(light, light.target)
        light.dispose()
        this.crossfadeSun = undefined
        this.sun.shadow.autoUpdate = true
    }

    public render(clockInfo?: ClockInfo) {
        if (
            this.maxTextureSize > 0 &&
            this.getShadowConfigKey() !== this.activeShadowKey
        ) {
            this.applyShadowConfig(true)
        }

        if (this.csm && this.camera.aspect !== this.lastAspect) {
            this.lastAspect = this.camera.aspect
            if (this.csm.camera) this.csm.updateFrustums()
        }

        const { dayAndNightMode, sunShadowUpdate } = config.renderer
        this.updateCrossfadeSun(
            dayAndNightMode &&
                this.shadowMode === 'single' &&
                sunShadowUpdate === 'crossfade',
        )
        const halfSize =
            this.shadowMode === 'single' || this.shadowMode === 'tile'
                ? this.updateShadowFocus()
                : undefined
        if (halfSize === undefined)
            this.sunFocus.set(this.camera.position.x, 0, this.camera.position.z)

        if (!dayAndNightMode) {
            this.sun.intensity = 3.2 * Math.PI
            this.sunOffset.set(4, 10, 1)
            this.skySunOffset.set(4, 10, 1)
            this.updateSunPosition(this.sun, halfSize)
            this.sun.color.setHex(0xfff2c7)
            this.ambient.color.setHex(0xdae6e8)
            this.scene.environmentIntensity = 1
            this.updateSky()
            return
        }

        const displayMinutes = this.updateSmoothTimeOfDay(clockInfo?.deltaTime ?? 0)
        const time = sunAngle(displayMinutes)
        const daylight = Math.max(0, Math.cos(time))
        this.sun.intensity = 3.2 * Math.PI * daylight
        this.scene.environmentIntensity =
            NIGHT_ENVIRONMENT_INTENSITY + (1 - NIGHT_ENVIRONMENT_INTENSITY) * daylight

        // Keep the visible sun disc smooth at 60+ FPS; shadow angle follows the selected update mode.
        setSunOffset(this.skySunOffset, time)

        this.sun.color.setHSL(
            10 + Math.sin(time * 1) * 0.1,
            Math.sin(time * 1),
            0.45 + daylight * 0.4,
        )

        if (this.crossfadeSun) {
            this.updateCrossfade(displayMinutes, halfSize, this.crossfadeSun)
        } else {
            const stepMinutes =
                sunShadowUpdate === 'step-4s'
                    ? 2
                    : sunShadowUpdate === 'step-1s'
                      ? 0.5
                      : 0
            const shadowMinutes = stepMinutes
                ? Math.floor(this.game.timeOfDay / stepMinutes) * stepMinutes
                : displayMinutes
            setSunOffset(this.sunOffset, sunAngle(shadowMinutes))
            this.updateSunPosition(this.sun, halfSize)
        }

        this.ambient.color.setHSL(
            10 + Math.sin(time * 1) * 0.1,
            Math.sin(time * 1),
            0.12 + daylight * 0.18,
        )

        this.updateSky(time)
    }

    private updateCrossfade(
        minutes: number,
        halfSize: number | undefined,
        second: DirectionalLight,
    ) {
        const step = Math.floor(minutes / CROSSFADE_STEP_MINUTES)
        const t = minutes / CROSSFADE_STEP_MINUTES - step
        const angleA = sunAngle(step * CROSSFADE_STEP_MINUTES)
        const angleB = sunAngle((step + 1) * CROSSFADE_STEP_MINUTES)
        // Keep the shared angle on the same light when advancing into the next interval.
        const [current, next] = step % 2 === 0 ? [this.sun, second] : [second, this.sun]
        const intensity = this.sun.intensity
        second.color.copy(this.sun.color)
        this.unblendedSun.color.copy(this.sun.color)
        this.unblendedSun.intensity = intensity
        this.unblendedSun.position.copy(this.skySunOffset)

        setSunOffset(this.sunOffset, angleA)
        this.updateSunPosition(current, halfSize)
        current.intensity = intensity * (1 - t)
        setSunOffset(this.sunOffset, angleB)
        this.updateSunPosition(next, halfSize)
        next.intensity = intensity * t

        // Active maps still track animated casters and the camera-following frustum.
        current.shadow.autoUpdate = current.intensity > 0
        next.shadow.autoUpdate = next.intensity > 0
    }

    private updateSmoothTimeOfDay(deltaTime: number) {
        const target = this.game.timeOfDay
        let diff = target - this.smoothTimeOfDay
        if (diff > DAY_MINUTES / 2) diff -= DAY_MINUTES
        else if (diff < -DAY_MINUTES / 2) diff += DAY_MINUTES

        // Snap immediately on manual clock scrubbing or save/load jumps.
        if (Math.abs(diff) > 2 || deltaTime <= 0) {
            this.smoothTimeOfDay = target
            return this.smoothTimeOfDay
        }

        const next = MathUtils.damp(
            this.smoothTimeOfDay,
            this.smoothTimeOfDay + diff,
            5,
            deltaTime,
        )
        this.smoothTimeOfDay = ((next % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
        return this.smoothTimeOfDay
    }

    private updateSunPosition(light: DirectionalLight, halfSize?: number) {
        light.target.position.copy(this.sunFocus)
        if (halfSize !== undefined) {
            const tilesPerAxis = this.shadowMode === 'tile' ? SHADOW_TILES_PER_AXIS : 1
            this.updateManualShadowFrustum(light, halfSize, tilesPerAxis)
        }
        this.sunOffset.setLength(SHADOW_LIGHT_DISTANCE)
        light.position.copy(light.target.position).add(this.sunOffset)
    }

    private updateShadowFocus() {
        const { camera, focusRay } = this
        const { tileSize } = config.renderer
        camera.updateMatrixWorld()

        const halfSize = Math.min(
            MAX_SINGLE_SHADOW_HALF_SIZE,
            Math.max(16 * tileSize, SHADOW_SCALE * camera.position.y),
        )

        focusRay.setFromCamera(VIEW_CENTER, camera)
        focusRay.near = camera.near
        focusRay.far = halfSize * 0.75
        const planeDistance = focusRay.ray.distanceToPlane(GROUND_PLANE)
        const terrainDistance = this.ground.focusDistance(focusRay)
        const distance = Math.min(
            terrainDistance ?? planeDistance ?? focusRay.far,
            halfSize * 0.75,
        )

        focusRay.ray.at(distance, this.sunFocus)
        return halfSize
    }

    private updateManualShadowFrustum(
        light: DirectionalLight,
        halfSize: number,
        tilesPerAxis: number,
    ) {
        const target = light.target.position
        const { camera: shadowCamera, mapSize } = light.shadow
        if (shadowCamera.right !== halfSize) {
            shadowCamera.left = shadowCamera.bottom = -halfSize
            shadowCamera.right = shadowCamera.top = halfSize
            shadowCamera.updateProjectionMatrix()
        }

        const right = this.shadowRight
            .crossVectors(shadowCamera.up, this.sunOffset)
            .normalize()
        const up = this.shadowUp.crossVectors(this.sunOffset, right).normalize()
        const texelSize = (2 * halfSize) / (tilesPerAxis * mapSize.x)
        light.shadow.normalBias = Math.max(
            0.24 * config.renderer.tileSize,
            texelSize * 1.35,
        )
        const x = target.dot(right)
        const y = target.dot(up)
        target.addScaledVector(right, Math.round(x / texelSize) * texelSize - x)
        target.addScaledVector(up, Math.round(y / texelSize) * texelSize - y)
    }

    private updateSky(phase?: number) {
        this.skySunPosition.copy(this.sunFocus).add(this.skySunOffset)
        this.sky.update(this.skySunPosition, this.sunFocus, phase)
        const { fog, fogTransparency, tileSize } = config.renderer
        this.scene.fog = fog ? this.fog : null
        if (fog) {
            this.fog.color.copy(this.sky.horizon)
            this.fog.near = fogTransparency
            this.fog.far = Math.max(
                fogTransparency + tileSize,
                (fogTransparency * 75 + 65) * tileSize,
            )
        }
    }

    public destroy() {
        this.sky.destroy()
        this.scene.environment = null
        this.scene.environmentIntensity = 1
        this.environmentMap?.dispose()
        this.environmentMap = undefined
        this.csm?.dispose()
        this.csm = undefined
        this.tileShadow?.dispose()
        this.tileShadow = undefined
        this.removeCrossfadeSun()
        this.unblendedSun.dispose()
        this.sun.dispose()
        this.scene.remove(this.sun, this.sunTarget, this.ambient)
    }
}
