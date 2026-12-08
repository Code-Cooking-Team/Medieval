import { SMALL_ROCK_TOP } from '+game/world/rockPlacement'
import { RockTile } from '+game/world/Tile'
import { TileType } from '+game/world/types'
import { type World } from '+game/world/World'
import { seededRandom } from '+helpers/random'

import {
    BatchedMesh,
    type Box3,
    type BufferGeometry,
    Color,
    Float32BufferAttribute,
    Group,
    type Intersection,
    LinearSRGBColorSpace,
    Mesh,
    Object3D,
    type Raycaster,
    Vector3,
} from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { type MeshStandardNodeMaterial } from 'three/webgpu'

import { createCliffGeometries } from './createCliffGeometry'
import { createCliffShelfGeometry } from './createCliffShelfGeometry'

// Each tier specifies its center, height range and width at either end.
const rockProfiles = [
    [[0, 0, -0.26, SMALL_ROCK_TOP * 2, 0.96, 0.65]],
    [
        [-0.12, 0, -0.28, 1.08, 0.79, 0.56],
        [0.06, 0.32, -0.22, 0.52, 0.46, 0.3],
        [-0.22, -0.04, 0.88, 1.67, 0.54, 0.25],
    ],
    [
        [0.04, 0, -0.28, 1.12, 0.84, 0.61],
        [-0.37, 0.18, -0.25, 0.74, 0.47, 0.27],
        [0.11, -0.04, 0.94, 1.91, 0.53, 0.35],
        [0.02, -0.12, 1.78, 2.85, 0.31, 0.09],
    ],
] as const

function rockGeometry(variant: number, width: number, height: number) {
    const random = seededRandom(341 + variant)
    const tiers = rockProfiles[variant]!.map(([cx, cz, bottom, top, base, crown]) => {
        const points: Vector3[] = []
        const turn = random(-0.35, 0.35)
        for (let side = 0; side < 5; side++) {
            const angle = turn + (side * Math.PI * 2) / 5
            const x = Math.sin(angle) * random(0.88, 1.07)
            const z = Math.cos(angle) * random(0.88, 1.07)
            points.push(
                new Vector3(cx + x * base, bottom, cz + z * base),
                new Vector3(
                    cx + x * crown - 0.09,
                    variant === 0 ? top : top + random(-0.16, 0.13),
                    cz + z * crown,
                ),
            )
        }
        return new ConvexGeometry(points)
    })
    const geometry = mergeGeometries(tiers)
    for (const tier of tiers) tier.dispose()
    const position = geometry.getAttribute('position')
    const colors = new Float32Array(position.count * 3).fill(1)
    const uv = new Float32Array(position.count * 2)
    for (let index = 0; index < position.count; index++) {
        uv[index * 2] = (position.getX(index) + position.getZ(index)) / width
        uv[index * 2 + 1] = position.getY(index) / height
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.computeBoundingBox()
    return geometry
}

const INITIAL_ROCK_CAPACITY = 128

export class TerrainRocks {
    public readonly group = new Group()
    private readonly cliffDecorations: Mesh<BufferGeometry, MeshStandardNodeMaterial>
    private readonly cliffOverhangs: Mesh<BufferGeometry, MeshStandardNodeMaterial>
    private readonly shelves: Mesh<BufferGeometry, MeshStandardNodeMaterial>
    private shelfRevision: number
    private readonly batch: BatchedMesh
    private readonly geometryIds: number[]
    private readonly variantBounds: Box3[]
    private readonly instanceIds: number[] = []

    constructor(
        private readonly world: World,
        private readonly tileSize: number,
        groundMaterial: MeshStandardNodeMaterial,
    ) {
        const { decorations, overhangs } = createCliffGeometries(world, tileSize)
        this.cliffDecorations = new Mesh(decorations, groundMaterial)
        this.cliffDecorations.castShadow = false
        this.cliffDecorations.receiveShadow = true
        this.cliffDecorations.raycast = () => {}
        this.cliffOverhangs = new Mesh(overhangs, groundMaterial)
        this.cliffOverhangs.castShadow = this.cliffOverhangs.receiveShadow = true
        this.cliffOverhangs.raycast = () => {}
        this.shelves = new Mesh(createCliffShelfGeometry(world, tileSize), groundMaterial)
        this.shelves.castShadow = this.shelves.receiveShadow = true
        this.shelves.raycast = () => {}
        this.shelves.visible = this.shelves.geometry.hasAttribute('position')
        this.shelfRevision = world.cliffRevision
        this.group.add(this.cliffDecorations, this.cliffOverhangs, this.shelves)
        const [width, height] = world.getSize()
        const geometries = rockProfiles.map((_, variant) =>
            rockGeometry(variant, width, height),
        )
        const maxVertexCount = geometries.reduce(
            (sum, geometry) => sum + geometry.getAttribute('position').count,
            0,
        )
        const maxIndexCount = geometries.reduce(
            (sum, geometry) => sum + (geometry.index?.count ?? 0),
            0,
        )
        this.batch = new BatchedMesh(
            INITIAL_ROCK_CAPACITY,
            maxVertexCount,
            maxIndexCount,
            groundMaterial,
        )
        this.batch.castShadow = true
        this.batch.receiveShadow = true
        this.batch.raycast = () => {}
        this.variantBounds = geometries.map((geometry) => geometry.boundingBox!.clone())
        this.geometryIds = geometries.map((geometry) => this.batch.addGeometry(geometry))
        for (const geometry of geometries) geometry.dispose()
        this.group.add(this.batch)
    }

    public raycast(raycaster: Raycaster) {
        const hits: Intersection[] = []
        if (this.shelves.geometry.hasAttribute('position')) {
            this.shelves.updateWorldMatrix(true, false)
            Mesh.prototype.raycast.call(this.shelves, raycaster, hits)
        }
        this.batch.updateWorldMatrix(true, false)
        BatchedMesh.prototype.raycast.call(this.batch, raycaster, hits)
        return hits
    }

    public update(updateInstances: boolean) {
        if (this.shelfRevision !== this.world.cliffRevision) {
            this.shelfRevision = this.world.cliffRevision
            const { decorations, overhangs } = createCliffGeometries(
                this.world,
                this.tileSize,
            )
            this.cliffDecorations.geometry.dispose()
            this.cliffOverhangs.geometry.dispose()
            this.cliffDecorations.geometry = decorations
            this.cliffOverhangs.geometry = overhangs
            this.shelves.geometry.dispose()
            this.shelves.geometry = createCliffShelfGeometry(this.world, this.tileSize)
            this.shelves.visible = this.shelves.geometry.hasAttribute('position')
        }
        if (!updateInstances) return

        const color = new Color()
        const groundTint = new Color()
        const transform = new Object3D()
        let count = 0
        this.world.forEachTile((tile, [x, y]) => {
            if (!(tile instanceof RockTile)) return
            const random = seededRandom(
                (this.world.seed ?? 0) ^
                    Math.imul(x + 1, 73856093) ^
                    Math.imul(y + 1, 19349663),
            )
            const variant =
                tile.rockSize === 1 ? 0 : Math.floor(random(1, rockProfiles.length))
            if (count === this.batch.maxInstanceCount) {
                this.batch.setInstanceCount(this.batch.maxInstanceCount * 2)
            }

            const center = (tile.rockSize - 1) / 2
            const scale = tile.rockSize / 2
            const bounds = this.variantBounds[variant]!
            const radius =
                scale *
                Math.hypot(
                    Math.max(-bounds.min.x, bounds.max.x),
                    Math.max(-bounds.min.z, bounds.max.z),
                )
            let baseHeight = tile.height + bounds.min.y * scale
            // A terrain triangle cannot dip below its lowest corner.
            for (
                let row = Math.floor(y + center - radius);
                row <= Math.ceil(y + center + radius);
                row++
            ) {
                for (
                    let col = Math.floor(x + center - radius);
                    col <= Math.ceil(x + center + radius);
                    col++
                ) {
                    const ground = this.world.tiles[row]?.[col]
                    if (ground) baseHeight = Math.min(baseHeight, ground.height - 0.12)
                }
            }
            const crownHeight = tile.height + bounds.max.y * scale
            const verticalScale =
                (crownHeight - baseHeight) / (bounds.max.y - bounds.min.y)
            transform.position.set(
                (x + center) * this.tileSize,
                (crownHeight - bounds.max.y * verticalScale) * this.tileSize,
                (y + center) * this.tileSize,
            )
            transform.rotation.y = random(0, Math.PI * 2)
            transform.scale.set(
                scale * this.tileSize,
                verticalScale * this.tileSize,
                scale * this.tileSize,
            )
            transform.updateMatrix()
            groundTint.setHex(tile.color, LinearSRGBColorSpace)
            color
                .setHex(0x595852, LinearSRGBColorSpace)
                .lerp(groundTint, 0.32)
                .multiplyScalar(random(0.78, 1.1))

            const geometryId = this.geometryIds[variant]!
            let instanceId: number
            if (count < this.instanceIds.length) {
                instanceId = this.instanceIds[count]!
                this.batch.setGeometryIdAt(instanceId, geometryId)
                this.batch.setVisibleAt(instanceId, true)
            } else {
                instanceId = this.batch.addInstance(geometryId)
                this.instanceIds.push(instanceId)
            }
            this.batch.setMatrixAt(instanceId, transform.matrix)
            this.batch.setColorAt(instanceId, color)
            count++
        })
        for (let i = count; i < this.instanceIds.length; i++) {
            this.batch.setVisibleAt(this.instanceIds[i]!, false)
        }
        this.batch.computeBoundingBox()
        this.batch.computeBoundingSphere()
    }

    public dispose() {
        this.batch.dispose()
        this.cliffDecorations.geometry.dispose()
        this.cliffOverhangs.geometry.dispose()
        this.shelves.geometry.dispose()
    }
}
