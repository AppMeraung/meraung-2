// Never send credentials to an endpoint supplied by the client or by the key file.
const audience = "https://oauth2.googleapis.com/token";
const scope = "https://www.googleapis.com/auth/firebase.messaging";
const encode = (value) =>
  btoa(String.fromCharCode(...value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const text = (value) => new TextEncoder().encode(value);
const part = (data) => encode(text(JSON.stringify(data)));

export function messaging(env, request = fetch) {
  const id = env.FIREBASE_PROJECT_ID;
  let pending;
  async function authorize() {
    let account;
    try {
      account = JSON.parse(env.FCM_SERVICE_ACCOUNT);
    } catch {
      throw Error("invalid_fcm_secret");
    }
    const email = account?.client_email;
    if (
      account?.type !== "service_account" ||
      account.project_id !== id ||
      typeof email !== "string" ||
      !email.endsWith("@" + id + ".iam.gserviceaccount.com") ||
      !/^[a-z0-9-]+@/.test(email) ||
      typeof account.private_key !== "string"
    )
      throw Error("wrong_fcm_account");
    const issued = Math.floor(Date.now() / 1000);
    const data =
      part({ alg: "RS256", typ: "JWT" }) +
      "." +
      part({ iss: email, scope, aud: audience, iat: issued, exp: issued + 900 });
    const pem = account.private_key
      .replace(/^-----BEGIN PRIVATE KEY-----\s*|\s*-----END PRIVATE KEY-----\s*$/g, "")
      .replace(/\s/g, "");
    const key = await crypto.subtle.importKey(
      "pkcs8",
      Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    if (key.algorithm.modulusLength < 2048) throw Error("short_key");
    const signed = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, text(data));
    const response = await request(audience, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: data + "." + encode(new Uint8Array(signed)),
      }).toString(),
    });
    if (!response.ok) throw Error("fcm_auth_failed");
    const result = await response.json();
    if (
      result?.token_type !== "Bearer" ||
      typeof result.access_token !== "string" ||
      !/^[!-~]{16,4096}$/.test(result.access_token)
    )
      throw Error("invalid_fcm_token");
    return result.access_token;
  }
  async function accessToken(target = id) {
    if (
      env.FCM_ENABLED !== "true" ||
      target !== id ||
      typeof id !== "string" ||
      id.startsWith("demo-") ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id) ||
      !/^https:\/\/[a-z0-9.-]+$/.test(env.SITE_URL)
    )
      throw Error("fcm_disabled");
    // Cache for this invocation only, never share between tenants or requests.
    return (pending ??= authorize());
  }
  async function send(url, init) {
    if (
      url !== "https://fcm.googleapis.com/v1/projects/" + id + "/messages:send" ||
      init.method !== "POST" ||
      init.headers?.Authorization !== "Bearer " + (await accessToken())
    )
      throw Error("invalid_fcm_request");
    const { message } = JSON.parse(init.body);
    if (
      !message?.token ||
      /^(test|synthetic)_/.test(message.token) ||
      !/^[a-z]{1,32}$/.test(message.data?.category ?? "")
    )
      throw Error("invalid_fcm_recipient");
    const body = JSON.stringify({
      validate_only: env.FCM_VALIDATE_ONLY !== "false",
      message: {
        token: message.token,
        data: { category: message.data.category },
        notification: { title: "Kemas kini", body: "Buka aplikasi untuk semakan." },
      },
    });
    return request(url, { ...init, body, redirect: "error", signal: AbortSignal.timeout(8000) });
  }
  return { accessToken, fetch: send };
}
