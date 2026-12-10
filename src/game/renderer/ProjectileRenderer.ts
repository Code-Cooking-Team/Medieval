import { config } from '+config'
import { type Actor } from '+game/core/Actor'
import { type Game } from '+game/Game'
import { landedLifetime, type Projectile } from '+game/projectiles/Projectiles'

import {
    AdditiveBlending,
    BufferAttribute,
    BufferGeometry,
    ConeGeometry,
    CylinderGeometry,
    DoubleSide,
    DynamicDrawUsage,
    InstancedBufferAttribute,
    InstancedMesh,
    MathUtils,
    Mesh,
    MeshBasicMaterial,
    Object3D,
    Vector3,
} from 'three'
import { attribute } from 'three/tsl'
import { MeshStandardNodeMaterial } from 'three/webgpu'

import { BasicRenderer } from './lib/BasicRenderer'

const trailSamples = 10
const trailSeconds = 0.24
const verticesPerTrail = trailSamples * 2
const indicesPerTrail = (trailSamples - 1) * 6
const up = new Vector3(0, 1, 0)

const projectileOpacity = 'projectileOpacity'
const createSpearMaterial = (color: number, roughness: number) => {
    const material = new MeshStandardNodeMaterial({ color, roughness, alphaHash: true })
    material.opacityNode = attribute(projectileOpacity, 'float')
    return material
}

const createTrailGeometry = (capacity: number) => {
    const geometry = new BufferGeometry()
    const vertices = capacity * verticesPerTrail
    const index = new Uint32Array(capacity * indicesPerTrail)
    for (let shot = 0; shot < capacity; shot++) {
        for (let segment = 0; segment < trailSamples - 1; segment++) {
            const a = shot * verticesPerTrail + segment * 2
            index.set(
                [a, a + 1, a + 2, a + 1, a + 3, a + 2],
                shot * indicesPerTrail + segment * 6,
            )
        }
    }
    geometry.setIndex(new BufferAttribute(index, 1))
    geometry.setAttribute(
        'position',
        new BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(DynamicDrawUsage),
    )
    geometry.setAttribute(
        'color',
        new BufferAttribute(new Float32Array(vertices * 4), 4).setUsage(DynamicDrawUsage),
    )
    return geometry
}

export class ProjectileRenderer extends BasicRenderer {
    private readonly shaftGeometry = new CylinderGeometry(
        0.026,
        0.037,
        1.49,
        5,
    ).translate(0, -0.995, 0)
    private readonly tipGeometry = new ConeGeometry(0.085, 0.25, 4)
        .scale(1, 1, 0.55)
        .translate(0, -0.125, 0)
    private readonly wood = createSpearMaterial(0x825131, 0.9)
    private readonly steel = createSpearMaterial(0xd5e0e9, 0.45)
    private readonly trail = new Mesh(
        new BufferGeometry(),
        new MeshBasicMaterial({
            blending: AdditiveBlending,
            transparent: true,
            depthWrite: false,
            side: DoubleSide,
            vertexColors: true,
            toneMapped: false,
        }),
    )
    private shaft?: InstancedMesh
    private tip?: InstancedMesh
    private opacity?: InstancedBufferAttribute
    private capacity = 0
    private readonly transform = new Object3D()
    private readonly end = new Vector3()
    private readonly sample = new Vector3()
    private readonly direction = new Vector3()
    private readonly side = new Vector3()
    private readonly eye = new Vector3()

    constructor(
        private readonly game: Game,
        private readonly cameraPosition: Vector3,
        private readonly getTargetPosition: (actor: Actor) => Vector3 | undefined,
    ) {
        super()
        // The batches span the world and their bounds would need rebuilding every frame.
        this.trail.frustumCulled = false
        this.trail.visible = false
        this.group.add(this.trail)
    }

    public render() {
        const { projectiles } = this.game
        const shots = projectiles.shots
        if (!shots.length && !this.capacity) return
        if (shots.length > this.capacity) this.grow(shots.length)
        const shaft = this.shaft!
        const tip = this.tip!
        const opacity = this.opacity!
        shaft.visible = tip.visible = shots.length > 0
        if (!shots.length) {
            this.trail.visible = false
            return
        }

        const time = projectiles.renderTime(Boolean(this.game.loop))
        const size = config.renderer.tileSize
        this.eye.copy(this.cameraPosition).sub(this.group.position).divideScalar(size)
        let trails = 0
        for (let i = 0; i < shots.length; i++) {
            const shot = shots[i]!
            const age = Math.max(0, time - shot.launchedAt)
            const progress = Math.min(1, age / shot.duration)
            const end = shot.landed ? shot.landing : shot.aim
            this.end.set(end.x, end.y, end.z)
            if (shot.target) {
                const posed = this.getTargetPosition(shot.target)
                if (posed)
                    this.end.copy(posed).divideScalar(size).addScaledVector(up, 0.72)
            }

            this.pointOnArc(shot, progress)
            this.tangent(shot, progress)
            const fade = shot.landed
                ? MathUtils.smoothstep(
                      age - shot.duration,
                      landedLifetime - 0.45,
                      landedLifetime,
                  )
                : 0
            opacity.setX(i, 1 - fade)
            this.transform.position.copy(this.sample).multiplyScalar(size)
            this.transform.quaternion.setFromUnitVectors(up, this.direction)
            this.transform.scale.setScalar(size)
            this.transform.updateMatrix()
            shaft.setMatrixAt(i, this.transform.matrix)
            tip.setMatrixAt(i, this.transform.matrix)

            if (age > 0 && age < shot.duration + trailSeconds) {
                this.writeTrail(shot, age, progress, trails++, size)
            }
        }
        shaft.count = tip.count = shots.length
        shaft.instanceMatrix.addUpdateRange(0, shots.length * 16)
        tip.instanceMatrix.addUpdateRange(0, shots.length * 16)
        shaft.instanceMatrix.needsUpdate = tip.instanceMatrix.needsUpdate = true
        opacity.addUpdateRange(0, shots.length)
        opacity.needsUpdate = true
        this.trail.visible = trails > 0
        if (trails) {
            this.trail.geometry.setDrawRange(0, trails * indicesPerTrail)
            const position = this.trail.geometry.getAttribute(
                'position',
            ) as BufferAttribute
            const color = this.trail.geometry.getAttribute('color') as BufferAttribute
            position.addUpdateRange(0, trails * verticesPerTrail * 3)
            color.addUpdateRange(0, trails * verticesPerTrail * 4)
            position.needsUpdate = color.needsUpdate = true
        }
    }

    private pointOnArc({ origin, arc }: Projectile, progress: number) {
        this.sample.set(origin.x, origin.y, origin.z).lerp(this.end, progress)
        this.sample.y += 4 * arc * progress * (1 - progress)
    }

    private tangent({ origin, arc }: Projectile, progress: number) {
        this.direction.set(
            this.end.x - origin.x,
            this.end.y - origin.y,
            this.end.z - origin.z,
        )
        this.direction.y += 4 * arc * (1 - 2 * progress)
        this.direction.normalize()
    }

    private writeTrail(
        shot: Projectile,
        age: number,
        head: number,
        trailIndex: number,
        size: number,
    ) {
        const position = this.trail.geometry.getAttribute('position')
        const color = this.trail.geometry.getAttribute('color')
        const tail = Math.min(head, Math.max(0, (age - trailSeconds) / shot.duration))
        for (let i = 0; i < trailSamples; i++) {
            const weight = i / (trailSamples - 1)
            const progress = MathUtils.lerp(tail, head, weight)
            this.pointOnArc(shot, progress)
            this.tangent(shot, progress)
            this.side.copy(this.eye).sub(this.sample).cross(this.direction).normalize()

            const alpha = Math.max(0, 1 - (age - progress * shot.duration) / trailSeconds)
            const width = 0.115 * weight * alpha
            const vertex = trailIndex * verticesPerTrail + i * 2
            const { x, y, z } = this.sample
            const dx = this.side.x * width
            const dy = this.side.y * width
            const dz = this.side.z * width
            position.setXYZ(vertex, (x + dx) * size, (y + dy) * size, (z + dz) * size)
            position.setXYZ(vertex + 1, (x - dx) * size, (y - dy) * size, (z - dz) * size)
            color.setXYZW(vertex, 1, 0.78, 0.45, alpha * 0.8)
            color.setXYZW(vertex + 1, 1, 0.78, 0.45, alpha * 0.8)
        }
    }

    private grow(needed: number) {
        this.capacity = Math.max(16, 2 ** Math.ceil(Math.log2(needed)))
        this.shaft?.removeFromParent().dispose()
        this.tip?.removeFromParent().dispose()
        this.trail.geometry.dispose()
        this.opacity?.dispose()
        this.opacity = new InstancedBufferAttribute(
            new Float32Array(this.capacity),
            1,
        ).setUsage(DynamicDrawUsage)
        this.shaftGeometry.setAttribute(projectileOpacity, this.opacity)
        this.tipGeometry.setAttribute(projectileOpacity, this.opacity)

        this.shaft = new InstancedMesh(this.shaftGeometry, this.wood, this.capacity)
        this.tip = new InstancedMesh(this.tipGeometry, this.steel, this.capacity)
        for (const mesh of [this.shaft, this.tip]) {
            mesh.instanceMatrix.setUsage(DynamicDrawUsage)
            mesh.frustumCulled = false
            this.group.add(mesh)
        }
        this.trail.geometry = createTrailGeometry(this.capacity)
    }

    public destroy() {
        this.group.removeFromParent()
        this.group.clear()
        this.shaft?.dispose()
        this.tip?.dispose()
        this.opacity?.dispose()
        this.shaftGeometry.dispose()
        this.tipGeometry.dispose()
        this.wood.dispose()
        this.steel.dispose()
        this.trail.geometry.dispose()
        this.trail.material.dispose()
    }
}
