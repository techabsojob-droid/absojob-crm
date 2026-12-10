// Checks a Gmail address + App Password against Google directly (sending and reading),
// and prints Google's exact reply. Nothing is sent or changed.
//
//   cd crm && node scripts/test-gmail.mjs
//
// It asks for the address and App Password; the password is not shown or saved.

import readline from "node:readline";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";

// Reads typed lines in order (also works when the answers are piped in)
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
let muted = false;
const write = rl._writeToOutput?.bind(rl);
if (write) rl._writeToOutput = (s) => { if (!muted) write(s); };
async function ask(question, hidden = false) {
    process.stdout.write(question);
    muted = hidden;
    const { value } = await lines.next();
    muted = false;
    if (hidden) process.stdout.write("\n");
    return value ?? "";
}

const address = (await ask("Gmail address: ")).trim().toLowerCase();
const raw = await ask("App Password (hidden): ", true);
const pass = raw.replace(/\s+/g, "");
rl.close();

console.log(`\nAddress: ${address}`);
console.log(`App Password: ${pass.length} characters, ${/^[a-z]{16}$/i.test(pass) ? "looks right (16 letters)" : "NOT 16 letters: copy it again"}`);

console.log("\n1) Sending login (smtp.gmail.com:465)…");
try {
    await nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: address, pass } }).verify();
    console.log("   OK: Google accepted it for sending");
} catch (e) {
    console.log(`   FAILED: ${e.response || e.message}`);
}

console.log("\n2) Reading login (imap.gmail.com:993)…");
const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: address, pass }, logger: false });
imap.on("error", () => {});
try {
    await imap.connect();
    console.log("   OK: Google accepted it for reading");
    await imap.logout();
} catch (e) {
    console.log(`   FAILED: ${e.responseText || e.response || e.message}`);
}
