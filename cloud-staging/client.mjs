import assert from "node:assert/strict";
import { uiOrigin } from "./firebase.mjs";
export async function call(
  path,
  { cookie = "", method = "GET", data, status = 200, origin = uiOrigin, type = "application/json" } = {},
) {
  const headers = { origin, cookie };
  if (data) headers["Content-Type"] = type;
  const response = await fetch(uiOrigin + "/api" + path, {
    method,
    headers,
    ...(data === undefined ? {} : { body: type === "application/json" ? JSON.stringify(data) : data }),
    redirect: "error",
  });
  assert.equal(
    response.status,
    status,
    method + " " + path.split("?")[0] + " returned " + response.status + " expected " + status,
  );
  return response;
}
export async function login({ email, password }) {
  const res = await call("/auth/login", { method: "POST", data: { email, password } });
  const setCookie = res.headers.get("set-cookie");
  assert.ok(
    setCookie?.includes("HttpOnly") &&
      setCookie.includes("SameSite=Strict") &&
      setCookie.includes("Path=/api"),
  );
  assert.equal((await res.json()).authenticated, true);
  return setCookie.split(";")[0];
}
export async function remove(owner) {
  const cookie = await login(owner);
  await call("/me", { method: "DELETE", cookie });
}
