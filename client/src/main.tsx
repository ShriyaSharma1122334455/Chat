import { FormEvent, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";

interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  text: string;
  sentAt: string;
  instanceId: string;
}

function App() {
  const [endpoint, setEndpoint] = useState(import.meta.env.VITE_CHAT_URL ?? "http://localhost:3000");
  const [userId, setUserId] = useState("demo-user");
  const [roomId, setRoomId] = useState("lobby");
  const [activeEndpoint, setActiveEndpoint] = useState(endpoint);
  const [activeUserId, setActiveUserId] = useState(userId);
  const [activeRoomId, setActiveRoomId] = useState(roomId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [users, setUsers] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("Connecting");
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const socket: Socket = io(activeEndpoint, { auth: { userId: activeUserId }, transports: ["websocket"] });
    socketRef.current = socket;
    socket.on("connect", () => {
      socket.emit("join_room", { roomId: activeRoomId }, (result: { ok: boolean; users?: string[] }) => {
        setStatus(result.ok ? `Connected to ${activeEndpoint}` : "Could not join room");
        setUsers(result.users ?? []);
      });
    });
    socket.on("message", (message: ChatMessage) => setMessages((current) => [...current.slice(-99), message]));
    socket.on("presence", (presence: { roomId: string; users: string[] }) => {
      if (presence.roomId === activeRoomId) setUsers(presence.users);
    });
    socket.on("error", (error: { message: string }) => setStatus(error.message));
    socket.on("disconnect", () => setStatus("Disconnected"));
    const heartbeat = window.setInterval(() => socket.emit("presence_heartbeat"), 10_000);
    return () => {
      window.clearInterval(heartbeat);
      socket.close();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [activeEndpoint, activeRoomId, activeUserId]);

  function applySettings(event: FormEvent) {
    event.preventDefault();
    setMessages([]);
    setActiveEndpoint(endpoint.trim());
    setActiveUserId(userId.trim());
    setActiveRoomId(roomId.trim());
  }

  function sendMessage(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    socketRef.current?.emit("message", { roomId: activeRoomId, text: message }, (result: { ok: boolean; retryAfterMs?: number }) => {
      if (!result.ok) setStatus(`Rate limited. Retry in ${result.retryAfterMs ?? 0}ms.`);
    });
    setText("");
  }

  return (
    <main>
      <h1>Distributed chat demo</h1>
      <p>{status}</p>
      <form onSubmit={applySettings}>
        <label>Server <input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} /></label>
        <label>User <input value={userId} onChange={(event) => setUserId(event.target.value)} /></label>
        <label>Room <input value={roomId} onChange={(event) => setRoomId(event.target.value)} /></label>
        <button type="submit">Connect</button>
      </form>
      <p>Active: {users.join(", ") || "nobody yet"}</p>
      <form onSubmit={sendMessage}>
        <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Message" />
        <button type="submit">Send</button>
      </form>
      <ol>
        {messages.map((message) => <li key={message.id}>[{message.instanceId}] {message.userId}: {message.text}</li>)}
      </ol>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
