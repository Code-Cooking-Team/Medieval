import { config } from '+config'
import { type BuildingActor } from '+game/core/BuildingActor'
import { type BuildingPrimitive } from '+game/renderer/lib/BuildingModel'
import { InstancedBuildingRenderer } from '+game/renderer/lib/InstancedBuildingRenderer'
import { type Position } from '+game/types'
import { rotationIndexToDeg } from '+helpers/math'

import { Matrix4, Vector3 } from 'three'

import { findWallLinks, ownsWallLink, type WallLink, wallTileKey } from './wallLinks'

export abstract class ConnectedWallRenderer<
    TActor extends BuildingActor,
> extends InstancedBuildingRenderer<TActor, string> {
    private walls = new Map<string, TActor>()
    private links = new Map<
        TActor,
        {
            revision: number
            tileRevision: number
            rotation: number
            modelAngle: number
            state: string
            links: WallLink[]
            extraPieces: BuildingPrimitive[]
        }
    >()
    private revision = 0

    protected abstract linkPieces(link: WallLink, level: number): BuildingPrimitive[]

    protected extraWallLinks(_actor: TActor): WallLink[] {
        return []
    }

    protected extraWallPieces(_actor: TActor): BuildingPrimitive[] {
        return []
    }

    protected wallModelAngle(_links: readonly WallLink[]) {
        return 0
    }

    public destroy() {
        this.walls.clear()
        this.links.clear()
        super.destroy()
    }

    protected onAddActor(actor: TActor) {
        super.onAddActor(actor)
        this.walls.set(wallTileKey(actor.position), actor)
        this.revision++
    }

    protected onRemoveActor(actor: TActor) {
        super.onRemoveActor(actor)
        this.walls.delete(wallTileKey(actor.position))
        this.links.delete(actor)
        this.revision++
    }

    protected getModelState(actor: TActor) {
        const cached = this.links.get(actor)
        const { tileRevision } = this.game.world
        if (
            cached?.revision === this.revision &&
            cached.tileRevision === tileRevision &&
            cached.rotation === actor.rotation
        ) {
            return cached.state
        }

        const heightAt = (position: Position) => this.game.world.getTile(position).height
        const neighbors = findWallLinks(
            actor.position,
            heightAt(actor.position),
            (position) => {
                const neighbor = this.walls.get(wallTileKey(position))
                return neighbor?.player === actor.player ? heightAt(position) : undefined
            },
            () => true,
        )
        const [x, z] = actor.position
        const links = [
            ...neighbors.filter(({ dx, dz }) =>
                ownsWallLink(actor.position, [x + dx, z + dz]),
            ),
            ...this.extraWallLinks(actor),
        ]
        const modelAngle = this.wallModelAngle(neighbors)
        const extraPieces = this.extraWallPieces(actor)
        const state = [
            actor.rotation,
            modelAngle,
            ...links.map(({ dx, dz, rise }) => [dx, dz, rise]),
            ...extraPieces.map(({ matrix }) => matrix.elements),
        ].join('|')
        this.links.set(actor, {
            revision: this.revision,
            tileRevision,
            rotation: actor.rotation,
            modelAngle,
            state,
            links,
            extraPieces,
        })
        return state
    }

    protected getActorPrimitives(
        actor: TActor,
        level: number,
        state: string | undefined,
    ) {
        const ts = config.renderer.tileSize
        const local = new Matrix4()
            .makeRotationY(-rotationIndexToDeg(actor.rotation))
            .scale(new Vector3(ts, ts, ts))
        const { links, modelAngle, extraPieces } = this.links.get(actor)!
        const model = super.getActorPrimitives(actor, level, state)
        const alignment = new Matrix4().makeRotationY(modelAngle)
        return [
            ...(modelAngle
                ? model.map((piece) => ({
                      ...piece,
                      matrix: piece.matrix.clone().premultiply(alignment),
                  }))
                : model),
            ...extraPieces.map(({ mesh, matrix }) => ({
                mesh,
                matrix: matrix.clone().premultiply(local),
            })),
            ...links.flatMap((link) =>
                this.linkPieces(link, level).map(({ mesh, matrix }) => ({
                    mesh,
                    matrix: matrix.premultiply(local),
                })),
            ),
        ]
    }
}
