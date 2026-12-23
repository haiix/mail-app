import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Settings, Account, SMTP, Identity } from "../shared.ts";
export class Problem extends Error {}
export function check(
  ok: unknown,
  msg = "設定値を確認してください",
): asserts ok {
  if (!ok) throw new Problem(msg);
}
export const token = () => randomBytes(32).toString("hex");
export function seal(key: Buffer, value: unknown) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const buf = Buffer.concat([
    cipher.update(JSON.stringify(value)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), buf]).toString("base64");
}
export function open(key: Buffer, data: string) {
  const buf = Buffer.from(data, "base64"),
    cipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  cipher.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString(),
  );
}
export function save(path: string, content: string) {
  writeFileSync(path + ".tmp", content, { mode: 0o600, flush: true });
  renameSync(path + ".tmp", path);
}
export const file = "data/vault.json";
export const configured = () => existsSync(file);
export let settings: Settings = { accounts: [], servers: [], identities: [] };
export let secrets: Record<string, string> = {};
export let key: Buffer;
let header: { salt: string; wrapped: string; dpapi: boolean };
function windowsProtect(input: string, unlock = false) {
  const method = unlock ? "Unprotect" : "Protect";
  const shell = join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const command =
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
    method +
    "($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))";
  const result = spawnSync(
    shell,
    ["-NoProfile", "-NonInteractive", "-Command", command],
    { windowsHide: true, input, encoding: "utf8", timeout: 15000 },
  );
  check(
    result.status === 0 && result.stdout.trim(),
    "Windowsの資格情報保護を利用できません",
  );
  return result.stdout.trim();
}
const derive = (password: string, salt: string) =>
  scryptSync(password, salt, 32, { N: 131072, maxmem: 256 * 1024 * 1024 });
export function passwordChange(password: string) {
  check(
    typeof password === "string" && password.length >= 12,
    "パスワードは12文字以上必要です",
  );
  const salt = token();
  const dpapi = process.platform === "win32",
    wrapped = seal(derive(password, salt), key.toString("hex"));
  header = { salt, dpapi, wrapped: dpapi ? windowsProtect(wrapped) : wrapped };
  persist();
}
export function login(password: string) {
  if (!configured()) {
    mkdirSync("data", { recursive: true });
    key = randomBytes(32);
    passwordChange(password);
    return;
  }
  const data = JSON.parse(readFileSync(file, "utf8"));
  try {
    const bytes = Buffer.from(
      open(
        derive(password, data.salt),
        data.dpapi ? windowsProtect(data.wrapped, true) : data.wrapped,
      ),
      "hex",
    );
    const unlocked = open(bytes, data.content);
    header = { salt: data.salt, wrapped: data.wrapped, dpapi: data.dpapi };
    key = bytes;
    settings = unlocked.settings;
    secrets = unlocked.secrets;
  } catch {
    throw new Problem("パスワードまたは設定ファイルを確認してください");
  }
}
export function persist(next = settings, values = secrets) {
  save(
    file,
    JSON.stringify({
      ...header,
      content: seal(key, { settings: next, secrets: values }),
    }),
  );
  settings = next;
  secrets = values;
}
export function configure(next: Settings, changes: Record<string, string>) {
  const ids = new Set<string>(),
    values: Record<string, string> = {};
  for (const item of [
    ...next.accounts,
    ...next.servers,
    ...next.identities,
  ] as (Account | SMTP | Identity)[]) {
    check(
      /^[a-f0-9-]{36}$/.test(item.id) && !ids.has(item.id) && item.name.trim(),
    );
    ids.add(item.id);
    if ("address" in item) {
      check(
        /^[^\s@<>,]+@[^\s@<>,]+$/.test(item.address) &&
          next.servers.some((s) => s.id === item.smtp) &&
          next.accounts.some((a) => a.id === item.account),
        "送信者のアドレスと接続先を確認してください",
      );
      continue;
    }
    check(
      /^[\w.-]+$/.test(item.host) &&
        item.user &&
        Number.isInteger(item.port) &&
        item.port > 0 &&
        item.port <= 65535,
    );
    const old = [...settings.accounts, ...settings.servers].find(
      (i) => i.id === item.id,
    );
    const reuse =
      old &&
      old.host === item.host &&
      old.user === item.user &&
      old.port === item.port &&
      ("oauth" in old ? old.oauth : false) ===
        ("oauth" in item ? item.oauth : false);
    const oauth = "oauth" in item && item.oauth;
    if (oauth)
      check(
        item.gmail &&
          item.host === "imap.gmail.com" &&
          item.clientId.endsWith(".apps.googleusercontent.com"),
      );
    values[item.id] = changes[item.id] || (reuse ? secrets[item.id] : "");
    check(
      values[item.id],
      "パスワードまたはOAuthクライアントシークレットを入力してください",
    );
    if (
      oauth &&
      reuse &&
      "clientId" in old &&
      old.clientId === item.clientId &&
      secrets[item.id + "refresh"]
    )
      values[item.id + "refresh"] = secrets[item.id + "refresh"];
  }
  persist(next, values);
}
