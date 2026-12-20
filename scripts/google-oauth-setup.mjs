#!/usr/bin/env node
// One-time helper: obtains a Google OAuth refresh token for the booking system.
// Never deployed — run locally, then put the printed value in GOOGLE_REFRESH_TOKEN.
//
// Prerequisites (Google Cloud Console):
//   1. Create a project and enable the "Google Calendar API".
//   2. OAuth consent screen: External, publishing status "In production"
//      (tokens issued while in "Testing" expire after 7 days).
//   3. Credentials -> OAuth client ID -> type "Web application",
//      authorized redirect URI: http://localhost:8765/callback
//
// Usage:
//   node scripts/google-oauth-setup.mjs <client_id> <client_secret>
//   (or set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in the environment)

import http from "node:http";
import { randomBytes } from "node:crypto";

const clientId = process.argv[2] ?? process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.argv[3] ?? process.env.GOOGLE_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  console.error("Usage: node scripts/google-oauth-setup.mjs <client_id> <client_secret>");
  process.exit(1);
}

const PORT = 8765;
const REDIRECT_URI = `http://localhost:${PORT}/callback`;
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
].join(" ");

const expectedState = randomBytes(16).toString("hex");

const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", clientId);
authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPES);
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent");
authUrl.searchParams.set("state", expectedState);

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);

  if (url.pathname !== "/callback") {
    response.writeHead(404).end();
    return;
  }

  const finish = (status, message) => {
    response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:2rem">${message}</body>`);
  };

  try {
    if (url.searchParams.get("state") !== expectedState) {
      finish(400, "State mismatch — restart the script and try again.");
      return;
    }

    const error = url.searchParams.get("error");
    if (error) {
      finish(400, `Google returned an error: ${error}`);
      console.error(`\nGoogle returned an error: ${error}`);
      process.exit(1);
    }

    const code = url.searchParams.get("code");
    if (!code) {
      finish(400, "Missing authorization code.");
      return;
    }

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code",
      }).toString(),
    });

    const tokens = await tokenResponse.json();

    if (!tokenResponse.ok || !tokens.refresh_token) {
      finish(500, "Token exchange failed — check the terminal for details.");
      console.error("\nToken exchange failed:", tokens);
      process.exit(1);
    }

    finish(200, "Done! The refresh token is printed in your terminal. You can close this tab.");

    console.log("\n=== Google OAuth setup complete ===\n");
    console.log("Add these to your runtime environment:\n");
    console.log(`GOOGLE_CLIENT_ID=${clientId}`);
    console.log(`GOOGLE_CLIENT_SECRET=${clientSecret}`);
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
    console.log(`GOOGLE_CALENDAR_ID=primary`);
    console.log();
  } catch (error) {
    console.error("Unexpected error:", error);
    finish(500, "Unexpected error — check the terminal.");
  } finally {
    server.close();
  }
});

server.listen(PORT, () => {
  console.log("Open this URL in the browser that is signed in to the OWNER Google account:\n");
  console.log(authUrl.toString());
  console.log(`\nWaiting for Google to redirect to ${REDIRECT_URI} ...`);
});
