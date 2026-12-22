const net = require('net');

const [port, pauseMs] = process.argv.slice(2).map(Number);
const body = JSON.stringify({ idToken: 'not-a-token' });
const socket = net.connect(port, '127.0.0.1');
let answer = '';
socket.on('connect', () => {
  socket.write(
    `POST /api/v1/auth/sign-ins HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n`,
  );
  socket.write(body.slice(0, 5), () => console.log('sent'));
  setTimeout(() => socket.write(body.slice(5)), pauseMs);
});
socket.on('data', (chunk) => {
  answer += chunk;
});
socket.on('error', () => undefined);
socket.on('close', () => {
  const status = /^HTTP\/1\.1 (\d{3})/.exec(answer)?.[1];
  console.log(status ?? 'cut');
});
