export type Account = {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  gmail: boolean;
  oauth: boolean;
  clientId: string;
  disabled: boolean;
  notify: boolean;
  color: string;
  folders: Record<string, string>;
  sentAuto: boolean;
};
export type SMTP = {
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
};
export type Identity = {
  id: string;
  name: string;
  address: string;
  account: string;
  smtp: string;
  signature: string;
  signatureSeparator?: "standard" | "none" | "custom";
  customSeparator?: string;
  replyTo: string;
  default: boolean;
};
export function formatSignature(
  identity?: Pick<
    Identity,
    "signature" | "signatureSeparator" | "customSeparator"
  >,
) {
  if (!identity?.signature) return "";
  const separator =
    identity.signatureSeparator === "none"
      ? ""
      : identity.signatureSeparator === "custom"
        ? identity.customSeparator
        : "-- ";
  return "\n\n" + (separator ? separator + "\n" : "") + identity.signature;
}
export type Settings = {
  accounts: Account[];
  servers: SMTP[];
  identities: Identity[];
};
export const labels: Record<string, string> = {
  Inbox: "受信トレイ",
  Flagged: "スター付き",
  Sent: "送信済み",
  Drafts: "下書き",
  All: "すべてのメール",
  Archive: "アーカイブ",
  Junk: "迷惑メール",
  Trash: "ゴミ箱",
};
export type Folder = { account: string; path: string; role: string };
export type Row = {
  account: string;
  path: string;
  uid: number;
  valid: string;
  id: string;
  mid: string;
  thread: string;
  subject: string;
  sender: string;
  to: string;
  cc: string;
  reply: string;
  refs: string;
  ts: number;
  seen: number;
  star: number;
  files: string;
  original: string;
  count?: number;
};
export type FileData = {
  name: string;
  type: string;
  data: string;
  cid?: string;
};
export type Content = {
  text: string;
  html: string;
  files: FileData[];
  headers: string;
  bcc: string;
};
export type Draft = {
  identity: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  html: boolean;
  files: FileData[];
  parent?: string;
  refs?: string;
  previous?: Row;
  account: string;
};
export function choose(ids: Identity[], row: Row) {
  const recipients = [row.to, row.cc, row.original]
    .join(",")
    .toLowerCase()
    .split(/[\s,;<>]+/);
  const matches = ids.filter(
    (i) =>
      i.account === row.account && recipients.includes(i.address.toLowerCase()),
  );
  return matches.length === 1 ? matches[0].id : "";
}
export function initial(settings: Settings, account: string) {
  const ids = settings.identities.filter(
    (i) => !account || i.account === account,
  );
  return (ids.find((i) => i.default) || ids[0])?.id || "";
}
