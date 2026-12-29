import { execFileSync } from 'node:child_process'
import { test } from 'vitest'
import { built, windows } from './binaries'

// Also registered with CTest. Running them here covers prebuilt binaries.
test.runIf(windows).each(['GateTest', 'SettingsTest', 'SamplesTest', 'MaskGeometryTest'])(
  '%s passes',
  (name) => {
    execFileSync(built(name + '.exe'), { windowsHide: true, stdio: 'pipe' })
  },
)
