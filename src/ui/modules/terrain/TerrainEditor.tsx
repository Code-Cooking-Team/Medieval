import type { InteractionsManager } from '+game/player/interaction/InteractionsManager'
import { MAX_TERRAIN_BRUSH_SIZE, type TerrainBrush } from '+game/world/TerrainStroke'
import { Button } from '+ui/components/base/Button'

import { useEffect, useMemo, useState } from 'react'

const sculptTools = [
    ['raise', 'Raise'],
    ['lower', 'Lower'],
    ['smooth', 'Smooth'],
] as const

const paintTools = [
    ['grass', 'Grass'],
    ['forest', 'Forest floor'],
    ['sand', 'Sand'],
    ['stone', 'Rocky ground'],
    ['water', 'Water'],
] as const

export function TerrainEditor({ interactions }: { interactions?: InteractionsManager }) {
    const [active, setActive] = useState(false)
    const [tool, setTool] = useState<TerrainBrush['tool']>('raise')
    const [size, setSize] = useState(7)
    const [strength, setStrength] = useState(40)
    const [noise, setNoise] = useState(35)
    const brush = useMemo(
        () => ({ tool, size, noise: noise / 100, strength: strength / 100 }),
        [tool, size, noise, strength],
    )

    useEffect(() => {
        interactions?.setTerrainBrush(active ? brush : undefined)
    }, [interactions, active, brush])

    useEffect(() => () => interactions?.setTerrainBrush(), [interactions])

    const toolButton = ([value, label]: readonly [TerrainBrush['tool'], string]) => (
        <button
            key={value}
            type="button"
            aria-pressed={tool === value}
            className="game-button px-2 py-1 aria-pressed:border-game-gold aria-pressed:bg-game-gold/20"
            onClick={() => setTool(value)}
        >
            {label}
        </button>
    )

    return (
        <div className="flex flex-col gap-3 p-4">
            <Button
                label={active ? 'Done editing' : 'Edit terrain'}
                onClick={() => setActive(!active)}
            />
            {active && (
                <p className="m-0 text-sm text-white/75">
                    {tool === 'water'
                        ? 'Connect water at different heights to form a waterfall.'
                        : 'Click or drag on the map.'}
                </p>
            )}
            <fieldset className="flex flex-wrap gap-1 border-0 p-0">
                <legend className="mb-1.5 text-sm text-game-gold">Sculpt</legend>
                {sculptTools.map(toolButton)}
            </fieldset>
            <fieldset className="flex flex-wrap gap-1 border-0 p-0">
                <legend className="mb-1.5 text-sm text-game-gold">Paint</legend>
                {paintTools.map(toolButton)}
            </fieldset>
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
