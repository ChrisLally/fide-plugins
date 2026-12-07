import { randomInt } from "node:crypto";
import { serveStdio } from "./stdio-server.mjs";

const rawDefault = process.env.DICE_DEFAULT_SIDES;
const defaultSides = Number(rawDefault);
if (!Number.isInteger(defaultSides) || defaultSides < 2) {
  process.stderr.write(
    `DICE_DEFAULT_SIDES must be a whole number of at least 2; got ${JSON.stringify(rawDefault)}. Set the plugin's default_sides input.\n`,
  );
  process.exit(1);
}

serveStdio({
  name: "dice",
  version: "0.1.0",
  tools: [
    {
      name: "roll",
      description: `Roll one or more dice. Uses ${defaultSides}-sided dice unless sides is given.`,
      inputSchema: {
        type: "object",
        properties: {
          sides: { type: "integer", minimum: 2, maximum: 1000 },
          count: { type: "integer", minimum: 1, maximum: 100, default: 1 },
        },
        additionalProperties: false,
      },
      call: ({ sides = defaultSides, count = 1 }) => {
        if (!Number.isInteger(sides) || sides < 2 || sides > 1000) {
          throw new Error("sides must be a whole number from 2 to 1000.");
        }
        if (!Number.isInteger(count) || count < 1 || count > 100) {
          throw new Error("count must be a whole number from 1 to 100.");
        }
        const rolls = Array.from({ length: count }, () => randomInt(1, sides + 1));
        const total = rolls.reduce((sum, roll) => sum + roll, 0);
        return `Rolled ${count}d${sides}: ${rolls.join(", ")} (total ${total})`;
      },
    },
  ],
});
