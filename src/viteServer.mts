import express from 'express'
import path from 'path'
import { createServer } from 'vite'
import fs from 'fs'
import type {Server} from 'node:http'

export const createViteDevServer = async (cwd = path.resolve('../', 'bacon-front-vite'), server?: Server) => {
  if (!fs.existsSync(cwd)) throw new Error(`No such directory: ${cwd}`)
  const app = express.Router()

  const vite = await createServer({
    root: cwd,
    logLevel: 'info',
    server: {
      host: '127.0.0.1',
      middlewareMode: true,
      hmr: server ? {server} : undefined,
      watch: {
        usePolling: true,
        interval: 100,
      },
    },
  })

  app.use(vite.middlewares)

  app.use('*', async (req, res) => {
    try {
      const url = req.originalUrl

      const html = fs.readFileSync(path.resolve(cwd, 'index.html'), 'utf-8')

      res.status(200)
        .set({ 'Content-Type': 'text/html' })
        .end(await vite.transformIndexHtml(url, html))
    } catch (e) {
      if (e instanceof Error) {
        vite.ssrFixStacktrace(e)
        console.log(e.stack)
        res.status(500).end(e.stack)
      }
    }
  })

  return { app, vite }
}
