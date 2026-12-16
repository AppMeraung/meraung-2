import { initializeApp } from "@firebase/app";
import { getMessaging } from "@firebase/messaging/sw";
// FCM handles the generic notification in background tabs. Never expose
// order, medical, or profile information on the lock screen.
getMessaging(initializeApp(__FIREBASE_CONFIG__));
