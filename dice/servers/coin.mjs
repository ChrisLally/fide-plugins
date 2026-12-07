import { randomInt } from "node:crypto";
import { serveStdio } from "./stdio-server.mjs";

serveStdio({
  name: "coin",
  version: "0.1.0",
  tools: [
    {
      name: "flip",
      description: "Flip a fair coin one or more times.",
      inputSchema: {
        type: "object",
        properties: { count: { type: "integer", minimum: 1, maximum: 100, default: 1 } },
        additionalProperties: false,
      },
      call: ({ count = 1 }) => {
        if (!Number.isInteger(count) || count < 1 || count > 100) {
          throw new Error("count must be a whole number from 1 to 100.");
        }
        const flips = Array.from({ length: count }, () => (randomInt(2) === 0 ? "heads" : "tails"));
        return `Flipped ${count}: ${flips.join(", ")}`;
      },
    },
  ],
});
