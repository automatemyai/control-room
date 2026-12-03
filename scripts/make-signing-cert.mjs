// One-time setup (ruled 2026-11-05 7:54 PM CST: "Yes"): a local code-signing certificate, "Control Room Local", in his login
// keychain, so every install is signed by the same identity. macOS then keeps his keychain "Always Allow" for the saved desk link
// across updates; an ad hoc signature changes on every build and made macOS ask again after each install.
// The key never leaves his Mac: made in a private temp folder, imported (codesign allowed to use it without asking), then deleted.
// Re-running does nothing once the certificate is there. CR_KEYCHAIN overrides the keychain (tests).
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const NAME = "Control Room Local";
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
  execFileSync(ssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-config", conf, "-keyout", key, "-out", cert], { stdio: "ignore" });
  execFileSync(ssl, ["pkcs12", "-export", "-inkey", key, "-in", cert, "-name", NAME, "-out", p12, "-passout", `pass:${pass}`], { stdio: "ignore" });
  execFileSync("security", ["import", p12, "-k", keychain, "-P", pass, "-T", "/usr/bin/codesign"], { stdio: "ignore" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(has() ? `Added "${NAME}". The next install signs with it.` : "Could not add the certificate.");
process.exit(has() ? 0 : 1);
