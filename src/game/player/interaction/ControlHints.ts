export type ControlHints =
    | {
          mode: 'idle' | 'selection' | 'build' | 'removal'
          left?: string
          right?: string
      }
    | {
          mode: 'terrain'
          ctrl?: 'invert' | 'pick-height'
          left?: never
          right?: never
      }
