import { cp } from 'node:fs/promises'

// Serve the drawing fonts from the local pad.
await cp('node_modules/@excalidraw/excalidraw/dist/prod/fonts',
  'pad/dist/excalidraw-assets/fonts', { recursive: true })
