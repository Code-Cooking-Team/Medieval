import { type Game } from '+game/Game'
import { type Renderer } from '+game/Renderer'
import type { TerrainBrush } from '+game/world/TerrainStroke'

import { type HumanPlayer } from '../HumanPlayer'
import type { ControlHints } from './ControlHints'
import { BuildInteractions } from './methods/BuildInteractions'
import { KeyboardInteractions } from './methods/KeyboardInteractions'
import { SelectInteractions } from './methods/SelectInteractions'
import {
    type TerrainHeightPicker,
    TerrainInteractions,
} from './methods/TerrainInteractions'

export class InteractionsManager {
    private keyboard: KeyboardInteractions
    private select: SelectInteractions
    private build: BuildInteractions
    private terrain: TerrainInteractions
    private terrainBrush?: TerrainBrush
    private terrainHeightPicker?: TerrainHeightPicker
    private menuOpen = false
    private destroyed = false

    constructor(
        public game: Game,
        public renderer: Renderer,
        public player: HumanPlayer,
        private onHintsChanged?: (hints?: ControlHints) => void,
    ) {
        this.keyboard = new KeyboardInteractions(game, renderer, player)
        this.select = new SelectInteractions(game, renderer, player, onHintsChanged)
        this.build = new BuildInteractions(game, renderer, player)
        this.terrain = new TerrainInteractions(game, renderer, onHintsChanged)
        this.keyboard.menuOpen = this.menuOpen

        this.player.emitter.on('selectBuilding', this.updateMode)
        this.player.emitter.on('removalModeChanged', this.updateMode)
        this.player.emitter.on('unselectBuilding', this.updateMode)
    }

    public init() {
        this.keyboard.enable()
        this.updateMode()
    }

    public destroy() {
        this.destroyed = true
        this.keyboard.disable()
        this.build.disable()
        this.select.disable()
        this.terrain.destroy()
        this.onHintsChanged?.()

        this.player.emitter.off('selectBuilding', this.updateMode)
        this.player.emitter.off('removalModeChanged', this.updateMode)
        this.player.emitter.off('unselectBuilding', this.updateMode)
    }

    private updateMode = () => {
        if (this.destroyed) return
        this.keyboard.menuOpen = this.menuOpen
        this.terrain.setBrush(
            this.menuOpen ? undefined : this.terrainBrush,
            this.menuOpen ? undefined : this.terrainHeightPicker,
        )
        if (this.menuOpen || this.terrainBrush) {
            this.build.disable()
            this.select.disable()
            this.onHintsChanged?.(this.terrain.controlHints)
            return
        }
        if (this.player.selectedBuilding || this.player.removingBuildings) {
            this.select.disable()
            this.build.enable()
            this.onHintsChanged?.(
                this.player.removingBuildings
                    ? { mode: 'removal', left: 'Remove', right: 'Cancel' }
                    : { mode: 'build', left: 'Place', right: 'Cancel' },
            )
        } else {
            this.build.disable()
            this.select.enable()
        }
    }

    public setMenuOpen(isOpen: boolean) {
        this.menuOpen = isOpen
        this.keyboard.menuOpen = isOpen
        this.updateMode()
    }

    public setTerrainBrush(brush?: TerrainBrush, heightPicker?: TerrainHeightPicker) {
        this.terrainBrush = brush
        this.terrainHeightPicker = heightPicker
        this.updateMode()
    }
}
