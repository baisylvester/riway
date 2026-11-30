import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import {
  link,
  lstat,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rmdir,
  stat,
  unlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

const magic = Buffer.from("RIWAYBK1");
const tagLength = 16;
const safeSeries = /^[a-z0-9][a-z0-9-]{1,32}$/;
const safeRestoreDatabase = /^riway_restore_[a-z0-9_]{1,40}$/;

function postgresql(name) {
  return process.env.RIWAY_BACKUP_PG_BIN
    ? join(
        process.env.RIWAY_BACKUP_PG_BIN,
        name + (process.platform === "win32" ? ".exe" : ""),
      )
    : name;
}

function keyId(key) {
  return createHash("sha256")
    .update(key.export({ type: "spki", format: "der" }))
    .digest("hex");
}

function checkRsa(key) {
  if (
    key.asymmetricKeyType !== "rsa" ||
    Number(key.asymmetricKeyDetails?.modulusLength) < 3072
  )
    throw new Error("A dedicated RSA key of at least 3072 bits is required.");
}

export async function archiveDigest(archive) {
  const digest = createHash("sha256");
  for await (const bytes of createReadStream(archive)) digest.update(bytes);
  return digest.digest("hex");
}

async function directory(path) {
  if (!path || !resolve(path))
    throw new Error("An existing backup directory is required.");
  const canonical = await realpath(path);
  if (!(await stat(canonical)).isDirectory())
    throw new Error("Backup path is not a directory.");
  return canonical;
}

function closeChild(child, label) {
  return new Promise((resolve, reject) => {
    child.once("error", () => reject(new Error(label + " could not start.")));
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error(label + " failed.")),
    );
  });
}

export async function createBackup({
  outputDirectory,
  series,
  publicKeyFile,
  dumpArgs,
  bin = postgresql("pg_dump"),
  now = new Date(),
}) {
  if (!safeSeries.test(series))
    throw new Error("Enter a stable backup series name.");
  const target = await directory(outputDirectory);
  const publicKey = createPublicKey(await readFile(publicKeyFile));
  checkRsa(publicKey);
  const timestamp = now.toISOString();
  const stamp = timestamp.slice(0, 10).replaceAll("-", "");
  const output = join(target, `riway-${series}-${stamp}.riwaybak`);
  const temporary = join(target, `.riway-${randomUUID()}.partial`);
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const header = Buffer.from(
    JSON.stringify({
      series,
      timestamp,
      keyId: keyId(publicKey),
      iv: iv.toString("base64"),
      wrappedKey: publicEncrypt(
        {
          key: publicKey,
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        key,
      ).toString("base64"),
    }),
  );
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  const prefix = Buffer.concat([magic, length, header]);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(prefix);
  key.fill(0);
  const first = await open(temporary, "wx", 0o600);
  try {
    try {
      await first.writeFile(prefix);
    } finally {
      await first.close();
    }
    const child = spawn(
      bin,
      ["--format=custom", "--no-password", ...dumpArgs],
      {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      },
    );
    const done = closeChild(child, "PostgreSQL backup");
    try {
      await Promise.all([
        pipeline(
          child.stdout,
          cipher,
          createWriteStream(temporary, { flags: "a" }),
        ),
        done,
      ]);
    } catch (error) {
      child.kill();
      await done.catch(() => {});
      throw error;
    }
    const tag = cipher.getAuthTag();
    const completed = await open(temporary, "a");
    try {
      const { size } = await completed.stat();
      if (size <= prefix.length)
        throw new Error("PostgreSQL backup did not contain data.");
      await completed.write(tag);
      await completed.sync();
    } finally {
      await completed.close();
    }
    // A same-directory hard link publishes atomically and refuses overwrite.
    await link(temporary, output);
    return output;
  } finally {
    await unlink(temporary);
  }
}

async function* fileChunks(handle, start, endExclusive) {
  for (let offset = start; offset < endExclusive;) {
    const chunk = Buffer.allocUnsafe(Math.min(65536, endExclusive - offset));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset);
    if (!bytesRead)
      throw new Error("Backup archive was truncated while reading.");
    yield chunk.subarray(0, bytesRead);
    offset += bytesRead;
  }
}

async function decodeBackup(file, privateKeyFile, expectedDigest, output) {
  const key = createPrivateKey(await readFile(privateKeyFile));
  checkRsa(key);
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const digest = createHash("sha256");
    for await (const bytes of fileChunks(handle, 0, size)) digest.update(bytes);
    if (digest.digest("hex") !== expectedDigest)
      throw new Error(
        "Backup archive does not match the independently recorded digest.",
      );
    const prefix = Buffer.alloc(magic.length + 4);
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    const length = prefix.readUInt32BE(magic.length);
    if (
      bytesRead !== prefix.length ||
      !prefix.subarray(0, magic.length).equals(magic) ||
      length < 100 ||
      length > 4096 ||
      size <= prefix.length + length + tagLength
    )
      throw new Error("Backup archive header is invalid.");
    const raw = Buffer.alloc(length);
    if (
      (await handle.read(raw, 0, raw.length, prefix.length)).bytesRead !==
      raw.length
    )
      throw new Error("Backup archive header is incomplete.");
    const {
      series,
      timestamp,
      iv,
      wrappedKey,
      keyId: expectedKey,
    } = JSON.parse(raw.toString("utf8"));
    if (
      !safeSeries.test(series ?? "") ||
      new Date(timestamp).toISOString() !== timestamp ||
      expectedKey !== keyId(createPublicKey(key))
    )
      throw new Error("Archive series, timestamp or key is invalid.");
    const tag = Buffer.alloc(tagLength);
    if (
      (await handle.read(tag, 0, tagLength, size - tagLength)).bytesRead !==
      tagLength
    )
      throw new Error("Backup archive authentication tag is missing.");
    const secret = privateDecrypt(
      {
        key,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(wrappedKey, "base64"),
    );
    const decipher = createDecipheriv(
      "aes-256-gcm",
      secret,
      Buffer.from(iv, "base64"),
    );
    secret.fill(0);
    decipher.setAAD(Buffer.concat([prefix, raw]));
    decipher.setAuthTag(tag);
    const input = Readable.from(
      fileChunks(handle, prefix.length + length, size - tagLength),
    );
    await pipeline(input, decipher, output);
    return { series, timestamp };
  } finally {
    await handle.close();
  }
}

export async function restoreBackup({
  archive,
  privateKeyFile,
  expectedDigest,
  scratchDirectory,
  database,
  port,
  user,
  restoreBin = postgresql("pg_restore"),
  psqlBin = postgresql("psql"),
}) {
  if (
    !safeRestoreDatabase.test(database ?? "") ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(user ?? "")
  )
    throw new Error(
      "Restore requires an explicit loopback port, role, and riway_restore_ database.",
    );
  if (!/^[a-f0-9]{64}$/.test(expectedDigest ?? ""))
    throw new Error(
      "Restore requires the SHA-256 digest recorded separately at backup time.",
    );
  const args = [
    "--no-password",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    user,
    "-d",
    database,
  ];
  const gate = execFileSync(
    psqlBin,
    [
      ...args,
      "-XAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "select current_database() || ':' || (select count(*) from pg_namespace where nspname not like 'pg_%' and nspname not in ('information_schema','public')) || ':' || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public')",
    ],
    { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  if (gate !== database + ":0:0")
    throw new Error("Restore database must be empty.");
  const scratch = await mkdtemp(
    join(await directory(scratchDirectory), ".riway-restore-"),
  );
  const plaintext = join(scratch, "authenticated.dump");
  try {
    const details = await decodeBackup(
      archive,
      privateKeyFile,
      expectedDigest,
      createWriteStream(plaintext, { flags: "wx", mode: 0o600 }),
    );
    // No database write starts until the entire archive is authenticated.
    const restore = spawn(
      restoreBin,
      [
        "--single-transaction",
        "--exit-on-error",
        "--no-owner",
        ...args,
        plaintext,
      ],
      {
        windowsHide: true,
        stdio: "ignore",
      },
    );
    await closeChild(restore, "PostgreSQL restore");
    return details;
  } finally {
    await unlink(plaintext).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    await rmdir(scratch);
  }
}

export async function retentionCandidates(
  outputDirectory,
  series,
  now = new Date(),
) {
  if (!safeSeries.test(series))
    throw new Error("Enter a stable backup series name.");
  const target = await directory(outputDirectory);
  const pattern = new RegExp(`^riway-${series}-(\\d{8})\\.riwaybak$`);
  const files = (await readdir(target))
    .flatMap((file) => {
      const stamp = pattern.exec(file)?.[1];
      if (!stamp) return [];
      const day = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
      const ms = new Date(day).getTime();
      return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day)
        ? [{ file, ms }]
        : [];
    })
    .sort((a, b) => b.ms - a.ms);
  const validated = [];
  for (const file of files) {
    const full = join(target, file.file);
    const info = await lstat(full);
    if (info.isFile() && !info.isSymbolicLink())
      validated.push({ ...file, full });
  }
  const recent = new Date(now.toISOString().slice(0, 10)).getTime();
  // Preserve the newest actual file even if the scheduler has been down.
  return validated
    .slice(1)
    .filter((file) => file.ms < recent - 29 * 86400000)
    .map((file) => file.full);
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === "backup" && args.length === 3) {
    const [outputDirectory, series, publicKeyFile] = args;
    const service = process.env.RIWAY_BACKUP_PG_SERVICE;
    if (
      !/^[a-zA-Z0-9_-]{1,63}$/.test(service ?? "") ||
      !process.env.PGSERVICEFILE
    )
      throw new Error(
        "Configure an authorized libpq service in PGSERVICEFILE and RIWAY_BACKUP_PG_SERVICE.",
      );
    const file = await createBackup({
      outputDirectory,
      series,
      publicKeyFile,
      dumpArgs: ["--dbname=service=" + service],
    });
    console.log(
      JSON.stringify({ archive: file, sha256: await archiveDigest(file) }),
    );
  } else if (
    (action === "prune" || action === "prune-preview") &&
    args.length === 2
  ) {
    for (const path of await retentionCandidates(args[0], args[1])) {
      if (action === "prune") await unlink(path);
      console.log(path);
    }
  } else if (action === "restore-loopback" && args.length === 7) {
    const [
      archive,
      privateKeyFile,
      expectedDigest,
      scratchDirectory,
      database,
      port,
      user,
    ] = args;
    console.log(
      JSON.stringify(
        await restoreBackup({
          archive,
          privateKeyFile,
          expectedDigest,
          scratchDirectory,
          database,
          port: Number(port),
          user,
        }),
      ),
    );
  } else {
    throw new Error(
      "Use backup <directory> <series> <public.pem>, prune-preview <directory> <series>, prune <directory> <series>, or restore-loopback <archive> <private.pem> <approved-sha256> <protected-scratch> <riway_restore_name> <port> <role>.",
    );
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
