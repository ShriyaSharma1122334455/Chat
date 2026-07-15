function sendTimedMessage(context, events, done) {
  const socket = context.sockets[""];
  const startedAt = process.hrtime.bigint();
  socket.emit("message", { roomId: "load-room", text: "load-test-message" }, (result) => {
    const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    events.emit("histogram", result.ok ? "chat.accepted_ack_latency_ms" : "chat.rejected_ack_latency_ms", latencyMs);
    if (!result.ok) events.emit("counter", "chat.message_rejected", 1);
    done();
  });
}

module.exports = { sendTimedMessage };
