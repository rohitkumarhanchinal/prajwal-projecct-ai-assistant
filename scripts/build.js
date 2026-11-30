'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PUBLIC_STATIC = path.join(PUBLIC_DIR, 'static');

console.log('[BUILD] Preparing Netlify deployment assets...');

// Ensure public and public/static exist
if (!fs.existsSync(PUBLIC_DIR)) {
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}
if (!fs.existsSync(PUBLIC_STATIC)) {
  fs.mkdirSync(PUBLIC_STATIC, { recursive: true });
}

// Copy static files into public/ and public/static/
const files = ['index.html', 'styles.css', 'app.js'];

for (const file of files) {
  const src = path.join(PUBLIC_DIR, file);
  if (fs.existsSync(src)) {
    // Also copy to public/static/ so /static/app.js & /static/styles.css are always found
    const target = path.join(PUBLIC_STATIC, file);
    fs.copyFileSync(src, target);
    console.log(`[BUILD] Synced ${file} -> public/static/${file}`);
  }
}

console.log('[BUILD] Build completed successfully. Publish directory: "public"');
