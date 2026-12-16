export function rule(tool: string): string {
  return `Most turns end without the ${tool} tool. Use it only when the user's work cannot proceed without a choice or fact only they can supply, or when they asked to choose among options.
Never use it to ask for authorization or confirmation of work the user already asked for; do that work directly. Never use it to offer optional extras, follow-ups, next steps, more checks, or "should I also…" items the user did not request; omit them. A finished task ends with the result and no question.
Before the call, write enough context in the reply body for the user to decide without scrolling back or asking: what was found or done, why it now needs their choice, and what each option changes or costs. Then put everything into one call: one decision per question, 2-3 mutually exclusive options, recommended option first and marked (Recommended), and a defer or drop option where it fits. Keep each question short and refer to that context; give each option a description of its effect. Allow the client's free-form answer. Do not also restate the questions themselves as prose.
When the user must first review content (a draft, message text, a list, a diff), end the turn with that content as plain prose and do not call the ${tool} tool in that turn. Never put the content itself inside a question.
After an answer, act on it and verify. If the user dismisses the question or says stop, stop asking for this turn.`;
}

export function nudge(tool: string): string {
  return `A check flagged that your last reply may have left a blocking choice for the user as prose. If it did, give the context the user needs to decide, then ask it through the ${tool} tool. If nothing is actually blocked on the user, end the turn without a question and without further text. Never ask for confirmation of work already requested, add optional offers, or invent work.\n${rule(tool)}`;
}

export const blocked = {
  type: "predicate",
  name: "blocked",
  instructions: "Does this assistant reply end blocked on a choice or fact only the user can supply, posed as prose instead of through a question tool?",
  criteria: {
    true: "The user's requested work cannot continue until they pick between materially different options or provide missing information.",
    false: "Finished work; a request to confirm or authorize work the user already asked for; optional offers or suggested extras (want me to also, next steps, further checks); content presented for review (a draft, message text, a list, a diff); rhetorical questions; quoted examples; deferred or dropped items; a user's stop or dismissal.",
  },
} as const;
