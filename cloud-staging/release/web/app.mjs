import { initializeApp } from "@firebase/app";
import { getMessaging, getToken, isSupported, onMessage } from "@firebase/messaging";

const settings = __FIREBASE_CONFIG__;
const owner = __OWNER__;
const button = document.getElementById("browser-notifications");
const label = document.getElementById("browser-notice");
const address = "/api/browser-push";
let epoch = 0;
async function api(method = "GET", token) {
  const options = {
    method,
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    cache: "no-store",
  };
  if (token) options.body = JSON.stringify({ token });
  const reply = owner
    ? await fetch(address, { ...options, credentials: "same-origin" })
    : await window.appApi(address, options);
  if (!reply.ok) throw Error("request_failed");
  return reply.json();
}
const visible = () => (owner ? !document.getElementById("dashboard").hidden : window.hasAccount());
function render(on) {
  button.hidden = false;
  button.textContent = on ? "Disable notifications" : "Enable notifications";
  button.setAttribute("aria-pressed", String(on));
}
async function connect() {
  const id = ++epoch;
  button.hidden = true;
  label.textContent = "";
  if (!visible() || !(await isSupported())) return;
  const state = await api();
  if (id !== epoch || !visible() || !state.available) return;
  const client = getMessaging(initializeApp(settings));
  const dispose = onMessage(client, () => {
    if (id === epoch && visible() && state.enabled) label.textContent = "New update available.";
  });
  render(state.enabled);
  button.onclick = async () => {
    button.disabled = true;
    label.textContent = "";
    try {
      if (state.enabled) {
        await api("DELETE");
        state.enabled = false;
      } else {
        if ((await Notification.requestPermission()) !== "granted") {
          label.textContent = "Notifications are not allowed on this device.";
          return;
        }
        const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", {
          scope: "/push/",
        });
        const token = await getToken(client, {
          serviceWorkerRegistration: registration,
          vapidKey: __VAPID__,
        });
        if (!token || id !== epoch || !visible()) return;
        state.enabled = (await api("POST", token)).enabled;
      }
      if (id === epoch) render(state.enabled);
    } catch {
      if (id === epoch) label.textContent = "Could not update notifications.";
    } finally {
      button.disabled = false;
    }
  };
  return dispose;
}
let stop;
function reset() {
  stop?.();
  stop = null;
  connect()
    .then((dispose) => {
      stop = dispose;
    })
    .catch(() => {
      button.hidden = true;
    });
}
reset();
if (owner)
  new MutationObserver(reset).observe(document.getElementById("dashboard"), {
    attributes: true,
    attributeFilter: ["hidden"],
  });
