// One-time setup (ruled 2026-11-05 7:54 PM CST: "Yes"): a local code-signing certificate, "Control Room Local", in his login
// keychain, so every install is signed by the same identity. macOS then keeps his keychain "Always Allow" for the saved desk link
// across updates; an ad hoc signature changes on every build and made macOS ask again after each install.
// The key never leaves his Mac: made in a private temp folder, imported (codesign allowed to use it without asking), then deleted.
// Re-running does nothing once the certificate is there. CR_KEYCHAIN overrides the keychain (tests).
// CR_CERT_NAME makes a certificate under another name (the move: "Switchboard Local"). CR_CERT_BACKUP=<folder> also keeps
// the identity (certificate + key, a .p12) and its passphrase there, owner-only, to be put in a password manager and then
// deleted: without a copy off this Mac, a lost keychain means a new identity and every Mac asked for its permissions again.
// A backup can only be written while the certificate is made: the keychain does not hand the key back without a dialog.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, copyFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const NAME = process.env.CR_CERT_NAME || "Control Room Local";
const backup = process.env.CR_CERT_BACKUP || "";
const slug = NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-");
if (!/^[A-Za-z0-9 ]{3,40}$/.test(NAME)) { console.error("The certificate name may hold letters, digits and spaces only."); process.exit(1); }
if (backup && existsSync(join(backup, slug + ".p12"))) { console.error(`A backup is already in ${backup}. Move it away first.`); process.exit(1); }
const keychain = process.env.CR_KEYCHAIN || join(homedir(), "Library/Keychains/login.keychain-db");
const has = () => { try { execFileSync("security", ["find-certificate", "-c", NAME, keychain], { stdio: "ignore" }); return true; } catch { return false; } };
if (has()) { console.log(`"${NAME}" is already in the keychain. Nothing to do.`); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), "cr-sign-"));
try {
  const conf = join(dir, "cert.cnf");
  writeFileSync(conf, [
    "[req]", "distinguished_name = dn", "x509_extensions = ext", "prompt = no",
    "[dn]", `CN = ${NAME}`,
    "[ext]", "basicConstraints = critical,CA:false", "keyUsage = critical,digitalSignature", "extendedKeyUsage = critical,codeSigning",
  ].join("\n"), { mode: 0o600 });
  const key = join(dir, "key.pem"), cert = join(dir, "cert.pem"), p12 = join(dir, "id.p12");
  const pass = randomBytes(16).toString("hex");
  const ssl = "/usr/bin/openssl"; // macOS's own (LibreSSL): its .p12 is one the keychain can import
  execFileSync(ssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "7300", "-config", conf, "-keyout", key, "-out", cert], { stdio: "ignore" });
  execFileSync(ssl, ["pkcs12", "-export", "-inkey", key, "-in", cert, "-name", NAME, "-out", p12, "-passout", `pass:${pass}`], { stdio: "ignore" });
  execFileSync("security", ["import", p12, "-k", keychain, "-P", pass, "-T", "/usr/bin/codesign"], { stdio: "ignore" });
  if (backup) {
    mkdirSync(backup, { recursive: true, mode: 0o700 }); chmodSync(backup, 0o700);
    copyFileSync(p12, join(backup, slug + ".p12")); chmodSync(join(backup, slug + ".p12"), 0o600);
    writeFileSync(join(backup, slug + "-passphrase.txt"), pass + "\n", { mode: 0o600 });
    console.log(`Backup written to ${backup} (two files). Put both in a password manager, then delete them.`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(has() ? `Added "${NAME}". The next install signs with it.` : "Could not add the certificate.");
process.exit(has() ? 0 : 1);
