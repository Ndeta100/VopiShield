import { planVideo, type VideoPlan } from '../../shared/video-plan'
import type { StudioState } from './studio-controller'

const label = ({ width, height, fps }: VideoPlan) =>
  `${width} × ${height} · ${fps} fps`

/** What the file really is, or will be with the current settings. */
export function videoLabel({
  info,
  native,
  sourceSize,
  settings,
}: StudioState): string {
  if (info) return `${label(info.video)} · ${info.format}`
  if (!sourceSize) return ''
  if (!native) return `${sourceSize.width} × ${sourceSize.height} · sample`
  return label(planVideo(sourceSize, settings))
}
