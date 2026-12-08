import { config } from '+config'

import { expect, test } from 'bun:test'
import { PerspectiveCamera, Scene } from 'three'
import { WebGPURenderer } from 'three/webgpu'

import { GamePostProcessing } from './GamePostProcessing'

test.each([
    { showcase: false, bokehEnable: false, expected: false },
    { showcase: false, bokehEnable: true, expected: true },
    { showcase: true, bokehEnable: false, expected: true },
])(
    'enables depth of field with showcase=$showcase and bokehEnable=$bokehEnable',
    ({ showcase, bokehEnable, expected }) => {
        const previous = config.postProcessing.bokehEnable
        config.postProcessing.bokehEnable = bokehEnable
        const postProcessing = new GamePostProcessing(
            new WebGPURenderer(),
            new Scene(),
            new PerspectiveCamera(),
            showcase,
        )

        try {
            expect(postProcessing.depthOfFieldEnabled).toBe(expected)
        } finally {
            postProcessing.destroy()
            config.postProcessing.bokehEnable = previous
        }
    },
)
