import { matchVocabulary, normalize } from "../vocab/matcher";

const TONE: Record<string, string> = {
  symptom: "bg-amber-100 text-amber-950",
  measurement: "bg-amber-100 text-amber-950",
  condition: "bg-violet-100 text-violet-950",
  allergy: "bg-rose-100 text-rose-950",
  medication: "bg-sky-100 text-sky-950",
  timing: "bg-teal-50 text-teal-900",
  frequency: "bg-teal-50 text-teal-900",
  instruction: "bg-teal-50 text-teal-900",
};

/** Shows the transcript exactly as recognised, with recognised vocabulary underlined (on-device). */
export function TranscriptHighlight({ text }: { text: string }) {
  // Offsets come from the normalised text; only highlight when normalisation kept every character position.
  const aligned = normalize(text).length === text.length;
  const matches = aligned ? matchVocabulary(text) : [];
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const m of matches) {
    if (m.start > pos) parts.push(text.slice(pos, m.start));
    parts.push(
      <mark
        key={m.start}
        title={`${m.concept.standard_term}${m.negated ? " — negated" : ""} (${m.concept.category})`}
        className={`rounded px-0.5 ${TONE[m.concept.category] ?? ""} ${m.negated ? "line-through decoration-rose-500 decoration-2" : ""}`}
      >
        {text.slice(m.start, m.end)}
      </mark>,
    );
    pos = m.end;
  }
  parts.push(text.slice(pos));
  return <p className="te whitespace-pre-wrap text-[15px] text-stone-900">{parts}</p>;
}
