import { WalkableActor } from '+game/core/WalkableActor'
import { ActorType, type Path, type Position } from '+game/types'
import { distanceBetweenPoints } from '+helpers/math'
import { random } from '+helpers/random'

const threatRange = 10
const fleeDistance = 10
const startleTicks = 12
const escapeSearchSteps = 14
const neighbors = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
] as const

interface EscapeTile {
    position: Position
    steps: number
    previous?: EscapeTile
}

export class DeerActor extends WalkableActor {
    public type = ActorType.Deer
    public isFleeing = false

    private grazeTicks = random(14, 26, true)
    private stepTicks = 0
    private escapeRetryTicks = 0
    private startleAlert?: { origin: Position; ticks: number }

    public startle(origin: Position) {
        this.startleAlert = { origin, ticks: startleTicks }
        this.beginFleeing()
    }

    public tick() {
        super.tick()

        const threat = this.game
            .findActorsByPosition(this.position, threatRange)
            .filter(({ type }) => type === ActorType.Human || type === ActorType.Boar)
            .sort(
                (a, b) =>
                    distanceBetweenPoints(this.position, a.position) -
                    distanceBetweenPoints(this.position, b.position),
            )[0]

        const alert = this.startleAlert
        const threatPosition = threat?.position ?? alert?.origin
        if (alert && --alert.ticks === 0) this.startleAlert = undefined

        if (threatPosition) {
            if (!this.isFleeing) this.beginFleeing()

            if (!this.hasPath() && this.escapeRetryTicks-- <= 0) {
                this.path = this.findEscapePath(threatPosition)
                this.escapeRetryTicks = this.hasPath() ? 0 : 4
            }
        }

        if (this.hasPath()) {
            if (this.isFleeing) {
                this.move()
            } else if (this.stepTicks > 0) {
                this.stepTicks--
            } else {
                this.move()
                this.stepTicks = 1
            }
            return
        }

        if (this.isFindingPath || threatPosition) return
        this.isFleeing = false
        if (--this.grazeTicks > 0) return

        this.grazeTicks = random(14, 26, true)
        this.path = this.game.pf.findIdleStep(this.position)
    }

    private beginFleeing() {
        this.cancelPath()
        this.isFleeing = true
        this.stepTicks = 0
        this.escapeRetryTicks = 0
    }

    private canWalkTo(destination: Position) {
        return (
            this.game.world.hasTile(destination) &&
            this.game.world.getTile(destination).canWalk
        )
    }

    private findEscapePath(threat: Position): Path {
        const start: EscapeTile = { position: this.position, steps: 0 }
        const queue = [start]
        const visited = new Set<string>([this.position.join(',')])
        let best: EscapeTile | undefined
        let bestScore = distanceBetweenPoints(this.position, threat)

        // Search reachable tiles in every direction, with a fixed budget per attempt.
        // Keep the route found here so an escape never adds work to the shared queue.
        for (let i = 0; i < queue.length; i++) {
            const tile = queue[i]!
            if (tile.steps >= escapeSearchSteps) continue
            const [x, y] = tile.position

            for (const [dx, dy] of neighbors) {
                const position: Position = [x + dx, y + dy]
                const key = position.join(',')
                if (visited.has(key) || !this.canWalkTo(position)) continue
                if (
                    dx &&
                    dy &&
                    (!this.canWalkTo([x + dx, y]) || !this.canWalkTo([x, y + dy]))
                ) {
                    continue
                }

                visited.add(key)
                const next = { position, steps: tile.steps + 1, previous: tile }
                queue.push(next)
                const distance = distanceBetweenPoints(this.position, position)
                if (distance > fleeDistance + 0.5) continue

                const score = distanceBetweenPoints(position, threat)
                if (score > bestScore) {
                    best = next
                    bestScore = score
                }
            }
        }

        const path: Path = []
        while (best?.previous) {
            const [x, y] = best.position
            path.push({ x, y })
            best = best.previous
        }
        return path.reverse()
    }
}
