import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
} from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  query,
  setDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import type { AppConfig } from "./api";
import { DEMO_ACCOUNTS, type DemoAccount } from "./demoAccounts";
import type { Consultation, ConversationProfile, UserProfile } from "../intelligence/types";

export interface Store {
  kind: AppConfig["storage"];
  signIn(account: DemoAccount): Promise<UserProfile>;
  signOut(): Promise<void>;
  listPatients(): Promise<UserProfile[]>;
  saveConsultation(c: Consultation): Promise<void>;
  consultationsByDoctor(doctorUid: string): Promise<Consultation[]>;
  verifiedConsultationsForPatient(patientUid: string): Promise<Consultation[]>;
  getProfile(uid: string): Promise<ConversationProfile | null>;
  saveProfile(uid: string, p: ConversationProfile): Promise<void>;
}

const newestFirst = (a: Consultation, b: Consultation) => b.createdAt - a.createdAt;

// ---------------- Firestore (emulator or real project) ----------------

function connect(app: FirebaseApp, cfg: AppConfig): { auth: Auth; db: Firestore } {
  const auth = getAuth(app);
  const db = initializeFirestore(app, { ignoreUndefinedProperties: true });
  if (cfg.emulators) {
    connectAuthEmulator(auth, `http://${cfg.emulators.host}:${cfg.emulators.authPort}`, { disableWarnings: true });
    connectFirestoreEmulator(db, cfg.emulators.host, cfg.emulators.firestorePort);
  }
  return { auth, db };
}

async function signInOrCreate(auth: Auth, a: DemoAccount) {
  try {
    return (await signInWithEmailAndPassword(auth, a.email, a.password)).user;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "auth/user-not-found" || code === "auth/invalid-credential" || code === "auth/invalid-login-credentials") {
      return (await createUserWithEmailAndPassword(auth, a.email, a.password)).user;
    }
    throw e;
  }
}

/** Ensure every demo account exists and has a users/{uid} doc. Uses a throwaway app so the main session is untouched. */
async function seedAccounts(cfg: AppConfig) {
  const app = initializeApp(cfg.firebase!, `seed-${Date.now()}`);
  try {
    const { auth, db } = connect(app, cfg);
    for (const a of DEMO_ACCOUNTS) {
      const user = await signInOrCreate(auth, a);
      await setDoc(doc(db, "users", user.uid), { uid: user.uid, name: a.name, role: a.role, email: a.email, blurb: a.blurb }, { merge: true });
      await signOut(auth);
    }
  } finally {
    await deleteApp(app);
  }
}

export async function createFirestoreStore(cfg: AppConfig): Promise<Store> {
  const app = initializeApp(cfg.firebase!);
  const { auth, db } = connect(app, cfg);
  let seeded: Promise<void> | null = null;
  const ensureSeeded = () => (seeded ??= seedAccounts(cfg).catch((e) => {
    seeded = null;
    throw e;
  }));

  return {
    kind: cfg.storage,
    async signIn(a) {
      await ensureSeeded();
      const user = await signInOrCreate(auth, a);
      return { uid: user.uid, name: a.name, role: a.role };
    },
    async signOut() {
      await signOut(auth);
    },
    async listPatients() {
      const snap = await getDocs(query(collection(db, "users"), where("role", "==", "patient")));
      return snap.docs.map((d) => d.data() as UserProfile);
    },
    async saveConsultation(c) {
      await setDoc(doc(db, "consultations", c.id), c);
    },
    async consultationsByDoctor(doctorUid) {
      const snap = await getDocs(query(collection(db, "consultations"), where("doctorUid", "==", doctorUid)));
      return snap.docs.map((d) => d.data() as Consultation).sort(newestFirst);
    },
    async verifiedConsultationsForPatient(patientUid) {
      // Both filters are required: the security rules only allow a patient to list their own verified records.
      const snap = await getDocs(
        query(collection(db, "consultations"), where("patientUid", "==", patientUid), where("status", "==", "verified")),
      );
      return snap.docs.map((d) => d.data() as Consultation).sort(newestFirst);
    },
    async getProfile(uid) {
      const snap = await getDoc(doc(db, "profiles", uid));
      return snap.exists() ? (snap.data() as ConversationProfile) : null;
    },
    async saveProfile(uid, p) {
      await setDoc(doc(db, "profiles", uid), p);
    },
  };
}

// ---------------- Browser-local fallback (no Firebase configured) ----------------

const KEY = "swasthya-local-v1";
interface LocalDb {
  consultations: Consultation[];
  profiles: Record<string, ConversationProfile>;
}
function load(): LocalDb {
  try {
    return { consultations: [], profiles: {}, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { consultations: [], profiles: {} };
  }
}
function save(db: LocalDb) {
  localStorage.setItem(KEY, JSON.stringify(db));
}

export function createLocalStore(): Store {
  return {
    kind: "local",
    async signIn(a) {
      return { uid: a.id, name: a.name, role: a.role };
    },
    async signOut() {},
    async listPatients() {
      return DEMO_ACCOUNTS.filter((a) => a.role === "patient").map((a) => ({ uid: a.id, name: a.name, role: a.role }));
    },
    async saveConsultation(c) {
      const db = load();
      db.consultations = [c, ...db.consultations.filter((x) => x.id !== c.id)];
      save(db);
    },
    async consultationsByDoctor(doctorUid) {
      return load().consultations.filter((c) => c.doctorUid === doctorUid).sort(newestFirst);
    },
    async verifiedConsultationsForPatient(patientUid) {
      return load().consultations.filter((c) => c.patientUid === patientUid && c.status === "verified").sort(newestFirst);
    },
    async getProfile(uid) {
      return load().profiles[uid] ?? null;
    },
    async saveProfile(uid, p) {
      const db = load();
      db.profiles[uid] = p;
      save(db);
    },
  };
}

export async function createStore(cfg: AppConfig): Promise<Store> {
  if (cfg.storage !== "local" && cfg.firebase) {
    try {
      return await createFirestoreStore(cfg);
    } catch (e) {
      console.warn("Firestore unavailable, falling back to local storage", e);
    }
  }
  return createLocalStore();
}
