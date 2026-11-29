// An HTTPS server for the Git repositories under a directory. It serves
// Git's smart HTTP protocol through git http-backend, to requests that sign
// in with a token as their password, and prints its port once it listens.
//
//   node https-server.mjs <directory> <token> <key file> <certificate file>
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import https from 'node:https';

const [root, token, key, cert] = process.argv.slice(2);

function password(authorization = '') {
  const [scheme, encoded = ''] = authorization.split(' ');
  if (scheme !== 'Basic') return undefined;
  const credentials = Buffer.from(encoded, 'base64').toString();
  return credentials.slice(credentials.indexOf(':') + 1);
}

const server = https.createServer(
  { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
  (request, response) => {
    if (password(request.headers.authorization) !== token) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' });
      response.end();
      return;
    }
    const url = new URL(request.url, 'https://localhost');
    const header = (name, variable) =>
      request.headers[name] === undefined
        ? {}
        : { [variable]: request.headers[name] };
    const backend = spawn('git', ['http-backend'], {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: decodeURIComponent(url.pathname),
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: request.method,
        REMOTE_ADDR: '127.0.0.1',
        ...header('content-type', 'CONTENT_TYPE'),
        ...header('content-length', 'CONTENT_LENGTH'),
        ...header('content-encoding', 'HTTP_CONTENT_ENCODING'),
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    // A backend that stops early doesn't take the server down.
    backend.stdin.on('error', () => {});
    request.pipe(backend.stdin);
    // A CGI program prints its headers, a blank line, and the body.
    let head = Buffer.alloc(0);
    let body = false;
    backend.stdout.on('data', (chunk) => {
      if (body) return response.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) return;
      body = true;
      let status = 200;
      const headers = {};
      for (const line of head.subarray(0, end).toString().split('\r\n')) {
        const colon = line.indexOf(':');
        const name = line.slice(0, colon);
        const value = line.slice(colon + 1).trim();
        if (name.toLowerCase() === 'status') status = parseInt(value, 10);
        else headers[name] = value;
      }
      response.writeHead(status, headers);
      response.write(head.subarray(end + 4));
    });
    backend.stdout.on('end', () => response.end());
  },
);
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
