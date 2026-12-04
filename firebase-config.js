// Multiplayer settings for the web version of Drow.
//
// 1. Firebase console → ⚙ Project settings → General → "Your apps" → Add app → Web (</>).
//    Nickname: Drow web. Don't tick Firebase Hosting. Click Register app.
// 2. Copy the values from the firebaseConfig it shows into the object below and save this file.
// 3. Firebase console → Authentication → Settings → Authorized domains → Add domain:
//    YOUR-USERNAME.github.io
//
// These values identify your project; they're meant to be public. Your data is protected by firestore.rules.
window.DROW_FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
};
