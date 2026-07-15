export interface ClientMessage {
  roomId: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  text: string;
  sentAt: string;
  instanceId: string;
}

export interface ServerToClientEvents {
  message: (message: ChatMessage) => void;
  presence: (presence: { roomId: string; users: string[] }) => void;
  error: (error: { code: string; message: string; retryAfterMs?: number }) => void;
}

export interface ClientToServerEvents {
  message: (message: ClientMessage, acknowledge?: (result: { ok: boolean; retryAfterMs?: number }) => void) => void;
  join_room: (request: { roomId: string }, acknowledge?: (result: { ok: boolean; users?: string[] }) => void) => void;
  leave_room: (request: { roomId: string }, acknowledge?: (result: { ok: boolean }) => void) => void;
  presence_heartbeat: (acknowledge?: (result: { ok: boolean }) => void) => void;
}
