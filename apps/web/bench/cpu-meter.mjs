if (typeof process.send === "function") {
  process.on("message", (msg) => {
    if (msg && typeof msg === "object" && msg.type === "cpu") {
      process.send({ type: "cpu", usage: process.cpuUsage() });
    }
  });
}
