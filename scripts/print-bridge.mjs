/**
 * Local LAN / Wi-Fi Thermal Print Bridge for SkymaxPOS Restaurant & Bar Mode
 * -------------------------------------------------------------------------
 * Runs on ONE back-office PC, laptop, or Raspberry Pi inside the restaurant Wi-Fi.
 * Listens in real time for queued `printJobs` (connectionType === 'network_bridge')
 * and sends raw ESC/POS bytes directly to each printer's local IP:9100 (Bar, Kitchen, Cashier).
 *
 * Setup:
 *   1. Ensure Node.js 18+ and `firebase` package are installed.
 *   2. Provide environment variables (never commit credentials):
 *        ORG_ID="<organizationId>"
 *        BRANCH_ID="<branchId>"
 *        BRIDGE_EMAIL="<staff-account-email>"
 *        BRIDGE_PASSWORD="<staff-account-password>"
 *   3. Run:
 *        node scripts/print-bridge.mjs
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  collection,
  doc,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const ESC_INIT = Buffer.from([0x1b, 0x40]);
const ESC_ALIGN_LEFT = Buffer.from([0x1b, 0x61, 0x00]);
const ESC_BOLD_ON = Buffer.from([0x1b, 0x45, 0x01]);
const ESC_BOLD_OFF = Buffer.from([0x1b, 0x45, 0x00]);
const ESC_PARTIAL_CUT = Buffer.from([0x1d, 0x56, 0x42, 0x00]);

const ORG_ID = (process.env.ORG_ID || '').trim();
const BRANCH_ID = (process.env.BRANCH_ID || '').trim();
const BRIDGE_EMAIL = (process.env.BRIDGE_EMAIL || '').trim();
const BRIDGE_PASSWORD = process.env.BRIDGE_PASSWORD || '';

if (!ORG_ID || !BRANCH_ID || !BRIDGE_EMAIL || !BRIDGE_PASSWORD) {
  console.error(
    'Missing required env vars: ORG_ID, BRANCH_ID, BRIDGE_EMAIL, BRIDGE_PASSWORD'
  );
  process.exit(1);
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
if (!fs.existsSync(configPath)) {
  console.error('firebase-applet-config.json not found in current directory.');
  process.exit(1);
}

const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function encodeLine(line) {
  const ascii = String(line || '')
    .replace(/₵/g, 'GHS')
    .replace(/€/g, 'EUR')
    .replace(/£/g, 'GBP')
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ');
  return Buffer.from(`${ascii}\n`, 'ascii');
}

function buildTicketBuffer(lines, copies = 1) {
  const safeCopies = Math.min(5, Math.max(1, Number(copies) || 1));
  const chunks = [];
  for (let c = 0; c < safeCopies; c += 1) {
    chunks.push(ESC_INIT, ESC_ALIGN_LEFT);
    lines.forEach((line, idx) => {
      if (idx < 3) chunks.push(ESC_BOLD_ON);
      chunks.push(encodeLine(line));
      if (idx < 3) chunks.push(ESC_BOLD_OFF);
    });
    chunks.push(encodeLine('\n\n\n'), ESC_PARTIAL_CUT);
  }
  return Buffer.concat(chunks);
}

function sendTcp(host, port, buffer, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(new Error(`Timeout connecting to ${host}:${port}`)));
    socket.on('error', (err) => finish(err));
    socket.connect(port, host, () => {
      socket.write(buffer, (writeErr) => {
        if (writeErr) finish(writeErr);
        else socket.end(() => finish());
      });
    });
  });
}

async function main() {
  console.log(`Signing in Print Bridge for org=${ORG_ID} branch=${BRANCH_ID}...`);
  await signInWithEmailAndPassword(auth, BRIDGE_EMAIL, BRIDGE_PASSWORD);
  console.log('Print Bridge connected. Listening for queued LAN print jobs...');

  const inFlight = new Set();
  const q = query(
    collection(db, 'printJobs'),
    where('organizationId', '==', ORG_ID),
    where('branchId', '==', BRANCH_ID),
    where('connectionType', '==', 'network_bridge'),
    where('status', '==', 'queued'),
    limit(40)
  );

  onSnapshot(
    q,
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type === 'removed') continue;
        const job = change.doc.data();
        if (!job?.jobId || inFlight.has(job.jobId)) continue;
        inFlight.add(job.jobId);

        (async () => {
          const ref = doc(db, 'printJobs', job.jobId);
          const attempts = Math.min(20, Number(job.attempts || 0) + 1);
          const host = String(job.targetHost || '').trim();
          const port = Math.min(65535, Math.max(1, Number(job.targetPort || 9100)));

          try {
            if (!host) throw new Error('Missing printer targetHost IP.');
            await updateDoc(ref, {
              status: 'printing',
              attempts,
              updatedAt: serverTimestamp(),
            });
            const buffer = buildTicketBuffer(Array.isArray(job.lines) ? job.lines : [], job.copies || 1);
            await sendTcp(host, port, buffer);
            await updateDoc(ref, {
              status: 'printed',
              attempts,
              updatedAt: serverTimestamp(),
            });
            console.log(`[PRINTED] ${job.title} -> ${job.printerName} (${host}:${port})`);
          } catch (err) {
            const msg = String(err?.message || err).slice(0, 400);
            console.error(`[FAILED] ${job.title}: ${msg}`);
            await updateDoc(ref, {
              status: 'failed',
              attempts,
              lastError: msg,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          } finally {
            inFlight.delete(job.jobId);
          }
        })();
      }
    },
    (err) => {
      console.error('Firestore listener error:', err?.message || err);
    }
  );
}

main().catch((err) => {
  console.error('Fatal Print Bridge error:', err?.message || err);
  process.exit(1);
});
