import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative base so the site works under any GitHub Pages repo name.
export default defineConfig({ base: './', plugins: [react()] })
