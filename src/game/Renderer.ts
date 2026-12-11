import { config } from '+config'

import Stats from 'stats.js'
import {
    MathUtils,
    PCFShadowMap,
    Raycaster,
    ReinhardToneMapping,
    Scene,
    Timer,
    Vector2,
    Vector3,
    WebGPUCoordinateSystem,
} from 'three'
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js'
import { WebGPURenderer } from 'three/webgpu'

import { actorRenderers, basicRenderers } from './actors'
import { TreeRenderer } from './actors/flora/tree/TreeRenderer'
import { isHumanActor } from './actors/helpers'
import { type Actor } from './core/Actor'
import { RTSCamera } from './core/RTSCamera'
import { type Game } from './Game'
import { type HumanPlayer } from './player/HumanPlayer'
import { EnvironmentRenderer } from './renderer/EnvironmentRenderer'
import { GamePostProcessing } from './renderer/GamePostProcessing'
import { GroundRenderer } from './renderer/GroundRenderer'
import { type ActorRenderer } from './renderer/lib/ActorRenderer'
import { type BasicRenderer } from './renderer/lib/BasicRenderer'
import {
    type OcclusionTarget,
    updateOcclusionDither,
} from './renderer/lib/occlusionDither'
import { ProjectileRenderer } from './renderer/ProjectileRenderer'
import { SelectionPortraitRenderer } from './renderer/SelectionPortraitRenderer'
import { StandingSurfaceRenderer } from './renderer/StandingSurfaceRenderer'
import { WaterRenderer } from './renderer/WaterRenderer'
import { type ClockInfo } from './types'

const stats = new Stats()
const SHOWCASE_BOKEH_APERTURE = 0.0025
const SHOWCASE_BOKEH_MAX_BLUR = 0.011
const AUTOFOCUS_INTERVAL = 0.075
const AUTOFOCUS_DAMPING = 24

type StatsWindow = Window & { logStats?: () => void }

export class Renderer {
    public readonly canvas = document.createElement('canvas')
    private readonly gpu = new WebGPURenderer({
        canvas: this.canvas,
        alpha: false,
        antialias: true,
        powerPreference: 'high-performance',
        reversedDepthBuffer: true,
    })

    private initialization?: Promise<void>
    private gpuReady?: Promise<WebGPURenderer>
    private destroyed = false
    private postProcessing?: GamePostProcessing
    private showcase = false
    private focusRay = new Raycaster()
    private focusCenter = new Vector2()
    private nextFocusSample = 0
    private sampledCameraHeight?: number
    private focusTarget?: number
    private focusDistance?: number

    public rtsCamera = new RTSCamera(this.canvas)
    public scene = new Scene()

    private clock = new Timer()
    private standingSurfaceRenderer?: StandingSurfaceRenderer
    private ground: GroundRenderer
    private environment: EnvironmentRenderer
    private water: WaterRenderer

    private basicRendererList: BasicRenderer[] = []
    private actorRendererList: ActorRenderer<Actor>[] = []

    private isWindowFocused = window.document.hasFocus()
    private nextUnfocusedFrame = 0

    constructor(
        public game: Game,
        public player: HumanPlayer,
        public rootEl: HTMLElement,
    ) {
        // 512 lights, 64px screen tiles, 16 depth slices, and 24 lights per cluster.
        // Three.js fits the grid to each render target on both backends.
        this.gpu.lighting = new ClusteredLighting(512, 64, 16, 24)
        this.gpu.toneMapping = ReinhardToneMapping
        this.gpu.toneMappingExposure = Math.pow(config.renderer.exposure, 4.0)

        this.gpu.shadowMap.enabled = true
        this.gpu.shadowMap.type = PCFShadowMap
        this.gpu.xr.enabled = true
        this.gpu.info.autoReset = false

        this.ground = new GroundRenderer(this.game)
        this.environment = new EnvironmentRenderer(
            this.game,
            this.scene,
            this.rtsCamera.camera,
            this.ground,
        )

        this.water = new WaterRenderer(this.game.world, this.environment.skyColors)
        this.basicRendererList.push(this.environment, this.water)
    }

    public init(showcase = false) {
        if (this.destroyed) return Promise.resolve()
        return (this.initialization ??= this.initialize(showcase))
    }

    private async initialize(showcase: boolean) {
        this.gpuReady = this.gpu.init()
        await this.gpuReady
        if (this.destroyed) return

        const context = this.gpu.getContext()
        const maxShadowTextureSize =
            context instanceof WebGL2RenderingContext
                ? (context.getParameter(context.MAX_TEXTURE_SIZE) as number)
                : Infinity
        this.environment.initShadows(maxShadowTextureSize)

        this.showcase = showcase
        this.updatePostProcessing()

        this.loadRenderers()
        this.rtsCamera.init(showcase ? this.game.world : undefined)
        this.ground.init()
        this.resize()
        this.clock.reset()
        this.isWindowFocused = document.hasFocus()

        this.rootEl.append(this.canvas)
        stats.showPanel(0)
        if (!showcase) this.rootEl.append(stats.dom)

        window.addEventListener('resize', this.resize)
        window.addEventListener('focus', this.handleWindowFocus)
        window.addEventListener('blur', this.handleWindowBlur)
        const statsWindow = window as StatsWindow
        statsWindow.logStats = this.logStats

        await this.gpu.setAnimationLoop(this.animate)
    }

    private logStats = () => {
        const { info, coordinateSystem } = this.gpu
        console.log(
            'Renderer backend:',
            coordinateSystem === WebGPUCoordinateSystem ? 'WebGPU' : 'WebGL2',
        )
        console.log('Device pixel ratio', window.devicePixelRatio)
        console.log('Scene polycount:', info.render.triangles)
        console.log('Active drawcalls:', info.render.drawCalls)
        console.log('Textures in Memory', info.memory.textures)
        console.log('Geometries in Memory', info.memory.geometries)
    }

    private updatePostProcessing() {
        const { postprocessingEnabled, antiAliasing } = config.postProcessing
        const needsPipeline = this.showcase || postprocessingEnabled
        const current = this.postProcessing
        if (
            needsPipeline === Boolean(current) &&
            (!current ||
                (current.enabled === postprocessingEnabled &&
                    current.antiAliasing === antiAliasing))
        )
            return

        current?.destroy()
        this.postProcessing = needsPipeline
            ? new GamePostProcessing(
                  this.gpu,
                  this.scene,
                  this.rtsCamera.camera,
                  this.showcase,
              )
            : undefined
    }

    private portrait?: SelectionPortraitRenderer

    public attachPortrait(canvas: HTMLCanvasElement) {
        if (this.destroyed) return
        this.portrait?.destroy()
        const view = new SelectionPortraitRenderer(canvas)
        this.portrait = view
        return () => {
            if (this.portrait !== view) return
            view.destroy()
            this.portrait = undefined
        }
    }

    public destroy() {
        if (this.destroyed) return
        this.destroyed = true

        window.removeEventListener('resize', this.resize)
        window.removeEventListener('focus', this.handleWindowFocus)
        window.removeEventListener('blur', this.handleWindowBlur)
        const statsWindow = window as StatsWindow
        if (statsWindow.logStats === this.logStats) {
            delete statsWindow.logStats
            if (!this.showcase && stats.dom.parentElement === this.rootEl)
                stats.dom.remove()
        }
        this.canvas.remove()

        this.portrait?.destroy()
        this.portrait = undefined
        this.actorRendererList.forEach((renderer) => renderer.destroy())
        this.ground.destroy()
        this.basicRendererList.forEach((renderer) => renderer.destroy?.())
        this.postProcessing?.destroy()
        this.rtsCamera.destroy()
        this.clock.dispose()

        // GPU disposal also releases the clustered lighting nodes it owns.
        void this.gpuReady
            ?.then(
                () => this.gpu.dispose(),
                () => {},
            )
            .catch((error: unknown) => {
                console.error('Unable to dispose the game renderer', error)
            })
    }

    public groundDistance(raycaster: Raycaster) {
        return this.ground?.groundDistance(raycaster)
    }

    public paintedWaterDistance(raycaster: Raycaster) {
        return this.water?.paintedDistance(raycaster)
    }

    public pickStandingSurfaceMarker(raycaster: Raycaster) {
        return this.standingSurfaceRenderer?.pick(raycaster)
    }

    public getStandingSurfaceHit(raycaster: Raycaster) {
        const buildings = this.actorRendererList.flatMap((renderer) =>
            renderer.getSolidMeshes(),
        )
        for (const mesh of buildings) mesh.updateWorldMatrix(true, false)
        const groundDistance = this.groundDistance(raycaster)
        const hit = [
            ...raycaster.intersectObjects(buildings, false),
            ...(this.ground?.raycastRocks(raycaster) ?? []),
        ].sort((a, b) => a.distance - b.distance)[0]
        if (hit && (groundDistance === undefined || hit.distance < groundDistance))
            return hit
    }

    public pickTree(raycaster: Raycaster) {
        const trees = this.basicRendererList.find(
            (renderer) => renderer instanceof TreeRenderer,
        )
        return trees?.pick(raycaster)
    }

    public getInteractionObjectList() {
        return this.actorRendererList.flatMap((renderer) =>
            renderer.getInteractionShapes(),
        )
    }

    private handleWindowFocus = () => {
        this.isWindowFocused = true
    }

    private handleWindowBlur = () => {
        this.isWindowFocused = false
        this.nextUnfocusedFrame = 0
    }

    public followActor(actor: Actor) {
        const position = new Vector3()
        this.rtsCamera.follow(() => {
            if (actor.isDead()) return undefined
            const model = this.actorRendererList
                .find((renderer) => renderer.actorType === actor.type)
                ?.getPortraitModel(actor)
            if (!model) return undefined
            model.getWorldPosition(position)
            position.y += config.renderer.tileSize
            return position
        })
    }

    private getSelectedGroupList() {
        return this.actorRendererList.flatMap((renderer) => renderer.getSelectedGroups())
    }

    private autofocus(fallback: number, { deltaTime, elapsedTime }: ClockInfo) {
        const camera = this.rtsCamera.camera
        const height = camera.position.y
        const zoomed =
            this.sampledCameraHeight !== undefined &&
            Math.abs(height - this.sampledCameraHeight) >= height * 0.01

        if (zoomed || elapsedTime >= this.nextFocusSample) {
            this.nextFocusSample = elapsedTime + AUTOFOCUS_INTERVAL
            this.sampledCameraHeight = height
            camera.updateMatrixWorld()
            this.focusRay.near = camera.near
            this.focusRay.far = Math.min(camera.far, config.camera.maxHeight * 4)
            this.focusRay.setFromCamera(this.focusCenter, camera)

            const terrainDistance = this.ground.focusDistance(this.focusRay)
            if (terrainDistance !== undefined) this.focusRay.far = terrainDistance

            const shapes = this.getInteractionObjectList()
            for (const shape of shapes) shape.updateWorldMatrix(true, false)
            const actorHit = this.focusRay.intersectObjects(shapes, false)[0]
            // The center ray measures depth along the camera's view axis.
            this.focusTarget = actorHit?.distance ?? terrainDistance ?? fallback
        }
        const target = this.focusTarget ?? fallback
        // A wheel or pinch zoom moves the focus plane with the camera.
        this.focusDistance = zoomed
            ? target
            : MathUtils.damp(
                  this.focusDistance ?? target,
                  target,
                  AUTOFOCUS_DAMPING,
                  deltaTime,
              )
        return this.focusDistance
    }

    private loadRenderers() {
        this.addBasicRenderer(this.ground, false)
        if (!this.showcase) {
            this.standingSurfaceRenderer = new StandingSurfaceRenderer(
                this.game.pf.surfaces,
            )
            this.addBasicRenderer(this.standingSurfaceRenderer)
        }
        this.addBasicRenderer(this.environment, false)
        this.addBasicRenderer(this.water, false)

        basicRenderers.forEach((BasicRenderer) => {
            this.addBasicRenderer(new BasicRenderer(this.game))
        })

        actorRenderers.forEach((ActorRenderer) => {
            const renderer = new ActorRenderer(this.game, this.player)
            this.addActorRenderer(renderer)
            renderer.init()
        })
        const renderersByType = new Map(
            this.actorRendererList.map((renderer) => [renderer.actorType, renderer]),
        )
        this.addBasicRenderer(
            new ProjectileRenderer(
                this.game,
                this.rtsCamera.camera.position,
                (actor) =>
                    renderersByType.get(actor.type)?.getPortraitModel(actor)?.parent
                        ?.position,
            ),
        )
    }

    private addBasicRenderer(renderer: BasicRenderer, addToRenderList = true) {
        this.centerRenderer(renderer)
        if (addToRenderList) {
            this.basicRendererList.push(renderer)
        }
        this.scene.add(renderer.group)
    }

    private addActorRenderer(renderer: ActorRenderer<Actor>) {
        this.centerRenderer(renderer)
        this.actorRendererList.push(renderer)
        this.scene.add(renderer.group)
    }

    private centerRenderer(renderer: BasicRenderer) {
        const [width, height] = this.game.world.getRealSize()
        renderer.group.position.x = -width / 2
        renderer.group.position.z = -height / 2
    }

    private resize = () => {
        const width = window.innerWidth
        const height = window.innerHeight
        const aspect = width / height
        const pixelRatio = Math.min(window.devicePixelRatio, 2)

        this.rtsCamera.camera.aspect = aspect
        this.rtsCamera.camera.updateProjectionMatrix()

        this.gpu.setPixelRatio(pixelRatio)
        this.gpu.setSize(width, height)
    }

    private animate = (time: number) => {
        if (this.destroyed) return
        if (!this.isWindowFocused) {
            if (time < this.nextUnfocusedFrame) return
            this.nextUnfocusedFrame = time + 1000 / config.core.unfocusedFpsLimit
        }

        this.gpu.info.reset()
        stats.begin()
        this.render()
        stats.end()
    }

    private render() {
        this.clock.update()
        const deltaTime = this.clock.getDelta()
        const elapsedTime = this.clock.getElapsed()
        const clockInfo: ClockInfo = { deltaTime, elapsedTime }

        this.actorRendererList.forEach((renderer) =>
            renderer.render(clockInfo, this.rtsCamera.camera),
        )
        this.rtsCamera.render(clockInfo)
        this.basicRendererList.forEach((renderer) => renderer.render(clockInfo))
        this.updateOcclusionDitherTargets()
        const [actor] = this.player.selectedActors
        if (this.portrait && actor && this.player.selectedActors.length === 1) {
            const source = this.actorRendererList
                .find((renderer) => renderer.actorType === actor.type)
                ?.getPortraitModel(actor)
            this.portrait.render(
                actor,
                source,
                this.gpu,
                this.scene,
                this.environment.portraitSun,
                this.environment.ambient,
            )
        }
        this.updatePostProcessing()
        if (!this.postProcessing) {
            this.gpu.render(this.scene, this.rtsCamera.camera)
            return
        }

        this.postProcessing.setSelection(
            this.player.selectedActors.length ? this.getSelectedGroupList() : [],
            elapsedTime,
        )
        if (this.postProcessing.depthOfFieldEnabled) this.updateDepthOfField(clockInfo)
        this.postProcessing.render()
    }

    private updateOcclusionDitherTargets() {
        const camera = this.rtsCamera.camera
        if (!config.renderer.occlusionDither) {
            updateOcclusionDither(false, [], camera.position)
            return
        }

        const tileSize = config.renderer.tileSize
        const radius = tileSize * 1.4
        const selected = new Set(this.player.selectedActors)
        const targets: OcclusionTarget[] = []
        const rendererByType = new Map(
            this.actorRendererList.map((renderer) => [renderer.actorType, renderer]),
        )

        for (const actor of this.game.actors) {
            if (!isHumanActor(actor) || actor.player !== this.player || actor.isDead())
                continue
            const model = rendererByType.get(actor.type)?.getPortraitModel(actor)
            if (!model) continue
            const position = model.getWorldPosition(new Vector3())
            position.y += tileSize * 0.9
            targets.push({
                position,
                radius,
                priority: selected.has(actor) ? 1 : 0,
            })
        }

        updateOcclusionDither(true, targets, camera.position)
    }

    private updateDepthOfField(clockInfo: ClockInfo) {
        const camera = this.rtsCamera.camera
        const pitch = camera.rotation.x
        // Focus where the center ray meets the ground, with a limit near the horizon.
        const down = Math.max(0.25, -Math.sin(pitch))
        const fallback = camera.position.y / down
        const bottomRayDrop =
            (Math.cos(pitch) * Math.cos(camera.rotation.z)) /
            camera.projectionMatrix.elements[5]!
        const settings = config.postProcessing
        const focus =
            !this.showcase && settings.bokehAutofocus
                ? this.autofocus(fallback, clockInfo)
                : fallback
        const foregroundRatio = down / (down + Math.abs(bottomRayDrop))
        const depthSpan = Math.max(focus * (1 - foregroundRatio), focus * 0.2, 0.2)
        const aperture = this.showcase
            ? 6 * SHOWCASE_BOKEH_APERTURE
            : 4 * settings.bokehAperture

        this.postProcessing?.setDepthOfField(
            focus,
            aperture / depthSpan,
            this.showcase ? SHOWCASE_BOKEH_MAX_BLUR : settings.bokehMaxBlur,
        )
    }
}
