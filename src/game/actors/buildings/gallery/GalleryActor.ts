import { config } from '+config'
import { BuildingActor } from '+game/core/BuildingActor'
import { buildingSurfaceId } from '+game/core/buildingSurfaces'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { ActorType, type Position } from '+game/types'
import { rotationIndexToDeg } from '+helpers/math'

import { Matrix4, Vector3 } from 'three'

import { ownsWallLink } from '../walls/wallLinks'
import {
    galleryBlueprint,
    galleryStairsBlueprint,
    stoneGalleryBlueprint,
    stoneGalleryStairsBlueprint,
} from './galleryBlueprints'
import { galleryAngle, galleryJoinKind, galleryLinkPieces, isGalleryType, timberDeckJoinPiece, type GalleryConnection } from './galleryJoins'
import { findStoneFootingJoins, findTimberDeckJoins, stoneFootingJoinPieces } from '../walls/stoneFootingJoins'

export class GalleryActor extends BuildingActor {
    public type = ActorType.Gallery
    public blueprint = galleryBlueprint
}

export class StoneGalleryActor extends BuildingActor {
    public type = ActorType.StoneGallery
    public blueprint = stoneGalleryBlueprint
}

export class GalleryStairsActor extends BuildingActor {
    public type = ActorType.GalleryStairs
    public blueprint = galleryStairsBlueprint
}

export class StoneGalleryStairsActor extends BuildingActor {
    public type = ActorType.StoneGalleryStairs
    public blueprint = stoneGalleryStairsBlueprint
}

type GallerySpan = GalleryConnection & { kind: ReturnType<typeof galleryJoinKind> }

abstract class ConnectedGalleryRenderer<
    T extends BuildingActor,
> extends InstancedBuildingRenderer<T, string> {
    private revision = -1
    private tileRevision = -1
    private connections = new Map<
        T,
        {
            angle: number
            links: GallerySpan[]
            wallJoins: ReturnType<typeof findStoneFootingJoins>
            state: string
        }
    >()

    protected getModelState(actor: T) {
        const { surfaces } = this.game.pf
        const stone = actor.type === ActorType.StoneGallery
        const { tileRevision } = this.game.world
        if (this.revision !== surfaces.revision || this.tileRevision !== tileRevision) {
            this.revision = surfaces.revision
            this.tileRevision = tileRevision
            this.connections.clear()
        }
        const cached = this.connections.get(actor)
        if (cached) return cached.state

        const deck = surfaces.get(buildingSurfaceId(actor, 0))
        const links = deck
            ? Array.from(surfaces.joinedSurfaces(deck), (neighbor) => ({
                  dx: neighbor.position[0] - deck.position[0],
                  dz: neighbor.position[1] - deck.position[1],
                  rise: neighbor.height - deck.height,
              }))
            : []
        const [x, z] = actor.position
        const connections = links.map((link) => {
            const position: Position = [x + link.dx, z + link.dz]
            const { buildingId } = this.game.world.getTile(position)
            const neighbor = buildingId ? this.game.getActorById(buildingId) : undefined
            return { ...link, position, neighborType: neighbor?.type ?? ActorType.Empty }
        })
        const sameMaterial = connections.filter((link) => link.neighborType === actor.type)
        const angle = galleryAngle(sameMaterial.length ? sameMaterial : links)
            ?? rotationIndexToDeg(actor.rotation)
        const owned = connections.flatMap<GallerySpan>(({ position, ...link }) => {
            if (isGalleryType(link.neighborType) && !ownsWallLink(actor.position, position)) return []
            const kind = galleryJoinKind(actor.type, link, connections)
            return kind === 'covered' ? [] : [{ ...link, kind }]
        })
        const wallJoins = stone ? findStoneFootingJoins(actor) : findTimberDeckJoins(actor)
        const state = JSON.stringify([angle, actor.rotation, owned, wallJoins])
        this.connections.set(actor, { angle, links: owned, wallJoins, state })
        return state
    }

    protected getActorPrimitives(actor: T, level: number, state: string | undefined) {
        const { tileSize } = config.renderer
        const rotation = rotationIndexToDeg(actor.rotation)
        const transform = new Matrix4()
            .makeRotationY(-rotation)
            .scale(new Vector3(tileSize, tileSize, tileSize))
        const { angle, links, wallJoins } = this.connections.get(actor)!
        const alignment = new Matrix4().makeRotationY(angle - rotation)
        return [
            ...super.getActorPrimitives(actor, level, state).map((piece) => ({
                ...piece,
                matrix: piece.matrix.clone().premultiply(alignment),
            })),
            ...[
                ...links.flatMap((link) => galleryLinkPieces(link, actor.type, link.neighborType, link.kind)),
                ...(actor.type === ActorType.StoneGallery
                    ? wallJoins.flatMap(stoneFootingJoinPieces)
                    : wallJoins.map(timberDeckJoinPiece)),
            ].map(({ mesh, matrix }) => ({ mesh, matrix: matrix.premultiply(transform) })),
        ]
    }

    public destroy() {
        this.connections.clear()
        super.destroy()
    }
}

export class GalleryRenderer extends ConnectedGalleryRenderer<GalleryActor> {
    public actorType = ActorType.Gallery
    protected buildingModel = galleryBlueprint.buildingModel
}

export class StoneGalleryRenderer extends ConnectedGalleryRenderer<StoneGalleryActor> {
    public actorType = ActorType.StoneGallery
    protected buildingModel = stoneGalleryBlueprint.buildingModel
}

export class GalleryStairsRenderer extends InstancedBuildingRenderer<GalleryStairsActor> {
    public actorType = ActorType.GalleryStairs
    protected buildingModel = galleryStairsBlueprint.buildingModel
}


export class StoneGalleryStairsRenderer extends InstancedBuildingRenderer<StoneGalleryStairsActor> {
    public actorType = ActorType.StoneGalleryStairs
    protected buildingModel = stoneGalleryStairsBlueprint.buildingModel
}
