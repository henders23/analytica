// A ready-made activity so a tutor can try Analytica straight away.
const paragraphs = [
  "At present I content myself with pointing out that in English law there must be, and is, some general conception of relations giving rise to a duty of care, of which the particular cases found in the books are but instances. The liability for negligence, whether you style it such or treat it as in other systems as a species of \"culpa\", is no doubt based upon a general public sentiment of moral wrongdoing for which the offender must pay.",
  "But acts or omissions which any moral code would censure cannot in a practical world be treated so as to give a right to every person injured by them to demand relief. In this way rules of law arise which limit the range of complainants and the extent of their remedy.",
  "The rule that you are to love your neighbour becomes in law, you must not injure your neighbour; and the lawyer's question, Who is my neighbour? receives a restricted reply. You must take reasonable care to avoid acts or omissions which you can reasonably foresee would be likely to injure your neighbour. Who, then, in law is my neighbour? The answer seems to be – persons who are so closely and directly affected by my act that I ought reasonably to have them in contemplation as being so affected when I am directing my mind to the acts or omissions which are called in question.",
];
const notes = [
  [0, "general conception of relations giving rise to a duty of care", "Atkin's big claim: one general principle sits behind all the separate negligence cases."],
  [0, "general public sentiment of moral wrongdoing", "The starting point is moral: people feel that a wrongdoer should pay."],
  [1, "practical world", "The turning point. A moral wrong is not enough; the law must be workable, so it limits who can claim."],
  [2, "becomes in law, you must not injure your neighbour", "The moral rule (love your neighbour) is narrowed into a legal duty (do not injure them)."],
  [2, "reasonably foresee", "The test is objective: what a reasonable person could foresee, not what this defendant actually thought."],
  [2, "so closely and directly affected by my act", "This is the definition of a 'neighbour' in law: proximity."],
];
export const SAMPLE = {
  id: "sample-law-atkin",
  sample: true,
  title: "Donoghue v Stevenson [1932]: Who is my neighbour?",
  subject: "Law",
  source: "Lord Atkin, Donoghue v Stevenson [1932] AC 562, at 580 (House of Lords).",
  focus: "Where does Atkin move from a moral duty to a legal duty? Mark the turning point and explain it.",
  text: paragraphs.join("\n\n"),
  tutorNotes: notes.map(([p, phrase, text], i) => {
    const start = paragraphs[p].indexOf(phrase);
    return { id: "s" + i, p, start, end: start + phrase.length, text };
  }),
  glossary: [
    { term: "culpa", def: "Latin for fault or blame. Used in civil law systems for the idea behind negligence." },
    { term: "negligence", def: "Failing to take the care that the law requires, which causes harm to someone else." },
    { term: "duty of care", def: "A legal duty to take reasonable care not to harm another person." },
    { term: "complainant", def: "The person who brings a claim, saying they were harmed." },
    { term: "omission", def: "Not doing something; a failure to act." },
  ],
};
