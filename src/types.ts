export interface ClientMessage {
  text: string;
}

export interface ChatMessage {
  id: string;
  userId: string;
  text: string;
  sentAt: string;
  instanceId: string;
}

export interface ServerToClientEvents {
  message: (message: ChatMessage) => void;
  error: (error: { code: string; message: string }) => void;
}

export interface ClientToServerEvents {
  message: (message: ClientMessage, acknowledge?: (result: { ok: boolean }) => void) => void;
}
