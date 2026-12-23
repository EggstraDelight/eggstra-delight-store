export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAu9sre38WtV7bj2IRl3tKpRWUPPW93KJc",
  authDomain: "eggstradelight-bed33.firebaseapp.com",
  projectId: "eggstradelight-bed33",
  storageBucket: "eggstradelight-bed33.firebasestorage.app",
  messagingSenderId: "78979365158",
  appId: "1:78979365158:web:ae79ba2fbf5c4c8852e9e7"
};

export const SUPER_ADMIN_EMAIL = "eggstradelight@gmail.com";

export function isFirebaseConfigured() {
  return (
    FIREBASE_CONFIG.apiKey &&
    !FIREBASE_CONFIG.apiKey.startsWith("REPLACE_WITH") &&
    FIREBASE_CONFIG.projectId &&
    !FIREBASE_CONFIG.projectId.startsWith("REPLACE_WITH")
  );
}
