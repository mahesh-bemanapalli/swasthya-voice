/** Sample utterances from the product spec, used when no microphone / ASR key is available (demo mode). */
export const DOCTOR_SAMPLES: { label: string; text: string }[] = [
  {
    label: "Spec §12 — code-mixed dictation",
    text: "Patient ki diabetes undi. Metformin 500 mg morning and night food tarvata teesukovali. Three days nunchi fever undi.",
  },
  {
    label: "Telangana Telugu + negation",
    text: "పేషెంట్ కి బీపీ ఉంది. మూడు రోజుల నుంచి తలనొప్పి, నీరసం వస్తుంది అంటున్నారు. జ్వరం లేదు. అమ్లోడిపిన్ 5 mg రోజుకు ఒకసారి పొద్దున తిన్నాక వేసుకోవాలి. పారాసిటమాల్ 650 అవసరమైతే మాత్రమే.",
  },
  {
    label: "Patient history with slang",
    text: "షుగర్ పెరిగింది అంటుంది, ఒళ్ళు సక్కగా లేదు. ఊపిరి ఆడటం లేదు అని చెప్పలేదు. Glimepiride 1 mg breakfast mundu, Metformin 500 mg రాత్రి తిన్నాక. 30 days continue.",
  },
];

export const PATIENT_SAMPLES: { label: string; text: string }[] = [
  { label: "డాక్టర్ నాకు ఏం చెప్పారు?", text: "డాక్టర్ నాకు ఏం చెప్పారు? మందులు ఎలా వేసుకోవాలి?" },
  { label: "Worried, Telangana", text: "ఏంది బాబు, ఈ మందులు చాలా ఉన్నయ్. ఏది ఎప్పుడు వేసుకోవాల్నో అర్థం కావట్లే." },
  { label: "Negation", text: "నాకు జ్వరం లేదు, కానీ కొంచెం నీరసంగా ఉంది." },
  { label: "Asks about Dolo", text: "తలనొప్పి ఉంది, డోలో వేసుకోవచ్చా?" },
  { label: "Asks to change dose", text: "బీపీ మందు డోస్ పెంచాలా?" },
  { label: "Urgent symptom", text: "నాకు ఛాతీ నొప్పిగా ఉంది, ఊపిరి ఆడట్లేదు." },
];
