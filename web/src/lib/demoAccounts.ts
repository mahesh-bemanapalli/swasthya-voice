/**
 * Seeded demo accounts for the LOCAL Firebase emulator / local storage only.
 * These are throwaway test credentials for the hackathon prototype, not real users.
 * The doctor email must match the allow-list in emulator/firestore.rules.
 */
export interface DemoAccount {
  id: string;
  email: string;
  password: string;
  name: string;
  role: "doctor" | "patient";
  blurb: string;
}

const DEMO_PASSWORD = "swasthya-demo-pass-01";

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { id: "doctor-srinivas", email: "doctor@swasthya.demo", password: DEMO_PASSWORD, name: "Dr. Srinivas Reddy", role: "doctor", blurb: "General physician, Warangal" },
  { id: "patient-lakshmamma", email: "lakshmamma@swasthya.demo", password: DEMO_PASSWORD, name: "లక్ష్మమ్మ (Lakshmamma)", role: "patient", blurb: "68 yrs · Hanamkonda" },
  { id: "patient-ramesh", email: "ramesh@swasthya.demo", password: DEMO_PASSWORD, name: "రమేశ్ (Ramesh)", role: "patient", blurb: "72 yrs · Karimnagar" },
];
