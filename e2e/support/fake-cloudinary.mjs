// A stand-in for the Cloudinary *admin* API that the Worker calls server-side (destroy), for e2e.
// The Worker only uses it for demo- projects (CLOUDINARY_API_BASE). Browser-side calls to
// api.cloudinary.com / res.cloudinary.com are intercepted by Playwright instead (cloudinary.ts).
//   node e2e/support/fake-cloudinary.mjs <port>
//   GET /__destroyed → ["families/…", …]   (what the Worker asked to destroy)
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8790);
const destroyed = [];

createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) return send(200, { ok: true });
  if (req.method === 'GET' && req.url === '/__destroyed') return send(200, destroyed);
  if (req.method === 'POST' && /^\/v1_1\/[^/]+\/image\/destroy$/.test(req.url ?? '')) {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      // multipart/form-data from the Worker: pull out the fields we check.
      const field = (name) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body)?.[1];
      const publicId = field('public_id');
      if (!publicId || !field('signature') || !field('timestamp') || !field('api_key')) return send(400, { error: { message: 'missing fields' } });
      destroyed.push(publicId);
      send(200, { result: 'ok' });
    });
    return undefined;
  }
  return send(404, { error: { message: 'not found' } });
}).listen(port, '127.0.0.1', () => console.log(`fake cloudinary on ${port}`));
