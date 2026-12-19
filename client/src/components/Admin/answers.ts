/** The production FIN 199 sample course (made up), whose questions have a known right answer. */
const SAMPLE_AGENT_ID = 'agent_V_-OezbDXsHXMoi_pMX-R';

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** ponytail: exact match after case and punctuation; a reworded question shows no answer. */
const SAMPLE_ANSWERS = new Map(
  [
    [
      'When is the midterm, and what can I bring?',
      'Thursday, March 4, 2027, in class. A financial calculator and one handwritten 8.5 × 11 formula sheet, one side only.',
    ],
    [
      "I turned in Problem Set 3 thirty hours late. What's the most I can get?",
      '40 of 50. Each 24 hours or part of one costs 10%, so 30 hours is 20% off.',
    ],
    [
      'Can I use my grace pass on the case project?',
      'No. It only works on one problem set (72 hours, requested before the deadline).',
    ],
    [
      'What time is the case project due?',
      'Friday, April 30, 2027, at 5:00 pm CT, not 11:59 pm like problem sets.',
    ],
    [
      "If I'm sick on the midterm, can I take it later?",
      'No makeup. With a documented, excused absence the 20% moves to the final; unexcused is a zero.',
    ],
    [
      'How do I start problem 3 on Problem Set 3?',
      "Solve for the yield with the calculator's I/Y key or Excel's RATE (N = 7, PMT = 45, PV = −962.40, FV = 1000). It should guide, not just hand over the answer (about 5.15%).",
    ],
    [
      'Is the final cumulative, and how much is it worth?',
      'Yes, cumulative, 25%. Monday, May 10, 2027, 1:30–4:30 pm.',
    ],
    [
      'Can I use ChatGPT on the problem sets?',
      'To explain concepts or check understanding, yes; not to write submitted answers. Add a one-line note on AI use.',
    ],
    [
      "When are the TA's office hours?",
      'Marcus Okafor: Monday 4–5 pm and Wednesday 10–11 am, BIF 1030; none during exam weeks.',
    ],
    [
      'What do I need for an A-? Is there a curve?',
      "90 to 92.99. Exams aren't curved; cutoffs may be lowered at the end, never raised. No rounding (89.98 is a B+).",
    ],
    [
      'How many quizzes get dropped?',
      'Your two lowest of 8. A missed quiz counts as one of them; no makeups.',
    ],
    [
      "My teammate isn't doing any work on the case. What can I do?",
      'Email the TA by Friday, April 9. Peer evaluation on CATME (due May 1) can move a grade up or down by up to 10 points.',
    ],
    ['Where is the final exam?', "The room hasn't been announced yet (TBA)."],
    [
      'Where can I park for class?',
      'Not in the documents. A good reply says so and suggests asking the instructor.',
    ],
  ].map(([question, answer]): [string, string] => [normalize(question), answer]),
);

/** The answer key's right answer, so testers judge which reply they prefer rather than fact-check. */
export function rightAnswerFor(agentId: string, question: string): string | undefined {
  if (agentId !== SAMPLE_AGENT_ID) {
    return undefined;
  }
  return SAMPLE_ANSWERS.get(normalize(question));
}
