import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const gateway = new URL(process.env.TIINY_BASE_URL || 'http://host.docker.internal:8800/v1');
if (!['http:', 'https:'].includes(gateway.protocol) || gateway.username || gateway.password || gateway.search || gateway.hash) {
  throw new Error('TIINY_BASE_URL must be an HTTP(S) base URL without credentials, query parameters, or a fragment.');
}
gateway.pathname = gateway.pathname.replace(/\/+$/, '') + '/';
const apiKey = process.env.TIINY_API_KEY?.trim();
const port = Number(process.env.PORT || 8080);
const maxBodyBytes = 24 * 1024 * 1024;

const routes = new Map([
  ['/api/models', { method: 'GET', path: 'models', timeout: 18_000 }],
  ['/api/chat/completions', { method: 'POST', path: 'chat/completions', timeout: 175_000 }],
  ['/api/audio/speech', { method: 'POST', path: 'audio/speech', timeout: 175_000 }]
]);
const htmlFile = new URL('./tiiny_pdf.html', import.meta.url);
const pdfJsRoot = new URL('./node_modules/pdfjs-dist/', import.meta.url);
const staticAssets = new Map([
  ['build/pdf.min.mjs', 'text/javascript; charset=utf-8'],
  ['build/pdf.worker.min.mjs', 'text/javascript; charset=utf-8'],
  ['LICENSE', 'text/plain; charset=utf-8']
]);

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: { message } });
}

async function proxy(req, res, route) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== route.method) {
    res.setHeader('Allow', route.method);
    return sendError(res, 405, 'Method not allowed.');
  }
  if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
    return sendError(res, 403, 'Use the app to call this endpoint.');
  }
  if (!apiKey) {
    return sendError(res, 503, 'The gateway is missing TIINY_API_KEY. Configure it in the app environment.');
  }

  let body;
  if (req.method === 'POST') {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return sendError(res, 415, 'Expected application/json.');
    }
    if (Number(req.headers['content-length']) > maxBodyBytes) {
      return sendError(res, 413, 'Request exceeds the 24 MiB limit. Use a shorter reference recording.');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > maxBodyBytes) {
        res.setHeader('Connection', 'close');
        return sendError(res, 413, 'Request exceeds the 24 MiB limit. Use a shorter reference recording.');
      }
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks, length);
    if (!length) return sendError(res, 400, 'Expected a JSON request body.');
  }

  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const timeout = AbortSignal.timeout(route.timeout);
  try {
    const headers = { Authorization: 'Bearer ' + apiKey };
    if (body) headers['Content-Type'] = 'application/json';
    const upstream = await fetch(new URL(route.path, gateway), {
      method: route.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.any([timeout, disconnected.signal])
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      const message = [401, 403].includes(upstream.status)
        ? 'The Tiiny gateway rejected the configured API key.'
        : 'The Tiiny gateway could not complete the request. Check the selected model and gateway status.';
      return sendError(res, upstream.status, message);
    }

    const contentType = upstream.headers.get('content-type') || '';
    const expected = route.path === 'audio/speech'
      ? /^(audio\/|application\/(octet-stream|mp3)(?:;|$))/i
      : /^application\/json(?:;|$)/i;
    if (!upstream.body || !expected.test(contentType)) {
      await upstream.body?.cancel();
      return sendError(res, 502, 'The Tiiny gateway returned an unexpected response format.');
    }
    res.writeHead(upstream.status, { 'Content-Type': contentType });
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch {
    if (disconnected.signal.aborted) return;
    if (res.headersSent) return res.destroy();
    if (timeout.aborted) return sendError(res, 504, 'The Tiiny gateway took too long to respond.');
    sendError(res, 502, 'Could not reach the Tiiny gateway. Check TIINY_BASE_URL and gateway availability.');
  }
}

async function serveFile(req, res, file, type, cacheControl) {
  const info = await stat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info?.isFile()) return sendError(res, 404, 'Not found.');
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, 'Cache-Control': cacheControl });
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(file), res);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const path = req.url.split('?')[0];
    const route = routes.get(path);
    if (route) return await proxy(req, res, route);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return sendError(res, 405, 'Method not allowed.');
    }
    if (path === '/health') return sendJson(res, 200, { status: 'ok' });
    if (path === '/' || path === '/tiiny_pdf.html') {
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src blob:; object-src 'none'; base-uri 'self'");
      return await serveFile(req, res, htmlFile, 'text/html; charset=utf-8', 'no-cache');
    }
    if (path.startsWith('/pdfjs/')) {
      const asset = path.slice('/pdfjs/'.length);
      const type = staticAssets.get(asset)
        || (/^(?:cmaps\/[\w.-]+\.bcmap|standard_fonts\/[\w.-]+\.(?:pfb|ttf))$/.test(asset) && 'application/octet-stream');
      if (type) return await serveFile(req, res, new URL(asset, pdfJsRoot), type, 'public, max-age=86400');
    }
    sendError(res, 404, 'Not found.');
  } catch {
    if (res.headersSent) res.destroy();
    else sendError(res, 500, 'Tiiny PDF could not process the request.');
  }
});

server.listen(port, '0.0.0.0', () => console.log('Tiiny PDF listening on port ' + server.address().port));
