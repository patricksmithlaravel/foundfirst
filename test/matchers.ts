/** Matchers for how a text starts and ends. */
import { expect } from "vitest";

const matcher = (name: string, holds: (text: string, part: string) => boolean) => (text: string, part: string) =>
  ({ pass: holds(text, part), message: () => `expected text to ${name} ${JSON.stringify(part)}`, actual: text, expected: part });

expect.extend({
  toStartWith: matcher("start with", (text, part) => text.startsWith(part)),
  toEndWith: matcher("end with", (text, part) => text.endsWith(part)),
});

declare module "vitest" {
  interface Matchers<T = any> {
    toStartWith(part: string): T;
    toEndWith(part: string): T;
  }
}
