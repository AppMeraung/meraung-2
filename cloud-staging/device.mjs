import { isLocal } from "./firebase.mjs";
export function validDevice(env, token) {
  if (typeof token !== "string") return false;
  if (isLocal(env)) return /^(?:test|synthetic)_[A-Za-z0-9_-]{24,96}$/.test(token);
  return !/^(test|synthetic)_/.test(token) && /^[\w:-]{40,4096}$/.test(token);
}
