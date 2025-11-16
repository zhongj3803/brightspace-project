const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');

// SSL options
const options = {
  key: fs.readFileSync('./key.pem'),
  cert: fs.readFileSync('./cert.pem')
};

// MIME types
const mimeTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.woff': 'application/font-woff',
  '.ttf': 'application/font-ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.otf': 'application/font-otf',
  '.wasm': 'application/wasm'
};

// Create HTTPS server
const server = https.createServer(options, (req, res) => {
  console.log(`${req.method} ${req.url}`);

  // Parse URL
  const parsedUrl = url.parse(req.url, true);
  let pathname = `.${parsedUrl.pathname}`;

  // Handle OAuth callback - redirect to frontend with query params
  if (parsedUrl.pathname === '/auth/brightspace/callback') {
    const code = parsedUrl.query.code;
    const state = parsedUrl.query.state;
    const error = parsedUrl.query.error;
    
    // Redirect to frontend with the OAuth response
    let redirectUrl = '/api-test-frontend.html';
    if (code && state) {
      redirectUrl += `?code=${code}&state=${state}`;
    } else if (error) {
      redirectUrl += `?error=${error}`;
    }
    
    res.writeHead(302, { 'Location': redirectUrl });
    res.end();
    return;
  }

  // Default to frontend if requesting root
  if (pathname === './') {
    pathname = './api-test-frontend.html';
  }

  // Get file extension
  const ext = path.parse(pathname).ext;

  // Check if file exists
  fs.exists(pathname, (exist) => {
    if (!exist) {
      // File not found
      res.statusCode = 404;
      res.end(`File ${pathname} not found!`);
      return;
    }

    // Read file
    fs.readFile(pathname, (err, data) => {
      if (err) {
        res.statusCode = 500;
        res.end(`Error getting the file: ${err}.`);
      } else {
        // Set content type
        res.setHeader('Content-type', mimeTypes[ext] || 'text/plain');
        res.end(data);
      }
    });
  });
});

const PORT = 3000;

server.listen(PORT, () => {
  console.log(`HTTPS Server running at https://localhost:${PORT}/`);
  console.log(`Frontend available at: https://localhost:${PORT}/api-test-frontend.html`);
});