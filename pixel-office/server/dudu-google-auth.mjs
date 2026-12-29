/** Run locally with a Google OAuth Desktop client JSON. No tokens are printed. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

const clientPath = process.argv[2];
if (!clientPath) { console.error('Usage: node server/dudu-google-auth.mjs <desktop-client.json> [credentials-output.json]'); process.exit(1); }
const out = process.argv[3] || path.join(os.homedir(), '.pixel-office', 'dudu-google.json');
const client = JSON.parse(fs.readFileSync(clientPath, 'utf8')).installed;
if (!client?.client_id || !client?.client_secret) throw new Error('Expected Google OAuth desktop client JSON');
const verifier = randomBytes(48).toString('base64url');
const state = randomBytes(32).toString('base64url');
const equal = (a,b) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
let redirect, done = false;
const server = http.createServer(async (req,res) => {
  const localHost = '127.0.0.1:' + server.address().port;
  const fail = (status, msg) => { res.writeHead(status, {'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}); res.end(msg); };
  if (req.method !== 'GET' || req.headers.host !== localHost || done) { fail(403, 'Rejected'); return; }
  const url = new URL(req.url, 'http://' + localHost);
  if (url.pathname !== '/callback' || !equal(url.searchParams.get('state'), state)) { fail(403, 'Rejected'); return; }
  const code = url.searchParams.get('code');
  if (!code) { fail(400, 'Authorization was not completed.'); return; }
  done = true;
  try {
    const body = new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret,
      code, code_verifier: verifier, redirect_uri: redirect, grant_type:'authorization_code' });
    const data = await fetch('https://oauth2.googleapis.com/token', {method:'POST',body,redirect:'error',signal:AbortSignal.timeout(15000)});
    if (!data.ok) throw new Error('token exchange failed');
    const token = await data.json();
    if (!token.refresh_token) throw new Error('no refresh token');
    fs.mkdirSync(path.dirname(out), {recursive:true,mode:0o700});
    fs.writeFileSync(out + '.tmp', JSON.stringify({clientId:client.client_id,clientSecret:client.client_secret,refreshToken:token.refresh_token}), {mode:0o600});
    fs.renameSync(out + '.tmp', out);
    fail(200, 'Calendar connected. You can close this page.');
    console.log('Read-only Calendar authorization saved locally. Keep this file private.');
  } catch {
    fail(500, 'Authorization did not complete. Restart the helper and try again.');
    process.exitCode = 1;
  } finally { clearTimeout(timeout); server.close(); }
});
server.listen(0,'127.0.0.1',() => {
  redirect = 'http://127.0.0.1:' + server.address().port + '/callback';
  const q = new URLSearchParams({client_id:client.client_id,redirect_uri:redirect,response_type:'code',
    scope:'https://www.googleapis.com/auth/calendar.events.readonly',access_type:'offline',prompt:'consent',
    state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
  console.log('Open this URL in your browser, choose your intended account, and approve Calendar read-only access:\nhttps://accounts.google.com/o/oauth2/v2/auth?' + q);
});
const timeout = setTimeout(()=>{ server.close(); process.exitCode=1; }, 5 * 60_000);
