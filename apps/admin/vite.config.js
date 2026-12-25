import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Sign-in tokens are in the browser's storage, so an injected script could steal
// them. This tells the browser to run only the portal's own scripts and to send
// data only to the API. It is a <meta> tag because the portal is served by
// different hosts (Caddy, Vercel, CloudFront) and this works on all of them.
const contentSecurityPolicy = (apiUrl) => ({
  name: 'content-security-policy',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'", // Material UI writes its styles into the page
        "img-src 'self' https: http: data: blob:", // photos, map tiles, previews
        `connect-src 'self' ${new URL(apiUrl.trim()).origin}`,
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
      ].join('; '),
    },
  }],
})

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  // VITE_API_URL is baked into the bundle at build time. Without it the portal
  // silently calls http://localhost:5000 from users' browsers, so fail the
  // production build (e.g. on Vercel) instead of shipping a broken site.
  if (command === 'build' && mode === 'production') {
    const apiUrl = env.VITE_API_URL?.trim()
    if (!apiUrl) {
      throw new Error('VITE_API_URL is not set. Set it to your API URL including /api, e.g. https://civicfix-api.onrender.com/api')
    }
    if (!/^https?:\/\/.+\/api\/?$/.test(apiUrl)) {
      throw new Error(`VITE_API_URL must be a full URL ending in /api (got "${apiUrl}")`)
    }
  }

  return {
    plugins: [react(), ...(command === 'build' ? [contentSecurityPolicy(env.VITE_API_URL)] : [])],
  }
})
