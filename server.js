'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { handler } = require('./netlify/functions/api');

const PORT = parseInt(process.env.PORT || '5000', 10);
const PUBLIC_DIR = path.resolve(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // Route API requests to Netlify Function handler
  if (pathname.startsWith('/api') || pathname.startsWith('/.netlify/functions')) {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 5_000_000) req.destroy();
    });

    req.on('end', async () => {
      const event = {
        path: pathname,
        httpMethod: req.method,
        headers: req.headers,
        queryStringParameters: Object.fromEntries(parsedUrl.searchParams),
        body: body || null,
      };

      try {
        const result = await handler(event, {});
        const headers = result.headers || {};
        res.writeHead(result.statusCode || 200, headers);
        res.end(result.body || '');
      } catch (err) {
        console.error('[DEV SERVER] API error:', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error in dev runner.' }));
      }
    });
    return;
  }

  // Serve static files from public/
  let filePath = pathname === '/' ? '/index.html' : pathname;
  // Handle /static/... alias
  if (filePath.startsWith('/static/')) {
    filePath = filePath.replace(/^\/static/, '');
  }

  const fullPath = path.join(PUBLIC_DIR, filePath);

  // Security: prevent directory traversal
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Access denied.');
  }

  fs.stat(fullPath, (err, stats) => {
    if (!err && stats.isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });
      return fs.createReadStream(fullPath).pipe(res);
    }

    // SPA fallback to index.html
    const fallbackPath = path.join(PUBLIC_DIR, 'index.html');
    fs.readFile(fallbackPath, 'utf8', (fallbackErr, content) => {
      if (fallbackErr) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('404 Not Found');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(content);
    });
  });
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n======================================================`);
    console.log(`  JARVIS AI Assistant · Local Netlify Dev Server`);
    console.log(`  Running on: http://localhost:${PORT}`);
    console.log(`  Netlify Functions API: http://localhost:${PORT}/api/health`);
    console.log(`======================================================\n`);
  });
}

module.exports = server;
