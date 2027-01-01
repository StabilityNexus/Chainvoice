import { describe, expect, test } from "@jest/globals";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("../..", import.meta.url));
const eslint = new ESLint({ cwd });
const ERROR = 2;

async function problems(code) {
  const [result] = await eslint.lintText(code, { filePath: `${cwd}src/lintCheck.js` });
  return result.messages.map((message) => `${message.ruleId}:${message.severity}`);
}

describe("eslint.config.js", () => {
  test.each([
    ...["window", "globalThis", "self", "top", "parent", "frames"].map(
      (name) => `export const provider = ${name}.ethereum;`
    ),
    "export const provider = window?.ethereum;",
    'export const provider = window["ethereum"];',
    "export const { ethereum } = window;",
  ])("fails lint on reading the injected wallet: %s", async (code) => {
    expect(await problems(code)).toContain(`no-restricted-properties:${ERROR}`);
  });

  test("still allows other window properties", async () => {
    expect(await problems("export const origin = window.location.origin;")).toEqual([]);
  });
});
