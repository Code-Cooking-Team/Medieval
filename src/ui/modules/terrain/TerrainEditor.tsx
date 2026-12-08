import type { InteractionsManager } from '+game/player/interaction/InteractionsManager'
import { MAX_TERRAIN_BRUSH_SIZE, type TerrainBrush } from '+game/world/TerrainStroke'
import { Button } from '+ui/components/base/Button'

import {
    ArrowDown,
    ArrowUp,
    CircleDot,
    Layers,
    type LucideIcon,
    Mountain,
    ScanLine,
    Sprout,
    Trees,
    Waves,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

const sculptTools = [
    ['raise', 'Raise', ArrowUp],
    ['lower', 'Lower', ArrowDown],
    ['smooth', 'Smooth', ScanLine],
    ['flatten', 'Flatten', Layers],
] as const

const paintTools = [
    ['grass', 'Grass', Sprout],
    ['forest', 'Forest floor', Trees],
    ['sand', 'Sand', CircleDot],
    ['stone', 'Rocky ground', Mountain],
    ['water', 'Water', Waves],
] as const

export function TerrainEditor({ interactions }: { interactions?: InteractionsManager }) {
    const [tool, setTool] = useState<TerrainBrush['tool']>('raise')
    const [size, setSize] = useState(7)
    const [strength, setStrength] = useState(40)
    const [noise, setNoise] = useState(35)
    const [followTerrain, setFollowTerrain] = useState(true)
    const [height, setHeight] = useState('0')
    const [pickingHeight, setPickingHeight] = useState(false)
    const sampleHeight = useCallback((elevation: number) => {
        setHeight(String(Number(elevation.toFixed(2))))
        setPickingHeight(false)
    }, [])
    const brush = useMemo(
        () => ({
            tool,
            size,
            noise: noise / 100,
            strength: strength / 100,
            followTerrain,
            targetHeight: height.trim() === '' ? undefined : Number(height),
        }),
        [tool, size, noise, strength, followTerrain, height],
    )

    useEffect(() => {
        interactions?.setTerrainBrush(
            brush,
            brush.tool === 'flatten' && pickingHeight ? sampleHeight : undefined,
        )
    }, [interactions, brush, pickingHeight, sampleHeight])

    useEffect(() => () => interactions?.setTerrainBrush(), [interactions])

    const toolButton = ([value, label, Icon]: readonly [
        TerrainBrush['tool'],
        string,
        LucideIcon,
    ]) => (
        <button
            key={value}
            type="button"
            aria-pressed={tool === value}
            className={`game-button min-h-12 min-w-0 justify-start gap-2 rounded-md border border-game-gold/35 px-2.5 py-2 text-left text-sm leading-tight aria-pressed:border-game-gold aria-pressed:bg-game-gold/25 ${value === 'water' ? 'col-span-2' : ''}`}
            onClick={() => {
                setTool(value)
                setPickingHeight(false)
            }}
        >
            <Icon size={18} className="shrink-0" aria-hidden="true" />
            <span>{label}</span>
        </button>
    )

    return (
        <div className="flex flex-col gap-3 p-4">
            <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
                <legend className="mb-1.5 text-sm text-game-gold">Sculpt</legend>
                {sculptTools.map(toolButton)}
            </fieldset>
            <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
                <legend className="mb-1.5 text-sm text-game-gold">Paint</legend>
                {paintTools.map(toolButton)}
            </fieldset>
            <p className="m-0 text-xs leading-relaxed text-white/75">
                Hold <kbd className="text-game-gold">Shift</kbd> to smooth. Hold{' '}
                <kbd className="text-game-gold">Ctrl</kbd> to swap Raise and Lower.
            </p>
            {tool === 'water' && (
                <div className="flex flex-col gap-1 text-sm">
                    <label className="flex items-center gap-2 text-game-gold">
                        <input
                            type="checkbox"
                            checked={followTerrain}
                            onChange={(event) =>
                                setFollowTerrain(event.currentTarget.checked)
                            }
                        />
                        Follow terrain
                    </label>
                    <span className="text-white/75">
                        {followTerrain
                            ? 'Carves a channel that follows the slope.'
                            : 'Keeps the starting elevation on nearby ground.'}
                    </span>
                    <span className="text-white/75">
                        Connect water at different heights to form a waterfall.
                    </span>
                </div>
            )}
            {tool === 'flatten' && (
                <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-1 flex-col gap-1 text-sm text-game-gold">
                        Target elevation
                        <input
                            type="number"
                            step="0.1"
                            value={height}
                            className="game-input w-24"
                            onChange={(event) => setHeight(event.currentTarget.value)}
                        />
                    </label>
                    <Button
                        label={pickingHeight ? 'Cancel picking' : 'Pick height'}
                        className="px-2"
                        onClick={() => setPickingHeight(!pickingHeight)}
                    />
                    {pickingHeight && (
                        <p role="status" className="m-0 w-full text-sm text-white/75">
                            Click the map to pick an elevation.
                        </p>
                    )}
                </div>
            )}
            <BrushSlider
                label="Brush diameter"
                value={size}
                valueText={`${size} ${size === 1 ? 'tile' : 'tiles'}`}
                min={1}
                max={MAX_TERRAIN_BRUSH_SIZE}
                step={2}
                onChange={setSize}
            />
            <BrushSlider
                label="Brush strength"
                value={strength}
                valueText={`${strength}%`}
                min={5}
                max={100}
                step={5}
                onChange={setStrength}
            />
            <BrushSlider
                label="Terrain variation"
                value={noise}
                valueText={`${noise}%`}
                min={0}
                max={100}
                step={5}
                onChange={setNoise}
            />
        </div>
    )
}

function BrushSlider({
    label,
    value,
    valueText,
    min,
    max,
    step,
    onChange,
}: {
    label: string
    value: number
    valueText: string
    min: number
    max: number
    step: number
    onChange: (value: number) => void
}) {
    return (
        <label className="flex flex-col gap-1 text-sm text-game-gold">
            <span className="flex justify-between">
                <span>{label}</span>
                <span aria-hidden="true">{valueText}</span>
            </span>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                aria-valuetext={valueText}
                className="w-full accent-game-gold"
                onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
            />
        </label>
    )
}
