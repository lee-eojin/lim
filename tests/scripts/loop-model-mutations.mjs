export const MUTATIONS = [
  {
    name: 'checks drops a reviewer pair',
    invariant: 'KeptNeverReoffered',
    apply: (text) => text.replace(
      'SUBSET {pair \\in ledger : pair[2] = "check"}',
      'SUBSET ledger',
    ),
  },
  {
    name: 'checks leaves a passed check pair in the ledger',
    invariant: 'EndedCheckReoffered',
    apply: (text) => text.replace(
      "ledger' = ledger \\ passed",
      "ledger' = ledger",
    ),
  },
  {
    name: 'record leaves a passed check pair in the ledger',
    invariant: 'EndedCheckReoffered',
    apply: (text) => text.replace(
      'ledger\' = ledger \\ {<<s, "check">> : s \\in ended}',
      "ledger' = ledger",
    ),
  },
  {
    name: 'final checks leave a passed check pair in the ledger',
    invariant: 'EndedCheckReoffered',
    apply: (text) => text.replace(
      'ELSE {ledger \\ passed : passed \\in SUBSET {pair \\in ledger : pair[2] = "check"}}',
      'ELSE {ledger}',
    ).replace(
      '[MarkEnded(l, EndedCheckSlots(before, after)) EXCEPT !.finalCheckEnded = @ \\/ EndedCheckSlots(before, after) # {}]',
      '[MarkEnded(l, {s \\in Slots : <<s, "check">> \\in before}) EXCEPT !.finalCheckEnded = @ \\/ {s \\in Slots : <<s, "check">> \\in before} # {}]',
    ),
  },
  {
    name: 'checks ends two kept checks and leaves one pair in the ledger',
    invariant: 'EndedCheckReoffered',
    apply: (text) => text.replace(
      "ledger' = ledger \\ passed",
      "ledger' = IF Cardinality(passed) >= 2 THEN ledger \\ {CHOOSE pair \\in passed : TRUE} ELSE ledger \\ passed",
    ),
  },
];

export function applyMutation(text, name) {
  const mutation = MUTATIONS.find((entry) => entry.name === name);
  if (!mutation) throw new Error(`no mutation ${name}`);
  const next = mutation.apply(text);
  if (next === text) throw new Error(`mutation ${name} changed nothing`);
  return next;
}
