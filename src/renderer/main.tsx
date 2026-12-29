import { createRoot } from 'react-dom/client'
import { App } from './App'
import { StudioController } from './studio/studio-controller'
import '@fontsource-variable/inter/opsz.css'
import './styles.css'

const controller = new StudioController(window.shield, {
  createCanvas: () => document.createElement('canvas'),
  nativeSurface: () =>
    document
      .querySelector<HTMLTemplateElement>('#wgc')
      ?.content.querySelector('canvas') ?? null,
})

createRoot(document.getElementById('root')!).render(
  <App controller={controller} />,
)
