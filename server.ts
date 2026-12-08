import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { WebSocket, WebSocketServer } from 'ws';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import type { WsClientEvent, WsServerEvent } from './src/shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const PROJECT_ID = firebaseConfig.projectId;
const BLOB_DIR = path.resolve(process.cwd(), '.encrypted_blobs');
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

const JWKS = createRemoteJWKSet(
  new URL(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
  )
);

interface AuthedRequest extends Request {
  uid?: string;
  emailVerified?: boolean;
}

async function verifyFirebaseIdToken(token: string): Promise<{
  uid: string;
  emailVerified: boolean;
}> {
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: `https://securetoken.google.com/${PROJECT_ID}`,
    audience: PROJECT_ID,
  });

  const uid = typeof payload.user_id === 'string' ? payload.user_id : payload.sub;
  if (!uid) {
    throw new Error('Token missing subject UID.');
  }
  return {
    uid,
    emailVerified: payload.email_verified === true,
  };
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.emailVerified) {
      res.status(403).json({ error: 'Forbidden: Verified email required' });
      return;
    }
    req.uid = verified.uid;
    req.emailVerified = verified.emailVerified;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
}

function safeSend(ws: WebSocket, event: WsServerEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

async function startServer(): Promise<void> {
  await fs.mkdir(BLOB_DIR, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'cipherline-relay' });
  });

  // Upload opaque AES-256-GCM encrypted attachment blob
  app.post(
    '/api/attachments',
    requireFirebaseAuth,
    express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES }),
    async (req: AuthedRequest, res: Response) => {
      try {
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_ATTACHMENT_BYTES) {
          res.status(400).json({ error: 'Invalid encrypted attachment payload' });
          return;
        }
        const requestedId = req.header('x-attachment-id');
        const attachmentId =
          requestedId && /^att_[a-f0-9]{24}$/.test(requestedId)
            ? requestedId
            : `att_${crypto.randomBytes(12).toString('hex')}`;
        const targetPath = path.resolve(BLOB_DIR, attachmentId);
        if (!targetPath.startsWith(BLOB_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid attachment path' });
          return;
        }
        await fs.writeFile(targetPath, body);
        res.status(201).json({ attachmentId, bytes: body.length });
      } catch (err) {
        console.error('Attachment upload failed:', err);
        res.status(500).json({ error: 'Failed to store encrypted attachment' });
      }
    }
  );

  // Fetch opaque encrypted attachment blob for client-side decryption
  app.get(
    '/api/attachments/:id',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      try {
        const id = req.params.id;
        if (!id || !/^att_[a-f0-9]{24}$/.test(id)) {
          res.status(400).json({ error: 'Invalid attachment identifier' });
          return;
        }
        const targetPath = path.resolve(BLOB_DIR, id);
        if (!targetPath.startsWith(BLOB_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid attachment path' });
          return;
        }
        const data = await fs.readFile(targetPath);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(data);
      } catch {
        res.status(404).json({ error: 'Encrypted attachment not found' });
      }
    }
  );

  const server = http.createServer(app);

  // Mount Vite middleware in development or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server,
          path: '/vite-hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Real-time WebSocket Server (Presence, Typing, Message & Receipt Notifications)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });
  const userSockets = new Map<string, Set<WebSocket>>();

  function broadcastAll(event: WsServerEvent, excludeUid?: string): void {
    for (const [uid, sockets] of userSockets.entries()) {
      if (excludeUid && uid === excludeUid) continue;
      for (const sock of sockets) {
        safeSend(sock, event);
      }
    }
  }

  function sendToUser(targetUid: string, event: WsServerEvent): void {
    const sockets = userSockets.get(targetUid);
    if (!sockets) return;
    for (const sock of sockets) {
      safeSend(sock, event);
    }
  }

  wss.on('connection', (ws) => {
    let authedUid: string | null = null;

    const authTimeout = setTimeout(() => {
      if (!authedUid) {
        safeSend(ws, { type: 'auth:error', message: 'Authentication timeout' });
        ws.close(4001, 'Auth timeout');
      }
    }, 10000);

    ws.on('message', async (raw) => {
      let msg: WsClientEvent;
      try {
        msg = JSON.parse(raw.toString()) as WsClientEvent;
      } catch {
        return;
      }

      if (msg.type === 'auth') {
        try {
          const verified = await verifyFirebaseIdToken(msg.token);
          if (!verified.emailVerified) {
            safeSend(ws, { type: 'auth:error', message: 'Email verification required' });
            ws.close(4003, 'Unverified email');
            return;
          }
          clearTimeout(authTimeout);
          authedUid = verified.uid;
          let set = userSockets.get(authedUid);
          const wasOffline = !set || set.size === 0;
          if (!set) {
            set = new Set();
            userSockets.set(authedUid, set);
          }
          set.add(ws);

          safeSend(ws, { type: 'auth:ok', uid: authedUid });
          safeSend(ws, {
            type: 'presence:state',
            onlineUids: Array.from(userSockets.keys()),
          });
          if (wasOffline) {
            broadcastAll(
              { type: 'presence:change', uid: authedUid, online: true },
              authedUid
            );
          }
        } catch {
          safeSend(ws, { type: 'auth:error', message: 'Invalid token' });
          ws.close(4001, 'Invalid token');
        }
        return;
      }

      if (!authedUid) return;

      switch (msg.type) {
        case 'typing:start':
          sendToUser(msg.recipientId, {
            type: 'typing:state',
            conversationId: msg.conversationId,
            uid: authedUid,
            active: true,
          });
          break;
        case 'typing:stop':
          sendToUser(msg.recipientId, {
            type: 'typing:state',
            conversationId: msg.conversationId,
            uid: authedUid,
            active: false,
          });
          break;
        case 'message:notify':
          sendToUser(msg.recipientId, {
            type: 'message:incoming',
            conversationId: msg.conversationId,
            messageId: msg.messageId,
            senderId: authedUid,
          });
          break;
        case 'receipt:update':
          sendToUser(msg.recipientId, {
            type: 'receipt:changed',
            conversationId: msg.conversationId,
            messageId: msg.messageId,
            status: msg.status,
          });
          break;
        case 'notification:ping':
          sendToUser(msg.recipientId, {
            type: 'notification:incoming',
            kind: msg.kind,
            fromUid: authedUid,
          });
          break;
        case 'presence:ping':
          broadcastAll(
            {
              type: 'presence:change',
              uid: authedUid,
              online: msg.status === 'online',
            },
            authedUid
          );
          break;
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (!authedUid) return;
      const set = userSockets.get(authedUid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(authedUid);
          broadcastAll({ type: 'presence:change', uid: authedUid, online: false });
        }
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Cipherline server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Cipherline server:', err);
  process.exit(1);
});
