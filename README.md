# Transport Tycoon MVP

A small Transport Tycoon-style prototype built with Next.js, React, TypeScript, Zustand, Tailwind CSS, and Babylon.js.

## Features

- Build roads on a grid-based map.
- Place stops and create a bus route.
- Buy buses and earn money from passengers.
- Persist the local game state in the browser.

## Requirements

- Node.js 20 or newer
- npm

## Getting Started

Install dependencies:

```bash
npm install
```

Run the development server:

```bash
npm run dev
```

Open `http://localhost:3000` in your browser.

## Scripts

```bash
npm run dev
npm run build
npm run typecheck
```

`npm run lint` is defined in `package.json`; make sure the project has a compatible Next lint setup before relying on it.

## Project Structure

- `app/` - Next.js app routes and global styles.
- `components/` - UI and game rendering components.
- `lib/game/` - Game state, terrain, pathfinding, and transport simulation logic.
- `public/models/` - Static 3D assets served by Next.js.
- `scripts/` - Utility scripts for generated assets.

## Git Notes

Generated folders such as `.next/` and `node_modules/`, local logs, TypeScript cache files, local environment files, and root-level screenshots are ignored.
