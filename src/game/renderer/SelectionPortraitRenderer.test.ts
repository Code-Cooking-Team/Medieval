import { TimberGateActor } from '+game/actors/buildings/timberGate/TimberGateActor'
import { type Actor } from '+game/core/Actor'

import { expect, it, spyOn } from 'bun:test'
import {
    AmbientLight,
    Box3,
    BoxGeometry,
    DirectionalLight,
    Group,
    Mesh,
    NoToneMapping,
    type Object3D,
    OrthographicCamera,
    Scene,
    SRGBColorSpace,
    Vector3,
} from 'three'
import { type pass } from 'three/tsl'
import { RenderPipeline, WebGPURenderer } from 'three/webgpu'

import { SelectionPortraitRenderer } from './SelectionPortraitRenderer'

// Exercise framing without creating a WebGL context.
function portrait() {
    const view = Object.create(SelectionPortraitRenderer.prototype) as {
        root: Group
        camera: OrthographicCamera
        frameModel(): void
    }
    Object.assign(view, {
        root: new Group(),
        camera: new OrthographicCamera(-1, 1, 1, -1, 0.01, 1000),
        human: true,
        aspect: 280 / 240,
        framed: false,
        bounds: new Box3(),
        bodyBounds: new Box3(),
        size: new Vector3(),
    })
    const body = new Mesh(new BoxGeometry(0.5, 2, 0.4))
    body.position.y = 1
    view.root.add(body)
    return view
}

it('keeps the human portrait camera fixed as equipment and animation bounds change', () => {
    const view = portrait()
    view.frameModel()
    const projection = view.camera.projectionMatrix.clone()
    const position = view.camera.position.clone()
    const tool = new Mesh(new BoxGeometry(0.1, 3, 0.1))
    tool.position.set(2, 3, 0)
    view.root.add(tool)
    view.frameModel()
    expect(view.camera.projectionMatrix.equals(projection)).toBe(true)
    tool.position.set(-3, 4, 0)
    view.frameModel()
    expect(view.camera.projectionMatrix.equals(projection)).toBe(true)
    expect(view.camera.position.equals(position)).toBe(true)
})

it('waits for the GPU before rendering and disposes a portrait cancelled during initialization', async () => {
    const ready = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const init = spyOn(WebGPURenderer.prototype, 'init').mockImplementation(
        async function (this: WebGPURenderer) {
            await ready.promise
            Object.defineProperty(this, 'initialized', { value: true })
            return this
        },
    )
    const render = spyOn(WebGPURenderer.prototype, 'render').mockImplementation(() => {})
    const dispose = spyOn(WebGPURenderer.prototype, 'dispose').mockImplementation(
        async () => released.resolve(),
    )

    try {
        const view = new SelectionPortraitRenderer(document.createElement('canvas'))
        view.render(
            {} as Actor,
            new Mesh(new BoxGeometry()),
            {
                toneMapping: NoToneMapping,
                toneMappingExposure: 1,
                outputColorSpace: SRGBColorSpace,
            },
            new Scene(),
            new DirectionalLight(),
            new AmbientLight(),
        )
        expect(render).not.toHaveBeenCalled()
        view.destroy()
        expect(dispose).not.toHaveBeenCalled()
        ready.resolve()
        await released.promise
        expect(dispose).toHaveBeenCalledTimes(1)
    } finally {
        init.mockRestore()
        render.mockRestore()
        dispose.mockRestore()
    }
})

it('clears the previous model before the next portrait is ready', async () => {
    const pending = Promise.withResolvers<void>()
    const gate = Object.assign(
        Object.create(TimberGateActor.prototype) as TimberGateActor,
        {
            blueprint: {
                getPlaceholder: () => ({ model: new Group(), promise: pending.promise }),
            },
        },
    )
    const nextActor = {} as Actor
    const gateMesh = new Mesh(new BoxGeometry())
    const nextMesh = new Mesh(new BoxGeometry())
    const frames: Object3D[][] = []
    const init = spyOn(WebGPURenderer.prototype, 'init').mockImplementation(
        async function (this: WebGPURenderer) {
            return this
        },
    )
    const render = spyOn(RenderPipeline.prototype, 'render').mockImplementation(function (
        this: RenderPipeline,
    ) {
        const { scene } = this.outputNode as ReturnType<typeof pass>
        frames.push([...scene.children[0]!.children])
    })
    const view = new SelectionPortraitRenderer(document.createElement('canvas'))
    const renderFrame = (actor: Actor, source?: Object3D) =>
        view.render(
            actor,
            source,
            {
                toneMapping: NoToneMapping,
                toneMappingExposure: 1,
                outputColorSpace: SRGBColorSpace,
            },
            new Scene(),
            new DirectionalLight(),
            new AmbientLight(),
        )

    try {
        await Promise.resolve()
        renderFrame(gate, gateMesh)
        renderFrame(nextActor)
        pending.resolve()
        await pending.promise
        renderFrame(nextActor)
        renderFrame(nextActor, nextMesh)
        expect(frames.map((frame) => frame.length)).toEqual([1, 0, 1])
        expect((frames[0]![0] as Mesh).geometry).toBe(gateMesh.geometry)
        expect((frames[2]![0] as Mesh).geometry).toBe(nextMesh.geometry)
    } finally {
        view.destroy()
        init.mockRestore()
        render.mockRestore()
    }
})
