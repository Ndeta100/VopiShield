import { execFileSync } from 'node:child_process'
import { test } from 'vitest'
import { built, windows } from './binaries'

// Also registered with CTest. Running them here covers prebuilt binaries.
test.runIf(windows).each(['GateTest', 'SettingsTest', 'SamplesTest', 'Nv12Test', 'MaskGeometryTest', 'PageAreaTest', 'RulesTest', 'DetectorTest'])(
  '%s passes',
  (name) => {
    execFileSync(built(name + '.exe'), { windowsHide: true, stdio: 'pipe' })
  },
)

test.runIf(windows)(
  'the camera library covers, shows, scales and unloads',
  () => {
    execFileSync(built('CameraTest.exe'), [built('VopiCamera.dll')], {
      windowsHide: true,
      stdio: 'pipe',
    })
  },
  30_000,
)
