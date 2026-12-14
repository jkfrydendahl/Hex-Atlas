# Hex Atlas

A single-campaign hex map for tabletop RPGs. Import a PNG, JPEG, or WebP, align a hex grid, and reveal the map as your party explores.

## Run locally

Requires Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. To check the production build locally, run `npm run build` and `npm run preview`.

## At the table

1. Open a map or try **The Alder Coast** sample. Choose **Move grid** and drag the hexes over the map with a mouse or finger. Use the X/Y offsets for precise alignment or choose **Pan** to move around the map. Drag the width slider, type a pixel value, or use **−** and **+** for single-pixel adjustments.
2. Choose **Set start** and tap the party's starting hex if you know it. **Lock grid & explore** covers the map and reveals the starting hex with the party pin.
3. Use **Party** to tap a destination or drag the pin there. This reveals the destination if it is covered. Select **Find party** to recenter the map, or **Fit** to see the whole map again. **Reveal** and **Hide** let you adjust the fog directly. Move the party before hiding its current hex.
4. Choose **Measure** and tap two hexes to count the shortest distance in hexes. Choose **Mark** and tap a revealed hex to add an icon, name, and notes.
5. Use **Undo** to reverse recent reveals, hides, location edits, or party moves. A party move and any reveal it caused are undone together. Export a backup before replacing the map or unlocking an explored grid.

The map image and campaign autosave to IndexedDB for the current browser and URL. Desktop and tablet have independent saves. Use **Export backup** and **Import backup** to transfer one map along with its fog state, grid settings, and notes.

## Deploy on Vercel

Import the GitHub repository as a Vercel project. The Vite preset, build command, and output directory are defined in `vercel.json`. Use a supported Node version, such as Node 22.x or 24.x. The application is a static build and uses no environment variables.

Open the production URL on your tablet and import a backup if you started the campaign on your desktop.

[Vercel's Git deployment documentation](https://vercel.com/docs/git)
