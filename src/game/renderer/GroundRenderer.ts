import { config } from '+config'
import { type Game } from '+game/Game'
import { createTerrainNoise } from '+game/world/terrainNoise'
import { TileType } from '+game/world/types'
import { getPositionByIndex } from '+helpers/array'
import { type HorizontalPlaneGeometry } from '+helpers/three'

import {
    BackSide,
    BufferAttribute,
    Color,
    DoubleSide,
    LinearSRGBColorSpace,
    Mesh,
    MeshStandardMaterial,
    Ray,
    type Raycaster,
    RepeatWrapping,
    SRGBColorSpace,
    type Texture,
    TextureLoader,
    Vector3,
} from 'three'
import {
    bumpMap,
    mix,
    positionLocal,
    positionView,
    reference,
    texture,
    vec3,
} from 'three/tsl'
import { MeshStandardNodeMaterial } from 'three/webgpu'

import { BasicRenderer } from './lib/BasicRenderer'
import { createWordPlane } from './lib/createWordPlane'
import { raycastGround } from './lib/raycastGround'
import { TerrainRocks } from './lib/TerrainRocks'
import colorUrl from './textures/test4color.png'
import heightUrl from './textures/test4height.png'

export class GroundRenderer extends BasicRenderer {
    private groundMesh?: Mesh
    private groundMaterial: MeshStandardNodeMaterial
    private readonly unsubscribeTileUpdate: () => void
    private readonly untrackTileChanges: () => void
    private readonly changedTiles = new Set<number>()
    private rockRevision = -1
    private cliffRevision = -1
    private wireframeMesh?: Mesh
    private readonly leafLitter: ReturnType<typeof createTerrainNoise>
    private readonly rocks: TerrainRocks
    private geometry?: HorizontalPlaneGeometry

    constructor(public game: Game) {
        super()
        this.leafLitter = createTerrainNoise((game.world.seed ?? 0) ^ 0x312c85)

        this.geometry = createWordPlane(this.game.world, config.renderer.diagonals)

        const count = this.geometry.attributes.position!.count
        this.geometry.setAttribute(
            'color',
            new BufferAttribute(new Float32Array(count * 3), 3),
        )

        this.groundMaterial = new MeshStandardNodeMaterial({
            side: DoubleSide,
            // Cull sunlit front faces in the shadow pass so terrain does not
            // self-shadow into stripes while shady slopes still cast shadows.
            shadowSide: BackSide,
            metalness: 0.1,
            roughness: 0.9,
            vertexColors: true,
            flatShading: true,
        })

        if (config.renderer.texture) {
            this.loadGroundTextures()
        }

        this.groundMesh = new Mesh(this.geometry, this.groundMaterial)
        this.groundMesh.castShadow = true
        this.groundMesh.receiveShadow = true
        this.group.add(this.groundMesh)
        this.rocks = new TerrainRocks(
            game.world,
            config.renderer.tileSize,
            this.groundMaterial,
        )
        this.group.add(this.rocks.group)

        if (config.debug.groundWireframe) {
            const groundWireframeMaterial = new MeshStandardMaterial({
                color: 0x000000,
                wireframe: true,
                transparent: true,
                opacity: 0.05,
                depthWrite: false,
            })

            const wireframeMesh = new Mesh(
                this.groundMesh.geometry,
                groundWireframeMaterial,
            )

            wireframeMesh.renderOrder = 1
            wireframeMesh.receiveShadow = true
            wireframeMesh.position.y = 0.01
            this.group.add(wireframeMesh)
            this.wireframeMesh = wireframeMesh
        }

        this.untrackTileChanges = game.world.trackTileChanges(this.changedTiles)
        this.unsubscribeTileUpdate = game.world.emitter.on('tailUpdate', () => {
            if (this.changedTiles.size) this.renderTiles(this.changedTiles)
            this.changedTiles.clear()
        })
    }

    public raycastRocks(raycaster: Raycaster) {
        return this.rocks.raycast(raycaster)
    }

    private loadGroundTextures() {
        const loader = new TextureLoader()
        const colorMap = loader.load(colorUrl)
        colorMap.wrapS = RepeatWrapping
        colorMap.wrapT = RepeatWrapping
        colorMap.colorSpace = SRGBColorSpace
        this.groundMaterial.map = colorMap

        // Use the terrain's local coordinates after instancing so cliffs and rocks
        // share the ground's texture scale, even where their UVs stretch.
        const normal = positionLocal.dFdx().cross(positionLocal.dFdy()).normalize()
        const weights = normal.abs().pow(4)
        const blend = weights.div(weights.x.add(weights.y).add(weights.z))
        const sampleTriplanar = (map: Texture, tileSpan: number) => {
            const position = positionLocal.div(config.renderer.tileSize * tileSpan)
            return texture(map, position.zy)
                .rgb.mul(blend.x)
                .add(texture(map, position.xz).rgb.mul(blend.y))
                .add(texture(map, position.xy).rgb.mul(blend.z))
        }

        // Increase grain contrast around the texture's average linear brightness.
        // The node material multiplies this result by vertex and instance tints.
        const grain = sampleTriplanar(colorMap, 38)
            .sub(0.23)
            .mul(1.45)
            .add(0.23)
            .saturate()
        this.groundMaterial.colorNode = mix(vec3(1), grain, 0.68)

        const heightMap = loader.load(heightUrl)
        heightMap.wrapS = RepeatWrapping
        heightMap.wrapT = RepeatWrapping
        this.groundMaterial.bumpMap = heightMap
        this.groundMaterial.bumpScale = config.renderer.tileSize * 0.025
        // The bump node uses unit screen-space tangents. Convert the relief from
        // world units to a per-pixel scale so it holds up on close rock faces.
        const pixelSpan = positionView
            .dFdx()
            .length()
            .add(positionView.dFdy().length())
            .mul(0.5)
            .max(config.renderer.tileSize * 0.01)
        this.groundMaterial.normalNode = bumpMap(
            sampleTriplanar(heightMap, 34).r,
            reference('bumpScale', 'float', this.groundMaterial).div(pixelSpan),
        )
    }

    public groundDistance(raycaster: Raycaster) {
        const ground = this.focusDistance(raycaster)
        if (!this.wireframeMesh) return ground
        const wireframe = this.focusDistance(raycaster, this.wireframeMesh.position.y)
        return wireframe === undefined ? ground : Math.min(ground ?? Infinity, wireframe)
    }

    public focusDistance({ ray, near, far }: Raycaster, verticalOffset = 0) {
        if (!this.groundMesh || !this.geometry || far <= near) return
        // The ground is translated to the center of the map without rotation or scale.
        const offset = this.groundMesh.getWorldPosition(new Vector3())
        offset.y += verticalOffset
        const start = ray.at(near, new Vector3()).sub(offset)
        const [width, height] = this.game.world.getSize()
        const distance = raycastGround(
            new Ray(start, ray.direction),
            this.geometry,
            width - 1,
            height - 1,
            config.renderer.tileSize,
            far - near,
        )
        return distance === undefined ? undefined : distance + near
    }

    public init() {
        this.renderTiles()
    }

    public destroy() {
        this.unsubscribeTileUpdate()
        this.untrackTileChanges()
        this.rocks.dispose()
        this.groundMaterial.map?.dispose()
        this.groundMaterial.bumpMap?.dispose()
        this.groundMaterial.dispose()
    }

    private renderTiles(indices?: Iterable<number>) {
        if (!this.groundMesh || !this.geometry) return

        const { world } = this.game
        const [wordWidth] = world.getSize()

        const position = this.geometry.attributes.position as BufferAttribute
        const colors = this.geometry.attributes.color as BufferAttribute
        const color = new Color()

        let heightsChanged = false
        let rocksChanged = this.rockRevision !== world.rockRevision
        const vertex = new Vector3()
        const bounds = this.geometry.boundingSphere
        for (const i of indices ?? Array.from({ length: position.count }, (_, i) => i)) {
            const positionOnMap = getPositionByIndex(i, wordWidth)
            const tile = world.getTile(positionOnMap)
            const height = Math.fround(tile.height * config.renderer.tileSize)
            if (position.getY(i) !== height) {
                position.setY(i, height)
                heightsChanged = true
                if (indices) {
                    position.addUpdateRange(i * 3, 3)
                    if (bounds) {
                        // Keep frustum culling conservative without scanning every vertex.
                        vertex.fromBufferAttribute(position, i)
                        bounds.radius = Math.max(
                            bounds.radius,
                            bounds.center.distanceTo(vertex),
                        )
                    }
                    // Rock bases sample the terrain under their footprint.
                    rocksChanged ||= world.hasTileTypeNear(
                        ...positionOnMap,
                        TileType.Rock,
                        6,
                    )
                }
            }
            // Saved tile palettes were authored as linear RGB.
            const wornPath =
                tile.type === TileType.ImportantFootpath ||
                (tile.type === TileType.Footpath && tile.buildingId !== undefined)
            const ground = wornPath ? (tile.previousTile ?? tile) : tile
            color.setHex(ground.color, LinearSRGBColorSpace)
            if (ground.type === TileType.Forest) {
                const [x, y] = positionOnMap
                // Mix fresh olive leaves and dark litter at two scales.
                const litter =
                    0.44 +
                    this.leafLitter.sample(x / 2.5, y / 2.5) * 0.24 +
                    this.leafLitter.sample(x, y) * 0.32
                const decay = Math.min(1, Math.max(0, litter))
                const brightness = color.g
                color.setRGB(
                    color.r * 0.82 * (1 - decay) + brightness * 0.68 * decay,
                    brightness * (0.82 - 0.39 * decay),
                    color.b * 0.68 * (1 - decay) + brightness * 0.21 * decay,
                )
            } else if (ground.type === TileType.Meadow) {
                color.setRGB(color.r * 0.79, color.g * 0.7, color.b * 0.41)
            }
            if (wornPath) {
                const [x, y] = positionOnMap
                const variation =
                    this.leafLitter.sample(x / 2, y / 2) * 0.22 +
                    this.leafLitter.sample(x, y) * 0.13
                const wear =
                    (tile.type === TileType.ImportantFootpath ? 0.76 : 0.56) + variation
                const { r, g, b } = color
                // Shift the original ground toward warm soil while keeping its local value.
                color.setRGB(
                    r * (1 - 0.14 * wear) + g * 0.24 * wear,
                    g * (1 - 0.46 * wear),
                    b * (1 - 0.3 * wear),
                )
            }
            colors.setXYZ(i, color.r, color.g, color.b)
            if (indices) colors.addUpdateRange(i * 3, 3)
        }

        colors.needsUpdate = true
        if (heightsChanged) position.needsUpdate = true
        if (!indices) this.geometry.computeBoundingSphere()
        if (rocksChanged || this.cliffRevision !== world.cliffRevision) {
            this.rocks.update(rocksChanged)
            this.rockRevision = world.rockRevision
            this.cliffRevision = world.cliffRevision
        }
    }
}
