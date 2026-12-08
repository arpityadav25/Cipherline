import type { WsClientEvent, WsServerEvent } from '../shared/types';
import { useAppStore } from '../store/useAppStore';

type MessageListener = (event: WsServerEvent) => void;

class CipherlineWsClient {
  private ws: WebSocket | null = null;
  private getToken: (() => Promise<string | null>) | null = null;
  private reconnectTimer: number | null = null;
  private shouldRun = false;
  private listeners = new Set<MessageListener>();

  connect(getToken: () => Promise<string | null>): void {
    this.getToken = getToken;
    this.shouldRun = true;
    void this.openSocket();
  }

  disconnect(): void {
    this.shouldRun = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  subscribe(listener: MessageListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  send(event: WsClientEvent): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(event));
    }
  }

  private async openSocket(): Promise<void> {
    if (!this.shouldRun || !this.getToken) return;
    const token = await this.getToken();
    if (!token) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    const sock = new WebSocket(url);
    this.ws = sock;

    sock.onopen = () => {
      this.send({ type: 'auth', token });
    };

    sock.onmessage = (msg) => {
      try {
        const event = JSON.parse(String(msg.data)) as WsServerEvent;
        const store = useAppStore.getState();

        if (event.type === 'presence:state') {
          store.setOnlineUids(event.onlineUids);
        } else if (event.type === 'presence:change') {
          store.setUserOnline(event.uid, event.online);
        } else if (event.type === 'typing:state') {
          store.setTyping(event.conversationId, event.uid, event.active);
        }

        for (const listener of this.listeners) {
          listener(event);
        }
      } catch {
        // ignore malformed frames
      }
    };

    sock.onclose = () => {
      this.ws = null;
      if (this.shouldRun) {
        this.reconnectTimer = window.setTimeout(() => {
          void this.openSocket();
        }, 2500);
      }
    };
  }
}

export const wsClient = new CipherlineWsClient();
