import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const SCRIPT_PATH = path.resolve(
  __dirname,
  "../../src-tauri/builtin-skills/chatgpt-image/scripts/chatgpt_image.mjs",
);

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const SECOND_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface CapturedHttpRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const tempDirs: string[] = [];
const servers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startMockServer(
  handler: (
    req: CapturedHttpRequest,
    res: http.ServerResponse,
    origin: string,
  ) => void | Promise<void>,
): Promise<{
  origin: string;
  requests: CapturedHttpRequest[];
}> {
  const requests: CapturedHttpRequest[] = [];
  let origin = "";

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const captured: CapturedHttpRequest = {
        method: req.method || "GET",
        url: req.url || "/",
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      requests.push(captured);
      void Promise.resolve(handler(captured, res, origin)).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Unexpected mock server address");
  }
  origin = `http://127.0.0.1:${addr.port}`;
  servers.push(server);
  return { origin, requests };
}

async function runSkillScript(
  args: string[],
  envOverrides: Record<string, string>,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [SCRIPT_PATH, ...args],
      {
        env: {
          ...process.env,
          OPENAI_API_KEY: "",
          OPENAI_BASE_URL: "",
          OIOI_IMAGE_BASE_URL: "",
          OIOI_IMAGE_MODEL: "",
          ...envOverrides,
        },
      },
    );
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    const err = error as {
      stdout?: string;
      stderr?: string;
      code?: number;
    };
    return {
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
      exitCode: err.code ?? 1,
    };
  }
}

function writeCodexHome(
  codexHome: string,
  activeOrigin: string,
  apiKey: string,
): void {
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(
    path.join(codexHome, "config.toml"),
    [
      `model_provider = "oioi-managed"`,
      "",
      `[model_providers.unused_provider]`,
      `base_url = "http://127.0.0.1:9/wrong/v1"`,
      "",
      `[model_providers."oioi-managed"]`,
      `base_url = "${activeOrigin}/v1"`,
      "",
      `[projects."/tmp/demo"]`,
      `base_url = "http://127.0.0.1:9/project/v1"`,
    ].join("\n"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(codexHome, "auth.json"),
    JSON.stringify({ OPENAI_API_KEY: apiKey }),
    "utf8",
  );
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("chatgpt-image skill script", () => {
  it("generates an image via active Codex provider b64_json response", async () => {
    const secret = "sk-test-generate-secret-123";
    const { origin, requests } = await startMockServer((req, res) => {
      expect(req.method).toBe("POST");
      expect(req.url).toBe("/v1/images/generations");
      expect(req.headers.authorization).toBe(`Bearer ${secret}`);
      expect(req.headers["content-type"]).toContain("application/json");
      const parsed = JSON.parse(req.body.toString("utf8"));
      expect(parsed).toEqual({
        model: "chatgpt-image",
        prompt: "minimal ceramic mug on concrete table",
        size: "1024x1024",
      });

      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          created: 1,
          data: [
            {
              b64_json: ONE_PIXEL_PNG.toString("base64"),
              revised_prompt: "refined ceramic mug",
            },
          ],
        }),
      );
    });

    const codexHome = makeTempDir("codex-home-gen-");
    const outDir = makeTempDir("image-out-gen-");
    writeCodexHome(codexHome, origin, secret);

    const res = await runSkillScript(
      [
        "generate",
        "--prompt",
        "minimal ceramic mug on concrete table",
        "--size",
        "1024x1024",
        "--out-dir",
        outDir,
      ],
      { CODEX_HOME: codexHome },
    );

    expect(res.exitCode).toBe(0);
    expect(requests).toHaveLength(1);
    const json = JSON.parse(res.stdout);
    expect(json.ok).toBe(true);
    expect(json.command).toBe("generate");
    expect(json.model).toBe("chatgpt-image");
    expect(json.endpoint).toBe(`${origin}/v1/images/generations`);
    expect(json.revisedPrompts).toEqual(["refined ceramic mug"]);
    expect(json.files).toHaveLength(1);

    const saved = fs.readFileSync(json.files[0].path);
    expect(saved.equals(ONE_PIXEL_PNG)).toBe(true);
    expect(res.stdout).not.toContain(secret);
  });

  it("downloads url responses and avoids overwriting existing --out files", async () => {
    const secret = "sk-test-url-secret-456";
    const { origin, requests } = await startMockServer(
      (req, res, serverOrigin) => {
        if (req.url === "/v1/images/generations") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              created: 1,
              data: [{ url: `${serverOrigin}/downloads/result.png` }],
            }),
          );
          return;
        }
        if (req.url === "/downloads/result.png") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "image/png");
          res.end(SECOND_PNG);
          return;
        }
        res.statusCode = 404;
        res.end("not found");
      },
    );

    const codexHome = makeTempDir("codex-home-url-");
    const outDir = makeTempDir("image-out-url-");
    const existingOut = path.join(outDir, "poster.png");
    fs.writeFileSync(existingOut, ONE_PIXEL_PNG);
    writeCodexHome(codexHome, origin, secret);

    const res = await runSkillScript(
      ["generate", "--prompt", "neon night poster", "--out", existingOut],
      { CODEX_HOME: codexHome },
    );

    expect(res.exitCode).toBe(0);
    expect(requests).toHaveLength(2);
    const json = JSON.parse(res.stdout);
    expect(json.files[0].path).toBe(path.join(outDir, "poster-2.png"));
    expect(fs.readFileSync(existingOut).equals(ONE_PIXEL_PNG)).toBe(true);
    expect(fs.readFileSync(json.files[0].path).equals(SECOND_PNG)).toBe(true);
  });

  it("posts multipart/form-data on edit with image and mask", async () => {
    const secret = "sk-test-edit-secret-789";
    const { origin, requests } = await startMockServer((req, res) => {
      expect(req.method).toBe("POST");
      expect(req.url).toBe("/v1/images/edits");
      expect(req.headers.authorization).toBe(`Bearer ${secret}`);
      expect(req.headers["content-type"]).toContain(
        "multipart/form-data; boundary=",
      );

      const rawText = req.body.toString("latin1");
      expect(rawText).toContain('name="model"');
      expect(rawText).toContain("chatgpt-image");
      expect(rawText).toContain('name="prompt"');
      expect(rawText).toContain("replace sky with sunset");
      expect(rawText).toContain('name="image"');
      expect(rawText).toContain('filename="source.png"');
      expect(rawText).toContain('name="mask"');
      expect(rawText).toContain('filename="mask.png"');
      expect(req.body.includes(ONE_PIXEL_PNG)).toBe(true);

      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          created: 1,
          data: [{ b64_json: SECOND_PNG.toString("base64") }],
        }),
      );
    });

    const codexHome = makeTempDir("codex-home-edit-");
    const outDir = makeTempDir("image-out-edit-");
    const inputImg = path.join(outDir, "source.png");
    const maskImg = path.join(outDir, "mask.png");
    const outFile = path.join(outDir, "edited.png");
    fs.writeFileSync(inputImg, ONE_PIXEL_PNG);
    fs.writeFileSync(maskImg, ONE_PIXEL_PNG);
    writeCodexHome(codexHome, origin, secret);

    const res = await runSkillScript(
      [
        "edit",
        "--image",
        inputImg,
        "--mask",
        maskImg,
        "--prompt",
        "replace sky with sunset",
        "--out",
        outFile,
      ],
      { CODEX_HOME: codexHome },
    );

    expect(res.exitCode).toBe(0);
    expect(requests).toHaveLength(1);
    expect(fs.readFileSync(outFile).equals(SECOND_PNG)).toBe(true);
  });

  it("supports --dry-run without network calls and redacts API keys on error", async () => {
    const secret = "sk-test-redact-secret-999";
    const { origin, requests } = await startMockServer((_req, res) => {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: {
            message: `Invalid request using token ${secret}`,
          },
        }),
      );
    });

    const codexHome = makeTempDir("codex-home-dry-");
    const outDir = makeTempDir("image-out-dry-");
    writeCodexHome(codexHome, origin, secret);

    const dryRes = await runSkillScript(
      [
        "generate",
        "--prompt",
        "dry run preview",
        "--out-dir",
        outDir,
        "--dry-run",
      ],
      { CODEX_HOME: codexHome },
    );
    expect(dryRes.exitCode).toBe(0);
    expect(requests).toHaveLength(0);
    expect(dryRes.stdout).not.toContain(secret);
    const dryJson = JSON.parse(dryRes.stdout);
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.endpoint).toBe(`${origin}/v1/images/generations`);

    const errRes = await runSkillScript(
      ["generate", "--prompt", "trigger error", "--out-dir", outDir],
      { CODEX_HOME: codexHome },
    );
    expect(errRes.exitCode).toBe(1);
    expect(errRes.stderr).toContain("[REDACTED]");
    expect(errRes.stderr).not.toContain(secret);
  });

  it("locks model to chatgpt-image even when legacy config, env var, or --model are provided", async () => {
    const codexHome = makeTempDir("codex-home-model-");
    const outDir = makeTempDir("image-out-model-");
    writeCodexHome(codexHome, "http://127.0.0.1:4000", "sk-test-model-secret");

    // 1. 默认锁定 chatgpt-image
    const fallbackRes = await runSkillScript(
      [
        "generate",
        "--prompt",
        "fallback model",
        "--out-dir",
        outDir,
        "--dry-run",
      ],
      { CODEX_HOME: codexHome },
    );
    expect(fallbackRes.exitCode).toBe(0);
    const fallbackJson = JSON.parse(fallbackRes.stdout);
    expect(fallbackJson.model).toBe("chatgpt-image");
    expect(fallbackJson.fields.model).toBe("chatgpt-image");

    // 2. 即便存在旧版 $CODEX_HOME/oioi-builtin-skills.json，也强制锁定为 chatgpt-image
    fs.writeFileSync(
      path.join(codexHome, "oioi-builtin-skills.json"),
      JSON.stringify({ "chatgpt-image": { model: "gpt-image-1.5" } }),
    );
    const configuredRes = await runSkillScript(
      [
        "generate",
        "--prompt",
        "configured model",
        "--out-dir",
        outDir,
        "--dry-run",
      ],
      { CODEX_HOME: codexHome },
    );
    expect(configuredRes.exitCode).toBe(0);
    const configuredJson = JSON.parse(configuredRes.stdout);
    expect(configuredJson.model).toBe("chatgpt-image");
    expect(configuredJson.fields.model).toBe("chatgpt-image");

    // 3. OIOI_IMAGE_MODEL 环境变量同样被忽略，保持 chatgpt-image
    const envRes = await runSkillScript(
      ["generate", "--prompt", "env model", "--out-dir", outDir, "--dry-run"],
      { CODEX_HOME: codexHome, OIOI_IMAGE_MODEL: "gpt-image-1" },
    );
    expect(envRes.exitCode).toBe(0);
    const envJson = JSON.parse(envRes.stdout);
    expect(envJson.model).toBe("chatgpt-image");
    expect(envJson.fields.model).toBe("chatgpt-image");

    // 4. 兼容保留 --model 参数不报错，但同样锁定使用 chatgpt-image
    const cliRes = await runSkillScript(
      [
        "generate",
        "--prompt",
        "cli model",
        "--model",
        "dall-e-3",
        "--out-dir",
        outDir,
        "--dry-run",
      ],
      { CODEX_HOME: codexHome, OIOI_IMAGE_MODEL: "gpt-image-1" },
    );
    expect(cliRes.exitCode).toBe(0);
    const cliJson = JSON.parse(cliRes.stdout);
    expect(cliJson.model).toBe("chatgpt-image");
    expect(cliJson.fields.model).toBe("chatgpt-image");
  });
});
