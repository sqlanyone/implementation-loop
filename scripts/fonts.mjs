import { cp, readdir, readFile } from 'node:fs/promises'

const fonts = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
const notices = await readFile('THIRD_PARTY_NOTICES.md', 'utf8')
for (const family of await readdir(fonts, { withFileTypes: true })) {
  if (family.isDirectory() && !notices.includes('[' + family.name + '](') &&
      !notices.includes('### ' + family.name + ' ')) {
    throw new Error('Check the license for the new font family ' + family.name)
  }
}

await cp(fonts, 'pad/dist/excalidraw-assets/fonts', { recursive: true })
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await cp(file, 'pad/dist/' + file)
}
