import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as createTlsServer, type ServerOptions } from 'node:https';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { attachAttemptWebSocket } from './attempt-websocket.ts';
import type { AttemptService } from './index.ts';
import { openPairingStorage } from './pairing-storage.ts';
import type { EmitTutorEvent } from './tutor-service.ts';

const FIRST_FRAME_BYTES = 1024;
const FIRST_FRAME_TIMEOUT_MS = 5000;
const MAX_STUDY_FRAME_BYTES = 32 * 1024;
const OFFER_SECRET = /^op1_[A-Za-z0-9_-]{43}$/;
const DEVICE_CREDENTIAL = /^od1_[A-Za-z0-9_-]{43}$/;

export interface AuthenticatedHostOptions {
  authPath: string;
  service: AttemptService;
  host?: string;
  port?: number;
  tls?: ServerOptions;
  onError?: (error: unknown) => void;
}

const readFirstFrame = (data: WebSocket.RawData, isBinary: boolean) => {
  if (isBinary || !Buffer.isBuffer(data) || data.length > FIRST_FRAME_BYTES) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(data.toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) {
    return null;
  }
  if ('type' in value) {
    if (value.type === 'pair.redeem' && 'secret' in value &&
      typeof value.secret === 'string' && OFFER_SECRET.test(value.secret)) {
      return { type: value.type, token: value.secret } as const;
    }
    if (value.type === 'study.authenticate' && 'credential' in value &&
      typeof value.credential === 'string' && DEVICE_CREDENTIAL.test(value.credential)) {
      return { type: value.type, token: value.credential } as const;
    }
  }
  return null;
};

export const startAuthenticatedHost = async ({
  authPath,
  service,
  host = '127.0.0.1',
  port = 0,
  tls,
  onError = () => {},
}: AuthenticatedHostOptions) => {
  if (!tls && host !== '127.0.0.1' && host !== '::1') {
    throw new Error('TLS is required outside loopback');
  }
  const server = tls ? createTlsServer(tls) : createServer();
  const pairing = openPairingStorage(authPath);
  const wsOptions = {
    noServer: true,
    maxPayload: MAX_STUDY_FRAME_BYTES,
    closeTimeout: 1000,
  };
  const sockets = new WebSocketServer(wsOptions);
  const authenticated = new Map<WebSocket, { deviceId: string; learnerId: string }>();
  const emitTutorEvent: EmitTutorEvent = (learnerId, event) => {
    let frame: string | undefined;
    for (const [socket, device] of authenticated) {
      if (device.learnerId !== learnerId || socket.readyState !== WebSocket.OPEN ||
        socket.bufferedAmount > MAX_STUDY_FRAME_BYTES) continue;
      try {
        socket.send(frame ??= JSON.stringify(event));
      } catch {
        // Hints are best effort; a subsequent tutor.get reads the durable state.
      }
    }
  };

  server.on('request', (_request, response) => {
    response.writeHead(404).end();
  });
  server.on('upgrade', (request, connection, head) => {
    const path = request.url;
    if (path !== '/pair' && path !== '/study') {
      connection.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    if (request.headers['sec-websocket-protocol'] !== undefined) {
      connection.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, connection, head, (socket) => {
      const reportSocketError = () => onError(new Error('Host WebSocket error'));
      socket.on('error', reportSocketError);
      const deadline = performance.now() + FIRST_FRAME_TIMEOUT_MS;
      const timer = setTimeout(() => {
        socket.close(1008, 'Authentication timed out');
      }, FIRST_FRAME_TIMEOUT_MS);
      socket.once('close', () => {
        clearTimeout(timer);
        authenticated.delete(socket);
      });
      socket.once('message', (data, isBinary) => {
        clearTimeout(timer);
        if (socket.readyState !== WebSocket.OPEN) return;
        if (performance.now() >= deadline) {
          socket.close(1008, 'Authentication timed out');
          return;
        }
        const frame = readFirstFrame(data, isBinary);
        try {
          if (path === '/pair' && frame?.type === 'pair.redeem') {
            const device = pairing.redeem(frame.token);
            if (device) {
              socket.send(JSON.stringify({ type: 'pair.redeemed', ...device }));
              socket.close(1000);
              return;
            }
          }
          if (path === '/study' && frame?.type === 'study.authenticate') {
            const device = pairing.authenticate(frame.token);
            if (device) {
              authenticated.set(socket, device);
              socket.send(JSON.stringify({
                type: 'study.authenticated',
                identity: device.identity,
              }));
              socket.off('error', reportSocketError);
              attachAttemptWebSocket(socket, device, service, () => {
                onError(new Error('Authenticated study request or socket failed'));
              }, emitTutorEvent);
              return;
            }
          }
        } catch {
          socket.close(1011, 'Host unavailable');
          onError(new Error('Host authentication failed'));
          return;
        }
        socket.close(1008, 'Authentication rejected');
      });
    });
  });

  try {
    const listening = once(server, 'listening');
    server.listen(port, host);
    await listening;
  } catch (error) {
    pairing.close();
    throw error;
  }
  server.on('error', onError);

  const address = server.address() as AddressInfo;
  let closing: Promise<void> | undefined;
  return {
    address,
    createPairingOffer(learnerId: string) {
      return pairing.createOffer(learnerId);
    },
    revokeDevice(deviceId: string) {
      if (!pairing.revoke(deviceId)) return false;
      for (const [socket, device] of authenticated) {
        if (device.deviceId !== deviceId) continue;
        authenticated.delete(socket);
        socket.close(1008, 'Device revoked');
      }
      return true;
    },
    close() {
      if (!closing) {
        closing = Promise.all([once(server, 'close'), once(sockets, 'close')])
          .then(() => undefined)
          .finally(() => pairing.close());
        server.close();
        server.closeAllConnections();
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
      }
      return closing;
    },
  };
};
